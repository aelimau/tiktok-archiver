import { detectUrlType } from './identity.js';
import { ApiError } from './validation.js';

/** Max unique URLs in preview and legacy sync bulk enqueue. */
export const BULK_URL_MAX = 500;
/** Max unique URLs stored in an async import batch. */
export const IMPORT_BATCH_MAX = 10_000;
/** Max URLs when using ?sync=1 on download-bulk. */
export const SYNC_BULK_MAX = 50;
export const BULK_TEXT_MAX_CHARS = 1_000_000;

const URL_TOKEN_RE = /https?:\/\/[^\s<>"']+/gi;
const EXPORT_ONLY_HOST_RE = /(^|\.)tiktokv\.com$/i;

export const EXPORT_IMPORT_MESSAGE =
  'TikTok export links (tiktokv.com) must use TikTok export import — not bulk URL paste.';

const trimUrlToken = (token) => token.replace(/^\[+/, '').replace(/[),.;:\]]+$/g, '');

export const isExportOnlyHost = (hostname) => {
  const host = String(hostname || '')
    .replace(/^www\./i, '')
    .toLowerCase();
  return EXPORT_ONLY_HOST_RE.test(host);
};

export const isExportOnlyUrl = (raw) => {
  try {
    return isExportOnlyHost(new URL(raw).hostname);
  } catch {
    return false;
  }
};

/**
 * @param {unknown} body
 * @returns {string}
 */
export const resolveBulkInputText = (body) => {
  const text = typeof body?.text === 'string' ? body.text : '';
  if (text.trim()) return text;
  const urls = Array.isArray(body?.urls)
    ? body.urls.filter((entry) => typeof entry === 'string' && entry.trim())
    : [];
  if (urls.length) return urls.join('\n');
  return '';
};

const assertBulkTextSize = (text) => {
  if (text.length > BULK_TEXT_MAX_CHARS) {
    throw new ApiError(
      400,
      'BULK_TEXT_TOO_LARGE',
      `Bulk text exceeds the ${BULK_TEXT_MAX_CHARS} character limit`,
    );
  }
};

/**
 * @param {string} text
 * @returns {{
 *   targets: Array<{ url: string, type: string, line: number }>,
 *   errors: Array<{ line: number, raw: string, code: string, message: string }>,
 *   counts: { post: number, channel: number },
 *   stats: { lines: number, rawUrls: number, unique: number, duplicatesRemoved: number, invalid: number }
 * }}
 */
export const parseBulkUrlList = (text, options = {}) => {
  const maxUniqueUrls = options.maxUniqueUrls ?? BULK_URL_MAX;
  assertBulkTextSize(text);
  const lines = String(text || '').split(/\r?\n/);
  const targets = [];
  const errors = [];
  const seen = new Set();
  let rawUrls = 0;
  let duplicatesRemoved = 0;

  lines.forEach((line, index) => {
    const lineNumber = index + 1;
    const matches = line.match(URL_TOKEN_RE);
    if (!matches?.length) return;

    for (const match of matches) {
      rawUrls += 1;
      const raw = trimUrlToken(match);
      if (!raw) continue;

      if (isExportOnlyUrl(raw)) {
        errors.push({
          line: lineNumber,
          raw,
          code: 'EXPORT_IMPORT',
          message: EXPORT_IMPORT_MESSAGE,
        });
        continue;
      }

      try {
        const target = detectUrlType(raw);
        if (seen.has(target.url)) {
          duplicatesRemoved += 1;
          continue;
        }
        seen.add(target.url);
        targets.push({ url: target.url, type: target.type, line: lineNumber });
      } catch (error) {
        errors.push({
          line: lineNumber,
          raw,
          code: 'INVALID_URL',
          message: error.message || 'URL is invalid',
        });
      }
    }
  });

  if (targets.length > maxUniqueUrls) {
    throw new ApiError(
      400,
      'BULK_LIMIT',
      `At most ${maxUniqueUrls} unique URLs per batch (found ${targets.length})`,
    );
  }

  const counts = { post: 0, channel: 0 };
  for (const target of targets) {
    if (target.type === 'channel') counts.channel += 1;
    else counts.post += 1;
  }

  const nonEmptyLines = lines.filter((line) => line.trim()).length;

  return {
    targets,
    errors,
    counts,
    stats: {
      lines: nonEmptyLines,
      rawUrls,
      unique: targets.length,
      duplicatesRemoved,
      invalid: errors.length,
    },
  };
};

/**
 * @param {import('./download-queue.js').DownloadQueue} downloadQueue
 * @param {Array<{ url: string, type: string }>} targets
 * @param {{ downloadPolicy: string | null }} options
 */
export const enqueueBulkTargets = async (downloadQueue, targets, options) => {
  const results = [];
  let queued = 0;
  let requeued = 0;
  let skipped = 0;

  for (const target of targets) {
    const job = await downloadQueue.enqueue(target.url, target.type, {
      downloadPolicy: options.downloadPolicy,
    });
    let status = 'created';
    if (job.requeued) {
      status = 'requeued';
      requeued += 1;
    } else if (job.created) {
      status = 'created';
      queued += 1;
    } else {
      status = 'skipped_existing';
      skipped += 1;
    }
    results.push({
      url: target.url,
      type: target.type,
      status,
      job,
    });
  }

  return {
    results,
    summary: {
      submitted: targets.length,
      queued,
      requeued,
      skipped,
    },
  };
};