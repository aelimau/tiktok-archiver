import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { createCommitStep } from './commit-download.js';
import { policyForSourceProvider, resolveDownloadPolicy } from './download-policy.js';
import { resolveIdentity } from './identity.js';
import { logger } from './logger.js';
import { settingsKindFor } from './media-kind.js';

const CANCELLED_MESSAGE = 'Cancelled by user';

const unsupportedError = (message) => new Error(`Unsupported URL: ${message}`);

/**
 * Providers to try, in order. The preferred provider comes first. With fallback
 * on, the other providers that support the URL follow in registration order.
 * With fallback off, only the preferred provider is tried.
 */
export const buildFallbackChain = ({ provider, fallback }, candidates) => {
  const preferred = candidates.find((candidate) => candidate.id === provider);
  let chain;
  if (!fallback) {
    if (!preferred) throw unsupportedError(`provider ${provider} cannot download this post`);
    chain = [preferred];
  } else {
    chain = preferred
      ? [preferred, ...candidates.filter((candidate) => candidate !== preferred)]
      : candidates;
  }
  if (chain.length === 0) throw unsupportedError('no download provider can handle this post');
  return chain;
};

const createStagingDir = (stagingRoot, postId) => {
  const dir = path.join(stagingRoot, `${String(postId).slice(0, 60)}-${crypto.randomUUID()}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

/**
 * Acquisition: turns one media URL into an archived post.
 *
 * Order: duplicate check, kind detection, the provider or policy for that kind, the
 * fallback chain built from the provider registry, then one staging directory
 * per attempt. The first successful attempt is committed. Every staging
 * directory is removed, success or failure.
 *
 * @param {object} deps
 * @param {ReturnType<import('./providers/index.js').createProviderRegistry>} deps.registry
 * @param {{findByUrl: Function, findById: Function, save: Function}} deps.catalog
 * @param {string} deps.downloadsDir
 */
export const createAcquisition = ({ registry, catalog, downloadsDir }) => {
  const stagingRoot = path.join(downloadsDir, '.staging');
  const commit = createCommitStep({ catalog, downloadsDir });

  /**
   * @param {string} url
   * @param {(progress: number, text: string) => unknown} [onProgress]
   * @param {object} [options]
   * @param {object} [options.policy] - partial { video, photo } download policy
   * @param {string} [options.provider] - monitored source provider; takes precedence over options.policy
   * @param {string} [options.mediaKind] - 'slideshow' hint from the profile scan
   * @param {(proc: object) => void} [options.onProcess]
   * @param {() => Promise<boolean>} [options.isCancelled]
   */
  const downloadPost = async (url, onProgress = () => {}, options = {}) => {
    logger.info('downloader started', { url });

    const duplicateByUrl = await catalog.findByUrl(url);
    if (duplicateByUrl) {
      logger.info('downloader skipped duplicate URL', { post_id: duplicateByUrl.id });
      onProgress(100, 'Duplicate skipped.');
      return duplicateByUrl;
    }

    const kind = settingsKindFor(url, options.mediaKind);
    const identity = resolveIdentity(url);
    const duplicateById = await catalog.findById(identity.postId);
    if (duplicateById) {
      logger.info('downloader skipped duplicate media item', { post_id: identity.postId });
      onProgress(100, 'Duplicate skipped.');
      return duplicateById;
    }

    const policy = options.provider
      ? policyForSourceProvider(options.provider, registry.supportsKind)
      : resolveDownloadPolicy(options.policy);
    const settings = policy[kind];
    const candidates = registry
      .forKind(kind)
      .filter((provider) => provider.supports(url, kind));
    const chain = buildFallbackChain(settings, candidates);

    const attempts = [];
    for (const [index, provider] of chain.entries()) {
      const label = chain.length > 1
        ? `Trying ${provider.label} (${index + 1}/${chain.length})...`
        : `Downloading with ${provider.label}...`;
      onProgress(index === 0 ? 5 : 15, label);

      const stagingDir = createStagingDir(stagingRoot, identity.postId);
      try {
        const acquired = await provider.acquire({
          url,
          kind,
          stagingDir,
          identity,
          onProgress,
          onProcess: options.onProcess,
        });
        return await commit({
          url,
          kind,
          acquired,
          providerId: provider.id,
          onProgress,
        });
      } catch (error) {
        attempts.push({ provider: provider.id, error });
        logger.warn('download provider failed', { url, provider: provider.id, error });
        if (await options.isCancelled?.()) throw new Error(CANCELLED_MESSAGE);
      } finally {
        fs.rmSync(stagingDir, { recursive: true, force: true });
      }
    }

    if (attempts.length === 1) throw attempts[0].error;
    throw new Error(
      `Every download provider failed: ${attempts
        .map((attempt) => `${attempt.provider}: ${attempt.error.message}`)
        .join(' | ')}`,
    );
  };

  return Object.freeze({ downloadPost });
};
