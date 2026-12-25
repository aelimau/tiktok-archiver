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
  assert.ok(alice.last_checked_at);
  assert.deepEqual(queued, [
    { url: 'https://www.tiktok.com/@alice', type: 'channel' },
  ]);

  await profiles.monitorProfile('@bob');
  assert.match(fs.readFileSync(channelsFile, 'utf8'), /@bob/);
  await profiles.stopMonitoring('@alice');
  assert.doesNotMatch(fs.readFileSync(channelsFile, 'utf8'), /@alice/);
});

test('a profile download policy lives in SQLite, defaults until set, and never reaches channels.txt', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'profile-policy-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const channelsFile = path.join(directory, 'channels.txt');
  fs.writeFileSync(channelsFile, '', 'utf8');
  const database = createTestDatabase();
  await createCatalogSchema(database);
  t.after(() => database.close());
  const profiles = createMonitoredProfiles({ channelsFile, database, queue: { enqueue: async () => ({}) } });

  await profiles.monitorProfile('@erin');
  const defaults = (await profiles.listChannels()).find((channel) => channel.id === '@erin');
  assert.deepEqual(defaults.download_policy, {
    video: { provider: 'ytdlp', fallback: true },
    photo: { provider: 'gallery-dl', fallback: true },
  });

  const saved = await profiles.setDownloadPolicy('@erin', {
    photo: { provider: 'musicaldown', fallback: false },
  });
  assert.deepEqual(saved, {
    video: { provider: 'ytdlp', fallback: true },
    photo: { provider: 'musicaldown', fallback: false },
  });
  const listed = (await profiles.listChannels()).find((channel) => channel.id === '@erin');
  assert.deepEqual(listed.download_policy, saved);

  assert.doesNotMatch(fs.readFileSync(channelsFile, 'utf8'), /musicaldown|ytdlp|policy/);
  await assert.rejects(
    () => profiles.setDownloadPolicy('@missing', { video: { provider: 'ytdlp' } }),
    { code: 'NOT_FOUND' },
  );
});
