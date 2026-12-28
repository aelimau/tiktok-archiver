import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createDownloadQueue } from './download-queue.js';
import {
  createCatalogSchema,
  createQueueSchema,
  createTestDatabase,
} from './tests/helpers/database.js';
import {
  parseExportInput,
  parseExportJson,
  parseExportTxt,
  previewExportImport,
  submitExportImport,
} from './tiktok-export-import.js';
import { parseBulkUrlList } from './bulk-url-import.js';
import * as importBatchRepo from './repositories/import-batch-repository.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RAW_DIR = path.join(__dirname, '../debug/bulk_url_import/example_data/raw');

const waitFor = async (predicate, timeoutMs = 5000) => {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('Timed out waiting for condition');
};

const readRaw = (name) => fs.readFileSync(path.join(RAW_DIR, name), 'utf8');

test('parseExportTxt reads Like List fixture refs and unique ids', () => {
  const text = readRaw('Like List.txt');
  const parsed = parseExportTxt(text);
  assert.equal(parsed.refs.length, 3);
  assert.equal(new Set(parsed.refs.map((ref) => ref.videoId)).size, 3);
  assert.equal(parsed.refs[0].shareUrl, 'https://www.tiktokv.com/share/video/7719367834148670728/');
});

test('parseExportJson reads Like List and Favorite Videos sections', () => {
  const text = readRaw('user_data_tiktok.json');
  const parsed = parseExportJson(text, ['likes', 'favoriteVideos']);
  assert.equal(parsed.sectionCounts.likes, 3);
  assert.equal(parsed.sectionCounts.favoriteVideos, 3);
  assert.equal(parsed.refs.length, 6);
});

test('parseExportInput dedupes the same video id across JSON sections', () => {
  const text = JSON.stringify({
    'Likes and Favorites': {
      'Like List': {
        ItemFavoriteList: [{ link: 'https://www.tiktokv.com/share/video/111/' }],
      },
      'Favorite Videos': {
        FavoriteVideoList: [{ Link: 'https://www.tiktokv.com/share/video/111/' }],
      },
    },
  });
  const parsed = parseExportInput({ format: 'json', text });
  assert.equal(parsed.stats.refs, 2);
  assert.equal(parsed.stats.uniqueVideoIds, 1);
  assert.equal(parsed.stats.duplicatesRemoved, 1);
});

test('previewExportImport does not fetch unless resolveSample is set', async () => {
  let fetches = 0;
  const preview = await previewExportImport(
    { format: 'txt', text: readRaw('Like List.txt') },
    {
      fetchImpl: async () => {
        fetches += 1;
        throw new Error('preview must not fetch');
      },
    },
  );
  assert.equal(fetches, 0);
  assert.equal(preview.stats.uniqueVideoIds, 3);
  assert.equal(preview.sampleResolutions, undefined);
});

test('previewExportImport resolveSample fetches at most the requested ids', async () => {
  const fetched = [];
  const preview = await previewExportImport(
    { format: 'txt', text: readRaw('Favorite Videos.txt'), resolveSample: 1 },
    {
      delayMs: 0,
      cookieHeader: '',
      fetchImpl: async (url) => {
        fetched.push(url);
        const videoId = url.split('/').pop();
        const payload = {
          __DEFAULT_SCOPE__: {
            'webapp.video-detail': {
              statusCode: 0,
              itemInfo: { itemStruct: { id: videoId, author: { uniqueId: 'creator' } } },
            },
          },
        };
        return {
          status: 200,
          text: async () =>
            `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">${JSON.stringify(payload)}</script>`,
        };
      },
    },
  );
  assert.equal(fetched.length, 1);
  assert.equal(preview.sampleResolutions.length, 1);
  assert.match(preview.sampleResolutions[0].canonicalUrl, /tiktok\.com\/@creator\/video\//);
});

test('bulk paste still rejects tiktokv export hosts', () => {
  const parsed = parseBulkUrlList(readRaw('Like List.txt'));
  assert.equal(parsed.targets.length, 0);
  assert.ok(parsed.errors.every((entry) => entry.code === 'EXPORT_IMPORT'));
});

const mockResolver = (fetches, { failIds = new Set() } = {}) => async (uniqueIds) => {
  const outcomes = new Map();
  for (const videoId of uniqueIds) {
    fetches.push(videoId);
    if (failIds.has(String(videoId))) {
      outcomes.set(String(videoId), {
        ok: false,
        status: 'not_found',
        detail: 'video unavailable (statusCode=10222)',
        canonicalUrl: null,
      });
    } else {
      outcomes.set(String(videoId), {
        ok: true,
        status: 'ok',
        canonicalUrl: `https://www.tiktok.com/@creator/video/${videoId}`,
      });
    }
  }
  return outcomes;
};

test('export submit resolves share URLs in the worker and enqueues canonical posts', async () => {
  const database = createTestDatabase();
  await createCatalogSchema(database);
  await createQueueSchema(database);
  const fetches = [];
  const downloaded = [];
  const queue = createDownloadQueue({
    database,
    resolveExportVideoIds: mockResolver(fetches),
    acquisition: {
      scanProfile: async () => [],
      downloadPost: async (url) => {
        downloaded.push(url);
      },
    },
  });

  const result = await submitExportImport(
    queue,
    database,
    { format: 'txt', text: readRaw('Like List.txt') },
    { policyJson: null, resolvedPolicy: null, label: 'TikTok export' },
  );
  assert.equal(result.batch.total, 3);
  assert.ok(result.importJob?.id);

  await waitFor(async () => {
    const importJob = await database.get('SELECT status FROM download_jobs WHERE type = ?', [
      'import',
    ]);
    return importJob?.status === 'completed' ? importJob : null;
  });

  const postJobs = await database.all(
    "SELECT url FROM download_jobs WHERE type = 'post' ORDER BY url",
  );
  assert.equal(postJobs.length, 3);
  assert.ok(postJobs.every((row) => row.url.startsWith('https://www.tiktok.com/@creator/video/')));
  assert.equal(fetches.length, 3);

  await waitFor(() => downloaded.length === 3);
  assert.ok(downloaded.every((url) => url.includes('tiktok.com/@creator/video/')));
  await waitFor(() => !queue.state().isProcessing);
  await database.close();
});

test('worker resolves duplicate video ids with one fetch', async () => {
  const database = createTestDatabase();
  await createCatalogSchema(database);
  await createQueueSchema(database);
  const fetches = [];
  const queue = createDownloadQueue({
    database,
    resolveExportVideoIds: mockResolver(fetches),
    acquisition: { scanProfile: async () => [], downloadPost: async () => {} },
  });

  const { id: batchId } = await importBatchRepo.insertBatch(database.run, {
    policyJson: null,
    label: 'TikTok export',
    statsJson: null,
  });
  await importBatchRepo.insertBatchItems(database.run, batchId, [
    {
      url: 'https://www.tiktokv.com/share/video/111/',
      shareUrl: 'https://www.tiktokv.com/share/video/111/',
      videoId: '111',
      type: 'post',
      state: 'pending_resolve',
    },
    {
      url: 'https://www.tiktokv.com/share/video/111/',
      shareUrl: 'https://www.tiktokv.com/share/video/111/',
      videoId: '111',
      type: 'post',
      state: 'pending_resolve',
    },
  ]);

  queue.pause();
  const importJob = await queue.enqueue(`import://batch/${batchId}`, 'import', {
    importBatchId: batchId,
    maxAttempts: 1,
  });
  await importBatchRepo.setBatchImportJobId(database.run, batchId, importJob.id);
  queue.resume();

  await waitFor(async () => {
    const job = await database.get('SELECT status FROM download_jobs WHERE id = ?', [importJob.id]);
    return job?.status === 'completed';
  });

  assert.deepEqual(fetches, ['111']);
  const items = await database.all(
    'SELECT state, url FROM import_batch_items WHERE batch_id = ? ORDER BY ordinal',
    [batchId],
  );
  assert.equal(items.length, 2);
  assert.ok(items.every((item) => item.url === 'https://www.tiktok.com/@creator/video/111'));
  const states = items.map((item) => item.state).sort();
  assert.deepEqual(states, ['enqueued', 'skipped']);
  await waitFor(() => !queue.state().isProcessing);
  await database.close();
});

test('unavailable export video is invalid and siblings still enqueue', async () => {
  const database = createTestDatabase();
  await createCatalogSchema(database);
  await createQueueSchema(database);
  const fetches = [];
  const queue = createDownloadQueue({
    database,
    resolveExportVideoIds: mockResolver(fetches, { failIds: new Set(['222']) }),
    acquisition: { scanProfile: async () => [], downloadPost: async () => {} },
  });

  const text = [
    'Date: 2026-01-01 00:00:00 UTC',
    'Link: https://www.tiktokv.com/share/video/111/',
    '',
    'Date: 2026-01-01 00:00:01 UTC',
    'Link: https://www.tiktokv.com/share/video/222/',
    '',
  ].join('\n');

  await submitExportImport(
    queue,
    database,
    { format: 'txt', text },
    { policyJson: null, resolvedPolicy: null },
  );

  await waitFor(async () => {
    const importJob = await database.get('SELECT status FROM download_jobs WHERE type = ?', [
      'import',
    ]);
    return importJob?.status === 'completed' ? importJob : null;
  });

  const items = await database.all(
    'SELECT video_id, state, resolve_error FROM import_batch_items ORDER BY ordinal',
  );
  assert.equal(items[0].state, 'enqueued');
  assert.equal(items[1].state, 'invalid');
  assert.match(items[1].resolve_error, /unavailable/);

  const postJobs = await database.all("SELECT url FROM download_jobs WHERE type = 'post'");
  assert.equal(postJobs.length, 1);
  assert.equal(postJobs[0].url, 'https://www.tiktok.com/@creator/video/111');
  await waitFor(() => !queue.state().isProcessing);
  await database.close();
});
