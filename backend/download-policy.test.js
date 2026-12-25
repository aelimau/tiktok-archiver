import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_DOWNLOAD_POLICY,
  mergeDownloadPolicy,
  readStoredPolicy,
  resolveDownloadPolicy,
  serializeDownloadPolicy,
} from './download-policy.js';

test('the default policy is ytdlp for video and gallery-dl for photo, with fallback on', () => {
  assert.deepEqual(resolveDownloadPolicy(null), {
    video: { provider: 'ytdlp', fallback: true },
    photo: { provider: 'gallery-dl', fallback: true },
  });
  assert.deepEqual(resolveDownloadPolicy(undefined), DEFAULT_DOWNLOAD_POLICY);
});

test('a partial policy keeps the default for every field it leaves out', () => {
  assert.deepEqual(resolveDownloadPolicy({ photo: { provider: 'musicaldown' } }), {
    video: { provider: 'ytdlp', fallback: true },
    photo: { provider: 'musicaldown', fallback: true },
  });
  assert.deepEqual(resolveDownloadPolicy({ video: { fallback: false } }).video, {
    provider: 'ytdlp',
    fallback: false,
  });
});

test('merging changes only the kinds and fields that were sent', () => {
  const current = resolveDownloadPolicy({ photo: { provider: 'musicaldown', fallback: false } });
  assert.deepEqual(mergeDownloadPolicy(current, { video: { provider: 'ytdlp' } }), {
    video: { provider: 'ytdlp', fallback: true },
    photo: { provider: 'musicaldown', fallback: false },
  });
});

test('stored policies round-trip through JSON and unreadable text falls back to no policy', () => {
  const policy = resolveDownloadPolicy({ video: { provider: 'gallery-dl', fallback: false } });
  assert.deepEqual(readStoredPolicy(serializeDownloadPolicy(policy)), policy);
  assert.equal(serializeDownloadPolicy(null), null);
  assert.equal(readStoredPolicy(null), null);
  assert.equal(readStoredPolicy('{broken'), null);
  assert.equal(readStoredPolicy('[1,2]'), null);
});
