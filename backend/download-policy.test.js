import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_DOWNLOAD_POLICY,
  mergeDownloadPolicy,
  policyForSourceProvider,
  readStoredPolicy,
  resolveDownloadPolicy,
  serializeDownloadPolicy,
  sourceProviderFromPolicy,
} from './download-policy.js';
import { createProviderRegistry, defaultProviders } from './providers/index.js';

test('auto is the registry default chain, and each named provider is tried alone', () => {
  const supports = defaultProviders.supportsKind;
  assert.deepEqual(policyForSourceProvider('auto', supports), resolveDownloadPolicy(null));
  assert.deepEqual(policyForSourceProvider('musicaldown', supports), {
    video: { provider: 'musicaldown', fallback: false },
    photo: { provider: 'musicaldown', fallback: false },
  });
  assert.deepEqual(policyForSourceProvider('gallery-dl', supports), {
    video: { provider: 'gallery-dl', fallback: false },
    photo: { provider: 'gallery-dl', fallback: false },
  });
});

test('yt-dlp maps to the ytdlp registry id and takes the photo default where it cannot serve photos', () => {
  assert.deepEqual(policyForSourceProvider('yt-dlp', defaultProviders.supportsKind), {
    video: { provider: 'ytdlp', fallback: false },
    photo: { provider: 'gallery-dl', fallback: true },
  });
});

test('a named provider that the registry does not serve falls back to the kind defaults', () => {
  const registry = createProviderRegistry([]);
  assert.deepEqual(policyForSourceProvider('musicaldown', registry.supportsKind), DEFAULT_DOWNLOAD_POLICY);
});

test('a stored per-profile policy maps to the source provider it most resembles', () => {
  assert.equal(sourceProviderFromPolicy(null), 'auto');
  assert.equal(sourceProviderFromPolicy({ video: { provider: 'musicaldown', fallback: false } }), 'musicaldown');
  assert.equal(sourceProviderFromPolicy({ video: { provider: 'ytdlp', fallback: false } }), 'yt-dlp');
  assert.equal(sourceProviderFromPolicy({ video: { provider: 'gallery-dl', fallback: true } }), 'auto');
});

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
