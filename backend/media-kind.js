const urlPath = (url) => {
  try {
    return new URL(url).pathname;
  } catch {
    return String(url || '');
  }
};

/**
 * Kind of a post from its URL alone: 'photo' for /photo/ paths, 'video' for
 * /video/ paths, 'unknown' otherwise. Short links are not resolved here.
 * @param {string} url
 * @returns {'photo'|'video'|'unknown'}
 */
export const detectKindFromUrl = (url) => {
  const pathname = urlPath(url);
  if (/\/photo\//i.test(pathname)) return 'photo';
  if (/\/video\//i.test(pathname)) return 'video';
  return 'unknown';
};

const isSlideshowMetadata = (metadata = {}) =>
  metadata.vcodec === 'none' && (!metadata.formats || metadata.formats.length <= 1);

/**
 * Which provider policy column a URL is routed to. The scan hint wins only
 * when it says slideshow: a photo post can still carry a /video/ URL.
 * URLs with no kind path (VSCO, direct media) use the video column.
 * @param {string} url
 * @param {string} [hint] - 'slideshow' or 'video' from the profile scan
 * @returns {'photo'|'video'}
 */
export const settingsKindFor = (url, hint) => {
  if (detectKindFromUrl(url) === 'photo') return 'photo';
  if (hint === 'slideshow') return 'photo';
  return 'video';
};

/**
 * Decide video vs slideshow once yt-dlp metadata is known.
 * A /photo/ URL is always a slideshow. Otherwise an explicit hint wins, then
 * yt-dlp metadata.
 */
export const resolveMediaKind = (url, metadata = {}, hint) => {
  if (
    detectKindFromUrl(url) === 'photo' ||
    detectKindFromUrl(metadata.webpage_url || '') === 'photo'
  ) {
    return 'slideshow';
  }
  if (hint === 'slideshow' || hint === 'video') return hint;
  return isSlideshowMetadata(metadata) ? 'slideshow' : 'video';
};
