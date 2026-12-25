import assert from 'node:assert/strict';
import test from 'node:test';
import { createArchiveDirectory } from './archive-naming.js';
import { detectUrlType, normalizeProfileUrl, profileSourceFromUrl } from './identity.js';
import { resolveMediaKind } from './media-kind.js';
import { parsePostsQuery, parseProviderBody, parseSourceParam, parseSourcesBody } from './validation.js';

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

test('reposts URLs keep their /reposts suffix and map to the reposts source', () => {
  assert.equal(
    normalizeProfileUrl('https://www.tiktok.com/@jana_void/reposts/'),
    'https://www.tiktok.com/@jana_void/reposts',
  );
  assert.equal(normalizeProfileUrl('@jana_void/reposts'), 'https://www.tiktok.com/@jana_void/reposts');
  assert.equal(profileSourceFromUrl('https://www.tiktok.com/@jana_void/reposts'), 'reposts');
  assert.deepEqual(detectUrlType('https://www.tiktok.com/@jana_void/reposts'), {
    url: 'https://www.tiktok.com/@jana_void/reposts',
    type: 'channel',
  });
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

test('archive directories are per author: videos flat, slideshows in their post folder', () => {
  assert.equal(createArchiveDirectory({ creator: '@jana_void', mediaKind: 'video' }), 'jana_void/videos');
  assert.equal(
    createArchiveDirectory({ creator: '@galtsevaxx', mediaKind: 'video' }),
    'galtsevaxx/videos',
  );
  assert.equal(
    createArchiveDirectory({
      creator: '@jana_void',
      mediaKind: 'slideshow',
      postFolder: 'jana_void_123',
    }),
    'jana_void/photos/jana_void_123',
  );
  assert.equal(
    createArchiveDirectory({ creator: '@meli_15304', mediaKind: 'slideshow', postFolder: 'meli_15304_7686' }),
    'meli_15304/photos/meli_15304_7686',
  );
  assert.equal(createArchiveDirectory({ creator: '@alice' }), 'alice/videos');
  assert.throws(() => createArchiveDirectory({ mediaKind: 'video' }), /requires a creator/);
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
  assert.deepEqual(parseSourcesBody(['reposts']), ['reposts']);
  assert.throws(() => parseSourcesBody(['favorites']), /profile, likes, or reposts/);
  assert.throws(() => parseSourcesBody('likes'), /must be a list/);
  assert.equal(parseSourceParam('likes'), 'likes');
  assert.equal(parseSourceParam('reposts'), 'reposts');
  assert.throws(() => parseSourceParam('favorites'), /profile, likes, or reposts/);
});

test('a source provider is optional and must be one of the four provider choices', () => {
  assert.equal(parseProviderBody(undefined), undefined);
  assert.equal(parseProviderBody(' yt-dlp '), 'yt-dlp');
  assert.equal(parseProviderBody('auto'), 'auto');
  assert.throws(() => parseProviderBody('ytdlp'), /provider must be one of auto, musicaldown, yt-dlp, gallery-dl/);
});

test('posts query accepts a source filter and rejects unknown sources', () => {
  assert.equal(parsePostsQuery({ source: 'likes' }).source, 'likes');
  assert.equal(parsePostsQuery({}).source, '');
  assert.equal(parsePostsQuery({ source: 'reposts' }).source, 'reposts');
  assert.throws(() => parsePostsQuery({ source: 'favorites' }), /source is not supported/);
});
