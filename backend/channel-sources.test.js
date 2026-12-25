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
