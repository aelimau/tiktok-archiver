import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createAcquisition, buildFallbackChain } from './acquisition.js';
import { createProviderRegistry } from './providers/index.js';

const fakeProvider = ({ id, kinds = ['video', 'photo'], supports = () => true, acquire }) => ({
  id,
  label: id,
  kinds,
  supports,
  acquire,
});

const writeImage = (dir, name = 'image.jpg') => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, 'jpeg');
  return file;
};

const succeeds = (calls, id, name) => async ({ stagingDir }) => {
  calls.push(id);
  return { files: [writeImage(stagingDir, name)], kind: 'photo', metadata: {} };
};

const fails = (calls, id, message) => async () => {
  calls.push(id);
  throw new Error(message);
};

const createCatalog = ({ saveError = null } = {}) => {
  const rows = new Map();
  const saved = [];
  return {
    saved,
    findByUrl: async (url) => [...rows.values()].find((row) => row.url === url) || null,
    findById: async (id) => rows.get(id) || null,
    save: async (post, options) => {
      if (saveError) throw saveError;
      saved.push({ post, options });
      rows.set(post.id, post);
      return post;
    },
  };
};

const setup = (t, adapters, { catalog = createCatalog(), probePrivate = async () => false } = {}) => {
  const downloadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acquire-'));
  t.after(() => fs.rmSync(downloadsDir, { recursive: true, force: true }));
  const acquisition = createAcquisition({
    registry: createProviderRegistry(adapters),
    catalog,
    downloadsDir,
    probePrivate,
  });
  return { acquisition, catalog, downloadsDir };
};

const TIKTOK_VIDEO = 'https://www.tiktok.com/@alice/video/101';
const TIKTOK_PHOTO = 'https://www.tiktok.com/@alice/photo/111';
const GENERIC_PHOTO = 'https://example.com/photo/9';

test('fallback on tries the preferred provider first, then the others in registry order', async (t) => {
  const calls = [];
  const progress = [];
  const { acquisition } = setup(t, [
    fakeProvider({ id: 'ytdlp', kinds: ['video'], acquire: fails(calls, 'ytdlp', 'yt-dlp could not extract') }),
    fakeProvider({ id: 'musicaldown', supports: (url) => /tiktok/.test(url), acquire: fails(calls, 'musicaldown', 'musicaldown timed out') }),
    fakeProvider({ id: 'gallery-dl', acquire: succeeds(calls, 'gallery-dl', 'image.jpg') }),
  ]);

  await acquisition.downloadPost(TIKTOK_VIDEO, (value, text) => progress.push(text), {
    policy: { video: { provider: 'ytdlp', fallback: true } },
  });

  assert.deepEqual(calls, ['ytdlp', 'musicaldown', 'gallery-dl']);
  assert.ok(progress.includes('Trying musicaldown (2/3)...'));
  assert.ok(progress.includes('Trying gallery-dl (3/3)...'));
});

test('fallback off runs only the preferred provider and surfaces its error', async (t) => {
  const calls = [];
  const { acquisition } = setup(t, [
    fakeProvider({ id: 'ytdlp', kinds: ['video'], acquire: fails(calls, 'ytdlp', 'yt-dlp exploded') }),
    fakeProvider({ id: 'gallery-dl', acquire: succeeds(calls, 'gallery-dl', 'image.jpg') }),
  ]);

  await assert.rejects(
    () => acquisition.downloadPost(TIKTOK_VIDEO, () => {}, {
      policy: { video: { provider: 'ytdlp', fallback: false } },
    }),
    { message: 'yt-dlp exploded' },
  );
  assert.deepEqual(calls, ['ytdlp']);
});

test('a provider that cannot serve the URL is rejected up front when fallback is off', async (t) => {
  const calls = [];
  const { acquisition } = setup(t, [
    fakeProvider({ id: 'musicaldown', supports: (url) => /tiktok/.test(url), acquire: fails(calls, 'musicaldown', 'x') }),
    fakeProvider({ id: 'gallery-dl', acquire: succeeds(calls, 'gallery-dl', 'image.jpg') }),
  ]);

  await assert.rejects(
    () => acquisition.downloadPost(GENERIC_PHOTO, () => {}, {
      policy: { photo: { provider: 'musicaldown', fallback: false } },
    }),
    /Unsupported URL: provider musicaldown cannot download this post/,
  );
  assert.deepEqual(calls, []);
});

test('fallback on skips a preferred provider that cannot serve the URL', async (t) => {
  const calls = [];
  const { acquisition } = setup(t, [
    fakeProvider({ id: 'musicaldown', supports: (url) => /tiktok/.test(url), acquire: fails(calls, 'musicaldown', 'x') }),
    fakeProvider({ id: 'gallery-dl', acquire: succeeds(calls, 'gallery-dl', 'image.jpg') }),
  ]);

  const post = await acquisition.downloadPost(GENERIC_PHOTO, () => {}, {
    policy: { photo: { provider: 'musicaldown', fallback: true } },
  });

  assert.deepEqual(calls, ['gallery-dl']);
  assert.equal(post.channel_id, 'example.com');
});

test('photo posts use the photo column and video posts use the video column', async (t) => {
  const calls = [];
  const { acquisition } = setup(t, [
    fakeProvider({ id: 'ytdlp', kinds: ['video'], acquire: succeeds(calls, 'ytdlp', 'v.jpg') }),
    fakeProvider({ id: 'gallery-dl', acquire: succeeds(calls, 'gallery-dl', 'p.jpg') }),
  ]);
  const policy = {
    video: { provider: 'ytdlp', fallback: false },
    photo: { provider: 'gallery-dl', fallback: false },
  };

  await acquisition.downloadPost(TIKTOK_PHOTO, () => {}, { policy });
  await acquisition.downloadPost(TIKTOK_VIDEO, () => {}, { policy });

  assert.deepEqual(calls, ['gallery-dl', 'ytdlp']);
});

test('URLs with no kind path use the video column', async (t) => {
  const calls = [];
  const { acquisition } = setup(t, [
    fakeProvider({ id: 'ytdlp', kinds: ['video'], acquire: succeeds(calls, 'ytdlp', 'v.jpg') }),
    fakeProvider({ id: 'gallery-dl', acquire: succeeds(calls, 'gallery-dl', 'p.jpg') }),
  ]);

  await acquisition.downloadPost('https://vsco.co/alice/media/abc123', () => {}, {
    policy: {
      video: { provider: 'ytdlp', fallback: false },
      photo: { provider: 'gallery-dl', fallback: false },
    },
  });

  assert.deepEqual(calls, ['ytdlp']);
});

test('the default policy applies when none is given: ytdlp for video and gallery-dl for photo, fallback on', async (t) => {
  const calls = [];
  const { acquisition } = setup(t, [
    fakeProvider({ id: 'ytdlp', kinds: ['video'], acquire: fails(calls, 'ytdlp', 'no') }),
    fakeProvider({ id: 'musicaldown', supports: (url) => /tiktok/.test(url), acquire: fails(calls, 'musicaldown', 'no') }),
    fakeProvider({ id: 'gallery-dl', acquire: succeeds(calls, 'gallery-dl', 'p.jpg') }),
  ]);

  await acquisition.downloadPost(TIKTOK_VIDEO, () => {}, { policy: null });
  assert.deepEqual(calls, ['ytdlp', 'musicaldown', 'gallery-dl']);

  calls.length = 0;
  await acquisition.downloadPost(TIKTOK_PHOTO, () => {}, {});
  assert.deepEqual(calls, ['gallery-dl']);
});

test('every failed attempt is listed and each staging directory is removed', async (t) => {
  const { acquisition, downloadsDir } = setup(t, [
    fakeProvider({
      id: 'ytdlp',
      kinds: ['video'],
      acquire: async ({ stagingDir }) => {
        writeImage(stagingDir, 'partial.jpg');
        throw new Error('boom');
      },
    }),
    fakeProvider({
      id: 'gallery-dl',
      acquire: async ({ stagingDir }) => {
        writeImage(stagingDir, 'partial.jpg');
        throw new Error('bang');
      },
    }),
  ]);

  await assert.rejects(
    () => acquisition.downloadPost(TIKTOK_VIDEO, () => {}, {
      policy: { video: { provider: 'ytdlp', fallback: true } },
    }),
    { message: 'Every download provider failed: ytdlp: boom | gallery-dl: bang' },
  );

  assert.deepEqual(fs.readdirSync(path.join(downloadsDir, '.staging')), []);
  assert.equal(fs.existsSync(path.join(downloadsDir, 'alice')), false);
});

test('commit receives acquisition metadata when an earlier provider fails', async (t) => {
  const calls = [];
  const catalog = createCatalog();
  const { acquisition } = setup(t, [
    fakeProvider({
      id: 'ytdlp',
      kinds: ['video'],
      acquire: fails(calls, 'ytdlp', 'first provider failed'),
    }),
    fakeProvider({
      id: 'gallery-dl',
      acquire: succeeds(calls, 'gallery-dl', 'win.jpg'),
    }),
  ], { catalog });

  await acquisition.downloadPost('https://example.com/media/9', () => {}, {
    policy: { video: { provider: 'ytdlp', fallback: true } },
  });

  assert.deepEqual(calls, ['ytdlp', 'gallery-dl']);
  const savedMeta = JSON.parse(catalog.saved[0].post.metadata_json);
  assert.equal(savedMeta.acquisition.provider, 'gallery-dl');
  assert.equal(savedMeta.acquisition.failed_attempts.length, 1);
  assert.equal(savedMeta.acquisition.failed_attempts[0].provider, 'ytdlp');
  assert.match(savedMeta.acquisition.failed_attempts[0].error, /first provider failed/);
  assert.equal(savedMeta.acquisition.policy.fallback, true);
});

test('the first successful attempt is committed and later providers never run', async (t) => {
  const calls = [];
  const catalog = createCatalog();
  const { acquisition, downloadsDir } = setup(t, [
    fakeProvider({ id: 'ytdlp', kinds: ['video'], acquire: succeeds(calls, 'ytdlp', 'image.jpg') }),
    fakeProvider({ id: 'gallery-dl', acquire: succeeds(calls, 'gallery-dl', 'other.jpg') }),
  ], { catalog });

  const post = await acquisition.downloadPost('https://example.com/media/5', () => {}, {
    policy: { video: { provider: 'ytdlp', fallback: true } },
  });

  assert.deepEqual(calls, ['ytdlp']);
  assert.equal(catalog.saved.length, 1);
  assert.equal(post.channel_id, 'example.com');
  assert.equal(post.file_path, 'example.com/' + post.id + '/image.jpg');
  assert.ok(fs.existsSync(path.join(downloadsDir, post.file_path)));
  assert.deepEqual(fs.readdirSync(path.join(downloadsDir, '.staging')), []);
});

test('post identity comes from the URL, not from provider metadata', async (t) => {
  const { acquisition } = setup(t, [
    fakeProvider({
      id: 'ytdlp',
      kinds: ['video'],
      acquire: async ({ stagingDir }) => ({
        files: [writeImage(stagingDir, 'clip.jpg')],
        kind: 'photo',
        metadata: { id: '999', uploader: 'bob', webpage_url: TIKTOK_VIDEO },
      }),
    }),
  ]);

  const post = await acquisition.downloadPost(TIKTOK_VIDEO, () => {}, {});

  assert.equal(post.id, '101');
  assert.equal(post.channel_id, '@alice');
});

test('TikTok photo posts are archived in the author photos folder', async (t) => {
  const { acquisition, downloadsDir } = setup(t, [
    fakeProvider({ id: 'gallery-dl', acquire: succeeds([], 'gallery-dl', 'image.jpg') }),
  ]);

  const post = await acquisition.downloadPost(TIKTOK_PHOTO, () => {}, {});

  assert.equal(post.type, 'slideshow');
  assert.equal(post.file_path, 'alice/photos/@alice_111/image.jpg');
  assert.ok(fs.existsSync(path.join(downloadsDir, post.file_path)));
});

test('a failed commit removes the files it already moved into the archive', async (t) => {
  const { acquisition, downloadsDir } = setup(t, [
    fakeProvider({ id: 'gallery-dl', acquire: succeeds([], 'gallery-dl', 'image.jpg') }),
  ], { catalog: createCatalog({ saveError: new Error('database locked') }) });

  await assert.rejects(
    () => acquisition.downloadPost(TIKTOK_PHOTO, () => {}, {}),
    { message: 'database locked' },
  );

  assert.equal(fs.existsSync(path.join(downloadsDir, 'alice')), false);
  assert.deepEqual(fs.readdirSync(path.join(downloadsDir, '.staging')), []);
});

test('cancelling a job stops the fallback chain', async (t) => {
  const calls = [];
  const { acquisition } = setup(t, [
    fakeProvider({ id: 'ytdlp', kinds: ['video'], acquire: fails(calls, 'ytdlp', 'killed (SIGTERM)') }),
    fakeProvider({ id: 'gallery-dl', acquire: succeeds(calls, 'gallery-dl', 'image.jpg') }),
  ]);

  await assert.rejects(
    () => acquisition.downloadPost(TIKTOK_VIDEO, () => {}, {
      policy: { video: { provider: 'ytdlp', fallback: true } },
      isCancelled: async () => true,
    }),
    { message: 'Cancelled by user' },
  );
  assert.deepEqual(calls, ['ytdlp']);
});

test('a URL that is already archived is skipped without running any provider', async (t) => {
  const calls = [];
  const catalog = createCatalog();
  await catalog.save({ id: 'existing', url: TIKTOK_VIDEO, channel_id: '@alice' });
  const { acquisition } = setup(t, [
    fakeProvider({ id: 'ytdlp', kinds: ['video'], acquire: succeeds(calls, 'ytdlp', 'image.jpg') }),
  ], { catalog });

  const post = await acquisition.downloadPost(TIKTOK_VIDEO, () => {}, {});

  assert.equal(post.id, 'existing');
  assert.deepEqual(calls, []);
});

test('buildFallbackChain keeps the preferred provider first and respects fallback', () => {
  const a = { id: 'a' };
  const b = { id: 'b' };
  const c = { id: 'c' };
  assert.deepEqual(buildFallbackChain({ provider: 'b', fallback: true }, [a, b, c]), [b, a, c]);
  assert.deepEqual(buildFallbackChain({ provider: 'b', fallback: false }, [a, b, c]), [b]);
  assert.deepEqual(buildFallbackChain({ provider: 'z', fallback: true }, [a, c]), [a, c]);
  assert.throws(() => buildFallbackChain({ provider: 'z', fallback: false }, [a]), /Unsupported URL/);
  assert.throws(() => buildFallbackChain({ provider: 'a', fallback: true }, []), /Unsupported URL/);
});

const recordingProbe = (answer) => {
  const urls = [];
  return {
    urls,
    probe: async (url) => {
      urls.push(url);
      return answer;
    },
  };
};

const musicaldownVideo = (calls, message) => fakeProvider({
  id: 'musicaldown',
  supports: (url) => /tiktok/.test(url),
  acquire: fails(calls, 'musicaldown', message),
});

test('private rescue: a failed external video attempt retries on yt-dlp when yt-dlp reports the post private', async (t) => {
  const calls = [];
  const progress = [];
  const probe = recordingProbe(true);
  const { acquisition } = setup(t, [
    fakeProvider({ id: 'ytdlp', kinds: ['video'], acquire: succeeds(calls, 'ytdlp', 'clip.jpg') }),
    musicaldownVideo(calls, 'musicaldown returned neither video nor photo download links'),
  ], { probePrivate: probe.probe });

  const post = await acquisition.downloadPost(TIKTOK_VIDEO, (value, text) => progress.push(text), {
    policy: { video: { provider: 'musicaldown', fallback: false } },
  });

  assert.deepEqual(calls, ['musicaldown', 'ytdlp']);
  assert.deepEqual(probe.urls, [TIKTOK_VIDEO]);
  assert.ok(progress.includes('Post is private. Retrying with yt-dlp (cookies)...'));
  assert.equal(post.id, '101');
});

test('no rescue for a public failure: yt-dlp does not report the post private', async (t) => {
  const calls = [];
  const probe = recordingProbe(false);
  const { acquisition } = setup(t, [
    fakeProvider({ id: 'ytdlp', kinds: ['video'], acquire: succeeds(calls, 'ytdlp', 'clip.jpg') }),
    musicaldownVideo(calls, 'musicaldown timed out'),
  ], { probePrivate: probe.probe });

  await assert.rejects(
    () => acquisition.downloadPost(TIKTOK_VIDEO, () => {}, {
      policy: { video: { provider: 'musicaldown', fallback: false } },
    }),
    { message: 'musicaldown timed out' },
  );
  assert.deepEqual(calls, ['musicaldown']);
  assert.deepEqual(probe.urls, [TIKTOK_VIDEO]);
});

test('no rescue for photo posts, and the probe is never called', async (t) => {
  const calls = [];
  const probe = recordingProbe(true);
  const { acquisition } = setup(t, [
    fakeProvider({ id: 'ytdlp', kinds: ['video'], acquire: succeeds(calls, 'ytdlp', 'clip.jpg') }),
    musicaldownVideo(calls, 'no photo links'),
  ], { probePrivate: probe.probe });

  await assert.rejects(
    () => acquisition.downloadPost(TIKTOK_PHOTO, () => {}, {
      policy: { photo: { provider: 'musicaldown', fallback: false } },
    }),
    { message: 'no photo links' },
  );
  assert.deepEqual(calls, ['musicaldown']);
  assert.deepEqual(probe.urls, []);
});

test('yt-dlp as the preferred provider is never rescued again', async (t) => {
  const calls = [];
  const probe = recordingProbe(true);
  const { acquisition } = setup(t, [
    fakeProvider({ id: 'ytdlp', kinds: ['video'], acquire: fails(calls, 'ytdlp', 'ERROR: something else') }),
  ], { probePrivate: probe.probe });

  await assert.rejects(
    () => acquisition.downloadPost(TIKTOK_VIDEO, () => {}, {
      policy: { video: { provider: 'ytdlp', fallback: false } },
    }),
    { message: 'ERROR: something else' },
  );
  assert.deepEqual(calls, ['ytdlp']);
  assert.deepEqual(probe.urls, []);
});

test('a failed rescue reports both attempts', async (t) => {
  const calls = [];
  const probe = recordingProbe(true);
  const { acquisition } = setup(t, [
    fakeProvider({
      id: 'ytdlp',
      kinds: ['video'],
      acquire: fails(calls, 'ytdlp', 'You do not have permission to view this post'),
    }),
    musicaldownVideo(calls, 'no links'),
  ], { probePrivate: probe.probe });

  await assert.rejects(
    () => acquisition.downloadPost(TIKTOK_VIDEO, () => {}, {
      policy: { video: { provider: 'musicaldown', fallback: false } },
    }),
    {
      message: 'Every download provider failed: musicaldown: no links | ytdlp: You do not have permission to view this post',
    },
  );
  assert.deepEqual(calls, ['musicaldown', 'ytdlp']);
});

test('cancelling after an external failure stops before the probe', async (t) => {
  const calls = [];
  const probe = recordingProbe(true);
  const { acquisition } = setup(t, [
    fakeProvider({ id: 'ytdlp', kinds: ['video'], acquire: succeeds(calls, 'ytdlp', 'clip.jpg') }),
    musicaldownVideo(calls, 'no links'),
  ], { probePrivate: probe.probe });

  await assert.rejects(
    () => acquisition.downloadPost(TIKTOK_VIDEO, () => {}, {
      policy: { video: { provider: 'musicaldown', fallback: false } },
      isCancelled: async () => true,
    }),
    { message: 'Cancelled by user' },
  );
  assert.deepEqual(calls, ['musicaldown']);
  assert.deepEqual(probe.urls, []);
});
