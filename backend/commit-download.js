import fs from 'fs';
import path from 'path';
import { createArchiveDirectory, createProfileArchiveDirectory } from './archive-naming.js';
import { getHostname, requireTikTokUsername, resolveIdentity, uploadDateFromMetadata } from './identity.js';
import { logger } from './logger.js';
import { buildAcquisitionRecord } from './download-provenance.js';
import { buildPlaybackMetadata } from './playback-metadata.js';
import { createVideoThumbnail } from './thumbnails.js';
import {
  inferTypeFromFiles,
  isImageFile,
  isMediaFile,
  isVideoFile,
  setMediaDates,
} from './utils/media-files.js';
import { safeSegment, toWebPath } from './utils/path-utils.js';

const sourceUrlFromId = (channelId, url) => {
  if (channelId.startsWith('@')) return `https://www.tiktok.com/${channelId}`;
  const hostname = getHostname(url);
  return hostname === 'unknown-source' ? url : `https://${hostname}`;
};

const buildPostData = ({
  id,
  channelId,
  type,
  title,
  description,
  url,
  uploadDate,
  filePath,
  thumbnailPath,
  metadata,
}) => ({
  id,
  channel_id: channelId,
  type,
  title,
  description,
  url,
  upload_date: uploadDate,
  file_path: filePath,
  thumbnail_path: thumbnailPath,
  downloaded_at: new Date().toISOString(),
  metadata_json: JSON.stringify(metadata),
});

/**
 * Where a post's files live. TikTok authors get one folder each, with slideshows
 * in their own post folder; any other source gets one folder per post.
 */
const archiveDirectoryFor = ({ downloadsDir, kind, channelId, postId }) => {
  if (!channelId.startsWith('@')) {
    return path.join(downloadsDir, createProfileArchiveDirectory(channelId), safeSegment(postId));
  }
  if (kind === 'photo') {
    return path.join(downloadsDir, createArchiveDirectory({
      creator: channelId,
      mediaKind: 'slideshow',
      postFolder: safeSegment(`${channelId}_${postId}`),
    }));
  }
  return path.join(downloadsDir, createArchiveDirectory({ creator: channelId }));
};

const removeEmptyDirectories = (dir, root) => {
  let current = dir;
  while (current !== root && current.startsWith(`${root}${path.sep}`)) {
    try {
      fs.rmdirSync(current);
    } catch {
      return;
    }
    current = path.dirname(current);
  }
};

const moveIntoArchive = (files, targetDir) => {
  fs.mkdirSync(targetDir, { recursive: true });
  const moved = [];
  try {
    for (const file of files) {
      const destination = path.join(targetDir, path.basename(file));
      fs.renameSync(file, destination);
      moved.push(destination);
    }
  } catch (error) {
    for (const file of moved) fs.rmSync(file, { force: true });
    throw error;
  }
  return moved;
};

/**
 * Commit step shared by every provider. Moves a successful attempt's files from
 * its staging directory into the archive layout, sets dates and thumbnails, and
 * saves the catalog row. Nothing reaches the archive before this runs.
 *
 * @param {{catalog: {findById: Function, save: Function}, downloadsDir: string}} deps
 */
export const createCommitStep = ({ catalog, downloadsDir }) =>
  async ({
    url,
    kind,
    acquired,
    providerId,
    acquisitionContext = null,
    onProgress = () => {},
  }) => {
    const metadata = acquired.metadata || {};
    const identity = resolveIdentity(url, metadata);
    const channelId = identity.channelId || requireTikTokUsername(url, metadata);
    const postId = identity.postId;

    const existing = await catalog.findById(postId);
    if (existing) {
      logger.info('downloader skipped duplicate media item', { post_id: postId });
      onProgress(100, 'Duplicate skipped.');
      return existing;
    }

    const sourceFiles = (acquired.files || []).filter(
      (file) => isMediaFile(file) && fs.existsSync(file),
    );
    if (sourceFiles.length === 0) {
      throw new Error(`${providerId} completed but produced no supported media`);
    }

    onProgress(80, 'Preserving file dates...');
    const uploadDate = uploadDateFromMetadata(metadata);
    const resultKind = acquired.kind || kind;
    const targetDir = archiveDirectoryFor({
      downloadsDir,
      kind: resultKind,
      channelId,
      postId,
    });
    const files = moveIntoArchive(sourceFiles, targetDir);

    try {
      setMediaDates(files, uploadDate);
      const videos = files.filter(isVideoFile);
      const primaryVideo = videos.length === 1 ? videos[0] : null;
      const isSlideshow = resultKind === 'photo' && channelId.startsWith('@');
      const type = inferTypeFromFiles(primaryVideo ? [primaryVideo] : files, isSlideshow ? 'slideshow' : '');

      const firstImage = files.find(isImageFile);
      let thumbnailPath = firstImage ? toWebPath(downloadsDir, firstImage) : '';
      if (!firstImage && primaryVideo) {
        try {
          thumbnailPath = await createVideoThumbnail(primaryVideo, downloadsDir);
        } catch (error) {
          logger.warn('video thumbnail generation failed during download', {
            post_id: postId,
            error,
          });
        }
      }

      const filePath = primaryVideo || (files.length === 1 ? files[0] : targetDir);
      const title = metadata.title || `${getHostname(url)} media`;
      const mediaFilePaths = files.map((file) => toWebPath(downloadsDir, file));
      let playback;
      try {
        playback = await buildPlaybackMetadata(videos, downloadsDir, toWebPath);
      } catch (error) {
        logger.warn('playback metadata probe failed during download', {
          post_id: postId,
          error,
        });
      }
      const postData = buildPostData({
        id: postId,
        channelId,
        type,
        title,
        description: metadata.description || title,
        url,
        uploadDate,
        filePath: toWebPath(downloadsDir, filePath),
        thumbnailPath,
        metadata: {
          ...metadata,
          downloader: metadata.downloader || providerId,
          media_files: mediaFilePaths,
          ...(playback ? { playback } : {}),
          ...(acquisitionContext
            ? {
                acquisition: buildAcquisitionRecord({
                  providerId,
                  failedAttempts: acquisitionContext.failedAttempts,
                  privateRescue: acquisitionContext.privateRescue,
                  policyKind: acquisitionContext.policyKind,
                  policySettings: acquisitionContext.policySettings,
                  metadata,
                }),
              }
            : {}),
        },
      });

      onProgress(90, 'Saving media metadata to database...');
      await catalog.save(postData, { sourceUrl: sourceUrlFromId(channelId, url) });
      logger.info('download committed', {
        post_id: postId,
        channel_id: channelId,
        provider: providerId,
        files: files.length,
      });
      onProgress(100, 'Success');
      return postData;
    } catch (error) {
      for (const file of files) fs.rmSync(file, { force: true });
      removeEmptyDirectories(targetDir, downloadsDir);
      throw error;
    }
  };
