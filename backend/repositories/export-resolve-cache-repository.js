/**
 * Persistent video_id → canonical URL cache for TikTok export share-link resolution.
 */

const CACHEABLE_STATUSES = new Set(['ok', 'not_found', 'no_author']);

export const isCacheableStatus = (status) => CACHEABLE_STATUSES.has(status);

/**
 * @param {Function} dbGet
 * @param {string} videoId
 */
export const getCachedResolution = (dbGet, videoId) =>
  dbGet('SELECT * FROM export_resolve_cache WHERE video_id = ?', [videoId]).then((row) => row || null);

/**
 * @param {Function} dbRun
 * @param {{ videoId: string, canonicalUrl?: string | null, username?: string | null, status: string, detail?: string }} entry
 */
export const upsertCachedResolution = (dbRun, entry) => {
  if (!isCacheableStatus(entry.status)) return Promise.resolve();
  const updatedAt = new Date().toISOString();
  return dbRun(
    `INSERT INTO export_resolve_cache (video_id, canonical_url, username, status, detail, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(video_id) DO UPDATE SET
       canonical_url = excluded.canonical_url,
       username = excluded.username,
       status = excluded.status,
       detail = excluded.detail,
       updated_at = excluded.updated_at`,
    [
      entry.videoId,
      entry.canonicalUrl ?? null,
      entry.username ?? null,
      entry.status,
      entry.detail ?? null,
      updatedAt,
    ],
  );
};

export const createSqliteResolveCache = (database) => ({
  get: (videoId) => getCachedResolution(database.get, videoId),
  set: (entry) => upsertCachedResolution(database.run, entry),
});
