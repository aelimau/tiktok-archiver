import assert from 'node:assert/strict';
import test from 'node:test';
import { createProviderRegistry, defaultProviders } from './index.js';

const adapter = (id, extra = {}) => ({
  id,
  label: id,
  kinds: ['video'],
  supports: () => true,
  acquire: async () => ({ files: [], kind: 'video', metadata: {} }),
  ...extra,
});

test('the default registry declares which kinds each provider serves', () => {
  assert.deepEqual(defaultProviders.list('video').map((p) => p.id), ['ytdlp', 'musicaldown', 'gallery-dl']);
  assert.deepEqual(defaultProviders.list('photo').map((p) => p.id), ['musicaldown', 'gallery-dl']);
  assert.equal(defaultProviders.supportsKind('ytdlp', 'photo'), false);
  assert.equal(defaultProviders.supportsKind('gallery-dl', 'photo'), true);
  assert.equal(defaultProviders.supportsKind('nope', 'video'), false);
});

test('musicaldown only supports TikTok URLs and gallery-dl supports any HTTP URL', () => {
  const musicaldown = defaultProviders.forKind('video').find((p) => p.id === 'musicaldown');
  const galleryDl = defaultProviders.forKind('video').find((p) => p.id === 'gallery-dl');
  assert.equal(musicaldown.supports('https://www.tiktok.com/@a/video/1', 'video'), true);
  assert.equal(musicaldown.supports('https://vsco.co/a/media/1', 'video'), false);
  assert.equal(galleryDl.supports('https://vsco.co/a/media/1', 'video'), true);
  assert.equal(galleryDl.supports('ftp://example.com/file', 'video'), false);
});

test('a registry lists only the providers that serve the requested kind', () => {
  const registry = createProviderRegistry([
    adapter('video-only'),
    adapter('both', { kinds: ['video', 'photo'] }),
  ]);
  assert.deepEqual(registry.list('photo'), [{ id: 'both', label: 'both', kinds: ['video', 'photo'] }]);
  assert.equal(registry.list().length, 2);
});

test('a registry rejects malformed or duplicate providers', () => {
  assert.throws(() => createProviderRegistry([adapter('a'), adapter('a')]), /Duplicate download provider: a/);
  assert.throws(() => createProviderRegistry([{ id: 'x', kinds: ['video'] }]), /Invalid download provider: x/);
});
