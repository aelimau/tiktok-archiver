import { DOWNLOAD_KINDS } from '../download-policy.js';
import { asyncRoute } from '../middleware/async-handler.js';
import { ApiError } from '../validation.js';

/**
 * Download provider route adapters.
 * @param {import('express').Router} router
 * @param {ReturnType<import('../providers/index.js').createProviderRegistry>} providers
 */
export const createProviderRoutes = (router, providers) => {
  router.get(
    '/',
    asyncRoute(async (req, res) => {
      const kind = String(req.query.kind || '').trim();
      if (kind && !DOWNLOAD_KINDS.includes(kind)) {
        throw new ApiError(400, 'INVALID_QUERY', 'kind must be video or photo');
      }
      res.json({ providers: providers.list(kind || undefined) });
    }),
  );

  return router;
};
