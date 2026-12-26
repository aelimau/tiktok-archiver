/**
 * Channel repository — all SQL queries for the channels table.
 * Each function accepts database helpers (dbRun, dbGet, dbAll) for dependency injection.
 */

// Channels with at least one monitored source (the Monitored profiles list).
const MONITORED_CHANNEL_WHERE =
  'WHERE EXISTS (SELECT 1 FROM channel_sources cs WHERE cs.channel_id = c.id AND cs.is_monitored = 1)';

// SQL placeholders for an IN (...) list.
const placeholders = (values) => values.map(() => '?').join(', ');

/**
 * List channels with their post counts, optionally one page of them.
 * Without limit the full list is returned.
 * @param {Function} dbAll
 * @param {{monitoredOnly?: boolean, limit?: number, offset?: number}} [options]
 * @returns {Promise<Array>}
 */
export const listChannels = (dbAll, { monitoredOnly = false, limit, offset } = {}) =>
  dbAll(
    `
    SELECT c.*, COUNT(p.id) as downloaded_count
    FROM channels c
    LEFT JOIN posts p ON c.id = p.channel_id
    ${monitoredOnly ? MONITORED_CHANNEL_WHERE : ''}
    GROUP BY c.id
    ORDER BY c.is_monitored DESC, c.id ASC
    ${limit === undefined ? '' : 'LIMIT ? OFFSET ?'}
  `,
    limit === undefined ? [] : [limit, offset],
  );

/**
 * Count channels, optionally only those with a monitored source.
 * @param {Function} dbGet
 * @param {{monitoredOnly?: boolean}} [options]
 * @returns {Promise<number>}
 */
export const countChannels = (dbGet, { monitoredOnly = false } = {}) =>
  dbGet(`SELECT COUNT(*) AS total FROM channels c ${monitoredOnly ? MONITORED_CHANNEL_WHERE : ''}`, [])
    .then((row) => row?.total || 0);

/**
 * Get a single channel by its ID (TikTok @handle).
 * @param {Function} dbGet
 * @param {string} id
 * @returns {Promise<Object|null>}
 */
export const getChannelById = (dbGet, id) =>
  dbGet('SELECT * FROM channels WHERE id = ?', [id]).then((row) => row || null);

/**
 * Upsert a channel — inserts if not exists, updates url/username if it does.
 * @param {Function} dbRun
 * @param {Object} channel
 * @param {string} channel.id
 * @param {string} channel.username
 * @param {string} channel.url
 * @param {string} channel.created_at
 * @param {number} channel.is_monitored
 * @returns {Promise<void>}
 */
export const upsertChannel = (dbRun, channel) =>
  dbRun(
    'INSERT OR REPLACE INTO channels (id, username, url, created_at, is_monitored) VALUES (?, ?, ?, ?, ?)',
    [
      channel.id,
      channel.username,
      channel.url,
      channel.created_at,
      channel.is_monitored,
    ],
  );

/**
 * Set the is_monitored flag for a channel.
 * @param {Function} dbRun
 * @param {string} id
 * @param {number} isMonitored
 * @returns {Promise<void>}
 */
export const setMonitored = (dbRun, id, isMonitored) =>
  dbRun('UPDATE channels SET is_monitored = ? WHERE id = ?', [isMonitored, id]);

/**
 * Update the url for a channel and set it as monitored.
 * @param {Function} dbRun
 * @param {string} id
 * @param {string} url
 * @returns {Promise<void>}
 */
export const updateChannelUrl = (dbRun, id, url) =>
  dbRun('UPDATE channels SET is_monitored = 1, url = ? WHERE id = ?', [
    url,
    id,
  ]);

/**
 * Update the last_checked_at timestamp for a channel.
 * @param {Function} dbRun
 * @param {string} id
 * @returns {Promise<void>}
 */
export const updateLastChecked = (dbRun, id) =>
  dbRun('UPDATE channels SET last_checked_at = ? WHERE id = ?', [
    new Date().toISOString(),
    id,
  ]);

/**
 * Get all monitored channel URLs.
 * @param {Function} dbAll
 * @returns {Promise<Array<{url: string}>>}
 */
export const getMonitoredUrls = (dbAll) =>
  dbAll(
    'SELECT url FROM channels WHERE is_monitored = 1 ORDER BY username ASC',
  );

/**
 * Get all channels that are currently monitored.
 * @param {Function} dbAll
 * @returns {Promise<Array>}
 */
export const getMonitoredChannels = (dbAll) =>
  dbAll('SELECT * FROM channels WHERE is_monitored = 1');

/**
 * Delete a channel by ID (orphaned numeric channels).
 * @param {Function} dbRun
 * @param {string} id
 * @returns {Promise<void>}
 */
export const deleteChannel = (dbRun, id) =>
  dbRun('DELETE FROM channels WHERE id = ?', [id]);

/**
 * Count the number of posts for a given channel.
 * @param {Function} dbGet
 * @param {string} channelId
 * @returns {Promise<number>}
 */
export const countChannelPosts = (dbGet, channelId) =>
  dbGet('SELECT COUNT(*) as count FROM posts WHERE channel_id = ?', [
    channelId,
  ]).then((row) => (row ? row.count : 0));

/**
 * List every monitored profile source ('profile' or 'likes') for all channels.
 * @param {Function} dbAll
 * @returns {Promise<Array>}
 */
/**
 * Profile sources for every channel, or only for the given channel ids (null = all).
 * @param {Function} dbAll
 * @param {string[]|null} [channelIds=null]
 * @returns {Promise<Array>}
 */
export const listChannelSources = (dbAll, channelIds = null) => {
  if (channelIds === null) return dbAll('SELECT * FROM channel_sources ORDER BY channel_id ASC, source ASC');
  if (channelIds.length === 0) return Promise.resolve([]);
  return dbAll(
    `SELECT * FROM channel_sources WHERE channel_id IN (${placeholders(channelIds)}) ORDER BY channel_id ASC, source ASC`,
    channelIds,
  );
};

/**
 * Count archived posts per channel and source (joins posts so stale links are ignored).
 * @param {Function} dbAll
 * @returns {Promise<Array<{channel_id: string, source: string, count: number}>>}
 */
/**
 * Archived post counts per channel and source, for every channel or the given ids (null = all).
 * @param {Function} dbAll
 * @param {string[]|null} [channelIds=null]
 * @returns {Promise<Array<{channel_id: string, source: string, count: number}>>}
 */
export const listChannelSourceCounts = (dbAll, channelIds = null) => {
  if (channelIds !== null && channelIds.length === 0) return Promise.resolve([]);
  const scope = channelIds === null ? '' : `WHERE ps.channel_id IN (${placeholders(channelIds)})`;
  return dbAll(`
    SELECT ps.channel_id, ps.source, COUNT(*) AS count
    FROM post_sources ps
    JOIN posts p ON p.id = ps.post_id
    ${scope}
    GROUP BY ps.channel_id, ps.source
  `, channelIds ?? []);
};

/**
 * Get one profile source row.
 * @param {Function} dbGet
 * @param {string} channelId
 * @param {string} source
 * @returns {Promise<Object|null>}
 */
export const getChannelSource = (dbGet, channelId, source) =>
  dbGet('SELECT * FROM channel_sources WHERE channel_id = ? AND source = ?', [channelId, source])
    .then((row) => row || null);

/**
 * Insert or update one profile source. Re-adding a source overwrites its URL and
 * monitoring flag. Its download provider changes only when one is given.
 * @param {Function} dbRun
 * @param {{channel_id: string, source: string, url: string, created_at: string, is_monitored?: number, download_provider?: string}} row
 * @returns {Promise<void>}
 */
export const upsertChannelSource = (dbRun, row) =>
  dbRun(
    `INSERT INTO channel_sources (channel_id, source, url, is_monitored, created_at, download_provider)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (channel_id, source) DO UPDATE SET
       url = excluded.url,
       is_monitored = excluded.is_monitored,
       download_provider = COALESCE(?, channel_sources.download_provider)`,
    [
      row.channel_id,
      row.source,
      row.url,
      row.is_monitored ?? 1,
      row.created_at,
      row.download_provider ?? 'auto',
      row.download_provider ?? null,
    ],
  );

/**
 * Set the download provider of one profile source. Posts it queues from now on use it.
 * @param {Function} dbRun
 * @param {string} channelId
 * @param {string} source
 * @param {string} provider
 * @returns {Promise<{changes: number}>}
 */
export const setChannelSourceProvider = (dbRun, channelId, source, provider) =>
  dbRun(
    'UPDATE channel_sources SET download_provider = ? WHERE channel_id = ? AND source = ?',
    [provider, channelId, source],
  );

/**
 * Set monitoring for one source, or for all sources of a channel when source is null.
 * @param {Function} dbRun
 * @param {string} channelId
 * @param {number} isMonitored
 * @param {string|null} [source=null]
 * @returns {Promise<void>}
 */
export const setChannelSourcesMonitored = (dbRun, channelId, isMonitored, source = null) =>
  dbRun(
    'UPDATE channel_sources SET is_monitored = ? WHERE channel_id = ? AND (? IS NULL OR source = ?)',
    [isMonitored, channelId, source, source],
  );

/**
 * Record that a profile source was just scanned.
 * @param {Function} dbRun
 * @param {string} channelId
 * @param {string} source
 * @returns {Promise<void>}
 */
export const updateChannelSourceLastChecked = (dbRun, channelId, source) =>
  dbRun('UPDATE channel_sources SET last_checked_at = ? WHERE channel_id = ? AND source = ?', [
    new Date().toISOString(),
    channelId,
    source,
  ]);

/**
 * Get every monitored profile source.
 * @param {Function} dbAll
 * @returns {Promise<Array>}
 */
export const getMonitoredChannelSources = (dbAll) =>
  dbAll('SELECT * FROM channel_sources WHERE is_monitored = 1 ORDER BY channel_id ASC, source ASC');

/**
 * Get the URLs of every monitored profile source (written to channels.txt).
 * @param {Function} dbAll
 * @returns {Promise<Array<{url: string}>>}
 */
export const getMonitoredSourceUrls = (dbAll) =>
  dbAll('SELECT url FROM channel_sources WHERE is_monitored = 1 ORDER BY url ASC');

/**
 * Keep channels.is_monitored in step with its sources: 1 while any source is monitored.
 * @param {Function} dbRun
 * @param {string} channelId
 * @returns {Promise<void>}
 */
export const refreshChannelMonitored = (dbRun, channelId) =>
  dbRun(
    `UPDATE channels
     SET is_monitored = CASE
       WHEN EXISTS (SELECT 1 FROM channel_sources WHERE channel_id = channels.id AND is_monitored = 1) THEN 1
       ELSE 0
     END
     WHERE id = ?`,
    [channelId],
  );

/**
 * Link a post to a monitored profile source. Idempotent.
 * @param {Function} dbRun
 * @param {{postId: string, channelId: string, source: string}} link
 * @returns {Promise<void>}
 */
export const linkPostSource = (dbRun, { postId, channelId, source }) =>
  dbRun(
    'INSERT OR IGNORE INTO post_sources (post_id, channel_id, source) VALUES (?, ?, ?)',
    [postId, channelId, source],
  );
