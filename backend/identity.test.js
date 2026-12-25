import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractUsername,
  normalizeHandle,
  normalizeProfileUrl,
  requireTikTokUsername,
  resolveIdentity,
} from './identity.js';

test('TikTok post identity is read from the URL, with metadata only as a fallback', () => {
  const url = 'https://www.tiktok.com/@alice/video/7512345678901234567';
  assert.deepEqual(resolveIdentity(url), { postId: '7512345678901234567', channelId: '@alice' });
  assert.deepEqual(
    resolveIdentity(url, { id: '999', uploader: 'bob', webpage_url: url }),
    { postId: '7512345678901234567', channelId: '@alice' },
  );
  assert.deepEqual(
    resolveIdentity('https://www.tiktok.com/@alice/photo/42'),
    { postId: '42', channelId: '@alice' },
  );
});

test('TikTok identity leaves the owner unknown instead of guessing a numeric one', () => {
  assert.equal(
    resolveIdentity('https://www.tiktok.com/@6669028751340666885/video/123').channelId,
    null,
  );
  assert.equal(
    resolveIdentity('https://www.tiktok.com/@6669028751340666885/video/123', { uploader: 'sophie' }).channelId,
    '@sophie',
  );
});

test('VSCO and generic identities keep their established ID shapes', () => {
  assert.deepEqual(
    resolveIdentity('https://vsco.co/alice/media/ABC123'),
    { postId: 'vsco_ABC123', channelId: 'alice' },
  );
  assert.equal(
    resolveIdentity('https://example.com/a', { extractor_key: 'Youtube', id: 'xyz' }).postId,
    'Youtube_xyz',
  );
  assert.match(resolveIdentity('https://example.com/a').postId, /^example\.com_[0-9a-f]{16}$/);
});

test('extractUsername ignores numeric profile IDs and uses the metadata username', () => {
  assert.equal(extractUsername(
    'https://www.tiktok.com/@6669028751340666885/video/123',
    {
      webpage_url: 'https://www.tiktok.com/@6669028751340666885/video/123',
      uploader: 'sophiexspinello',
      uploader_id: '6669028751340666885'
    }
  ), '@sophiexspinello');
});

test('extractUsername prefers a readable URL username over numeric metadata', () => {
  assert.equal(extractUsername(
    'https://www.tiktok.com/@sophiexspinello/video/123',
    { uploader: '6669028751340666885', uploader_id: '6669028751340666885' }
  ), '@sophiexspinello');
});

test('numeric IDs cannot be normalized as profile usernames', () => {
  assert.throws(() => normalizeHandle('6669028751340666885'), /numeric profile IDs/);
  assert.throws(
    () => normalizeProfileUrl('https://www.tiktok.com/@6669028751340666885'),
    /numeric profile IDs/
  );
});

test('profile URLs are canonicalized to their readable username', () => {
  assert.equal(
    normalizeProfileUrl('https://m.tiktok.com/@sophiexspinello?lang=en'),
    'https://www.tiktok.com/@sophiexspinello'
  );
});

test('downloads fail before path creation when no readable username is available', () => {
  assert.throws(
    () => requireTikTokUsername('https://www.tiktok.com/@6669028751340666885/video/123'),
    /refusing to create a numeric or unknown profile folder/
  );
});
