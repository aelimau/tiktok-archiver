/**
 * Import batch tables — URL lists expanded into post/channel jobs by an import worker job.
 */

const ITEM_STATES = new Set(['pending', 'enqueued', 'skipped', 'invalid']);

/**
 * @param {Function} dbRun
 * @param {{ policyJson: string | null, label: string | null, statsJson: string | null }} batch
 */
export const insertBatch = async (dbRun, batch) => {
  const createdAt = new Date().toISOString();
  const result = await dbRun(
    `INSERT INTO import_batches (status, policy_json, label, created_at, stats_json)
     VALUES ('pending', ?, ?, ?, ?)`,
    [batch.policyJson, batch.label, createdAt, batch.statsJson],
  );
  return { id: result.lastID, createdAt };
};

/**
 * @param {Function} dbRun
 * @param {number} batchId
 * @param {Array<{ url: string, type: string, line: number }>} targets
 */
export const insertBatchItems = async (dbRun, batchId, targets) => {
  let ordinal = 0;
  for (const target of targets) {
    ordinal += 1;
    await dbRun(
      `INSERT INTO import_batch_items (batch_id, ordinal, url, type, line, state)
       VALUES (?, ?, ?, ?, ?, 'pending')`,
      [batchId, ordinal, target.url, target.type, target.line ?? null],
    );
  }
};

/**
 * @param {Function} dbGet
 * @param {number} batchId
 */
export const getBatchById = (dbGet, batchId) =>
  dbGet('SELECT * FROM import_batches WHERE id = ?', [batchId]).then((row) => row || null);

export const setBatchImportJobId = (dbRun, batchId, importJobId) =>
  dbRun('UPDATE import_batches SET import_job_id = ? WHERE id = ?', [importJobId, batchId]);

export const updateBatchStatus = (dbRun, batchId, status, { errorMessage = null } = {}) =>
  dbRun(
    'UPDATE import_batches SET status = ?, error_message = COALESCE(?, error_message) WHERE id = ?',
    [status, errorMessage, batchId],
  );

/**
 * @param {Function} dbAll
 * @param {number} batchId
 * @param {number} limit
 */
export const listPendingItems = (dbAll, batchId, limit) =>
  dbAll(
    `SELECT * FROM import_batch_items
     WHERE batch_id = ? AND state = 'pending'
     ORDER BY ordinal ASC
     LIMIT ?`,
    [batchId, limit],
  );

export const markItemState = (dbRun, itemId, state, jobId = null) => {
  if (!ITEM_STATES.has(state)) {
    throw new Error(`Invalid import item state: ${state}`);
  }
  return dbRun(
    'UPDATE import_batch_items SET state = ?, job_id = COALESCE(?, job_id) WHERE id = ?',
    [state, jobId, itemId],
  );
};

export const markPendingItemsSkipped = (dbRun, batchId) =>
  dbRun(
    `UPDATE import_batch_items SET state = 'skipped' WHERE batch_id = ? AND state = 'pending'`,
    [batchId],
  );

/**
 * @param {Function} dbAll
 * @param {number} batchId
 */
export const countItemsByState = async (dbAll, batchId) => {
  const rows = await dbAll(
    `SELECT state, COUNT(*) AS count FROM import_batch_items WHERE batch_id = ? GROUP BY state`,
    [batchId],
  );
  const counts = { pending: 0, enqueued: 0, skipped: 0, invalid: 0 };
  for (const row of rows) {
    if (counts[row.state] !== undefined) counts[row.state] = row.count;
  }
  return counts;
};

export const countBatchItems = (dbAll, batchId) =>
  dbAll('SELECT COUNT(*) AS total FROM import_batch_items WHERE batch_id = ?', [batchId]).then(
    (rows) => rows[0]?.total || 0,
  );