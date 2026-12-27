import { Router } from 'express';
import { prisma } from '../../lib/prisma';
import { permit } from '../../middleware/core';
import { forbidden } from '../../lib/errors';
import { can } from '../rbac/rbac.service';
import { backupStatus, healthDetails } from '../../lib/monitor';
import { storageDriverName } from '../../lib/storage';
import { env } from '../../config/env';

/** FR-SET-004: Super Admin view of system health and backups (same checks as /health/details, behind sign-in). */
export const systemRouter = Router();

systemRouter.get('/system/health', permit('settings:update'), async (req, res) => {
  if (!can(req.auth!, 'settings:update', 'all')) throw forbidden();
  const [health, backup, jobs, failed] = await Promise.all([
    healthDetails(), backupStatus(),
    prisma.job.groupBy({ by: ['status'], _count: true }),
    prisma.job.findMany({ where: { status: 'failed' }, orderBy: { id: 'desc' }, take: 10, select: { name: true, attempts: true, lastError: true, createdAt: true } }),
  ]);
  res.json({
    ...health, backup,
    jobs: Object.fromEntries(jobs.map((j) => [j.status, j._count])),
    recentFailedJobs: failed.map((f) => ({ ...f, lastError: f.lastError?.slice(0, 200) ?? null })),
    config: { storage: storageDriverName(), virusScan: !!env.CLAMAV_HOST, emailConfigured: !!env.SMTP_HOST, sso: !!env.OIDC_ISSUER, nodeEnv: env.NODE_ENV },
  });
});
