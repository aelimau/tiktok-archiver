/**
 * Liked-entry repository: the saved likes list of each monitored profile.
 * Each function accepts database helpers (dbRun, dbGet, dbAll) for dependency injection.
 */

/**
 * Record every entry a likes scan returned. Entries are never removed or flagged:
 * a scan that finds nothing changes nothing.
 * @param {Function} dbRun
 * @param {string} ownerChannelId
 * @param {Array<{postId: string, url: string, authorChannelId: string|null, mediaKind: string}>} entries
 * @param {string} seenAt - ISO timestamp shared by every row of this scan
 * @returns {Promise<void>}
 */
export const upsertLikedEntries = async (dbRun, ownerChannelId, entries, seenAt) => {
  for (const entry of entries) {
    await dbRun(
      `INSERT INTO liked_entries
         (owner_channel_id, post_id, url, author_channel_id, media_kind, first_seen_at, last_seen_at, is_stale)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0)
       ON CONFLICT (owner_channel_id, post_id) DO UPDATE SET
         url = excluded.url,
         author_channel_id = excluded.author_channel_id,
         media_kind = excluded.media_kind,
         last_seen_at = excluded.last_seen_at,
         is_stale = 0`,
      [
        ownerChannelId,
        entry.postId,
        entry.url,
        entry.authorChannelId,
        entry.mediaKind,
        seenAt,
        seenAt,
      ],
    );
  }
};

/**
 * One page of a profile's likes, joined to the archived post when there is one.
 * @param {Function} dbAll
 * @param {string} ownerChannelId
 * @param {{limit: number, offset: number}} page
 * @returns {Promise<Array>}
 */
export const listLikedEntries = (dbAll, ownerChannelId, { limit, offset }) =>
  dbAll(
    `SELECT l.post_id, l.url, l.author_channel_id, l.media_kind, l.is_stale,
            l.first_seen_at, l.last_seen_at,
            p.id AS archived_id, p.type AS archived_type, p.title AS archived_title,
            p.url AS archived_url, p.thumbnail_path AS archived_thumbnail_path,
            p.file_path AS archived_file_path
     FROM liked_entries l
     LEFT JOIN posts p ON p.id = l.post_id
     WHERE l.owner_channel_id = ?
     ORDER BY CAST(l.post_id AS INTEGER) DESC
     LIMIT ? OFFSET ?`,
    [ownerChannelId, limit, offset],
  );

/**
 * @param {Function} dbGet
 * @param {string} ownerChannelId
 * @returns {Promise<number>}
 */
export const countLikedEntries = (dbGet, ownerChannelId) =>
  dbGet('SELECT COUNT(*) AS total FROM liked_entries WHERE owner_channel_id = ?', [ownerChannelId])
    .then((row) => row?.total || 0);
