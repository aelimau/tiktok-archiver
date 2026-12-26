import { asyncRoute } from '../middleware/async-handler.js';
import { parsePageQuery } from '../validation.js';

/**
 * User route adapters.
 * @param {import('express').Router} router
 * @param {ReturnType<import('../users.js').createUserDirectory>} users
 */
export const createUserRoutes = (router, users) => {
  router.get(
    '/',
    asyncRoute(async (req, res) => {
      const page = parsePageQuery(req.query);
      res.json(await users.list(page));
    }),
  );

  router.get(
    '/:id',
    asyncRoute(async (req, res) => {
      res.json(await users.detail(req.params.id));
    }),
  );

  router.get(
    '/:id/likes',
    asyncRoute(async (req, res) => {
      const page = parsePageQuery(req.query);
      res.json(await users.likes(req.params.id, page));
    }),
  );

  return router;
};
