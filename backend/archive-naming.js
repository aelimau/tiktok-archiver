import { safeSegment } from './utils/path-utils.js';

export const createProfileArchiveDirectory = (creator) => {
  const directory = safeSegment(String(creator || '').trim().replace(/^@/, ''));
  if (directory === '.' || directory === '..') {
    throw new Error('Invalid profile archive directory');
  }
  return directory;
};

/**
 * Destination folder for one post, relative to the downloads directory. Files are
 * grouped by their author, whichever monitored profile or likes list found them.
 *
 *   <author>/videos                      video posts (flat)
 *   <author>/photos/<postFolder>         slideshow posts
 */
export const createArchiveDirectory = ({ creator, mediaKind = 'video', postFolder }) => {
  if (!String(creator || '').trim()) {
    throw new Error('Archive directory requires a creator');
  }
  const authorDir = createProfileArchiveDirectory(creator);
  if (mediaKind !== 'slideshow') {
    return [authorDir, 'videos'].join('/');
  }
  const parts = [authorDir, 'photos'];
  if (postFolder) parts.push(safeSegment(postFolder));
  return parts.join('/');
};

const safePart = (value) => String(value || '')
  .trim()
  .replace(/[^a-zA-Z0-9@._-]+/g, '_')
  .replace(/^_+|_+$/g, '');

export const createVideoArchiveBase = ({ creator, postId }) => {
  const safeCreator = safePart(String(creator || '').trim().replace(/^@/, ''));
  const safePostId = safePart(postId);

  if (!safeCreator || !safePostId) {
    throw new Error('Video archive names require a creator and post ID');
  }

  return `${safeCreator}_${safePostId}`;
};
