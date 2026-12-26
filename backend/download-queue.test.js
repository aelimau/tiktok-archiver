import assert from 'node:assert/strict';
import test from 'node:test';
import { createDownloadQueue } from './download-queue.js';
import {
  createCatalogSchema,
  createQueueSchema,
  createTestDatabase,
} from './tests/helpers/database.js';

const waitFor = async (predicate, timeoutMs = 1000) => {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Timed out waiting for queue state');
};

test('download queue owns a complete successful post lifecycle', async () => {
  const database = createTestDatabase();
  await createCatalogSchema(database);
  await createQueueSchema(database);
  const calls = [];
  const queue = createDownloadQueue({
    database,
    acquisition: {
      scanProfile: async () => [],
      downloadPost: async (url, onProgress) => {
        calls.push(url);
        await onProgress(65, 'Acquiring media');
      },
    },
  });

  const created = await queue.enqueue('https://example.com/media/1', 'post');
  const completed = await waitFor(async () => {
    const job = await database.get(
      'SELECT * FROM download_jobs WHERE id = ?',
      [created.id],
    );
    return job?.status === 'completed' ? job : null;
  });

  assert.deepEqual(calls, ['https://example.com/media/1']);
  assert.equal(completed.progress, 100);
  assert.equal((await queue.summary()).counts.completed, 1);
  await waitFor(() => !queue.state().isProcessing);
  await database.close();
});

test('download queue converts a profile scan into post jobs', async () => {
  const database = createTestDatabase();
  await createCatalogSchema(database);
  await createQueueSchema(database);
  const queue = createDownloadQueue({
    database,
    acquisition: {
      scanProfile: async () => [
        { id: '11', url: 'https://www.tiktok.com/@alice/video/11' },
        { id: '12', url: 'https://www.tiktok.com/@alice/video/12' },
      ],
      downloadPost: async () => {},
    },
  });

  const created = await queue.enqueue(
    'https://www.tiktok.com/@alice',
    'channel',
  );
  await waitFor(async () => {
    const job = await database.get(
      'SELECT status FROM download_jobs WHERE id = ?',
      [created.id],
    );
    return job?.status === 'completed';
  });
  const childJobs = await waitFor(async () => {
    const rows = await database.all(
      "SELECT url, status FROM download_jobs WHERE type = 'post' ORDER BY url",
    );
    return rows.length === 2 && rows.every((job) => job.status === 'completed')
      ? rows
      : null;
  });
  assert.deepEqual(childJobs.map((job) => job.url), [
    'https://www.tiktok.com/@alice/video/11',
    'https://www.tiktok.com/@alice/video/12',
  ]);
  await waitFor(() => !queue.state().isProcessing);
  await database.close();
});

const setupQueue = async (acquisition) => {
  const database = createTestDatabase();
  await createCatalogSchema(database);
  await createQueueSchema(database);
  const queue = createDownloadQueue({
    database,
    acquisition: {
      scanProfile: async () => [],
      downloadPost: async () => {},
      ...acquisition,
    },
  });
  return { database, queue };
};

const insertSource = (database, channelId, source, provider = 'auto') =>
  database.run(
    `INSERT INTO channel_sources (channel_id, source, url, is_monitored, created_at, download_provider)
     VALUES (?, ?, ?, 1, ?, ?)`,
    [channelId, source, `https://www.tiktok.com/${channelId}`, new Date().toISOString(), provider],
  );

const waitForJobStatus = (database, id, status) =>
  waitFor(async () => {
    const job = await database.get('SELECT * FROM download_jobs WHERE id = ?', [id]);
    return job?.status === status ? job : null;
  });

test('a profile scan queues each new post with its source provider', async () => {
  const calls = [];
  const { database, queue } = await setupQueue({
    scanProfile: async () => [
      { id: '11', url: 'https://www.tiktok.com/@alice/video/11' },
      { id: '12', url: 'https://www.tiktok.com/@alice/video/12' },
    ],
    downloadPost: async (url, onProgress, options) => {
      calls.push(options.provider);
    },
  });
  await insertSource(database, '@alice', 'profile', 'musicaldown');

  const created = await queue.enqueue('https://www.tiktok.com/@alice', 'channel', { source: 'profile', channelId: '@alice' });
  await waitForJobStatus(database, created.id, 'completed');
  const postJobs = await waitFor(async () => {
    const rows = await database.all("SELECT status, provider FROM download_jobs WHERE type = 'post'");
    return rows.length === 2 && rows.every((row) => row.status === 'completed') ? rows : null;
  });

  assert.deepEqual(postJobs.map((row) => row.provider), ['musicaldown', 'musicaldown']);
  assert.deepEqual(calls, ['musicaldown', 'musicaldown']);
  await waitFor(() => !queue.state().isProcessing);
  await database.close();
});

test('a finished scan records its check time on the monitored source', async () => {
  const { database, queue } = await setupQueue({
    scanProfile: async () => [],
  });
  await insertSource(database, '@alice', 'profile');

  const created = await queue.enqueue('https://www.tiktok.com/@alice', 'channel', { source: 'profile', channelId: '@alice' });
  await waitForJobStatus(database, created.id, 'completed');
  await waitFor(() => !queue.state().isProcessing);

  const row = await database.get(
    "SELECT last_checked_at FROM channel_sources WHERE channel_id = '@alice' AND source = 'profile'",
  );
  assert.ok(row.last_checked_at);
  await database.close();
});

test('a likes scan records every entry and never flags one a later scan misses', async () => {
  let entries = [
    { id: '51', url: 'https://www.tiktok.com/@dana/video/51', media_kind: 'video' },
    { id: '52', url: 'https://www.tiktok.com/@erin/video/52', media_kind: 'slideshow' },
  ];
  const { database, queue } = await setupQueue({
    scanProfile: async () => entries,
  });
  await insertSource(database, '@dana', 'likes');

  const first = await queue.enqueue('https://www.tiktok.com/@dana/liked', 'channel', { source: 'likes', channelId: '@dana' });
  await waitForJobStatus(database, first.id, 'completed');
  await waitFor(() => !queue.state().isProcessing);

  entries = [entries[0]];
  await new Promise((resolve) => setTimeout(resolve, 5));
  const second = await queue.enqueue('https://www.tiktok.com/@dana/liked', 'channel', { source: 'likes', channelId: '@dana' });
  await waitForJobStatus(database, second.id, 'completed');
  await waitFor(() => !queue.state().isProcessing);

  const rows = await database.all(
    'SELECT post_id, author_channel_id, media_kind, is_stale FROM liked_entries WHERE owner_channel_id = ? ORDER BY post_id',
    ['@dana'],
  );
  assert.deepEqual(rows, [
    { post_id: '51', author_channel_id: '@dana', media_kind: 'video', is_stale: 0 },
    { post_id: '52', author_channel_id: '@erin', media_kind: 'slideshow', is_stale: 0 },
  ]);
  await database.close();
});

test('a source with no stored provider queues posts on auto', async () => {
  const calls = [];
  const { database, queue } = await setupQueue({
    scanProfile: async () => [{ id: '21', url: 'https://www.tiktok.com/@bob/video/21' }],
    downloadPost: async (url, onProgress, options) => {
      calls.push(options.provider);
    },
  });
  await insertSource(database, '@bob', 'profile', 'auto');

  const created = await queue.enqueue('https://www.tiktok.com/@bob', 'channel', { source: 'profile', channelId: '@bob' });
  await waitForJobStatus(database, created.id, 'completed');
  await waitFor(() => calls.length === 1);

  const job = await database.get("SELECT provider, download_policy FROM download_jobs WHERE type = 'post'");
  assert.equal(job.provider, 'auto');
  assert.equal(job.download_policy, null);
  assert.deepEqual(calls, ['auto']);
  await waitFor(() => !queue.state().isProcessing);
  await database.close();
});

test('posts already queued keep their policy and provider when a later scan finds them', async () => {
  const queuedPolicy = JSON.stringify({ video: { provider: 'gallery-dl', fallback: false } });
  const { database, queue } = await setupQueue({
    scanProfile: async () => [{ id: '31', url: 'https://www.tiktok.com/@carol/video/31' }],
  });
  await insertSource(database, '@carol', 'profile', 'musicaldown');
  await database.run(
    `INSERT INTO download_jobs (url, type, status, created_at, max_attempts, next_attempt_at, download_policy)
     VALUES (?, 'post', 'pending', ?, 3, '2999-01-01T00:00:00.000Z', ?)`,
    ['https://www.tiktok.com/@carol/video/31', new Date().toISOString(), queuedPolicy],
  );

  const created = await queue.enqueue('https://www.tiktok.com/@carol', 'channel', { source: 'profile', channelId: '@carol' });
  await waitForJobStatus(database, created.id, 'completed');

  const job = await database.get("SELECT download_policy, provider FROM download_jobs WHERE url = 'https://www.tiktok.com/@carol/video/31'");
  assert.equal(job.download_policy, queuedPolicy);
  assert.equal(job.provider, null);
  await waitFor(() => !queue.state().isProcessing);
  await database.close();
});

test('a retry with a policy replaces the policy for the kinds it names', async () => {
  const calls = [];
  const { database, queue } = await setupQueue({
    downloadPost: async (url, onProgress, options) => {
      calls.push(options.policy);
      if (calls.length === 1) throw new Error('Unsupported URL: first attempt');
    },
  });

  const created = await queue.enqueue('https://www.tiktok.com/@dan/photo/41', 'post');
  await waitForJobStatus(database, created.id, 'failed');

  await queue.retry(created.id, { policy: { photo: { provider: 'musicaldown' } } });
  await waitForJobStatus(database, created.id, 'completed');

  assert.deepEqual(calls[1], {
    video: { provider: 'ytdlp', fallback: true },
    photo: { provider: 'musicaldown', fallback: true },
  });
  await waitFor(() => !queue.state().isProcessing);
  await database.close();
});

test('a retry with a chosen provider overrides the source provider the job was queued with', async () => {
  const calls = [];
  const { database, queue } = await setupQueue({
    downloadPost: async (url, onProgress, options) => {
      calls.push({ provider: options.provider, policy: options.policy });
      if (calls.length === 1) throw new Error('Unsupported URL: first attempt');
    },
  });

  const created = await queue.enqueue('https://www.tiktok.com/@erin/video/51', 'post', { provider: 'musicaldown' });
  await waitForJobStatus(database, created.id, 'failed');

  await queue.retry(created.id, { policy: { video: { provider: 'ytdlp', fallback: false } } });
  await waitForJobStatus(database, created.id, 'completed');

  assert.equal(calls[1].provider, undefined);
  assert.deepEqual(calls[1].policy.video, { provider: 'ytdlp', fallback: false });
  const job = await database.get('SELECT provider FROM download_jobs WHERE id = ?', [created.id]);
  assert.equal(job.provider, null);
  await waitFor(() => !queue.state().isProcessing);
  await database.close();
});
