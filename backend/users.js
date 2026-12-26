import { ApiError } from './validation.js';
import { countLikedEntries, listLikedEntries } from './repositories/liked-entry-repository.js';
import { countUserRows, getUserRow, listUserRows } from './repositories/user-repository.js';

const toUser = (row) => ({
  id: row.id,
  username: row.username,
  url: row.url,
  is_monitored: row.is_monitored ? 1 : 0,
  last_checked_at: row.last_checked_at || null,
  last_archived_at: row.last_archived_at || null,
  posts_count: row.posts_count || 0,
  likes_count: row.likes_count || 0,
  sources: {
    profile: { is_monitored: row.profile_monitored ? 1 : 0 },
    likes: { is_monitored: row.likes_monitored ? 1 : 0 },
    reposts: { is_monitored: row.reposts_monitored ? 1 : 0 },
  },
});

const toLikeEntry = (row) => ({
  post_id: row.post_id,
  url: row.url,
  author_channel_id: row.author_channel_id || null,
  media_kind: row.media_kind,
  is_stale: row.is_stale === 1,
  first_seen_at: row.first_seen_at,
  last_seen_at: row.last_seen_at,
  archived: Boolean(row.archived_id),
  post: row.archived_id
    ? {
        id: row.archived_id,
        type: row.archived_type,
        title: row.archived_title || null,
        url: row.archived_url || null,
        thumbnail_path: row.archived_thumbnail_path || null,
        has_file: Boolean(row.archived_file_path),
      }
    : null,
});

/**
 * Deep users module. A user is a channel: its archived posts (the Profile tab)
 * and its saved likes list (the Likes tab) come from liked_entries.
 * @param {{database: {all: Function, get: Function}}} deps
 */
export const createUserDirectory = ({ database }) => {
  const { all, get } = database;

  const list = async ({ limit, offset, page }) => {
    const [rows, total] = await Promise.all([
      listUserRows(all, { limit, offset }),
      countUserRows(get),
    ]);
    return { users: rows.map(toUser), total, page, limit };
  };

  const requireUser = async (id) => {
    const row = await getUserRow(get, id);
    if (!row) throw new ApiError(404, 'NOT_FOUND', 'User not found');
    return row;
  };

  const detail = async (id) => toUser(await requireUser(id));

  const likes = async (id, { limit, offset, page }) => {
    await requireUser(id);
    const [rows, total] = await Promise.all([
      listLikedEntries(all, id, { limit, offset }),
      countLikedEntries(get, id),
    ]);
    return { entries: rows.map(toLikeEntry), total, page, limit };
  };

  return Object.freeze({ list, detail, likes });
};
