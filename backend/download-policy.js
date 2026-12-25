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
