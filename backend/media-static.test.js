import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';

test('archive media static serves dot-prefixed video filenames', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tiktok-media-static-'));
  const videoDir = path.join(root, '.tootired_4u', 'videos');
  fs.mkdirSync(videoDir, { recursive: true });
  const videoName = '.tootired_4u_7603958229856423199.mp4';
  fs.writeFileSync(path.join(videoDir, videoName), 'not-really-mp4');

  const app = express();
  app.use('/media', express.static(root, { dotfiles: 'allow' }));

  const server = app.listen(0);
  t.after(() => {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const { port } = server.address();
  const url = `http://127.0.0.1:${port}/media/.tootired_4u/videos/${videoName}`;
  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.notEqual(response.headers.get('content-type'), 'text/html; charset=UTF-8');
  assert.equal(await response.text(), 'not-really-mp4');
});