import sqlite3 from 'sqlite3';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { logger } from './logger.js';
import { extractUsername } from './identity.js';
import { migrateNumericProfilePaths, migrateSlideshowPostPaths } from './profile-path-migration.js';
import { migrateGalleryDlJobs } from './repositories/job-repository.js';
import { readStoredPolicy, sourceProviderFromPolicy } from './download-policy.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Ensure the data directory exists
// We will store database, channels.txt, and cookies.txt in a persistent 'data' folder
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '../data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'tiktok.db');
const DOWNLOADS_DIR = process.env.DOWNLOADS_DIR || path.join(__dirname, '../downloads');
const db = new sqlite3.Database(DB_PATH);

// Wrap sqlite3 methods in Promises for async/await usage
export const dbRun = (sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
};

export const dbGet = (sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
};

export const dbAll = (sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
};

/**
 * Stable database adapter used by deep modules.
 *
 * Passing one adapter keeps SQL mechanics behind a single seam instead of
 * threading three unrelated helper functions through every call.
 */
export const database = Object.freeze({
  run: dbRun,
  get: dbGet,
  all: dbAll,
});

const tableColumns = async (tableName) => {
  const columns = await dbAll(`PRAGMA table_info(${tableName})`);
  return new Set(columns.map((column) => column.name));
};

const addColumnIfMissing = async (tableName, columnName, definition) => {
  const columns = await tableColumns(tableName);
  if (!columns.has(columnName)) {
    await dbRun(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
    logger.info('database column added', { table: tableName, column: columnName });
  }
};

export const initDb = async () => {
  logger.info('initializing sqlite database', { path: DB_PATH });

  await dbRun(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    )
  `);

  // Create Channels table
  await dbRun(`
    CREATE TABLE IF NOT EXISTS channels (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      url TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_checked_at TEXT,
      is_monitored INTEGER DEFAULT 1
    )
  `);

  // Create Posts table
  await dbRun(`
    CREATE TABLE IF NOT EXISTS posts (
      id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL,
      type TEXT NOT NULL, -- 'video' or 'slideshow'
      title TEXT,
      description TEXT,
      url TEXT NOT NULL,
      upload_date TEXT, -- YYYY-MM-DD
      file_path TEXT, -- relative to download dir or absolute
      thumbnail_path TEXT,
      downloaded_at TEXT NOT NULL,
      metadata_json TEXT,
      FOREIGN KEY (channel_id) REFERENCES channels (id) ON DELETE CASCADE
    )
  `);

  // Create active download queue table
  await dbRun(`
    CREATE TABLE IF NOT EXISTS download_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL, -- 'channel' or 'post'
      status TEXT NOT NULL, -- 'pending', 'downloading', 'completed', 'failed', 'cancelled'
      progress INTEGER DEFAULT 0,
      log_output TEXT DEFAULT '',
      error_message TEXT,
      created_at TEXT NOT NULL,
      started_at TEXT,
      completed_at TEXT,
      attempt_count INTEGER DEFAULT 0,
      max_attempts INTEGER DEFAULT 3,
      next_attempt_at TEXT,
      last_error_class TEXT,
      cancelled_at TEXT
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS download_job_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      level TEXT NOT NULL,
      message TEXT NOT NULL,
      FOREIGN KEY (job_id) REFERENCES download_jobs (id) ON DELETE CASCADE
    )
  `);

  // Apply column migrations to pre-existing tables BEFORE creating indexes,
  // since the indexes below reference columns added here (e.g. next_attempt_at).
  await addColumnIfMissing('download_jobs', 'attempt_count', 'INTEGER DEFAULT 0');
  await addColumnIfMissing('download_jobs', 'max_attempts', 'INTEGER DEFAULT 3');
  await addColumnIfMissing('download_jobs', 'next_attempt_at', 'TEXT');
  await addColumnIfMissing('download_jobs', 'last_error_class', 'TEXT');
  await addColumnIfMissing('download_jobs', 'cancelled_at', 'TEXT');
  // Where a job's files go: the monitored profile (channel_id), the source
  // ('profile' or 'likes'), and the media kind detected during the scan.
  await addColumnIfMissing('download_jobs', 'source', 'TEXT');
  await addColumnIfMissing('download_jobs', 'channel_id', 'TEXT');
  await addColumnIfMissing('download_jobs', 'media_kind', 'TEXT');
  // Per-kind provider policy as JSON. NULL means the registry defaults apply.
  await addColumnIfMissing('download_jobs', 'download_policy', 'TEXT');
  // Download provider of the monitored source that queued the post (see channel_sources).
  await addColumnIfMissing('download_jobs', 'provider', 'TEXT');
  await addColumnIfMissing('download_jobs', 'status_message', 'TEXT');
  await addColumnIfMissing('download_jobs', 'import_batch_id', 'INTEGER');
  // Legacy per-profile provider policy. Read once by the source-provider backfill.
  await addColumnIfMissing('channels', 'download_policy', 'TEXT');
  await migrateGalleryDlJobs(dbRun);

  // One row per monitored profile source ('profile' or 'likes').
  await dbRun(`
    CREATE TABLE IF NOT EXISTS channel_sources (
      channel_id TEXT NOT NULL,
      source TEXT NOT NULL,
      url TEXT NOT NULL,
      is_monitored INTEGER DEFAULT 1,
      last_checked_at TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (channel_id, source)
    )
  `);
  await addColumnIfMissing('channel_sources', 'download_provider', "TEXT DEFAULT 'auto'");

  // Every video a monitored profile's likes scan has seen, archived or not. Rows
  // missing from a complete scan are kept and flagged stale, never deleted.
  await dbRun(`
    CREATE TABLE IF NOT EXISTS liked_entries (
      owner_channel_id TEXT NOT NULL,
      post_id TEXT NOT NULL,
      url TEXT NOT NULL,
      author_channel_id TEXT,
      media_kind TEXT,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      is_stale INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (owner_channel_id, post_id)
    )
  `);

  // Which monitored profile and source shows a post. A post is stored once in
  // posts; this table holds the links to every profile that shows it.
  await dbRun(`
    CREATE TABLE IF NOT EXISTS post_sources (
      post_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      source TEXT NOT NULL,
      PRIMARY KEY (post_id, channel_id, source)
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS import_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      status TEXT NOT NULL,
      policy_json TEXT,
      label TEXT,
      created_at TEXT NOT NULL,
      stats_json TEXT,
      error_message TEXT,
      import_job_id INTEGER
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS import_batch_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER NOT NULL,
      ordinal INTEGER NOT NULL,
      url TEXT NOT NULL,
      type TEXT NOT NULL,
      line INTEGER,
      state TEXT NOT NULL DEFAULT 'pending',
      job_id INTEGER,
      share_url TEXT,
      video_id TEXT,
      resolve_error TEXT,
      FOREIGN KEY (batch_id) REFERENCES import_batches (id) ON DELETE CASCADE
    )
  `);
  await addColumnIfMissing('import_batch_items', 'share_url', 'TEXT');
  await addColumnIfMissing('import_batch_items', 'video_id', 'TEXT');
  await addColumnIfMissing('import_batch_items', 'resolve_error', 'TEXT');

  await dbRun(
    'CREATE INDEX IF NOT EXISTS idx_import_batch_items_batch_state ON import_batch_items (batch_id, state)',
  );

  await dbRun(`
    CREATE TABLE IF NOT EXISTS export_resolve_cache (
      video_id TEXT PRIMARY KEY,
      canonical_url TEXT,
      username TEXT,
      status TEXT NOT NULL,
      detail TEXT,
      updated_at TEXT NOT NULL
    )
  `);

  await dbRun('CREATE INDEX IF NOT EXISTS idx_download_jobs_status_next ON download_jobs (status, next_attempt_at, id)');
  await dbRun('CREATE INDEX IF NOT EXISTS idx_post_sources_channel_source ON post_sources (channel_id, source, post_id)');
  await dbRun('CREATE INDEX IF NOT EXISTS idx_download_job_logs_job_id ON download_job_logs (job_id, id)');
  await dbRun('CREATE INDEX IF NOT EXISTS idx_liked_entries_owner ON liked_entries (owner_channel_id, post_id)');

  await dbRun(
    `INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)`,
    ['001_initial_and_queue_controls', new Date().toISOString()]
  );

  logger.info('sqlite database initialized');
  
  // Run database healing to fix any existing corrupt/numeric channel mappings
  await healDatabase();
  await backfillSourceLinks();
  await backfillLikedEntries();
  await backfillSourceProviders();
  await clearLikedStaleFlags();
};

// Stale marking was removed: a scan never flags entries, so any flag left by an
// earlier version is cleared once. Rows stay; only is_stale changes.
const CLEAR_LIKED_STALE_VERSION = '005_clear_liked_stale';

const clearLikedStaleFlags = async () => {
  if (await isMigrationApplied(CLEAR_LIKED_STALE_VERSION)) return;
  await dbRun('UPDATE liked_entries SET is_stale = 0 WHERE is_stale = 1');
  await markMigrationApplied(CLEAR_LIKED_STALE_VERSION);
  logger.info('liked entries stale flags cleared');
};

// One-time migration for the profile/likes split: every existing channel gets a
// 'profile' source with its current monitoring state, and every existing post is
// linked to its author's profile. Runs after healing so channel_id is final.
// Only database rows change; no files move.
const SOURCE_BACKFILL_VERSION = '002_profile_source_backfill';

const backfillSourceLinks = async () => {
  const applied = await dbGet('SELECT version FROM schema_migrations WHERE version = ?', [SOURCE_BACKFILL_VERSION]);
  if (applied) return;

  await dbRun(`
    INSERT OR IGNORE INTO channel_sources (channel_id, source, url, is_monitored, last_checked_at, created_at)
    SELECT id, 'profile', url, is_monitored, last_checked_at, created_at FROM channels
  `);
  await dbRun(`
    INSERT OR IGNORE INTO post_sources (post_id, channel_id, source)
    SELECT id, channel_id, 'profile' FROM posts
  `);
  await dbRun(
    'INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)',
    [SOURCE_BACKFILL_VERSION, new Date().toISOString()],
  );
  logger.info('profile source backfill completed');
};

const isMigrationApplied = async (version) =>
  Boolean(await dbGet('SELECT version FROM schema_migrations WHERE version = ?', [version]));

const markMigrationApplied = (version) =>
  dbRun(
    'INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)',
    [version, new Date().toISOString()],
  );

// Likes seen before liked_entries existed. Rows come from post_sources, so
// queued and failed entries are included; their url and author are unknown
// until the next likes scan rewrites them.
const LIKED_ENTRIES_BACKFILL_VERSION = '003_liked_entries_backfill';

const backfillLikedEntries = async () => {
  if (await isMigrationApplied(LIKED_ENTRIES_BACKFILL_VERSION)) return;
  const now = new Date().toISOString();
  await dbRun(`
    INSERT OR IGNORE INTO liked_entries
      (owner_channel_id, post_id, url, author_channel_id, media_kind, first_seen_at, last_seen_at, is_stale)
    SELECT ps.channel_id, ps.post_id, COALESCE(p.url, ''), p.channel_id,
      CASE WHEN p.type = 'slideshow' THEN 'slideshow' ELSE 'video' END,
      COALESCE(p.downloaded_at, ?), COALESCE(p.downloaded_at, ?), 0
    FROM post_sources ps
    LEFT JOIN posts p ON p.id = ps.post_id
    WHERE ps.source = 'likes'
  `, [now, now]);
  await markMigrationApplied(LIKED_ENTRIES_BACKFILL_VERSION);
  logger.info('liked entries backfill completed');
};

// Per-profile provider policies become the provider of each of that profile's
// sources. Only SQLite changes; the legacy channels.download_policy column stays.
const SOURCE_PROVIDER_BACKFILL_VERSION = '004_source_provider_from_profile_policy';

const backfillSourceProviders = async () => {
  if (await isMigrationApplied(SOURCE_PROVIDER_BACKFILL_VERSION)) return;
  const channels = await dbAll(
    "SELECT id, download_policy FROM channels WHERE download_policy IS NOT NULL AND download_policy != ''",
  );
  for (const channel of channels) {
    const provider = sourceProviderFromPolicy(readStoredPolicy(channel.download_policy));
    await dbRun('UPDATE channel_sources SET download_provider = ? WHERE channel_id = ?', [provider, channel.id]);
  }
  await markMigrationApplied(SOURCE_PROVIDER_BACKFILL_VERSION);
  logger.info('source provider backfill completed', { channels: channels.length });
};

const parseMetadata = (metadataJson) => {
  if (!metadataJson) return {};
  try {
    const metadata = JSON.parse(metadataJson);
    return metadata && typeof metadata === 'object' ? metadata : {};
  } catch {
    return {};
  }
};

const healDatabase = async () => {
  logger.info('database healing check started');
  try {
    // 1. Fetch all posts
    const posts = await dbAll('SELECT id, channel_id, url, file_path, thumbnail_path, metadata_json FROM posts');
    logger.info('database healing posts scanned', { count: posts.length });

    for (const post of posts) {
      const extractedUsername = extractUsername(post.url, parseMetadata(post.metadata_json));
      const correctChannelId = extractedUsername === '@unknown' ? null : extractedUsername;
      if (correctChannelId && correctChannelId !== post.channel_id) {
        logger.warn('post linked to incorrect channel', { post_id: post.id, channel_id: post.channel_id, correct_channel_id: correctChannelId });
        
        // Retrieve details from incorrect channel if it exists
        const oldChannel = await dbGet('SELECT * FROM channels WHERE id = ?', [post.channel_id]);
        
        // Ensure correct channel exists
        const correctChannelExists = await dbGet('SELECT * FROM channels WHERE id = ?', [correctChannelId]);
        if (!correctChannelExists) {
          const isMonitored = oldChannel ? oldChannel.is_monitored : 0;
          const lastChecked = oldChannel ? oldChannel.last_checked_at : null;
          await dbRun(
            'INSERT INTO channels (id, username, url, created_at, last_checked_at, is_monitored) VALUES (?, ?, ?, ?, ?, ?)',
            [
              correctChannelId, 
              correctChannelId.replace(/^@/, ''), 
              `https://www.tiktok.com/${correctChannelId}`, 
              oldChannel ? oldChannel.created_at : new Date().toISOString(),
              lastChecked,
              isMonitored
            ]
          );
          logger.info('database healing created channel', { channel_id: correctChannelId });
        } else if (oldChannel) {
          // If old channel was monitored, make sure correct channel is monitored too
          if (oldChannel.is_monitored === 1) {
            await dbRun('UPDATE channels SET is_monitored = 1 WHERE id = ?', [correctChannelId]);
          }
          // If old channel has scan history and correct channel doesn't, copy last_checked_at
          if (oldChannel.last_checked_at && !correctChannelExists.last_checked_at) {
            await dbRun('UPDATE channels SET last_checked_at = ? WHERE id = ?', [oldChannel.last_checked_at, correctChannelId]);
          }
        }

        // Update the post to link to the correct channel
        await dbRun('UPDATE posts SET channel_id = ? WHERE id = ?', [correctChannelId, post.id]);
        logger.info('database healing relinked post', { post_id: post.id, channel_id: correctChannelId });
      }
    }

    // 2. Clean up duplicate/incorrect channels
    // Any channel whose ID starts with '@' followed only by digits (numeric ID) and has 0 posts
    // can be safely removed.
    const allChannels = await dbAll('SELECT id FROM channels');
    for (const chan of allChannels) {
      const isNumeric = /^@\d+$/.test(chan.id);
      if (isNumeric) {
        // Count posts remaining
        const postCountRes = await dbGet('SELECT COUNT(*) as count FROM posts WHERE channel_id = ?', [chan.id]);
        const postCount = postCountRes ? postCountRes.count : 0;
        
        if (postCount === 0) {
          await dbRun('DELETE FROM channels WHERE id = ?', [chan.id]);
          logger.info('database healing deleted orphaned numeric channel', { channel_id: chan.id });
        }
      }
    }

    const healedPosts = await dbAll(
      'SELECT id, channel_id, type, file_path, thumbnail_path, metadata_json FROM posts'
    );
    const migration = await migrateNumericProfilePaths({
      downloadsDir: DOWNLOADS_DIR,
      posts: healedPosts,
      updatePost: ({ id, filePath, thumbnailPath, metadataJson }) => dbRun(
        'UPDATE posts SET file_path = ?, thumbnail_path = ?, metadata_json = ? WHERE id = ?',
        [filePath, thumbnailPath, metadataJson, id]
      ),
      logger
    });
    if (migration.mappings > 0) {
      logger.info('numeric profile path migration completed', migration);
    }
    const postsAfterProfileMigration = await dbAll(
      'SELECT id, channel_id, type, file_path, thumbnail_path, metadata_json FROM posts'
    );
    const slideshowMigration = await migrateSlideshowPostPaths({
      downloadsDir: DOWNLOADS_DIR,
      posts: postsAfterProfileMigration,
      updatePost: ({ id, filePath, thumbnailPath, metadataJson }) => dbRun(
        'UPDATE posts SET file_path = ?, thumbnail_path = ?, metadata_json = ? WHERE id = ?',
        [filePath, thumbnailPath, metadataJson, id]
      ),
      logger
    });
    if (slideshowMigration.migratedPosts > 0 || slideshowMigration.removedEmptyDirectories > 0) {
      logger.info('slideshow path migration completed', slideshowMigration);
    }

    logger.info('database healing check completed');
  } catch (err) {
    logger.error('database healing failed', { error: err });
  }
};
