import assert from 'node:assert/strict';
import test from 'node:test';
import { createDownloadQueue } from './download-queue.js';
import {
  createCatalogSchema,
  createQueueSchema,
  createTestDatabase,
} from './tests/helpers/database.js';

const waitFor = async (predicate, timeoutMs = 2000) => {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Timed out waiting for queue state');
};

const setup = async (acquisition) => {
  const database = createTestDatabase();
  await createCatalogSchema(database);
  await createQueueSchema(database);
  const queue = createDownloadQueue({
    database,
    acquisition: {
      scanProfile: async () => [],
      downloadGallery: async () => {},
      downloadPost: async () => {},
      ...acquisition,
    },
  });
  return { database, queue };
};

const insertPost = (database, id, channelId) =>
  database.run(
    'INSERT INTO posts (id, channel_id, type, url, downloaded_at) VALUES (?, ?, ?, ?, ?)',
    [id, channelId, 'video', `https://www.tiktok.com/@${channelId}/video/${id}`, new Date().toISOString()],
  );

test('a likes scan links archived and already-queued posts and queues only new ones', async () => {
  const { database, queue } = await setup({
    scanProfile: async () => [
      { id: '11', url: 'https://www.tiktok.com/@alice/video/11', media_kind: 'video' },
      { id: '12', url: 'https://www.tiktok.com/@bob/video/12', media_kind: 'slideshow' },
      { id: '13', url: 'https://www.tiktok.com/@carol/video/13', media_kind: 'video' },
    ],
  });
  await insertPost(database, '11', '@alice');
  // A job for post 13 that is already queued but not due yet, so it stays pending.
  await database.run(
    `INSERT INTO download_jobs (url, type, status, created_at, max_attempts, next_attempt_at)
     VALUES (?, 'post', 'pending', ?, 3, '2999-01-01T00:00:00.000Z')`,
    ['https://www.tiktok.com/@carol/video/13', new Date().toISOString()],
  );

  const created = await queue.enqueue('https://www.tiktok.com/@jana_void/liked', 'channel', {
    source: 'likes',
    channelId: '@jana_void',
  });
  await waitFor(async () => {
    const job = await database.get('SELECT status FROM download_jobs WHERE id = ?', [created.id]);
    return job?.status === 'completed';
  });

  const links = await database.all(
    "SELECT post_id FROM post_sources WHERE channel_id = '@jana_void' AND source = 'likes' ORDER BY post_id",
  );
  assert.deepEqual(links.map((row) => row.post_id), ['11', '12', '13']);

  const newJob = await database.get(
    "SELECT url, source, channel_id, media_kind FROM download_jobs WHERE url = 'https://www.tiktok.com/@bob/video/12'",
  );
  assert.equal(newJob.source, 'likes');
  assert.equal(newJob.channel_id, '@jana_void');
  assert.equal(newJob.media_kind, 'slideshow');

  const carolJobs = await database.all(
    "SELECT id FROM download_jobs WHERE url = 'https://www.tiktok.com/@carol/video/13'",
  );
  assert.equal(carolJobs.length, 1, 'an already-queued post is not queued twice');
  await waitFor(() => !queue.state().isProcessing);
  await database.close();
});

test('a download job passes its owner, source, and media kind to the downloader and links the post', async () => {
  const calls = [];
  const { database, queue } = await setup({
    downloadPost: async (url, onProgress, options) => {
      calls.push(options);
      return { id: '21', channel_id: '@galtsevaxx' };
    },
  });

  const created = await queue.enqueue('https://www.tiktok.com/@galtsevaxx/video/21', 'post', {
    channelId: '@jana_void',
    source: 'likes',
    mediaKind: 'video',
  });
  await waitFor(async () => {
    const job = await database.get('SELECT status FROM download_jobs WHERE id = ?', [created.id]);
    return job?.status === 'completed';
  });

  assert.equal(calls.length, 1);
  assert.deepEqual(
    { owner: calls[0].owner, source: calls[0].source, mediaKind: calls[0].mediaKind },
    { owner: '@jana_void', source: 'likes', mediaKind: 'video' },
  );
  const link = await database.get(
    "SELECT * FROM post_sources WHERE post_id = '21'",
  );
  assert.deepEqual(
    { channel_id: link.channel_id, source: link.source },
    { channel_id: '@jana_void', source: 'likes' },
  );
  await waitFor(() => !queue.state().isProcessing);
  await database.close();
});

test('a manual download is linked to its own profile source', async () => {
  const { database, queue } = await setup({
    downloadPost: async () => ({ id: '31', channel_id: '@alice' }),
  });

  const created = await queue.enqueue('https://www.tiktok.com/@alice/video/31', 'post');
  await waitFor(async () => {
    const job = await database.get('SELECT status FROM download_jobs WHERE id = ?', [created.id]);
    return job?.status === 'completed';
  });

  const link = await database.get("SELECT * FROM post_sources WHERE post_id = '31'");
  assert.deepEqual(
    { channel_id: link.channel_id, source: link.source },
    { channel_id: '@alice', source: 'profile' },
  );
  await waitFor(() => !queue.state().isProcessing);
  await database.close();
});
