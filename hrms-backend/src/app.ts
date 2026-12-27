import { moduleGate } from './middleware/modules';
import { talentRouter } from './modules/talent/talent.routes';
import { exportsRouter } from './modules/platform/exports';
import { checklistsRouter } from './modules/checklists/checklists';
import { statementRouter } from './modules/payroll/statement.routes';
import { systemRouter } from './modules/platform/system.routes';
import express from 'express';
import { healthDetails, metricsText, requireMetricsToken } from './lib/monitor';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import rateLimit from 'express-rate-limit';
import { env } from './config/env';
import { logger } from './lib/logger';
import { prisma } from './lib/prisma';
import { authenticate, errorHandler, problem, requestId } from './middleware/core';
import { contractMiddleware } from './lib/contract';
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

import { rateStore } from './lib/rate-limit';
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
  app.use(contractMiddleware); // S-06: no-op unless CONTRACT_CAPTURE_DIR is set (tests only)
  app.use(cookieParser());
  app.use('/api/', rateLimit({ ...rateStore('api'), windowMs: 60_000, limit: env.API_RATE_LIMIT, standardHeaders: 'draft-7', legacyHeaders: false, handler: (q, r) => r.status(429).type('application/problem+json').json(problem(q, 429, 'RATE_LIMITED', 'Too many requests', undefined, 60)) }));

  app.get('/health', (_req, res) => { res.json({ status: 'ok' }); });
  app.get('/ready', async (_req, res) => {
    try { await prisma.$queryRaw`SELECT 1`; res.json({ status: 'ready' }); } catch { res.status(503).json({ status: 'db_unavailable' }); }
  });
  // Monitoring: full check list and Prometheus metrics, behind METRICS_TOKEN (404 when unset).
  app.get('/health/details', requireMetricsToken, async (_req, res) => { const d = await healthDetails(); res.status(d.status === 'down' ? 503 : 200).json(d); });
  app.get('/metrics', requireMetricsToken, async (_req, res) => { res.type('text/plain; version=0.0.4').send(await metricsText()); });

  const api = express.Router();
  api.use('/auth', authRouter);
  api.use(fileRouter); // signed, short-lived download links carry their own authorisation
  api.use(authenticate); // everything below needs a session
  api.use(moduleGate); // FR-MOD-001: switched-off modules answer 404
  for (const r of [platformRouter, dashboardRouter, rbacRouter, orgRouter, entitiesRouter, employeesRouter, profileChangeRouter, attendanceRouter, leaveRouter, approvalsRouter, anomalyRouter, payrollRouter, payrollFilesRouter, reimbursementRouter, declarationRouter, documentsRouter, commsRouter, workforceRouter, reportsRouter, importsRouter, privacyRouter, talentRouter, exportsRouter, checklistsRouter, statementRouter, systemRouter]) api.use(r);
  app.use('/api/v1', api);

  app.use((_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'Route not found')));
  app.use(errorHandler);
  return app;
}
