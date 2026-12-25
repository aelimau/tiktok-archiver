import assert from 'node:assert/strict';
import test from 'node:test';
import { detectKindFromUrl, settingsKindFor } from './media-kind.js';

test('detectKindFromUrl reads photo and video from the URL path only', () => {
  assert.equal(detectKindFromUrl('https://www.tiktok.com/@alice/photo/1'), 'photo');
  assert.equal(detectKindFromUrl('https://www.tiktok.com/@alice/video/1'), 'video');
  assert.equal(detectKindFromUrl('https://www.tiktok.com/@alice/video/1?photo=1'), 'video');
  assert.equal(detectKindFromUrl('https://vsco.co/alice/media/abc123'), 'unknown');
  assert.equal(detectKindFromUrl('https://www.tiktok.com/@alice'), 'unknown');
  assert.equal(detectKindFromUrl('not a url'), 'unknown');
});

test('settingsKindFor routes photo URLs and scan slideshow hints to the photo column', () => {
  assert.equal(settingsKindFor('https://www.tiktok.com/@alice/photo/1'), 'photo');
  assert.equal(settingsKindFor('https://www.tiktok.com/@alice/video/1', 'slideshow'), 'photo');
  assert.equal(settingsKindFor('https://www.tiktok.com/@alice/video/1', 'video'), 'video');
  assert.equal(settingsKindFor('https://vsco.co/alice/media/abc123'), 'video');
});
