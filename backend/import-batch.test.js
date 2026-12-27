import assert from 'node:assert/strict';
import test from 'node:test';
import { createDownloadQueue } from './download-queue.js';
import {
  createCatalogSchema,
  createQueueSchema,
  createTestDatabase,
} from './tests/helpers/database.js';
import {
  getBatchStatus,
  submitImportBatch,
} from './import-batch.js';
import * as importBatchRepo from './repositories/import-batch-repository.js';

const waitFor = async (predicate, timeoutMs = 5000) => {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('Timed out waiting for condition');
};

const makeUrls = (count) =>
  Array.from(
    { length: count },
    (_, index) => `https://www.tiktok.com/@user/video/${index + 1}`,
  ).join('\n');

test('submitImportBatch enqueues one import job that expands to post jobs', async () => {
  const database = createTestDatabase();
  await createCatalogSchema(database);
  await createQueueSchema(database);
  const downloaded = [];
  const queue = createDownloadQueue({
    database,
    acquisition: {
      scanProfile: async () => [],
      downloadPost: async (url) => {
        downloaded.push(url);
      },
    },
  });

  const text = makeUrls(3);
  const result = await submitImportBatch(queue, database, text, {
    policyJson: null,
    resolvedPolicy: null,
  });
  assert.equal(result.batch.total, 3);
  assert.ok(result.importJob?.id);

  await waitFor(async () => {
    const importJob = await database.get('SELECT status FROM download_jobs WHERE type = ?', [
      'import',
    ]);
    return importJob?.status === 'completed' ? importJob : null;
  });

  const postJobs = await database.all(
    "SELECT url, status FROM download_jobs WHERE type = 'post' ORDER BY url",
  );
  assert.equal(postJobs.length, 3);
  assert.ok(postJobs.every((row) => row.status === 'completed'));

  const status = await getBatchStatus(database, result.batch.id);
  assert.equal(status.enqueued, 3);
  assert.equal(status.pending, 0);
  assert.equal(status.status, 'completed');
  await waitFor(() => !queue.state().isProcessing);
  await database.close();
});

test('import batch marks duplicate active jobs as skipped items', async () => {
  const database = createTestDatabase();
  await createCatalogSchema(database);
  await createQueueSchema(database);
  const queue = createDownloadQueue({
    database,
    acquisition: { scanProfile: async () => [], downloadPost: async () => {} },
  });

  const url = 'https://www.tiktok.com/@a/video/1';
  queue.pause();
  const result = await submitImportBatch(queue, database, url, {
    policyJson: null,
    resolvedPolicy: null,
  });
  await queue.enqueue(url, 'post', { source: 'manual' });

  queue.resume();
  await waitFor(async () => {
    const job = await database.get('SELECT status FROM download_jobs WHERE type = ?', ['import']);
    return job?.status === 'completed';
  });

  const item = await database.get(
    'SELECT state FROM import_batch_items WHERE batch_id = ?',
    [result.batch.id],
  );
  assert.equal(item.state, 'skipped');
  await waitFor(() => !queue.state().isProcessing);
  await database.close();
});

test('cancelling import job skips pending batch items', async () => {
  const database = createTestDatabase();
  await createCatalogSchema(database);
  await createQueueSchema(database);

  const queue = createDownloadQueue({
    database,
    acquisition: { scanProfile: async () => [], downloadPost: async () => {} },
  });

  queue.pause();
  const text = makeUrls(5);
  const result = await submitImportBatch(queue, database, text, {
    policyJson: null,
    resolvedPolicy: null,
  });

  await queue.cancel(result.importJob.id);

  const counts = await importBatchRepo.countItemsByState(database.all, result.batch.id);
  assert.equal(counts.enqueued, 0);
  assert.equal(counts.pending, 0);
  assert.equal(counts.skipped, 5);
  const batch = await importBatchRepo.getBatchById(database.get, result.batch.id);
  assert.equal(batch.status, 'cancelled');
  await database.close();
});