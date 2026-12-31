# HRMS Backend

Backend for the HRMS described in `HRMS_SRS_v0.2.pdf`. Built per ADR-001: Node.js 22 + Express 5 + TypeScript + Prisma + PostgreSQL 16, as a modular monolith.

## Run locally

```bash
cp .env.example .env            # then generate the two 32-byte keys (command is in the file)
docker compose up -d            # PostgreSQL 16 on 127.0.0.1:5544
npm install
npx prisma migrate deploy
npm run db:seed                 # development only: shared setup + SYNTHETIC demo users (a real client: docs/OPERATIONS.md section 9)
npm run dev                     # API on :4000
npm run worker                  # outbox jobs + scheduled maintenance (separate process)
npm test                        # integration tests against the hrms_test database
```

Demo users (synthetic): `admin@`, `hr@`, `manager@`, `employee@`, `employee2@`, `auditor@`, `payroll@`, `payroll2@example.com`, password `Demo-Passw0rd!`.
Super Admin and HR Admin go through TOTP enrolment on first login (`/auth/mfa/setup` → `/auth/mfa/verify`).

## Layout

```
prisma/schema/            one .prisma file per module + migrations/
  migrations/…_constraints  hand-written SQL: exclusion constraints, audit partitions, triggers
src/
  app.ts  server.ts  worker.ts
  config/  lib/  middleware/
  modules/<auth|rbac|org|employees|attendance|leave|approvals|anomaly|platform|dashboard>/
tests/                    Vitest + Supertest, real PostgreSQL
```

Request pipeline: request ID → helmet/CORS → body limit → rate limit → auth (session check, idle/absolute timeout) → permission → Zod validation → service (transaction + audit) → error handler.

## What's implemented

| Area | Requirement IDs | Notes |
|---|---|---|
| Auth | FR-AUTH-001…011 | Argon2id, deny-list, DB lockout, TOTP for privileged roles, 15-min access token + rotating httpOnly refresh cookie, reuse → family revoke, CSRF double-submit, session list/revoke, reset link, forced first-login change |
| RBAC | FR-RBAC-001…009 | resource:action:scope, union of roles + grant/deny overrides, team = recursive manager chain, self-grant blocked, cache invalidation |
| Org | FR-ORG-001…005 | departments (cycle trigger), designations, locations with geo-fence + time zone, holidays, weekly offs |
| Employees | FR-EMP-001…007, 010 | code pattern, history with effective date, AES-GCM for PAN/Aadhaar/bank, masking, optimistic lock, self-service change requests via approval |
| Attendance | FR-ATT-001…012 | punch log, night shifts, late/early/OT, status rules, regularisation, HR correction, period lock (trigger) |
| Leave | FR-LEV-001…011 | ledger as source of truth, row-locked approve, exclusion constraint on overlap, half-day, cancel/cancel-request, year-end dry-run |
| Approvals | FR-APR-001…004, 006 | configurable multi-level chains, minDays steps, HR fallback, reminders |
| Anomalies | FR-ANO-001…006 | 6 rules, per-location config, review queue, never touches pay |
| Platform | FR-AUD, FR-NOT, FR-SET, FR-VAL, FR-DLD | partitioned append-only audit, outbox jobs, idempotency keys, keyset pagination, settings |
| Payroll | FR-PAY-001…010 | components, dated structures (no overlap), EPF/EPS/EDLI/admin, ESI (fixed-gross eligibility, ₹176/day waiver), state PT slabs, TDS old/new regime with YTD spreading, LOP from attendance, adjustments, maker-checker finalise, DB-immutable payslips, PDF payslip, NEFT bank file, PF ECR, ESI, PT, 24Q data |
| Reimbursements (GST) | FR-LTR-004 (early) | GST bills with GSTIN checksum, CGST+SGST vs IGST by place of supply, ITC flag, GST summary; approved claims paid via payroll as non-taxable |

### Payroll notes

- Formulas follow the ASPCV CRM payroll engine (`Salary Model.xlsx` port): proration over calendar days, EPF on Basic+DA capped at ₹15,000 (₹1,800), ESI eligibility from fixed gross so LOP never changes it.
- Salary is outside GST (CGST Act Schedule III). GST is applied only to vendor bills behind reimbursement claims.
- Statutory values are seeded defaults (EPF/ESI rates, PT for TN/KA/MH/TS/WB, FY 2025-26 tax slabs) and are editable at `/payroll/statutory/*`. **The client's finance team must confirm them before go-live** (SRS 3.6).
- Workflow: `POST /payroll-runs {period}` → `PUT /payroll-runs/:id/lop` (optional overrides) → `POST …/process` (locks attendance) → review → `POST …/finalise` by a *different* Payroll Officer → files at `GET …/files/{register|bank|pf-ecr|esi|pt|tds}` → `POST …/mark-paid`.
- Setting `payroll.policy.missingAttendanceIsLop` (default true) decides whether working days with no attendance record count as LOP.

## Not done yet

- **Payroll gaps**: overtime pay (needs OT approval, FR-OTC-001), surcharge above ₹50 L, Form 16, LWF, arrears auto-calculation, full-and-final settlement.
- **Documents**: needs MinIO/S3 + malware scan (FR-DOC, NFR-SEC-007).
- **Reports/exports, bulk Excel import** (FR-RPT, FR-DIM), announcements/policies (FR-ANN), letters, comp-off claims.
- **OpenAPI generation** (zod-to-openapi), Redis cache, Sentry.
- **Email transport**: worker logs instead of sending; wire Nodemailer/SES in `worker.ts`.
- **bcrypt rehash** (FR-AUTH-002): there are no legacy hashes here; add `bcryptjs` verify in `passwords.ts` when importing users from the reference system.
- The `hrms_app` role created by the migration is a template: in production, connect as a login granted `hrms_app`, not as the schema owner.
