import test from 'node:test';
import assert from 'node:assert/strict';
import { browserPlayableFromVideoCodec } from './browser-playback.js';

test('browserPlayableFromVideoCodec maps known codecs', () => {
  assert.equal(browserPlayableFromVideoCodec('h264'), true);
  assert.equal(browserPlayableFromVideoCodec('H264'), true);
  assert.equal(browserPlayableFromVideoCodec('hevc'), false);
  assert.equal(browserPlayableFromVideoCodec('h265'), false);
  assert.equal(browserPlayableFromVideoCodec('hev1'), false);
  assert.equal(browserPlayableFromVideoCodec('vp9'), null);
  assert.equal(browserPlayableFromVideoCodec(null), null);
  assert.equal(browserPlayableFromVideoCodec(''), null);
});