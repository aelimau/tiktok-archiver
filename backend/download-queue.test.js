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

const insertChannel = (database, id, downloadPolicy = null) =>
  database.run(
    'INSERT INTO channels (id, username, url, created_at, is_monitored, download_policy) VALUES (?, ?, ?, ?, 1, ?)',
    [id, id.replace(/^@/, ''), `https://www.tiktok.com/${id}`, new Date().toISOString(), downloadPolicy],
  );

const waitForJobStatus = (database, id, status) =>
  waitFor(async () => {
    const job = await database.get('SELECT * FROM download_jobs WHERE id = ?', [id]);
    return job?.status === status ? job : null;
  });

test('a profile scan copies the profile policy onto each new post job', async () => {
  const profilePolicy = JSON.stringify({
    video: { provider: 'musicaldown', fallback: false },
    photo: { provider: 'gallery-dl', fallback: true },
  });
  const { database, queue } = await setupQueue({
    scanProfile: async () => [
      { id: '11', url: 'https://www.tiktok.com/@alice/video/11' },
      { id: '12', url: 'https://www.tiktok.com/@alice/video/12' },
    ],
  });
  await insertChannel(database, '@alice', profilePolicy);

  const created = await queue.enqueue('https://www.tiktok.com/@alice', 'channel');
  await waitForJobStatus(database, created.id, 'completed');
  const postJobs = await waitFor(async () => {
    const rows = await database.all("SELECT status, download_policy FROM download_jobs WHERE type = 'post'");
    return rows.length === 2 && rows.every((row) => row.status === 'completed') ? rows : null;
  });

  assert.deepEqual(postJobs.map((row) => row.download_policy), [profilePolicy, profilePolicy]);
  await waitFor(() => !queue.state().isProcessing);
  await database.close();
});

test('a profile with no policy queues posts without one, so the registry defaults apply', async () => {
  const calls = [];
  const { database, queue } = await setupQueue({
    scanProfile: async () => [{ id: '21', url: 'https://www.tiktok.com/@bob/video/21' }],
    downloadPost: async (url, onProgress, options) => {
      calls.push(options.policy);
    },
  });
  await insertChannel(database, '@bob', null);

  const created = await queue.enqueue('https://www.tiktok.com/@bob', 'channel');
  await waitForJobStatus(database, created.id, 'completed');
  await waitFor(() => calls.length === 1);

  const job = await database.get("SELECT download_policy FROM download_jobs WHERE type = 'post'");
  assert.equal(job.download_policy, null);
  assert.deepEqual(calls, [null]);
  await waitFor(() => !queue.state().isProcessing);
  await database.close();
});

test('posts already queued keep their policy when a later scan finds them', async () => {
  const queuedPolicy = JSON.stringify({ video: { provider: 'gallery-dl', fallback: false } });
  const { database, queue } = await setupQueue({
    scanProfile: async () => [{ id: '31', url: 'https://www.tiktok.com/@carol/video/31' }],
  });
  await insertChannel(database, '@carol', JSON.stringify({ video: { provider: 'musicaldown', fallback: true } }));
  await database.run(
    `INSERT INTO download_jobs (url, type, status, created_at, max_attempts, next_attempt_at, download_policy)
     VALUES (?, 'post', 'pending', ?, 3, '2999-01-01T00:00:00.000Z', ?)`,
    ['https://www.tiktok.com/@carol/video/31', new Date().toISOString(), queuedPolicy],
  );

  const created = await queue.enqueue('https://www.tiktok.com/@carol', 'channel');
  await waitForJobStatus(database, created.id, 'completed');

  const job = await database.get("SELECT download_policy FROM download_jobs WHERE url = 'https://www.tiktok.com/@carol/video/31'");
  assert.equal(job.download_policy, queuedPolicy);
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
