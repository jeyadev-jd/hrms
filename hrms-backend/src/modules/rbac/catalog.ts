import type { Scope } from '@prisma/client';

export const ACTIONS = ['create', 'read', 'update', 'delete', 'approve', 'export'] as const;
export const RESOURCES = [
  'users', 'roles', 'settings', 'employees', 'employee_sensitive', 'org', 'attendance', 'shifts',
  'leave_requests', 'leave_policies', 'anomalies', 'documents', 'reports', 'audit', 'approval_flows',
  'payroll_config', 'salary_structures', 'payroll_runs', 'payslips', 'reimbursements',
  'letters', 'announcements', 'imports', 'overtime', 'probation', 'privacy',
] as const;

type Grant = [resource: string, actions: readonly string[], scope: Scope];
const F = ACTIONS;
const R = ['read'] as const;

/** Section 7 starting matrix. Super Admins change it at runtime; this is only the seed. */
export const DEFAULT_ROLES: Record<string, { requiresMfa: boolean; description: string; grants: Grant[] }> = {
  'Super Admin': {
    requiresMfa: true, description: 'IT / system owner',
    grants: [
      ['users', F, 'all'], ['roles', F, 'all'], ['settings', F, 'all'], ['employees', R, 'all'], ['employee_sensitive', R, 'all'],
      ['org', F, 'all'], ['attendance', R, 'all'], ['shifts', R, 'all'], ['leave_requests', R, 'all'], ['leave_policies', R, 'all'],
      ['anomalies', R, 'all'], ['documents', R, 'all'], ['reports', F, 'all'], ['audit', R, 'all'], ['approval_flows', F, 'all'],
      ['privacy', R, 'all'], ['imports', R, 'all'],
    ],
  },
  'HR Admin': {
    requiresMfa: true, description: 'HR team',
    grants: [
      ['users', ['read', 'create'], 'all'], ['settings', ['read', 'update'], 'all'], ['employees', F, 'all'], ['employee_sensitive', F, 'all'],
      ['org', F, 'all'], ['attendance', F, 'all'], ['shifts', F, 'all'], ['leave_requests', F, 'all'], ['leave_policies', F, 'all'],
      ['anomalies', F, 'all'], ['documents', F, 'all'], ['reports', F, 'all'], ['audit', R, 'all'], ['approval_flows', F, 'all'],
      ['payroll_config', R, 'all'], ['salary_structures', R, 'all'], ['payroll_runs', R, 'all'], ['payslips', R, 'all'],
      ['reimbursements', ['read', 'approve', 'export'], 'all'],
      ['letters', F, 'all'], ['announcements', F, 'all'], ['imports', F, 'all'], ['overtime', F, 'all'], ['probation', F, 'all'], ['privacy', F, 'all'],
    ],
  },
  'Payroll Officer': {
    requiresMfa: true, description: 'Finance / payroll team',
    grants: [
      ['employees', R, 'all'], ['employee_sensitive', R, 'all'], ['org', R, 'all'], ['attendance', R, 'all'], ['shifts', R, 'all'],
      ['leave_requests', R, 'all'], ['leave_policies', R, 'all'], ['documents', R, 'all'], ['reports', ['read', 'export'], 'all'],
      ['payroll_config', F, 'all'], ['salary_structures', F, 'all'], ['payroll_runs', F, 'all'], ['payslips', F, 'all'], ['reimbursements', F, 'all'],
      ['imports', F, 'all'], ['overtime', R, 'all'],
    ],
  },
  Manager: {
    requiresMfa: false, description: 'Reporting managers',
    grants: [
      ['employees', R, 'team'], ['org', R, 'all'], ['attendance', ['read', 'approve'], 'team'], ['shifts', R, 'team'],
      ['leave_requests', ['read', 'approve'], 'team'], ['documents', R, 'team'], ['reports', R, 'team'],
      ['reimbursements', ['read', 'approve'], 'team'],
      ['overtime', ['read', 'approve'], 'team'], ['probation', ['read', 'create'], 'team'],
    ],
  },
  Employee: {
    requiresMfa: false, description: 'All staff',
    grants: [
      ['employees', ['read', 'update'], 'own'], ['employee_sensitive', R, 'own'], ['org', R, 'all'], ['attendance', ['read', 'create'], 'own'],
      ['shifts', R, 'own'], ['leave_requests', ['read', 'create'], 'own'], ['leave_policies', R, 'all'], ['documents', ['read', 'create'], 'own'],
      ['salary_structures', R, 'own'], ['payslips', R, 'own'], ['reimbursements', ['read', 'create'], 'own'],
      ['overtime', ['read', 'create'], 'own'], ['announcements', R, 'all'],
    ],
  },
  Auditor: {
    requiresMfa: false, description: 'Internal / external auditor (read-only)',
    grants: [
      ['users', R, 'all'], ['roles', R, 'all'], ['settings', R, 'all'], ['employees', R, 'all'], ['org', R, 'all'], ['attendance', R, 'all'],
      ['shifts', R, 'all'], ['leave_requests', R, 'all'], ['leave_policies', R, 'all'], ['anomalies', R, 'all'], ['documents', R, 'all'],
      ['reports', R, 'all'], ['audit', R, 'all'], ['approval_flows', R, 'all'],
      ['payroll_config', R, 'all'], ['salary_structures', R, 'all'], ['payroll_runs', R, 'all'], ['payslips', R, 'all'], ['reimbursements', R, 'all'],
      ['letters', R, 'all'], ['announcements', R, 'all'], ['imports', R, 'all'], ['overtime', R, 'all'], ['probation', R, 'all'], ['privacy', R, 'all'],
    ],
  },
};
