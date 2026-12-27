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
  parseBulkUrlList,
  resolveBulkInputText,
} from './bulk-url-import.js';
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
app.use(express.json({ limit: '2mb' }));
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

const handleBulkInput = (body) => {
  const text = resolveBulkInputText(body);
  if (!text.trim()) {
    throw new ApiError(400, 'INVALID_BODY', 'text or urls is required');
  }
  return parseBulkUrlList(text);
};

app.post(
  '/api/download-bulk/preview',
  asyncRoute(async (req, res) => {
    const parsed = handleBulkInput(req.body);
    res.json({
      targets: parsed.targets,
      errors: parsed.errors,
      counts: parsed.counts,
      stats: parsed.stats,
    });
  }),
);

app.post(
  '/api/download-bulk',
  asyncRoute(async (req, res) => {
    const parsed = handleBulkInput(req.body);
    if (!parsed.targets.length) {
      throw new ApiError(
        400,
        'NO_URLS',
        parsed.errors.length
          ? 'No valid URLs to queue; fix export or invalid links and try again'
          : 'No URLs found in text',
      );
    }
    const suppliedPolicy = parseDownloadPolicy(req.body?.policy, defaultProviders.supportsKind);
    const policy = resolveDownloadPolicy(suppliedPolicy);
    const serializedPolicy = suppliedPolicy ? serializeDownloadPolicy(policy) : null;
    const { results, summary } = await enqueueBulkTargets(
      downloadQueue,
      parsed.targets,
      { downloadPolicy: serializedPolicy },
    );
    const status = summary.queued > 0 ? 201 : 200;
    res.status(status).json({
      message: 'Bulk download batch processed',
      policy,
      summary: { ...summary, invalid: parsed.errors.length },
      results,
      errors: parsed.errors,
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
