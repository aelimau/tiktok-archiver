import fs from 'fs';
import path from 'path';
import { database as defaultDatabase } from './database.js';
import {
  mergeDownloadPolicy,
  readStoredPolicy,
  resolveDownloadPolicy,
  serializeDownloadPolicy,
} from './download-policy.js';
import { normalizeProfileUrl, profileSourceFromUrl, requireTikTokUsername } from './identity.js';
import { logger } from './logger.js';
import { ApiError } from './validation.js';
import {
  getChannelById,
  setChannelDownloadPolicy,
  upsertChannel,
  updateLastChecked,
  updateChannelUrl,
  getMonitoredSourceUrls,
  getMonitoredChannelSources,
  listChannels as repoListChannels,
  listChannelSources,
  listChannelSourceCounts,
  upsertChannelSource,
  setChannelSourcesMonitored,
  updateChannelSourceLastChecked,
  refreshChannelMonitored,
} from './repositories/channel-repository.js';

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const SOURCE_NAMES = ['profile', 'likes'];

// The profile URL without the /liked suffix, e.g. https://www.tiktok.com/@alice
const baseProfileUrl = (url) => url.replace(/\/liked$/, '');

// URL of one source: the profile itself, or its liked-videos page.
export const sourceUrlFor = (baseUrl, source) =>
  source === 'likes' ? `${baseUrl}/liked` : baseUrl;

const sourceKey = (channelId, source) => `${channelId}\u0000${source}`;

/**
 * Deep monitored-profiles module.
 *
 * Owns reconciliation between channels.txt and SQLite, profile mutations,
 * scheduled scan requests, and monitor timing. Each profile has up to two
 * monitored sources: 'profile' (its posts) and 'likes' (videos it liked).
 * The text file and SQLite remain two intentional adapters to the same state.
 */
export const createMonitoredProfiles = ({
  channelsFile,
  database = defaultDatabase,
  queue,
  intervalMs = SIX_HOURS_MS,
}) => {
  const { all, get, run } = database;
  let lastRunAt = null;
  let nextRunAt = null;
  let timer = null;

  const ensureFile = () => {
    const dir = path.dirname(channelsFile);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(channelsFile))
      fs.writeFileSync(channelsFile, '', 'utf8');
  };

  const syncFromFile = async () => {
    ensureFile();
    const content = fs.readFileSync(channelsFile, 'utf8');
    const lines = content
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'));

    const fileSources = new Set();
    const touched = new Set();

    for (const line of lines) {
      try {
        const url = normalizeProfileUrl(line);
        const id = requireTikTokUsername(url);
        const source = profileSourceFromUrl(url);
        fileSources.add(sourceKey(id, source));

        const existing = await getChannelById(get, id);
        if (existing) {
          await updateChannelUrl(run, id, baseProfileUrl(url));
        } else {
          await upsertChannel(run, {
            id,
            username: id.replace(/^@/, ''),
            url: baseProfileUrl(url),
            created_at: new Date().toISOString(),
            is_monitored: 1,
          });
          logger.info('channel synced from file', { channel_id: id });
        }
        await upsertChannelSource(run, {
          channel_id: id,
          source,
          url,
          created_at: new Date().toISOString(),
          is_monitored: 1,
        });
        touched.add(id);
      } catch (error) {
        logger.warn('ignored invalid channels file entry', {
          entry: line,
          error,
        });
      }
    }

    const dbMonitored = await all(
      'SELECT channel_id, source FROM channel_sources WHERE is_monitored = 1',
    );
    for (const row of dbMonitored) {
      if (!fileSources.has(sourceKey(row.channel_id, row.source))) {
        await setChannelSourcesMonitored(run, row.channel_id, 0, row.source);
        touched.add(row.channel_id);
        logger.info('channel source unmonitored from file sync', {
          channel_id: row.channel_id,
          source: row.source,
        });
      }
    }

    for (const channelId of touched) {
      await refreshChannelMonitored(run, channelId);
    }
  };

  const syncToFile = async () => {
    ensureFile();
    const monitored = await getMonitoredSourceUrls(all);
    const nextContent = `${monitored.map((row) => row.url).join('\n')}\n`;
    const temporaryFile = `${channelsFile}.${process.pid}.tmp`;
    fs.writeFileSync(temporaryFile, nextContent, 'utf8');
    fs.renameSync(temporaryFile, channelsFile);
  };

  const listChannels = async () => {
    const [channels, sources, counts] = await Promise.all([
      repoListChannels(all),
      listChannelSources(all),
      listChannelSourceCounts(all),
    ]);
    return channels.map((channel) => {
      const baseUrl = baseProfileUrl(channel.url);
      return {
        ...channel,
        download_policy: resolveDownloadPolicy(readStoredPolicy(channel.download_policy)),
        sources: SOURCE_NAMES.map((source) => {
          const row = sources.find(
            (item) => item.channel_id === channel.id && item.source === source,
          );
          const count = counts.find(
            (item) => item.channel_id === channel.id && item.source === source,
          );
          return {
            source,
            url: row?.url || sourceUrlFor(baseUrl, source),
            is_monitored: row?.is_monitored ? 1 : 0,
            last_checked_at: row?.last_checked_at || null,
            downloaded_count: count?.count || 0,
          };
        }),
      };
    });
  };

  /**
   * Set the provider policy that posts from this profile are downloaded with.
   * Only the kinds in `policy` change; the rest keep their current choice.
   * @param {string} id
   * @param {object} policy - partial { video?, photo? } from validation
   * @returns {Promise<{video: object, photo: object}>} the full policy now stored
   */
  const setDownloadPolicy = async (id, policy) => {
    const channel = await getChannelById(get, id);
    if (!channel) throw new ApiError(404, 'NOT_FOUND', 'Channel not found');
    const current = resolveDownloadPolicy(readStoredPolicy(channel.download_policy));
    const next = mergeDownloadPolicy(current, policy);
    await setChannelDownloadPolicy(run, id, serializeDownloadPolicy(next));
    return next;
  };

  /**
   * Start monitoring a profile for the given sources.
   * @param {string} input - profile URL or @handle (a /liked URL also adds 'likes')
   * @param {string[]} [sources=['profile']]
   * @param {object} [policy] - optional partial provider policy for the profile
   * @returns {Promise<{id: string, url: string, sources: Array<{source: string, url: string}>}>}
   */
  const monitorProfile = async (input, sources = ['profile'], policy) => {
    const url = normalizeProfileUrl(input);
    const id = requireTikTokUsername(url);
    const base = baseProfileUrl(url);
    const wanted = new Set(sources);
    if (profileSourceFromUrl(url) === 'likes') wanted.add('likes');

    const existing = await getChannelById(get, id);
    if (existing) {
      await updateChannelUrl(run, id, base);
    } else {
      await upsertChannel(run, {
        id,
        username: id.replace(/^@/, ''),
        url: base,
        created_at: new Date().toISOString(),
        is_monitored: 1,
      });
    }

    const monitoredSources = [];
    for (const source of wanted) {
      const sourceUrl = sourceUrlFor(base, source);
      await upsertChannelSource(run, {
        channel_id: id,
        source,
        url: sourceUrl,
        created_at: new Date().toISOString(),
        is_monitored: 1,
      });
      monitoredSources.push({ source, url: sourceUrl });
    }
    if (policy) await setDownloadPolicy(id, policy);
    await refreshChannelMonitored(run, id);
    await syncToFile();
    return { id, url: base, sources: monitoredSources };
  };

  /**
   * Resume monitoring one source of an existing profile.
   * @returns {Promise<{id: string, source: string, url: string}>}
   */
  const startSource = async (id, source) => {
    const channel = await getChannelById(get, id);
    if (!channel) throw new ApiError(404, 'NOT_FOUND', 'Channel not found');
    const url = sourceUrlFor(baseProfileUrl(normalizeProfileUrl(id)), source);
    await upsertChannelSource(run, {
      channel_id: id,
      source,
      url,
      created_at: new Date().toISOString(),
      is_monitored: 1,
    });
    await refreshChannelMonitored(run, id);
    await syncToFile();
    return { id, source, url };
  };

  /**
   * Stop monitoring one source, or every source of the profile when source is omitted.
   */
  const stopMonitoring = async (id, source = null) => {
    await setChannelSourcesMonitored(run, id, 0, source);
    await refreshChannelMonitored(run, id);
    await syncToFile();
  };

  const runMonitor = async () => {
    if (!queue) throw new Error('Monitored profiles require a queue');
    lastRunAt = new Date().toISOString();
    nextRunAt = new Date(Date.now() + intervalMs).toISOString();
    logger.info('monitor scan started');
    await syncFromFile();
    const monitored = await getMonitoredChannelSources(all);
    for (const row of monitored) {
      await queue.enqueue(row.url, 'channel', {
        source: row.source,
        channelId: row.channel_id,
      });
      await updateChannelSourceLastChecked(run, row.channel_id, row.source);
      await updateLastChecked(run, row.channel_id);
    }
    logger.info('monitor scan finished', { source_count: monitored.length });
  };

  const startMonitor = () => {
    if (timer) return;
    nextRunAt = new Date(Date.now() + intervalMs).toISOString();
    timer = setInterval(() => {
      runMonitor().catch((error) =>
        logger.error('scheduled monitor failed', { error }),
      );
    }, intervalMs);
    timer.unref?.();
  };

  const stopMonitor = () => {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
    nextRunAt = null;
  };

  const monitorState = () => ({
    lastRunAt,
    nextRunAt,
    intervalMs,
    running: Boolean(timer),
  });

  return Object.freeze({
    syncFromFile,
    syncToFile,
    listChannels,
    monitorProfile,
    setDownloadPolicy,
    startSource,
    stopMonitoring,
    runMonitor,
    startMonitor,
    stopMonitor,
    monitorState,
  });
};
