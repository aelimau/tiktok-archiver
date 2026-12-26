import fs from 'fs';
import path from 'path';
import { database as defaultDatabase } from './database.js';
import { DEFAULT_SOURCE_PROVIDER } from './download-policy.js';
import { normalizeProfileUrl, profileSourceFromUrl, requireTikTokUsername } from './identity.js';
import { logger } from './logger.js';
import { ApiError } from './validation.js';
import {
  getChannelById,
  getChannelSource,
  setChannelSourceProvider,
  upsertChannel,
  updateChannelUrl,
  getMonitoredSourceUrls,
  getMonitoredChannelSources,
  listChannels as repoListChannels,
  countChannels,
  listChannelSources,
  listChannelSourceCounts,
  upsertChannelSource,
  setChannelSourcesMonitored,
  refreshChannelMonitored,
} from './repositories/channel-repository.js';

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
// How often the monitor looks for due sources.
const TICK_MS = 10 * 60 * 1000;
const SOURCE_NAMES = ['profile', 'likes', 'reposts'];

// URL path suffix of each non-profile source.
const SOURCE_SUFFIX = { likes: '/liked', reposts: '/reposts' };

// The profile URL without a source suffix, e.g. https://www.tiktok.com/@alice
const baseProfileUrl = (url) => url.replace(/\/(liked|reposts)$/, '');

// URL of one source: the profile itself, or its liked or reposts page.
export const sourceUrlFor = (baseUrl, source) =>
  SOURCE_SUFFIX[source] ? `${baseUrl}${SOURCE_SUFFIX[source]}` : baseUrl;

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
  const tickMs = Math.min(intervalMs, TICK_MS);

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

  // Attaches each channel's profile sources and archived counts. channelIds scopes the
  // lookups to one page of channels; null reads every source.
  const withSources = async (channels, channelIds) => {
    const [sources, counts] = await Promise.all([
      listChannelSources(all, channelIds),
      listChannelSourceCounts(all, channelIds),
    ]);
    return channels.map((channel) => {
      const baseUrl = baseProfileUrl(channel.url);
      return {
        ...channel,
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
            download_provider: row?.download_provider || DEFAULT_SOURCE_PROVIDER,
            downloaded_count: count?.count || 0,
          };
        }),
      };
    });
  };

  const listChannels = async () => withSources(await repoListChannels(all), null);

  // One page of channels (monitored only when asked), with the total for the pager.
  const listChannelPage = async ({ monitored, limit, offset }) => {
    const [rows, total] = await Promise.all([
      repoListChannels(all, { monitoredOnly: monitored, limit, offset }),
      countChannels(get, { monitoredOnly: monitored }),
    ]);
    return { channels: await withSources(rows, rows.map((row) => row.id)), total };
  };

  /**
   * Start monitoring a profile for the given sources.
   * @param {string} input - profile URL or @handle (a /liked URL also adds 'likes')
   * @param {string[]} [sources=['profile']]
   * @param {string} [provider] - download provider for the listed sources; existing sources keep theirs when omitted
   * @returns {Promise<{id: string, url: string, sources: Array<{source: string, url: string}>}>}
   */
  const monitorProfile = async (input, sources = ['profile'], provider) => {
    const url = normalizeProfileUrl(input);
    const id = requireTikTokUsername(url);
    const base = baseProfileUrl(url);
    const wanted = new Set(sources);
    const urlSource = profileSourceFromUrl(url);
    if (urlSource !== 'profile') wanted.add(urlSource);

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
        download_provider: provider,
      });
      monitoredSources.push({ source, url: sourceUrl });
    }
    await refreshChannelMonitored(run, id);
    await syncToFile();
    return { id, url: base, sources: monitoredSources };
  };

  /**
   * Resume monitoring one source of an existing profile.
   * @param {string} id
   * @param {string} source
   * @param {string} [provider] - new download provider; the source keeps its current one when omitted
   * @returns {Promise<{id: string, source: string, url: string}>}
   */
  const startSource = async (id, source, provider) => {
    const channel = await getChannelById(get, id);
    if (!channel) throw new ApiError(404, 'NOT_FOUND', 'Channel not found');
    const url = sourceUrlFor(baseProfileUrl(normalizeProfileUrl(id)), source);
    await upsertChannelSource(run, {
      channel_id: id,
      source,
      url,
      created_at: new Date().toISOString(),
      is_monitored: 1,
      download_provider: provider,
    });
    await refreshChannelMonitored(run, id);
    await syncToFile();
    return { id, source, url };
  };

  /**
   * Change the download provider of one monitored source. Posts it queues from now
   * on use the new provider; posts already queued keep theirs.
   * @param {string} id
   * @param {string} source
   * @param {string} provider
   * @returns {Promise<{id: string, source: string, download_provider: string}>}
   */
  const setSourceProvider = async (id, source, provider) => {
    const row = await getChannelSource(get, id, source);
    if (!row) throw new ApiError(404, 'NOT_FOUND', 'Profile source not found');
    await setChannelSourceProvider(run, id, source, provider);
    return { id, source, download_provider: provider };
  };

  /**
   * Stop monitoring one source, or every source of the profile when source is omitted.
   */
  const stopMonitoring = async (id, source = null) => {
    await setChannelSourcesMonitored(run, id, 0, source);
    await refreshChannelMonitored(run, id);
    await syncToFile();
  };

  // Queues a scan for each monitored source that is due: never checked, or its last
  // finished check is older than intervalMs. Runs at startup and on every tick, so a
  // restart does not rescan sources that were checked recently.
  const runMonitor = async () => {
    if (!queue) throw new Error('Monitored profiles require a queue');
    lastRunAt = new Date().toISOString();
    nextRunAt = new Date(Date.now() + tickMs).toISOString();
    logger.info('monitor scan started');
    await syncFromFile();
    const monitored = await getMonitoredChannelSources(all);
    const now = Date.now();
    let queuedCount = 0;
    for (const row of monitored) {
      const due = !row.last_checked_at || now - Date.parse(row.last_checked_at) >= intervalMs;
      if (!due) continue;
      queuedCount += 1;
      await queue.enqueue(row.url, 'channel', {
        source: row.source,
        channelId: row.channel_id,
      });
    }
    logger.info('monitor scan finished', { source_count: queuedCount });
  };

  const startMonitor = () => {
    if (timer) return;
    nextRunAt = new Date(Date.now() + tickMs).toISOString();
    timer = setInterval(() => {
      runMonitor().catch((error) =>
        logger.error('scheduled monitor failed', { error }),
      );
    }, tickMs);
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
    listChannelPage,
    monitorProfile,
    startSource,
    setSourceProvider,
    stopMonitoring,
    runMonitor,
    startMonitor,
    stopMonitor,
    monitorState,
  });
};
