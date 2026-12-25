export const DEFAULT_DOWNLOAD_POLICY = Object.freeze({
  video: Object.freeze({ provider: "ytdlp", fallback: true }),
  photo: Object.freeze({ provider: "gallery-dl", fallback: true }),
});

export const resolveDownloadPolicy = (policy) => ({
  video: { ...DEFAULT_DOWNLOAD_POLICY.video, ...(policy?.video || {}) },
  photo: { ...DEFAULT_DOWNLOAD_POLICY.photo, ...(policy?.photo || {}) },
});

export const SOURCE_PROVIDER_OPTIONS = Object.freeze([
  { value: "auto", label: "Auto (fallback chain)" },
  { value: "musicaldown", label: "musicaldown" },
  { value: "yt-dlp", label: "yt-dlp" },
  { value: "gallery-dl", label: "gallery-dl" },
]);

export const sourceProviderLabel = (value) =>
  SOURCE_PROVIDER_OPTIONS.find((option) => option.value === value)?.label || SOURCE_PROVIDER_OPTIONS[0].label;