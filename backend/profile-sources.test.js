import assert from 'node:assert/strict';
import test from 'node:test';
import { createArchiveDirectory } from './archive-naming.js';
import { detectUrlType, normalizeProfileUrl, profileSourceFromUrl } from './identity.js';
import { resolveMediaKind } from './downloader.js';
import { parsePostsQuery, parseSourceParam, parseSourcesBody } from './validation.js';

test('liked URLs keep their /liked suffix and map to the likes source', () => {
  assert.equal(
    normalizeProfileUrl('https://www.tiktok.com/@jana_void/liked'),
    'https://www.tiktok.com/@jana_void/liked',
  );
  assert.equal(normalizeProfileUrl('@jana_void/liked'), 'https://www.tiktok.com/@jana_void/liked');
  assert.equal(normalizeProfileUrl('@jana_void'), 'https://www.tiktok.com/@jana_void');
  assert.equal(profileSourceFromUrl('https://www.tiktok.com/@jana_void/liked/'), 'likes');
  assert.equal(profileSourceFromUrl('https://www.tiktok.com/@jana_void'), 'profile');
});

test('detectUrlType classifies profile and liked URLs as channels and video URLs as posts', () => {
  assert.deepEqual(detectUrlType('https://www.tiktok.com/@jana_void/liked'), {
    url: 'https://www.tiktok.com/@jana_void/liked',
    type: 'channel',
  });
  assert.deepEqual(detectUrlType('https://www.tiktok.com/@jana_void'), {
    url: 'https://www.tiktok.com/@jana_void',
    type: 'channel',
  });
  assert.equal(detectUrlType('https://www.tiktok.com/@jana_void/video/123').type, 'post');
});

test('archive directories separate profile and likes, with slideshows grouped by creator', () => {
  assert.equal(
    createArchiveDirectory({ owner: '@jana_void', source: 'profile', mediaKind: 'video' }),
    'jana_void/profile/videos',
  );
  assert.equal(
    createArchiveDirectory({ owner: '@jana_void', source: 'likes', mediaKind: 'video', creator: '@galtsevaxx' }),
    'jana_void/likes/videos',
  );
  assert.equal(
    createArchiveDirectory({
      owner: '@jana_void',
      source: 'profile',
      mediaKind: 'slideshow',
      creator: '@jana_void',
      postFolder: 'jana_void_123',
    }),
    'jana_void/profile/photos/@jana_void/jana_void_123',
  );
  assert.equal(
    createArchiveDirectory({
      owner: '@jana_void',
      source: 'likes',
      mediaKind: 'slideshow',
      creator: '@meli_15304',
      postFolder: 'meli_15304_7686',
    }),
    'jana_void/likes/photos/@meli_15304/meli_15304_7686',
  );
  assert.equal(createArchiveDirectory({ owner: '@alice', mediaKind: 'video' }), 'alice/profile/videos');
  assert.throws(
    () => createArchiveDirectory({ owner: '@alice', source: 'reposts' }),
    /Unsupported archive source/,
  );
});

test('slideshows are never routed as video', () => {
  assert.equal(resolveMediaKind('https://www.tiktok.com/@a/photo/1', {}, undefined), 'slideshow');
  assert.equal(resolveMediaKind('https://www.tiktok.com/@a/video/1', {}, 'slideshow'), 'slideshow');
  assert.equal(resolveMediaKind('https://www.tiktok.com/@a/video/1', {}, 'video'), 'video');
  assert.equal(
    resolveMediaKind('https://www.tiktok.com/@a/video/1', { vcodec: 'none', formats: [{}] }),
    'slideshow',
  );
  assert.equal(
    resolveMediaKind('https://www.tiktok.com/@a/video/1', { vcodec: 'h264', formats: [{}, {}] }),
    'video',
  );
  assert.equal(resolveMediaKind('https://www.tiktok.com/@a/video/1', {}), 'video');
});

test('sources default to profile and reject empty or unknown lists', () => {
  assert.deepEqual(parseSourcesBody(undefined), ['profile']);
  assert.deepEqual(parseSourcesBody(['profile', 'likes', 'likes']), ['profile', 'likes']);
  assert.throws(() => parseSourcesBody([]), /at least one source/);
  assert.throws(() => parseSourcesBody(['reposts']), /profile or likes/);
  assert.throws(() => parseSourcesBody('likes'), /must be a list/);
  assert.equal(parseSourceParam('likes'), 'likes');
  assert.throws(() => parseSourceParam('favorites'), /profile or likes/);
});

test('posts query accepts a source filter and rejects unknown sources', () => {
  assert.equal(parsePostsQuery({ source: 'likes' }).source, 'likes');
  assert.equal(parsePostsQuery({}).source, '');
  assert.throws(() => parsePostsQuery({ source: 'reposts' }), /source is not supported/);
});
