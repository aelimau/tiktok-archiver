/**
 * Conservative in-browser playback hints (Chromium/Firefox oriented).
 * Safari may play some codecs we mark non-playable; archival UI prefers download instead.
 */

const PLAYABLE_VIDEO_CODECS = new Set(['h264', 'avc1']);

const NON_PLAYABLE_VIDEO_CODECS = new Set(['hevc', 'h265', 'hev1', 'hvc1']);

/**
 * @param {string|null|undefined} codec - ffprobe codec_name
 * @returns {boolean|null} true/false when known; null when codec missing or unrecognized
 */
export const browserPlayableFromVideoCodec = (codec) => {
  if (!codec) return null;
  const normalized = String(codec).toLowerCase();
  if (PLAYABLE_VIDEO_CODECS.has(normalized)) return true;
  if (NON_PLAYABLE_VIDEO_CODECS.has(normalized)) return false;
  return null;
};