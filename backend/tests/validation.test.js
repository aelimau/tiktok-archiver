import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ApiError,
  parseDownloadPolicy,
  parseId,
  parsePostsQuery,
  parseQueueQuery,
  requireBodyString
} from '../validation.js';

test('requireBodyString trims non-empty string fields', () => {
  assert.equal(requireBodyString({ url: '  https://example.com/video  ' }, 'url'), 'https://example.com/video');
});

test('requireBodyString rejects missing or blank fields', () => {
  assert.throws(
    () => requireBodyString({ url: '   ' }, 'url'),
    (error) => error instanceof ApiError && error.status === 400 && error.code === 'INVALID_BODY'
  );
});

const kindsServedBy = { ytdlp: ['video'], musicaldown: ['video', 'photo'], 'gallery-dl': ['video', 'photo'] };
const supportsKind = (provider, kind) => kindsServedBy[provider]?.includes(kind) === true;

test('parseDownloadPolicy returns only the sent fields and validates provider and kind', () => {
  assert.equal(parseDownloadPolicy(undefined, supportsKind), undefined);
  assert.deepEqual(parseDownloadPolicy({ photo: { provider: 'musicaldown' } }, supportsKind), {
    photo: { provider: 'musicaldown' },
  });
  assert.deepEqual(parseDownloadPolicy({ video: { fallback: false } }, supportsKind), {
    video: { fallback: false },
  });
  assert.throws(
    () => parseDownloadPolicy({ video: { provider: 'nope' } }, supportsKind),
    (error) => error instanceof ApiError && error.status === 400 && error.code === 'INVALID_BODY'
  );
  assert.throws(
    () => parseDownloadPolicy({ photo: { provider: 'ytdlp' } }, supportsKind),
    /ytdlp cannot download photo posts/
  );
  assert.throws(() => parseDownloadPolicy({ gif: {} }, supportsKind), /video or photo/);
  assert.throws(() => parseDownloadPolicy({ video: { fallback: 'yes' } }, supportsKind), /true or false/);
  assert.throws(() => parseDownloadPolicy('ytdlp', supportsKind), /must be an object/);
});

test('parseId accepts only positive integer ids', () => {
  assert.equal(parseId('42'), 42);
  assert.throws(
    () => parseId('0'),
    (error) => error instanceof ApiError && error.status === 400 && error.code === 'INVALID_ID'
  );
  assert.throws(
    () => parseId('abc'),
    (error) => error instanceof ApiError && error.status === 400 && error.code === 'INVALID_ID'
  );
});

test('parsePostsQuery applies defaults and computes offset', () => {
  assert.deepEqual(parsePostsQuery({}), {
    page: 1,
    limit: 24,
    offset: 0,
    channelIds: [],
    type: '',
    source: '',
    search: '',
    sort: 'upload_date',
    direction: 'desc',
    dateFrom: '',
    dateTo: '',
    missingThumbnail: false
  });

  assert.deepEqual(parsePostsQuery({
    page: '3',
    limit: '10',
    channel_id: '@one,@two',
    type: 'video',
    search: ' query ',
    sort: 'title',
    direction: 'asc',
    date_from: '2026-01-01',
    date_to: '2026-01-31',
    missing_thumbnail: '1'
  }), {
    page: 3,
    limit: 10,
    offset: 20,
    channelIds: ['@one', '@two'],
    type: 'video',
    source: '',
    search: 'query',
    sort: 'title',
    direction: 'asc',
    dateFrom: '2026-01-01',
    dateTo: '2026-01-31',
    missingThumbnail: true
  });
});

test('parsePostsQuery rejects out-of-bounds pagination and unsupported filters', () => {
  assert.throws(
    () => parsePostsQuery({ page: '0' }),
    (error) => error instanceof ApiError && error.status === 400 && error.code === 'INVALID_QUERY'
  );
  assert.throws(
    () => parsePostsQuery({ limit: '101' }),
    (error) => error instanceof ApiError && error.status === 400 && error.code === 'INVALID_QUERY'
  );
  assert.throws(
    () => parsePostsQuery({ type: 'unknown' }),
    (error) => error instanceof ApiError && error.status === 400 && error.code === 'INVALID_QUERY'
  );
  assert.throws(
    () => parsePostsQuery({ sort: 'random' }),
    (error) => error instanceof ApiError && error.status === 400 && error.code === 'INVALID_QUERY'
  );
});

test('parseQueueQuery accepts supported status and type filters', () => {
  assert.deepEqual(parseQueueQuery({}), {
    status: '',
    type: '',
    limit: 25,
    activeOffset: 0,
    historyOffset: 0,
  });
  assert.deepEqual(parseQueueQuery({ status: 'failed', type: 'post' }), {
    status: 'failed',
    type: 'post',
    limit: 25,
    activeOffset: 0,
    historyOffset: 0,
  });
});

test('parseQueueQuery computes page offsets for active and history lists', () => {
  assert.deepEqual(parseQueueQuery({ active_page: '3', history_page: '2', limit: '10' }), {
    status: '',
    type: '',
    limit: 10,
    activeOffset: 20,
    historyOffset: 10,
  });
});

test('parseQueueQuery rejects invalid paging parameters', () => {
  for (const query of [
    { active_page: '0' },
    { history_page: 'abc' },
    { limit: '0' },
    { limit: '101' },
  ]) {
    assert.throws(
      () => parseQueueQuery(query),
      (error) => error instanceof ApiError && error.status === 400 && error.code === 'INVALID_QUERY'
    );
  }
  assert.throws(
    () => parseQueueQuery({ type: 'gallery-dl' }),
    (error) => error instanceof ApiError && error.status === 400 && error.code === 'INVALID_QUERY'
  );
});

test('parseQueueQuery rejects unsupported status and type filters', () => {
  assert.throws(
    () => parseQueueQuery({ status: 'running' }),
    (error) => error instanceof ApiError && error.status === 400 && error.code === 'INVALID_QUERY'
  );
  assert.throws(
    () => parseQueueQuery({ type: 'video' }),
    (error) => error instanceof ApiError && error.status === 400 && error.code === 'INVALID_QUERY'
  );
});
