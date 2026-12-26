/**
 * User repository: one row per channel with its archive and likes counts.
 * Each function accepts database helpers (dbRun, dbGet, dbAll) for dependency injection.
 */

const USER_SELECT = `
  SELECT c.id, c.username, c.url, c.last_checked_at, c.is_monitored,
    (SELECT COUNT(*) FROM posts p WHERE p.channel_id = c.id) AS posts_count,
    (SELECT MAX(p.downloaded_at) FROM posts p WHERE p.channel_id = c.id) AS last_archived_at,
    (SELECT COUNT(*) FROM liked_entries l WHERE l.owner_channel_id = c.id) AS likes_count,
    (SELECT cs.is_monitored FROM channel_sources cs WHERE cs.channel_id = c.id AND cs.source = 'profile') AS profile_monitored,
    (SELECT cs.is_monitored FROM channel_sources cs WHERE cs.channel_id = c.id AND cs.source = 'likes') AS likes_monitored,
    (SELECT cs.is_monitored FROM channel_sources cs WHERE cs.channel_id = c.id AND cs.source = 'reposts') AS reposts_monitored
  FROM channels c
`;

/**
 * One page of channels, monitored or not, for the Users list.
 * @param {Function} dbAll
 * @param {{limit: number, offset: number}} page
 * @returns {Promise<Array>}
 */
export const listUserRows = (dbAll, { limit, offset }) =>
  dbAll(`${USER_SELECT} ORDER BY c.is_monitored DESC, c.id ASC LIMIT ? OFFSET ?`, [limit, offset]);

/**
 * Total channels for the Users list pager.
 * @param {Function} dbGet
 * @returns {Promise<number>}
 */
export const countUserRows = (dbGet) =>
  dbGet('SELECT COUNT(*) AS total FROM channels', []).then((row) => row?.total || 0);

/**
 * @param {Function} dbGet
 * @param {string} id
 * @returns {Promise<Object|null>}
 */
export const getUserRow = (dbGet, id) =>
  dbGet(`${USER_SELECT} WHERE c.id = ?`, [id]).then((row) => row || null);
