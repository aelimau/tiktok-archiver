const groupedMediaTypes = new Set(['slideshow', 'gallery']);

export const isGroupedMedia = (type) => groupedMediaTypes.has(type);

export const partitionGroupedMedia = (mediaFiles = []) =>
  mediaFiles.reduce(
    (result, item) => {
      if (item?.kind === 'audio') result.audioTracks.push(item);
      else if (item?.kind === 'image' || item?.kind === 'video') result.slides.push(item);
      return result;
    },
    { slides: [], audioTracks: [] },
  );

export const resolvePageNavigation = (pendingNavigation, loadedPage, posts = []) => {
  if (!pendingNavigation || pendingNavigation.page !== loadedPage || posts.length === 0) return null;
  return pendingNavigation.edge === 'last' ? posts.at(-1) : posts[0];
};

export const fallbackThumb = (type) => {
  const label = type === 'slideshow' ? 'SLIDES' : type === 'gallery' ? 'GALLERY' : type === 'image' ? 'IMAGE' : type === 'audio' ? 'AUDIO' : 'VIDEO';
  return `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 320 420'%3E%3Crect width='320' height='420' fill='%23E4E8E5'/%3E%3Ccircle cx='160' cy='178' r='46' fill='%23CDE8E2'/%3E%3Ctext x='160' y='258' text-anchor='middle' fill='%233F4947' font-family='Arial' font-size='22'%3E${label}%3C/text%3E%3C/svg%3E`;
};

export const displaySource = (channelId) => channelId?.startsWith('@') ? channelId : channelId || 'unknown source';

export const profileArchiveHref = (channelId) => `#users?user=${encodeURIComponent(channelId)}`;

export const avatarText = (channelId) => displaySource(channelId).replace(/^@/, '').slice(0, 2).toUpperCase();

export const getAvatarTone = (username) => {
  if (!username) return 0;
  const clean = username.replace(/^@/, "");
  let hash = 0;
  for (let i = 0; i < clean.length; i += 1) {
    hash = clean.charCodeAt(i) + ((hash << 5) - hash);
  }
  return Math.abs(hash) % 6;
};

export const isTikTokUrl = (value) => {
  try {
    return /(^|\.)tiktok\.com$/i.test(new URL(value).hostname);
  } catch {
    return false;
  }
};

export const externalPostLinkLabel = (value) =>
  (value && isTikTokUrl(value) ? 'Open TikTok' : 'Open source');

export const readableUrl = (value) => {
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^www\./, '');
    const parts = url.pathname.split('/').filter(Boolean);
    if (host === 'tiktok.com') {
      const handle = parts.find((part) => part.startsWith('@'));
      const videoIndex = parts.indexOf('video');
      if (handle && videoIndex >= 0 && parts[videoIndex + 1]) return `${handle} / ${parts[videoIndex + 1]}`;
      const photoIndex = parts.indexOf('photo');
      if (handle && photoIndex >= 0 && parts[photoIndex + 1]) {
        return `${handle} / photo ${parts[photoIndex + 1]}`;
      }
      if (handle) return handle;
    }
    return `${host}${url.pathname === '/' ? '' : url.pathname}`.replace(/\/$/, '');
  } catch {
    return value;
  }
};
