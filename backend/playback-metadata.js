import { probeVideoCodecs } from './media-probe.js';

export const parsePostMetadata = (metadataJson) => {
  if (!metadataJson) return {};
  try {
    return typeof metadataJson === 'string' ? JSON.parse(metadataJson) : metadataJson;
  } catch {
    return {};
  }
};

export const playbackForPath = (metadata, webPath) => {
  if (!webPath || !metadata?.playback?.by_path) return null;
  return metadata.playback.by_path[webPath] ?? null;
};

/**
 * @param {string[]} videoFiles - absolute paths
 * @param {string} downloadsDir
 * @param {(root: string, file: string) => string} toWebPathFn
 */
export const buildPlaybackMetadata = async (videoFiles, downloadsDir, toWebPathFn) => {
  const by_path = {};
  for (const file of videoFiles) {
    const webPath = toWebPathFn(downloadsDir, file);
    const probe = await probeVideoCodecs(file);
    by_path[webPath] = probe || {
      video_codec: null,
      audio_codec: null,
      browser_playable: null,
    };
  }
  return Object.keys(by_path).length > 0 ? { by_path } : undefined;
};

export const attachPlaybackFields = (item, playbackInfo) => {
  if (!playbackInfo) return item;
  return {
    ...item,
    video_codec: playbackInfo.video_codec ?? null,
    audio_codec: playbackInfo.audio_codec ?? null,
    browser_playable: playbackInfo.browser_playable ?? null,
  };
};

export const enrichPostWithPrimaryPlayback = (post) => {
  if (!post?.file_path) return post;
  const metadata = parsePostMetadata(post.metadata_json);
  const playback = playbackForPath(metadata, post.file_path);
  if (!playback) return post;
  return {
    ...post,
    video_codec: playback.video_codec ?? null,
    audio_codec: playback.audio_codec ?? null,
    browser_playable: playback.browser_playable ?? null,
  };
};