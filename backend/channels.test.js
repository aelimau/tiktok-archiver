import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createMonitoredProfiles } from './channels.js';
import {
  createCatalogSchema,
  createTestDatabase,
} from './tests/helpers/database.js';

test('monitored profiles reconcile file state and schedule scans through one interface', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'profiles-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const channelsFile = path.join(directory, 'channels.txt');
  fs.writeFileSync(channelsFile, '@alice\n', 'utf8');
  const database = createTestDatabase();
  await createCatalogSchema(database);
  t.after(() => database.close());
  const queued = [];
  const profiles = createMonitoredProfiles({
    channelsFile,
    database,
    queue: {
      enqueue: async (url, type) => {
        queued.push({ url, type });
        return { created: true };
      },
    },
  });

  await profiles.syncFromFile();
  await profiles.runMonitor();
  const alice = await database.get(
    "SELECT * FROM channels WHERE id = '@alice'",
  );
  assert.equal(alice.is_monitored, 1);
  // Queuing a scan does not mark the profile as checked; only a finished scan does.
  assert.equal(alice.last_checked_at, null);
  assert.deepEqual(queued, [
    { url: 'https://www.tiktok.com/@alice', type: 'channel' },
  ]);

  await profiles.monitorProfile('@bob');
  assert.match(fs.readFileSync(channelsFile, 'utf8'), /@bob/);
  await profiles.stopMonitoring('@alice');
  assert.doesNotMatch(fs.readFileSync(channelsFile, 'utf8'), /@alice/);
});

test('each source has its own download provider in SQLite, defaults to auto, and never reaches channels.txt', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'profile-provider-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const channelsFile = path.join(directory, 'channels.txt');
  fs.writeFileSync(channelsFile, '', 'utf8');
  const database = createTestDatabase();
  await createCatalogSchema(database);
  t.after(() => database.close());
  const profiles = createMonitoredProfiles({ channelsFile, database, queue: { enqueue: async () => ({}) } });

  await profiles.monitorProfile('@erin', ['profile', 'likes']);
  const defaults = (await profiles.listChannels()).find((channel) => channel.id === '@erin');
  assert.deepEqual(defaults.sources.map((source) => source.download_provider), ['auto', 'auto', 'auto']);

  await profiles.setSourceProvider('@erin', 'likes', 'yt-dlp');
  const listed = (await profiles.listChannels()).find((channel) => channel.id === '@erin');
  assert.deepEqual(
    listed.sources.map((source) => [source.source, source.download_provider]),
    [['profile', 'auto'], ['likes', 'yt-dlp'], ['reposts', 'auto']],
  );

  await profiles.monitorProfile('@erin', ['profile']);
  const kept = await database.get(
    "SELECT download_provider FROM channel_sources WHERE channel_id = '@erin' AND source = 'likes'",
  );
  assert.equal(kept.download_provider, 'yt-dlp');

  assert.doesNotMatch(fs.readFileSync(channelsFile, 'utf8'), /yt-dlp|musicaldown|provider/);
  await assert.rejects(
    () => profiles.setSourceProvider('@missing', 'profile', 'auto'),
    { code: 'NOT_FOUND' },
  );
});
