import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  createCookiesStore,
  isTikTokCookieDomain,
  jsonArrayToNetscape,
  netscapeToCookieHeader,
  normalizeCookieInput,
} from './cookies-store.js';

test('isTikTokCookieDomain accepts tiktok hosts only', () => {
  assert.equal(isTikTokCookieDomain('.tiktok.com'), true);
  assert.equal(isTikTokCookieDomain('www.tiktok.com'), true);
  assert.equal(isTikTokCookieDomain('google.com'), false);
});

test('jsonArrayToNetscape maps extension exports and filters other domains', () => {
  const out = jsonArrayToNetscape([
    {
      domain: '.tiktok.com',
      name: 'sessionid',
      value: 'abc',
      path: '/',
      secure: true,
      expirationDate: 1716503990,
    },
    { domain: '.google.com', name: 'sid', value: 'x' },
  ]);
  assert.match(out, /# Netscape HTTP Cookie File/);
  assert.match(out, /sessionid\tabc/);
  assert.doesNotMatch(out, /google/);
});

test('normalizeCookieInput rejects invalid JSON and empty arrays', () => {
  assert.throws(
    () => normalizeCookieInput('not cookies'),
    (error) => error.code === 'INVALID_COOKIES',
  );
  assert.throws(
    () => normalizeCookieInput('[{"domain":".google.com","name":"a","value":"b"}]'),
    (error) => error.code === 'INVALID_COOKIES',
  );
});

test('saveRaw writes Netscape cookies.txt with metadata', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cookies-store-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const store = createCookiesStore({ dataDir: directory });
  const sample = [
    {
      domain: 'www.tiktok.com',
      hostOnly: true,
      name: 'sessionid',
      value: 'secret-value',
      path: '/',
    },
  ];
  store.saveRaw(JSON.stringify(sample));
  const disk = fs.readFileSync(store.cookiesPath, 'utf8');
  assert.match(disk, /sessionid\tsecret-value/);
  assert.doesNotMatch(disk, /google/);
  const status = store.getStatus();
  assert.equal(status.configured, true);
  assert.equal(status.mode, 'file');
  assert.equal(status.sourceFormat, 'json');
  assert.ok(status.updatedAt);
});

test('browser mode and file mode are mutually exclusive', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cookies-browser-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const store = createCookiesStore({ dataDir: directory });
  store.saveRaw(
    '.tiktok.com\tTRUE\t/\tTRUE\t0\tsessionid\tx\n',
  );
  assert.equal(store.getStatus().mode, 'file');
  store.setBrowserMode({ enabled: true, browser: 'chrome' });
  assert.equal(store.getStatus().mode, 'browser');
  assert.equal(fs.existsSync(store.cookiesPath), false);
  assert.deepEqual(store.ytDlpCookieArgs(), ['--cookies-from-browser', 'chrome']);
  assert.deepEqual(store.cookieArgs(), []);
});

test('netscapeToCookieHeader keeps TikTok cookies only', () => {
  const header = netscapeToCookieHeader(
    [
      '# Netscape HTTP Cookie File',
      '.tiktok.com\tTRUE\t/\tTRUE\t0\tsessionid\tabc',
      '#HttpOnly_.tiktok.com\tTRUE\t/\tTRUE\t0\ttt_csrf_token\txyz',
      '.google.com\tTRUE\t/\tTRUE\t0\tsid\tnope',
    ].join('\n'),
  );
  assert.equal(header, 'sessionid=abc; tt_csrf_token=xyz');
});

test('clear removes cookies and metadata', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cookies-clear-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const store = createCookiesStore({ dataDir: directory });
  store.saveRaw(
    '.tiktok.com\tTRUE\t/\tTRUE\t0\tsessionid\tx\n',
  );
  store.clear();
  assert.equal(store.getStatus().configured, false);
  assert.equal(fs.existsSync(store.metaPath), false);
});