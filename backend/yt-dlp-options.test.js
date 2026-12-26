import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ARCHIVAL_VIDEO_FORMAT,
  buildArchivalVideoArgs,
} from './yt-dlp-options.js';

test('yt-dlp video selection uses archival best-quality format', () => {
  const args = buildArchivalVideoArgs('/downloads/video.%(ext)s');

  assert.equal(args[args.indexOf('--remux-video') + 1], 'mp4');
  assert.equal(args[args.indexOf('--format') + 1], ARCHIVAL_VIDEO_FORMAT);
  assert.equal(ARCHIVAL_VIDEO_FORMAT, 'bv*+ba/b');
  assert.ok(args.includes('--write-thumbnail'));
  assert.deepEqual(args.slice(args.indexOf('--merge-output-format'), args.indexOf('--merge-output-format') + 2), [
    '--merge-output-format',
    'mp4',
  ]);
});