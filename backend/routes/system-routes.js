import { asyncRoute } from '../middleware/async-handler.js';
import { ApiError, sendError } from '../validation.js';

/**
 * System routes — status, cookies, health check.
 * @param {import('express').Router} router
 * @param {Object} deps
 */
export const createSystemRoutes = (router, deps) => {
  const {
    getSystemStatus,
    queue,
    monitorState,
    startedAt,
    dataDir,
    downloadsDir,
    cookiesStore,
  } = deps;

  router.get(
    '/status',
    asyncRoute(async (req, res) => {
      res.json(
        await getSystemStatus({
          startedAt,
          dataDir,
          downloadsDir,
          queueState: queue.state(),
          queueSummary: await queue.summary(),
          monitorState: monitorState(),
        }),
      );
    }),
  );

  router.post('/cookies', (req, res) => {
    try {
      if (req.body.cookies === undefined) {
        throw new ApiError(400, 'INVALID_BODY', 'Cookies content is required');
      }
      const result = cookiesStore.saveRaw(req.body.cookies);
      res.json({
        message: 'Cookies saved successfully',
        ...result,
      });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.delete('/cookies', (req, res) => {
    try {
      cookiesStore.clear();
      res.json({ message: 'Cookies removed' });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post('/cookies/browser-mode', (req, res) => {
    try {
      if (req.body.enabled === undefined) {
        throw new ApiError(400, 'INVALID_BODY', 'enabled is required');
      }
      const status = cookiesStore.setBrowserMode({
        enabled: Boolean(req.body.enabled),
        browser: req.body.browser,
        profile: req.body.profile,
      });
      res.json({ message: 'Browser cookie mode updated', cookies: status });
    } catch (error) {
      sendError(res, error);
    }
  });

  return router;
};