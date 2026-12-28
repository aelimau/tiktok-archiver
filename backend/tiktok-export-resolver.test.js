import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canonicalUrlFor,
  extractVideoId,
  fetchAndResolve,
  parseAuthorFromHtml,
  resolveVideoIds,
} from './tiktok-export-resolver.js';
import { createSqliteResolveCache } from './repositories/export-resolve-cache-repository.js';
import { createQueueSchema, createTestDatabase } from './tests/helpers/database.js';

const VIDEO_ID = '7689854558083894561';

const rehydrationHtml = ({
  videoId = VIDEO_ID,
  username = 'melyssamaggi',
  statusCode = 0,
  includeItem = true,
} = {}) => {
  const itemStruct = includeItem
    ? { id: videoId, author: username ? { uniqueId: username } : {} }
    : undefined;
  const payload = {
    __DEFAULT_SCOPE__: {
      'webapp.video-detail': {
        statusCode,
        itemInfo: itemStruct ? { itemStruct } : {},
      },
    },
  };
  return `<html><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(payload)}</script></html>`;
};

const htmlResponse = (html, status = 200) => ({
  status,
  text: async () => html,
});

test('extractVideoId reads share and canonical paths', () => {
  assert.equal(
    extractVideoId('https://www.tiktokv.com/share/video/7689854558083894561/'),
    VIDEO_ID,
  );
  assert.equal(extractVideoId('https://www.tiktok.com/@user/video/123'), '123');
  assert.equal(extractVideoId('https://www.tiktok.com/@user'), null);
});

test('parseAuthorFromHtml reads uniqueId from rehydration JSON', () => {
  const parsed = parseAuthorFromHtml(rehydrationHtml(), VIDEO_ID);
  assert.equal(parsed.username, 'melyssamaggi');
  assert.equal(parsed.status, 'ok');
  assert.equal(canonicalUrlFor(parsed.username, VIDEO_ID), `https://www.tiktok.com/@melyssamaggi/video/${VIDEO_ID}`);
});

test('parseAuthorFromHtml maps unavailable statusCode to not_found', () => {
  const parsed = parseAuthorFromHtml(
    rehydrationHtml({ statusCode: 10222, includeItem: false }),
    VIDEO_ID,
  );
  assert.equal(parsed.username, null);
  assert.equal(parsed.status, 'not_found');
  assert.match(parsed.detail, /10222/);
});

test('fetchAndResolve returns canonical URL from mocked HTML', async () => {
  const fetchImpl = async (url, options) => {
    assert.match(url, new RegExp(`/@/video/${VIDEO_ID}$`));
    assert.match(options.headers['User-Agent'], /Chrome/);
    assert.equal(options.headers.Cookie, 'sessionid=abc');
    return htmlResponse(rehydrationHtml());
  };
  const outcome = await fetchAndResolve(VIDEO_ID, {
    fetchImpl,
    cookieHeader: 'sessionid=abc',
    timeoutMs: 1000,
  });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.canonicalUrl, `https://www.tiktok.com/@melyssamaggi/video/${VIDEO_ID}`);
});

test('resolveVideoIds cache hit skips a second fetch', async () => {
  let fetches = 0;
  const store = new Map();
  const cache = {
    get: async (videoId) => store.get(videoId) || null,
    set: async (entry) => {
      store.set(entry.videoId, {
        video_id: entry.videoId,
        canonical_url: entry.canonicalUrl,
        username: entry.username,
        status: entry.status,
        detail: entry.detail,
      });
    },
  };
  const fetchImpl = async () => {
    fetches += 1;
    return htmlResponse(rehydrationHtml());
  };

  const first = await resolveVideoIds([VIDEO_ID], {
    cache,
    fetchImpl,
    cookieHeader: '',
    delayMs: 0,
  });
  const second = await resolveVideoIds([VIDEO_ID], {
    cache,
    fetchImpl,
    cookieHeader: '',
    delayMs: 0,
  });

  assert.equal(fetches, 1);
  assert.equal(first.get(VIDEO_ID).canonicalUrl, second.get(VIDEO_ID).canonicalUrl);
  assert.equal(second.get(VIDEO_ID).fromCache, true);
});

test('sqlite resolve cache persists ok outcomes', async () => {
  const database = createTestDatabase();
  await createQueueSchema(database);
  const cache = createSqliteResolveCache(database);
  let fetches = 0;
  const fetchImpl = async () => {
    fetches += 1;
    return htmlResponse(rehydrationHtml());
  };

  await resolveVideoIds([VIDEO_ID], { cache, fetchImpl, cookieHeader: '', delayMs: 0 });
  await resolveVideoIds([VIDEO_ID], { cache, fetchImpl, cookieHeader: '', delayMs: 0 });
  assert.equal(fetches, 1);
  const row = await cache.get(VIDEO_ID);
  assert.equal(row.status, 'ok');
  assert.equal(row.username, 'melyssamaggi');
  await database.close();
});
