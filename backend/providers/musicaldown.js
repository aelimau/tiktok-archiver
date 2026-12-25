import { createVideoArchiveBase } from '../archive-naming.js';
import { downloadMusicaldownMedia } from '../musicaldown.js';
import {
  isTikTokUrl,
  requireTikTokUsername,
  resolveIdentity,
  uploadDateFromMetadata,
} from '../identity.js';
import { fetchOptionalMetadata } from './shared.js';

const acquire = async ({ url, kind, stagingDir, onProgress, onProcess }) => {
  const metadata = await fetchOptionalMetadata(url, { onProcess });
  const identity = resolveIdentity(url, metadata);
  const channelId = identity.channelId || requireTikTokUsername(url, metadata);
  const outputBase = createVideoArchiveBase({
    creator: channelId,
    uploadDate: uploadDateFromMetadata(metadata),
    postId: identity.postId,
  });

  onProgress(20, 'Downloading media with musicaldown...');
  const result = await downloadMusicaldownMedia(url, {
    videoDir: stagingDir,
    photoDir: stagingDir,
    outputBase,
    username: channelId.replace(/^@/, ''),
    postId: identity.postId,
    quality: 'hd',
    preferPhotos: kind === 'photo',
  });
  return {
    files: result.files,
    kind: result.type,
    metadata: {
      ...metadata,
      downloader: 'musicaldown',
      musicaldown_quality: result.quality,
    },
  };
};

export default {
  id: 'musicaldown',
  label: 'musicaldown',
  kinds: ['video', 'photo'],
  supports: (url) => isTikTokUrl(url),
  acquire,
};
