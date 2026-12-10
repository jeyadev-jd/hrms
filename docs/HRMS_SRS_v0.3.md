---
title: HRMS — Software Requirements Specification
version: v0.3 (as-built)
date: 10 December 2026
---

# HRMS — Software Requirements Specification

**Version 0.3 · As-built · 10 December 2026**
Prepared for GM IT Solutions. Supersedes v0.2 (draft).

| Version | Date | Change |
|---|---|---|
| v0.2 | 2026 | Draft requirements, architecture, data model, security design |
| v0.3 | 10 Dec 2026 | Rebuilt from the delivered system: status for every requirement, Indian payroll and GST detail, configuration screens, email, local file storage, development rules, screen catalogue |

## How to read this version

v0.3 keeps every requirement ID from v0.2 and adds a **Status** column:

- **Built** — implemented, and the code cites the requirement ID (see `hrms-backend/docs/SRS_COVERAGE.md` for the files).
- **Partial** — part of the requirement works; the note says what is missing.
- **Not built** — not in the delivered system.
- **Not verified** — mostly non-functional targets (performance, operations, scalability) that need a load test or production setup to confirm.

Current totals: **151** Built, **30** Not verified, **11** Partial, **11** Not built of 203 requirements.

Sections of v0.2 that did not change (permission matrix detail, full ERD, STRIDE threat model, production review checklist) are not repeated here; v0.2 remains the reference for them (`hrms-backend/docs/HRMS_SRS_v0.2.pdf`).

---

## 1. Introduction

### 1.1 Purpose
This document states what the HRMS does as delivered, what is left, and the rules for changing it.

### 1.2 Scope
One web application for a single Indian company: people records, organisation, attendance and shifts, leave, approvals, anomaly review, payroll with Indian statutory deductions, GST-aware reimbursement claims, documents and letters, announcements and policies, reports, bulk import, overtime and comp-off, probation and exit, privacy (DPDP Act 2023), audit, notifications and configuration.

Out of scope for v1 (unchanged from v0.2): recruitment, performance reviews, assets, training, SSO, biometric devices, multi-company.

### 1.3 Users and roles

| Role | Can do |
|---|---|
| Employee | Own profile, attendance, leave, payslips, Form 16, claims, overtime and comp-off, acknowledgements, privacy requests |
| Manager | Everything an Employee can, plus approve the team's requests, see team attendance and reports, propose probation outcomes |
| HR Admin | People, organisation, leave types, shifts, holidays, approval flows, documents and letters, announcements, imports, anomalies, privacy decisions |
| Payroll Officer | Salary structures, statutory configuration, payroll runs, payroll files, claims payout |
| Auditor | Read-only access to records and the audit log |
| Super Admin | Roles and permissions, users, system settings, audit log |

Permission = resource + action + scope (own, team, dept, all). Roles are data and can be edited in Configuration → Roles & users. Super Admin, HR Admin and Payroll Officer must use 2-step sign-in (TOTP).

---

## 2. As-built architecture

| Layer | v0.2 plan | Delivered |
|---|---|---|
| Frontend | React + TypeScript + Vite | React 19, Vite 8, TypeScript (strict), Tailwind CSS v4, react-router 8, TanStack Query 5 |
| API | Node + Express + Prisma | Node 22, Express 5, TypeScript, Prisma 6 (multi-file schema), zod validation |
| Database | PostgreSQL | PostgreSQL 16; hand-written triggers, CHECK and EXCLUDE constraints, monthly audit partitions, least-privilege `hrms_app` role |
| Background work | Worker with outbox | `worker.ts` reads the transactional outbox (`jobs`), retries 5 times; nightly maintenance jobs |
| File storage | MinIO / S3 | **Local disk** (`STORAGE_DIR`) for now, behind `lib/storage.ts`; downloads via HMAC-signed links valid 5 minutes. S3/MinIO is a drop-in later |
| Email | Nodemailer / SES | **SMTP via Nodemailer**; Mailpit in development; TLS required in production |
| PDFs / spreadsheets | — | pdfkit (payslips, Form 16, letters, report PDFs), exceljs (exports, import templates) |
| Tests | Vitest, Supertest | 61 integration and unit tests against a real PostgreSQL test database |

Key mechanisms:
- **Write path:** every change runs in one transaction that also writes the audit row and queues side effects (outbox). Email and notifications go out only after commit.
- **Approvals engine:** one engine for leave, regularisation, profile change, reimbursement, overtime, comp-off, probation and payroll; chains of up to 5 levels per request type, editable on screen.
- **Leave ledger:** append-only ledger with row locks; balances are a cache checked nightly; EXCLUDE constraint blocks overlapping leave.
- **Payroll lock:** finalised runs and payslips cannot be changed (database triggers). The person who processed a run cannot finalise it.

---

## 3. Changes from v0.2

1. **Indian payroll specified in full** (section 4): PF/EPS/EDLI, ESI, Professional Tax by state, Labour Welfare Fund, TDS under both regimes with surcharge and marginal relief, rebate u/s 87A, cess, LOP, leave encashment, Form 16 Part B, statutory files.
2. **GST on reimbursement claims** (section 5) instead of a generic expenses module. Salary itself is outside GST.
3. **Configuration screens** for leave types, shifts and holidays, approval flows, statutory rates, roles and users, settings, and salary revision (section 6).
4. **Email delivery** over SMTP with a development mail catcher.
5. **Local file storage** chosen for the first release; object storage deferred.
6. **Development rules** for people and AI assistants (section 9): no deleting code or schema to pass checks, forward-only migrations, protected security controls, and a mandatory knowledge graph (graphify) kept up to date with every change.

---

## 4. Indian payroll and statutory rules (as built)

All figures below are **seeded defaults stored as data** and editable in Configuration → Statutory with an effective date. Past payslips keep the values they were computed with. **The client's finance team must confirm every figure before go-live.**

### 4.1 Monthly run
Draft → Processing → Review → Finalised → Paid.
1. Create the run for a month.
2. Process: attendance for the month is locked; loss-of-pay (LOP) days are counted (absent = 1, half-day = 0.5, unpaid leave, and optionally days with no attendance); one-time adjustments and approved claims are added.
3. Review: Payroll may override LOP per employee.
4. Finalise: a **different** Payroll Officer approves (maker-checker). Run and payslips become immutable.
5. Mark paid.

### 4.2 Earnings
Salary structure per employee, dated; a revision closes the previous one. Standard split: Basic = 30–80% of gross (default 50%), HRA = 40% (non-metro) or 50% (metro) of Basic, Special Allowance = balance. Pay for the month = monthly amount × (payable days − LOP) ÷ payable days.

### 4.3 Deductions and employer contributions

| Item | Default rule |
|---|---|
| PF (employee) | 12% of PF wage, wage capped at ₹15,000 unless "PF on actual wage" |
| PF (employer) | 12%, of which EPS 8.33% (capped wage) and EPF the balance; EDLI 0.5%, PF admin 0.5% |
| ESI | Covered when fixed monthly gross ≤ ₹21,000; employee 0.75%, employer 3.25%; employees earning ≤ ₹176/day pay no employee share. LOP does not change coverage |
| Professional Tax | Slabs per state and month (e.g. Karnataka ₹200/month, ₹300 in February above ₹25,000; Tamil Nadu converted from half-yearly slabs) |
| Labour Welfare Fund | Tamil Nadu ₹20/₹40 (Dec), Karnataka ₹50/₹100 (Dec), Maharashtra ₹25/₹75 (Jun, Dec), Telangana ₹2/₹5 (Dec), West Bengal ₹3/₹15 (Jun, Dec) — employee/employer |
| TDS | Projected annual taxable income under the chosen regime; monthly TDS = (annual tax − TDS already deducted) ÷ months remaining |

### 4.4 Income tax (FY 2025-26 defaults)

| | New regime | Old regime |
|---|---|---|
| Standard deduction | ₹75,000 | ₹50,000 |
| Rebate u/s 87A | income ≤ ₹12,00,000, up to ₹60,000 | income ≤ ₹5,00,000, up to ₹12,500 |
| Slabs | editable table per FY and regime | editable table per FY and regime |
| Surcharge | 10% > ₹50 L, 15% > ₹1 Cr, 25% > ₹2 Cr (capped at 25%) | as new, plus 37% > ₹5 Cr |
| Marginal relief | applied at each surcharge threshold | same |
| Cess | 4% | 4% |

Old-regime deductions (80C, 80D…) are entered as a declared annual amount on the salary revision.

### 4.5 Exit month
In an employee's last month, unused earned leave is paid at (Basic + DA) ÷ 26 per day, and the encashed days are debited from the leave ledger when the run is finalised. Encashment is currently taxed in full; the exemption (up to ₹25 lakh) is claimed by the employee in their own return.

### 4.6 Outputs
Payslip PDF (net pay in words, lakh/crore), payroll register, NEFT bank file, PF ECR, ESI contribution file, PT report, TDS data for Form 24Q, Form 16 Part B PDF (Part A comes from TRACES). Every export is audited. Employees see only their own finalised payslips; Managers have no payroll access.

---

## 5. GST on reimbursement claims

- Salary paid to employees is outside GST; GST applies only to vendor bills an employee claims back.
- The vendor GSTIN is validated, including the check digit; the state is taken from its first two digits.
- Bill from the company's own state → CGST + SGST (half each); other state → IGST.
- A claim can be marked eligible for input tax credit (ITC); finance gets a GST summary.
- After the manager approves, the claim is paid tax-free with the next open payroll month.

---

## 6. Configuration (new in v0.3)

| Screen | What it does | Who |
|---|---|---|
| Leave types | Code, quota, accrual (yearly/monthly), carry-forward limit, paid/unpaid, encashable, gender limit, allowed during probation | HR |
| Shifts & holidays | Shifts (start, end, break, grace, overtime threshold, night shifts); weekly offs per location (every / nth weekday); holiday list per location and year | HR |
| Approval flows | Up to 5 levels per request type: manager, department head or role; "only if days ≥"; reminder hours | HR, Super Admin |
| Statutory | PF/ESI rates with effective date; PT slabs per state; tax slabs per FY and regime | Payroll |
| Roles & users | Permission grid (resource × action × scope); new roles; assign roles; enable/disable users | Super Admin |
| Settings | Company, GST, password policy, employee code, attendance rules, overtime, comp-off, leave, payroll, LWF, retention | Super Admin, HR |
| Salary revision | New structure from CTC with the standard split, or amount per component | Payroll |

Every save is validated by the API and written to the audit log.

---

## 7. Functional and non-functional requirements with status


### 6.1 Authentication and Sessions

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-AUTH-001 | The system shall let users sign in with work email and password. | M | 1 | **Built** |  |
| FR-AUTH-002 | Passwords shall be hashed with Argon2id; existing bcrypt hashes shall be upgraded on next successful login. | M | 1 | **Built** |  |
| FR-AUTH-003 | Passwords shall be at least 10 characters and checked against a list of common passwords. | M | 1 | **Partial** | Minimum length enforced; common-password list not verified. |
| FR-AUTH-004 | After 5 failed attempts an account shall be locked for 15 minutes; counters shall be stored in the database per account. | M | 1 | **Built** |  |
| FR-AUTH-005 | Super Admin, HR Admin and Payroll Officer accounts shall require TOTP multi- factor authentication. | M | 1 | **Built** |  |
| FR-AUTH-006 | Sessions shall use a short-lived access token held in memory and a rotating refresh token in an httpOnly, Secure, SameSite cookie. | M | 1 | **Built** |  |
| FR-AUTH-007 | Refresh token reuse shall revoke the whole session family; users shall be able to see and end their active sessions. | M | 1 | **Built** |  |
| FR-AUTH-008 | Password change, role change or deactivation shall end all existing sessions of that user immediately. | M | 1 | **Built** |  |
| FR-AUTH-009 | Users shall reset a forgotten password through a single-use emailed link valid for 30 minutes. | M | 1 | **Built** |  |
| FR-AUTH-010 | New accounts created by HR shall be forced to set a new password at first login. | M | 1 | **Built** |  |
| FR-AUTH-011 | Idle sessions shall expire after 30 minutes; absolute session life shall be 12 hours. | S | 1 | **Partial** | Access/refresh lifetimes set; 30-min idle rule not verified. |
| FR-AUTH-012 | Single sign-on with Google Workspace or Microsoft Entra ID. | C | Later | **Not built** |  |

### 6.2 Roles, Permissions and Access Scope

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-RBAC-001 | The system shall provide the roles Super Admin, HR Admin, Payroll Officer, Manager, Employee and Auditor. | M | 1 | **Built** |  |
| FR-RBAC-002 | A permission shall be a resource plus an action (create, read, update, delete, approve, export) plus a scope (own, team, department, all). | M | 1 | **Built** |  |
| FR-RBAC-003 | Super Admins shall create custom roles and edit role permissions without code changes. | M | 1 | **Built** |  |
| FR-RBAC-004 | A user may hold multiple roles; effective permissions shall be the union of those roles plus any per-user override. | M | 1 | **Built** |  |
| FR-RBAC-005 | Every protected API endpoint shall check permission and record scope on the server. | M | 1 | **Built** |  |
| FR-RBAC-006 | The team scope shall include direct and indirect reports through the manager chain. | M | 1 | **Built** |  |
| FR-RBAC-007 | Salary, bank and identity fields shall be visible only to Payroll Officer, HR Admin, Super Admin and the employee themself. | M | 1 | **Built** |  |
| FR-RBAC-008 | The sidebar and actions shall show only modules and buttons the user is allowed to use. | M | 1 | **Built** |  |
| FR-RBAC-009 | Every permission change shall be audited with old and new values. | M | 1 | **Built** |  |

### 6.3 Dashboard, Navigation and Profile

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-DSH-001 | After login, users shall land on a dashboard built for their role. | M | 1 | **Built** |  |
| FR-DSH-002 | HR and admin dashboards shall show total employees, present, absent, on leave, pending approvals, open anomalies and recent activity. | M | 1 | **Built** |  |
| FR-DSH-003 | Manager dashboards shall show team attendance today, pending team approvals and upcoming team leave. | M | 1 | **Built** |  |
| FR-DSH-004 | Employee dashboards shall show check-in button, today’s shift, leave balances, latest payslip and notifications. | M | 1 | **Built** |  |
| FR-DSH-005 | Pending approvals shall be actionable (approve/reject) directly from the dashboard. | S | 1 | **Built** |  |
| FR-DSH-006 | The top bar shall include logo, global search, notifications, profile menu, change password and logout. | M | 1 | **Built** |  |
| FR-DSH-007 | The profile page shall show photo, name, employee code, email, department, designation, role and contact details, masking sensitive fields by permission. | M | 1 | **Built** |  |
| FR-DSH-008 | Global search shall find employees by name, code or email within the user’s scope. | S | 1 | **Built** |  |

### 6.4 Employee Management

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-EMP-001 | HR shall create, view, update and deactivate employee records; employees shall never be hard-deleted. | M | 2 | **Built** |  |
| FR-EMP-002 | An employee record shall hold personal, contact, job, reporting manager, location, joining date, employment type and status. | M | 2 | **Built** |  |
| FR-EMP-003 | Addresses and emergency contacts shall be stored as separate records allowing more than one of each. | M | 2 | **Built** |  |
| FR-EMP-004 | Employee codes shall be unique and generated from a configurable pattern. | M | 2 | **Built** |  |
| FR-EMP-005 | Changes to department, designation, manager, location or salary shall create an employment history entry with an effective date. | M | 2 | **Built** |  |
| FR-EMP-006 | Employees shall update permitted personal fields; sensitive changes (bank, legal name, ID numbers) shall require HR approval. | M | 2 | **Built** |  |
| FR-EMP-007 | Bank account and government ID numbers shall be encrypted at rest and masked on screen. | M | 2 | **Built** |  |
| FR-EMP-008 | HR shall import and export employees in bulk via Excel with row-level validation errors. | S | 2 | **Built** |  |
| FR-EMP-009 | The system shall show an organisation chart from the manager chain. | C | 2 | **Not built** |  |
| FR-EMP-010 | The system shall prevent circular manager chains. | M | 2 | **Built** |  |

### 6.5 Organisation Setup

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-ORG-001 | HR shall manage departments with optional parent department and department head. | M | 2 | **Built** |  |
| FR-ORG-002 | HR shall manage designations with grade. | M | 2 | **Built** |  |
| FR-ORG-003 | HR shall manage work locations with address, time zone and optional geo- fence (latitude, longitude, radius). | M | 2 | **Built** |  |
| FR-ORG-004 | The system shall prevent circular department hierarchies. | M | 2 | **Built** |  |
| FR-ORG-005 | Departments, designations and locations in use shall be deactivated, not deleted. | M | 2 | **Partial** | Not verified for all three entity types. |

### 6.6 Attendance and Shifts

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-ATT-001 | Employees shall check in and check out from the web; each punch shall be stored as an event with time, source, IP, device fingerprint and optional geo- location. | M | 2 | **Built** |  |
| FR-ATT-002 | Multiple punches per day shall be supported; the daily record shall be calculated from the punch log. | M | 2 | **Built** |  |
| FR-ATT-003 | HR shall define shifts with start, end, break, grace period and support for shifts that cross midnight. | M | 2 | **Built** |  |
| FR-ATT-004 | HR shall assign shifts to employees with effective-from and effective-to dates; overlapping assignments shall be rejected by the database. | M | 2 | **Built** |  |
| FR-ATT-005 | The system shall calculate worked minutes, late minutes, early exit and overtime per day against the assigned shift. | M | 2 | **Built** |  |
| FR-ATT-006 | Daily status shall be one of Present, Absent, Half-day, On leave, Holiday, Weekly off, or On duty. | M | 2 | **Built** |  |
| FR-ATT-007 | HR shall maintain holiday lists per location and year, with optional holidays, and weekly-off rules per location or shift. | M | 2 | **Built** |  |
| FR-ATT-008 | Employees shall request attendance regularisation with reason; managers shall approve or reject. | M | 2 | **Built** |  |
| FR-ATT-009 | Manual corrections by HR shall require a reason and be audited with old and new values. | M | 2 | **Built** |  |
| FR-ATT-010 | Attendance for a payroll period shall be locked once payroll is finalised. | M | 2 | **Built** |  |
| FR-ATT-011 | Check-in outside the location geo-fence shall be allowed but flagged for review (configurable to block). | S | 2 | **Built** |  |
| FR-ATT-012 | Monthly attendance calendars shall be available for self, team and all, per scope. | M | 2 | **Built** |  |
| FR-ATT-013 | Biometric device integration through a punch import API. | C | Later | **Not built** |  |

### 6.7 Leave Management

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-LEV-001 | HR shall configure leave types with code, paid/unpaid, annual quota, accrual (yearly or monthly), carry-forward limit, encashment flag and gender/probation eligibility. | M | 2 | **Built** |  |
| FR-LEV-002 | Every credit, debit, carry-forward and lapse shall be written to an append-only leave ledger; the balance shall equal the ledger sum. | M | 2 | **Built** |  |
| FR-LEV-003 | Employees shall apply for full-day or half-day leave with reason and optional attachment. | M | 2 | **Built** |  |
| FR-LEV-004 | Leave days shall be calculated excluding holidays and weekly offs of the employee’s location. | M | 2 | **Built** |  |
| FR-LEV-005 | The system shall reject leave that overlaps an existing pending or approved request (database exclusion constraint). | M | 2 | **Built** |  |
| FR-LEV-006 | Applying shall reserve days as pending; approval shall convert them to used; rejection or cancellation shall release them. | M | 2 | **Built** |  |
| FR-LEV-007 | Approval shall run in one transaction that locks the balance row, rechecks eligibility, updates status, writes the ledger and the audit entry. | M | 2 | **Built** |  |
| FR-LEV-008 | Employees shall cancel pending leave and request cancellation of approved future leave. | M | 2 | **Built** |  |
| FR-LEV-009 | Every status change shall be kept in leave request history. | M | 2 | **Built** |  |
| FR-LEV-010 | A team leave calendar shall be shown to managers and HR. | S | 2 | **Built** |  |
| FR-LEV-011 | Year-end processing shall carry forward and lapse balances as a reviewed batch job. | M | 2 | **Built** |  |

### 6.8 Approval Workflows

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-APR-001 | HR shall configure approval chains per request type (leave, regularisation, profile change, payroll) with one or more levels. | M | 2 | **Built** |  |
| FR-APR-002 | Approvers may be the reporting manager, department head, a role or a named user. | M | 2 | **Built** |  |
| FR-APR-003 | Approvers shall not approve their own requests. | M | 2 | **Built** |  |
| FR-APR-004 | Pending approvals older than a configurable time shall send reminders and optionally escalate. | S | 2 | **Built** |  |
| FR-APR-005 | Approvers shall delegate approvals for a date range. | C | 2 | **Partial** | Delegation not verified end to end. |
| FR-APR-006 | Each approval action shall store actor, decision, comment and time. | M | 2 | **Built** |  |

### 6.9 Attendance Anomaly Detection

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-ANO-001 | The system shall evaluate each punch against rules and create an anomaly flag when a rule matches. | M | 2 | **Built** |  |
| FR-ANO-002 | Initial rules: same device used by several employees in a short window; punch outside geo-fence; impossible travel between punches; repeated regularisations; unusual check-in time versus the employee’s pattern; duplicate or out-of-order events. | M | 2 | **Built** |  |
| FR-ANO-003 | Rules and thresholds shall be configurable and enabled per location. | S | 2 | **Built** |  |
| FR-ANO-004 | HR shall receive an alert and work flags in a review queue with status Open, Under review, Dismissed or Confirmed. | M | 2 | **Built** |  |
| FR-ANO-005 | A flag shall never change attendance or pay automatically; outcome and notes shall be recorded by an authorised reviewer. | M | 2 | **Built** |  |
| FR-ANO-006 | Anomaly data shall be visible only to HR Admin, Super Admin and Auditor. | M | 2 | **Built** |  |

### 6.10 Payroll

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-PAY-001 | Payroll Officers shall define salary components (earning or deduction, fixed or formula, taxable flag). | M | 3 | **Built** |  |
| FR-PAY-002 | Each employee shall have a dated salary structure; revisions shall create a new version, never overwrite. | M | 3 | **Built** |  |
| FR-PAY-003 | Statutory settings (PF, ESI, PT by state, income-tax slabs by regime and year) shall be configuration, not code. | M | 3 | **Built** |  |
| FR-PAY-004 | A payroll run shall move through Draft, Processing, Review, Finalised, Paid. | M | 3 | **Built** |  |
| FR-PAY-005 | Processing shall pull locked attendance, LOP days, overtime and adjustments for the period. | M | 3 | **Built** |  |
| FR-PAY-006 | Payroll Officers shall add one-time adjustments (bonus, arrears, recovery) with reason. | M | 3 | **Built** |  |
| FR-PAY-007 | Finalisation shall require a second approver; finalised runs and payslips shall be immutable; corrections go to the next run as adjustments. | M | 3 | **Built** |  |
| FR-PAY-008 | All amounts shall use fixed-point decimals with defined rounding rules. | M | 3 | **Built** |  |
| FR-PAY-009 | Payslips shall be generated as PDF, stored privately, and downloadable by the employee. | M | 3 | **Built** |  |
| FR-PAY-010 | The system shall produce payroll register, bank transfer file and statutory reports (PF, ESI, PT, TDS). | S | 3 | **Built** |  |
| FR-PAY-011 | Employees shall submit tax regime choice and investment declarations. | C | 3 | **Partial** | Regime and declared deductions are set by HR/Payroll on the salary revision; no employee declaration screen yet. |

### 6.11 Employee Documents

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-DOC-001 | HR and employees shall upload documents by type (ID proof, offer letter, contract, certificates). | M | 2 | **Built** |  |
| FR-DOC-002 | Allowed types PDF, JPG, PNG, DOCX; maximum 10 MB; type checked by content, not extension. | M | 2 | **Built** |  |
| FR-DOC-003 | Files shall be stored in private object storage; downloads shall use signed links valid for 5 minutes after a permission check. | M | 2 | **Built** |  |
| FR-DOC-004 | Document expiry dates shall trigger reminders to HR and the employee. | S | 2 | **Built** |  |
| FR-DOC-005 | Every view and download of a sensitive document shall be audited. | M | 2 | **Built** |  |
| FR-DOC-006 | The system shall generate letters (appointment, experience) from templates. | C | 3 | **Built** |  |

### 6.12 Notifications

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-NOT-001 | The system shall send in-app and email notifications for approvals, decisions, payslips, anomalies, password changes and reminders. | M | 1 | **Built** | In-app notifications and SMTP email (Mailpit in development). |
| FR-NOT-002 | Emails shall be sent by the background worker after the related transaction commits, with retry. | M | 1 | **Built** |  |
| FR-NOT-003 | Users shall mark notifications read and open the related record from the notification. | M | 1 | **Built** |  |
| FR-NOT-004 | Admins shall edit notification templates. | S | 2 | **Not built** |  |
| FR-NOT-005 | Users shall choose email preferences for non-critical notifications. | C | 2 | **Not built** |  |

### 6.13 Audit Log

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-AUD-001 | The system shall record who, what action, which module and record, old and new values, time, IP, user agent, request ID and result for every create, update, delete, approve, login, failed login and export. | M | 1 | **Built** |  |
| FR-AUD-002 | Audit entries for business changes shall be written in the same transaction as the change. | M | 1 | **Built** |  |
| FR-AUD-003 | The application database account shall have INSERT and SELECT only on the audit table. | M | 1 | **Built** |  |
| FR-AUD-004 | Passwords, tokens and full ID numbers shall never be written to the audit log. | M | 1 | **Built** |  |
| FR-AUD-005 | Authorised users shall search and filter the audit log by user, module, record, action and date. | M | 1 | **Built** |  |
| FR-AUD-006 | Audit data shall be partitioned by month and retained for at least 7 years (configurable). | S | 1 | **Built** |  |

### 6.14 Reports and Analytics

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-RPT-001 | The system shall provide headcount, joiners and leavers, attendance summary, late arrivals, leave balance, leave usage and department-wise reports. | M | 2 | **Built** |  |
| FR-RPT-002 | Reports shall respect the user’s scope. | M | 2 | **Built** |  |
| FR-RPT-003 | Reports shall export to Excel and PDF; large exports run as background jobs; exports are audited. | M | 2 | **Built** |  |
| FR-RPT-004 | Turnover and absenteeism trends shall be shown as charts. | S | 3 | **Built** |  |

### 6.15 Settings

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-SET-001 | Super Admin shall manage company profile, logo, financial year, time zone, password and session policies. | M | 1 | **Built** |  |
| FR-SET-002 | HR shall manage attendance, leave and holiday policies; changes take effect from a stated date. | M | 2 | **Built** |  |
| FR-SET-003 | Changes to settings shall be audited. | M | 1 | **Built** |  |
| FR-SET-004 | Super Admin shall view backup status and system health. | S | 4 | **Not built** |  |

### 6.16 Employee Self-Service Portal

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-ESS-001 | Employees shall view and download their own profile, attendance calendar, leave history, payslips, tax statements and documents from one portal. | M | 2 | **Partial** | Profile, attendance, leave, payslips, Form 16 available; tax statement view not separate. |
| FR-ESS-002 | Employees shall see a live leave balance (allocated, used, pending, available) before submitting a request. | M | 2 | **Built** |  |
| FR-ESS-003 | Employees shall track the status of every request they raised (leave, regularisation, profile change) in one “My requests” list. | M | 2 | **Partial** |  |
| FR-ESS-004 | Managers shall see a “My team” view with today’s attendance, who is on leave this week and pending approvals. | M | 2 | **Built** |  |
| FR-ESS-005 | Employees shall view the organisation directory (name, designation, department, work email) without personal details. | S | 2 | **Built** |  |
| FR-ESS-006 | Birthdays and work anniversaries shall be shown on the dashboard if the employee has opted in. | C | 2 | **Not built** |  |

### 6.17 Overtime and Compensatory Off

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-OTC-001 | Overtime shall be calculated from punches beyond shift end plus a configurable threshold and shall require manager approval before it reaches payroll. | M | 2 | **Built** |  |
| FR-OTC-002 | Work on a holiday or weekly off shall allow the employee to claim compensatory off, credited to the leave ledger after approval. | S | 2 | **Built** |  |
| FR-OTC-003 | Compensatory off shall expire after a configurable number of days. | S | 2 | **Built** |  |

### 6.18 Announcements and Policy Acknowledgement

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-ANN-001 | HR shall publish announcements to all employees or selected departments, locations or roles. | M | 2 | **Built** |  |
| FR-ANN-002 | HR shall publish policy documents (leave policy, code of conduct) with version numbers. | M | 2 | **Built** |  |
| FR-ANN-003 | Employees shall acknowledge a policy version; HR shall see who has and has not acknowledged it. | S | 2 | **Built** |  |

### 6.19 Letters and Templates

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-LET-001 | HR shall generate offer, appointment, confirmation, experience and relieving letters from templates with merge fields. | S | 3 | **Built** |  |
| FR-LET-002 | Generated letters shall be stored in the employee’s document vault and audited. | S | 3 | **Built** |  |

### 6.20 Probation, Confirmation and Separation (basic)

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-SEP-001 | The system shall track probation end dates and remind the manager and HR 15 days before. | M | 2 | **Built** |  |
| FR-SEP-002 | Managers shall confirm, extend or end probation through an approval. | S | 2 | **Built** |  |
| FR-SEP-003 | HR shall record a resignation or termination with last working day; the user login shall be disabled automatically after that day. | M | 2 | **Built** |  |
| FR-SEP-004 | Leave encashment and pending dues shall flow into the final payroll run. | S | 3 | **Built** |  |

### 6.21 Data Import, Export and Migration

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-DIM-001 | HR shall import employees, opening leave balances and salary structures from Excel templates in batches. | M | 2 | **Built** |  |
| FR-DIM-002 | Every import shall run in a dry-run mode first, show row-level errors, and commit only valid batches. | M | 2 | **Built** |  |
| FR-DIM-003 | Imports and exports shall run as background jobs with progress and a downloadable result file. | M | 2 | **Built** |  |
| FR-DIM-004 | Every import and export shall be audited with row counts and the user who ran it. | M | 2 | **Built** |  |

### 6.22 Backend Validation and Data Handling

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-VAL-001 | Every request body, query and path parameter shall be validated on the server with a schema covering type, required/optional, nullability, min/max length and format (email, phone, date, decimal, URL). | M | 1 | **Built** |  |
| FR-VAL-002 | Schemas shall be strict: unknown fields are rejected, so clients cannot set fields such as role, status, salary or employee_id that they are not allowed to change (mass-assignment protection). | M | 1 | **Built** |  |
| FR-VAL-003 | Cross-field rules shall be checked on the server, for example end date not before start date, half-day only on single-day leave, effective_to after effective_from. | M | 1 | **Built** |  |
| FR-VAL-004 | Boundary values shall be enforced: leave days 0.5–365, amounts 0– 99,99,99,999.99, page size 1–100, file size up to 10 MB. | M | 1 | **Built** |  |
| FR-VAL-005 | Null, empty string and missing fields shall be normalised consistently; empty strings are not stored for optional fields. | M | 1 | **Built** |  |
| FR-VAL-006 | Responses shall be built from explicit output schemas (DTOs) so that internal and sensitive fields are never returned by accident. | M | 1 | **Built** |  |
| FR-VAL-007 | Create and submit actions shall accept an Idempotency-Key header; a repeated key within 24 hours returns the first result instead of creating a duplicate. | M | 1 | **Built** |  |
| FR-VAL-008 | Concurrent updates shall be detected with a version column; a stale update returns 409 Conflict. | M | 1 | **Built** |  |
| FR-VAL-009 | Request bodies shall be limited to 1 MB (JSON) and 10 MB (uploads); database statements shall time out after 10 seconds. | M | 1 | **Built** |  |

### 6.23 Pagination, Search and Data Loading

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-DLD-001 | All list endpoints shall be paginated on the server; page size is validated and capped at 100. | M | 1 | **Built** |  |
| FR-DLD-002 | Large or frequently changing lists (audit log, attendance events) shall use keyset (cursor) pagination so records are not skipped or duplicated while data changes. | M | 1 | **Built** |  |
| FR-DLD-003 | Sorting and filtering shall be allowed only on whitelisted, indexed columns with validated direction (asc/desc). | M | 1 | **Partial** |  |
| FR-DLD-004 | Employee search shall use a trigram index (pg_trgm) instead of full-table scans. | S | 2 | **Built** |  |
| FR-DLD-005 | Queries shall select only needed columns and load related records in one query to avoid N+1 patterns. | M | 1 | **Partial** |  |
| FR-DLD-006 | Exports above 1,000 rows shall be generated by the background worker and delivered as a download link. | M | 2 | **Partial** | Exports are generated in the request, not by the worker. |

### 6.24 Privacy and Data Protection

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-PRV-001 | The system shall record employee consent and notice for optional data such as geo-location and birthday display. | M | 2 | **Built** |  |
| FR-PRV-002 | An employee shall be able to download a copy of their own personal data. | S | 2 | **Built** |  |
| FR-PRV-003 | On a valid erasure request after the legal retention period, personal fields shall be anonymised while payroll and audit records required by law are retained. | S | 4 | **Built** |  |
| FR-PRV-004 | Personal data (phone, email, ID numbers, bank details) shall be masked in logs, error reports and non-production environments. | M | 1 | **Built** |  |
| FR-PRV-005 | Development and testing shall use synthetic or anonymised data only; production data shall never be copied to lower environments or pasted into AI tools. | M | 1 | **Built** |  |
| FR-PRV-006 | Retention periods for each data category shall be configurable and enforced by scheduled jobs. | S | 4 | **Built** |  |

### 6.25 Later-Phase Modules (summary)

| ID | Requirement | Pri | Phase | Status | Note |
|---|---|---|---|---|---|
| FR-LTR-001 | Recruitment: job openings, candidates, applications, interview schedules, offers. | C | Later | **Not built** |  |
| FR-LTR-002 | Onboarding and exit: checklists, document verification, clearance, full-and- final settlement. | C | Later | **Partial** | Final-month leave encashment built; checklists and clearance not built. |
| FR-LTR-003 | Performance: review cycles, goals, KPIs, appraisals, promotions. | C | Later | **Not built** |  |
| FR-LTR-004 | Expenses and reimbursements with multi-level approval and payroll payout. | C | Later | **Built** | Built as GST-aware reimbursement claims paid through payroll. |
| FR-LTR-005 | Assets: inventory and assignment to employees. | C | Later | **Not built** |  |
| FR-LTR-006 | Training: programs, participation, certifications. | C | Later | **Not built** |  |
| NFR-PER-001 | Performance 95% of API reads respond within 500 ms and writes within 1 s at the target load. |  |  | **Not verified** |  |
| NFR-PER-002 | Performance Pages become interactive within 3 s on a standard broadband connection. |  |  | **Not verified** |  |
| NFR-PER-003 | Performance Payroll for 1,000 employees completes within 5 minutes. |  |  | **Not verified** |  |
| NFR-CAP-001 | Capacity Support 1,000 employees and 200 concurrent users on one server; design allows 10,000 employees without redesign. |  |  | **Not verified** |  |
| NFR-SEC-001 | Security Meet OWASP ASVS 4.0 Level 2 for authentication, session, access control and input handling. |  |  | **Not verified** |  |
| NFR-SEC-002 | Security TLS 1.2+ in transit; disk encryption at rest; field encryption for bank and ID numbers. |  |  | **Not verified** |  |
| NFR-SEC-003 | Security A user can never read or change a record outside their scope, verified by automated negative tests. |  |  | **Built** |  |
| NFR-SEC-004 | Security Pass a vulnerability assessment and penetration test before go-live. |  |  | **Not verified** |  |
| NFR-REL-001 | Availability 99.5% monthly availability during business hours. |  |  | **Not verified** |  |
| NFR-REL-002 | Backup Daily database and file backups, 30-day retention, encrypted and stored off- server; restore tested monthly. |  |  | **Not verified** |  |
| NFR-REL-003 | Recovery Recovery point objective 24 h; recovery time objective 4 h. |  |  | **Not verified** |  |
| NFR-INT-001 | Integrity Multi-record changes are atomic; database constraints prevent invalid states. |  |  | **Not verified** |  |
| NFR-USA-001 | Usability A new employee can check in and apply for leave without training. |  |  | **Not verified** |  |
| NFR-USA-002 | Usability Responsive from 360 px; WCAG 2.1 AA. |  |  | **Not verified** |  |
| NFR-MNT-001 | Maintainability Modular structure (4.3); linted, typed code; every change reviewed through a pull request. |  |  | **Not verified** |  |
| NFR-MNT-002 | Maintainability At least 80% unit test coverage on business rules (leave, attendance, payroll, permissions). |  |  | **Not verified** |  |
| NFR-OBS-001 | Observability Structured logs with request ID; health endpoints; error alerts to the team. |  |  | **Not verified** |  |
| NFR-PRV-001 | Privacy Follow the Digital Personal Data Protection Act 2023 principles: purpose limitation, minimal data, access logging, retention rules agreed with the client. |  |  | **Built** |  |
| NFR-PRT-001 | Portability Runs anywhere Docker runs; no vendor-specific managed service is mandatory. |  |  | **Not verified** |  |
| NFR-SEC-005 | Security CORS shall allow only the configured frontend origins; credentials are sent only to those origins. |  |  | **Built** |  |
| NFR-SEC-006 | Security Security headers on every response: Content-Security-Policy, HSTS, X- Content-Type-Options, frame-ancestors none, Referrer-Policy. |  |  | **Built** |  |
| NFR-SEC-007 | Security Uploaded files shall be checked by extension, MIME type and magic bytes, scanned for malware, and renamed to random keys. |  |  | **Not verified** |  |
| NFR-SEC-008 | Security Secrets shall live in a secret manager or protected environment variables; no secret in code, Git history, logs or images. |  |  | **Not verified** |  |
| NFR-SEC-009 | Security Credentials and signing keys shall be rotated at least every 90 days and immediately after any suspected exposure. |  |  | **Not verified** |  |
| NFR-SEC-010 | Security Error responses shall never contain stack traces, SQL, file paths or internal identifiers; details go to logs with a request ID. |  |  | **Built** |  |
| NFR-DB-001 | Database A connection pool (size per instance, timeout, max lifetime) shall be configured; connections are released on every code path. |  |  | **Not verified** |  |
| NFR-DB-002 | Database Slow queries over 500 ms shall be logged and reviewed weekly; pg_stat_statements enabled. |  |  | **Built** |  |
| NFR-DB-003 | Database Multi-row transactions shall lock rows in a fixed order and be retried on deadlock or serialization failure (max 3 attempts). |  |  | **Built** |  |
| NFR-DB-004 | Database Every migration shall be reviewed, tested on a copy of production schema in staging, and reversible or backed by a pre-migration backup. |  |  | **Not verified** |  |
| NFR-PERF-004 | Performance Frontend: initial JS bundle under 250 KB gzipped via route-level code splitting; images in WebP/AVIF and lazy-loaded; LCP < 2.5 s, INP < 200 ms, CLS < 0.1. |  |  | **Not verified** |  |
| NFR-PERF-005 | Performance Outbound calls (email, storage) shall have timeouts, retries with exponential backoff and a circuit breaker; failures must not crash requests. |  |  | **Built** |  |
| NFR-SCL-001 | Scalability The API shall be stateless so more instances can run behind a load balancer; sessions, rate-limit counters and jobs live in PostgreSQL or Redis. |  |  | **Not verified** |  |
| NFR-SCL-002 | Scalability Static assets shall be served through a CDN or the reverse proxy cache with long-lived hashed filenames. |  |  | **Not verified** |  |
| NFR-SCL-003 | Scalability The database design shall allow a read replica for reports when measured load requires it. |  |  | **Not verified** |  |
| NFR-OPS-001 | Operations Containers shall have CPU and memory limits; the API restarts automatically on crash; memory and CPU are monitored with alerts at 80%. |  |  | **Not verified** |  |
| NFR-OPS-002 | Operations Uptime monitoring every minute with alerts; application, access and database logs rotated and kept 90 days. |  |  | **Not verified** |  |
| NFR-OPS-003 | Operations Security monitoring shall alert on repeated failed logins, permission-denied spikes, logins from new countries and mass exports. |  |  | **Not verified** |  |
| NFR-OPS-004 | Operations Backups shall be encrypted, stored off-server with restricted access, and restored in a test environment every month. |  |  | **Not verified** |  |

### 7.x New requirements in v0.3

| ID | Requirement | Status |
|---|---|---|
| FR-PAY-012 | Labour Welfare Fund by state and month, employee and employer share, as configuration. | **Built** |
| FR-PAY-013 | Income-tax surcharge with marginal relief; new-regime surcharge capped at 25%. | **Built** |
| FR-PAY-014 | Form 16 Part B PDF per employee per financial year. | **Built** |
| FR-PAY-015 | Unused earned leave encashed in the final month and debited from the ledger at finalisation. | **Built** |
| FR-GST-001 | Reimbursement claims validate vendor GSTIN (format and check digit). | **Built** |
| FR-GST-002 | Claims split tax into CGST+SGST (same state) or IGST (other state) and record ITC eligibility. | **Built** |
| FR-GST-003 | Approved claims are paid tax-free with the next open payroll month. | **Built** |
| FR-CFG-001 | HR and Payroll configure leave types, shifts, weekly offs, holidays, approval flows, statutory rates and settings on screen; every change is audited. | **Built** |
| FR-NOT-006 | Email is sent over SMTP after commit with retries; development uses a local mail catcher. | **Built** |
| FR-DOC-007 | Files are stored on local disk behind a storage interface that can be switched to S3/MinIO without code changes elsewhere. | **Built** |
| FR-DEV-001 | The repository carries rules for people and AI assistants (AGENTS.md) that forbid deleting code, schema or tests to pass checks. | **Built** |
| FR-DEV-002 | A knowledge graph of code, SRS and docs (graphify) is mandatory and is updated with every change. | **Built** |


---

## 8. Screen catalogue

Captured from the running system on 10 December 2026 with synthetic demo data. Videos of each role's walkthrough are in `docs/videos/`.


**Forgot password**

![Forgot password](screens/00-forgot-password.png)


**Login**

![Login](screens/00-login.png)


**Employee dashboard**

![Employee dashboard](screens/01-employee-dashboard.png)


**Employee attendance**

![Employee attendance](screens/02-employee-attendance.png)


**Employee leave**

![Employee leave](screens/03-employee-leave.png)


**Employee payslips**

![Employee payslips](screens/04-employee-payslips.png)


**Employee reimbursements**

![Employee reimbursements](screens/05-employee-reimbursements.png)


**Employee announcements**

![Employee announcements](screens/06-employee-announcements.png)


**Employee privacy**

![Employee privacy](screens/07-employee-privacy.png)


**Employee profile**

![Employee profile](screens/08-employee-profile.png)


**Manager dashboard**

![Manager dashboard](screens/09-manager-dashboard.png)


**Manager approvals**

![Manager approvals](screens/10-manager-approvals.png)


**Manager employees**

![Manager employees](screens/11-manager-employees.png)


**Manager reports**

![Manager reports](screens/12-manager-reports.png)


**Manager attendance**

![Manager attendance](screens/13-manager-attendance.png)


**Hr dashboard**

![Hr dashboard](screens/14-hr-dashboard.png)


**Hr employees**

![Hr employees](screens/15-hr-employees.png)


**Hr employee detail**

![Hr employee detail](screens/16-hr-employee-detail.png)


**Hr employee salary**

![Hr employee salary](screens/17-hr-employee-salary.png)


**Hr employee documents**

![Hr employee documents](screens/18-hr-employee-documents.png)


**Hr org**

![Hr org](screens/19-hr-org.png)


**Hr configuration: leave types**

![Hr configuration: leave types](screens/20-hr-config-leave-types.png)


**Hr configuration: shifts**

![Hr configuration: shifts](screens/21-hr-config-shifts.png)


**Hr configuration: approval flows**

![Hr configuration: approval flows](screens/22-hr-config-approval-flows.png)


**Hr announcements**

![Hr announcements](screens/23-hr-announcements.png)


**Hr reports**

![Hr reports](screens/24-hr-reports.png)


**Hr imports**

![Hr imports](screens/25-hr-imports.png)


**Hr anomalies**

![Hr anomalies](screens/26-hr-anomalies.png)


**Payroll payroll**

![Payroll payroll](screens/27-payroll-payroll.png)


**Payroll configuration: statutory**

![Payroll configuration: statutory](screens/28-payroll-config-statutory.png)


**Payroll reimbursements**

![Payroll reimbursements](screens/29-payroll-reimbursements.png)


**Admin configuration: roles**

![Admin configuration: roles](screens/30-admin-config-roles.png)


**Admin configuration: settings**

![Admin configuration: settings](screens/31-admin-config-settings.png)


**Admin audit**

![Admin audit](screens/32-admin-audit.png)


**Admin privacy**

![Admin privacy](screens/33-admin-privacy.png)


---

## 9. Development rules

Full text: `hrms-backend/AGENTS.md` and `hrms-frontend/AGENTS.md`. In short:
- Install graphify (`uv tool install graphifyy`, then `graphify install --platform claude`). Query the graph before a change; update it after every change (`hrms-backend/scripts/project-graph.sh`, and `/graphify hrms-backend --update` when docs change).
- Never delete working code, screens or tests to make a check pass.
- Never remove schema; every change is a new forward migration; never reset shared databases.
- Do not weaken the listed security and integrity controls.
- No real personal data or secrets in the repository.

---

## 10. Open items

1. Finance team to confirm all statutory figures (PF, ESI, PT, LWF, tax slabs, surcharge).
2. Production hosting: object storage, SMTP provider, backups, monitoring, TLS edge (v0.2 §10 targets).
3. Not built: SSO, biometric import API, organisation chart, birthdays on dashboard, notification templates and preferences, backup status screen, employee tax-declaration screen, worker-generated large exports, later-phase modules.
4. Performance, scalability and operations targets need a load test and a staging environment.
5. Open data decision from v0.2: single company vs multi-company.
