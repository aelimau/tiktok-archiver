import crypto from 'crypto';
import { safeSegment } from './utils/path-utils.js';

export const normalizeHandle = (input) => {
  const value = String(input || '').trim();
  const match = value.match(/@?([a-zA-Z0-9_.-]{2,24})/);
  if (!match) {
    throw new Error('Invalid TikTok handle');
  }
  const handle = match[1].replace(/^@/, '');
  if (/^\d+$/.test(handle)) {
    throw new Error('TikTok numeric profile IDs are not valid usernames');
  }
  return `@${handle}`;
};

// A trailing /liked or /reposts marks a non-profile source of a profile: /@handle/liked.
const SOURCE_PATH = /\/(liked|reposts)\/?(?:[?#].*)?$/i;

const SOURCE_BY_SUFFIX = { liked: 'likes', reposts: 'reposts' };

/**
 * Which archive source a profile URL points at: 'likes' for /@handle/liked,
 * 'reposts' for /@handle/reposts, otherwise 'profile'.
 */
export const profileSourceFromUrl = (input) => {
  const match = String(input || '').trim().match(SOURCE_PATH);
  return match ? SOURCE_BY_SUFFIX[match[1].toLowerCase()] : 'profile';
};

export const normalizeProfileUrl = (input) => {
  const value = String(input || '').trim();
  if (!value) {
    throw new Error('Profile URL or handle is required');
  }
  const sourceMatch = value.match(SOURCE_PATH);
  const suffix = sourceMatch ? `/${sourceMatch[1].toLowerCase()}` : '';

  if (value.startsWith('@')) {
    return `https://www.tiktok.com/${normalizeHandle(value)}${suffix}`;
  }

  if (!/^https?:\/\//i.test(value)) {
    return `https://www.tiktok.com/${normalizeHandle(value)}${suffix}`;
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('URL is invalid');
  }
  if (!/(^|\.)tiktok\.com$/i.test(url.hostname)) {
    throw new Error('Only TikTok URLs are supported');
  }

  const handleMatch = url.pathname.match(/\/@([a-zA-Z0-9_.-]+)/);
  if (!handleMatch) {
    throw new Error('TikTok profile URL must include an @handle');
  }

  return `https://www.tiktok.com/${normalizeHandle(handleMatch[1])}${suffix}`;
};

const canonicalizeTikTokUrl = (input) => {
  const value = String(input || '').trim();
  if (!value) {
    throw new Error('URL is required');
  }

  if (value.startsWith('@')) {
    return normalizeProfileUrl(value);
  }

  if (!/^https?:\/\//i.test(value)) {
    return normalizeProfileUrl(value);
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('URL is invalid');
  }
  if (!/(^|\.)tiktok\.com$/i.test(url.hostname)) {
    throw new Error('Only TikTok URLs are supported');
  }

  url.hash = '';
  return url.toString();
};

const canonicalizeHttpUrl = (input) => {
  const value = String(input || '').trim();
  if (!value) {
    throw new Error('URL is required');
  }

  if (value.startsWith('@') || !/^https?:\/\//i.test(value)) {
    return canonicalizeTikTokUrl(value);
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('URL is invalid');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Only HTTP and HTTPS URLs are supported');
  }
  url.hash = '';
  return url.toString();
};

export const isTikTokUrl = (input) => {
  try {
    const url = new URL(input);
    return /(^|\.)tiktok\.com$/i.test(url.hostname);
  } catch {
    return false;
  }
};

export const extractUsername = (url, metadata = {}) => {
  const urlCandidates = [
    metadata.webpage_url,
    url,
    metadata.original_url
  ].filter(Boolean);

  for (const candidate of urlCandidates) {
    const match = String(candidate).match(/@([a-zA-Z0-9_.-]+)/);
    if (match && !/^\d+$/.test(match[1])) {
      return normalizeHandle(match[1]);
    }
  }

  const metadataCandidates = [metadata.uploader, metadata.channel, metadata.creator];
  for (const candidate of metadataCandidates) {
    const value = String(candidate || '').trim();
    if (/^[a-zA-Z0-9_.-]{2,24}$/.test(value) && !/^\d+$/.test(value)) {
      return normalizeHandle(value);
    }
  }

  return '@unknown';
};

export const requireTikTokUsername = (url, metadata = {}) => {
  const username = extractUsername(url, metadata);
  if (username === '@unknown' || /^@\d+$/.test(username)) {
    throw new Error('Unable to determine the TikTok username; refusing to create a numeric or unknown profile folder');
  }
  return username;
};

export const detectUrlType = (input) => {
  const normalized = canonicalizeHttpUrl(input);
  const clean = normalized.split('?')[0].replace(/\/+$/, '');
  const isProfile = isTikTokUrl(normalized) && /\/@[a-zA-Z0-9_.-]+(?:\/(?:liked|reposts))?$/i.test(clean);
  return {
    url: normalized,
    type: isProfile ? 'channel' : 'post'
  };
};

export const getHostname = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return 'unknown-source';
  }
};

export const hashValue = (value) =>
  crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 16);

export const isVscoUrl = (url) => /(^|\.)vsco\.co$/i.test(getHostname(url));

export const getVscoUser = (url) => {
  try {
    return (
      new URL(url).pathname.split('/').filter(Boolean)[0]?.toLowerCase() || ''
    );
  } catch {
    return '';
  }
};

export const getVscoMediaId = (url) => {
  try {
    return new URL(url).pathname.match(/\/media\/([0-9a-fA-F]+)/)?.[1] || '';
  } catch {
    return '';
  }
};

export const extractTikTokPostId = (url) =>
  String(url || '').match(/\/(?:video|photo)\/(\d+)/)?.[1] || '';

const genericPostId = (url, metadata) => {
  const extractor = safeSegment(metadata.extractor_key || getHostname(url), 'media');
  const id = safeSegment(metadata.id || hashValue(url), hashValue(url));
  return `${extractor}_${id}`.slice(0, 160);
};

const tikTokChannelId = (url, metadata) => {
  try {
    return requireTikTokUsername(url, metadata);
  } catch {
    return null;
  }
};

/**
 * Identity of a post, taken from its URL first. Metadata (yt-dlp, when it is
 * available) only fills in what the URL cannot say, so a post reached through
 * any provider keeps the same ID.
 *
 * channelId is null for a TikTok URL whose owner cannot be read from the URL or
 * metadata yet; the commit step refuses to archive such a post.
 *
 * @param {string} url
 * @param {object} [metadata={}]
 * @returns {{postId: string, channelId: string|null}}
 */
export const resolveIdentity = (url, metadata = {}) => {
  const isTikTok = isTikTokUrl(url) || isTikTokUrl(metadata.webpage_url || '');
  if (isTikTok) {
    const postId =
      extractTikTokPostId(url) ||
      extractTikTokPostId(metadata.webpage_url || '') ||
      (metadata.id ? String(metadata.id) : '') ||
      genericPostId(url, metadata);
    return { postId, channelId: tikTokChannelId(url, metadata) };
  }

  if (isVscoUrl(url)) {
    const mediaId = getVscoMediaId(url) || metadata.id;
    return {
      postId: mediaId ? `vsco_${safeSegment(mediaId)}`.slice(0, 160) : genericPostId(url, metadata),
      channelId: getVscoUser(url) || getHostname(url),
    };
  }

  return {
    postId: genericPostId(url, metadata),
    channelId: safeSegment(
      metadata.uploader || metadata.channel || metadata.extractor_key || getHostname(url),
      'source',
    ),
  };
};

export const uploadDateFromMetadata = (metadata = {}) => {
  const rawDate = metadata.upload_date;
  if (rawDate && String(rawDate).length === 8) {
    const value = String(rawDate);
    return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
  }
  if (metadata.timestamp) {
    const date = new Date(metadata.timestamp * 1000);
    if (!Number.isNaN(date.getTime())) return date.toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
};
