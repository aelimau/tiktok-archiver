import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { createDownloadQueue } from './download-queue.js';
import { scanProfile } from './downloader.js';
import { createAcquisition } from './acquisition.js';
import { createMonitoredProfiles } from './channels.js';
import { resolveDownloadPolicy, serializeDownloadPolicy } from './download-policy.js';
import { detectUrlType } from './identity.js';
import {
  enqueueBulkTargets,
  IMPORT_BATCH_MAX,
  parseBulkUrlList,
  resolveBulkInputText,
  SYNC_BULK_MAX,
} from './bulk-url-import.js';
import { getBatchStatus, submitImportBatch } from './import-batch.js';
import { previewExportImport, submitExportImport } from './tiktok-export-import.js';
import { createDefaultExportResolver } from './tiktok-export-resolver.js';
import { getSystemStatus } from './status.js';
import { defaultProviders } from './providers/index.js';
import {
  ApiError,
  parseDownloadPolicy,
  requireBodyString,
} from './validation.js';
import { logger } from './logger.js';
import { asyncRoute } from './middleware/async-handler.js';
import { requestLogger } from './middleware/request-logger.js';
import { globalErrorHandler } from './middleware/error-handler.js';
import { createChannelRoutes } from './routes/channel-routes.js';
import { createPostRoutes } from './routes/post-routes.js';
import { createProviderRoutes } from './routes/provider-routes.js';
import { createQueueRoutes } from './routes/queue-routes.js';
import { cookiesStore } from './cookies-store.js';
import { createSystemRoutes } from './routes/system-routes.js';
import { createArchiveRoutes } from './routes/archive-routes.js';
import { createUserRoutes } from './routes/user-routes.js';
import { createUserDirectory } from './users.js';
import { database, initDb } from './database.js';
import { archiveCatalog } from './archive-runtime.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = process.env.PORT || 8080;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '../data');
const DOWNLOADS_DIR =
  process.env.DOWNLOADS_DIR || path.join(__dirname, '../downloads');
const FRONTEND_DIST_DIR = path.join(__dirname, '../frontend/dist');
const CHANNELS_FILE = path.join(DATA_DIR, 'channels.txt');
const startedAt = new Date().toISOString();

const app = express();
app.use(cors());
app.use(express.json({ limit: '8mb' }));
app.use(requestLogger);

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });

// TikTok handles may start with "." (e.g. @.tootired_4u), which yields dot-prefixed
// archive filenames. express.static defaults to dotfiles: "deny", so those requests
// fall through to the SPA and return HTML instead of the media bytes.
app.use('/media', express.static(DOWNLOADS_DIR, { dotfiles: 'allow' }));

const acquisition = createAcquisition({
  registry: defaultProviders,
  catalog: archiveCatalog,
  downloadsDir: DOWNLOADS_DIR,
});

const downloadQueue = createDownloadQueue({
  database,
  acquisition: {
    scanProfile,
    downloadPost: acquisition.downloadPost,
  },
});

const monitoredProfiles = createMonitoredProfiles({
  channelsFile: CHANNELS_FILE,
  queue: downloadQueue,
});
// Mount route modules
app.use(
  '/api/channels',
  createChannelRoutes(express.Router(), monitoredProfiles, downloadQueue),
);
app.use(
  '/api/users',
  createUserRoutes(express.Router(), createUserDirectory({ database })),
);
app.use(
  '/api/posts',
  createPostRoutes(express.Router(), archiveCatalog),
);
app.use(
  '/api/providers',
  createProviderRoutes(express.Router(), defaultProviders),
);
app.use(
  '/api/queue',
  createQueueRoutes(express.Router(), downloadQueue, defaultProviders),
);
app.use(
  '/api',
  createSystemRoutes(express.Router(), {
    getSystemStatus,
    queue: downloadQueue,
    monitorState: monitoredProfiles.monitorState,
    startedAt,
    dataDir: DATA_DIR,
    downloadsDir: DOWNLOADS_DIR,
    cookiesStore,
  }),
);
app.use(
  '/api/archive',
  createArchiveRoutes(express.Router(), archiveCatalog),
);

// Download URL endpoint
app.post(
  '/api/download-url',
  asyncRoute(async (req, res) => {
    const input = requireBodyString(req.body, 'url');
    const suppliedPolicy = parseDownloadPolicy(req.body?.policy, defaultProviders.supportsKind);
    const policy = resolveDownloadPolicy(suppliedPolicy);
    const target = (() => {
      try {
        return detectUrlType(input);
      } catch (error) {
        throw new ApiError(
          400,
          'INVALID_URL',
          error.message || 'URL is invalid',
        );
      }
    })();
    const job = await downloadQueue.enqueue(target.url, target.type, {
      downloadPolicy: suppliedPolicy ? serializeDownloadPolicy(policy) : null,
    });
    res.status(job.created ? 201 : 200).json({
      message: job.requeued
        ? 'URL requeued for download'
        : job.created
          ? 'URL added to download queue'
          : 'URL is already in the queue',
      type: target.type,
      policy,
      job,
    });
  }),
);

const handleBulkPreview = (body) => {
  const text = resolveBulkInputText(body);
  if (!text.trim()) {
    throw new ApiError(400, 'INVALID_BODY', 'text or urls is required');
  }
  return parseBulkUrlList(text, { maxUniqueUrls: IMPORT_BATCH_MAX });
};

app.post(
  '/api/download-bulk/preview',
  asyncRoute(async (req, res) => {
    const parsed = handleBulkPreview(req.body);
    res.json({
      targets: parsed.targets,
      errors: parsed.errors,
      counts: parsed.counts,
      stats: parsed.stats,
    });
  }),
);

const resolveBulkPolicy = (body) => {
  const suppliedPolicy = parseDownloadPolicy(body?.policy, defaultProviders.supportsKind);
  const policy = resolveDownloadPolicy(suppliedPolicy);
  const serializedPolicy = suppliedPolicy ? serializeDownloadPolicy(policy) : null;
  return { policy, serializedPolicy };
};

app.post(
  '/api/import-batches',
  asyncRoute(async (req, res) => {
    const text = resolveBulkInputText(req.body);
    if (!text.trim()) {
      throw new ApiError(400, 'INVALID_BODY', 'text or urls is required');
    }
    const { policy, serializedPolicy } = resolveBulkPolicy(req.body);
    const label =
      typeof req.body?.label === 'string' && req.body.label.trim()
        ? req.body.label.trim()
        : null;
    const result = await submitImportBatch(downloadQueue, database, text, {
      policyJson: serializedPolicy,
      label,
      resolvedPolicy: policy,
    });
    if (!result.batch.total) {
      throw new ApiError(
        400,
        'NO_URLS',
        result.errors.length
          ? 'No valid URLs to queue; fix export or invalid links and try again'
          : 'No URLs found in text',
      );
    }
    res.status(201).json(result);
  }),
);

app.post(
  '/api/export-import/preview',
  asyncRoute(async (req, res) => {
    res.json(
      await previewExportImport(req.body, {
        resolveVideoIds: createDefaultExportResolver(database),
      }),
    );
  }),
);

app.post(
  '/api/export-import/submit',
  asyncRoute(async (req, res) => {
    const { policy, serializedPolicy } = resolveBulkPolicy(req.body);
    const label =
      typeof req.body?.label === 'string' && req.body.label.trim()
        ? req.body.label.trim()
        : 'TikTok export';
    const result = await submitExportImport(downloadQueue, database, req.body, {
      policyJson: serializedPolicy,
      label,
      resolvedPolicy: policy,
    });
    if (!result.batch.total) {
      throw new ApiError(
        400,
        'NO_URLS',
        result.errors.length
          ? 'No valid export videos to queue; fix the file and try again'
          : 'No export videos found in file',
      );
    }
    res.status(201).json(result);
  }),
);

app.get(
  '/api/import-batches/:id',
  asyncRoute(async (req, res) => {
    const batchId = Number.parseInt(req.params.id, 10);
    if (!batchId || Number.isNaN(batchId)) {
      throw new ApiError(400, 'INVALID_ID', 'Batch id must be a number');
    }
    res.json(await getBatchStatus(database, batchId));
  }),
);

app.post(
  '/api/download-bulk',
  asyncRoute(async (req, res) => {
    const text = resolveBulkInputText(req.body);
    if (!text.trim()) {
      throw new ApiError(400, 'INVALID_BODY', 'text or urls is required');
    }
    const { policy, serializedPolicy } = resolveBulkPolicy(req.body);
    const sync =
      req.query.sync === '1' || req.query.sync === 'true' || req.body?.sync === true;

    if (sync) {
      const parsed = parseBulkUrlList(text, { maxUniqueUrls: SYNC_BULK_MAX });
      if (!parsed.targets.length) {
        throw new ApiError(
          400,
          'NO_URLS',
          parsed.errors.length
            ? 'No valid URLs to queue; fix export or invalid links and try again'
            : 'No URLs found in text',
        );
      }
      const { results, summary } = await enqueueBulkTargets(downloadQueue, parsed.targets, {
        downloadPolicy: serializedPolicy,
      });
      const status = summary.queued > 0 ? 201 : 200;
      res.status(status).json({
        message: 'Bulk download batch processed (sync)',
        policy,
        summary: { ...summary, invalid: parsed.errors.length },
        results,
        errors: parsed.errors,
      });
      return;
    }

    const result = await submitImportBatch(downloadQueue, database, text, {
      policyJson: serializedPolicy,
      resolvedPolicy: policy,
    });
    if (!result.batch.total) {
      throw new ApiError(
        400,
        'NO_URLS',
        result.errors.length
          ? 'No valid URLs to queue; fix export or invalid links and try again'
          : 'No URLs found in text',
      );
    }
    res.status(201).json({
      message: `Import batch #${result.batch.id} started`,
      policy: result.policy,
      batchId: result.batch.id,
      batch: result.batch,
      importJob: result.importJob,
      errors: result.errors,
    });
  }),
);

// Static frontend serving
if (fs.existsSync(FRONTEND_DIST_DIR)) {
  logger.info('serving frontend production assets', {
    path: FRONTEND_DIST_DIR,
  });
  app.use(express.static(FRONTEND_DIST_DIR));
  app.get('*', (req, res) => {
    res.sendFile(path.join(FRONTEND_DIST_DIR, 'index.html'));
  });
} else {
  logger.info('frontend dist missing; api-only mode');
}

// Global error handler
app.use(globalErrorHandler);

const startApp = async () => {
  await initDb();
  await monitoredProfiles.syncFromFile();
  await downloadQueue.recoverInterrupted();

  app.listen(PORT, '0.0.0.0', () => {
    logger.info('server started', {
      port: PORT,
      downloads_dir: DOWNLOADS_DIR,
      data_dir: DATA_DIR,
    });
  });

  // Only sources whose last finished scan is older than the interval are queued.
  monitoredProfiles
    .runMonitor()
    .catch((error) => logger.error('initial monitor failed', { error }));
  downloadQueue.process();
  monitoredProfiles.startMonitor();
};

startApp().catch((error) => {
  logger.error('fatal startup error', { error });
  process.exit(1);
});
