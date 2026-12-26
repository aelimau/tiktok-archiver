import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'path';
import { probeVideoCodecs } from './media-probe.js';

test('probeVideoCodecs returns null when file cannot be probed', async () => {
  const missing = path.join(process.cwd(), 'nonexistent-probe-target.mp4');
  const result = await probeVideoCodecs(missing);
  assert.equal(result, null);
});