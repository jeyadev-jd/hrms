# Graph Report - .  (2026-12-10)

## Corpus Check
- 89 files · ~92,605 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 1258 nodes · 3266 edges · 87 communities (78 shown, 9 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 66 edges (avg confidence: 0.8)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- [[_COMMUNITY_extras.test.ts|extras.test.ts]]
- [[_COMMUNITY_dependencies|dependencies]]
- [[_COMMUNITY_App.tsx|App.tsx]]
- [[_COMMUNITY_worker.ts|worker.ts]]
- [[_COMMUNITY_workforce.routes.ts|workforce.routes.ts]]
- [[_COMMUNITY_app.ts|app.ts]]
- [[_COMMUNITY_toast.tsx|toast.tsx]]
- [[_COMMUNITY_dependencies|dependencies]]
- [[_COMMUNITY_storage.ts|storage.ts]]
- [[_COMMUNITY_payroll.service.ts|payroll.service.ts]]
- [[_COMMUNITY_privacy.routes.ts|privacy.routes.ts]]
- [[_COMMUNITY_ui.tsx|ui.tsx]]
- [[_COMMUNITY_employees.routes.ts|employees.routes.ts]]
- [[_COMMUNITY_auth.service.ts|auth.service.ts]]
- [[_COMMUNITY_attendance.service.ts|attendance.service.ts]]
- [[_COMMUNITY_Claims.tsx|Claims.tsx]]
- [[_COMMUNITY_Payroll.tsx|Payroll.tsx]]
- [[_COMMUNITY_SRS area PAY|SRS area PAY]]
- [[_COMMUNITY_documents.routes.ts|documents.routes.ts]]
- [[_COMMUNITY_AGENTS.md — HRMS frontend|AGENTS.md — HRMS frontend]]
- [[_COMMUNITY_withTx()|withTx()]]
- [[_COMMUNITY_compilerOptions|compilerOptions]]
- [[_COMMUNITY_leave.service.ts|leave.service.ts]]
- [[_COMMUNITY_HRMS SRS v0.2|HRMS SRS v0.2]]
- [[_COMMUNITY_org.routes.ts|org.routes.ts]]
- [[_COMMUNITY_AGENTS.md — HRMS backend|AGENTS.md — HRMS backend]]
- [[_COMMUNITY_payroll.routes.ts|payroll.routes.ts]]
- [[_COMMUNITY_imports.ts|imports.ts]]
- [[_COMMUNITY_compilerOptions|compilerOptions]]
- [[_COMMUNITY_Hardening items from reference implementation|Hardening items from reference implementation]]
- [[_COMMUNITY_Admin.tsx|Admin.tsx]]
- [[_COMMUNITY_api.ts|api.ts]]
- [[_COMMUNITY_SRS area RBAC|SRS area RBAC]]
- [[_COMMUNITY_SRS area EMP|SRS area EMP]]
- [[_COMMUNITY_Attendance.tsx|Attendance.tsx]]
- [[_COMMUNITY_seed.ts|seed.ts]]
- [[_COMMUNITY_compilerOptions|compilerOptions]]
- [[_COMMUNITY_SRS area PRV|SRS area PRV]]
- [[_COMMUNITY_approvals.service.ts|approvals.service.ts]]
- [[_COMMUNITY_dashboard.routes.ts|dashboard.routes.ts]]
- [[_COMMUNITY_SRS area APR|SRS area APR]]
- [[_COMMUNITY_SRS area LEV|SRS area LEV]]
- [[_COMMUNITY_SRS area ATT|SRS area ATT]]
- [[_COMMUNITY_Employees.tsx|Employees.tsx]]
- [[_COMMUNITY_gst.ts|gst.ts]]
- [[_COMMUNITY_Write path withTx + audit + outbox|Write path: withTx + audit + outbox]]
- [[_COMMUNITY_README — HRMS Backend|README — HRMS Backend]]
- [[_COMMUNITY_Access scope (ownteamdepartmentall)|Access scope (own/team/department/all)]]
- [[_COMMUNITY_crypto.ts|crypto.ts]]
- [[_COMMUNITY_payroll-files.routes.ts|payroll-files.routes.ts]]
- [[_COMMUNITY_SRS area ANO|SRS area ANO]]
- [[_COMMUNITY_SRS area AUD|SRS area AUD]]
- [[_COMMUNITY_tds.ts|tds.ts]]
- [[_COMMUNITY_SRS area AUTH|SRS area AUTH]]
- [[_COMMUNITY_FR-DLD-002 Large or frequently changing lists (audit log, a|FR-DLD-002: Large or frequently changing lists (audit log, a]]
- [[_COMMUNITY_SRS area ESS|SRS area ESS]]
- [[_COMMUNITY_pdf.ts|pdf.ts]]
- [[_COMMUNITY_SRS area LTR|SRS area LTR]]
- [[_COMMUNITY_PostgreSQL 16|PostgreSQL 16]]
- [[_COMMUNITY_SRS area ORG|SRS area ORG]]
- [[_COMMUNITY_Integrity triggers|Integrity triggers]]
- [[_COMMUNITY_payroll-engine.test.ts|payroll-engine.test.ts]]
- [[_COMMUNITY_srs-graph.json|srs-graph.json]]
- [[_COMMUNITY_SRS area OTC|SRS area OTC]]
- [[_COMMUNITY_SRS area DLD|SRS area DLD]]
- [[_COMMUNITY_.oxlintrc.json|.oxlintrc.json]]
- [[_COMMUNITY_Keep the public apiv1 API stable|Keep the public /api/v1 API stable]]
- [[_COMMUNITY_build-graph.py|build-graph.py]]
- [[_COMMUNITY_SRS area DB|SRS area DB]]
- [[_COMMUNITY_SRS area OPS|SRS area OPS]]
- [[_COMMUNITY_SRS area SET|SRS area SET]]
- [[_COMMUNITY_Leave approval in one transaction with balance row lock|Leave approval in one transaction with balance row lock]]
- [[_COMMUNITY_SRS area REL|SRS area REL]]
- [[_COMMUNITY_SRS area SCL|SRS area SCL]]
- [[_COMMUNITY_tsconfig.json|tsconfig.json]]
- [[_COMMUNITY_Docker Compose + nginx + Let's Encrypt deployment|Docker Compose + nginx + Let's Encrypt deployment]]
- [[_COMMUNITY_React 19 + TypeScript + Vite frontend|React 19 + TypeScript + Vite frontend]]
- [[_COMMUNITY_project-graph.sh script|project-graph.sh script]]
- [[_COMMUNITY_CLAUDE.md (imports AGENTS.md)|CLAUDE.md (imports AGENTS.md)]]
- [[_COMMUNITY_Mailpit dev mail catcher (10258025)|Mailpit dev mail catcher (1025/8025)]]
- [[_COMMUNITY_Pino logs, Sentry, healthready endpoints|Pino logs, Sentry, health/ready endpoints]]
- [[_COMMUNITY_Secrets in secret manager + 90-day rotation|Secrets in secret manager + 90-day rotation]]
- [[_COMMUNITY_Vitest, Supertest, Playwright|Vitest, Supertest, Playwright]]

## God Nodes (most connected - your core abstractions)
1. `withTx()` - 46 edges
2. `audit()` - 44 edges
3. `prisma` - 41 edges
4. `HRMS SRS v0.2` - 38 edges
5. `notFound()` - 34 edges
6. `toDate()` - 33 edges
7. `api()` - 29 edges
8. `useCan()` - 28 edges
9. `ymd()` - 27 edges
10. `Button()` - 26 edges

## Surprising Connections (you probably didn't know these)
- `Append-only audit_logs, policy_acks, consents, policies` --implements--> `SRS area AUD`  [INFERRED]
  /home/jeyadev/hrms-backend/AGENTS.md → docs/HRMS_SRS_v0.2.txt
- `Access token only in memory` --implements--> `SRS area AUTH`  [INFERRED]
  /home/jeyadev/hrms-frontend/AGENTS.md → docs/HRMS_SRS_v0.2.txt
- `SRS coverage table (125/202 cited)` --references--> `SRS area APR`  [INFERRED]
  /home/jeyadev/hrms-backend/docs/SRS_COVERAGE.md → docs/HRMS_SRS_v0.2.txt
- `CSRF double-submit, refresh rotation, MFA, lockout` --implements--> `SRS area AUTH`  [INFERRED]
  /home/jeyadev/hrms-backend/AGENTS.md → docs/HRMS_SRS_v0.2.txt
- `SRS coverage table (125/202 cited)` --references--> `SRS area AUTH`  [INFERRED]
  /home/jeyadev/hrms-backend/docs/SRS_COVERAGE.md → docs/HRMS_SRS_v0.2.txt

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Security controls that must not be weakened** — agents_security_controls, agents_append_only_audit, agents_payroll_lock, agents_field_encryption, agents_rbac_every_route, agents_auth_controls, agents_upload_download_controls, agents_idempotency_locking, hrms_frontend_agents_security [EXTRACTED 1.00]
- **Schema protection rules** — agents_schema_protection, agents_forward_migrations, agents_forbidden_db_commands, agents_handwritten_sql [EXTRACTED 1.00]
- **Write path** — agents_withtx, agents_audit_in_tx, agents_outbox [EXTRACTED 1.00]
- **Monthly payroll run flow** — docs_hrms_srs_v0_2_attendance_lock, docs_hrms_srs_v0_2_payroll_run_states, docs_hrms_srs_v0_2_statutory_config, docs_hrms_srs_v0_2_payroll_adjustments, docs_hrms_srs_v0_2_maker_checker, docs_hrms_srs_v0_2_payroll_lock, docs_hrms_srs_v0_2_payslip_pdf, docs_hrms_srs_v0_2_bank_transfer_file [EXTRACTED 1.00]
- **Leave request and approval flow** — docs_hrms_srs_v0_2_leave_reservation, docs_hrms_srs_v0_2_exclusion_constraint, docs_hrms_srs_v0_2_row_lock_approval, docs_hrms_srs_v0_2_leave_ledger, docs_hrms_srs_v0_2_audit_same_transaction, docs_hrms_srs_v0_2_notification_after_commit [EXTRACTED 1.00]
- **Attendance punch and anomaly review** — docs_hrms_srs_v0_2_punch_event_log, docs_hrms_srs_v0_2_shift_assignment, docs_hrms_srs_v0_2_anomaly_rules, docs_hrms_srs_v0_2_anomaly_review_queue, docs_hrms_srs_v0_2_role_hr_admin [EXTRACTED 1.00]

## Communities (87 total, 9 thin omitted)

### Community 0 - "extras.test.ts"
Cohesion: 0.05
Nodes (46): Idempotency-Key header (24h), Strict schemas / mass-assignment protection, Optimistic locking via version column (409), Output DTO schemas, OWASP ASVS 4.0 Level 2, Refresh-token reuse revokes session family, Zod + zod-to-openapi schemas, ledgerMismatches() (+38 more)

### Community 1 - "dependencies"
Cohesion: 0.04
Nodes (48): author, dependencies, argon2, cookie-parser, cors, dotenv, exceljs, express (+40 more)

### Community 2 - "App.tsx"
Cohesion: 0.08
Nodes (37): ConfigIndex(), Configuration(), TABS, Perm, Role, Roles(), SCOPES, User (+29 more)

### Community 3 - "worker.ts"
Cohesion: 0.06
Nodes (37): Final payroll with leave encashment, Notifications sent after commit with retry, One-time payroll adjustments, Versioned policy acknowledgement, Probation tracking and confirmation, logger, esc(), sendMail() (+29 more)

### Community 4 - "workforce.routes.ts"
Cohesion: 0.11
Nodes (29): cancelApproval(), registerApprovalHandler(), onApproved(), onRejected(), shiftBody, change, onApproved(), onRejected() (+21 more)

### Community 5 - "app.ts"
Cohesion: 0.10
Nodes (28): anomalyRouter, approvalsRouter, attendanceRouter, authRouter, email, loginLimiter, commsRouter, employeesRouter (+20 more)

### Community 6 - "toast.tsx"
Cohesion: 0.09
Nodes (26): blank, LT, DAYS, NTH, Off, Shift, Data, Pt (+18 more)

### Community 7 - "dependencies"
Cohesion: 0.06
Nodes (33): dependencies, clsx, @fontsource-variable/manrope, @fontsource-variable/space-grotesk, @hookform/resolvers, lucide-react, qrcode.react, react (+25 more)

### Community 8 - "storage.ts"
Cohesion: 0.08
Nodes (31): Employee document vault, Letter templates with merge fields, Upload content-type check and malware scan, MinIO / S3 private object storage, Payslip PDF, @react-pdf/renderer PDFs, Signed download links (5 min), DOC_TYPES (+23 more)

### Community 9 - "payroll.service.ts"
Cohesion: 0.14
Nodes (28): lockPeriod(), unprocessable(), Adjustment, calculate(), ComponentLine, PayInput, PayLine, PayResult (+20 more)

### Community 10 - "privacy.routes.ts"
Cohesion: 0.12
Nodes (21): meta(), cursorQuery, hhmm, idParam, money, optStr(), parse(), uuid (+13 more)

### Community 11 - "ui.tsx"
Cohesion: 0.12
Nodes (18): EXAMPLE, LABEL, Setting, SettingCard(), GmLogo(), Button(), ErrorText(), Field() (+10 more)

### Community 12 - "employees.routes.ts"
Cohesion: 0.11
Nodes (21): decide(), Consent and notice records, aadhaar, empBody, pan, selfFields, SORTS, viewOpts() (+13 more)

### Community 13 - "auth.service.ts"
Cohesion: 0.16
Nodes (22): sendSession(), changePassword(), forgotPassword(), login(), LoginResult, logout(), mfaSetup(), mfaVerify() (+14 more)

### Community 14 - "attendance.service.ts"
Cohesion: 0.20
Nodes (19): evaluatePunch(), evaluateRegularisation(), flag(), RuleCode, ruleConfig(), RULES, periodLocked(), PunchInput (+11 more)

### Community 15 - "Claims.tsx"
Cohesion: 0.12
Nodes (18): Shifts(), Pager(), qs(), today(), useOrg(), NewAnnouncement(), RegulariseModal(), CATS (+10 more)

### Community 16 - "Payroll.tsx"
Cohesion: 0.14
Nodes (17): Badge(), cx, Empty(), Modal(), Spinner(), Stat(), download(), monthLabel() (+9 more)

### Community 17 - "SRS area PAY"
Cohesion: 0.12
Nodes (22): Attendance period lock after payroll, Payroll engine (pure engine.ts; draft→processing→review→finalised→paid), Payroll lock and maker-checker, Statutory values are data, never hard-coded, Attendance lock after payroll finalised, Bank transfer file and payroll register, Loss of pay (LOP) days, Payroll run states Draft-Processing-Review-Finalised-Paid (+14 more)

### Community 18 - "documents.routes.ts"
Cohesion: 0.16
Nodes (18): target(), BASE_PLACEHOLDERS, DOC_KINDS, documentsRouter, employeeFor(), fileRouter, NON_SENSITIVE, ownedOrHr() (+10 more)

### Community 19 - "AGENTS.md — HRMS frontend"
Cohesion: 0.12
Nodes (20): No real personal data; never commit secrets, Backend done-means checklist, Install graphify (uv/pipx + graphify install --platform claude), Required tool: graphify (mandatory), Query/affected before changing anything, Update graph after every change; STALE = not done, Never delete working code to make something pass, Project graph workflow (project-graph.sh, /graphify --update) (+12 more)

### Community 20 - "withTx()"
Cohesion: 0.12
Nodes (19): correctDay(), punch(), resetPassword(), createEmployee(), EmployeeInput, nextEmployeeCode(), ref(), separate() (+11 more)

### Community 21 - "compilerOptions"
Cohesion: 0.10
Nodes (19): compilerOptions, allowArbitraryExtensions, allowImportingTsExtensions, erasableSyntaxOnly, jsx, lib, module, moduleDetection (+11 more)

### Community 22 - "leave.service.ts"
Cohesion: 0.20
Nodes (17): process(), ApplyInput, countLeaveDays(), creditOnJoin(), history(), keyOf(), markAttendance(), onApproved() (+9 more)

### Community 23 - "HRMS SRS v0.2"
Cohesion: 0.11
Nodes (19): SRS area CAP, SRS area INT, SRS area MNT, SRS area OBS, SRS area PER, SRS area PRT, SRS area USA, FR-CAP-001: Capacity             Support 1,000 employees and 200 concurrent users on one server; design (+11 more)

### Community 24 - "org.routes.ts"
Cohesion: 0.13
Nodes (11): AuditEntry, diff(), AuthContext, deptBody, deptInclude, desigBody, idOf(), Loc (+3 more)

### Community 25 - "AGENTS.md — HRMS backend"
Cohesion: 0.17
Nodes (17): AGENTS.md — HRMS backend, Append-only audit_logs, policy_acks, consents, policies, CSRF double-submit, refresh rotation, MFA, lockout, Idempotency keys on money POSTs; optimistic locking, Leave ledger (post under lockBalance; EXCLUDE no-overlap), Never log tokens, secrets or unmasked PII, RBAC on every route (permit + scope checks), Do not weaken security or integrity controls (+9 more)

### Community 26 - "payroll.routes.ts"
Cohesion: 0.13
Nodes (14): dayDto(), docDto(), reqDto(), ymd(), compBody, money, payrollRouter, periodStr (+6 more)

### Community 27 - "imports.ts"
Cohesion: 0.15
Nodes (14): Dry-run import with row-level errors, ExcelJS exports, COLUMNS, readSheet(), RowErr, runImport(), SCHEMAS, templateFor() (+6 more)

### Community 28 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, allowImportingTsExtensions, erasableSyntaxOnly, lib, module, moduleDetection, noEmit, noFallthroughCasesInSwitch (+8 more)

### Community 29 - "Hardening items from reference implementation"
Cohesion: 0.14
Nodes (16): ADR-001 Node/Express/Prisma/PostgreSQL stack, Argon2id password hashing with bcrypt rehash, CSRF double-submit token, Fixed-point Decimal(12,2) money, Node.js 22 + Express 5 + TypeScript, Hardening items from reference implementation, httpOnly rotating refresh cookie + in-memory access token, Middleware chain (request ID, auth, CSRF, permission+scope, Zod, audit, error) (+8 more)

### Community 30 - "Admin.tsx"
Cohesion: 0.14
Nodes (14): Flow, Flows(), RULE, Step, TYPES, titleCase(), Anom, Anomalies() (+6 more)

### Community 31 - "api.ts"
Cohesion: 0.18
Nodes (10): api(), ApiError, csrf(), openSigned(), Opts, refreshSession(), uploadFile(), Opt (+2 more)

### Community 32 - "SRS area RBAC"
Cohesion: 0.15
Nodes (13): Deny-by-default access with negative tests, Roles and permission matrix, Per-user permission overrides (grant/deny), Employee, Manager, SRS area RBAC, FR-RBAC-001: The system shall provide the roles Super Admin, HR Admin, Payroll Officer,            M          1, FR-RBAC-003: Super Admins shall create custom roles and edit role permissions without              M          1 (+5 more)

### Community 33 - "SRS area EMP"
Cohesion: 0.15
Nodes (13): Employment history with effective dates, Organisation chart, Profile change requests needing HR approval, No hard delete / deactivate instead, SRS area EMP, FR-EMP-001: HR shall create, view, update and deactivate employee records; employees            M          2, FR-EMP-002: An employee record shall hold personal, contact, job, reporting manager,            M          2, FR-EMP-003: Addresses and emergency contacts shall be stored as separate records                 M          2 (+5 more)

### Community 34 - "Attendance.tsx"
Cohesion: 0.29
Nodes (9): hm(), time(), Attendance(), Day, DOT, PunchButton(), Dash, Dashboard() (+1 more)

### Community 35 - "seed.ts"
Cohesion: 0.19
Nodes (10): DEFAULT_PT_SLABS, d(), demoGstin(), main(), prisma, ACTIONS, DEFAULT_ROLES, Grant (+2 more)

### Community 36 - "compilerOptions"
Cohesion: 0.15
Nodes (12): compilerOptions, esModuleInterop, module, moduleResolution, outDir, resolveJsonModule, rootDir, skipLibCheck (+4 more)

### Community 37 - "SRS area PRV"
Cohesion: 0.17
Nodes (12): Field encryption and masking (PAN, Aadhaar, bank), Erasure via anonymisation, Sensitive field masking, Data retention and partitioning, Digital Personal Data Protection Act 2023, Field encryption for bank and ID numbers, SRS area PRV, FR-AUD-006: Audit data shall be partitioned by month and retained for at least 7 years           S           1 (+4 more)

### Community 38 - "approvals.service.ts"
Cohesion: 0.27
Nodes (11): ApprovalHandler, approversFor(), canAct(), currentStep(), handlers, pendingFor(), requestDays(), startApproval() (+3 more)

### Community 39 - "dashboard.routes.ts"
Cohesion: 0.21
Nodes (11): dashboardRouter, Role-based dashboard, SRS area DSH, FR-DSH-001: After login, users shall land on a dashboard built for their role.                  M           1, FR-DSH-002: HR and admin dashboards shall show total employees, present, absent, on             M           1, FR-DSH-003: Manager dashboards shall show team attendance today, pending team                   M           1, FR-DSH-004: Employee dashboards shall show check-in button, today’s shift, leave                M           1, FR-DSH-005: Pending approvals shall be actionable (approve/reject) directly from the            S           1 (+3 more)

### Community 40 - "SRS area APR"
Cohesion: 0.20
Nodes (12): Configurable approval chain, Approval delegation and escalation, Maker-checker / second approver, Attendance regularisation, SRS area APR, FR-APR-001: HR shall configure approval chains per request type (leave, regularisation,          M          2, FR-APR-002: Approvers may be the reporting manager, department head, a role or a named           M          2, FR-APR-003: Approvers shall not approve their own requests.                                      M          2 (+4 more)

### Community 41 - "SRS area LEV"
Cohesion: 0.18
Nodes (12): Append-only leave ledger, Leave reserve/convert/release on pending, Year-end carry-forward and lapse batch, SRS area LEV, FR-LEV-001: HR shall configure leave types with code, paid/unpaid, annual quota, accrual         M          2, FR-LEV-002: Every credit, debit, carry-forward and lapse shall be written to an append-only      M          2, FR-LEV-003: Employees shall apply for full-day or half-day leave with reason and optional        M          2, FR-LEV-006: Applying shall reserve days as pending; approval shall convert them to used;         M          2 (+4 more)

### Community 42 - "SRS area ATT"
Cohesion: 0.18
Nodes (12): Attendance punch event log, Dated shift assignments incl. cross-midnight shifts, SRS area ATT, FR-ATT-001: Employees shall check in and check out from the web; each punch shall be             M          2, FR-ATT-002: Multiple punches per day shall be supported; the daily record shall be               M          2, FR-ATT-003: HR shall define shifts with start, end, break, grace period and support for          M          2, FR-ATT-005: The system shall calculate worked minutes, late minutes, early exit and              M          2, FR-ATT-006: Daily status shall be one of Present, Absent, Half-day, On leave, Holiday,           M          2 (+4 more)

### Community 43 - "Employees.tsx"
Cohesion: 0.24
Nodes (9): Comp, SalaryRevision(), date(), inr(), ProbationButton(), Emp, EmployeeDetail(), Structure (+1 more)

### Community 44 - "gst.ts"
Cohesion: 0.20
Nodes (11): amountInWords(), computeGst(), GST_STATE_CODES, inr(), ONES, roundHalfEven(), stateCodeOf(), TaxType (+3 more)

### Community 45 - "Write path: withTx + audit + outbox"
Cohesion: 0.18
Nodes (11): 7-step checklist for new approval request type, Approvals engine (startApproval + registerApprovalHandler, flows as data), Audit row in same transaction, Forbidden DB commands (migrate reset, db push, DROP/TRUNCATE, delete hrms-db volume), Forward-only migrations, Hand-written SQL in migrations (CHECK, EXCLUDE, triggers, generated columns), Mailer (SMTP, Mailpit dev, TLS in prod), Outbox enqueue/notify processed by worker (+3 more)

### Community 46 - "README — HRMS Backend"
Cohesion: 0.18
Nodes (11): Postgres 16 service (127.0.0.1:5544), ADR-001 modular monolith (Node 22, Express 5, Prisma, PG16), README — HRMS Backend, Not done yet (OT pay, Form16, MinIO, reports, OpenAPI, email transport), Request pipeline (reqID→helmet→rate limit→auth→permit→Zod→service→errors), Statutory values must be confirmed by client finance before go-live, SRS area RPT, FR-RPT-001: The system shall provide headcount, joiners and leavers, attendance                  M          2 (+3 more)

### Community 47 - "Access scope (own/team/department/all)"
Cohesion: 0.18
Nodes (11): Access scope (own/team/department/all), Manager chain (direct and indirect reports), Permission = resource + action + scope, Redis 7 optional cache, Super Admin, Stateless API for horizontal scaling, STRIDE threat model, TOTP MFA for privileged roles (+3 more)

### Community 48 - "crypto.ts"
Cohesion: 0.31
Nodes (9): empInclude, employeeDto(), EmpRow, name(), safeDecrypt(), decrypt(), key, mask() (+1 more)

### Community 49 - "payroll-files.routes.ts"
Cohesion: 0.20
Nodes (7): conflict(), FILES, loadRun(), payrollFilesRouter, S, safe(), Snap

### Community 50 - "SRS area ANO"
Cohesion: 0.24
Nodes (10): Anomaly review queue (Open/Under review/Dismissed/Confirmed), Attendance anomaly rules, Impossible travel / shared device rules, HR Admin, SRS area ANO, FR-ANO-001: The system shall evaluate each punch against rules and create an anomaly             M          2, FR-ANO-002: Initial rules: same device used by several employees in a short window; punch        M          2, FR-ANO-003: Rules and thresholds shall be configurable and enabled per location.                 S          2 (+2 more)

### Community 51 - "SRS area AUD"
Cohesion: 0.22
Nodes (10): Append-only audit log, Least-privilege DB roles (app, migrator, read-only), Old/new value recording on every change, Auditor, SRS coverage table (125/202 cited), SRS area AUD, FR-AUD-001: The system shall record who, what action, which module and record, old and           M           1, FR-AUD-003: The application database account shall have INSERT and SELECT only on the            M           1 (+2 more)

### Community 52 - "tds.ts"
Cohesion: 0.31
Nodes (9): annualTax(), DEFAULT_SURCHARGE, monthlyTds(), slabError(), slabTax(), SurchargeBand, taxBreakdown(), TaxSlab (+1 more)

### Community 53 - "SRS area AUTH"
Cohesion: 0.22
Nodes (9): Account lockout after 5 failures, SRS area AUTH, FR-AUTH-001: The system shall let users sign in with work email and password.                      M          1, FR-AUTH-003: Passwords shall be at least 10 characters and checked against a list of               M          1, FR-AUTH-004: After 5 failed attempts an account shall be locked for 15 minutes; counters           M          1, FR-AUTH-008: Password change, role change or deactivation shall end all existing sessions          M          1, FR-AUTH-009: Users shall reset a forgotten password through a single-use emailed link valid        M          1, FR-AUTH-011: Idle sessions shall expire after 30 minutes; absolute session life shall be 12        S          1 (+1 more)

### Community 54 - "FR-DLD-002: Large or frequently changing lists (audit log, a"
Cohesion: 0.25
Nodes (8): AI-assisted development policy, Encrypted daily backups, RPO 24h / RTO 4h, 150-item production code review checklist, Keyset (cursor) pagination, Mandatory production approval gate, Synthetic data only in lower environments, FR-DLD-002: Large or frequently changing lists (audit log, attendance events) shall use             M           1, FR-PRV-005: Development and testing shall use synthetic or anonymised data only;                    M           1

### Community 55 - "SRS area ESS"
Cohesion: 0.25
Nodes (8): Employee self-service portal, SRS area ESS, FR-ESS-001: Employees shall view and download their own profile, attendance calendar,           M          2, FR-ESS-002: Employees shall see a live leave balance (allocated, used, pending, available)      M          2, FR-ESS-003: Employees shall track the status of every request they raised (leave,               M          2, FR-ESS-004: Managers shall see a “My team” view with today’s attendance, who is on leave        M          2, FR-ESS-005: Employees shall view the organisation directory (name, designation,                 S          2, FR-ESS-006: Birthdays and work anniversaries shall be shown on the dashboard if the             C          2

### Community 56 - "pdf.ts"
Cohesion: 0.36
Nodes (5): Col, sendTable(), companyName(), letterPdf(), pdfBuffer()

### Community 57 - "SRS area LTR"
Cohesion: 0.25
Nodes (8): GST reimbursements (salary outside GST), SRS area LTR, FR-LTR-001: Recruitment: job openings, candidates, applications, interview schedules,         C        Later, FR-LTR-002: Onboarding and exit: checklists, document verification, clearance, full-and-      C        Later, FR-LTR-003: Performance: review cycles, goals, KPIs, appraisals, promotions.                  C        Later, FR-LTR-004: Expenses and reimbursements with multi-level approval and payroll payout.         C        Later, FR-LTR-005: Assets: inventory and assignment to employees.                                    C        Later, FR-LTR-006: Training: programs, participation, certifications.                                C        Later

### Community 58 - "PostgreSQL 16"
Cohesion: 0.29
Nodes (7): Background worker, PostgreSQL exclusion constraints (no overlap), pg-boss background job queue, PostgreSQL 16, Open decision: single vs multi-company (company_id + RLS), FR-ATT-004: HR shall assign shifts to employees with effective-from and effective-to dates;      M          2, FR-LEV-005: The system shall reject leave that overlaps an existing pending or approved          M          2

### Community 59 - "SRS area ORG"
Cohesion: 0.29
Nodes (7): Location geo-fence, SRS area ORG, FR-ATT-011: Check-in outside the location geo-fence shall be allowed but flagged for             S          2, FR-ORG-001: HR shall manage departments with optional parent department and                      M          2, FR-ORG-002: HR shall manage designations with grade.                                             M          2, FR-ORG-003: HR shall manage work locations with address, time zone and optional geo-             M          2, FR-ORG-005: Departments, designations and locations in use shall be deactivated, not             M          2

### Community 60 - "Integrity triggers"
Cohesion: 0.29
Nodes (7): Hierarchy cycle guard (manager/department), Integrity triggers, Finalised payroll immutability (payroll lock), Payroll Officer, FR-EMP-010: The system shall prevent circular manager chains.                                    M          2, FR-ORG-004: The system shall prevent circular department hierarchies.                            M          2, FR-PAY-007: Finalisation shall require a second approver; finalised runs and payslips shall      M          3

### Community 61 - "payroll-engine.test.ts"
Cohesion: 0.29
Nodes (4): validateGstin(), DEFAULT_RATES, BUILT_IN_REGIMES, TN

### Community 62 - "srs-graph.json"
Cohesion: 0.29
Nodes (6): directed, graph, hyperedges, links, multigraph, nodes

### Community 63 - "SRS area OTC"
Cohesion: 0.33
Nodes (6): Compensatory off credited to ledger, Overtime with manager approval, SRS area OTC, FR-OTC-001: Overtime shall be calculated from punches beyond shift end plus a                   M          2, FR-OTC-002: Work on a holiday or weekly off shall allow the employee to claim                   S          2, FR-OTC-003: Compensatory off shall expire after a configurable number of days.                  S          2

### Community 64 - "SRS area DLD"
Cohesion: 0.33
Nodes (6): Trigram employee search, SRS area DLD, FR-DLD-003: Sorting and filtering shall be allowed only on whitelisted, indexed columns with        M           1, FR-DLD-004: Employee search shall use a trigram index (pg_trgm) instead of full-table               S           2, FR-DLD-005: Queries shall select only needed columns and load related records in one                M           1, FR-DLD-006: Exports above 1,000 rows shall be generated by the background worker and                M           2

### Community 65 - ".oxlintrc.json"
Cohesion: 0.33
Nodes (5): plugins, rules, react/only-export-components, react/rules-of-hooks, $schema

### Community 66 - "Keep the public /api/v1 API stable"
Cohesion: 0.40
Nodes (5): admin-screens test mirrors frontend Configuration screens, Keep the public /api/v1 API stable, Error shape { code, message, fields?, requestId }, Never delete, skip or weaken tests, Backend contract is owned by the backend

### Community 67 - "build-graph.py"
Cohesion: 0.60
Nodes (4): Path, code_extract(), main(), Rebuild the project knowledge graph: backend code + frontend code + SRS + docs.

### Community 68 - "SRS area DB"
Cohesion: 0.40
Nodes (5): SRS area DB, FR-DB-001: Database             A connection pool (size per instance, timeout, max lifetime) shall be configured;, FR-DB-002: Database             Slow queries over 500 ms shall be logged and reviewed weekly;, FR-DB-003: Database             Multi-row transactions shall lock rows in a fixed order and be retried on, FR-DB-004: Database             Every migration shall be reviewed, tested on a copy of production schema in

### Community 69 - "SRS area OPS"
Cohesion: 0.40
Nodes (5): SRS area OPS, FR-OPS-001: Operations           Containers shall have CPU and memory limits; the API restarts automatically on, FR-OPS-002: Operations           Uptime monitoring every minute with alerts; application, access and database, FR-OPS-003: Operations           Security monitoring shall alert on repeated failed logins, permission-denied, FR-OPS-004: Operations           Backups shall be encrypted, stored off-server with restricted access, and

### Community 70 - "SRS area SET"
Cohesion: 0.40
Nodes (5): SRS area SET, FR-SET-001: Super Admin shall manage company profile, logo, financial year, time zone,           M           1, FR-SET-002: HR shall manage attendance, leave and holiday policies; changes take effect          M          2, FR-SET-003: Changes to settings shall be audited.                                                M           1, FR-SET-004: Super Admin shall view backup status and system health.                              S          4

### Community 71 - "Leave approval in one transaction with balance row lock"
Cohesion: 0.50
Nodes (4): Audit written in same transaction as change, Fixed lock order and deadlock retry, Leave approval in one transaction with balance row lock, FR-AUD-002: Audit entries for business changes shall be written in the same transaction as       M           1

### Community 72 - "SRS area REL"
Cohesion: 0.50
Nodes (4): SRS area REL, FR-REL-001: Availability         99.5% monthly availability during business hours., FR-REL-002: Backup               Daily database and file backups, 30-day retention, encrypted and stored off-, FR-REL-003: Recovery             Recovery point objective 24 h; recovery time objective 4 h.

### Community 73 - "SRS area SCL"
Cohesion: 0.50
Nodes (4): SRS area SCL, FR-SCL-001: Scalability          The API shall be stateless so more instances can run behind a load balancer;, FR-SCL-002: Scalability          Static assets shall be served through a CDN or the reverse proxy cache with, FR-SCL-003: Scalability          The database design shall allow a read replica for reports when measured load

## Ambiguous Edges - Review These
- `Access scope (own/team/department/all)` → `Open decision: single vs multi-company (company_id + RLS)`  [AMBIGUOUS]
  /home/jeyadev/hrms-backend/docs/HRMS_SRS_v0.2.txt · relation: conceptually_related_to

## Knowledge Gaps
- **406 isolated node(s):** `directed`, `multigraph`, `graph`, `nodes`, `links` (+401 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **9 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **What is the exact relationship between `Access scope (own/team/department/all)` and `Open decision: single vs multi-company (company_id + RLS)`?**
  _Edge tagged AMBIGUOUS (relation: conceptually_related_to) - confidence is low._
- **Why does `HRMS SRS v0.2` connect `HRMS SRS v0.2` to `extras.test.ts`, `worker.ts`, `storage.ts`, `SRS area PAY`, `imports.ts`, `SRS area RBAC`, `SRS area EMP`, `SRS area PRV`, `dashboard.routes.ts`, `SRS area APR`, `SRS area LEV`, `SRS area ATT`, `README — HRMS Backend`, `SRS area ANO`, `SRS area AUD`, `SRS area AUTH`, `SRS area ESS`, `SRS area LTR`, `SRS area ORG`, `SRS area OTC`, `SRS area DLD`, `SRS area DB`, `SRS area OPS`, `SRS area SET`, `SRS area REL`, `SRS area SCL`?**
  _High betweenness centrality (0.161) - this node is a cross-community bridge._
- **Why does `SRS area PAY` connect `SRS area PAY` to `worker.ts`, `storage.ts`, `HRMS SRS v0.2`, `Integrity triggers`, `Hardening items from reference implementation`?**
  _High betweenness centrality (0.058) - this node is a cross-community bridge._
- **Why does `FR-ATT-003: HR shall define shifts with start, end, break, grace period and support for          M          2` connect `SRS area ATT` to `workforce.routes.ts`, `attendance.service.ts`, `toast.tsx`?**
  _High betweenness centrality (0.048) - this node is a cross-community bridge._
- **What connects `directed`, `multigraph`, `graph` to the rest of the system?**
  _427 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `extras.test.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.05117845117845118 - nodes in this community are weakly interconnected._
- **Should `dependencies` be split into smaller, more focused modules?**
  _Cohesion score 0.04081632653061224 - nodes in this community are weakly interconnected._