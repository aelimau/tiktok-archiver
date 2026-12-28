import {
  mergeDownloadPolicy,
  readStoredPolicy,
  resolveDownloadPolicy,
  serializeDownloadPolicy,
} from './download-policy.js';
import { logger } from './logger.js';
import { settingsKindFor } from './media-kind.js';
import { formatJobCompletionStatus } from './download-provenance.js';
import { ApiError } from './validation.js';
import { DEFAULT_SOURCE_PROVIDER } from './download-policy.js';
import { profileSourceFromUrl, requireTikTokUsername, resolveIdentity } from './identity.js';
import {
  getChannelSource,
  linkPostSource,
  updateChannelSourceLastChecked,
  updateLastChecked,
} from './repositories/channel-repository.js';
import {
  upsertLikedEntries,
} from './repositories/liked-entry-repository.js';
import * as jobs from './repositories/job-repository.js';
import { getPostById } from './repositories/post-repository.js';
import * as importBatchRepo from './repositories/import-batch-repository.js';
import { cancelImportBatch } from './import-batch.js';
import { createDefaultExportResolver, formatResolveFailure } from './tiktok-export-resolver.js';

const IMPORT_CHUNK_SIZE = 50;

/**
 * Deep download queue module.
 *
 * Owns queue state, scheduling, persistence orchestration, retries, process
 * cancellation, and acquisition dispatch. HTTP routes and profile monitoring
 * use this interface without seeing database helpers or child processes.
 */
export const createDownloadQueue = ({ database, acquisition, resolveExportVideoIds } = {}) => {
  const { run, get, all } = database;
  const resolveExportIds = resolveExportVideoIds || createDefaultExportResolver(database);
  let isProcessing = false;
  let isPaused = false;
  let retryTimer = null;
  const activeProcesses = new Map();

  const state = () => ({
    isProcessing,
    isPaused,
    activeJobIds: Array.from(activeProcesses.keys()),
  });

  const clearRetryTimer = () => {
    if (!retryTimer) return;
    clearTimeout(retryTimer);
    retryTimer = null;
  };

  // Scan jobs are labelled by the source they scan; older jobs without one are profile scans.
  const SCAN_LABELS = { profile: 'profile scan', likes: 'likes scan', reposts: 'reposts scan' };
  const jobTypeLabel = (job) => {
    if (job.type === 'import') return 'URL import';
    if (job.type === 'channel') return SCAN_LABELS[job.source] || 'profile scan';
    return 'download';
  };

  const withKind = (job) => ({
    ...job,
    kind: settingsKindFor(job.url, job.media_kind === 'slideshow' ? 'slideshow' : undefined),
  });

  const scheduleNextRun = async () => {
    clearRetryTimer();
    const nextJob = await jobs.getNextScheduledJob(get);
    if (!nextJob?.next_attempt_at) return;
    const delay = Math.max(
      0,
      new Date(nextJob.next_attempt_at).getTime() - Date.now(),
    );
    retryTimer = setTimeout(() => {
      retryTimer = null;
      process();
    }, Math.min(delay, 2_147_483_647));
    retryTimer.unref?.();
  };

  const enqueue = async (url, type, options = {}) => {
    try {
      const result = await jobs.enqueueJob(run, get, url, type, options);
      void process();
      return result;
    } catch (error) {
      logger.error('failed to enqueue job', { error, url, type });
      throw error;
    }
  };

  const recoverInterrupted = () => jobs.recoverInterruptedJobs(all, run);

  const pause = () => {
    isPaused = true;
    logger.info('queue paused');
  };

  const resume = () => {
    isPaused = false;
    logger.info('queue resumed');
    void process();
  };

  const summary = () => jobs.getQueueSummary(all);

  const list = async (filters = {}) => {
    const listed = await jobs.listJobs(all, filters);
    return {
      active: listed.active.map(withKind),
      activeTotal: listed.activeTotal,
      history: listed.history.map(withKind),
      historyTotal: listed.historyTotal,
      limit: filters.limit,
      state: state(),
      summary: await summary(),
    };
  };

  const logs = async (jobId) => {
    try {
      return await jobs.getJobLogs(all, get, jobId);
    } catch (error) {
      if (error.code === 'NOT_FOUND') {
        throw new ApiError(404, 'NOT_FOUND', 'Job not found');
      }
      throw error;
    }
  };

  const cancel = async (jobId) => {
    let job;
    try {
      job = await jobs.cancelJob(get, run, jobId);
    } catch (error) {
      if (error.code === 'NOT_FOUND') {
        throw new ApiError(404, 'NOT_FOUND', 'Job not found');
      }
      if (error.code === 'JOB_NOT_ACTIVE') {
        throw new ApiError(409, 'JOB_NOT_ACTIVE', 'Job is already finished');
      }
      throw error;
    }

    const proc = activeProcesses.get(jobId);
    if (proc && !proc.killed) {
      proc.kill('SIGTERM');
      setTimeout(() => {
        if (!proc.killed) proc.kill('SIGKILL');
      }, 5000).unref?.();
    }
    await jobs.updateJobStatus(
      run,
      jobId,
      job.progress || 0,
      'cancelled',
      'Cancelled by user',
    );
    if (job.type === 'import' && job.import_batch_id) {
      await cancelImportBatch({ run, get, all }, job.import_batch_id);
    }
  };

  const retry = async (jobId, { policy } = {}) => {
    const job = await jobs.getJobById(get, jobId);
    if (!job) throw new ApiError(404, 'NOT_FOUND', 'Job not found');
    const downloadPolicy = policy
      ? serializeDownloadPolicy(
          mergeDownloadPolicy(resolveDownloadPolicy(readStoredPolicy(job.download_policy)), policy),
        )
      : null;
    await jobs.retryJob(run, jobId, downloadPolicy);
    await jobs.updateJobStatus(
      run,
      jobId,
      0,
      'pending',
      'Job manually requeued.',
    );
    void process();
  };

  const remove = async (jobId) => {
    const changes = await jobs.deleteJob(run, jobId);
    if (changes === 0) {
      throw new ApiError(
        409,
        'JOB_ACTIVE',
        'Active jobs must be cancelled before deletion',
      );
    }
  };

  const clearCompleted = () => jobs.clearCompletedJobs(run);

  const scanEntryUrl = (owner, entry) =>
    entry.url || `https://www.tiktok.com/${owner}/video/${entry.id}`;

  // The saved likes list is replaced by each complete likes scan: returned entries
  // are upserted, and entries that were missing from this scan are flagged stale.
  const recordLikedScan = async (owner, entries) => {
    const seenAt = new Date().toISOString();
    const liked = entries
      .filter((entry) => entry.id)
      .map((entry) => {
        const url = scanEntryUrl(owner, entry);
        const authorChannelId = resolveIdentity(url).channelId;
        return {
          postId: String(entry.id),
          url,
          authorChannelId: authorChannelId && authorChannelId !== '@unknown' ? authorChannelId : null,
          mediaKind: entry.media_kind === 'slideshow' ? 'slideshow' : 'video',
        };
      });
    await upsertLikedEntries(run, owner, liked, seenAt);
  };

  // The profile source a channel job scans, and the profile that owns it.
  const scanTarget = (job) => ({
    source: job.source || profileSourceFromUrl(job.url),
    owner: job.channel_id || requireTikTokUsername(job.url),
  });

  // A scan counts as checked when its attempt finishes, not when it is queued, so a
  // restart mid-scan leaves the source due.
  const recordScanChecked = async (job) => {
    const { source, owner } = scanTarget(job);
    await updateChannelSourceLastChecked(run, owner, source);
    await updateLastChecked(run, owner);
  };

  const enqueuePostsFromScanEntries = async ({
    entries,
    owner,
    source,
    provider,
    linkSources = true,
  }) => {
    let newPostsCount = 0;
    for (const entry of entries) {
      if (!entry.id) continue;
      const postId = String(entry.id);
      if (linkSources) {
        await linkPostSource(run, { postId, channelId: owner, source });
      }
      const postExists = await getPostById(get, postId);
      if (postExists) continue;
      const queued = await jobs.enqueueJob(run, get, scanEntryUrl(owner, entry), 'post', {
        channelId: owner,
        source,
        mediaKind: entry.media_kind || null,
        provider,
      });
      if (queued.created || queued.requeued) newPostsCount += 1;
    }
    return newPostsCount;
  };

  const scanChannel = async (job) => {
    const { source, owner } = scanTarget(job);
    await jobs.updateJobStatus(
      run,
      job.id,
      10,
      'downloading',
      `Scanning ${source} for posts...`,
    );
    const entries = await acquisition.scanProfile(job.url, {
      onProcess: (proc) => activeProcesses.set(job.id, proc),
    });
    await jobs.updateJobStatus(
      run,
      job.id,
      50,
      'downloading',
      `Found ${entries.length} posts. Checking for new downloads...`,
    );

    if (source === 'likes') await recordLikedScan(owner, entries);

    const sourceRow = await getChannelSource(get, owner, source);
    const provider = sourceRow?.download_provider || DEFAULT_SOURCE_PROVIDER;

    const newPostsCount = await enqueuePostsFromScanEntries({
      entries,
      owner,
      source,
      provider,
      linkSources: true,
    });

    const latest = await jobs.getJobById(get, job.id);
    if (latest?.status === 'cancelled') {
      await recordScanChecked(job);
      return;
    }
    await jobs.updateJobStatus(
      run,
      job.id,
      100,
      'completed',
      `Scan complete. Found ${entries.length} total posts. Added ${newPostsCount} new posts.`,
    );
    await recordScanChecked(job);
  };

  // A failed attempt also counts as checked, so a broken source is not re-queued on every
  // tick. The queue's own retry for retryable errors still runs.
  const processChannel = async (job) => {
    try {
      await scanChannel(job);
    } catch (error) {
      await recordScanChecked(job).catch((recordError) =>
        logger.warn('could not record scan check', { job_id: job.id, error: recordError }),
      );
      throw error;
    }
  };

  const processImport = async (job) => {
    const batchId =
      job.import_batch_id ??
      Number.parseInt(String(job.url).replace(/^import:\/\/batch\//, ''), 10);
    if (!batchId || Number.isNaN(batchId)) {
      throw new ApiError(400, 'INVALID_IMPORT_JOB', 'Import job is missing a batch id');
    }

    const batch = await importBatchRepo.getBatchById(get, batchId);
    if (!batch) {
      throw new ApiError(404, 'NOT_FOUND', `Import batch ${batchId} not found`);
    }

    const totalItems = await importBatchRepo.countBatchItems(all, batchId);
    const downloadPolicy = job.download_policy || batch.policy_json || null;

    await jobs.updateJobStatus(
      run,
      job.id,
      0,
      'downloading',
      `Expanding import batch #${batchId} (${totalItems} URLs)...`,
    );

    const uniqueResolveTotal = async () => {
      const row = await get(
        `SELECT COUNT(DISTINCT video_id) AS total
         FROM import_batch_items
         WHERE batch_id = ? AND video_id IS NOT NULL`,
        [batchId],
      );
      return row?.total || 0;
    };
    const uniqueResolveRemaining = async () => {
      const row = await get(
        `SELECT COUNT(DISTINCT video_id) AS total
         FROM import_batch_items
         WHERE batch_id = ? AND state = 'pending_resolve' AND video_id IS NOT NULL`,
        [batchId],
      );
      return row?.total || 0;
    };

    while (true) {
      const latest = await jobs.getJobById(get, job.id);
      if (latest?.status === 'cancelled') {
        await importBatchRepo.updateBatchStatus(run, batchId, 'cancelled');
        await importBatchRepo.markPendingItemsSkipped(run, batchId);
        return;
      }

      const pendingResolve = await importBatchRepo.listPendingResolveItems(
        all,
        batchId,
        IMPORT_CHUNK_SIZE,
      );
      if (pendingResolve.length) {
        const uniqueIds = [
          ...new Set(pendingResolve.map((item) => item.video_id).filter(Boolean)),
        ];
        if (!uniqueIds.length) {
          for (const item of pendingResolve) {
            await importBatchRepo.markItemResolveFailed(
              run,
              item.id,
              'Resolve error: no video id in URL',
            );
          }
          continue;
        }
        const resolveTotal = await uniqueResolveTotal();
        const remainingBefore = await uniqueResolveRemaining();
        const alreadyResolved = Math.max(0, resolveTotal - remainingBefore);

        const outcomes = await resolveExportIds(uniqueIds, {
          shouldStop: async () =>
            (await jobs.getJobById(get, job.id))?.status === 'cancelled',
          onProgress: async ({ done }) => {
            const resolved = alreadyResolved + done;
            const counts = await importBatchRepo.countItemsByState(all, batchId);
            const enqueued = counts.enqueued + counts.skipped;
            const progress =
              resolveTotal > 0 ? Math.min(49, Math.round((resolved / resolveTotal) * 50)) : 0;
            await jobs.updateJobStatus(
              run,
              job.id,
              progress,
              'downloading',
              `Resolved ${resolved}/${resolveTotal} unique ids; enqueued ${enqueued}/${totalItems} URLs...`,
            );
          },
        });

        const cancelledAfterResolve = (await jobs.getJobById(get, job.id))?.status === 'cancelled';
        if (cancelledAfterResolve) {
          await importBatchRepo.updateBatchStatus(run, batchId, 'cancelled');
          await importBatchRepo.markPendingItemsSkipped(run, batchId);
          return;
        }

        const itemsForIds = await importBatchRepo.listPendingResolveItemsByVideoIds(
          all,
          batchId,
          uniqueIds,
        );
        for (const item of itemsForIds) {
          const outcome = outcomes.get(String(item.video_id));
          if (outcome?.ok && outcome.canonicalUrl) {
            await importBatchRepo.markItemResolved(run, item.id, outcome.canonicalUrl);
          } else {
            const detail = formatResolveFailure(outcome);
            await importBatchRepo.markItemResolveFailed(
              run,
              item.id,
              `Resolve error: ${detail}`,
            );
          }
        }

        const remainingAfter = await uniqueResolveRemaining();
        const resolvedNow = Math.max(0, resolveTotal - remainingAfter);
        const counts = await importBatchRepo.countItemsByState(all, batchId);
        const enqueued = counts.enqueued + counts.skipped;
        const progress =
          resolveTotal > 0 ? Math.min(49, Math.round((resolvedNow / resolveTotal) * 50)) : 0;
        await jobs.updateJobStatus(
          run,
          job.id,
          progress,
          'downloading',
          `Resolved ${resolvedNow}/${resolveTotal} unique ids; enqueued ${enqueued}/${totalItems} URLs...`,
        );
        continue;
      }

      const pending = await importBatchRepo.listPendingItems(all, batchId, IMPORT_CHUNK_SIZE);
      if (!pending.length) break;

      for (const item of pending) {
        const queued = await jobs.enqueueJob(run, get, item.url, item.type, {
          source: 'import',
          downloadPolicy,
          importBatchId: batchId,
        });
        let state = 'enqueued';
        if (!queued.created && !queued.requeued) state = 'skipped';
        await importBatchRepo.markItemState(run, item.id, state, queued.id);
      }

      const counts = await importBatchRepo.countItemsByState(all, batchId);
      const done = counts.enqueued + counts.skipped + counts.invalid;
      const progress =
        totalItems > 0 ? Math.min(99, Math.round(50 + (done / totalItems) * 50)) : 100;
      const statusLine = `Enqueued ${counts.enqueued + counts.skipped} / ${totalItems} URLs (${counts.pending} remaining)...`;
      await jobs.updateJobStatus(run, job.id, progress, 'downloading', statusLine);
    }

    const finalCounts = await importBatchRepo.countItemsByState(all, batchId);
    const resolveFailed = finalCounts.invalid;
    const summaryParts = [
      `Import complete. Enqueued ${finalCounts.enqueued}, skipped ${finalCounts.skipped} duplicate or active jobs.`,
    ];
    if (resolveFailed) {
      summaryParts.push(`${resolveFailed} unresolved or invalid.`);
    }
    await importBatchRepo.updateBatchStatus(run, batchId, 'completed');
    await jobs.updateJobStatus(run, job.id, 100, 'completed', summaryParts.join(' '));
  };

  const processMedia = async (job) => {
    const post = await acquisition.downloadPost(
      job.url,
      (progress, statusText) =>
        jobs.updateJobStatus(
          run,
          job.id,
          progress,
          'downloading',
          statusText,
        ),
      {
        onProcess: (proc) => activeProcesses.set(job.id, proc),
        mediaKind: job.media_kind || undefined,
        provider: job.provider || undefined,
        policy: readStoredPolicy(job.download_policy),
        isCancelled: async () =>
          (await jobs.getJobById(get, job.id))?.status === 'cancelled',
      },
    );
    // Record which profile source shows this post. Manual downloads belong to
    // the post's own profile, which is also where their files are stored.
    if (post?.id) {
      await linkPostSource(run, {
        postId: post.id,
        channelId: job.channel_id || post.channel_id,
        source: job.source || 'profile',
      });
    }
    const latest = await jobs.getJobById(get, job.id);
    if (latest?.status !== 'cancelled') {
      const completionNote = formatJobCompletionStatus(post);
      await jobs.updateJobStatus(
        run,
        job.id,
        100,
        'completed',
        completionNote || '',
      );
    }
  };
  const processJob = async (job) => {
    if (job.type === 'channel') return processChannel(job);
    if (job.type === 'post') return processMedia(job);
    if (job.type === 'import') return processImport(job);
    throw new ApiError(
      400,
      'INVALID_JOB_TYPE',
      `Unsupported job type: ${job.type}`,
    );
  };

  async function process() {
    if (isProcessing || isPaused) return;
    clearRetryTimer();
    isProcessing = true;

    try {
      while (!isPaused) {
        const job = await jobs.getNextPendingJob(get);
        if (!job) break;
        logger.info('queue processing job', {
          job_id: job.id,
          url: job.url,
          type: job.type,
        });
        await jobs.incrementAttempt(run, job.id);
        const freshJob = await jobs.getJobById(get, job.id);
        await jobs.updateJobStatus(
          run,
          job.id,
          0,
          'downloading',
          `Started ${jobTypeLabel(job)} job.`,
        );

        try {
          await processJob(job);
        } catch (error) {
          const latest = await jobs.getJobById(get, job.id);
          if (latest?.status === 'cancelled') {
            logger.info('queue job cancelled', { job_id: job.id });
            continue;
          }
          const errorClass = jobs.classifyError(error);
          const attemptCount = freshJob.attempt_count || 1;
          const maxAttempts = freshJob.max_attempts || 3;
          logger.error('queue job failed', {
            job_id: job.id,
            error,
            error_class: errorClass,
            attempt_count: attemptCount,
          });
          if (jobs.isRetryable(errorClass) && attemptCount < maxAttempts) {
            await jobs.scheduleRetry(
              run,
              job.id,
              error.message || 'Unknown error occurred.',
              errorClass,
              attemptCount,
            );
          } else {
            await jobs.markJobFailed(
              run,
              job.id,
              errorClass,
              error.message,
            );
          }
        } finally {
          activeProcesses.delete(job.id);
        }
      }
    } catch (error) {
      logger.error('queue main loop failed', { error });
    } finally {
      isProcessing = false;
      if (!isPaused) {
        if (await jobs.getDueJob(get)) {
          void process();
        } else {
          await scheduleNextRun();
        }
      }
    }
  }

  return Object.freeze({
    enqueue,
    recoverInterrupted,
    pause,
    resume,
    state,
    summary,
    list,
    logs,
    cancel,
    retry,
    remove,
    clearCompleted,
    process,
  });
};
