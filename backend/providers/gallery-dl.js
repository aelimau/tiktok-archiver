import { logger } from '../logger.js';
import {
  fetchOptionalMetadata,
  cookieArgs,
  spawnTool,
} from './shared.js';
import {
  VSCO_REQUEST_HEADERS,
  VSCO_USER_AGENT,
  downloadVscoDirect,
  downloadVscoGalleryDirect,
  isVscoMediaUrl,
} from './vsco.js';
import {
  getVscoMediaId,
  getVscoUser,
  isTikTokUrl,
  isVscoUrl,
  resolveIdentity,
} from '../identity.js';
import { collectMediaFiles, isImageFile } from '../utils/media-files.js';
import { safeSegment } from '../utils/path-utils.js';

const GALLERY_DL_DEFAULT_FILENAME = '{id}.{extension}';

const vscoOptionArgs = (url) => [
  '-o',
  'extractor.vsco.browser=firefox',
  '-o',
  `extractor.vsco.headers.User-Agent=${VSCO_USER_AGENT}`,
  '-o',
  `extractor.vsco.headers.Accept=${VSCO_REQUEST_HEADERS.Accept}`,
  '-o',
  `extractor.vsco.headers.Accept-Language=${VSCO_REQUEST_HEADERS['Accept-Language']}`,
  '-o',
  `extractor.vsco.headers.Referer=https://vsco.co/${getVscoUser(url) || ''}`,
];

const acquire = async ({ url, kind, stagingDir, onProgress, onProcess }) => {
  const isTikTok = isTikTokUrl(url);
  const metadata = isTikTok ? await fetchOptionalMetadata(url, { onProcess }) : {};
  const identity = resolveIdentity(url, metadata);
  const isSlideshow = kind === 'photo';
  const postPrefix = identity.channelId
    ? safeSegment(`${identity.channelId}_${identity.postId}`)
    : '';
  const filenameFormat =
    isSlideshow && identity.channelId?.startsWith('@')
      ? `${postPrefix}_image_{num}.{extension}`
      : GALLERY_DL_DEFAULT_FILENAME;

  onProgress(20, `Downloading media with gallery-dl${isVscoUrl(url) ? ' using VSCO settings' : ''}...`);
  const galleryArgs = [
    '--directory',
    stagingDir,
    '--filename',
    filenameFormat,
    '--no-input',
  ];
  if (isVscoUrl(url)) galleryArgs.push(...vscoOptionArgs(url));
  // Photo posts come with a background music track (MP3). Skip audio so only
  // the images are saved.
  if (isSlideshow && isTikTok) {
    galleryArgs.push('--filter', "extension not in ('mp3', 'm4a', 'aac', 'ogg', 'wav')");
  }
  galleryArgs.push(...cookieArgs(), url);

  let vscoMetadata = {};
  let toolError = null;
  try {
    await spawnTool({
      command: 'gallery-dl',
      args: galleryArgs,
      label: 'gallery-dl',
      postId: identity.postId,
      options: { onProcess },
    });
  } catch (error) {
    toolError = error;
    if (isVscoUrl(url)) {
      logger.warn('gallery-dl VSCO download failed; trying direct fallback', {
        post_id: identity.postId,
        error,
      });
      onProgress(35, 'gallery-dl was blocked by VSCO. Trying VSCO direct fallback...');
      try {
        if (isVscoMediaUrl(url)) {
          const fallback = await downloadVscoDirect({
            url,
            itemDir: stagingDir,
            postId: identity.postId,
            options: { onProcess },
          });
          vscoMetadata = { vsco_direct_media: fallback.media };
        } else {
          const fallback = await downloadVscoGalleryDirect({
            url,
            itemDir: stagingDir,
            options: { onProcess },
            onProgress,
          });
          vscoMetadata = { vsco_direct_gallery: fallback };
        }
        toolError = null;
      } catch (fallbackError) {
        toolError = fallbackError;
      }
    }
  }

  const files = collectMediaFiles(stagingDir);
  if (files.length === 0) {
    throw new Error(
      `gallery-dl failed to download any supported media. Error: ${toolError?.message || 'No media files found'}`,
    );
  }

  const usedVscoFallback = Boolean(vscoMetadata.vsco_direct_gallery || vscoMetadata.vsco_direct_media);
  return {
    files,
    kind: files.every(isImageFile) ? 'photo' : 'video',
    metadata: {
      ...metadata,
      ...vscoMetadata,
      downloader: usedVscoFallback ? 'gallery-dl+vsco-direct-fallback' : 'gallery-dl',
      gallery_dl_filename: filenameFormat,
      gallery_dl_tls12: isVscoUrl(url) ? true : undefined,
      vsco_user: isVscoUrl(url) ? getVscoUser(url) : undefined,
      vsco_media_id: isVscoUrl(url) ? getVscoMediaId(url) : undefined,
    },
  };
};

export default {
  id: 'gallery-dl',
  label: 'gallery-dl',
  kinds: ['photo', 'video'],
  supports: (url) => /^https?:\/\//i.test(String(url)),
  acquire,
};
