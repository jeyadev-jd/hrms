# S-07 Role, permission and scope matrix (generated)

Source of truth: `hrms-backend/src/modules/rbac/catalog.ts` (seed). Super Admins change roles at runtime; this is the starting matrix every client gets.

**Scopes:** `own` = the user's own employee record; `team` = **direct reports only** (employees whose `manager_id` is the user's employee, proposed answer to the open question); `dept` = employees in the user's department, **not** child departments; `all` = every employee.

**2-step sign-in:** required for a role flagged `requiresMfa`, and automatically for any role or per-user grant that reads one of these resources at `dept` or `all` scope: `users`, `roles`, `settings`, `audit`, `employee_sensitive`, `documents`, `privacy`, `payroll_config`, `salary_structures`, `payroll_runs`, `payslips`, `reimbursements`, `tax_declarations`.

**Finance:** not a sixth default role. Finance work (claim tax credit, mark paid) is the Payroll Officer role; a client that splits it creates a custom role with `reimbursements:approve` and `payroll_runs:mark_paid` (no `payroll_runs:finalise`). Open question, proposed answer.

| Role | MFA | Description |
|---|---|---|
| Super Admin | yes | IT / system owner |
| HR Admin | yes | HR team |
| Payroll Officer | yes | Finance / payroll team |
| Manager | if sensitive scope | Reporting managers |
| Employee | if sensitive scope | All staff |
| Auditor | yes | Internal / external auditor (read-only, no pay data) |

## Matrix

Cell = actions with scope. `C R U D A E F P` = create, read, update, delete, approve, export, finalise, mark_paid.

| Resource | Super Admin | HR Admin | Payroll Officer | Manager | Employee | Auditor |
|---|---|---|---|---|---|---|
| `users` | CRUDAE:all | RC:all | — | — | — | R:all |
| `roles` | CRUDAE:all | — | — | — | — | R:all |
| `settings` | CRUDAE:all | RU:all | — | — | — | R:all |
| `employees` | R:all | CRUDAE:all | R:all | R:team | RU:own | R:all |
| `employee_sensitive` | R:all | CRUDAE:all | R:all | — | R:own | — |
| `org` | CRUDAE:all | CRUDAE:all | R:all | R:all | R:all | R:all |
| `attendance` | R:all | CRUDAE:all | R:all | RA:team | RC:own | R:all |
| `shifts` | R:all | CRUDAE:all | R:all | R:team | R:own | R:all |
| `leave_requests` | R:all | CRUDAE:all | R:all | RA:team | RC:own | R:all |
| `leave_policies` | R:all | CRUDAE:all | R:all | — | R:all | R:all |
| `anomalies` | R:all | CRUDAE:all | — | — | — | R:all |
| `documents` | R:all | CRUDAE:all | R:all | R:team | RC:own | — |
| `reports` | CRUDAE:all | CRUDAE:all | RE:all | R:team | — | R:all |
| `audit` | R:all | R:all | — | — | — | R:all |
| `approval_flows` | CRUDAE:all | CRUDAE:all | — | — | — | R:all |
| `payroll_config` | — | R:all | CRUDAE:all | — | — | — |
| `salary_structures` | — | R:all | CRUDAE:all | — | R:own | — |
| `payroll_runs` | — | R:all | CRUDAEFP:all | — | — | — |
| `payslips` | — | R:all | CRUDAE:all | — | R:own | — |
| `reimbursements` | — | RAE:all | CRUDAE:all | RA:team | RC:own | — |
| `letters` | — | CRUDAE:all | — | — | — | R:all |
| `announcements` | — | CRUDAE:all | — | — | R:all | R:all |
| `imports` | R:all | CRUDAE:all | CRUDAE:all | — | — | R:all |
| `overtime` | — | CRUDAE:all | R:all | RA:team | RC:own | R:all |
| `probation` | — | CRUDAE:all | — | RC:team | — | R:all |
| `privacy` | R:all | CRUDAE:all | — | — | — | R:all |
| `tax_declarations` | — | R:all | RA:all | — | RC:own | — |
| `policies` | R:all | CRUDAE:all | R:all | R:all | R:all | R:all |
| `holidays` | R:all | CRUDAE:all | R:all | R:all | R:all | R:all |
| `weekly_offs` | R:all | CRUDAE:all | R:all | R:all | R:own | R:all |

## Route → permission

Every route's permission, from the code (`permit(...)`). A route with none is public (auth) or open to any signed-in user.

| Method | Path | Permission |
|---|---|---|
| GET | `/announcements` | signed in |
| POST | `/announcements` | `announcements:create` |
| DELETE | `/announcements/:id` | `announcements:delete` |
| GET | `/anomalies` | `anomalies:read` |
| PATCH | `/anomalies/:id` | `anomalies:update` |
| GET | `/anomaly-rules` | `anomalies:read` |
| PUT | `/anomaly-rules/:code` | `anomalies:update` |
| GET | `/approval-flows` | `approval_flows:read` |
| PUT | `/approval-flows/:type` | `approval_flows:update` |
| GET | `/approvals/:id` | signed in |
| POST | `/approvals/:id/:decision` | signed in |
| GET | `/approvals/pending` | signed in |
| GET | `/attendance/daily` | `attendance:read` |
| GET | `/attendance/days` | `attendance:read` |
| PATCH | `/attendance/days/:employeeId/:date` | `attendance:update` |
| GET | `/attendance/events` | `attendance:read` |
| POST | `/attendance/lock` | `attendance:update` |
| POST | `/attendance/punches` | `attendance:create` |
| GET | `/attendance/regularisations` | `attendance:read` |
| POST | `/attendance/regularisations` | `attendance:create` |
| GET | `/audit-logs` | `audit:read` |
| POST | `/auth/change-password` | signed in |
| POST | `/auth/forgot-password` | public |
| POST | `/auth/login` | public |
| POST | `/auth/logout` | public |
| POST | `/auth/mfa/setup` | public |
| POST | `/auth/mfa/verify` | public |
| POST | `/auth/refresh` | public |
| POST | `/auth/reset-password` | public |
| GET | `/auth/sessions` | signed in |
| DELETE | `/auth/sessions/:id` | signed in |
| GET | `/comp-off-requests` | `overtime:read` |
| POST | `/comp-off-requests` | `overtime:create` |
| GET | `/dashboard` | signed in |
| GET | `/data-requests` | `privacy:read` |
| POST | `/data-requests/:id/decide` | `privacy:update` |
| GET | `/departments` | `org:read` |
| POST | `/departments` | `org:create` |
| PATCH | `/departments/:id` | `org:update` |
| GET | `/designations` | `org:read` |
| POST | `/designations` | `org:create` |
| PATCH | `/designations/:id` | `org:update` |
| GET | `/directory` | signed in |
| DELETE | `/documents/:id` | `documents:delete` |
| POST | `/documents/:id/link` | `documents:read` |
| GET | `/documents/expiring` | `documents:read` |
| GET | `/employees` | `employees:read` |
| POST | `/employees` | `employees:create` |
| GET | `/employees/:id` | `employees:read` |
| PATCH | `/employees/:id` | `employees:update` |
| POST | `/employees/:id/addresses` | `employees:update` |
| POST | `/employees/:id/bank-accounts` | `employee_sensitive:update` |
| GET | `/employees/:id/document-types` | `documents:read` |
| GET | `/employees/:id/documents` | `documents:read` |
| POST | `/employees/:id/documents` | `documents:create` |
| POST | `/employees/:id/emergency-contacts` | `employees:update` |
| GET | `/employees/:id/history` | `employees:read` |
| POST | `/employees/:id/letters` | `letters:create` |
| GET | `/employees/:id/probation` | `probation:read` |
| POST | `/employees/:id/probation` | `probation:create` |
| POST | `/employees/:id/reveal` | `employee_sensitive:export` |
| GET | `/employees/:id/salary-structures` | `salary_structures:read` |
| POST | `/employees/:id/salary-structures` | `salary_structures:create` |
| POST | `/employees/:id/separation` | `employees:update` |
| GET | `/employees/:id/shifts` | `shifts:read` |
| GET | `/files/:token` | signed in |
| GET | `/form16/:fy` | `payslips:read` |
| GET | `/gst/state-codes` | signed in |
| GET | `/gst/validate/:gstin` | signed in |
| DELETE | `/holidays/:id` | `holidays:delete` |
| GET | `/imports` | `imports:read` |
| POST | `/imports` | `imports:create` |
| GET | `/imports/:id` | `imports:read` |
| POST | `/imports/:id/commit` | `imports:create` |
| GET | `/imports/templates/:type` | `imports:create` |
| POST | `/leave-encashments` | `leave_policies:update` |
| GET | `/leave-requests` | `leave_requests:read` |
| POST | `/leave-requests` | `leave_requests:create` |
| GET | `/leave-requests/:id` | `leave_requests:read` |
| POST | `/leave-requests/:id/cancel` | `leave_requests:create`, `leave_requests:update` |
| POST | `/leave-requests/preview` | `leave_requests:create` |
| GET | `/leave-types` | `leave_policies:read`, `leave_requests:read` |
| POST | `/leave-types` | `leave_policies:create` |
| PATCH | `/leave-types/:id` | `leave_policies:update` |
| POST | `/leave/adjustments` | `leave_policies:update` |
| GET | `/leave/balances` | `leave_requests:read` |
| GET | `/leave/calendar` | `leave_requests:read` |
| GET | `/leave/ledger` | `leave_requests:read` |
| POST | `/leave/year-end` | `leave_policies:update` |
| GET | `/legal-entities` | `org:read` |
| POST | `/legal-entities` | `org:create` |
| PATCH | `/legal-entities/:id` | `org:update` |
| GET | `/letter-templates` | `letters:read` |
| PUT | `/letter-templates/:code` | `letters:update` |
| GET | `/locations` | `org:read` |
| POST | `/locations` | `org:create` |
| PATCH | `/locations/:id` | `org:update` |
| GET | `/locations/:id/holidays` | `holidays:read`, `org:read` |
| POST | `/locations/:id/holidays` | `holidays:create` |
| GET | `/me` | signed in |
| GET | `/me/consents` | signed in |
| POST | `/me/consents` | signed in |
| GET | `/me/data-export` | signed in |
| GET | `/me/data-requests` | signed in |
| POST | `/me/data-requests` | signed in |
| GET | `/me/delegations` | signed in |
| POST | `/me/delegations` | signed in |
| DELETE | `/me/delegations/:id` | signed in |
| GET | `/me/jurisdiction` | `org:read` |
| GET | `/me/profile-change-requests` | signed in |
| POST | `/me/profile-change-requests` | `employees:update` |
| GET | `/me/resignation` | signed in |
| POST | `/me/resignation` | signed in |
| DELETE | `/me/resignation/:id` | signed in |
| GET | `/me/tax-declarations/:year` | `tax_declarations:read` |
| PUT | `/me/tax-declarations/:year` | `tax_declarations:create` |
| GET | `/me/tax-declarations/:year/proofs` | `tax_declarations:read` |
| POST | `/me/tax-declarations/:year/proofs` | `tax_declarations:create` |
| GET | `/notification-templates` | `settings:read` |
| DELETE | `/notification-templates/:code` | `settings:update` |
| PUT | `/notification-templates/:code` | `settings:update` |
| GET | `/notifications` | signed in |
| POST | `/notifications/:id/read` | signed in |
| POST | `/notifications/read-all` | signed in |
| GET | `/overtime-requests` | `overtime:read` |
| POST | `/overtime-requests` | `overtime:create` |
| POST | `/overtime-requests/:id/cancel` | `overtime:create` |
| GET | `/packs` | `org:read` |
| GET | `/payroll-runs` | `payroll_runs:read` |
| POST | `/payroll-runs` | `payroll_runs:create` |
| GET | `/payroll-runs/:id` | `payroll_runs:read` |
| GET | `/payroll-runs/:id/files/:file` | `payroll_runs:export` |
| POST | `/payroll-runs/:id/finalise` | `payroll_runs:finalise` |
| PUT | `/payroll-runs/:id/lop` | `payroll_runs:update` |
| POST | `/payroll-runs/:id/mark-paid` | `payroll_runs:mark_paid` |
| GET | `/payroll-runs/:id/pack-files/:code` | `payroll_runs:export` |
| POST | `/payroll-runs/:id/process` | `payroll_runs:update` |
| POST | `/payroll-runs/off-cycle` | `payroll_runs:create` |
| GET | `/payroll/adjustments` | `payroll_runs:read` |
| POST | `/payroll/adjustments` | `payroll_runs:create` |
| DELETE | `/payroll/adjustments/:id` | `payroll_runs:delete` |
| GET | `/payroll/statutory` | `payroll_config:read` |
| PUT | `/payroll/statutory/pt/:state` | `payroll_config:update` |
| PUT | `/payroll/statutory/rates` | `payroll_config:update` |
| PUT | `/payroll/statutory/tax/:fy/:regime` | `payroll_config:update` |
| GET | `/payslips` | `payslips:read` |
| GET | `/payslips/:id` | `payslips:read` |
| GET | `/payslips/:id/download` | `payslips:read` |
| GET | `/permissions` | `roles:read` |
| GET | `/policies` | signed in |
| POST | `/policies` | `policies:create` |
| POST | `/policies/:id/acknowledge` | signed in |
| GET | `/policies/:id/acknowledgements` | `policies:read` |
| GET | `/profile-change-requests` | `employee_sensitive:update` |
| GET | `/reimbursements` | `reimbursements:read` |
| POST | `/reimbursements` | `reimbursements:create` |
| POST | `/reimbursements/:id/cancel` | `reimbursements:create` |
| POST | `/reimbursements/:id/itc` | `reimbursements:update` |
| GET | `/reimbursements/gst-summary` | `reimbursements:export` |
| GET | `/reports/attendance` | `reports:read` |
| GET | `/reports/headcount` | `reports:read` |
| GET | `/reports/leave` | `reports:read` |
| GET | `/reports/payroll` | `payroll_runs:read` |
| GET | `/reports/trends` | `reports:read` |
| GET | `/roles` | `roles:read` |
| POST | `/roles` | `roles:create` |
| PUT | `/roles/:id/permissions` | `roles:update` |
| GET | `/salary-components` | `payroll_config:read`, `salary_structures:read` |
| POST | `/salary-components` | `payroll_config:create` |
| GET | `/salary-structures/:id/preview` | `salary_structures:read` |
| GET | `/separation-requests` | `employees:update` |
| GET | `/settings` | `settings:read` |
| PUT | `/settings/:key` | `settings:update` |
| GET | `/shifts` | `shifts:read` |
| POST | `/shifts` | `shifts:create` |
| POST | `/shifts/assignments` | `shifts:create` |
| GET | `/tax-declarations` | `tax_declarations:read` |
| POST | `/tax-declarations/:id/:decision` | `tax_declarations:approve` |
| GET | `/tax-declarations/:id/proofs` | `tax_declarations:read` |
| GET | `/users` | `users:read` |
| POST | `/users` | `users:create` |
| GET | `/users/:id/permission-overrides` | `roles:read` |
| PUT | `/users/:id/permission-overrides` | `roles:update` |
| PUT | `/users/:id/roles` | `roles:update` |
| DELETE | `/users/:id/sessions` | `users:update` |
| GET | `/users/:id/sessions` | `users:read` |
| PATCH | `/users/:id/status` | `users:update` |
| GET | `/weekly-offs` | `weekly_offs:read`, `org:read` |
| POST | `/weekly-offs` | `weekly_offs:create` |
| DELETE | `/weekly-offs/:id` | `weekly_offs:delete` |

Check: 77 permissions used by routes; every one is granted to at least one default role.
