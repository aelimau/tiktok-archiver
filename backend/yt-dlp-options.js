// Archival quality: best video+audio TikTok exposes (often HEVC). Browser playback
// is handled separately via ffprobe metadata and the archive viewer fallback UI.
export const ARCHIVAL_VIDEO_FORMAT = 'bv*+ba/b';

export const buildArchivalVideoArgs = (outTemplate) => [
  '--format',
  ARCHIVAL_VIDEO_FORMAT,
  '--merge-output-format',
  'mp4',
  '--remux-video',
  'mp4',
  '--write-thumbnail',
  '--no-playlist',
  '--no-warnings',
  '-o',
  outTemplate,
];