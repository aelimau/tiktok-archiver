import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createArchiveCatalog } from './archive-catalog.js';
import {
  createCatalogSchema,
  createTestDatabase,
} from './tests/helpers/database.js';

test('archive catalog keeps row and media-file behavior behind one interface', async (t) => {
  const downloadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-'));
  t.after(() => fs.rmSync(downloadsDir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(downloadsDir, '@alice'), { recursive: true });
  fs.writeFileSync(path.join(downloadsDir, '@alice', 'post.jpg'), 'image');
  fs.writeFileSync(path.join(downloadsDir, '@alice', 'video.mp4'), 'video');
  fs.writeFileSync(path.join(downloadsDir, '@alice', 'orphan.jpg'), 'orphan');
  fs.mkdirSync(path.join(downloadsDir, '.staging', 'in-flight'), { recursive: true });
  fs.writeFileSync(path.join(downloadsDir, '.staging', 'in-flight', 'partial.jpg'), 'partial');

  const database = createTestDatabase();
  await createCatalogSchema(database);
  t.after(() => database.close());
  await database.run(
    'INSERT INTO channels (id, username, url, created_at, is_monitored) VALUES (?, ?, ?, ?, ?)',
    ['@alice', 'alice', 'https://www.tiktok.com/@alice', new Date().toISOString(), 1],
  );
  await database.run(
    `INSERT INTO posts
     (id, channel_id, type, title, description, url, upload_date, file_path, thumbnail_path, downloaded_at, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ['1', '@alice', 'image', 'Post', '', 'https://example.com/1', '2026-01-01', '@alice/post.jpg', '@alice/post.jpg', new Date().toISOString(), '{}'],
  );
  await database.run(
    `INSERT INTO posts
     (id, channel_id, type, title, description, url, upload_date, file_path, thumbnail_path, downloaded_at, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ['2', '@alice', 'video', 'Clip', '', 'https://example.com/2', '2026-01-02', '@alice/video.mp4', '', new Date().toISOString(), '{}'],
  );
  const playbackMetadata = JSON.stringify({
    playback: {
      by_path: {
        '@alice/video.mp4': {
          video_codec: 'hevc',
          audio_codec: 'aac',
          browser_playable: false,
        },
      },
    },
  });
  await database.run(
    `UPDATE posts SET metadata_json = ? WHERE id = '2'`,
    [playbackMetadata],
  );
  const catalog = createArchiveCatalog({ database, downloadsDir });

  const filters = {
    channelIds: [],
    search: '',
    dateFrom: '',
    dateTo: '',
    missingThumbnail: false,
  };
  const random = await catalog.random({ ...filters, type: 'video' });
  assert.equal(random.id, '2');
  await assert.rejects(
    () => catalog.random({ ...filters, type: 'audio' }),
    /No archived media matches/,
  );

  const detail = await catalog.detail('1');
  assert.equal(detail.media[0].path, '@alice/post.jpg');
  const videoDetail = await catalog.detail('2');
  assert.equal(videoDetail.media[0].video_codec, 'hevc');
  assert.equal(videoDetail.media[0].browser_playable, false);
  assert.equal(videoDetail.post.browser_playable, false);

  const acquisitionMetadata = JSON.stringify({
    acquisition: {
      provider: 'musicaldown',
      failed_attempts: [{ provider: 'ytdlp', error: 'extract failed' }],
      musicaldown_quality: 'hd',
    },
    downloader: 'musicaldown',
  });
  await database.run(`UPDATE posts SET metadata_json = ? WHERE id = '1'`, [acquisitionMetadata]);
  const provenanceDetail = await catalog.detail('1');
  assert.equal(provenanceDetail.post.download_provider, 'musicaldown');
  assert.equal(provenanceDetail.post.download_provider_label, 'musicaldown');
  assert.equal(provenanceDetail.post.musicaldown_quality, 'hd');
  assert.equal(provenanceDetail.post.download_failed_attempts.length, 1);
  const download = await catalog.resolveDownload('1');
  assert.equal(download.name, 'post.jpg');
  assert.deepEqual((await catalog.orphans()).map((item) => item.path), [
    '@alice/orphan.jpg',
  ]);
  assert.equal((await catalog.stats()).storage.byType.image, 2);
});
