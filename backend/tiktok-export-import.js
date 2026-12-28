import { IMPORT_BATCH_MAX } from './bulk-url-import.js';
import { ApiError } from './validation.js';
import * as importBatches from './repositories/import-batch-repository.js';
import { importBatchJobUrl } from './import-batch.js';
import { extractVideoId, isTikTokUrl, resolveVideoIds } from './tiktok-export-resolver.js';

export const EXPORT_TEXT_MAX_CHARS = 8_000_000;
export const EXPORT_SECTIONS = ['likes', 'favoriteVideos'];
export const RESOLVE_SAMPLE_MAX = 3;

const LINK_LINE_RE = /^Link:\s*(\S+)\s*$/i;

const assertExportTextSize = (text) => {
  if (text.length > EXPORT_TEXT_MAX_CHARS) {
    throw new ApiError(
      400,
      'EXPORT_TEXT_TOO_LARGE',
      `Export text exceeds the ${EXPORT_TEXT_MAX_CHARS} character limit`,
    );
  }
};

const normalizeSections = (sections) => {
  if (sections == null) return [...EXPORT_SECTIONS];
  if (!Array.isArray(sections)) {
    throw new ApiError(400, 'INVALID_BODY', 'sections must be an array');
  }
  const unique = [];
  for (const section of sections) {
    if (!EXPORT_SECTIONS.includes(section)) {
      throw new ApiError(
        400,
        'INVALID_BODY',
        `Unknown export section: ${section}. Use likes and/or favoriteVideos.`,
      );
    }
    if (!unique.includes(section)) unique.push(section);
  }
  return unique;
};

const pushRef = (refs, errors, { shareUrl, line, section }) => {
  const url = String(shareUrl || '').trim();
  if (!url) return;
  if (!isTikTokUrl(url)) {
    errors.push({
      line: line ?? null,
      raw: url,
      section,
      code: 'NOT_TIKTOK',
      message: 'not a TikTok URL',
    });
    return;
  }
  const videoId = extractVideoId(url);
  if (!videoId) {
    errors.push({
      line: line ?? null,
      raw: url,
      section,
      code: 'NO_VIDEO_ID',
      message: 'no video id in URL',
    });
    return;
  }
  refs.push({ shareUrl: url, videoId, line: line ?? null, section });
};

/**
 * Parse TikTok export Like List / Favorite Videos .txt blocks (`Link: …`).
 * @param {string} text
 */
export const parseExportTxt = (text) => {
  const lines = String(text || '').split(/\r?\n/);
  const refs = [];
  const errors = [];
  let blockStart = null;
  let blockLines = [];

  const flush = () => {
    if (!blockLines.length) return;
    let found = false;
    for (let i = 0; i < blockLines.length; i += 1) {
      const match = LINK_LINE_RE.exec(blockLines[i]);
      if (match) {
        pushRef(refs, errors, {
          shareUrl: match[1],
          line: (blockStart ?? 0) + i + 1,
          section: 'txt',
        });
        found = true;
        break;
      }
    }
    if (!found) {
      const preview = blockLines.find((line) => line.trim()) || '';
      if (preview) {
        errors.push({
          line: (blockStart ?? 0) + 1,
          raw: preview,
          section: 'txt',
          code: 'NO_LINK',
          message: 'export block has no Link: line',
        });
      }
    }
    blockStart = null;
    blockLines = [];
  };

  lines.forEach((line, index) => {
    if (line.trim() === '') {
      flush();
      return;
    }
    if (!blockLines.length) blockStart = index;
    blockLines.push(line);
  });
  flush();

  return { refs, errors };
};

const jsonLinkOf = (entry) => {
  if (!entry || typeof entry !== 'object') return '';
  if (typeof entry.Link === 'string') return entry.Link;
  if (typeof entry.link === 'string') return entry.link;
  return '';
};

/**
 * Parse Like List + Favorite Videos from user_data_tiktok.json.
 * @param {string} text
 * @param {string[]} sections
 */
export const parseExportJson = (text, sections) => {
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new ApiError(400, 'INVALID_JSON', `Export JSON is invalid: ${error.message}`);
  }

  const likesRoot = data?.['Likes and Favorites'] || data || {};
  const refs = [];
  const errors = [];
  const sectionCounts = { likes: 0, favoriteVideos: 0 };

  if (sections.includes('likes')) {
    const list = likesRoot?.['Like List']?.ItemFavoriteList;
    if (list == null) {
      sectionCounts.likes = 0;
    } else if (!Array.isArray(list)) {
      errors.push({
        line: null,
        raw: 'Like List',
        section: 'likes',
        code: 'INVALID_SECTION',
        message: 'Like List.ItemFavoriteList must be an array',
      });
    } else {
      list.forEach((entry, index) => {
        const before = refs.length;
        pushRef(refs, errors, {
          shareUrl: jsonLinkOf(entry),
          line: index + 1,
          section: 'likes',
        });
        if (refs.length > before) sectionCounts.likes += 1;
      });
    }
  }

  if (sections.includes('favoriteVideos')) {
    const list = likesRoot?.['Favorite Videos']?.FavoriteVideoList;
    if (list == null) {
      sectionCounts.favoriteVideos = 0;
    } else if (!Array.isArray(list)) {
      errors.push({
        line: null,
        raw: 'Favorite Videos',
        section: 'favoriteVideos',
        code: 'INVALID_SECTION',
        message: 'Favorite Videos.FavoriteVideoList must be an array',
      });
    } else {
      list.forEach((entry, index) => {
        const before = refs.length;
        pushRef(refs, errors, {
          shareUrl: jsonLinkOf(entry),
          line: index + 1,
          section: 'favoriteVideos',
        });
        if (refs.length > before) sectionCounts.favoriteVideos += 1;
      });
    }
  }

  return { refs, errors, sectionCounts };
};

const dedupeRefs = (refs) => {
  const seen = new Set();
  const unique = [];
  let duplicatesRemoved = 0;
  for (const ref of refs) {
    if (seen.has(ref.videoId)) {
      duplicatesRemoved += 1;
      continue;
    }
    seen.add(ref.videoId);
    unique.push(ref);
  }
  return { unique, duplicatesRemoved };
};

/**
 * @param {{ format: string, text: string, sections?: string[] }} input
 */
export const parseExportInput = (input) => {
  const format = String(input?.format || '').toLowerCase();
  const text = typeof input?.text === 'string' ? input.text : '';
  if (!text.trim()) {
    throw new ApiError(400, 'INVALID_BODY', 'text is required');
  }
  assertExportTextSize(text);

  if (format !== 'txt' && format !== 'json') {
    throw new ApiError(400, 'INVALID_BODY', 'format must be txt or json');
  }

  const sections = format === 'json' ? normalizeSections(input.sections) : ['txt'];
  const parsed = format === 'json' ? parseExportJson(text, sections) : parseExportTxt(text);
  const { unique, duplicatesRemoved } = dedupeRefs(parsed.refs);

  if (unique.length > IMPORT_BATCH_MAX) {
    throw new ApiError(
      400,
      'BULK_LIMIT',
      `At most ${IMPORT_BATCH_MAX} unique videos per batch (found ${unique.length})`,
    );
  }

  const sectionCounts =
    format === 'json'
      ? parsed.sectionCounts
      : { likes: 0, favoriteVideos: 0, txt: parsed.refs.length };

  return {
    format,
    sections,
    refs: parsed.refs,
    targets: unique,
    errors: parsed.errors,
    stats: {
      refs: parsed.refs.length,
      uniqueVideoIds: unique.length,
      duplicatesRemoved,
      invalid: parsed.errors.length,
      likes: sectionCounts.likes ?? 0,
      favoriteVideos: sectionCounts.favoriteVideos ?? 0,
    },
    sectionCounts,
  };
};

const clampResolveSample = (value) => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  return Math.min(RESOLVE_SAMPLE_MAX, Math.floor(numeric));
};

/**
 * Parse-only preview. Optional resolveSample fetches at most 3 ids (cookie check).
 */
export const previewExportImport = async (body, options = {}) => {
  const parsed = parseExportInput(body);
  const sampleCount = clampResolveSample(body?.resolveSample);
  const response = {
    stats: parsed.stats,
    sections: {
      likes: parsed.stats.likes,
      favoriteVideos: parsed.stats.favoriteVideos,
    },
    errors: parsed.errors,
  };

  if (sampleCount > 0 && parsed.targets.length) {
    const sampleIds = parsed.targets.slice(0, sampleCount).map((target) => target.videoId);
    const resolve = options.resolveVideoIds || resolveVideoIds;
    const resolveOptions = { delayMs: options.delayMs ?? 0 };
    if (options.cache) resolveOptions.cache = options.cache;
    if (options.fetchImpl) resolveOptions.fetchImpl = options.fetchImpl;
    if (options.cookieHeader !== undefined) resolveOptions.cookieHeader = options.cookieHeader;
    const outcomes = await resolve(sampleIds, resolveOptions);
    response.sampleResolutions = sampleIds.map((videoId) => {
      const outcome = outcomes.get(videoId);
      if (outcome?.ok) {
        return { videoId, canonicalUrl: outcome.canonicalUrl };
      }
      return {
        videoId,
        error: outcome?.detail || outcome?.status || 'unresolved',
      };
    });
  }

  return response;
};

/**
 * Create an import batch whose items start as pending_resolve share URLs.
 */
export const submitExportImport = async (downloadQueue, database, body, options) => {
  const parsed = parseExportInput(body);
  const statsJson = JSON.stringify({
    ...parsed.stats,
    previewErrors: parsed.errors,
    source: 'tiktok-export',
  });

  const { id: batchId } = await importBatches.insertBatch(database.run, {
    policyJson: options.policyJson,
    label: options.label ?? 'TikTok export',
    statsJson,
  });

  if (parsed.targets.length) {
    await importBatches.insertBatchItems(
      database.run,
      batchId,
      parsed.targets.map((target) => ({
        url: target.shareUrl,
        shareUrl: target.shareUrl,
        videoId: target.videoId,
        type: 'post',
        line: target.line,
        state: 'pending_resolve',
      })),
    );
  }

  if (!parsed.targets.length) {
    await importBatches.updateBatchStatus(database.run, batchId, 'completed');
    return {
      batch: { id: batchId, total: 0, invalid: parsed.errors.length },
      importJob: null,
      errors: parsed.errors,
      policy: options.resolvedPolicy,
      stats: parsed.stats,
    };
  }

  const importJob = await downloadQueue.enqueue(importBatchJobUrl(batchId), 'import', {
    importBatchId: batchId,
    downloadPolicy: options.policyJson,
    maxAttempts: 1,
  });
  await importBatches.setBatchImportJobId(database.run, batchId, importJob.id);
  await importBatches.updateBatchStatus(database.run, batchId, 'processing');

  return {
    batch: { id: batchId, total: parsed.targets.length, invalid: parsed.errors.length },
    importJob: { id: importJob.id, status: importJob.status },
    errors: parsed.errors,
    policy: options.resolvedPolicy,
    stats: parsed.stats,
  };
};
