import { Router } from 'express';
import { checkHealth, type DatabasePing } from './health.service.js';

export function healthRoutes(pingDatabase: DatabasePing): Router {
  const router = Router();
  router.get('/', async (_req, res) => {
    const health = await checkHealth(pingDatabase);
    res.status(health.status === 'ok' ? 200 : 503).json(health);
  });
  return router;
}
