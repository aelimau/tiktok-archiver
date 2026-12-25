import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { logger } from '../logger.js';
import { getExtensionFromUrl } from '../utils/media-files.js';
import { safeSegment } from '../utils/path-utils.js';
import { getVscoMediaId, getVscoUser, hashValue } from '../identity.js';
import { spawnCapture } from './shared.js';

export const VSCO_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:139.0) Gecko/20100101 Firefox/139.0';
export const VSCO_REQUEST_HEADERS = {
  'User-Agent': VSCO_USER_AGENT,
  Accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/png,image/svg+xml,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  Referer: 'https://vsco.co/',
};
const VSCO_FETCH_SCRIPT = String.raw`
import os
import sys
from curl_cffi import requests

mode = sys.argv[1]
url = sys.argv[2]
referer = sys.argv[3]
output_path = sys.argv[4] if len(sys.argv) > 4 else ""
accept = os.environ.get("VSCO_FETCH_ACCEPT") or ("text/html,application/xhtml+xml" if mode == "page" else "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.9,*/*;q=0.8")
headers = {
    "User-Agent": os.environ.get("VSCO_USER_AGENT", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:139.0) Gecko/20100101 Firefox/139.0"),
    "Accept": accept,
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": referer,
}
if os.environ.get("VSCO_AUTHORIZATION"):
    headers["Authorization"] = os.environ["VSCO_AUTHORIZATION"]
if os.environ.get("VSCO_CLIENT_PLATFORM"):
    headers["X-Client-Platform"] = os.environ["VSCO_CLIENT_PLATFORM"]
if os.environ.get("VSCO_CLIENT_BUILD"):
    headers["X-Client-Build"] = os.environ["VSCO_CLIENT_BUILD"]
response = requests.get(
    url,
    headers=headers,
    impersonate=os.environ.get("VSCO_IMPERSONATE", "chrome124"),
    timeout=float(os.environ.get("VSCO_FETCH_TIMEOUT", "30")),
    allow_redirects=True,
)
if response.status_code >= 400:
    sys.stderr.write(f"VSCO browser fetch failed: HTTP {response.status_code} {response.url}\n")
    sys.exit(2)
if mode in ("page", "json"):
    sys.stdout.write(response.text)
elif mode == "download":
    if not output_path:
        sys.stderr.write("Output path is required for download mode\n")
        sys.exit(3)
    with open(output_path, "wb") as file:
        file.write(response.content)
else:
    sys.stderr.write(f"Unsupported mode: {mode}\n")
    sys.exit(4)
`;

const getVscoGalleryUrl = (url) => {
  const user = getVscoUser(url);
  return user ? `https://vsco.co/${user}/gallery` : url;
};

export const isVscoMediaUrl = (url) => Boolean(getVscoMediaId(url));

const runVscoBrowserFetch = async ({
  mode,
  url,
  referer,
  outputPath = '',
  options,
  accept,
  authorization,
}) => {
  const args = ['-c', VSCO_FETCH_SCRIPT, mode, url, referer, outputPath];
  const env = {
    VSCO_USER_AGENT,
    ...(accept ? { VSCO_FETCH_ACCEPT: accept } : {}),
    ...(authorization
      ? {
          VSCO_AUTHORIZATION: authorization,
          VSCO_CLIENT_PLATFORM: 'web',
          VSCO_CLIENT_BUILD: '1',
        }
      : {}),
  };

  try {
    return await spawnCapture({
      command: 'python3',
      args,
      label: 'VSCO browser fetch',
      options,
      env,
    });
  } catch (error) {
    if (!/curl_cffi|No module named/i.test(error.message)) throw error;
    return spawnCapture({
      command: 'uv',
      args: ['run', '--with', 'curl-cffi', 'python', ...args],
      label: 'VSCO browser fetch via uv',
      options,
      env,
    });
  }
};

const normalizeVscoMediaUrl = (media = {}) => {
  if ((media.isVideo || media.is_video) && (media.videoUrl || media.video_url))
    return String(media.videoUrl || media.video_url);
  if (media.playbackUrl || media.playback_url)
    return String(media.playbackUrl || media.playback_url);
  const rawUrl =
    media.responsiveUrl ||
    media.responsive_url ||
    media.posterUrl ||
    media.poster_url;
  if (!rawUrl) return '';
  if (rawUrl.startsWith('http')) return rawUrl;
  const base = rawUrl.replace(/^\/\//, '');
  const [cdn, ...rest] = base.split('/');
  const mediaPath = rest.join('/');
  if (cdn.startsWith('aws')) return `https://image-${cdn}.vsco.co/${mediaPath}`;
  if (/^\d+$/.test(cdn)) return `https://image.vsco.co/${base}`;
  return `https://${base}`;
};

const extractVscoPreloadedState = (html) => {
  const marker = '__PRELOADED_STATE__ = ';
  const start = html.indexOf(marker);
  if (start === -1) throw new Error('VSCO page did not include preload state');
  const afterMarker = html.slice(start + marker.length);
  const end = afterMarker.indexOf('</script>');
  const rawJson = (end === -1 ? afterMarker : afterMarker.slice(0, end))
    .trim()
    .replace(/;$/, '')
    .replaceAll('":undefined', '":null');
  return JSON.parse(rawJson);
};

const fetchVscoPage = async (url, options = {}) => {
  const res = await fetch(url, {
    headers: VSCO_REQUEST_HEADERS,
    redirect: 'follow',
  });
  const html = await res.text();
  if (res.ok && html.includes('__PRELOADED_STATE__')) return html;

  try {
    return await runVscoBrowserFetch({
      mode: 'page',
      url,
      referer: `https://vsco.co/${getVscoUser(url) || ''}`,
      options,
      accept: VSCO_REQUEST_HEADERS.Accept,
    });
  } catch (error) {
    const reason = res.ok
      ? 'missing preload state'
      : `${res.status} ${res.statusText}`;
    throw new Error(
      `VSCO page request failed (${reason}); browser fallback failed: ${error.message}`,
    );
  }
};

const downloadVscoAsset = async ({
  mediaUrl,
  filePath,
  referer,
  isVideo,
  options,
}) => {
  const accept = isVideo
    ? 'video/mp4,video/*;q=0.9,*/*;q=0.8'
    : 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.9,*/*;q=0.8';
  const res = await fetch(mediaUrl, {
    headers: {
      ...VSCO_REQUEST_HEADERS,
      Accept: accept,
      Referer: referer,
    },
    redirect: 'follow',
  });

  if (res.ok && res.body) {
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(filePath));
    return;
  }

  await runVscoBrowserFetch({
    mode: 'download',
    url: mediaUrl,
    referer,
    outputPath: filePath,
    options,
    accept,
  });
};

export const downloadVscoDirect = async ({ url, itemDir, postId, options }) => {
  const html = await fetchVscoPage(url, options);
  const state = extractVscoPreloadedState(html);
  const mediaEntry = Object.values(state?.medias?.byId || {})[0];
  const media = mediaEntry?.media || mediaEntry;
  if (!media) throw new Error('VSCO page did not include media metadata');

  const mediaUrl = normalizeVscoMediaUrl(media);
  if (!mediaUrl)
    throw new Error('VSCO media metadata did not include a downloadable URL');

  const isVideo = Boolean(media.isVideo || media.videoUrl || media.playbackUrl);
  const extension = getExtensionFromUrl(mediaUrl, isVideo ? '.mp4' : '.jpg');
  const filePath = path.join(
    itemDir,
    `${safeSegment(media.id || postId)}${extension}`,
  );
  await downloadVscoAsset({
    mediaUrl,
    filePath,
    referer: url,
    isVideo,
    options,
  });
  return {
    media,
    filePath,
  };
};

const unwrapVscoMedia = (item = {}) => {
  if (item.media) return item.media;
  if (item.image) return item.image;
  if (item.video) return item.video;
  if (item.type && item[item.type]) return item[item.type];
  return item;
};

const getVscoMediaUploadDate = (media = {}) => {
  const raw =
    media.uploadDate ||
    media.upload_date ||
    media.createdDate ||
    media.created_date ||
    media.captureDate ||
    media.capture_date;
  if (!raw) return '';
  const date = new Date(Number(raw));
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
};

const getVscoPreloadedMedia = (state = {}) =>
  [
    ...Object.values(state?.medias?.byId || {}).map(unwrapVscoMedia),
    ...Object.values(state?.entities?.images || {}),
    ...Object.values(state?.entities?.videos || {}),
  ].filter((media) => media && normalizeVscoMediaUrl(media));

const uniqueVscoMedia = (items) => {
  const seen = new Set();
  return items.filter((media) => {
    const key = String(media.id || media._id || normalizeVscoMediaUrl(media));
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const fetchVscoGalleryApiPage = async ({
  apiUrl,
  galleryUrl,
  token,
  options,
}) => {
  const text = await runVscoBrowserFetch({
    mode: 'json',
    url: apiUrl,
    referer: galleryUrl,
    options,
    accept: 'application/json',
    authorization: `Bearer ${token}`,
  });
  return JSON.parse(text);
};

export const downloadVscoGalleryDirect = async ({
  url,
  itemDir,
  options,
  onProgress,
}) => {
  const galleryUrl = getVscoGalleryUrl(url);
  const user = getVscoUser(url);
  const html = await fetchVscoPage(galleryUrl, options);
  const state = extractVscoPreloadedState(html);
  const token = state?.users?.currentUser?.tkn;
  const site = state?.sites?.siteByUsername?.[user]?.site;
  const siteId = site?.id;
  let mediaItems = getVscoPreloadedMedia(state);

  if (token && siteId) {
    let cursor = '';
    let page = 0;
    const maxPages = Number.parseInt(
      process.env.VSCO_DIRECT_GALLERY_MAX_PAGES || '250',
      10,
    );

    try {
      do {
        const params = new URLSearchParams({
          site_id: String(siteId),
          limit: '30',
        });
        if (cursor) params.set('cursor', cursor);
        const apiUrl = `https://vsco.co/api/3.0/medias/profile?${params.toString()}`;
        const data = await fetchVscoGalleryApiPage({
          apiUrl,
          galleryUrl,
          token,
          options,
        });
        const pageMedia = (data.media || data.medias || []).map(
          unwrapVscoMedia,
        );
        mediaItems = mediaItems.concat(pageMedia);
        cursor = data.next_cursor || '';
        page += 1;
        onProgress?.(
          35,
          `Fetched VSCO gallery page ${page} with ${pageMedia.length} items...`,
        );
      } while (cursor && page < maxPages);
    } catch (error) {
      logger.warn(
        'VSCO gallery API fallback failed; using preloaded gallery media',
        { url, error },
      );
    }
  }

  mediaItems = uniqueVscoMedia(mediaItems);
  if (mediaItems.length === 0) {
    throw new Error('VSCO gallery fallback did not find downloadable media');
  }

  let downloaded = 0;
  for (const media of mediaItems) {
    const mediaUrl = normalizeVscoMediaUrl(media);
    if (!mediaUrl) continue;
    const mediaId = safeSegment(media.id || media._id || hashValue(mediaUrl));
    const isVideo = Boolean(
      media.isVideo ||
      media.is_video ||
      media.videoUrl ||
      media.video_url ||
      media.playbackUrl ||
      media.playback_url,
    );
    const extension = getExtensionFromUrl(mediaUrl, isVideo ? '.mp4' : '.jpg');
    const filePath = path.join(itemDir, `${mediaId}${extension}`);
    await downloadVscoAsset({
      mediaUrl,
      filePath,
      referer: galleryUrl,
      isVideo,
      options,
    });
    downloaded += 1;
    onProgress?.(
      35 + Math.min(40, Math.round((downloaded / mediaItems.length) * 40)),
      `Downloaded ${downloaded}/${mediaItems.length} VSCO gallery items...`,
    );
  }

  return {
    mediaCount: mediaItems.length,
    downloaded,
    firstUploadDate: getVscoMediaUploadDate(mediaItems[0]),
    site,
  };
};
