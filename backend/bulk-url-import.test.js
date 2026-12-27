import assert from 'node:assert/strict';
import test from 'node:test';
import { createDownloadQueue } from './download-queue.js';
import {
  createCatalogSchema,
  createQueueSchema,
  createTestDatabase,
} from './tests/helpers/database.js';
import {
  BULK_URL_MAX,
  enqueueBulkTargets,
  parseBulkUrlList,
  resolveBulkInputText,
} from './bulk-url-import.js';

test('parseBulkUrlList extracts URLs per line and dedupes', () => {
  const text = [
    'https://www.tiktok.com/@alice/video/111',
    'https://www.tiktok.com/@alice/video/111',
    'https://www.tiktok.com/@bob/video/222',
  ].join('\n');
  const parsed = parseBulkUrlList(text);
  assert.equal(parsed.targets.length, 2);
  assert.equal(parsed.stats.duplicatesRemoved, 1);
  assert.equal(parsed.counts.post, 2);
  assert.equal(parsed.counts.channel, 0);
});

test('parseBulkUrlList finds embedded URLs and classifies profiles', () => {
  const parsed = parseBulkUrlList(
    'See https://www.tiktok.com/@dana and also https://www.tiktok.com/@dana/liked',
  );
  assert.equal(parsed.targets.length, 2);
  assert.equal(parsed.counts.channel, 2);
});

test('parseBulkUrlList accepts VSCO links', () => {
  const parsed = parseBulkUrlList('https://vsco.co/alice/media/abc123def');
  assert.equal(parsed.targets.length, 1);
  assert.equal(parsed.targets[0].type, 'post');
});

test('parseBulkUrlList rejects tiktokv export hosts', () => {
  const parsed = parseBulkUrlList(
    'Link: https://www.tiktokv.com/share/video/7719367834148670728/',
  );
  assert.equal(parsed.targets.length, 0);
  assert.equal(parsed.errors.length, 1);
  assert.equal(parsed.errors[0].code, 'EXPORT_IMPORT');
  assert.match(parsed.errors[0].message, /export import/i);
});

test('parseBulkUrlList records invalid URLs with line numbers', () => {
  const parsed = parseBulkUrlList(
    'https://www.tiktok.com/@alice/video/1\nhttp://[::1',
  );
  assert.equal(parsed.targets.length, 1);
  assert.ok(parsed.errors.some((entry) => entry.code === 'INVALID_URL' && entry.line === 2));
});

test('parseBulkUrlList enforces unique URL cap', () => {
  const lines = Array.from(
    { length: BULK_URL_MAX + 1 },
    (_, index) => `https://www.tiktok.com/@user/video/${index + 1}`,
  );
  assert.throws(
    () => parseBulkUrlList(lines.join('\n')),
    (error) => error.code === 'BULK_LIMIT',
  );
});

test('resolveBulkInputText prefers text over urls array', () => {
  assert.equal(
    resolveBulkInputText({
      text: 'https://www.tiktok.com/@a/video/1',
      urls: ['https://example.com'],
    }),
    'https://www.tiktok.com/@a/video/1',
  );
});

test('resolveBulkInputText joins urls array', () => {
  const joined = resolveBulkInputText({
    urls: ['https://www.tiktok.com/@a/video/1', 'https://www.tiktok.com/@b/video/2'],
  });
  assert.match(joined, /@a/);
  assert.match(joined, /@b/);
});

test('enqueueBulkTargets queues unique URLs and skips duplicate pending jobs', async () => {
  const database = createTestDatabase();
  await createCatalogSchema(database);
  await createQueueSchema(database);
  const queue = createDownloadQueue({
    database,
    acquisition: { scanProfile: async () => [], downloadPost: async () => {} },
  });

  const parsed = parseBulkUrlList(
    [
      'https://www.tiktok.com/@a/video/1',
      'https://www.tiktok.com/@a/video/1',
      'https://www.tiktok.com/@b/video/2',
      'not valid',
    ].join('\n'),
  );
  assert.equal(parsed.targets.length, 2);

  const first = await enqueueBulkTargets(queue, parsed.targets, { downloadPolicy: null });
  assert.equal(first.summary.queued, 2);

  const second = await enqueueBulkTargets(queue, parsed.targets, { downloadPolicy: null });
  assert.equal(second.summary.skipped, 2);
  assert.equal(second.summary.queued, 0);
});