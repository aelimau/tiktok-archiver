import { parseBulkUrlList, IMPORT_BATCH_MAX } from './bulk-url-import.js';
import { ApiError } from './validation.js';
import * as importBatches from './repositories/import-batch-repository.js';
export const importBatchJobUrl = (batchId) => `import://batch/${batchId}`;

/**
 * @param {{ run: Function, get: Function }} database
 * @param {string} text
 * @param {{ policyJson: string | null, label?: string | null, stats?: object, errors?: object[] }} options
 */
export const createBatchFromText = async (database, text, options) => {
  const parsed = parseBulkUrlList(text, { maxUniqueUrls: IMPORT_BATCH_MAX });
  const statsJson = JSON.stringify({
    ...parsed.stats,
    invalid: parsed.errors.length,
    previewErrors: parsed.errors,
  });

  const { id: batchId } = await importBatches.insertBatch(database.run, {
    policyJson: options.policyJson,
    label: options.label ?? null,
    statsJson,
  });

  if (parsed.targets.length) {
    await importBatches.insertBatchItems(database.run, batchId, parsed.targets);
  }

  return { batchId, parsed };
};

/**
 * @param {import('./download-queue.js').DownloadQueue} downloadQueue
 * @param {{ run: Function, get: Function }} database
 * @param {string} text
 * @param {{ policyJson: string | null, label?: string | null }} options
 */
export const submitImportBatch = async (downloadQueue, database, text, options) => {
  const { batchId, parsed } = await createBatchFromText(database, text, options);

  if (!parsed.targets.length) {
    await importBatches.updateBatchStatus(database.run, batchId, 'completed');
    return {
      batch: { id: batchId, total: 0, invalid: parsed.errors.length },
      importJob: null,
      errors: parsed.errors,
      policy: options.resolvedPolicy,
    };
  }

  const importJob = await downloadQueue.enqueue(importBatchJobUrl(batchId), 'import', {
    importBatchId: batchId,
    downloadPolicy: options.policyJson,
    maxAttempts: 1,
  });
  await importBatches.setBatchImportJobId(database.run, batchId, importJob.id);
  await importBatches.updateBatchStatus(database.run, batchId, 'processing');

  return {
    batch: { id: batchId, total: parsed.targets.length, invalid: parsed.errors.length },
    importJob: { id: importJob.id, status: importJob.status },
    errors: parsed.errors,
    policy: options.resolvedPolicy,
  };
};

/**
 * @param {{ all: Function, get: Function }} database
 * @param {number} batchId
 */
export const getBatchStatus = async (database, batchId) => {
  const batch = await importBatches.getBatchById(database.get, batchId);
  if (!batch) {
    throw new ApiError(404, 'NOT_FOUND', 'Import batch not found');
  }
  const counts = await importBatches.countItemsByState(database.all, batchId);
  const total = await importBatches.countBatchItems(database.all, batchId);
  let stats = null;
  if (batch.stats_json) {
    try {
      stats = JSON.parse(batch.stats_json);
    } catch {
      stats = null;
    }
  }
  return {
    id: batch.id,
    status: batch.status,
    label: batch.label,
    total,
    importJobId: batch.import_job_id,
    enqueued: counts.enqueued,
    skipped: counts.skipped,
    pending: counts.pending,
    pendingResolve: counts.pending_resolve,
    invalid: counts.invalid || stats?.invalid || 0,
    createdAt: batch.created_at,
    errorMessage: batch.error_message,
  };
};

export const cancelImportBatch = async (database, batchId) => {
  await importBatches.updateBatchStatus(database.run, batchId, 'cancelled');
  await importBatches.markPendingItemsSkipped(database.run, batchId);
};