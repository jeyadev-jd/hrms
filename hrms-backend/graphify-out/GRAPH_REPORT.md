# Graph Report - hrms-backend  (2026-12-23)

## Corpus Check
- 132 files · ~114,137 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 15 file(s) not represented in the graph (top: .prisma 10, (none) 2, .ttf 2)

## Summary
- 1711 nodes · 5349 edges · 89 communities (80 shown, 9 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 91 edges (avg confidence: 0.83)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- app.ts
- workforce.routes.ts
- App.tsx
- Card()
- hrms-frontend/package.json
- Roles.tsx
- Button()
- attendance.routes.ts
- payroll.service.ts
- api()
- ui.tsx
- leave.routes.ts
- in/calculators.ts
- review-v03.test.ts
- ae/index.ts
- payroll.routes.ts
- in/index.ts
- package.json
- in/gst.ts
- Select()
- HRMS SRS v0.2
- build-graph.py
- Hardening items from reference implementation
- auth.service.ts
- compilerOptions
- dependencies
- packs-uae.test.ts
- db
- SRS area RBAC
- sessions.ts
- lib/settings.ts
- reference-engine.ts
- SRS area VAL
- SRS coverage report
- compilerOptions
- seed.ts
- SRS area LEV
- SRS area PAY
- storage.ts
- Append-only audit log
- AGENTS.md — HRMS frontend
- SRS area APR
- HRMS Backend AGENTS.md
- auth.routes.ts
- compilerOptions
- FR-ATT-010: Attendance for a payroll period shall be locked
- SRS area DOC
- SRS area SEC
- SRS area ATT
- Security and Integrity Controls
- export.ts
- employees.dto.ts
- SRS area EMP
- files.ts
- SRS area DSH
- README — HRMS Backend
- SRS area AUTH
- Entities.tsx
- core-neutral.test.ts
- scripts
- Access scope (own/team/department/all)
- SRS area NOT
- SRS area ESS
- SRS area LTR
- SRS area ANO
- SRS area ORG
- mailer.ts
- otplib
- SRS area DIM
- Payslip PDF
- SRS area DLD
- .oxlintrc.json
- Append-Only Audit Logs
- FR-PRV-005: Development and testing shall use synthetic or a
- SRS area OTC
- Fonts NOTICE
- SRS area DB
- SRS area OPS
- SRS area SET
- SRS area SCL
- hrms-frontend/tsconfig.json
- prisma
- Docker Compose + nginx + Let's Encrypt deployment
- React 19 + TypeScript + Vite frontend
- CLAUDE.md (imports AGENTS.md)
- Pino logs, Sentry, health/ready endpoints
- Vitest, Supertest, Playwright

## God Nodes (most connected - your core abstractions)
1. `api()` - 117 edges
2. `Button()` - 77 edges
3. `audit()` - 69 edges
4. `Card()` - 57 edges
5. `Field()` - 55 edges
6. `Input()` - 54 edges
7. `withTx()` - 52 edges
8. `ymd()` - 50 edges
9. `notFound()` - 49 edges
10. `prisma` - 49 edges

## Surprising Connections (you probably didn't know these)
- `Payroll run workflow (create→lop→process→finalise→files→mark-paid)` --implements--> `SRS area PAY`  [INFERRED]
  README.md → docs/HRMS_SRS_v0.2.txt
- `Not done yet (OT pay, Form16, MinIO, reports, OpenAPI, email transport)` --references--> `SRS area DOC`  [INFERRED]
  README.md → docs/HRMS_SRS_v0.2.txt
- `Auditor` --references--> `SRS area RBAC`  [EXTRACTED]
  docs/HRMS_SRS_v0.2.txt → docs/HRMS_SRS_v0.2.txt
- `Employee document vault` --implements--> `SRS area DOC`  [EXTRACTED]
  docs/HRMS_SRS_v0.2.txt → docs/HRMS_SRS_v0.2.txt
- `Role-based dashboard` --implements--> `SRS area DSH`  [EXTRACTED]
  docs/HRMS_SRS_v0.2.txt → docs/HRMS_SRS_v0.2.txt

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **New Approval Type Registration** — hrms_backend_agents_approvals, hrms_backend_agents_handwritten_sql, hrms_backend_agents_forward_only_migrations, hrms_backend_agents_hrms_frontend [EXTRACTED 1.00]
- **Leave request and approval flow** — docs_hrms_srs_v0_2_leave_reservation, docs_hrms_srs_v0_2_exclusion_constraint, docs_hrms_srs_v0_2_row_lock_approval, docs_hrms_srs_v0_2_leave_ledger, docs_hrms_srs_v0_2_audit_same_transaction, docs_hrms_srs_v0_2_notification_after_commit [EXTRACTED 1.00]
- **Monthly payroll run flow** — docs_hrms_srs_v0_2_attendance_lock, docs_hrms_srs_v0_2_payroll_run_states, docs_hrms_srs_v0_2_statutory_config, docs_hrms_srs_v0_2_payroll_adjustments, docs_hrms_srs_v0_2_maker_checker, docs_hrms_srs_v0_2_payroll_lock, docs_hrms_srs_v0_2_payslip_pdf, docs_hrms_srs_v0_2_bank_transfer_file [EXTRACTED 1.00]
- **Attendance punch and anomaly review** — docs_hrms_srs_v0_2_punch_event_log, docs_hrms_srs_v0_2_shift_assignment, docs_hrms_srs_v0_2_anomaly_rules, docs_hrms_srs_v0_2_anomaly_review_queue, docs_hrms_srs_v0_2_role_hr_admin [EXTRACTED 1.00]
- **Payroll input pipeline (attendance, leave, payroll)** — docs_srs_coverage_fr_att, docs_srs_coverage_fr_lev, docs_srs_coverage_fr_pay [EXTRACTED 1.00]

## Communities (89 total, 9 thin omitted)

### Community 0 - "app.ts"
Cohesion: 0.04
Nodes (97): Versioned policy acknowledgement, express, @prisma/client, zod, createApp(), parsed, policy, schema (+89 more)

### Community 1 - "workforce.routes.ts"
Cohesion: 0.07
Nodes (74): Probation tracking and confirmation, audit(), encrypt(), toDate(), conflict(), unprocessable(), notify(), withTx() (+66 more)

### Community 2 - "App.tsx"
Cohesion: 0.08
Nodes (43): react, react-router, App(), Boot(), Guest(), qc, RequireAuth(), GmLogo() (+35 more)

### Community 3 - "Card()"
Cohesion: 0.11
Nodes (47): Card(), PageHeader(), Pager(), Status(), Table(), qs(), can(), useCan() (+39 more)

### Community 4 - "hrms-frontend/package.json"
Cohesion: 0.05
Nodes (51): dependencies, clsx@^2.1.1, @fontsource-variable/manrope@^5.3.2, @fontsource-variable/space-grotesk@^5.3.1, @hookform/resolvers@^7.0.13, lucide-react@^1.89.0, qrcode.react@^4.2.0, react@^19.3.1 (+43 more)

### Community 5 - "Roles.tsx"
Cohesion: 0.08
Nodes (39): lucide-react, @tanstack/react-query, T, toast, Toasts(), useToasts, hm(), time() (+31 more)

### Community 6 - "Button()"
Cohesion: 0.13
Nodes (35): Button(), Empty(), ErrorText(), Field(), Input(), Modal(), Textarea(), titleCase() (+27 more)

### Community 7 - "attendance.routes.ts"
Cohesion: 0.10
Nodes (39): distanceM(), eachDay(), localDate(), minutesBetween(), ymd(), zonedInstant(), enqueue(), Tx (+31 more)

### Community 8 - "payroll.service.ts"
Cohesion: 0.09
Nodes (41): documentTypesFor(), defaultEntity(), employeeEntityId(), entityIdOf(), EntityRow, jurisdictionOf(), packCodeFor(), packOf() (+33 more)

### Community 9 - "api()"
Cohesion: 0.06
Nodes (41): Tabs(), Toolbar(), read(), api(), Opt, useOrg(), save(), go() (+33 more)

### Community 10 - "ui.tsx"
Cohesion: 0.09
Nodes (40): router, cx, DOT, PageLoader(), SIZE, sized(), Skeleton(), SkeletonRows() (+32 more)

### Community 11 - "leave.routes.ts"
Cohesion: 0.11
Nodes (32): AuthContext, RequestMeta, forbidden(), notFound(), ApprovalHandler, approversFor(), canAct(), currentStep() (+24 more)

### Community 12 - "in/calculators.ts"
Cohesion: 0.09
Nodes (31): calculate(), ComponentLine, IndiaStatutory, PayInput, PayResult, EngineInput, EngineResult, runEngine() (+23 more)

### Community 13 - "review-v03.test.ts"
Cohesion: 0.11
Nodes (19): supertest, vitest, DEFAULT_LWF, FR-AUTH-004: After 5 failed attempts an account shall be locked for 15 minutes; counters           M          1, PDF, PDF, api(), app (+11 more)

### Community 14 - "ae/index.ts"
Cohesion: 0.11
Nodes (24): getSetting(), AR, basicMonthly(), dews, GCC, gratuity, monthlyContribution(), pension (+16 more)

### Community 15 - "payroll.routes.ts"
Cohesion: 0.08
Nodes (28): Consent and notice records, sanitize(), cursorQuery, pageArgs(), pageQuery, pageResult(), idempotent(), anomalyRouter (+20 more)

### Community 16 - "in/index.ts"
Cohesion: 0.09
Nodes (28): dto(), codeWages(), gratuityAmount(), GratuityPolicy, monthlyWages(), DEFAULT_RATES, lwfFor(), LwfRule (+20 more)

### Community 17 - "package.json"
Cohesion: 0.09
Nodes (29): author, description, devDependencies, prisma@^6.19.3, supertest@^7.3.2, tsx@^4.23.15, @types/cookie-parser@^1.4.10, @types/cors@^2.8.19 (+21 more)

### Community 18 - "in/gst.ts"
Cohesion: 0.09
Nodes (21): GST_CLAIM_TAX, STATE_BY_CODE, amountInWords(), BLOCKED_CATEGORIES, checkPrintedTax(), computeGst(), GST_STATE_CODES, inr() (+13 more)

### Community 19 - "Select()"
Cohesion: 0.11
Nodes (20): Badge(), Select(), blank, LeaveTypes(), save(), LT, FieldDecl, OPTION_LABEL (+12 more)

### Community 20 - "HRMS SRS v0.2"
Cohesion: 0.08
Nodes (26): SRS area CAP, SRS area INT, SRS area MNT, SRS area OBS, SRS area PER, SRS area PERF, SRS area PRT, SRS area REL (+18 more)

### Community 21 - "build-graph.py"
Cohesion: 0.12
Nodes (5): code_extract(), main(), file_nodes(), nid(), parse()

### Community 22 - "Hardening items from reference implementation"
Cohesion: 0.09
Nodes (10): Node.js 22 + Express 5 + TypeScript, PostgreSQL 16, Prisma 5 multi-file schema + raw SQL migrations, Internal reference implementation, FR-ATT-004: HR shall assign shifts to employees with effective-from and effective-to dates;      M          2, FR-AUD-001: The system shall record who, what action, which module and record, old and           M           1, FR-AUTH-002: Passwords shall be hashed with Argon2id; existing bcrypt hashes shall be              M          1, FR-AUTH-006: Sessions shall use a short-lived access token held in memory and a rotating           M          1 (+2 more)

### Community 23 - "auth.service.ts"
Cohesion: 0.22
Nodes (20): AppError, unauthorized(), verifyToken(), authenticate(), changePassword(), login(), fail(), LoginResult (+12 more)

### Community 24 - "compilerOptions"
Cohesion: 0.10
Nodes (19): compilerOptions, allowArbitraryExtensions, allowImportingTsExtensions, erasableSyntaxOnly, jsx, lib, module, moduleDetection (+11 more)

### Community 25 - "dependencies"
Cohesion: 0.10
Nodes (20): dependencies, argon2@^0.45.2, cookie-parser@^1.4.7, cors@^2.8.6, dotenv@^18.0.10, express@^5.3.0, express-rate-limit@^8.7.5, helmet@^9.0.0 (+12 more)

### Community 26 - "packs-uae.test.ts"
Cohesion: 0.13
Nodes (14): VAT_CLAIM_TAX, WPS_SIF, runPack(), selectCalculators(), PackFile, amountWords(), below1000(), ONES (+6 more)

### Community 27 - "db"
Cohesion: 0.11
Nodes (18): environment, healthcheck, image, ports, volumes, POSTGRES_DB, POSTGRES_PASSWORD, POSTGRES_USER (+10 more)

### Community 28 - "SRS area RBAC"
Cohesion: 0.11
Nodes (17): Anomaly review queue (Open/Under review/Dismissed/Confirmed), Roles and permission matrix, Per-user permission overrides (grant/deny), Employee, HR Admin, Manager, Super Admin, SRS area RBAC (+9 more)

### Community 29 - "sessions.ts"
Cohesion: 0.18
Nodes (15): env, key, randomToken(), sha256(), b64(), HEADER, secret, signToken() (+7 more)

### Community 30 - "lib/settings.ts"
Cohesion: 0.17
Nodes (14): CORE_SETTINGS, defaultsOf(), FieldDecl, fieldSchema(), FieldType, SETTING_BY_KEY, SettingDecl, SETTINGS (+6 more)

### Community 31 - "reference-engine.ts"
Cohesion: 0.18
Nodes (13): Adjustment, calculate(), codeWages(), ComponentLine, PayLine, PayResult, r2(), professionalTax() (+5 more)

### Community 32 - "SRS area VAL"
Cohesion: 0.12
Nodes (11): 150-item production code review checklist, SRS area VAL, FR-VAL-001: Every request body, query and path parameter shall be validated on the server        M           1, FR-VAL-002: Schemas shall be strict: unknown fields are rejected, so clients cannot set          M           1, FR-VAL-003: Cross-field rules shall be checked on the server, for example end date not           M           1, FR-VAL-004: Boundary values shall be enforced: leave days 0.5–365, amounts 0–                    M           1, FR-VAL-005: Null, empty string and missing fields shall be normalised consistently; empty        M           1, FR-VAL-006: Responses shall be built from explicit output schemas (DTOs) so that internal           M           1 (+3 more)

### Community 33 - "SRS coverage report"
Cohesion: 0.17
Nodes (15): Anomaly detection (FR-ANO), Approvals (FR-APR), Attendance (FR-ATT), Audit log (FR-AUD), Authentication (FR-AUTH), Data import (FR-DIM), Documents (FR-DOC), Dashboards (FR-DSH) (+7 more)

### Community 34 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, allowImportingTsExtensions, erasableSyntaxOnly, lib, module, moduleDetection, noEmit, noFallthroughCasesInSwitch (+8 more)

### Community 35 - "seed.ts"
Cohesion: 0.15
Nodes (13): d(), demoGstin(), main(), prisma, seedUae(), ACTIONS, BROAD_SCOPES, DEFAULT_ROLES (+5 more)

### Community 36 - "SRS area LEV"
Cohesion: 0.13
Nodes (11): Year-end carry-forward and lapse batch, SRS area LEV, FR-AUD-002: Audit entries for business changes shall be written in the same transaction as       M           1, FR-LEV-001: HR shall configure leave types with code, paid/unpaid, annual quota, accrual         M          2, FR-LEV-002: Every credit, debit, carry-forward and lapse shall be written to an append-only      M          2, FR-LEV-003: Employees shall apply for full-day or half-day leave with reason and optional        M          2, FR-LEV-006: Applying shall reserve days as pending; approval shall convert them to used;         M          2, FR-LEV-008: Employees shall cancel pending leave and request cancellation of approved            M          2 (+3 more)

### Community 37 - "SRS area PAY"
Cohesion: 0.16
Nodes (14): Bank transfer file and payroll register, Loss of pay (LOP) days, Payroll run states Draft-Processing-Review-Finalised-Paid, PF, ESI, PT, TDS statutory deductions, Salary components (earning/deduction, formula), Tax regime choice and investment declarations, SRS area PAY, FR-PAY-001: Payroll Officers shall define salary components (earning or deduction, fixed or      M          3 (+6 more)

### Community 38 - "storage.ts"
Cohesion: 0.18
Nodes (15): DOC_TYPES, full(), getObject(), objectSize(), putObject(), removeObject(), root, sign() (+7 more)

### Community 39 - "Append-only audit log"
Cohesion: 0.15
Nodes (11): Digital Personal Data Protection Act 2023, Auditor, SRS area AUD, SRS area PRV, FR-AUD-003: The application database account shall have INSERT and SELECT only on the            M           1, FR-AUD-004: Passwords, tokens and full ID numbers shall never be written to the audit log.       M           1, FR-AUD-005: Authorised users shall search and filter the audit log by user, module, record,      M           1, FR-AUD-006: Audit data shall be partitioned by month and retained for at least 7 years           S           1 (+3 more)

### Community 40 - "AGENTS.md — HRMS frontend"
Cohesion: 0.19
Nodes (15): AGENTS.md — HRMS frontend, Backend contract owned by backend, can()/useCan() only hide UI; API enforces, Refresh via httpOnly cookie + X-CSRF-Token through api(), No real personal data; no secrets in frontend, Design rules (mint #7DBF78 tokens, no gradients/emoji, short text, GmLogo, ui.tsx primitives), Frontend done checklist, Graphify mandatory (shared graph) (+7 more)

### Community 41 - "SRS area APR"
Cohesion: 0.16
Nodes (11): Profile change requests needing HR approval, Attendance regularisation, SRS area APR, FR-APR-001: HR shall configure approval chains per request type (leave, regularisation,          M          2, FR-APR-002: Approvers may be the reporting manager, department head, a role or a named           M          2, FR-APR-003: Approvers shall not approve their own requests.                                      M          2, FR-APR-004: Pending approvals older than a configurable time shall send reminders and            S          2, FR-APR-005: Approvers shall delegate approvals for a date range.                                 C          2 (+3 more)

### Community 42 - "HRMS Backend AGENTS.md"
Cohesion: 0.21
Nodes (8): Approval Flows (startApproval, registerApprovalHandler), HRMS Backend AGENTS.md, Definition of Done Checklist, hrms-frontend Sister Repo, Requirement ID Citations (FR-...), Side-Effect Registered Code, HRMS SRS v0.2, project-graph.sh script

### Community 43 - "auth.routes.ts"
Cohesion: 0.19
Nodes (11): csrf(), authRouter, email, loginLimiter, sendSession(), logout(), assertPasswordPolicy(), COMMON (+3 more)

### Community 44 - "compilerOptions"
Cohesion: 0.15
Nodes (12): compilerOptions, esModuleInterop, module, moduleResolution, outDir, resolveJsonModule, rootDir, skipLibCheck (+4 more)

### Community 45 - "FR-ATT-010: Attendance for a payroll period shall be locked "
Cohesion: 0.17
Nodes (8): Final payroll with leave encashment, One-time payroll adjustments, Payroll Officer, FR-ATT-010: Attendance for a payroll period shall be locked once payroll is finalised.           M          2, FR-EMP-010: The system shall prevent circular manager chains.                                    M          2, FR-ORG-004: The system shall prevent circular department hierarchies.                            M          2, FR-PAY-006: Payroll Officers shall add one-time adjustments (bonus, arrears, recovery)           M          3, FR-SEP-004: Leave encashment and pending dues shall flow into the final payroll run.             S          3

### Community 46 - "SRS area DOC"
Cohesion: 0.17
Nodes (11): Employee document vault, Letter templates with merge fields, SRS area DOC, SRS area LET, FR-DOC-001: HR and employees shall upload documents by type (ID proof, offer letter,             M          2, FR-DOC-002: Allowed types PDF, JPG, PNG, DOCX; maximum 10 MB; type checked by                    M          2, FR-DOC-004: Document expiry dates shall trigger reminders to HR and the employee.                S          2, FR-DOC-005: Every view and download of a sensitive document shall be audited.                    M          2 (+3 more)

### Community 47 - "SRS area SEC"
Cohesion: 0.17
Nodes (11): SRS area SEC, FR-SEC-001: Security             Meet OWASP ASVS 4.0 Level 2 for authentication, session, access control and, FR-SEC-002: Security             TLS 1.2+ in transit; disk encryption at rest; field encryption for bank and ID, FR-SEC-003: Security             A user can never read or change a record outside their scope, verified by, FR-SEC-004: Security             Pass a vulnerability assessment and penetration test before go-live., FR-SEC-005: Security             CORS shall allow only the configured frontend origins; credentials are sent only, FR-SEC-006: Security             Security headers on every response: Content-Security-Policy, HSTS, X-, FR-SEC-007: Security             Uploaded files shall be checked by extension, MIME type and magic bytes, (+3 more)

### Community 48 - "SRS area ATT"
Cohesion: 0.18
Nodes (12): Attendance punch event log, Dated shift assignments incl. cross-midnight shifts, SRS area ATT, FR-ATT-001: Employees shall check in and check out from the web; each punch shall be             M          2, FR-ATT-002: Multiple punches per day shall be supported; the daily record shall be               M          2, FR-ATT-003: HR shall define shifts with start, end, break, grace period and support for          M          2, FR-ATT-005: The system shall calculate worked minutes, late minutes, early exit and              M          2, FR-ATT-006: Daily status shall be one of Present, Absent, Half-day, On leave, Holiday,           M          2 (+4 more)

### Community 49 - "Security and Integrity Controls"
Cohesion: 0.18
Nodes (12): Attendance Period Lock, CSRF, Refresh Rotation, Lockout, Field Encryption and Masking, Idempotency Keys and Optimistic Locking, Leave Ledger Source of Truth, 2-Step Sign-in (grantsNeedMfa), Payroll Lock and Maker-Checker, RBAC permit and Scope Checks (+4 more)

### Community 50 - "export.ts"
Cohesion: 0.23
Nodes (10): exceljs@^4.4.0, pdfkit@^0.21.0, exceljs, pdfkit, cellSafe(), Col, sendTable(), companyName() (+2 more)

### Community 51 - "employees.dto.ts"
Cohesion: 0.25
Nodes (8): decrypt(), mask(), empInclude, employeeDto(), EmpRow, name(), safeDecrypt(), FR-EMP-007: Bank account and government ID numbers shall be encrypted at rest and                M          2

### Community 52 - "SRS area EMP"
Cohesion: 0.18
Nodes (10): Employment history with effective dates, Organisation chart, SRS area EMP, FR-EMP-001: HR shall create, view, update and deactivate employee records; employees            M          2, FR-EMP-002: An employee record shall hold personal, contact, job, reporting manager,            M          2, FR-EMP-003: Addresses and emergency contacts shall be stored as separate records                 M          2, FR-EMP-004: Employee codes shall be unique and generated from a configurable pattern.            M          2, FR-EMP-005: Changes to department, designation, manager, location or salary shall create         M          2 (+2 more)

### Community 53 - "files.ts"
Cohesion: 0.22
Nodes (7): cell(), csv(), Emp, INDIA_FILES, Snap, St, FR-RPT-003: Reports shall export to Excel and PDF; large exports run as background jobs;         M          2

### Community 54 - "SRS area DSH"
Cohesion: 0.20
Nodes (10): Role-based dashboard, SRS area DSH, FR-DSH-001: After login, users shall land on a dashboard built for their role.                  M           1, FR-DSH-002: HR and admin dashboards shall show total employees, present, absent, on             M           1, FR-DSH-003: Manager dashboards shall show team attendance today, pending team                   M           1, FR-DSH-004: Employee dashboards shall show check-in button, today’s shift, leave                M           1, FR-DSH-005: Pending approvals shall be actionable (approve/reject) directly from the            S           1, FR-DSH-006: The top bar shall include logo, global search, notifications, profile menu,         M           1 (+2 more)

### Community 55 - "README — HRMS Backend"
Cohesion: 0.20
Nodes (10): ADR-001 modular monolith (Node 22, Express 5, Prisma, PG16), README — HRMS Backend, Not done yet (OT pay, Form16, MinIO, reports, OpenAPI, email transport), Payroll run workflow (create→lop→process→finalise→files→mark-paid), Request pipeline (reqID→helmet→rate limit→auth→permit→Zod→service→errors), Statutory values must be confirmed by client finance before go-live, SRS area RPT, FR-RPT-001: The system shall provide headcount, joiners and leavers, attendance                  M          2 (+2 more)

### Community 56 - "SRS area AUTH"
Cohesion: 0.22
Nodes (8): SRS area AUTH, FR-AUTH-001: The system shall let users sign in with work email and password.                      M          1, FR-AUTH-003: Passwords shall be at least 10 characters and checked against a list of               M          1, FR-AUTH-007: Refresh token reuse shall revoke the whole session family; users shall be able        M          1, FR-AUTH-008: Password change, role change or deactivation shall end all existing sessions          M          1, FR-AUTH-009: Users shall reset a forgotten password through a single-use emailed link valid        M          1, FR-AUTH-011: Idle sessions shall expire after 30 minutes; absolute session life shall be 12        S          1, FR-AUTH-012: Single sign-on with Google Workspace or Microsoft Entra ID.                           C        Later

### Community 57 - "Entities.tsx"
Cohesion: 0.25
Nodes (7): choicesOf(), DAYS, Entity, EntityModal(), save(), Pack, REG_FIELDS

### Community 58 - "core-neutral.test.ts"
Cohesion: 0.22
Nodes (6): Core + Jurisdiction Packs, Pure Payroll Engine (src/packs/engine.ts), Payroll Run States draft to paid, Frozen v0.3 Reference Engine, files(), LEGACY

### Community 59 - "scripts"
Cohesion: 0.22
Nodes (9): scripts, build, db:migrate, db:seed, dev, start, test, typecheck (+1 more)

### Community 60 - "Access scope (own/team/department/all)"
Cohesion: 0.25
Nodes (3): Manager chain (direct and indirect reports), FR-RBAC-002: A permission shall be a resource plus an action (create, read, update, delete,        M          1, FR-RBAC-006: The team scope shall include direct and indirect reports through the manager        M           1

### Community 61 - "SRS area NOT"
Cohesion: 0.25
Nodes (6): SRS area NOT, FR-NOT-001: The system shall send in-app and email notifications for approvals, decisions,       M           1, FR-NOT-002: Emails shall be sent by the background worker after the related transaction          M           1, FR-NOT-003: Users shall mark notifications read and open the related record from the             M           1, FR-NOT-004: Admins shall edit notification templates.                                            S          2, FR-NOT-005: Users shall choose email preferences for non-critical notifications.                 C          2

### Community 62 - "SRS area ESS"
Cohesion: 0.25
Nodes (8): Employee self-service portal, SRS area ESS, FR-ESS-001: Employees shall view and download their own profile, attendance calendar,           M          2, FR-ESS-002: Employees shall see a live leave balance (allocated, used, pending, available)      M          2, FR-ESS-003: Employees shall track the status of every request they raised (leave,               M          2, FR-ESS-004: Managers shall see a “My team” view with today’s attendance, who is on leave        M          2, FR-ESS-005: Employees shall view the organisation directory (name, designation,                 S          2, FR-ESS-006: Birthdays and work anniversaries shall be shown on the dashboard if the             C          2

### Community 63 - "SRS area LTR"
Cohesion: 0.25
Nodes (8): GST reimbursements (salary outside GST), SRS area LTR, FR-LTR-001: Recruitment: job openings, candidates, applications, interview schedules,         C        Later, FR-LTR-002: Onboarding and exit: checklists, document verification, clearance, full-and-      C        Later, FR-LTR-003: Performance: review cycles, goals, KPIs, appraisals, promotions.                  C        Later, FR-LTR-004: Expenses and reimbursements with multi-level approval and payroll payout.         C        Later, FR-LTR-005: Assets: inventory and assignment to employees.                                    C        Later, FR-LTR-006: Training: programs, participation, certifications.                                C        Later

### Community 64 - "SRS area ANO"
Cohesion: 0.38
Nodes (6): Impossible travel / shared device rules, SRS area ANO, FR-ANO-001: The system shall evaluate each punch against rules and create an anomaly             M          2, FR-ANO-002: Initial rules: same device used by several employees in a short window; punch        M          2, FR-ANO-003: Rules and thresholds shall be configurable and enabled per location.                 S          2, FR-ANO-005: A flag shall never change attendance or pay automatically; outcome and notes         M          2

### Community 65 - "SRS area ORG"
Cohesion: 0.29
Nodes (6): SRS area ORG, FR-ATT-011: Check-in outside the location geo-fence shall be allowed but flagged for             S          2, FR-ORG-001: HR shall manage departments with optional parent department and                      M          2, FR-ORG-002: HR shall manage designations with grade.                                             M          2, FR-ORG-003: HR shall manage work locations with address, time zone and optional geo-             M          2, FR-ORG-005: Departments, designations and locations in use shall be deactivated, not             M          2

### Community 66 - "mailer.ts"
Cohesion: 0.38
Nodes (6): nodemailer@^10.6.6, nodemailer, isProd, esc(), sendMail(), tx()

### Community 67 - "otplib"
Cohesion: 0.33
Nodes (5): otplib@^13.6.0, otplib, main(), post(), USERS

### Community 68 - "SRS area DIM"
Cohesion: 0.33
Nodes (5): ExcelJS exports, SRS area DIM, FR-DIM-001: HR shall import employees, opening leave balances and salary structures from         M          2, FR-DIM-002: Every import shall run in a dry-run mode first, show row-level errors, and           M          2, FR-DIM-004: Every import and export shall be audited with row counts and the user who            M          2

### Community 69 - "Payslip PDF"
Cohesion: 0.33
Nodes (4): Payslip PDF, @react-pdf/renderer PDFs, FR-DOC-003: Files shall be stored in private object storage; downloads shall use signed          M          2, FR-PAY-009: Payslips shall be generated as PDF, stored privately, and downloadable by the        M          3

### Community 70 - "SRS area DLD"
Cohesion: 0.33
Nodes (6): Trigram employee search, SRS area DLD, FR-DLD-003: Sorting and filtering shall be allowed only on whitelisted, indexed columns with        M           1, FR-DLD-004: Employee search shall use a trigram index (pg_trgm) instead of full-table               S           2, FR-DLD-005: Queries shall select only needed columns and load related records in one                M           1, FR-DLD-006: Exports above 1,000 rows shall be generated by the background worker and                M           2

### Community 71 - ".oxlintrc.json"
Cohesion: 0.33
Nodes (5): plugins, rules, react/only-export-components, react/rules-of-hooks, $schema

### Community 72 - "Append-Only Audit Logs"
Cohesion: 0.33
Nodes (5): Append-Only Audit Logs, Hand-Written SQL Constraints, lib/mailer.ts SMTP Mailer, withTx Write Path with audit and enqueue, src/worker.ts Outbox Worker

### Community 74 - "SRS area OTC"
Cohesion: 0.40
Nodes (5): Compensatory off credited to ledger, Overtime with manager approval, SRS area OTC, FR-OTC-001: Overtime shall be calculated from punches beyond shift end plus a                   M          2, FR-OTC-002: Work on a holiday or weekly off shall allow the employee to claim                   S          2

### Community 75 - "Fonts NOTICE"
Cohesion: 0.60
Nodes (5): FR-LOC-001 Localisation (Arabic text), Fonts NOTICE, Noto Sans Arabic font, Review CR-15, SIL Open Font License 1.1

### Community 76 - "SRS area DB"
Cohesion: 0.40
Nodes (5): SRS area DB, FR-DB-001: Database             A connection pool (size per instance, timeout, max lifetime) shall be configured;, FR-DB-002: Database             Slow queries over 500 ms shall be logged and reviewed weekly;, FR-DB-003: Database             Multi-row transactions shall lock rows in a fixed order and be retried on, FR-DB-004: Database             Every migration shall be reviewed, tested on a copy of production schema in

### Community 77 - "SRS area OPS"
Cohesion: 0.40
Nodes (5): SRS area OPS, FR-OPS-001: Operations           Containers shall have CPU and memory limits; the API restarts automatically on, FR-OPS-002: Operations           Uptime monitoring every minute with alerts; application, access and database, FR-OPS-003: Operations           Security monitoring shall alert on repeated failed logins, permission-denied, FR-OPS-004: Operations           Backups shall be encrypted, stored off-server with restricted access, and

### Community 78 - "SRS area SET"
Cohesion: 0.40
Nodes (5): SRS area SET, FR-SET-001: Super Admin shall manage company profile, logo, financial year, time zone,           M           1, FR-SET-002: HR shall manage attendance, leave and holiday policies; changes take effect          M          2, FR-SET-003: Changes to settings shall be audited.                                                M           1, FR-SET-004: Super Admin shall view backup status and system health.                              S          4

### Community 79 - "SRS area SCL"
Cohesion: 0.50
Nodes (4): SRS area SCL, FR-SCL-001: Scalability          The API shall be stateless so more instances can run behind a load balancer;, FR-SCL-002: Scalability          Static assets shall be served through a CDN or the reverse proxy cache with, FR-SCL-003: Scalability          The database design shall allow a read replica for reports when measured load

### Community 81 - "prisma"
Cohesion: 0.67
Nodes (3): prisma, schema, seed

## Ambiguous Edges - Review These
- `Open decision: single vs multi-company (company_id + RLS)` → `Access scope (own/team/department/all)`  [AMBIGUOUS]
  docs/HRMS_SRS_v0.2.txt · relation: conceptually_related_to

## Knowledge Gaps
- **118 isolated node(s):** `FR-APR-002: Approvers may be the reporting manager, department head, a role or a named           M          2`, `FR-APR-006: Each approval action shall store actor, decision, comment and time.                  M          2`, `FR-ATT-006: Daily status shall be one of Present, Absent, Half-day, On leave, Holiday,           M          2`, `FR-ATT-013: Biometric device integration through a punch import API.                             C        Later`, `FR-AUTH-001: The system shall let users sign in with work email and password.                      M          1` (+113 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 561 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **9 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `FR-ATT-003: HR shall define shifts with start, end, break, grace period and support for          M          2` connect `SRS area ATT` to `attendance.routes.ts`, `Select()`?**
  _High betweenness centrality (0.062) - this node is a cross-community bridge._
- **What connects `FR-APR-002: Approvers may be the reporting manager, department head, a role or a named           M          2`, `FR-APR-006: Each approval action shall store actor, decision, comment and time.                  M          2`, `FR-ATT-006: Daily status shall be one of Present, Absent, Half-day, On leave, Holiday,           M          2` to the rest of the system?**
  _118 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `app.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.041666666666666664 - nodes in this community are weakly interconnected._
- **Why does `FR-DIM-001: HR shall import employees, opening leave balances and salary structures from         M          2` connect `SRS area DIM` to `workforce.routes.ts`, `Roles.tsx`?**
  _High betweenness centrality (0.062) - this node is a cross-community bridge._
- **Should `workforce.routes.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.07136404697380307 - nodes in this community are weakly interconnected._
- **Why does `HRMS SRS v0.2` connect `HRMS SRS v0.2` to `app.ts`, `workforce.routes.ts`, `SRS area RBAC`, `SRS area VAL`, `SRS area LEV`, `SRS area PAY`, `Append-only audit log`, `SRS area APR`, `SRS area DOC`, `SRS area SEC`, `SRS area ATT`, `SRS area EMP`, `SRS area DSH`, `README — HRMS Backend`, `SRS area AUTH`, `SRS area NOT`, `SRS area ESS`, `SRS area LTR`, `SRS area ANO`, `SRS area ORG`, `SRS area DIM`, `SRS area DLD`, `SRS area OTC`, `SRS area DB`, `SRS area OPS`, `SRS area SET`, `SRS area SCL`?**
  _High betweenness centrality (0.057) - this node is a cross-community bridge._

### Low-confidence Hints
_AMBIGUOUS edges — the extractor was unsure. Verify before acting on these._

- **What is the exact relationship between `Open decision: single vs multi-company (company_id + RLS)` and `Access scope (own/team/department/all)`?**
  _Edge tagged AMBIGUOUS (relation: conceptually_related_to) - confidence is low._
