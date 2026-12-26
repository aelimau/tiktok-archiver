import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createMonitoredProfiles } from './channels.js';
import { createCatalogSchema, createTestDatabase } from './tests/helpers/database.js';

const setup = async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sources-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const channelsFile = path.join(directory, 'channels.txt');
  const database = createTestDatabase();
  await createCatalogSchema(database);
  t.after(() => database.close());
  const queued = [];
  const profiles = createMonitoredProfiles({
    channelsFile,
    database,
    queue: {
      enqueue: async (url, type, options) => {
        queued.push({ url, type, options });
        return { created: true };
      },
    },
  });
  return { channelsFile, database, profiles, queued };
};

const monitoredSources = (database) =>
  database.all(
    'SELECT channel_id, source, is_monitored FROM channel_sources ORDER BY source',
  );

test('monitoring a profile adds its profile and likes sources to channels.txt', async (t) => {
  const { channelsFile, database, profiles } = await setup(t);

  const result = await profiles.monitorProfile('@alice', ['profile', 'likes']);

  assert.deepEqual(result.sources.map((source) => source.source), ['profile', 'likes']);
  const lines = fs.readFileSync(channelsFile, 'utf8').trim().split('\n').sort();
  assert.deepEqual(lines, [
    'https://www.tiktok.com/@alice',
    'https://www.tiktok.com/@alice/liked',
  ]);
  const rows = await monitoredSources(database);
  assert.deepEqual(rows.map((row) => [row.source, row.is_monitored]), [
    ['likes', 1],
    ['profile', 1],
  ]);
});

test('stopping one source keeps the other monitored and the channel active', async (t) => {
  const { channelsFile, database, profiles } = await setup(t);
  await profiles.monitorProfile('@alice', ['profile', 'likes']);

  await profiles.stopMonitoring('@alice', 'likes');

  assert.equal(fs.readFileSync(channelsFile, 'utf8').trim(), 'https://www.tiktok.com/@alice');
  const channel = await database.get("SELECT is_monitored FROM channels WHERE id = '@alice'");
  assert.equal(channel.is_monitored, 1);
  const rows = await monitoredSources(database);
  assert.deepEqual(rows.map((row) => [row.source, row.is_monitored]), [
    ['likes', 0],
    ['profile', 1],
  ]);
});

test('runMonitor queues one scan per monitored source with its source and owner', async (t) => {
  const { profiles, queued } = await setup(t);
  await profiles.monitorProfile('@alice', ['profile', 'likes']);
  queued.length = 0;

  await profiles.runMonitor();

  assert.deepEqual(
    queued.map((item) => [item.url, item.options.source, item.options.channelId]).sort(),
    [
      ['https://www.tiktok.com/@alice', 'profile', '@alice'],
      ['https://www.tiktok.com/@alice/liked', 'likes', '@alice'],
    ],
  );
});

test('editing channels.txt by hand unmonitors only the removed source', async (t) => {
  const { channelsFile, database, profiles } = await setup(t);
  await profiles.monitorProfile('@alice', ['profile', 'likes']);

  fs.writeFileSync(channelsFile, 'https://www.tiktok.com/@alice/liked\n', 'utf8');
  await profiles.syncFromFile();

  const rows = await monitoredSources(database);
  assert.deepEqual(rows.map((row) => [row.source, row.is_monitored]), [
    ['likes', 1],
    ['profile', 0],
  ]);
});

test('listChannels reports both sources with their monitoring state', async (t) => {
  const { profiles } = await setup(t);
  await profiles.monitorProfile('@alice', ['profile']);

  const [channel] = await profiles.listChannels();

  assert.deepEqual(
    channel.sources.map((source) => [source.source, source.is_monitored, source.url]),
    [
      ['profile', 1, 'https://www.tiktok.com/@alice'],
      ['likes', 0, 'https://www.tiktok.com/@alice/liked'],
      ['reposts', 0, 'https://www.tiktok.com/@alice/reposts'],
    ],
  );
});

test('listChannelPage pages monitored profiles with a total and their sources', async (t) => {
  const { profiles } = await setup(t);
  await profiles.monitorProfile('@alice', ['profile']);
  await profiles.monitorProfile('@bob', ['profile', 'likes']);
  await profiles.monitorProfile('@carol', ['profile']);
  await profiles.stopMonitoring('@carol');

  const first = await profiles.listChannelPage({ monitored: true, limit: 1, offset: 0 });
  const second = await profiles.listChannelPage({ monitored: true, limit: 1, offset: 1 });
  const everyone = await profiles.listChannelPage({ monitored: false, limit: 10, offset: 0 });

  assert.equal(first.total, 2);
  assert.deepEqual(first.channels.map((channel) => channel.id), ['@alice']);
  assert.deepEqual(second.channels.map((channel) => channel.id), ['@bob']);
  assert.deepEqual(
    second.channels[0].sources.map((source) => [source.source, source.is_monitored]),
    [['profile', 1], ['likes', 1], ['reposts', 0]],
  );
  assert.equal(everyone.total, 3);
});
test('monitor scans only sources whose last finished check is older than the interval', async (t) => {
  const { database, profiles, queued } = await setup(t);
  await profiles.monitorProfile('@alice', ['profile']);

  await profiles.runMonitor();
  assert.equal(queued.length, 1, 'a source never checked is due');

  // Queuing a scan does not count as checked; only a finished attempt does.
  await profiles.runMonitor();
  assert.equal(queued.length, 2, 'a queued but unfinished scan is still due');

  await database.run('UPDATE channel_sources SET last_checked_at = ? WHERE channel_id = ?', [new Date().toISOString(), '@alice']);
  await profiles.runMonitor();
  assert.equal(queued.length, 2, 'a source checked just now is not due');

  const sevenHoursAgo = new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString();
  await database.run('UPDATE channel_sources SET last_checked_at = ? WHERE channel_id = ?', [sevenHoursAgo, '@alice']);
  await profiles.runMonitor();
  assert.equal(queued.length, 3, 'a source last checked long ago is due again');
});

test('startSource resumes a stopped source for an existing profile', async (t) => {
  const { database, profiles } = await setup(t);
  await profiles.monitorProfile('@alice', ['profile']);
  await profiles.stopMonitoring('@alice');

  const resumed = await profiles.startSource('@alice', 'likes');

  assert.equal(resumed.url, 'https://www.tiktok.com/@alice/liked');
  const rows = await monitoredSources(database);
  assert.deepEqual(rows.map((row) => [row.source, row.is_monitored]), [
    ['likes', 1],
    ['profile', 0],
  ]);
});
