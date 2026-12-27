import type { Scope } from '@prisma/client';

// C-09: finalise and mark_paid are separate so finance can mark a run paid without the right to finalise it.
export const ACTIONS = ['create', 'read', 'update', 'delete', 'approve', 'export', 'finalise', 'mark_paid'] as const;
export const RESOURCES = [
  'users', 'roles', 'settings', 'employees', 'employee_sensitive', 'org', 'attendance', 'shifts',
  'leave_requests', 'leave_policies', 'anomalies', 'documents', 'reports', 'audit', 'approval_flows',
  'payroll_config', 'salary_structures', 'payroll_runs', 'payslips', 'reimbursements',
  'letters', 'announcements', 'imports', 'overtime', 'probation', 'privacy',
  // C-09: dedicated resources that used to borrow another resource's permission.
  'tax_declarations', 'policies', 'holidays', 'weekly_offs',
  // FR-LTR-001/003/005/006
  'assets', 'training', 'performance', 'recruitment',
  // Apply leave for another employee without full leave_requests rights.
  'leave_on_behalf',
] as const;

type Grant = [resource: string, actions: readonly string[], scope: Scope];
const F = ['create', 'read', 'update', 'delete', 'approve', 'export'] as const;
const R = ['read'] as const;

/** Section 7 starting matrix. Super Admins change it at runtime; this is only the seed. */
export const DEFAULT_ROLES: Record<string, { requiresMfa: boolean; description: string; grants: Grant[] }> = {
  'Super Admin': {
    requiresMfa: true, description: 'IT / system owner',
    grants: [
      ['users', F, 'all'], ['roles', F, 'all'], ['settings', F, 'all'], ['employees', R, 'all'], ['employee_sensitive', R, 'all'],
      ['org', F, 'all'], ['attendance', R, 'all'], ['shifts', R, 'all'], ['leave_requests', R, 'all'], ['leave_policies', R, 'all'],
      ['anomalies', R, 'all'], ['documents', R, 'all'], ['reports', F, 'all'], ['audit', R, 'all'], ['approval_flows', F, 'all'],
      ['privacy', R, 'all'], ['imports', R, 'all'], ['policies', R, 'all'], ['holidays', R, 'all'], ['weekly_offs', R, 'all'],
    ],
  },
  'HR Admin': {
    requiresMfa: true, description: 'HR team',
    grants: [
      ['users', ['read', 'create'], 'all'], ['settings', ['read', 'update'], 'all'], ['employees', F, 'all'], ['employee_sensitive', F, 'all'],
      ['org', F, 'all'], ['attendance', F, 'all'], ['shifts', F, 'all'], ['leave_requests', F, 'all'], ['leave_on_behalf', ['create'], 'all'], ['leave_policies', F, 'all'],
      ['anomalies', F, 'all'], ['documents', F, 'all'], ['reports', F, 'all'], ['audit', R, 'all'], ['approval_flows', F, 'all'],
      ['payroll_config', R, 'all'], ['salary_structures', R, 'all'], ['payroll_runs', R, 'all'], ['payslips', R, 'all'],
      ['reimbursements', ['read', 'approve', 'export'], 'all'],
      ['letters', F, 'all'], ['announcements', F, 'all'], ['imports', F, 'all'], ['overtime', F, 'all'], ['probation', F, 'all'], ['privacy', F, 'all'],
      ['tax_declarations', R, 'all'], ['policies', F, 'all'], ['holidays', F, 'all'], ['weekly_offs', F, 'all'],
    ],
  },
  'Payroll Officer': {
    requiresMfa: true, description: 'Finance / payroll team',
    grants: [
      ['employees', R, 'all'], ['employee_sensitive', R, 'all'], ['org', R, 'all'], ['attendance', R, 'all'], ['shifts', R, 'all'],
      ['leave_requests', R, 'all'], ['leave_policies', R, 'all'], ['documents', R, 'all'], ['reports', ['read', 'export'], 'all'],
      ['payroll_config', F, 'all'], ['salary_structures', F, 'all'], ['payroll_runs', [...F, 'finalise', 'mark_paid'], 'all'], ['payslips', F, 'all'], ['reimbursements', F, 'all'],
      ['imports', F, 'all'], ['overtime', R, 'all'], ['tax_declarations', ['read', 'approve'], 'all'], ['policies', R, 'all'],
      ['holidays', R, 'all'], ['weekly_offs', R, 'all'],
    ],
  },
  Manager: {
    requiresMfa: false, description: 'Reporting managers',
    grants: [
      ['employees', R, 'team'], ['org', R, 'all'], ['attendance', ['read', 'approve'], 'team'], ['shifts', R, 'team'],
      ['leave_requests', ['read', 'approve'], 'team'], ['documents', R, 'team'], ['reports', R, 'team'],
      ['reimbursements', ['read', 'approve'], 'team'],
      ['overtime', ['read', 'approve'], 'team'], ['probation', ['read', 'create'], 'team'],
      ['policies', R, 'all'], ['holidays', R, 'all'], ['weekly_offs', R, 'all'],
    ],
  },
  Employee: {
    requiresMfa: false, description: 'All staff',
    grants: [
      ['employees', ['read', 'update'], 'own'], ['employee_sensitive', R, 'own'], ['org', R, 'all'], ['attendance', ['read', 'create'], 'own'],
      ['shifts', R, 'own'], ['leave_requests', ['read', 'create'], 'own'], ['leave_policies', R, 'all'], ['documents', ['read', 'create'], 'own'],
      ['salary_structures', R, 'own'], ['payslips', R, 'own'], ['reimbursements', ['read', 'create'], 'own'],
      ['overtime', ['read', 'create'], 'own'], ['announcements', R, 'all'],
      ['tax_declarations', ['read', 'create'], 'own'], ['policies', R, 'all'], ['holidays', R, 'all'], ['weekly_offs', R, 'own'],
    ],
  },
  Auditor: {
    // CR-09 / D12-D13: no salary, payroll or claim data and no employee files; 2-step sign-in because the role
    // reads users, roles, settings and the audit trail at scope "all".
    requiresMfa: true, description: 'Internal / external auditor (read-only, no pay data)',
    grants: [
      ['users', R, 'all'], ['roles', R, 'all'], ['settings', R, 'all'], ['employees', R, 'all'], ['org', R, 'all'], ['attendance', R, 'all'],
      ['shifts', R, 'all'], ['leave_requests', R, 'all'], ['leave_policies', R, 'all'], ['anomalies', R, 'all'],
      ['reports', R, 'all'], ['audit', R, 'all'], ['approval_flows', R, 'all'],
      ['letters', R, 'all'], ['announcements', R, 'all'], ['imports', R, 'all'], ['overtime', R, 'all'], ['probation', R, 'all'], ['privacy', R, 'all'],
      ['policies', R, 'all'], ['holidays', R, 'all'], ['weekly_offs', R, 'all'],
    ],
  },
};

// FR-LTR-001/003/005/006: talent modules. Candidates' data (recruitment) stays with HR; managers see their team.
const TALENT: Record<string, Grant[]> = {
  'Super Admin': [['assets', F, 'all'], ['training', F, 'all'], ['performance', F, 'all'], ['recruitment', F, 'all']],
  'HR Admin': [['assets', F, 'all'], ['training', F, 'all'], ['performance', F, 'all'], ['recruitment', F, 'all']],
  Manager: [['assets', R, 'team'], ['training', R, 'team'], ['performance', ['read', 'update'], 'team']],
  Employee: [['assets', R, 'own'], ['training', R, 'own'], ['performance', ['read', 'update'], 'own']],
  Auditor: [['assets', R, 'all'], ['training', R, 'all']],
};
for (const [role, grants] of Object.entries(TALENT)) DEFAULT_ROLES[role]?.grants.push(...grants);

/**
 * FR-AUTH-005 / CR-09 (D14): resources whose read access at department or all scope forces 2-step sign-in,
 * whatever the role is called. Custom roles such as "Finance Head" are covered automatically.
 */
export const SENSITIVE_RESOURCES = new Set([
  'users', 'roles', 'settings', 'audit', 'employee_sensitive', 'documents', 'privacy', 'recruitment',
  'payroll_config', 'salary_structures', 'payroll_runs', 'payslips', 'reimbursements', 'tax_declarations',
]);
export const BROAD_SCOPES = new Set<Scope>(['dept', 'all']);

export function grantsNeedMfa(grants: { resource: string; scope: Scope }[]) {
  return grants.some((g) => SENSITIVE_RESOURCES.has(g.resource) && BROAD_SCOPES.has(g.scope));
}
