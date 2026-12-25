import path from 'path';
import { createVideoArchiveBase } from '../archive-naming.js';
import { requireTikTokUsername, resolveIdentity, uploadDateFromMetadata } from '../identity.js';
import { resolveMediaKind } from '../media-kind.js';
import { buildBrowserVideoArgs } from '../yt-dlp-options.js';
import { collectMediaFiles, isVideoFile } from '../utils/media-files.js';
import { cookieArgs, getMetadata, spawnTool } from './shared.js';

const acquire = async ({ url, stagingDir, onProgress, onProcess }) => {
  onProgress(5, 'Fetching media metadata with yt-dlp...');
  const metadata = await getMetadata(url, { onProcess });
  if (resolveMediaKind(url, metadata) === 'slideshow') {
    throw new Error('yt-dlp cannot download this post because it is a photo slideshow');
  }

  const identity = resolveIdentity(url, metadata);
  const channelId = identity.channelId || requireTikTokUsername(url, metadata);
  const outputBase = createVideoArchiveBase({
    creator: channelId,
    uploadDate: uploadDateFromMetadata(metadata),
    postId: identity.postId,
  });

  onProgress(20, 'Downloading media with yt-dlp...');
  const outTemplate = path.join(stagingDir, `${outputBase}.%(ext)s`);
  await spawnTool({
    command: 'yt-dlp',
    args: [...buildBrowserVideoArgs(outTemplate), ...cookieArgs(), url],
    label: 'yt-dlp',
    postId: identity.postId,
    options: { onProcess },
    onStdout: (text) => {
      const match = text.match(/(\d+(?:\.\d+)?)%/);
      if (match) {
        const percent = parseFloat(match[1]);
        const jobProgress = Math.round(20 + percent * 0.6);
        onProgress(jobProgress, `Downloading media: ${percent}%`);
      }
    },
  });

  const files = collectMediaFiles(stagingDir).filter((file) =>
    path.basename(file).startsWith(`${outputBase}.`),
  );
  if (files.length === 0) {
    throw new Error(`yt-dlp completed but no supported output media was found under: ${outputBase}`);
  }
  return {
    files,
    kind: files.some(isVideoFile) ? 'video' : 'photo',
    metadata: { ...metadata, downloader: 'yt-dlp' },
  };
};

export default {
  id: 'ytdlp',
  label: 'ytdlp',
  kinds: ['video'],
  supports: () => true,
  acquire,
};
