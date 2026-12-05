import express, { type Express } from 'express';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { healthRoutes } from './modules/health/health.routes.js';
import type { DatabasePing } from './modules/health/health.service.js';

export interface AppDependencies {
  pingDatabase: DatabasePing;
}

export function createApp({ pingDatabase }: AppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/health', healthRoutes(pingDatabase));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
