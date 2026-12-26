import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAcquisitionRecord,
  enrichPostWithProvenance,
  formatJobCompletionStatus,
  parseAcquisition,
  providerLabel,
  truncateAttemptError,
} from './download-provenance.js';

test('providerLabel maps registry ids to display names', () => {
  assert.equal(providerLabel('ytdlp'), 'yt-dlp');
  assert.equal(providerLabel('musicaldown'), 'musicaldown');
});

test('truncateAttemptError caps long provider messages', () => {
  const long = 'x'.repeat(200);
  assert.equal(truncateAttemptError(long).length, 160);
  assert.match(truncateAttemptError(long), /…$/);
});

test('buildAcquisitionRecord stores policy and failed attempts', () => {
  const record = buildAcquisitionRecord({
    providerId: 'musicaldown',
    failedAttempts: [{ provider: 'ytdlp', error: new Error('timeout') }],
    privateRescue: false,
    policyKind: 'video',
    policySettings: { provider: 'ytdlp', fallback: true },
    metadata: { musicaldown_quality: 'hd' },
  });
  assert.equal(record.provider, 'musicaldown');
  assert.equal(record.musicaldown_quality, 'hd');
  assert.equal(record.failed_attempts[0].provider, 'ytdlp');
  assert.equal(record.failed_attempts[0].error, 'timeout');
  assert.equal(record.policy.fallback, true);
});

test('parseAcquisition falls back to legacy downloader field', () => {
  const fromLegacy = parseAcquisition({ downloader: 'yt-dlp', musicaldown_quality: 'sd' });
  assert.equal(fromLegacy.provider, 'ytdlp');
  assert.equal(fromLegacy.musicaldown_quality, 'sd');
});

test('enrichPostWithProvenance lifts acquisition onto the post', () => {
  const metadata = {
    acquisition: {
      provider: 'ytdlp',
      failed_attempts: [{ provider: 'musicaldown', error: 'no links' }],
      private_rescue: true,
      musicaldown_quality: 'hd',
    },
  };
  const enriched = enrichPostWithProvenance({
    id: '1',
    metadata_json: JSON.stringify(metadata),
  });
  assert.equal(enriched.download_provider, 'ytdlp');
  assert.equal(enriched.download_provider_label, 'yt-dlp');
  assert.equal(enriched.download_failed_attempts[0].provider_label, 'musicaldown');
  assert.equal(enriched.download_private_rescue, true);
});

test('formatJobCompletionStatus summarizes winner and fallbacks', () => {
  const post = {
    metadata_json: JSON.stringify({
      acquisition: {
        provider: 'gallery-dl',
        failed_attempts: [
          { provider: 'ytdlp', error: 'x' },
          { provider: 'musicaldown', error: 'y' },
        ],
      },
    }),
  };
  assert.equal(
    formatJobCompletionStatus(post),
    'Completed via gallery-dl after yt-dlp, musicaldown failed',
  );
});