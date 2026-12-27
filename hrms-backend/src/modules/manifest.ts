/**
 * Module manifest (FR-MOD-001, CR-19). One entry per backend area: its routers and, for optional modules,
 * the switch key in Settings (platform.modules). app.ts mounts routers from this list; the module gate reads the
 * switches from it. Adding an area = one entry here (plus its permissions in rbac/catalog.ts).
 * Order matters only where two routers share a path prefix; keep new entries at the end.
 */
import type { Router } from 'express';
import type { ModuleKey } from '../middleware/modules';
import { platformRouter } from './platform/platform.routes';
import { dashboardRouter } from './dashboard/dashboard.routes';
import { rbacRouter } from './rbac/rbac.routes';
import { orgRouter } from './org/org.routes';
import { entitiesRouter } from './org/entities.routes';
import { employeesRouter } from './employees/employees.routes';
import { profileChangeRouter } from './employees/profile-change.routes';
import { attendanceRouter } from './attendance/attendance.routes';
import { leaveRouter } from './leave/leave.routes';
import { approvalsRouter } from './approvals/approvals.routes';
import { anomalyRouter } from './anomaly/anomaly.routes';
import { payrollRouter } from './payroll/payroll.routes';
import { payrollFilesRouter } from './payroll/payroll-files.routes';
import { reimbursementRouter } from './payroll/reimbursement.routes';
import { declarationRouter } from './payroll/declaration.routes';
import { documentsRouter } from './documents/documents.routes';
import { commsRouter } from './comms/comms.routes';
import { workforceRouter } from './workforce/workforce.routes';
import { reportsRouter } from './reports/reports.routes';
import { importsRouter } from './imports/imports.routes';
import { privacyRouter } from './privacy/privacy.routes';
import { talentRouter } from './talent/talent.routes';
import { exportsRouter } from './platform/exports';
import { checklistsRouter } from './checklists/checklists';
import { statementRouter } from './payroll/statement.routes';
import { systemRouter } from './platform/system.routes';

export interface ModuleEntry {
  name: string;
  routers: Router[];
  /** Optional modules a client may switch off; core areas have none. */
  switch?: ModuleKey;
}

export const MODULES: ModuleEntry[] = [
  { name: 'platform', routers: [platformRouter] },
  { name: 'dashboard', routers: [dashboardRouter] },
  { name: 'rbac', routers: [rbacRouter] },
  { name: 'org', routers: [orgRouter, entitiesRouter] },
  { name: 'employees', routers: [employeesRouter, profileChangeRouter] },
  { name: 'attendance', routers: [attendanceRouter] },
  { name: 'leave', routers: [leaveRouter] },
  { name: 'approvals', routers: [approvalsRouter] },
  { name: 'anomaly', routers: [anomalyRouter] },
  { name: 'payroll', routers: [payrollRouter, payrollFilesRouter] },
  { name: 'claims', routers: [reimbursementRouter], switch: 'claims' },
  { name: 'tax-declarations', routers: [declarationRouter] },
  { name: 'documents', routers: [documentsRouter], switch: 'documents' },
  { name: 'comms', routers: [commsRouter], switch: 'announcements' },
  { name: 'workforce', routers: [workforceRouter], switch: 'overtime' },
  { name: 'reports', routers: [reportsRouter], switch: 'reports' },
  { name: 'imports', routers: [importsRouter], switch: 'imports' },
  { name: 'privacy', routers: [privacyRouter] },
  { name: 'talent', routers: [talentRouter] }, // assets/training/performance/recruitment switch per path in middleware/modules.ts
  { name: 'exports', routers: [exportsRouter] },
  { name: 'checklists', routers: [checklistsRouter] },
  { name: 'statements', routers: [statementRouter] },
  { name: 'system', routers: [systemRouter] },
];

export const mountedRouters = () => MODULES.flatMap((m) => m.routers);
