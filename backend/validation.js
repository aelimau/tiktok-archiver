import { DOWNLOAD_KINDS, SOURCE_PROVIDERS } from './download-policy.js';

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const sendError = (res, error) => {
  const status = error.status || 500;
  const code = error.code || (status >= 500 ? 'SERVER_ERROR' : 'BAD_REQUEST');
  res.status(status).json({
    error: {
      code,
      message: error.message || 'Unexpected server error'
    }
  });
};

export const requireBodyString = (body, field) => {
  const value = body?.[field];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ApiError(400, 'INVALID_BODY', `${field} is required`);
  }
  return value.trim();
};

/**
 * Per-kind provider policy from a request body: { video?: {provider?, fallback?},
 * photo?: {...} }. Returns only the fields the caller sent, or undefined when no
 * policy was sent. Defaults are applied later by resolveDownloadPolicy.
 *
 * @param {unknown} value
 * @param {(providerId: string, kind: string) => boolean} supportsKind
 */
export const parseDownloadPolicy = (value, supportsKind) => {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError(400, 'INVALID_BODY', 'policy must be an object');
  }

  const policy = {};
  for (const [kind, entry] of Object.entries(value)) {
    if (!DOWNLOAD_KINDS.includes(kind)) {
      throw new ApiError(400, 'INVALID_BODY', 'policy kinds must be video or photo');
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new ApiError(400, 'INVALID_BODY', `policy.${kind} must be an object`);
    }

    const choice = {};
    if (entry.provider !== undefined) {
      const provider = String(entry.provider).trim();
      if (!supportsKind(provider, kind)) {
        throw new ApiError(400, 'INVALID_BODY', `${provider} cannot download ${kind} posts`);
      }
      choice.provider = provider;
    }
    if (entry.fallback !== undefined) {
      if (typeof entry.fallback !== 'boolean') {
        throw new ApiError(400, 'INVALID_BODY', `policy.${kind}.fallback must be true or false`);
      }
      choice.fallback = entry.fallback;
    }
    policy[kind] = choice;
  }
  return policy;
};

/**
 * Download provider for a monitored source. Returns undefined when the field is
 * omitted so an existing source keeps its provider.
 */
export const parseProviderBody = (value) => {
  if (value === undefined || value === null) return undefined;
  const provider = String(value).trim();
  if (!SOURCE_PROVIDERS.includes(provider)) {
    throw new ApiError(400, 'INVALID_BODY', `provider must be one of ${SOURCE_PROVIDERS.join(', ')}`);
  }
  return provider;
};

export const parseId = (value, name = 'id') => {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new ApiError(400, 'INVALID_ID', `${name} must be a positive integer`);
  }
  return parsed;
};

export const ARCHIVE_SOURCES = ['profile', 'likes', 'reposts'];

// Monitored profile sources. Defaults to profile-only when the field is omitted.
export const parseSourcesBody = (value) => {
  if (value === undefined) return ['profile'];
  if (!Array.isArray(value)) {
    throw new ApiError(400, 'INVALID_BODY', 'sources must be a list');
  }
  const sources = [...new Set(value.map((item) => String(item).trim()))];
  if (sources.length === 0) {
    throw new ApiError(400, 'INVALID_BODY', 'Select at least one source: profile, likes, or reposts');
  }
  if (sources.some((source) => !ARCHIVE_SOURCES.includes(source))) {
    throw new ApiError(400, 'INVALID_BODY', 'sources must be profile, likes, or reposts');
  }
  return sources;
};

export const parseSourceParam = (value) => {
  const source = String(value || '').trim();
  if (!ARCHIVE_SOURCES.includes(source)) {
    throw new ApiError(400, 'INVALID_SOURCE', 'source must be profile, likes, or reposts');
  }
  return source;
};

export const parsePostsQuery = (query) => {
  const page = Number.parseInt(query.page || '1', 10);
  const limit = Number.parseInt(query.limit || '24', 10);
  if (!Number.isInteger(page) || page < 1) {
    throw new ApiError(400, 'INVALID_QUERY', 'page must be a positive integer');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new ApiError(400, 'INVALID_QUERY', 'limit must be between 1 and 100');
  }

  const allowedTypes = new Set(['', 'video', 'slideshow', 'image', 'gallery', 'audio', 'media']);
  const type = String(query.type || '').trim();
  if (!allowedTypes.has(type)) {
    throw new ApiError(400, 'INVALID_QUERY', 'type is not supported');
  }

  const allowedSorts = new Set(['upload_date', 'downloaded_at', 'profile', 'type', 'title']);
  const sort = String(query.sort || 'upload_date').trim();
  if (!allowedSorts.has(sort)) {
    throw new ApiError(400, 'INVALID_QUERY', 'sort is not supported');
  }

  const direction = String(query.direction || 'desc').toLowerCase() === 'asc' ? 'asc' : 'desc';

  const source = String(query.source || '').trim();
  if (source && !ARCHIVE_SOURCES.includes(source)) {
    throw new ApiError(400, 'INVALID_QUERY', 'source is not supported');
  }

  return {
    page,
    limit,
    offset: (page - 1) * limit,
    channelIds: String(query.channel_id || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
    type,
    source,
    search: String(query.search || '').trim(),
    sort,
    direction,
    dateFrom: String(query.date_from || '').trim(),
    dateTo: String(query.date_to || '').trim(),
    missingThumbnail: String(query.missing_thumbnail || '') === '1'
  };
};

export const parsePageQuery = (query) => {
  const page = Number.parseInt(query.page || '1', 10);
  const limit = Number.parseInt(query.limit || '24', 10);
  if (!Number.isInteger(page) || page < 1) {
    throw new ApiError(400, 'INVALID_QUERY', 'page must be a positive integer');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new ApiError(400, 'INVALID_QUERY', 'limit must be between 1 and 100');
  }
  return { page, limit, offset: (page - 1) * limit };
};

export const parseQueueQuery = (query) => {
  const status = String(query.status || '').trim();
  const type = String(query.type || '').trim();
  const allowedStatuses = new Set(['', 'pending', 'downloading', 'completed', 'failed', 'cancelled']);
  const allowedTypes = new Set(['', 'channel', 'post']);

  if (!allowedStatuses.has(status)) {
    throw new ApiError(400, 'INVALID_QUERY', 'status is not supported');
  }
  if (!allowedTypes.has(type)) {
    throw new ApiError(400, 'INVALID_QUERY', 'type is not supported');
  }

  const activePage = Number.parseInt(query.active_page || '1', 10);
  const historyPage = Number.parseInt(query.history_page || '1', 10);
  const limit = Number.parseInt(query.limit || '25', 10);
  if (!Number.isInteger(activePage) || activePage < 1) {
    throw new ApiError(400, 'INVALID_QUERY', 'active_page must be a positive integer');
  }
  if (!Number.isInteger(historyPage) || historyPage < 1) {
    throw new ApiError(400, 'INVALID_QUERY', 'history_page must be a positive integer');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new ApiError(400, 'INVALID_QUERY', 'limit must be between 1 and 100');
  }

  return {
    status,
    type,
    limit,
    activeOffset: (activePage - 1) * limit,
    historyOffset: (historyPage - 1) * limit,
  };
};
