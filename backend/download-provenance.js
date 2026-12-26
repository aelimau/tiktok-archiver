import { parsePostMetadata } from './playback-metadata.js';

export const FAILED_ATTEMPT_ERROR_MAX = 160;

/** Registry id → display label (aligned with backend/providers adapters). */
export const PROVIDER_LABELS = {
  ytdlp: 'yt-dlp',
  musicaldown: 'musicaldown',
  'gallery-dl': 'gallery-dl',
};

const LEGACY_DOWNLOADER_IDS = {
  'yt-dlp': 'ytdlp',
  ytdlp: 'ytdlp',
  musicaldown: 'musicaldown',
  'gallery-dl': 'gallery-dl',
};

export const providerLabel = (id) => PROVIDER_LABELS[id] ?? id ?? '';

export const truncateAttemptError = (message) => {
  const text = String(message ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  if (text.length <= FAILED_ATTEMPT_ERROR_MAX) return text;
  return `${text.slice(0, FAILED_ATTEMPT_ERROR_MAX - 1)}…`;
};

export const normalizeProviderId = (value) =>
  LEGACY_DOWNLOADER_IDS[value] ?? value ?? null;

/**
 * @param {object} params
 * @param {string} params.providerId
 * @param {Array<{ provider: string, error: Error }>} [params.failedAttempts]
 * @param {boolean} [params.privateRescue]
 * @param {string} params.policyKind
 * @param {{ provider?: string, fallback?: boolean }} [params.policySettings]
 * @param {object} [params.metadata]
 */
export const buildAcquisitionRecord = ({
  providerId,
  failedAttempts = [],
  privateRescue = false,
  policyKind,
  policySettings = {},
  metadata = {},
}) => {
  const record = {
    provider: providerId,
    failed_attempts: failedAttempts.map((attempt) => ({
      provider: attempt.provider,
      error: truncateAttemptError(attempt.error?.message ?? attempt.error),
    })),
    private_rescue: Boolean(privateRescue),
    policy: {
      kind: policyKind,
      provider: policySettings.provider ?? null,
      fallback: Boolean(policySettings.fallback),
    },
  };
  const quality = metadata.musicaldown_quality ?? null;
  if (quality) record.musicaldown_quality = quality;
  return record;
};

export const parseAcquisition = (metadata) => {
  if (metadata?.acquisition?.provider) return metadata.acquisition;
  const legacyId = normalizeProviderId(metadata?.downloader);
  if (!legacyId) return null;
  return {
    provider: legacyId,
    failed_attempts: [],
    private_rescue: false,
    ...(metadata.musicaldown_quality
      ? { musicaldown_quality: metadata.musicaldown_quality }
      : {}),
  };
};

export const enrichPostWithProvenance = (post) => {
  if (!post) return post;
  const metadata = parsePostMetadata(post.metadata_json);
  const acquisition = parseAcquisition(metadata);
  if (!acquisition) return post;
  return {
    ...post,
    download_provider: acquisition.provider,
    download_provider_label: providerLabel(acquisition.provider),
    download_failed_attempts: (acquisition.failed_attempts ?? []).map((attempt) => ({
      ...attempt,
      provider_label: providerLabel(attempt.provider),
    })),
    musicaldown_quality:
      acquisition.musicaldown_quality ?? metadata.musicaldown_quality ?? null,
    download_private_rescue: Boolean(acquisition.private_rescue),
    download_policy: acquisition.policy ?? null,
  };
};

export const formatDownloadProvenanceSummary = (post) => {
  if (!post) return null;
  const enriched = enrichPostWithProvenance(post);
  const label =
    enriched.download_provider_label || enriched.download_provider || null;
  if (!label) return null;
  let line = `Downloaded with ${label}`;
  if (enriched.musicaldown_quality) {
    line += ` (${enriched.musicaldown_quality})`;
  }
  const failed = enriched.download_failed_attempts ?? [];
  if (failed.length > 0) {
    const failedLabels = failed
      .map((attempt) => providerLabel(attempt.provider))
      .filter(Boolean)
      .join(', ');
    if (failedLabels) line += ` after ${failedLabels} failed`;
  }
  if (enriched.download_private_rescue) {
    line += ' (private rescue)';
  }
  return line;
};

/** Short completion line for Activity history rows. */
export const formatJobCompletionStatus = (post) => {
  if (!post) return null;
  const enriched = enrichPostWithProvenance(post);
  const label =
    enriched.download_provider_label || enriched.download_provider || null;
  if (!label) return null;
  let line = `Completed via ${label}`;
  if (enriched.musicaldown_quality) {
    line += ` (${enriched.musicaldown_quality})`;
  }
  const failed = enriched.download_failed_attempts ?? [];
  if (failed.length > 0) {
    const failedLabels = failed
      .map((attempt) => providerLabel(attempt.provider))
      .filter(Boolean)
      .join(', ');
    if (failedLabels) line += ` after ${failedLabels} failed`;
  }
  return line;
};