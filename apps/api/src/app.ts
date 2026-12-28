import express, { Router, type Express } from 'express';
import type { AppContext } from './lib/context.js';
import { authenticate, requireAppHeader, requireLogin } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import {
  positionRoutes,
  qualificationRoutes,
  unitRoutes,
} from './modules/catalog/catalog.routes.js';
import { auditRoutes } from './modules/audit/audit.routes.js';
import { alertSettingsRoutes, dashboardRoutes } from './modules/dashboard/dashboard.routes.js';
import { notificationRoutes } from './modules/notifications/notifications.routes.js';
import { documentRoutes, signerRoutes } from './modules/documents/documents.routes.js';
import { editorRoutes } from './modules/documents/editor.js';
import { templateRoutes } from './modules/templates/templates.routes.js';
import {
  appointmentFileRoutes,
  fileRoutes,
  personFileRoutes,
} from './modules/files/files.routes.js';
import { healthRoutes } from './modules/health/health.routes.js';
import type { DatabasePing } from './modules/health/health.service.js';
import { checklistItemRoutes } from './modules/reappointments/dossier.js';
import { meetingRoutes, meetingTypeRoutes } from './modules/meetings/meetings.routes.js';
import { planningRoutes, planningTermRoutes } from './modules/planning/planning.routes.js';
import { personRoutes } from './modules/persons/persons.routes.js';
import { reappointmentRoutes } from './modules/reappointments/reappointments.routes.js';
import { emailReportRoutes } from './mailer/email.routes.js';
import { userRoutes } from './modules/users/users.routes.js';

export interface AppDependencies {
  pingDatabase: DatabasePing;
  /** Bỏ trống khi chỉ kiểm thử phần không cần CSDL. */
  context?: AppContext;
  /** Số lớp proxy đứng trước API (nginx, Caddy); dùng để lấy đúng IP người dùng. */
  proxyHops?: number;
}

function apiRoutes(context: AppContext): Router {
  const router = Router();
  router.use(requireAppHeader, authenticate(context));
  router.use('/auth', authRoutes(context));
  // Mọi đường dẫn dưới đây đều yêu cầu đăng nhập.
  router.use('/users', requireLogin, userRoutes(context));
  router.use('/units', requireLogin, unitRoutes(context));
  router.use('/positions', requireLogin, positionRoutes(context));
  router.use('/qualifications', requireLogin, qualificationRoutes(context));
  router.use('/appointments/:appointmentId/files', requireLogin, appointmentFileRoutes(context));
  router.use('/persons/:personId/files', requireLogin, personFileRoutes(context));
  router.use('/persons', requireLogin, personRoutes(context));
  router.use('/files', requireLogin, fileRoutes(context));
  router.use('/templates', requireLogin, templateRoutes(context));
  router.use('/documents', requireLogin, documentRoutes(context));
  router.use('/audit-logs', requireLogin, auditRoutes(context));
  router.use('/dashboard', requireLogin, dashboardRoutes(context));
  router.use('/notifications', requireLogin, notificationRoutes(context));
  router.use('/planning-terms', requireLogin, planningTermRoutes(context));
  router.use('/plannings', requireLogin, planningRoutes(context));
  router.use('/meeting-types', requireLogin, meetingTypeRoutes(context));
  router.use('/checklist-items', requireLogin, checklistItemRoutes(context));
  router.use('/meetings', requireLogin, meetingRoutes(context));
  router.use('/reappointments', requireLogin, reappointmentRoutes(context));
  router.use('/email-reports', requireLogin, emailReportRoutes(context));
  router.use('/settings/alerts', requireLogin, alertSettingsRoutes(context));
  router.use('/settings/signer', requireLogin, signerRoutes(context));
  return router;
}

export function createApp({ pingDatabase, context, proxyHops = 1 }: AppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  // Chỉ tin đúng số lớp proxy của mình: phần còn lại của X-Forwarded-For do người dùng tự khai được.
  app.set('trust proxy', proxyHops);
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/health', healthRoutes(pingDatabase));
  // Trình soạn thảo Word gọi vào đây bằng mã truy cập ngắn hạn, không có cookie đăng nhập.
  if (context?.editor) app.use('/editor', editorRoutes(context));
  if (context) app.use('/api', apiRoutes(context));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
