import { safeSegment } from './utils/path-utils.js';

const ARCHIVE_SOURCES = new Set(['profile', 'likes']);

export const createProfileArchiveDirectory = (creator) => {
  const directory = safeSegment(String(creator || '').trim().replace(/^@/, ''));
  if (directory === '.' || directory === '..') {
    throw new Error('Invalid profile archive directory');
  }
  return directory;
};

/**
 * Destination folder for one post, relative to the downloads directory.
 *
 *   <owner>/<source>/videos                              video posts (flat)
 *   <owner>/<source>/photos/@<creator>/<postFolder>      slideshow posts
 *
 * `owner` is the monitored profile the post is archived under. `creator` is the
 * post's author; slideshows are grouped by creator. `source` is 'profile' or 'likes'.
 */
export const createArchiveDirectory = ({
  owner,
  source,
  mediaKind = 'video',
  creator,
  postFolder,
}) => {
  const sourceDir = source || 'profile';
  if (!ARCHIVE_SOURCES.has(sourceDir)) {
    throw new Error(`Unsupported archive source: ${sourceDir}`);
  }
  const ownerDir = createProfileArchiveDirectory(owner);
  if (mediaKind !== 'slideshow') {
    return [ownerDir, sourceDir, 'videos'].join('/');
  }
  const creatorDir = `@${createProfileArchiveDirectory(creator || owner)}`;
  const parts = [ownerDir, sourceDir, 'photos', creatorDir];
  if (postFolder) parts.push(safeSegment(postFolder));
  return parts.join('/');
};

const safePart = (value) => String(value || '')
  .trim()
  .replace(/[^a-zA-Z0-9@._-]+/g, '_')
  .replace(/^_+|_+$/g, '');

export const createVideoArchiveBase = ({ creator, uploadDate, postId }) => {
  const safeCreator = safePart(String(creator || '').trim().replace(/^@/, ''));
  const safeUploadDate = safePart(uploadDate);
  const safePostId = safePart(postId);

  if (!safeCreator || !safePostId || !/^\d{4}-\d{2}-\d{2}$/.test(safeUploadDate)) {
    throw new Error('Video archive names require a creator, YYYY-MM-DD upload date, and post ID');
  }

  return `${safeCreator}${safeUploadDate}${safePostId}`;
};
