import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import rateLimit from 'express-rate-limit';
import { env } from './config/env';
import { logger } from './lib/logger';
import { prisma } from './lib/prisma';
import { authenticate, errorHandler, requestId } from './middleware/core';
import { AppError } from './lib/errors';
import { authRouter } from './modules/auth/auth.routes';
import { rbacRouter } from './modules/rbac/rbac.routes';
import { orgRouter } from './modules/org/org.routes';
import { entitiesRouter } from './modules/org/entities.routes';
import { employeesRouter } from './modules/employees/employees.routes';
import { profileChangeRouter } from './modules/employees/profile-change.routes';
import { attendanceRouter } from './modules/attendance/attendance.routes';
import { leaveRouter } from './modules/leave/leave.routes';
import { approvalsRouter } from './modules/approvals/approvals.routes';
import { anomalyRouter } from './modules/anomaly/anomaly.routes';
import { platformRouter } from './modules/platform/platform.routes';
import { dashboardRouter } from './modules/dashboard/dashboard.routes';
import { payrollRouter } from './modules/payroll/payroll.routes';
import { payrollFilesRouter } from './modules/payroll/payroll-files.routes';
import { reimbursementRouter } from './modules/payroll/reimbursement.routes';
import { declarationRouter } from './modules/payroll/declaration.routes';
import { documentsRouter, fileRouter } from './modules/documents/documents.routes';
import { commsRouter } from './modules/comms/comms.routes';
import { workforceRouter } from './modules/workforce/workforce.routes';
import { reportsRouter } from './modules/reports/reports.routes';
import { importsRouter } from './modules/imports/imports.routes';
import { privacyRouter } from './modules/privacy/privacy.routes';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind nginx (SRS 4.1 edge)

  app.use(requestId);
  app.use(pinoHttp({ logger, genReqId: (req) => (req as express.Request).id, autoLogging: { ignore: (req) => req.url === '/health' } }));
  // NFR-SEC-006 security headers; API serves JSON only.
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } }, referrerPolicy: { policy: 'no-referrer' } }));
  // NFR-SEC-005 CORS: configured origins only, with credentials.
  const origins = env.CORS_ORIGINS.split(',').map((s) => s.trim());
  app.use(cors({ origin: (o, cb) => cb(null, !o || origins.includes(o)), credentials: true, exposedHeaders: ['X-Request-Id'] }));
  app.use(express.json({ limit: '1mb' })); // FR-VAL-009
  app.use(cookieParser());
  app.use('/api/', rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: 'draft-7', legacyHeaders: false, handler: (_q, r) => r.status(429).json({ code: 'RATE_LIMITED', retryAfter: 60 }) }));

  app.get('/health', (_req, res) => { res.json({ status: 'ok' }); });
  app.get('/ready', async (_req, res) => {
    try { await prisma.$queryRaw`SELECT 1`; res.json({ status: 'ready' }); } catch { res.status(503).json({ status: 'db_unavailable' }); }
  });

  const api = express.Router();
  api.use('/auth', authRouter);
  api.use(fileRouter); // signed, short-lived download links carry their own authorisation
  api.use(authenticate); // everything below needs a session
  for (const r of [platformRouter, dashboardRouter, rbacRouter, orgRouter, entitiesRouter, employeesRouter, profileChangeRouter, attendanceRouter, leaveRouter, approvalsRouter, anomalyRouter, payrollRouter, payrollFilesRouter, reimbursementRouter, declarationRouter, documentsRouter, commsRouter, workforceRouter, reportsRouter, importsRouter, privacyRouter]) api.use(r);
  app.use('/api/v1', api);

  app.use((_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'Route not found')));
  app.use(errorHandler);
  return app;
}
