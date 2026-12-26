import assert from 'node:assert/strict';
import test from 'node:test';
import { isPrivatePostError } from './shared.js';

test('isPrivatePostError matches the yt-dlp message for a private post', () => {
  assert.equal(
    isPrivatePostError(
      'ERROR: [TikTok] 7520282061148589344: You do not have permission to view this post. Log into an account that has access.',
    ),
    true,
  );
  assert.equal(isPrivatePostError('Private video. Log in to view it'), true);
  assert.equal(isPrivatePostError('private post'), true);
});

test('isPrivatePostError does not match account-level privacy or other failures', () => {
  assert.equal(isPrivatePostError("This user's account is private. Log into an account that has access"), false);
  assert.equal(isPrivatePostError('ERROR: [TikTok] 1: Your IP address is blocked from accessing this post'), false);
  assert.equal(isPrivatePostError('musicaldown returned neither video nor photo download links'), false);
});

test('isPrivatePostError treats a missing message as not private', () => {
  assert.equal(isPrivatePostError(undefined), false);
  assert.equal(isPrivatePostError(null), false);
});
