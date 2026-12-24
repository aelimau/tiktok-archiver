import { asyncRoute } from '../middleware/async-handler.js';
import { parseSourceParam, parseSourcesBody, requireBodyString } from '../validation.js';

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
      res.json(await monitoredProfiles.listChannels());
    }),
  );

  // Body: { url, sources?: ('profile'|'likes')[] }. Defaults to ['profile'].
  router.post(
    '/',
    asyncRoute(async (req, res) => {
      const url = requireBodyString(req.body, 'url');
      const sources = parseSourcesBody(req.body?.sources);
      const channel = await monitoredProfiles.monitorProfile(url, sources);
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

  // Start monitoring one source of an existing profile and queue a scan for it.
  router.post(
    '/:id/sources/:source',
    asyncRoute(async (req, res) => {
      const source = parseSourceParam(req.params.source);
      const monitored = await monitoredProfiles.startSource(req.params.id, source);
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
