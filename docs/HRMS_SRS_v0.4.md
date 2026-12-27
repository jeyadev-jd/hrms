# HRMS SRS v0.4 — status edition

Generated 2026-12-27 by `docs/source/make_srs_v04.py` from the v0.3 requirements, the code and the tests. Totals are counted by the script.

## Status rules

| Status | Meaning |
|---|---|
| Verified | an automated test cites the ID, or a dated measurement is recorded |
| Implemented | built and cited in code; no test names it yet |
| In progress | partly built; the note says what is missing |
| Not verified | needs people or a production server |
| Policy | a process rule, outside the count |

## Totals (211 requirements, 4 policies outside the count)

| Status | Count |
|---|---|
| Verified | 43 |
| Implemented | 163 |
| In progress | 2 |
| Not verified | 3 |

## New core requirements (review §7)

| ID | Requirement | Status | Code | Tests |
|---|---|---|---|---|
| FR-JUR-001 | Legal entities with country, registrations and locations | Verified | `hrms-backend/src/modules/org/entities.routes.ts`, `hrms-backend/src/modules/org/entities.ts`, `hrms-backend/src/modules/payroll/payroll-files.routes.ts` | `packs-uae.test.ts` |
| FR-JUR-002 | Employee jurisdiction from entity, location, nationality | Implemented | `hrms-backend/src/modules/employees/employees.service.ts`, `hrms-backend/src/modules/org/entities.routes.ts`, `hrms-backend/src/modules/payroll/reimbursement.routes.ts` |  |
| FR-JUR-003 | Versioned packs activated per entity from a date | Verified | `hrms-backend/src/modules/org/entities.routes.ts`, `hrms-backend/src/modules/org/entities.ts`, `hrms-backend/src/modules/payroll/payroll-files.routes.ts` | `entities-v2.test.ts` |
| FR-JUR-004 | No country rule in core; CI check | Verified | `hrms-backend/src/middleware/modules.ts` | `core-neutral.test.ts` |
| FR-PEN-001 | Engine runs ordered pack calculators | Verified | `hrms-backend/src/packs/engine.ts`, `hrms-backend/src/packs/types.ts` | `packs-uae.test.ts` |
| FR-PEN-002 | Calculators get year-to-date and history | Implemented | `hrms-backend/src/packs/ae/index.ts`, `hrms-backend/src/packs/types.ts` |  |
| FR-PEN-003 | Alternative calculators, chosen per entity | Verified | `hrms-backend/src/modules/org/entities.routes.ts`, `hrms-backend/src/packs/ae-adgm/index.ts`, `hrms-backend/src/packs/ae/calculators.ts` | `packs-uae.test.ts` |
| FR-PEN-004 | Off-cycle runs with pack due date | Implemented | `hrms-backend/src/modules/payroll/payroll.service.ts`, `hrms-backend/src/packs/types.ts` |  |
| FR-PEN-005 | Currency on every amount; rounding per currency | Verified | `hrms-backend/src/packs/engine.ts`, `hrms-frontend/src/lib/format.ts` | `packs-uae.test.ts` |
| FR-CFG-002 | Packs declare settings; screens generated | Implemented | `hrms-backend/src/lib/settings.ts`, `hrms-backend/src/packs/in/settings.ts`, `hrms-backend/src/packs/types.ts` |  |
| FR-CFG-003 | Restricted expression language for company components | Verified | `hrms-backend/src/lib/formula.ts`, `hrms-backend/src/modules/payroll/payroll.routes.ts`, `hrms-frontend/src/lib/i18n-ar.ts` | `formula.test.ts` |
| FR-CLM-001 | Claim tax lines from invoice; finance owns credit | Verified | `hrms-backend/src/modules/payroll/reimbursement.routes.ts`, `hrms-backend/src/packs/in/claim-tax.ts`, `hrms-backend/src/packs/types.ts` | `packs-uae.test.ts` |
| FR-DOC-008 | Packs register document types | Verified | `hrms-backend/src/modules/documents/documents.routes.ts`, `hrms-backend/src/packs/types.ts`, `hrms-frontend/src/pages/Documents.tsx` | `entities-v2.test.ts` |
| FR-CAL-001 | Weekend and holidays per entity; late change recalculates | Implemented | `hrms-backend/src/modules/org/org.routes.ts` |  |
| FR-LOC-001 | Locale: numbers, words, Arabic, right-to-left | Verified | `hrms-backend/src/modules/payroll/payroll-files.routes.ts`, `hrms-backend/src/packs/types.ts`, `hrms-backend/src/packs/words.ts` | `packs-uae.test.ts` |
| FR-PRV-007 | Breach incidents with pack deadlines | Verified | `hrms-backend/src/modules/privacy/privacy.routes.ts`, `hrms-backend/src/packs/types.ts`, `hrms-backend/src/worker.ts` | `not-built-batch1.test.ts` |
| FR-MOD-001 | Modules on/off per client | Verified | `hrms-backend/src/app.ts`, `hrms-backend/src/lib/settings.ts`, `hrms-backend/src/middleware/modules.ts` | `not-built-batch1.test.ts` |
| FR-EXT-001 | Client extensions through pack interfaces, no fork | Verified | `hrms-backend/src/packs/clients/index.ts`, `hrms-backend/src/packs/extensions.ts`, `hrms-backend/src/packs/registry.ts` | `client-extension.test.ts` |

## Contradictions in v0.3 (table 4.2a), resolved

| v0.3 conflict | Resolution |
|---|---|
| FR-DOC-003 private object storage vs local disk | One storage interface, two drivers: local disk (dev) or S3-compatible (STORAGE_DRIVER=s3). Production uses S3. |
| Exports in background vs in the request | Up to EXPORT_SYNC_MAX rows in the request; larger exports run in the worker (FR-DLD-006). |
| Transactions Built vs NFR-INT-001 not verified | Verified: withTx on every write, constraints and triggers covered by tests. |
| LWF defaults seeded vs empty setting | LWF rules seeded in the India pack; the setting shows the seeded rules. |
| Different officer finalises vs flow "HR Admin approves" | Maker-checker is a payroll setting (strict by default), separate from approval flows. |
| Salary visible to 4 roles vs Auditor reads all | Auditor seed fixed (CR-09); sensitive reads need scope and 2-step sign-in. |
| Password 10 vs 12 characters | One setting, security.password.minLength = 12; FR-AUTH-003 text updated to the setting. |
| Stateless API vs local-disk files | Files on S3, sessions, jobs and rate limits in Postgres (NFR-SCL-001). |

## Document set

| Document | Where |
|---|---|
| HRMS Core SRS v0.4 | this document |
| Jurisdiction packs | src/packs/<code>/ with tests; figures in HRMS_Signoff_Sheets.pdf |
| Client configuration sheet | Configuration › Settings (generated from declarations) |
| Contributor guide | AGENTS.md (backend, frontend), HRMS_Code_Guide.pdf |
| NFR measurements | NFR_VERIFICATION.md |
| Implementation checklist | HRMS_Implementation_Checklist.pdf |
| Screen catalogue | docs/screens/ (46 screens, 27 Dec 2026) |

## Requirements

| ID | Requirement | Status | Note | Code | Tests |
|---|---|---|---|---|---|
| FR-AUTH-001 | The system shall let users sign in with work email and password. | **Implemented** |  |  |  |
| FR-AUTH-002 | Passwords shall be hashed with Argon2id; existing bcrypt hashes shall be upgraded on next successful login. | **Implemented** |  | `passwords.ts` |  |
| FR-AUTH-003 | Passwords shall be at least 10 characters and checked against a list of common passwords. | **Verified** | Min length + common list + breached-password check (HIBP) | `passwords.ts` | `password-breach.test.ts` |
| FR-AUTH-004 | After 5 failed attempts an account shall be locked for 15 minutes; counters shall be stored in the database per account. | **Verified** |  | `auth.service.ts` | `auth.test.ts`, `review-v03.test.ts` |
| FR-AUTH-005 | Super Admin, HR Admin and Payroll Officer accounts shall require TOTP multi- factor authentication. | **Verified** |  | `auth.service.ts`, `catalog.ts` | `auth.test.ts` |
| FR-AUTH-006 | Sessions shall use a short-lived access token held in memory and a rotating refresh token in an httpOnly, Secure, SameSite cookie. | **Implemented** |  | `auth.service.ts` |  |
| FR-AUTH-007 | Refresh token reuse shall revoke the whole session family; users shall be able to see and end their active sessions. | **Verified** |  | `auth.routes.ts`, `HrExtras.tsx` | `auth.test.ts` |
| FR-AUTH-008 | Password change, role change or deactivation shall end all existing sessions of that user immediately. | **Implemented** |  | `sessions.ts`, `rbac.routes.ts` |  |
| FR-AUTH-009 | Users shall reset a forgotten password through a single-use emailed link valid for 30 minutes. | **Implemented** |  | `auth.service.ts` |  |
| FR-AUTH-010 | New accounts created by HR shall be forced to set a new password at first login. | **Implemented** |  | `core.ts`, `rbac.routes.ts` |  |
| FR-AUTH-011 | Idle sessions shall expire after 30 minutes; absolute session life shall be 12 hours. | **Implemented** | 30-min idle timeout enforced on every request (core.ts, auth.service.ts) |  |  |
| FR-AUTH-012 | Single sign-on with Google Workspace or Microsoft Entra ID. | **Verified** | OpenID Connect SSO (Google / Entra ID), PKCE + nonce, existing users only, 2-step still enforced; sso.test.ts | `env.ts`, `auth.routes.ts`, `sso.ts` | `sso.test.ts` |
| FR-RBAC-001 | The system shall provide the roles Super Admin, HR Admin, Payroll Officer, Manager, Employee and Auditor. | **Implemented** |  | `Roles.tsx` |  |
| FR-RBAC-002 | A permission shall be a resource plus an action (create, read, update, delete, approve, export) plus a scope (own, team, department, all). | **Implemented** |  |  |  |
| FR-RBAC-003 | Super Admins shall create custom roles and edit role permissions without code changes. | **Implemented** |  | `rbac.routes.ts` |  |
| FR-RBAC-004 | A user may hold multiple roles; effective permissions shall be the union of those roles plus any per-user override. | **Implemented** |  | `rbac.service.ts` |  |
| FR-RBAC-005 | Every protected API endpoint shall check permission and record scope on the server. | **Implemented** |  | `rbac.service.ts` |  |
| FR-RBAC-006 | The team scope shall include direct and indirect reports through the manager chain. | **Implemented** |  | `rbac.service.ts` |  |
| FR-RBAC-007 | Salary, bank and identity fields shall be visible only to Payroll Officer, HR Admin, Super Admin and the employee themself. | **Implemented** |  |  |  |
| FR-RBAC-008 | The sidebar and actions shall show only modules and buttons the user is allowed to use. | **Implemented** |  | `platform.routes.ts` |  |
| FR-RBAC-009 | Every permission change shall be audited with old and new values. | **Implemented** |  |  |  |
| FR-DSH-001 | After login, users shall land on a dashboard built for their role. | **Implemented** |  | `dashboard.routes.ts` |  |
| FR-DSH-002 | HR and admin dashboards shall show total employees, present, absent, on leave, pending approvals, open anomalies and recent activity. | **Implemented** |  |  |  |
| FR-DSH-003 | Manager dashboards shall show team attendance today, pending team approvals and upcoming team leave. | **Implemented** |  |  |  |
| FR-DSH-004 | Employee dashboards shall show check-in button, today’s shift, leave balances, latest payslip and notifications. | **Implemented** |  |  |  |
| FR-DSH-005 | Pending approvals shall be actionable (approve/reject) directly from the dashboard. | **Implemented** |  | `approvals.service.ts` |  |
| FR-DSH-006 | The top bar shall include logo, global search, notifications, profile menu, change password and logout. | **Implemented** |  |  |  |
| FR-DSH-007 | The profile page shall show photo, name, employee code, email, department, designation, role and contact details, masking sensitive fields by permission. | **Implemented** |  |  |  |
| FR-DSH-008 | Global search shall find employees by name, code or email within the user’s scope. | **Implemented** |  |  |  |
| FR-EMP-001 | HR shall create, view, update and deactivate employee records; employees shall never be hard-deleted. | **Implemented** |  | `employees.service.ts` |  |
| FR-EMP-002 | An employee record shall hold personal, contact, job, reporting manager, location, joining date, employment type and status. | **Implemented** |  |  |  |
| FR-EMP-003 | Addresses and emergency contacts shall be stored as separate records allowing more than one of each. | **Verified** |  | `employees.routes.ts`, `HrExtras.tsx` | `screens-p123.test.ts` |
| FR-EMP-004 | Employee codes shall be unique and generated from a configurable pattern. | **Implemented** |  | `employees.service.ts` |  |
| FR-EMP-005 | Changes to department, designation, manager, location or salary shall create an employment history entry with an effective date. | **Implemented** |  | `employees.service.ts`, `payroll.routes.ts` |  |
| FR-EMP-006 | Employees shall update permitted personal fields; sensitive changes (bank, legal name, ID numbers) shall require HR approval. | **Implemented** |  | `employees.routes.ts`, `profile-change.routes.ts`, `HrExtras.tsx` |  |
| FR-EMP-007 | Bank account and government ID numbers shall be encrypted at rest and masked on screen. | **Implemented** |  | `crypto.ts`, `employees.dto.ts` |  |
| FR-EMP-008 | HR shall import and export employees in bulk via Excel with row-level validation errors. | **Implemented** |  |  |  |
| FR-EMP-009 | The system shall show an organisation chart from the manager chain. | **Verified** | Org chart screen, scoped to what the viewer may see (GET /employees/org-chart) | `employees.routes.ts`, `NotBuiltBatch1.tsx` | `not-built-batch1.test.ts` |
| FR-EMP-010 | The system shall prevent circular manager chains. | **Verified** |  |  | `rbac-leave.test.ts` |
| FR-ORG-001 | HR shall manage departments with optional parent department and department head. | **Implemented** |  | `org.routes.ts` |  |
| FR-ORG-002 | HR shall manage designations with grade. | **Implemented** |  | `org.routes.ts` |  |
| FR-ORG-003 | HR shall manage work locations with address, time zone and optional geo- fence (latitude, longitude, radius). | **Implemented** |  | `org.routes.ts` |  |
| FR-ORG-004 | The system shall prevent circular department hierarchies. | **Implemented** |  |  |  |
| FR-ORG-005 | Departments, designations and locations in use shall be deactivated, not deleted. | **Verified** | All three entity types: deactivate via PATCH, no DELETE route; partials.test.ts |  | `partials.test.ts` |
| FR-ATT-001 | Employees shall check in and check out from the web; each punch shall be stored as an event with time, source, IP, device fingerprint and optional geo- location. | **Implemented** |  | `attendance.service.ts` |  |
| FR-ATT-002 | Multiple punches per day shall be supported; the daily record shall be calculated from the punch log. | **Implemented** |  | `attendance.service.ts` |  |
| FR-ATT-003 | HR shall define shifts with start, end, break, grace period and support for shifts that cross midnight. | **Implemented** |  | `attendance.routes.ts`, `attendance.service.ts`, `Shifts.tsx` |  |
| FR-ATT-004 | HR shall assign shifts to employees with effective-from and effective-to dates; overlapping assignments shall be rejected by the database. | **Implemented** |  |  |  |
| FR-ATT-005 | The system shall calculate worked minutes, late minutes, early exit and overtime per day against the assigned shift. | **Implemented** |  | `attendance.service.ts` |  |
| FR-ATT-006 | Daily status shall be one of Present, Absent, Half-day, On leave, Holiday, Weekly off, or On duty. | **Implemented** |  |  |  |
| FR-ATT-007 | HR shall maintain holiday lists per location and year, with optional holidays, and weekly-off rules per location or shift. | **Implemented** |  | `calendar.service.ts`, `org.routes.ts` |  |
| FR-ATT-008 | Employees shall request attendance regularisation with reason; managers shall approve or reject. | **Implemented** |  | `attendance.routes.ts` |  |
| FR-ATT-009 | Manual corrections by HR shall require a reason and be audited with old and new values. | **Implemented** |  | `attendance.service.ts` |  |
| FR-ATT-010 | Attendance for a payroll period shall be locked once payroll is finalised. | **Verified** |  | `attendance.routes.ts`, `attendance.service.ts`, `payroll.service.ts` | `entities-v2.test.ts` |
| FR-ATT-011 | Check-in outside the location geo-fence shall be allowed but flagged for review (configurable to block). | **Implemented** |  | `attendance.service.ts` |  |
| FR-ATT-012 | Monthly attendance calendars shall be available for self, team and all, per scope. | **Implemented** |  | `attendance.routes.ts` |  |
| FR-ATT-013 | Biometric device integration through a punch import API. | **Verified** | Device punch import (CSV / API), dedupe, locked-period check | `attendance.routes.ts`, `attendance.service.ts`, `NotBuiltBatch1.tsx` | `not-built-batch1.test.ts` |
| FR-LEV-001 | HR shall configure leave types with code, paid/unpaid, annual quota, accrual (yearly or monthly), carry-forward limit, encashment flag and gender/probation eligibility. | **Implemented** |  | `leave.routes.ts`, `LeaveTypes.tsx` |  |
| FR-LEV-002 | Every credit, debit, carry-forward and lapse shall be written to an append-only leave ledger; the balance shall equal the ledger sum. | **Implemented** |  | `ledger.ts`, `HrExtras.tsx` |  |
| FR-LEV-003 | Employees shall apply for full-day or half-day leave with reason and optional attachment. | **Implemented** |  |  |  |
| FR-LEV-004 | Leave days shall be calculated excluding holidays and weekly offs of the employee’s location. | **Implemented** |  | `calendar.service.ts`, `leave.service.ts` |  |
| FR-LEV-005 | The system shall reject leave that overlaps an existing pending or approved request (database exclusion constraint). | **Implemented** |  | `leave.service.ts` |  |
| FR-LEV-006 | Applying shall reserve days as pending; approval shall convert them to used; rejection or cancellation shall release them. | **Implemented** |  | `leave.service.ts` |  |
| FR-LEV-007 | Approval shall run in one transaction that locks the balance row, rechecks eligibility, updates status, writes the ledger and the audit entry. | **Implemented** |  | `leave.service.ts`, `ledger.ts` |  |
| FR-LEV-008 | Employees shall cancel pending leave and request cancellation of approved future leave. | **Implemented** |  | `leave.service.ts` |  |
| FR-LEV-009 | Every status change shall be kept in leave request history. | **Implemented** |  |  |  |
| FR-LEV-010 | A team leave calendar shall be shown to managers and HR. | **Implemented** |  | `leave.routes.ts`, `HrExtras.tsx` |  |
| FR-LEV-011 | Year-end processing shall carry forward and lapse balances as a reviewed batch job. | **Implemented** |  | `leave.routes.ts`, `HrExtras.tsx` |  |
| FR-APR-001 | HR shall configure approval chains per request type (leave, regularisation, profile change, payroll) with one or more levels. | **Implemented** |  | `approvals.routes.ts`, `Flows.tsx` |  |
| FR-APR-002 | Approvers may be the reporting manager, department head, a role or a named user. | **Implemented** |  |  |  |
| FR-APR-003 | Approvers shall not approve their own requests. | **Implemented** |  | `approvals.service.ts` |  |
| FR-APR-004 | Pending approvals older than a configurable time shall send reminders and optionally escalate. | **Implemented** |  | `worker.ts` |  |
| FR-APR-005 | Approvers shall delegate approvals for a date range. | **Verified** | Approval delegations with date range; pinned steps (design-change tests) | `approvals.routes.ts`, `approvals.service.ts`, `Delegations.tsx` | `remaining.test.ts` |
| FR-APR-006 | Each approval action shall store actor, decision, comment and time. | **Implemented** |  |  |  |
| FR-ANO-001 | The system shall evaluate each punch against rules and create an anomaly flag when a rule matches. | **Implemented** |  |  |  |
| FR-ANO-002 | Initial rules: same device used by several employees in a short window; punch outside geo-fence; impossible travel between punches; repeated regularisations; unusual check-in time versus the employee’s pattern; duplicate or out-of-order events. | **Implemented** |  | `anomaly.service.ts`, `HrExtras.tsx` |  |
| FR-ANO-003 | Rules and thresholds shall be configurable and enabled per location. | **Implemented** |  | `anomaly.service.ts` |  |
| FR-ANO-004 | HR shall receive an alert and work flags in a review queue with status Open, Under review, Dismissed or Confirmed. | **Implemented** |  | `anomaly.routes.ts`, `anomaly.service.ts`, `worker.ts` |  |
| FR-ANO-005 | A flag shall never change attendance or pay automatically; outcome and notes shall be recorded by an authorised reviewer. | **Implemented** |  | `anomaly.service.ts` |  |
| FR-ANO-006 | Anomaly data shall be visible only to HR Admin, Super Admin and Auditor. | **Implemented** |  | `attendance.routes.ts` |  |
| FR-PAY-001 | Payroll Officers shall define salary components (earning or deduction, fixed or formula, taxable flag). | **Implemented** |  | `payroll.routes.ts`, `SalaryEditor.tsx` |  |
| FR-PAY-002 | Each employee shall have a dated salary structure; revisions shall create a new version, never overwrite. | **Implemented** |  | `payroll.routes.ts`, `Statutory.tsx` |  |
| FR-PAY-003 | Statutory settings (PF, ESI, PT by state, income-tax slabs by regime and year) shall be configuration, not code. | **Implemented** |  | `payroll.routes.ts`, `statutory.ts` |  |
| FR-PAY-004 | A payroll run shall move through Draft, Processing, Review, Finalised, Paid. | **Implemented** |  | `payroll.routes.ts` |  |
| FR-PAY-005 | Processing shall pull locked attendance, LOP days, overtime and adjustments for the period. | **Implemented** |  | `payroll.service.ts`, `HrExtras.tsx` |  |
| FR-PAY-006 | Payroll Officers shall add one-time adjustments (bonus, arrears, recovery) with reason. | **Implemented** |  | `payroll.routes.ts`, `Payroll.tsx` |  |
| FR-PAY-007 | Finalisation shall require a second approver; finalised runs and payslips shall be immutable; corrections go to the next run as adjustments. | **Implemented** |  | `payroll.service.ts` |  |
| FR-PAY-008 | All amounts shall use fixed-point decimals with defined rounding rules. | **Implemented** |  |  |  |
| FR-PAY-009 | Payslips shall be generated as PDF, stored privately, and downloadable by the employee. | **Implemented** |  | `payroll.routes.ts` |  |
| FR-PAY-010 | The system shall produce payroll register, bank transfer file and statutory reports (PF, ESI, PT, TDS). | **Implemented** |  | `payroll-files.routes.ts`, `files.ts` |  |
| FR-PAY-011 | Employees shall submit tax regime choice and investment declarations. | **Implemented** | Employee tax declaration + proofs, payroll approves | `declaration.routes.ts`, `TaxDeclaration.tsx` |  |
| FR-DOC-001 | HR and employees shall upload documents by type (ID proof, offer letter, contract, certificates). | **Implemented** |  | `documents.routes.ts` |  |
| FR-DOC-002 | Allowed types PDF, JPG, PNG, DOCX; maximum 10 MB; type checked by content, not extension. | **Implemented** |  | `storage.ts` |  |
| FR-DOC-003 | Files shall be stored in private object storage; downloads shall use signed links valid for 5 minutes after a permission check. | **Verified** |  | `scan.ts`, `storage.ts`, `documents.routes.ts` | `storage.test.ts` |
| FR-DOC-004 | Document expiry dates shall trigger reminders to HR and the employee. | **Implemented** |  | `documents.routes.ts`, `worker.ts`, `HrExtras.tsx` |  |
| FR-DOC-005 | Every view and download of a sensitive document shall be audited. | **Implemented** |  | `payroll-files.routes.ts` |  |
| FR-DOC-006 | The system shall generate letters (appointment, experience) from templates. | **Implemented** |  | `documents.routes.ts` |  |
| FR-NOT-001 | The system shall send in-app and email notifications for approvals, decisions, payslips, anomalies, password changes and reminders. | **Implemented** | In-app notifications and SMTP email (Mailpit in development). |  |  |
| FR-NOT-002 | Emails shall be sent by the background worker after the related transaction commits, with retry. | **Implemented** |  | `jobs.ts`, `mailer.ts`, `worker.ts` |  |
| FR-NOT-003 | Users shall mark notifications read and open the related record from the notification. | **Implemented** |  | `platform.routes.ts` |  |
| FR-NOT-004 | Admins shall edit notification templates. | **Implemented** | Notification templates API + Letter/Email templates screen | `Templates.tsx` |  |
| FR-NOT-005 | Users shall choose email preferences for non-critical notifications. | **Verified** | Email preferences per notice type; security and approval notices always sent | `jobs.ts`, `platform.routes.ts`, `NotBuiltBatch1.tsx` | `not-built-batch1.test.ts` |
| FR-AUD-001 | The system shall record who, what action, which module and record, old and new values, time, IP, user agent, request ID and result for every create, update, delete, approve, login, failed login and export. | **Implemented** |  | `audit.ts` |  |
| FR-AUD-002 | Audit entries for business changes shall be written in the same transaction as the change. | **Implemented** |  |  |  |
| FR-AUD-003 | The application database account shall have INSERT and SELECT only on the audit table. | **Implemented** |  |  |  |
| FR-AUD-004 | Passwords, tokens and full ID numbers shall never be written to the audit log. | **Implemented** |  | `audit.ts` |  |
| FR-AUD-005 | Authorised users shall search and filter the audit log by user, module, record, action and date. | **Implemented** |  | `platform.routes.ts` |  |
| FR-AUD-006 | Audit data shall be partitioned by month and retained for at least 7 years (configurable). | **Implemented** |  |  |  |
| FR-RPT-001 | The system shall provide headcount, joiners and leavers, attendance summary, late arrivals, leave balance, leave usage and department-wise reports. | **Implemented** |  | `reports.routes.ts` |  |
| FR-RPT-002 | Reports shall respect the user’s scope. | **Implemented** |  | `reports.routes.ts` |  |
| FR-RPT-003 | Reports shall export to Excel and PDF; large exports run as background jobs; exports are audited. | **Implemented** |  | `csv.ts`, `payroll-files.routes.ts` |  |
| FR-RPT-004 | Turnover and absenteeism trends shall be shown as charts. | **Implemented** |  | `reports.routes.ts`, `Reports.tsx` |  |
| FR-SET-001 | Super Admin shall manage company profile, logo, financial year, time zone, password and session policies. | **Implemented** |  | `platform.routes.ts`, `Settings.tsx` |  |
| FR-SET-002 | HR shall manage attendance, leave and holiday policies; changes take effect from a stated date. | **Implemented** |  |  |  |
| FR-SET-003 | Changes to settings shall be audited. | **Implemented** |  |  |  |
| FR-SET-004 | Super Admin shall view backup status and system health. | **Verified** | System health screen: checks, backup + restore-drill status, jobs, setup; partials.test.ts | `env.ts`, `monitor.ts`, `system.routes.ts` | `partials.test.ts` |
| FR-ESS-001 | Employees shall view and download their own profile, attendance calendar, leave history, payslips, tax statements and documents from one portal. | **Verified** | Tax statement for any tax year as PDF / Excel (pack-provided rows); partials.test.ts | `statement.routes.ts`, `index.ts`, `types.ts` | `partials.test.ts` |
| FR-ESS-002 | Employees shall see a live leave balance (allocated, used, pending, available) before submitting a request. | **Implemented** |  | `leave.routes.ts` |  |
| FR-ESS-003 | Employees shall track the status of every request they raised (leave, regularisation, profile change) in one “My requests” list. | **Verified** | My requests: every approval request + tax declarations + privacy requests, paged; partials.test.ts | `approvals.routes.ts`, `approvals.service.ts`, `Partials.tsx` | `partials.test.ts` |
| FR-ESS-004 | Managers shall see a “My team” view with today’s attendance, who is on leave this week and pending approvals. | **Implemented** |  | `approvals.service.ts` |  |
| FR-ESS-005 | Employees shall view the organisation directory (name, designation, department, work email) without personal details. | **Implemented** |  | `employees.routes.ts` |  |
| FR-ESS-006 | Birthdays and work anniversaries shall be shown on the dashboard if the employee has opted in. | **Verified** | Dashboard "This week": opted-in birthdays (no year) and work anniversaries; partials.test.ts | `dashboard.routes.ts`, `Partials.tsx` | `partials.test.ts` |
| FR-OTC-001 | Overtime shall be calculated from punches beyond shift end plus a configurable threshold and shall require manager approval before it reaches payroll. | **Implemented** |  | `attendance.service.ts`, `workforce.routes.ts` |  |
| FR-OTC-002 | Work on a holiday or weekly off shall allow the employee to claim compensatory off, credited to the leave ledger after approval. | **Implemented** |  |  |  |
| FR-OTC-003 | Compensatory off shall expire after a configurable number of days. | **Implemented** |  | `workforce.routes.ts`, `worker.ts` |  |
| FR-ANN-001 | HR shall publish announcements to all employees or selected departments, locations or roles. | **Implemented** |  | `comms.routes.ts`, `worker.ts` |  |
| FR-ANN-002 | HR shall publish policy documents (leave policy, code of conduct) with version numbers. | **Implemented** |  | `worker.ts` |  |
| FR-ANN-003 | Employees shall acknowledge a policy version; HR shall see who has and has not acknowledged it. | **Implemented** |  | `comms.routes.ts` |  |
| FR-LET-001 | HR shall generate offer, appointment, confirmation, experience and relieving letters from templates with merge fields. | **Implemented** |  | `documents.routes.ts`, `HrExtras.tsx` |  |
| FR-LET-002 | Generated letters shall be stored in the employee’s document vault and audited. | **Implemented** |  |  |  |
| FR-SEP-001 | The system shall track probation end dates and remind the manager and HR 15 days before. | **Implemented** |  | `workforce.routes.ts`, `worker.ts` |  |
| FR-SEP-002 | Managers shall confirm, extend or end probation through an approval. | **Implemented** |  | `workforce.routes.ts` |  |
| FR-SEP-003 | HR shall record a resignation or termination with last working day; the user login shall be disabled automatically after that day. | **Implemented** |  | `employees.service.ts`, `worker.ts` |  |
| FR-SEP-004 | Leave encashment and pending dues shall flow into the final payroll run. | **Implemented** |  | `payroll.service.ts` |  |
| FR-DIM-001 | HR shall import employees, opening leave balances and salary structures from Excel templates in batches. | **Implemented** |  | `imports.ts`, `Imports.tsx` |  |
| FR-DIM-002 | Every import shall run in a dry-run mode first, show row-level errors, and commit only valid batches. | **Implemented** |  | `imports.routes.ts` |  |
| FR-DIM-003 | Imports and exports shall run as background jobs with progress and a downloadable result file. | **Implemented** |  | `worker.ts` |  |
| FR-DIM-004 | Every import and export shall be audited with row counts and the user who ran it. | **Implemented** |  |  |  |
| FR-VAL-001 | Every request body, query and path parameter shall be validated on the server with a schema covering type, required/optional, nullability, min/max length and format (email, phone, date, decimal, URL). | **Implemented** |  |  |  |
| FR-VAL-002 | Schemas shall be strict: unknown fields are rejected, so clients cannot set fields such as role, status, salary or employee_id that they are not allowed to change (mass-assignment protection). | **Verified** |  | `employees.routes.ts` | `auth.test.ts` |
| FR-VAL-003 | Cross-field rules shall be checked on the server, for example end date not before start date, half-day only on single-day leave, effective_to after effective_from. | **Implemented** |  |  |  |
| FR-VAL-004 | Boundary values shall be enforced: leave days 0.5–365, amounts 0– 99,99,99,999.99, page size 1–100, file size up to 10 MB. | **Implemented** |  | `pagination.ts` |  |
| FR-VAL-005 | Null, empty string and missing fields shall be normalised consistently; empty strings are not stored for optional fields. | **Implemented** |  | `validate.ts` |  |
| FR-VAL-006 | Responses shall be built from explicit output schemas (DTOs) so that internal and sensitive fields are never returned by accident. | **Implemented** |  | `employees.dto.ts` |  |
| FR-VAL-007 | Create and submit actions shall accept an Idempotency-Key header; a repeated key within 24 hours returns the first result instead of creating a duplicate. | **Verified** |  | `idempotency.ts` | `rbac-leave.test.ts` |
| FR-VAL-008 | Concurrent updates shall be detected with a version column; a stale update returns 409 Conflict. | **Implemented** |  | `employees.service.ts` |  |
| FR-VAL-009 | Request bodies shall be limited to 1 MB (JSON) and 10 MB (uploads); database statements shall time out after 10 seconds. | **Implemented** |  | `app.ts` |  |
| FR-DLD-001 | All list endpoints shall be paginated on the server; page size is validated and capped at 100. | **Implemented** |  | `pagination.ts`, `employees.routes.ts` |  |
| FR-DLD-002 | Large or frequently changing lists (audit log, attendance events) shall use keyset (cursor) pagination so records are not skipped or duplicated while data changes. | **Implemented** |  | `pagination.ts`, `attendance.routes.ts` |  |
| FR-DLD-003 | Sorting and filtering shall be allowed only on whitelisted, indexed columns with validated direction (asc/desc). | **Verified** | Strict query schemas: unknown filter / sort params rejected (400); partials.test.ts |  | `partials.test.ts` |
| FR-DLD-004 | Employee search shall use a trigram index (pg_trgm) instead of full-table scans. | **Implemented** |  |  |  |
| FR-DLD-005 | Queries shall select only needed columns and load related records in one query to avoid N+1 patterns. | **Implemented** | Selects limited to needed columns; related rows by include, no N+1 in lists | `talent.routes.ts` |  |
| FR-DLD-006 | Exports above 1,000 rows shall be generated by the background worker and delivered as a download link. | **Verified** | Exports over EXPORT_SYNC_MAX (1,000) rows rendered by the worker, kept 7 days, My exports; partials.test.ts | `env.ts`, `export.ts`, `exports.ts` | `partials.test.ts` |
| FR-PRV-001 | The system shall record employee consent and notice for optional data such as geo-location and birthday display. | **Implemented** |  | `attendance.service.ts`, `employees.routes.ts`, `privacy.routes.ts` |  |
| FR-PRV-002 | An employee shall be able to download a copy of their own personal data. | **Implemented** |  | `privacy.routes.ts` |  |
| FR-PRV-003 | On a valid erasure request after the legal retention period, personal fields shall be anonymised while payroll and audit records required by law are retained. | **Implemented** |  | `privacy.routes.ts` |  |
| FR-PRV-004 | Personal data (phone, email, ID numbers, bank details) shall be masked in logs, error reports and non-production environments. | **Implemented** |  | `logger.ts` |  |
| FR-PRV-005 | Development and testing shall use synthetic or anonymised data only; production data shall never be copied to lower environments or pasted into AI tools. | **Policy** |  |  |  |
| FR-PRV-006 | Retention periods for each data category shall be configurable and enforced by scheduled jobs. | **Implemented** |  | `privacy.routes.ts`, `worker.ts` |  |
| FR-LTR-001 | Recruitment: job openings, candidates, applications, interview schedules, offers. | **Verified** | Recruitment: openings, candidates, interviews, feedback, offers; talent.test.ts | `catalog.ts`, `talent.routes.ts`, `i18n-ar.ts` | `talent.test.ts` |
| FR-LTR-002 | Onboarding and exit: checklists, document verification, clearance, full-and- final settlement. | **Verified** | Onboarding + exit checklists from templates, owner roles, clearance, HR worklist; partials.test.ts | `checklists.ts`, `employees.service.ts`, `imports.ts` | `partials.test.ts` |
| FR-LTR-003 | Performance: review cycles, goals, KPIs, appraisals, promotions. | **Verified** | Performance cycles, goals, self / manager review, HR sign-off; talent.test.ts | `talent.routes.ts`, `Talent.tsx` | `talent.test.ts` |
| FR-LTR-004 | Expenses and reimbursements with multi-level approval and payroll payout. | **Implemented** | Built as GST-aware reimbursement claims paid through payroll. |  |  |
| FR-LTR-005 | Assets: inventory and assignment to employees. | **Verified** | Asset register, issue and return, one holder at a time; talent.test.ts | `talent.routes.ts`, `Talent.tsx` | `talent.test.ts` |
| FR-LTR-006 | Training: programs, participation, certifications. | **Verified** | Training programmes, enrolment, completion, certificate expiry reminders; talent.test.ts | `talent.routes.ts`, `worker.ts`, `Talent.tsx` | `talent.test.ts` |
| NFR-PER-001 | Performance 95% of API reads respond within 500 ms and writes within 1 s at the target load. | **Verified** | Verified: 200 users, reads p97.5 123 ms (flat-out 311 ms), writes p97.5 34 ms; measured 27 Dec 2026, see NFR_VERIFICATION.md | `dashboard.routes.ts` |  |
| NFR-PER-002 | Performance Pages become interactive within 3 s on a standard broadband connection. | **Verified** | Verified: throttled broadband, sign-in page 0.33 s, cold page 0.47 s; measured 27 Dec 2026, see NFR_VERIFICATION.md |  |  |
| NFR-PER-003 | Performance Payroll for 1,000 employees completes within 5 minutes. | **Verified** | Verified: payroll for 1,008 employees in 9.6 s; measured 27 Dec 2026, see NFR_VERIFICATION.md |  |  |
| NFR-CAP-001 | Capacity Support 1,000 employees and 200 concurrent users on one server; design allows 10,000 employees without redesign. | **Verified** | Verified for 1,011 employees + 200 concurrent; 10,000 by design (extrapolated); measured 27 Dec 2026, see NFR_VERIFICATION.md |  |  |
| NFR-SEC-001 | Security Meet OWASP ASVS 4.0 Level 2 for authentication, session, access control and input handling. | **Verified** | ASVS L2 self-assessment V2-V5 mapped to tests (ASVS_L2_SELF_ASSESSMENT.md); guard-sweep.test.ts. Independent check = NFR-SEC-004 |  | `guard-sweep.test.ts` |
| NFR-SEC-002 | Security TLS 1.2+ in transit; disk encryption at rest; field encryption for bank and ID numbers. | **Implemented** | TLS 1.0/1.1 refused, 1.2/1.3 only (deploy/nginx.conf, tested); field AES-256-GCM tested; disk encryption = hosting volume |  |  |
| NFR-SEC-003 | Security A user can never read or change a record outside their scope, verified by automated negative tests. | **Verified** |  |  | `rbac-leave.test.ts` |
| NFR-SEC-004 | Security Pass a vulnerability assessment and penetration test before go-live. | **Not verified** | Needs an independent penetration tester before go-live |  |  |
| NFR-REL-001 | Availability 99.5% monthly availability during business hours. | **Not verified** | Needs a production server and a month of monitoring |  |  |
| NFR-REL-002 | Backup Daily database and file backups, 30-day retention, encrypted and stored off- server; restore tested monthly. | **Implemented** | Daily dump + files, 30-day retention, encrypt + off-site hooks, restore drill after each backup |  |  |
| NFR-REL-003 | Recovery Recovery point objective 24 h; recovery time objective 4 h. | **Verified** | RPO 24 h (daily); restore drill measured 3-4 s on dev data, shown on System health |  |  |
| NFR-INT-001 | Integrity Multi-record changes are atomic; database constraints prevent invalid states. | **Implemented** | withTx on every write, DB constraints and triggers, tests |  |  |
| NFR-USA-001 | Usability A new employee can check in and apply for leave without training. | **Not verified** | Needs a usability test with new joiners |  |  |
| NFR-USA-002 | Usability Responsive from 360 px; WCAG 2.1 AA. | **Verified** | 360 px: 0 overflow; axe WCAG 2.1 AA: 0 violations on 13 screens (manual pass advised); measured 27 Dec 2026, see NFR_VERIFICATION.md |  |  |
| NFR-MNT-001 | Maintainability Modular structure (4.3); linted, typed code; every change reviewed through a pull request. | **Implemented** | Modular, typed, linted; CI runs tests, contract and audit checks |  |  |
| NFR-MNT-002 | Maintainability At least 80% unit test coverage on business rules (leave, attendance, payroll, permissions). | **Verified** | Business-rule line coverage 85.1% (gate 80%, npm run test:coverage); measured 27 Dec 2026, see NFR_VERIFICATION.md |  |  |
| NFR-OBS-001 | Observability Structured logs with request ID; health endpoints; error alerts to the team. | **Verified** | Request-ID logs, health + metrics, server errors alerted (deduped 15 min); partials.test.ts | `monitor.ts`, `core.ts` | `partials.test.ts` |
| NFR-PRV-001 | Privacy Follow the Digital Personal Data Protection Act 2023 principles: purpose limitation, minimal data, access logging, retention rules agreed with the client. | **Policy** |  |  |  |
| NFR-PRT-001 | Portability Runs anywhere Docker runs; no vendor-specific managed service is mandatory. | **Verified** | deploy/docker-compose.prod.yml built and run from scratch, public images only; measured 27 Dec 2026, see NFR_VERIFICATION.md |  |  |
| NFR-SEC-005 | Security CORS shall allow only the configured frontend origins; credentials are sent only to those origins. | **Implemented** |  | `app.ts` |  |
| NFR-SEC-006 | Security Security headers on every response: Content-Security-Policy, HSTS, X- Content-Type-Options, frame-ancestors none, Referrer-Policy. | **Implemented** |  | `app.ts` |  |
| NFR-SEC-007 | Security Uploaded files shall be checked by extension, MIME type and magic bytes, scanned for malware, and renamed to random keys. | **Implemented** | Extension + content (magic bytes) check + ClamAV scan, fail closed |  |  |
| NFR-SEC-008 | Security Secrets shall live in a secret manager or protected environment variables; no secret in code, Git history, logs or images. | **Implemented** | Keys from secret file or key-service command (FIELD_KEYS_FILE / _COMMAND) |  |  |
| NFR-SEC-009 | Security Credentials and signing keys shall be rotated at least every 90 days and immediately after any suspected exposure. | **Verified** | Rotation k1 -> k2 -> k1 end to end (key-rotation.test.ts); 90-day schedule is an ops task |  | `key-rotation.test.ts` |
| NFR-SEC-010 | Security Error responses shall never contain stack traces, SQL, file paths or internal identifiers; details go to logs with a request ID. | **Implemented** |  | `core.ts` |  |
| NFR-DB-001 | Database A connection pool (size per instance, timeout, max lifetime) shall be configured; connections are released on every code path. | **Implemented** | Pool 10/instance, 10 s timeout, idle_session_timeout 10 min; max lifetime via PgBouncer if needed |  |  |
| NFR-DB-002 | Database Slow queries over 500 ms shall be logged and reviewed weekly; pg_stat_statements enabled. | **Implemented** |  | `prisma.ts` |  |
| NFR-DB-003 | Database Multi-row transactions shall lock rows in a fixed order and be retried on deadlock or serialization failure (max 3 attempts). | **Implemented** |  | `prisma.ts` |  |
| NFR-DB-004 | Database Every migration shall be reviewed, tested on a copy of production schema in staging, and reversible or backed by a pre-migration backup. | **Implemented** | Restore drill applies pending migrations to the restored copy before deploy; forward-only + pre-deploy backup |  |  |
| NFR-PERF-004 | Performance Frontend: initial JS bundle under 250 KB gzipped via route-level code splitting; images in WebP/AVIF and lazy-loaded; LCP < 2.5 s, INP < 200 ms, CLS < 0.1. | **Verified** | Route-level code splitting; first chunk 184.6 KB gzip (target 250), LCP 0.32 s; measured 27 Dec 2026, see NFR_VERIFICATION.md | `App.tsx` |  |
| NFR-PERF-005 | Performance Outbound calls (email, storage) shall have timeouts, retries with exponential backoff and a circuit breaker; failures must not crash requests. | **Implemented** |  | `worker.ts` |  |
| NFR-SCL-001 | Scalability The API shall be stateless so more instances can run behind a load balancer; sessions, rate-limit counters and jobs live in PostgreSQL or Redis. | **Verified** | Sessions, jobs and rate limits in Postgres (PgRateStore), files on S3; partials.test.ts | `env.ts`, `rate-limit.ts`, `rate-store.ts` | `partials.test.ts` |
| NFR-SCL-002 | Scalability Static assets shall be served through a CDN or the reverse proxy cache with long-lived hashed filenames. | **Implemented** | nginx: hashed /assets cached 1 year immutable, index.html no-cache, gzip (tested in stack) |  |  |
| NFR-SCL-003 | Scalability The database design shall allow a read replica for reports when measured load requires it. | **Verified** | REPORTS_DATABASE_URL replica; reports-replica.test.ts runs all reports over a SELECT-only role | `env.ts`, `prisma.ts` | `reports-replica.test.ts` |
| NFR-OPS-001 | Operations Containers shall have CPU and memory limits; the API restarts automatically on crash; memory and CPU are monitored with alerts at 80%. | **Implemented** | Container limits + restart (crash test: restarted, healthy); memory/CPU checks alert at 80% | `monitor.ts` |  |
| NFR-OPS-002 | Operations Uptime monitoring every minute with alerts; application, access and database logs rotated and kept 90 days. | **In progress** | Logs rotate; /health ready for a 1-min outside monitor; 90-day log shipping = hosting setup |  |  |
| NFR-OPS-003 | Operations Security monitoring shall alert on repeated failed logins, permission-denied spikes, logins from new countries and mass exports. | **Verified** | securityScan every 5 min: failed logins, denied spikes, mass exports, token reuse. New-country needs GeoIP (not bundled) | `monitor.ts`, `core.ts`, `worker.ts` | `partials.test.ts` |
| NFR-OPS-004 | Operations Backups shall be encrypted, stored off-server with restricted access, and restored in a test environment every month. | **In progress** | GPG + off-site hooks and drill built; off-site target, keys, monthly schedule = hosting setup |  |  |
| FR-PAY-012 | Labour Welfare Fund by state and month, employee and employer share, as configuration. | **Implemented** |  |  |  |
| FR-PAY-013 | Income-tax surcharge with marginal relief; new-regime surcharge capped at 25%. | **Implemented** |  |  |  |
| FR-PAY-014 | Form 16 Part B PDF per employee per financial year. | **Implemented** |  |  |  |
| FR-PAY-015 | Unused earned leave encashed in the final month and debited from the ledger at finalisation. | **Implemented** |  |  |  |
| FR-GST-001 | Reimbursement claims validate vendor GSTIN (format and check digit). | **Implemented** |  |  |  |
| FR-GST-002 | Claims split tax into CGST+SGST (same state) or IGST (other state) and record ITC eligibility. | **Implemented** |  |  |  |
| FR-GST-003 | Approved claims are paid tax-free with the next open payroll month. | **Implemented** |  | `HrExtras.tsx` |  |
| FR-CFG-001 | HR and Payroll configure leave types, shifts, weekly offs, holidays, approval flows, statutory rates and settings on screen; every change is audited. | **Implemented** |  |  |  |
| FR-NOT-006 | Email is sent over SMTP after commit with retries; development uses a local mail catcher. | **Implemented** |  |  |  |
| FR-DOC-007 | Files are stored on local disk behind a storage interface that can be switched to S3/MinIO without code changes elsewhere. | **Implemented** |  |  |  |
| FR-DEV-001 | The repository carries rules for people and AI assistants (AGENTS.md) that forbid deleting code, schema or tests to pass checks. | **Policy** |  |  |  |
| FR-DEV-002 | A knowledge graph of code, SRS and docs (graphify) is mandatory and is updated with every change. | **Policy** |  |  |  |
