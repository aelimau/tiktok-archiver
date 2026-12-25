import assert from 'node:assert/strict';
import test from 'node:test';
import {
  enqueueJob,
  migrateGalleryDlJobs,
  updateJobStatus,
} from '../../repositories/job-repository.js';
import { createQueueSchema, createTestDatabase } from '../helpers/database.js';

const legacyPolicy = {
  video: { provider: 'gallery-dl', fallback: false },
  photo: { provider: 'gallery-dl', fallback: false },
};

test('explicit gallery-dl job rows migrate to post jobs with a gallery-dl policy', async (t) => {
  const database = createTestDatabase();
  t.after(() => database.close());
  await createQueueSchema(database);
  const now = new Date().toISOString();
  await database.run(
    "INSERT INTO download_jobs (url, type, status, created_at) VALUES ('https://vsco.co/a/media/1', 'gallery-dl', 'pending', ?)",
    [now],
  );
  await database.run(
    "INSERT INTO download_jobs (url, type, status, created_at) VALUES ('https://www.tiktok.com/@a/video/2', 'post', 'pending', ?)",
    [now],
  );

  const first = await migrateGalleryDlJobs(database.run);
  assert.equal(first.changes, 1);

  const rows = await database.all('SELECT url, type, download_policy FROM download_jobs ORDER BY id');
  assert.deepEqual(rows[0], {
    url: 'https://vsco.co/a/media/1',
    type: 'post',
    download_policy: JSON.stringify(legacyPolicy),
  });
  assert.deepEqual(rows[1], {
    url: 'https://www.tiktok.com/@a/video/2',
    type: 'post',
    download_policy: null,
  });

  const second = await migrateGalleryDlJobs(database.run);
  assert.equal(second.changes, 0);
});

test('re-enqueueing a finished URL replaces its policy, and an active job keeps its own', async (t) => {
  const database = createTestDatabase();
  t.after(() => database.close());
  await createQueueSchema(database);
  const run = database.run;
  const get = database.get;
  const oldPolicy = JSON.stringify({ video: { provider: 'ytdlp', fallback: true } });
  const newPolicy = JSON.stringify({ video: { provider: 'musicaldown', fallback: false } });

  const created = await enqueueJob(run, get, 'https://www.tiktok.com/@a/video/3', 'post', { downloadPolicy: oldPolicy });
  await updateJobStatus(run, created.id, 0, 'failed', '', 'Earlier failure');
  await enqueueJob(run, get, 'https://www.tiktok.com/@a/video/3', 'post', { downloadPolicy: newPolicy });
  const requeued = await get('SELECT download_policy, status FROM download_jobs WHERE id = ?', [created.id]);
  assert.equal(requeued.status, 'pending');
  assert.equal(requeued.download_policy, newPolicy);

  await enqueueJob(run, get, 'https://www.tiktok.com/@a/video/3', 'post', { downloadPolicy: oldPolicy });
  const stillActive = await get('SELECT download_policy FROM download_jobs WHERE id = ?', [created.id]);
  assert.equal(stillActive.download_policy, newPolicy);
});

test('gallery-dl is no longer a job type', async (t) => {
  const database = createTestDatabase();
  t.after(() => database.close());
  await createQueueSchema(database);
  await assert.rejects(
    () => enqueueJob(database.run, database.get, 'https://vsco.co/a/media/9', 'gallery-dl'),
    { code: 'INVALID_JOB_TYPE' },
  );
});
