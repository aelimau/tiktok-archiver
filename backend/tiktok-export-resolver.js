/**
 * Resolve TikTok export share URLs to canonical @username/video links.
 * Port of debug/resolver/resolve.py — HTML rehydration, no browser, no Python subprocess.
 */

import { cookiesStore } from './cookies-store.js';
import { createSqliteResolveCache } from './repositories/export-resolve-cache-repository.js';
import { logger } from './logger.js';

export const VIDEO_ID_RE = /\/video\/(\d+)/;
export const TIKTOK_HOST_RE = /^https?:\/\/(?:www\.)?(?:tiktokv?\.com|tiktok\.com)\//i;
export const REHYDRATION_RE =
  /<script\s+id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>(.*?)<\/script>/is;

export const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const DEFAULT_RESOLVE_DELAY_MS = Number.parseInt(
  process.env.EXPORT_RESOLVE_DELAY_MS || '750',
  10,
);
export const DEFAULT_RESOLVE_TIMEOUT_MS = Number.parseInt(
  process.env.EXPORT_RESOLVE_TIMEOUT_MS || '30000',
  10,
);

const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
const MAX_RETRIES = 3;
const RETRY_BACKOFF = 0.6;

export const extractVideoId = (url) => {
  const match = VIDEO_ID_RE.exec(String(url || ''));
  return match ? match[1] : null;
};

export const isTikTokUrl = (url) => TIKTOK_HOST_RE.test(String(url || '').trim());

export const canonicalUrlFor = (username, videoId) =>
  `https://www.tiktok.com/@${username}/video/${videoId}`;

export const formatResolveFailure = (outcome) => {
  if (outcome?.detail) return outcome.detail;
  return String(outcome?.status || 'unresolved').replace(/_/g, ' ');
};

/**
 * @param {string} html
 * @param {string} videoId
 * @returns {{ username: string | null, status: string, detail: string }}
 */
export const parseAuthorFromHtml = (html, videoId) => {
  const match = REHYDRATION_RE.exec(String(html || ''));
  if (!match) {
    return { username: null, status: 'parse_error', detail: 'rehydration script not found in HTML' };
  }

  let payload;
  try {
    payload = JSON.parse(match[1]);
  } catch (error) {
    return {
      username: null,
      status: 'parse_error',
      detail: `invalid JSON in rehydration script: ${error.message}`,
    };
  }

  const scope = payload?.__DEFAULT_SCOPE__ || {};
  const detail = scope['webapp.video-detail'] || {};
  const statusCode = detail.statusCode;
  const item = detail.itemInfo?.itemStruct || {};

  if (statusCode != null && statusCode !== 0 && !item.id && !item.author) {
    return {
      username: null,
      status: 'not_found',
      detail: `video unavailable (statusCode=${statusCode})`,
    };
  }

  const author = item.author || {};
  const username = author.uniqueId || author.unique_id || null;
  if (!username) {
    return {
      username: null,
      status: 'no_author',
      detail: 'author uniqueId missing in itemStruct',
    };
  }

  const itemId = String(item.id || videoId);
  const note =
    itemId !== String(videoId)
      ? `warning: item id ${itemId} differs from requested ${videoId}`
      : '';
  return { username, status: 'ok', detail: note };
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const retryDelayMs = (attempt) => Math.round(RETRY_BACKOFF * 2 ** attempt * 1000);

const fetchWithRetry = async (url, { fetchImpl, headers, timeoutMs }) => {
  let lastError = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        headers,
        redirect: 'follow',
        signal: controller.signal,
      });
      if (RETRY_STATUSES.has(response.status) && attempt < MAX_RETRIES) {
        await sleep(retryDelayMs(attempt));
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (attempt < MAX_RETRIES) {
        await sleep(retryDelayMs(attempt));
        continue;
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError || new Error('fetch failed');
};

/**
 * @param {string} videoId
 * @param {{ fetchImpl?: typeof fetch, cookieHeader?: string, timeoutMs?: number }} [options]
 */
export const fetchAndResolve = async (videoId, options = {}) => {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_RESOLVE_TIMEOUT_MS;
  const cookieHeader =
    options.cookieHeader !== undefined ? options.cookieHeader : cookiesStore.readCookieHeader();
  const pageUrl = `https://www.tiktok.com/@/video/${videoId}`;
  const headers = {
    'User-Agent': DEFAULT_UA,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
  };
  if (cookieHeader) headers.Cookie = cookieHeader;

  let response;
  try {
    response = await fetchWithRetry(pageUrl, { fetchImpl, headers, timeoutMs });
  } catch (error) {
    return {
      videoId,
      username: null,
      canonicalUrl: null,
      status: 'http_error',
      detail: error.name === 'AbortError' ? 'request timed out' : error.message || 'fetch failed',
      ok: false,
    };
  }

  if (response.status !== 200) {
    return {
      videoId,
      username: null,
      canonicalUrl: null,
      status: 'http_error',
      detail: `HTTP ${response.status}`,
      ok: false,
    };
  }

  const html = await response.text();
  const parsed = parseAuthorFromHtml(html, videoId);
  if (!parsed.username) {
    return {
      videoId,
      username: null,
      canonicalUrl: null,
      status: parsed.status,
      detail: parsed.detail,
      ok: false,
    };
  }

  return {
    videoId,
    username: parsed.username,
    canonicalUrl: canonicalUrlFor(parsed.username, videoId),
    status: 'ok',
    detail: parsed.detail,
    ok: true,
  };
};

const outcomeFromCacheRow = (row) => ({
  videoId: row.video_id,
  username: row.username,
  canonicalUrl: row.canonical_url,
  status: row.status,
  detail: row.detail || '',
  ok: row.status === 'ok',
  fromCache: true,
});

/**
 * Resolve unique video ids with cache, cookies, and delay between network fetches.
 *
 * @param {string[]} uniqueIds
 * @param {{
 *   cache?: { get: Function, set: Function },
 *   fetchImpl?: typeof fetch,
 *   cookieHeader?: string,
 *   delayMs?: number,
 *   timeoutMs?: number,
 *   onProgress?: (info: { done: number, total: number, videoId: string, fromCache: boolean, outcome: object }) => (void | Promise<void>),
 *   shouldStop?: () => (boolean | Promise<boolean>),
 * }} [options]
 * @returns {Promise<Map<string, object>>}
 */
export const resolveVideoIds = async (uniqueIds, options = {}) => {
  const ids = [...new Set((uniqueIds || []).filter(Boolean).map(String))];
  const cache = options.cache || null;
  const delayMs = options.delayMs ?? DEFAULT_RESOLVE_DELAY_MS;
  const outcomes = new Map();
  let fetches = 0;

  for (let index = 0; index < ids.length; index += 1) {
    if (options.shouldStop && (await options.shouldStop())) break;
    const videoId = ids[index];
    let outcome = null;
    let fromCache = false;

    if (cache) {
      const cached = await cache.get(videoId);
      if (cached) {
        outcome = outcomeFromCacheRow(cached);
        fromCache = true;
      }
    }

    if (!outcome) {
      outcome = await fetchAndResolve(videoId, options);
      fetches += 1;
      if (cache) {
        await cache.set({
          videoId,
          canonicalUrl: outcome.canonicalUrl,
          username: outcome.username,
          status: outcome.status,
          detail: outcome.detail,
        });
      }
    }

    outcomes.set(videoId, outcome);
    if (options.onProgress) {
      await options.onProgress({
        done: index + 1,
        total: ids.length,
        videoId,
        fromCache,
        outcome,
      });
    }

    const moreNetwork = index < ids.length - 1;
    if (!fromCache && delayMs > 0 && moreNetwork) {
      await sleep(delayMs);
    }
  }

  if (fetches) {
    logger.info('export resolve fetches', { unique_ids: ids.length, fetches });
  }
  return outcomes;
};

export const createDefaultExportResolver = (database) => {
  const cache = database ? createSqliteResolveCache(database) : null;
  return (uniqueIds, options = {}) =>
    resolveVideoIds(uniqueIds, {
      cache,
      cookieHeader: cookiesStore.readCookieHeader(),
      ...options,
    });
};
