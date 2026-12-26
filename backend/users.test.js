import assert from 'node:assert/strict';
import test from 'node:test';
import { createUserDirectory } from './users.js';
import { createCatalogSchema, createTestDatabase } from './tests/helpers/database.js';

const setup = async (t) => {
  const database = createTestDatabase();
  await createCatalogSchema(database);
  t.after(() => database.close());
  const now = '2026-12-01T00:00:00.000Z';
  await database.run(
    `INSERT INTO channels (id, username, url, created_at, is_monitored) VALUES
     ('@alice', 'alice', 'https://www.tiktok.com/@alice', ?, 1),
     ('@bob', 'bob', 'https://www.tiktok.com/@bob', ?, 0)`,
    [now, now],
  );
  await database.run(
    `INSERT INTO channel_sources (channel_id, source, url, is_monitored, created_at, download_provider) VALUES
     ('@alice', 'profile', 'https://www.tiktok.com/@alice', 1, ?, 'auto'),
     ('@alice', 'likes', 'https://www.tiktok.com/@alice/liked', 0, ?, 'yt-dlp')`,
    [now, now],
  );
  await database.run(
    `INSERT INTO posts (id, channel_id, type, url, downloaded_at, file_path, thumbnail_path) VALUES
     ('100', '@alice', 'video', 'https://www.tiktok.com/@alice/video/100', '2026-12-02T00:00:00.000Z', 'alice/videos/a100.mp4', 'alice/videos/a100.jpg'),
     ('200', '@bob', 'slideshow', 'https://www.tiktok.com/@bob/photo/200', '2026-12-03T00:00:00.000Z', 'bob/photos/bob_200', NULL)`,
  );
  await database.run(
    `INSERT INTO liked_entries (owner_channel_id, post_id, url, author_channel_id, media_kind, first_seen_at, last_seen_at, is_stale) VALUES
     ('@alice', '300', 'https://www.tiktok.com/@bob/video/300', '@bob', 'video', ?, ?, 0),
     ('@alice', '200', 'https://www.tiktok.com/@bob/photo/200', '@bob', 'slideshow', ?, ?, 1),
     ('@alice', '400', 'https://www.tiktok.com/@dan/video/400', '@dan', 'video', ?, ?, 0)`,
    [now, now, now, now, now, now],
  );
  return createUserDirectory({ database });
};

test('the user list counts archived posts and liked entries for every channel', async (t) => {
  const users = await setup(t);

  const { users: list } = await users.list({ page: 1, limit: 24, offset: 0 });

  assert.deepEqual(list.map((user) => [user.id, user.is_monitored, user.posts_count, user.likes_count]), [
    ['@alice', 1, 1, 3],
    ['@bob', 0, 1, 0],
  ]);
  assert.deepEqual(list[0].sources, {
    profile: { is_monitored: 1 },
    likes: { is_monitored: 0 },
    reposts: { is_monitored: 0 },
  });
  assert.equal(list[0].last_archived_at, '2026-12-02T00:00:00.000Z');
});

test('the user list pages channels with a total', async (t) => {
  const users = await setup(t);

  const first = await users.list({ page: 1, limit: 1, offset: 0 });
  const second = await users.list({ page: 2, limit: 1, offset: 1 });

  assert.equal(first.total, 2);
  assert.equal(first.page, 1);
  assert.deepEqual(first.users.map((user) => user.id), ['@alice']);
  assert.deepEqual(second.users.map((user) => user.id), ['@bob']);
});

test('a user detail is 404 for an unknown channel', async (t) => {
  const users = await setup(t);

  assert.equal((await users.detail('@alice')).username, 'alice');
  await assert.rejects(() => users.detail('@nobody'), { code: 'NOT_FOUND' });
});

test('the likes page returns every saved entry, stale ones included, joined to archived posts', async (t) => {
  const users = await setup(t);

  const firstPage = await users.likes('@alice', { page: 1, limit: 2, offset: 0 });
  assert.equal(firstPage.total, 3);
  assert.deepEqual(firstPage.entries.map((entry) => [entry.post_id, entry.archived]), [
    ['400', false],
    ['300', false],
  ]);

  const everything = await users.likes('@alice', { page: 1, limit: 24, offset: 0 });
  const stale = everything.entries.find((entry) => entry.post_id === '200');
  assert.equal(stale.is_stale, true);
  assert.equal(stale.archived, true);
  assert.deepEqual(stale.post, {
    id: '200',
    type: 'slideshow',
    title: null,
    url: 'https://www.tiktok.com/@bob/photo/200',
    thumbnail_path: null,
    has_file: true,
  });
  await assert.rejects(() => users.likes('@nobody', { page: 1, limit: 24, offset: 0 }), { code: 'NOT_FOUND' });
});
