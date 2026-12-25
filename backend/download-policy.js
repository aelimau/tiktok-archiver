export const DOWNLOAD_KINDS = Object.freeze(['video', 'photo']);

export const DEFAULT_DOWNLOAD_POLICY = Object.freeze({
  video: Object.freeze({ provider: 'ytdlp', fallback: true }),
  photo: Object.freeze({ provider: 'gallery-dl', fallback: true }),
});

const resolveKind = (kind, value = {}) => ({
  provider: value?.provider ?? DEFAULT_DOWNLOAD_POLICY[kind].provider,
  fallback: value?.fallback ?? DEFAULT_DOWNLOAD_POLICY[kind].fallback,
});

/**
 * Full policy from a partial one. Missing kinds or fields take the defaults.
 * @param {object|null|undefined} partial - { video?: {provider?, fallback?}, photo?: {...} }
 * @returns {{video: {provider: string, fallback: boolean}, photo: {provider: string, fallback: boolean}}}
 */
export const resolveDownloadPolicy = (partial) => ({
  video: resolveKind('video', partial?.video),
  photo: resolveKind('photo', partial?.photo),
});

export const mergeDownloadPolicy = (base, partial) =>
  resolveDownloadPolicy({
    video: { ...base?.video, ...partial?.video },
    photo: { ...base?.photo, ...partial?.photo },
  });

export const readStoredPolicy = (text) => {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

export const serializeDownloadPolicy = (policy) =>
  policy ? JSON.stringify(policy) : null;

export const SOURCE_PROVIDERS = Object.freeze(['auto', 'musicaldown', 'yt-dlp', 'gallery-dl']);
export const DEFAULT_SOURCE_PROVIDER = 'auto';

const REGISTRY_ID_FOR_SOURCE_PROVIDER = Object.freeze({ 'yt-dlp': 'ytdlp' });
const SOURCE_PROVIDER_FOR_REGISTRY_ID = Object.freeze({
  ytdlp: 'yt-dlp',
  musicaldown: 'musicaldown',
  'gallery-dl': 'gallery-dl',
});

/**
 * Per-kind policy for one monitored source's provider. 'auto' is the registry
 * default chain. A named provider is tried alone for each kind it serves; a kind
 * it cannot serve (yt-dlp for photos) takes that kind's default policy.
 *
 * @param {string|null|undefined} sourceProvider - one of SOURCE_PROVIDERS
 * @param {(providerId: string, kind: string) => boolean} supportsKind
 */
export const policyForSourceProvider = (sourceProvider, supportsKind) => {
  if (!sourceProvider || sourceProvider === DEFAULT_SOURCE_PROVIDER) {
    return resolveDownloadPolicy(null);
  }
  const providerId = REGISTRY_ID_FOR_SOURCE_PROVIDER[sourceProvider] ?? sourceProvider;
  const choiceFor = (kind) => (supportsKind(providerId, kind)
    ? { provider: providerId, fallback: false }
    : { ...DEFAULT_DOWNLOAD_POLICY[kind] });
  return { video: choiceFor('video'), photo: choiceFor('photo') };
};

/** The source provider that best matches a stored per-profile policy (used once, by the migration). */
export const sourceProviderFromPolicy = (policy) => {
  const resolved = resolveDownloadPolicy(policy);
  if (resolved.video.fallback) return DEFAULT_SOURCE_PROVIDER;
  return SOURCE_PROVIDER_FOR_REGISTRY_ID[resolved.video.provider] ?? DEFAULT_SOURCE_PROVIDER;
};
