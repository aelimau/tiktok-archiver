import assert from 'node:assert/strict';
import test from 'node:test';
import { createProfileArchiveDirectory, createVideoArchiveBase } from './archive-naming.js';

test('video archive names are creator_postId', () => {
  assert.equal(
    createVideoArchiveBase({ creator: '@alice', postId: '7512345678901234567' }),
    'alice_7512345678901234567'
  );
});

test('video archive names reject missing or invalid creator and post ID', () => {
  assert.throws(() => createVideoArchiveBase({ creator: '', postId: '123' }), /creator and post ID/);
  assert.throws(() => createVideoArchiveBase({ creator: '@alice', postId: '' }), /creator and post ID/);
  assert.throws(() => createVideoArchiveBase({ creator: '@alice', postId: '!!!' }), /creator and post ID/);
});

test('profile directories omit the handle marker and stay inside downloads', () => {
  assert.equal(createProfileArchiveDirectory('@alice'), 'alice');
  assert.equal(createProfileArchiveDirectory('alice.name_2'), 'alice.name_2');
  assert.throws(() => createProfileArchiveDirectory('@..'), /Invalid profile/);
});
