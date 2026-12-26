import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';

import { createCookiesStore } from '../cookies-store.js';
import { createSystemRoutes } from './system-routes.js';

const listen = (app) =>
  new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
    server.on('error', reject);
  });

const request = (server, method, urlPath, body) =>
  new Promise((resolve, reject) => {
    const { port } = server.address();
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: payload
          ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
          : {},
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          let parsed = null;
          if (raw && res.headers['content-type']?.includes('application/json')) {
            parsed = JSON.parse(raw);
          }
          resolve({
            status: res.statusCode,
            body: parsed,
            raw,
          });
        });
      },
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });

const baseDeps = (cookiesStore) => ({
  cookiesStore,
  getSystemStatus: async () => ({
    cookies: cookiesStore.getStatus(),
  }),
  queue: { state: () => ({}), summary: async () => ({}) },
  monitorState: () => ({}),
  startedAt: new Date().toISOString(),
  dataDir: path.dirname(cookiesStore.cookiesPath),
  downloadsDir: path.dirname(cookiesStore.cookiesPath),
});

test('cookie routes are one-way: POST and DELETE only', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cookie-routes-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const cookiesStore = createCookiesStore({ dataDir: directory });
  const app = express();
  app.use(express.json());
  app.use(createSystemRoutes(express.Router(), baseDeps(cookiesStore)));
  const server = await listen(app);
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const missing = await request(server, 'GET', '/cookies');
  assert.equal(missing.status, 404);

  const saved = await request(server, 'POST', '/cookies', {
    cookies: JSON.stringify([
      { domain: '.tiktok.com', name: 'sessionid', value: 'route-secret', path: '/' },
    ]),
  });
  assert.equal(saved.status, 200);

  const status = await request(server, 'GET', '/status');
  assert.equal(status.body.cookies.configured, true);
  assert.equal(status.body.cookies.mode, 'file');
  assert.equal(JSON.stringify(status.body).includes('route-secret'), false);

  const removed = await request(server, 'DELETE', '/cookies');
  assert.equal(removed.status, 200);
  assert.equal(cookiesStore.getStatus().configured, false);
});