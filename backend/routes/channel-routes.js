import { asyncRoute } from '../middleware/async-handler.js';
import {
  ApiError,
  parsePageQuery,
  parseProviderBody,
  parseSourceParam,
  parseSourcesBody,
  requireBodyString,
} from '../validation.js';

/**
 * Channel routes.
 * @param {import('express').Router} router
 * @param {ReturnType<import('../channels.js').createMonitoredProfiles>} monitoredProfiles
 * @param {Object} queue
 */
export const createChannelRoutes = (router, monitoredProfiles, queue) => {
  router.get(
    '/',
    asyncRoute(async (req, res) => {
      // Without page or limit the full list is returned; the Archive profile filters use it.
      if (req.query.page === undefined && req.query.limit === undefined) {
        res.json(await monitoredProfiles.listChannels());
        return;
      }
      const { page, limit, offset } = parsePageQuery(req.query);
      const monitored = String(req.query.monitored || '') === '1';
      const result = await monitoredProfiles.listChannelPage({ monitored, limit, offset });
      res.json({ ...result, page, limit });
    }),
  );

  // Body: { url, sources?: ('profile'|'likes')[], provider?: 'auto'|'musicaldown'|'yt-dlp'|'gallery-dl' }.
  // Sources default to ['profile']; the provider applies to each listed source.
  router.post(
    '/',
    asyncRoute(async (req, res) => {
      const url = requireBodyString(req.body, 'url');
      const sources = parseSourcesBody(req.body?.sources);
      const provider = parseProviderBody(req.body?.provider);
      const channel = await monitoredProfiles.monitorProfile(url, sources, provider);
      const jobs = [];
      for (const source of channel.sources) {
        jobs.push(
          await queue.enqueue(source.url, 'channel', {
            source: source.source,
            channelId: channel.id,
          }),
        );
      }
      const anyCreated = jobs.some((job) => job.created || job.requeued);
      res.status(anyCreated ? 201 : 200).json({
        message: anyCreated
          ? 'Profile monitoring queued'
          : 'Profile is already queued',
        channelId: channel.id,
        sources: channel.sources.map((source) => source.source),
        jobs,
        job: jobs[0],
      });
    }),
  );

  // Body: { provider }. Posts this source queues from now on use the new provider.
  router.put(
    '/:id/sources/:source/provider',
    asyncRoute(async (req, res) => {
      const source = parseSourceParam(req.params.source);
      const provider = parseProviderBody(req.body?.provider);
      if (!provider) throw new ApiError(400, 'INVALID_BODY', 'provider is required');
      const saved = await monitoredProfiles.setSourceProvider(req.params.id, source, provider);
      res.json({
        message: `${source} provider saved for ${req.params.id}`,
        channelId: req.params.id,
        source,
        provider: saved.download_provider,
      });
    }),
  );

  // Body (optional): { provider }. Resumes monitoring and queues a scan.
  router.post(
    '/:id/sources/:source',
    asyncRoute(async (req, res) => {
      const source = parseSourceParam(req.params.source);
      const provider = parseProviderBody(req.body?.provider);
      const monitored = await monitoredProfiles.startSource(req.params.id, source, provider);
      const job = await queue.enqueue(monitored.url, 'channel', {
        source,
        channelId: monitored.id,
      });
      res.status(job.created ? 201 : 200).json({
        message: `${source} monitoring started for ${monitored.id}`,
        channelId: monitored.id,
        source,
        job,
      });
    }),
  );

  // Stop monitoring one source of a profile.
  router.delete(
    '/:id/sources/:source',
    asyncRoute(async (req, res) => {
      const source = parseSourceParam(req.params.source);
      await monitoredProfiles.stopMonitoring(req.params.id, source);
      res.json({ message: `Stopped ${source} monitoring for ${req.params.id}` });
    }),
  );

  // Stop monitoring every source of a profile. Archived media is kept.
  router.delete(
    '/:id',
    asyncRoute(async (req, res) => {
      await monitoredProfiles.stopMonitoring(req.params.id);
      res.json({ message: `Stopped monitoring channel: ${req.params.id}` });
    }),
  );

  return router;
};
