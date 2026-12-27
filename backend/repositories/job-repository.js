/**
 * Job repository — all SQL queries for download_jobs and download_job_logs tables.
 * Each function accepts database helpers (dbRun, dbGet, dbAll) for dependency injection.
 */

const JOB_TYPES = new Set(['channel', 'post', 'import']);
const TERMINAL_STATUSES = ['completed', 'failed', 'cancelled'];
const ACTIVE_STATUSES = ['pending', 'downloading'];
const LOG_CAP = 200000;
// Explicit gallery-dl jobs predate provider policies: gallery-dl only, no fallback.
const LEGACY_GALLERY_DL_POLICY = JSON.stringify({
  video: { provider: 'gallery-dl', fallback: false },
  photo: { provider: 'gallery-dl', fallback: false },
});

/**
 * Validate that a job type is supported.
 * @param {string} type
 * @throws {Error}
 */
const validateJobType = (type) => {
  if (!JOB_TYPES.has(type)) {
    const error = new Error(`Unsupported job type: ${type}`);
    error.statusCode = 400;
    error.code = 'INVALID_JOB_TYPE';
    throw error;
  }
};

/**
 * Append a log entry to the download_job_logs table and update the job's log_output.
 * @param {Function} dbRun
 * @param {number} jobId
 * @param {string} time
 * @param {string} level
 * @param {string} message
 */
const appendLog = (dbRun, jobId, time, level, message) =>
  dbRun(
    'INSERT INTO download_job_logs (job_id, created_at, level, message) VALUES (?, ?, ?, ?)',
    [jobId, time, level, message],
  );

/**
 * Update a job's status with progress, log output, and optional error.
 * @param {Function} dbRun
 * @param {number} jobId
 * @param {number} progress
 * @param {string} status
 * @param {string} [statusText='']
 * @param {string|null} [errorMsg=null]
 */
export const updateJobStatus = async (
  dbRun,
  jobId,
  progress,
  status,
  statusText = '',
  errorMsg = null,
) => {
  const time = new Date().toISOString();
  const logText = statusText || (errorMsg ? `ERROR: ${errorMsg}` : '');

  if (logText) {
    await appendLog(
      dbRun,
      jobId,
      time,
      status === 'failed' ? 'error' : 'info',
      logText,
    );
  }

  if (status === 'downloading') {
    await dbRun(
      `UPDATE download_jobs
       SET progress = ?, status = ?, log_output = substr(log_output || ?, -?), started_at = COALESCE(started_at, ?),
           status_message = CASE WHEN ? != '' THEN ? ELSE status_message END
       WHERE id = ?`,
      [progress, status, `[${time}] ${statusText}\n`, LOG_CAP, time, statusText, statusText, jobId],
    );
  } else if (status === 'completed') {
    const completionLine = statusText || 'Job completed successfully.';
    await dbRun(
      `UPDATE download_jobs
       SET progress = 100, status = ?, log_output = substr(log_output || ?, -?), completed_at = ?, next_attempt_at = NULL, status_message = ?
       WHERE id = ?`,
      [
        status,
        `[${time}] ${completionLine}\n`,
        LOG_CAP,
        time,
        statusText || null,
        jobId,
      ],
    );
  } else if (status === 'failed') {
    await dbRun(
      `UPDATE download_jobs
       SET status = ?, log_output = substr(log_output || ?, -?), error_message = ?, completed_at = ?
       WHERE id = ?`,
      [
        status,
        `[${time}] ERROR: ${errorMsg}\n`,
        LOG_CAP,
        errorMsg,
        time,
        jobId,
      ],
    );
  } else if (status === 'cancelled') {
    await dbRun(
      `UPDATE download_jobs
       SET status = ?, log_output = substr(log_output || ?, -?), error_message = ?, completed_at = ?, cancelled_at = ?
       WHERE id = ?`,
      [
        status,
        `[${time}] CANCELLED: ${statusText || 'Job cancelled'}\n`,
        LOG_CAP,
        statusText || 'Job cancelled',
        time,
        time,
        jobId,
      ],
    );
  } else {
    await dbRun(
      `UPDATE download_jobs SET status = ?, progress = ? WHERE id = ?`,
      [status, progress, jobId],
    );
  }
};

/**
 * Enqueue a new download job.
 * @param {Function} dbRun
 * @param {Function} dbGet
 * @param {string} url
 * @param {string} type
 * @param {Object} [options={}]
 * @param {number} [options.maxAttempts=3]
 * @param {string} [options.channelId] - monitored profile the job's files are archived under
 * @param {string} [options.source] - 'profile' or 'likes'
 * @param {string} [options.mediaKind] - 'video' or 'slideshow', detected during the scan
 * @param {string|null} [options.downloadPolicy] - serialized provider policy
 * @param {string|null} [options.provider] - monitored source provider: auto, musicaldown, yt-dlp or gallery-dl
 * @param {number|null} [options.importBatchId] - parent import batch when type is import
 * @returns {Promise<Object>} Job result with id, url, type, status
 */
export const enqueueJob = async (dbRun, dbGet, url, type, options = {}) => {
  validateJobType(type);

  const time = new Date().toISOString();
  const context = [
    options.channelId || null,
    options.source || null,
    options.mediaKind || null,
    options.provider || null,
  ];
  const downloadPolicy = options.downloadPolicy || null;
  const importBatchId = options.importBatchId ?? null;
  try {
    const result = await dbRun(
      `INSERT INTO download_jobs (url, type, status, created_at, max_attempts, channel_id, source, media_kind, provider, download_policy, import_batch_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        url,
        type,
        'pending',
        time,
        options.maxAttempts || 3,
        ...context,
        downloadPolicy,
        importBatchId,
      ],
    );
    return {
      id: result.lastID,
      url,
      type,
      status: 'pending',
      created: true,
      requeued: false,
    };
  } catch (err) {
    if (err.message.includes('UNIQUE constraint failed')) {
      const existingJob = await dbGet(
        'SELECT * FROM download_jobs WHERE url = ?',
        [url],
      );
      if (existingJob && TERMINAL_STATUSES.includes(existingJob.status)) {
        await dbRun(
          `UPDATE download_jobs
           SET type = ?, status = 'pending', progress = 0, log_output = '', error_message = NULL,
               created_at = ?, started_at = NULL, completed_at = NULL, attempt_count = 0,
               next_attempt_at = NULL, last_error_class = NULL, cancelled_at = NULL,
               channel_id = COALESCE(?, channel_id), source = COALESCE(?, source),
               media_kind = COALESCE(?, media_kind), provider = COALESCE(?, provider),
               download_policy = COALESCE(?, download_policy),
               import_batch_id = COALESCE(?, import_batch_id)
           WHERE id = ?`,
          [type, time, ...context, downloadPolicy, importBatchId, existingJob.id],
        );
        return {
          id: existingJob.id,
          url,
          type,
          status: 'pending',
          created: false,
          requeued: true,
          previousStatus: existingJob.status,
        };
      }
      if (existingJob) {
        return {
          id: existingJob.id,
          url,
          type: existingJob.type,
          status: existingJob.status,
          created: false,
          requeued: false,
        };
      }
      throw err;
    }
    throw err;
  }
};

/**
 * Get the next pending job (by priority and scheduled time).
 * @param {Function} dbGet
 * @returns {Promise<Object|null>}
 */
export const getNextPendingJob = (dbGet) =>
  dbGet(
    `SELECT * FROM download_jobs
     WHERE status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
     ORDER BY id ASC LIMIT 1`,
    [new Date().toISOString()],
  );

/**
 * Update a job with arbitrary fields.
 * @param {Function} dbRun
 * @param {number} id
 * @param {Object} fields - Key-value pairs to set
 * @returns {Promise<void>}
 */
export const updateJob = (dbRun, id, fields) => {
  const entries = Object.entries(fields);
  if (entries.length === 0) return Promise.resolve();
  const setClauses = entries.map(([key]) => `${key} = ?`).join(', ');
  const values = entries.map(([, value]) => value);
  return dbRun(`UPDATE download_jobs SET ${setClauses} WHERE id = ?`, [
    ...values,
    id,
  ]);
};

/**
 * Count rows matching a FROM/WHERE fragment.
 * @param {Function} dbAll
 * @param {string} fromWhere
 * @param {Array} params
 * @returns {Promise<number>}
 */
const countJobs = (dbAll, fromWhere, params) =>
  dbAll(`SELECT COUNT(*) AS total ${fromWhere}`, params).then(
    (rows) => rows[0]?.total || 0,
  );

/**
 * List one page each of active and history jobs with optional filtering.
 * `query.activeOffset` / `query.historyOffset` and `query.limit` page the results;
 * totals are returned so the UI can render page controls.
 * @param {Function} dbAll
 * @param {Object} [query={}]
 * @returns {Promise<{active: Array, activeTotal: number, history: Array, historyTotal: number}>}
 */
export const listJobs = async (dbAll, query = {}) => {
  const limit = query.limit || 25;
  const activeOffset = query.activeOffset || 0;
  const historyOffset = query.historyOffset || 0;

  const historyWhere = ["status IN ('completed', 'failed', 'cancelled')"];
  const historyParams = [];
  const activeWhere = ["status IN ('pending', 'downloading')"];
  const activeParams = [];

  if (query.status && ACTIVE_STATUSES.includes(query.status)) {
    activeWhere.splice(0, activeWhere.length, 'status = ?');
    activeParams.push(query.status);
  } else if (query.status) {
    historyWhere.push('status = ?');
    historyParams.push(query.status);
  }

  if (query.type) {
    historyWhere.push('type = ?');
    historyParams.push(query.type);
    activeWhere.push('type = ?');
    activeParams.push(query.type);
  }

  const activeFrom = `FROM download_jobs WHERE ${activeWhere.join(' AND ')}`;
  const historyFrom = `FROM download_jobs WHERE ${historyWhere.join(' AND ')}`;

  const activeFields = [
    'id',
    'url',
    'type',
    'source',
    'status',
    'progress',
    'error_message',
    'created_at',
    'started_at',
    'completed_at',
    'attempt_count',
    'max_attempts',
    'next_attempt_at',
    'last_error_class',
    'status_message',
  ].join(', ');

  const historyFields = activeFields;

  const [active, activeTotal, history, historyTotal] = await Promise.all([
    dbAll(
      `SELECT ${activeFields} ${activeFrom}
       ORDER BY CASE status WHEN 'downloading' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, id ASC
       LIMIT ? OFFSET ?`,
      [...activeParams, limit, activeOffset],
    ),
    countJobs(dbAll, activeFrom, activeParams),
    dbAll(
      `SELECT ${historyFields} ${historyFrom}
       ORDER BY completed_at DESC, id DESC
       LIMIT ? OFFSET ?`,
      [...historyParams, limit, historyOffset],
    ),
    countJobs(dbAll, historyFrom, historyParams),
  ]);

  return { active, activeTotal, history, historyTotal };
};

/**
 * Get a single job by ID.
 * @param {Function} dbGet
 * @param {number} id
 * @returns {Promise<Object|null>}
 */
export const getJobById = (dbGet, id) =>
  dbGet('SELECT * FROM download_jobs WHERE id = ?', [id]).then(
    (row) => row || null,
  );

/**
 * Get logs and error for a job by ID.
 * @param {Function} dbAll
 * @param {Function} dbGet
 * @param {number} id
 * @returns {Promise<{logs: string, error: string|null, status: string}>}
 */
export const getJobLogs = async (dbAll, dbGet, id) => {
  const job = await dbGet(
    'SELECT log_output, error_message, status FROM download_jobs WHERE id = ?',
    [id],
  );
  if (!job) {
    const error = new Error('Job not found');
    error.statusCode = 404;
    error.code = 'NOT_FOUND';
    throw error;
  }

  const rows = await dbAll(
    'SELECT created_at, level, message FROM download_job_logs WHERE job_id = ? ORDER BY id DESC LIMIT 250',
    [id],
  );

  return {
    logs:
      rows
        .reverse()
        .map((row) => `[${row.created_at}] ${row.message}`)
        .join('\n') ||
      job.log_output ||
      '',
    error: job.error_message,
    status: job.status,
  };
};

/**
 * Cancel an active job.
 * @param {Function} dbGet
 * @param {Function} dbRun
 * @param {number} id
 * @returns {Promise<Object>} The job before cancellation
 */
export const cancelJob = async (dbGet, dbRun, id) => {
  const job = await dbGet('SELECT * FROM download_jobs WHERE id = ?', [id]);
  if (!job) {
    const error = new Error('Job not found');
    error.statusCode = 404;
    error.code = 'NOT_FOUND';
    throw error;
  }
  if (TERMINAL_STATUSES.includes(job.status)) {
    const error = new Error('Job is already finished');
    error.statusCode = 409;
    error.code = 'JOB_NOT_ACTIVE';
    throw error;
  }
  return job;
};

/**
 * Retry a failed/cancelled job, optionally with a different provider policy.
 * A chosen policy replaces the job's monitored source provider, because acquisition
 * uses the source provider over the stored policy when both are set.
 * @param {Function} dbRun
 * @param {number} id
 * @param {string|null} [downloadPolicy] - serialized policy; null keeps the current policy and provider
 * @returns {Promise<void>}
 */
export const retryJob = (dbRun, id, downloadPolicy = null) =>
  dbRun(
    `UPDATE download_jobs
     SET status = 'pending', progress = 0, error_message = NULL, completed_at = NULL,
         next_attempt_at = NULL, last_error_class = NULL, cancelled_at = NULL,
         download_policy = COALESCE(?, download_policy),
         provider = CASE WHEN ? IS NULL THEN provider ELSE NULL END
     WHERE id = ?`,
    [downloadPolicy, downloadPolicy, id],
  );

/**
 * Turn legacy explicit gallery-dl jobs into post jobs with a gallery-dl policy.
 * Idempotent: once no gallery-dl rows remain, it changes nothing.
 * @param {Function} dbRun
 * @returns {Promise<{changes: number}>}
 */
export const migrateGalleryDlJobs = (dbRun) =>
  dbRun(
    `UPDATE download_jobs
     SET type = 'post', download_policy = COALESCE(download_policy, ?)
     WHERE type = 'gallery-dl'`,
    [LEGACY_GALLERY_DL_POLICY],
  );

/**
 * Delete a job (if not currently downloading).
 * @param {Function} dbRun
 * @param {number} id
 * @returns {Promise<number>} changes count (0 if job was active)
 */
export const deleteJob = async (dbRun, id) => {
  await dbRun('DELETE FROM download_job_logs WHERE job_id = ?', [id]);
  const result = await dbRun(
    "DELETE FROM download_jobs WHERE id = ? AND status != 'downloading'",
    [id],
  );
  return result.changes || 0;
};

/**
 * Clear all completed and cancelled jobs.
 * @param {Function} dbRun
 * @returns {Promise<{changes: number}>}
 */
export const clearCompletedJobs = async (dbRun) => {
  await dbRun(
    `DELETE FROM download_job_logs
     WHERE job_id IN (SELECT id FROM download_jobs WHERE status IN ('completed', 'cancelled'))`,
  );
  return dbRun(
    "DELETE FROM download_jobs WHERE status IN ('completed', 'cancelled')",
  );
};

/**
 * Recover jobs that were interrupted (status 'downloading' on startup).
 * @param {Function} dbAll
 * @param {Function} dbRun
 * @returns {Promise<number>} Number of recovered jobs
 */
export const recoverInterruptedJobs = async (dbAll, dbRun) => {
  const jobs = await dbAll(
    "SELECT id, type FROM download_jobs WHERE status = 'downloading'",
  );
  const time = new Date().toISOString();
  for (const job of jobs) {
    await dbRun(
      `UPDATE download_jobs
       SET status = 'pending', progress = 0, next_attempt_at = NULL, started_at = NULL,
           log_output = substr(log_output || ?, -?)
       WHERE id = ?`,
      [
        `[${time}] Recovered interrupted ${job.type} job after server restart.\n`,
        LOG_CAP,
        job.id,
      ],
    );
    await appendLog(
      dbRun,
      job.id,
      time,
      'warn',
      `Recovered interrupted ${job.type} job after server restart.`,
    );
  }
  return jobs.length;
};

/**
 * Get queue summary counts.
 * @param {Function} dbAll
 * @returns {Promise<Object>}
 */
export const getQueueSummary = async (dbAll) => {
  const rows = await dbAll(
    'SELECT status, COUNT(*) as count FROM download_jobs GROUP BY status',
  );

  const counts = {
    pending: 0,
    downloading: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
  };
  for (const row of rows) {
    if (counts[row.status] !== undefined) {
      counts[row.status] = row.count;
    }
  }

  return {
    counts,
    activeCount: counts.pending + counts.downloading,
    totalCount: Object.values(counts).reduce(
      (total, count) => total + count,
      0,
    ),
    problemCount: counts.failed,
  };
};

/**
 * Check if there's a pending job due to run.
 * @param {Function} dbGet
 * @returns {Promise<Object|null>}
 */
export const getDueJob = (dbGet) =>
  dbGet(
    `SELECT id FROM download_jobs
     WHERE status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?) LIMIT 1`,
    [new Date().toISOString()],
  );

/**
 * Get the earliest delayed pending job so the queue can schedule a wake-up.
 * @param {Function} dbGet
 * @returns {Promise<Object|null>}
 */
export const getNextScheduledJob = (dbGet) =>
  dbGet(
    `SELECT id, next_attempt_at FROM download_jobs
     WHERE status = 'pending' AND next_attempt_at IS NOT NULL
     ORDER BY next_attempt_at ASC LIMIT 1`,
  );

/**
 * Increment the attempt count for a job.
 * @param {Function} dbRun
 * @param {number} id
 * @returns {Promise<void>}
 */
export const incrementAttempt = (dbRun, id) =>
  dbRun(
    'UPDATE download_jobs SET attempt_count = COALESCE(attempt_count, 0) + 1 WHERE id = ?',
    [id],
  );

/**
 * Schedule a retry with backoff.
 * @param {Function} dbRun
 * @param {number} jobId
 * @param {string} errorMessage
 * @param {string} errorClass
 * @param {number} attemptCount
 * @returns {Promise<void>}
 */
export const scheduleRetry = async (
  dbRun,
  jobId,
  errorMessage,
  errorClass,
  attemptCount,
) => {
  const backoffSeconds = Math.min(
    15 * 2 ** Math.max(0, attemptCount - 1),
    15 * 60,
  );
  const retryAt = new Date(Date.now() + backoffSeconds * 1000).toISOString();
  const time = new Date().toISOString();

  await dbRun(
    `UPDATE download_jobs
     SET status = 'pending', progress = 0, error_message = ?, next_attempt_at = ?,
         last_error_class = ?, log_output = substr(log_output || ?, -?)
     WHERE id = ?`,
    [
      errorMessage,
      retryAt,
      errorClass,
      `[${time}] ERROR: ${errorMessage}\nRetrying at ${retryAt}.\n`,
      LOG_CAP,
      jobId,
    ],
  );
  await appendLog(
    dbRun,
    jobId,
    time,
    'warn',
    `Retry scheduled at ${retryAt} after ${errorClass} failure.`,
  );
};

/**
 * Mark a job as failed (non-retryable).
 * @param {Function} dbRun
 * @param {number} jobId
 * @param {string} errorClass
 * @param {string} errorMessage
 * @returns {Promise<void>}
 */
export const markJobFailed = async (dbRun, jobId, errorClass, errorMessage) => {
  await dbRun('UPDATE download_jobs SET last_error_class = ? WHERE id = ?', [
    errorClass,
    jobId,
  ]);
  await updateJobStatus(
    dbRun,
    jobId,
    0,
    'failed',
    '',
    errorMessage || 'Unknown error occurred.',
  );
};

/**
 * Classify acquisition failures for queue retry policy.
 * @param {Error} error
 * @returns {string}
 */
export const classifyError = (error) => {
  const message = error?.message || '';
  if (/cancelled|canceled/i.test(message)) return 'cancelled';
  if (/invalid|unsupported|validation|must include|only tiktok/i.test(message))
    return 'validation';
  if (/account is private|HTTP Error 404|not found|unavailable/i.test(message))
    return 'unavailable';
  if (/rate|429|too many requests/i.test(message)) return 'rate_limit';
  if (/timed out|timeout|network|ECONN|ENOTFOUND|ETIMEDOUT/i.test(message))
    return 'network';
  return 'tool';
};

/**
 * Check if an error class is retryable.
 * @param {string} errorClass
 * @returns {boolean}
 */
export const isRetryable = (errorClass) =>
  !['validation', 'cancelled', 'unavailable'].includes(errorClass);
