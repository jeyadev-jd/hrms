# AGENTS.md — HRMS backend

Rules for anyone changing this repository: people and AI coding assistants (Claude Code reads this through `CLAUDE.md`). Read it fully before your first edit. If a request conflicts with a rule here, stop and ask the owner. Do not work around the rule.

Sister repo: `../hrms-frontend` (its own `AGENTS.md`). Requirements: `docs/HRMS_SRS_v0.2.pdf`, text copy `docs/HRMS_SRS_v0.2.txt`.

---

## 0. Required tool: graphify (mandatory)

Every contributor and every AI assistant **must** have graphify installed and **must** use it. No change is complete until the graph is updated.

**Install (once per machine):**
```
uv tool install graphifyy          # or: pipx install graphifyy
graphify install --platform claude # installs the /graphify skill for Claude Code
                                   # other assistants: --platform codex|cursor|gemini|aider|...
```
Check: `graphify --help` works, and `/graphify` is listed as a skill in Claude Code.

**Use it before you change anything:**
- Read `graphify-out/GRAPH_REPORT.md` to find where a feature lives.
- Run `graphify query "<feature>" --graph graphify-out/graph.json` to see the code and requirements involved.
- Run `graphify affected "<file or symbol>" --graph graphify-out/graph.json` before you edit, move or remove anything.

**Update it after every change. Not optional:**
- Code changed (backend or frontend): run `scripts/project-graph.sh`.
- SRS, README, any `AGENTS.md` or other docs changed: run `/graphify hrms-backend --update` (run from the repo root) in Claude Code, then `scripts/project-graph.sh`.
- If the script prints `STALE`, the update is not finished.
- A change that leaves the graph out of date is incomplete. Reviewers reject it.

---

## 1. Hard rules

These are not style preferences. Breaking one is a defect even if every check passes.

### 1.1 Never delete working code or logic to make something pass

- A failing typecheck, test or build means the code or the test is wrong. **Fix the cause.** Do not delete, comment out, stub, `any`-cast or `@ts-ignore` your way past it.
- Before you remove a function, file, route, field or branch, prove it is unused:
  `grep -rn "<name>" src tests prisma ../hrms-frontend/src`
  and check the graph: `graphify affected "<file or symbol>" --graph graphify-out/graph.json`.
- Some code **looks** unused but is registered by side effect. Never remove these because nothing imports them:
  - approval handlers: `registerApprovalHandler(...)`;
  - worker job handlers and maintenance tasks in `src/worker.ts`;
  - routers mounted in `src/app.ts`;
  - seed entries in `prisma/seed.ts`: roles, flows, salary components, statutory slabs, letter templates.
- Refactors keep behaviour. If behaviour must change, say which requirement (`FR-…`) changed and why.

### 1.2 Never delete or rewrite the database schema

- Do not remove models, fields, enums, enum values, relations, indexes or constraints from `prisma/schema/*.prisma`.
- Do not edit, rename or delete anything in `prisma/schema/migrations/`. Applied migrations are history.
- Every schema change is a **new forward migration** `prisma/schema/migrations/YYYYMMDDHHMMSS_<name>/migration.sql`.
  - Rename = add new column, copy data, deprecate the old one. Never drop.
  - Type change = new column plus backfill.
- **Forbidden** against the dev database or any shared or production database:
  - `prisma migrate reset`
  - `prisma db push` (any flags)
  - `DROP TABLE` / `DROP COLUMN` / `TRUNCATE`
  - deleting the Docker volume `hrms-db`

  Only the throwaway `hrms_test` and `hrms_shadow` databases may be reset; the test setup does that itself.
- Hand-written SQL lives in migrations and Prisma cannot see it: CHECK constraints, EXCLUDE (no-overlap) constraints, triggers, partitions, grants, generated columns. When you generate a diff with `prisma migrate diff`:
  - remove the spurious `DROP COLUMN "valid_during"` / `"period"` lines (generated columns);
  - keep every hand-written block;
  - review the SQL line by line before applying.
- Adding a value to a Postgres enum needs its own migration step. Never recreate an enum type.

### 1.3 Do not weaken security or integrity controls

Each of these is deliberate and covered by the SRS:

| Control | Where |
|---|---|
| Append-only `audit_logs`, `policy_acks`, `consents`, `policies` | DB triggers in migrations |
| Payroll lock on finalised runs and payslips; maker-checker (processor ≠ finaliser unless `payroll.policy.makerChecker = self_with_reason`, which demands an audited reason) | triggers + `payroll.service.ts` |
| 2-step sign-in for any role with sensitive access at dept/all scope (`grantsNeedMfa`) | `rbac/catalog.ts`, `auth.service.ts` |
| Attendance period lock after payroll processing | trigger + `lockPeriod()` |
| Leave ledger is the source of truth; `leave_balances` is a cache, checked nightly | `leave.service.ts`, worker |
| Field encryption (PAN, Aadhaar, bank account) and masking in output DTOs | `lib/crypto.ts`, `employees.dto.ts` |
| RBAC on every route: `permit`, `employeeScopeWhere`, `assertEmployeeInScope` | `middleware/core.ts`, `modules/rbac` |
| CSRF double-submit, refresh-token rotation with reuse detection, MFA for privileged roles, lockout | `modules/auth` |
| Uploads checked by magic bytes; downloads only via signed, expiring links | `lib/storage.ts`, `modules/documents` |
| Idempotency keys on money-moving POSTs; optimistic locking (`version`, 409) | `middleware/idempotency.ts` |
| Statutory values are data, never hard-coded in logic | `statutory_configs`, `pt_slabs`, `tax_slabs`, settings |
| Every setting is declared in `lib/settings.ts` and read with `getSetting()`; never read `prisma.setting` with an inline default | `lib/settings.ts` |

The rules for these controls:
- New routes get `permit(...)` plus scope checks.
- Never log tokens, passwords, OTP secrets, full PAN, Aadhaar or bank numbers, or unmasked email addresses.

### 1.4 Tests

- Never delete, skip (`.skip`, `.only`) or weaken a test to go green. If a requirement changed, update the test **and** say which requirement.
- New behaviour gets a test. Tests run against `hrms_test`, which is recreated each run.
- `tests/admin-screens.test.ts` mirrors the requests the frontend Configuration screens send. Change both together.

### 1.5 Data and secrets

- No real personal data anywhere: code, seed, tests, fixtures, docs. Demo users are synthetic (`*@example.com`).
- Never commit `.env`, keys or credentials. Add new variables to `.env.example` with a safe placeholder.

### 1.6 Keep the public API stable

`hrms-frontend` depends on the routes and response shapes under `/api/v1`.
- You may add fields and routes.
- Renaming or removing a field or route needs the frontend change in the same piece of work.
- Error shape stays `{ code, message, fields?, requestId }`.

---

## 2. Stack

Node 22 · Express 5 · TypeScript · Prisma 6 (multi-file schema) · PostgreSQL 16 · zod · argon2 · otplib · pdfkit · exceljs · nodemailer · vitest + supertest. ADR-001 in the SRS records the choice.

## 3. Layout

```
src/
  app.ts                 Express app: middleware chain, routers mounted here
  server.ts              HTTP entry
  worker.ts              background worker: outbox jobs + scheduled maintenance
  config/env.ts          validated environment (zod); every env var is declared here
  lib/                   prisma + withTx, audit, crypto, storage (local disk), mailer (SMTP),
                         pdf, export (xlsx/pdf tables), jobs (outbox), dates, pagination, validate, errors
  middleware/            core (authenticate, permit, csrf, request id, errors), idempotency
  modules/<area>/        <area>.routes.ts (+ .service.ts) per SRS area
prisma/schema/           *.prisma by domain; migrations/ (forward only)
prisma/seed.ts           idempotent seed
tests/                   vitest + supertest; helpers.ts, global-setup.ts
docs/                    SRS, SRS_COVERAGE.md, project-graph/
scripts/                 build-graph.py, project-graph.sh, srs_graph.py
```

Modules:
- auth, rbac, org, employees (+ profile changes), attendance, leave, approvals, anomaly
- payroll: engine, statutory, tds, files, reimbursement/GST
- gst, documents (+ letters), comms (announcements, policies)
- workforce: overtime, comp-off, probation
- reports, imports, privacy, platform (settings, notifications, audit), dashboard

## 4. How things fit

- **Write path.** Every write runs inside `withTx(async (tx) => …)`.
  - The audit row is written with `audit(tx, …)` in the same transaction.
  - Side effects (email, notifications, fan-out) are queued with `enqueue`/`notify` in the same transaction. `worker.ts` picks them up after commit and retries up to 5 times.
- **Approvals.** A module calls `startApproval(tx, type, employeeId, { <targetId> })` and registers `registerApprovalHandler(type, { onApproved, onRejected })`. Flows are data (`approval_flows`, editable in the UI). A new request type needs all of:
  1. an enum value;
  2. a nullable FK on `approval_requests`;
  3. the `num_nonnulls` CHECK updated in a new migration;
  4. the `Target` type in `approvals.service.ts`;
  5. the flow enum in `approvals.routes.ts`;
  6. a seeded flow;
  7. the type in the frontend `pages/admin/Flows.tsx`.
- **Core + jurisdiction packs (review CR-01..04, CR-22).** The core knows no country. Country law lives in `src/packs/<code>/` (India `in`, UAE mainland `ae`, DIFC `ae-difc`), each implementing `JurisdictionPack` (`src/packs/types.ts`): calculators, declared settings, document types, claim tax, files, settlement deadline.
  - Each legal entity (`legal_entities`) runs one pack. Employee entity = own, else location's, else default (`modules/org/entities.ts`). One payroll run = one entity and one currency.
  - Add a country: new folder under `src/packs/`, one line in `registry.ts`, its settings in `settings-index.ts`, tests. If the core must change, that is a core defect: fix the core generically.
  - `tests/core-neutral.test.ts` fails if core code names a statutory scheme beyond the shrinking legacy list. Never raise a number there; lower it when you move code into a pack.
  - `src/packs/in/reference-engine.ts` is the frozen v0.3 engine for `tests/pack-parity.test.ts`. Do not change or use it.
- **Payroll.**
  - `src/packs/engine.ts` is pure (no I/O); `modules/payroll/engine.ts` is the v0.3 India adapter over it; `payroll.service.ts` gathers inputs and calls the entity's pack.
  - Run states: draft → processing → review → finalised → paid.
  - PF, ESI, PT, LWF, TDS (with surcharge), GST on reimbursements.
  - The finance team must confirm all statutory figures.
- **Leave.** Ledger entries (`post`) under a row lock (`lockBalance`). An EXCLUDE constraint blocks overlapping requests.
- **Files.** `lib/storage.ts` writes to local disk under `STORAGE_DIR`. To move to S3/MinIO, keep the same function signatures.
- **Email.** `lib/mailer.ts` sends over SMTP using the `SMTP_*` env vars.
  - Dev: Mailpit (`docker compose up -d mail`, inbox http://localhost:8025).
  - No `SMTP_HOST` set = log only.
  - Production requires TLS.
- **Settings.** Add a new setting to `SETTINGS` in `lib/settings.ts` (fields, type, default, owner, pack). The API and the Settings screen pick it up; no other registration.
- **Review of v0.3.** `../docs/REVIEW_v0.3_RESPONSE.md` tracks each drawback (D) and change (CR): done, partial, open.
- **Requirement IDs.** Cite the ID in a comment where you implement it (`// FR-LEV-004: …`). The SRS map and the graph rely on it.

## 5. Project graph (graphify)

One knowledge graph covers backend code, frontend code, every SRS requirement, and the concepts Claude extracted from the SRS and the docs.

| File | What |
|---|---|
| `graphify-out/graph.html` (copy in `docs/project-graph/graphify-out/`) | interactive graph, open in a browser |
| `graphify-out/GRAPH_REPORT.md` | central nodes, clusters, surprising links, gaps |
| `graphify-out/graph.json` | data for `graphify query / path / explain / affected` |
| `docs/SRS_COVERAGE.md` | each requirement ID → files that cite it |

Use it:
```
graphify query "how is leave approved" --graph graphify-out/graph.json
graphify affected "payroll.service.ts" --graph graphify-out/graph.json   # before refactoring or deleting
graphify path "withTx()" "SRS area PAY" --graph graphify-out/graph.json
```

Keep it current:
- **After code changes:** run `scripts/project-graph.sh`. It runs offline with no LLM calls. It re-parses code and reuses Claude's cached reading of the docs.
- **After editing the SRS, README or an AGENTS.md:** the script reports those files as `STALE` and leaves them out. Re-read them with Claude:
  - In Claude Code, run `/graphify hrms-backend --update` (run from the repo root). Only changed docs are sent to Claude subagents; the results are cached.
  - Then run `scripts/project-graph.sh` again to fold in the frontend and the SRS requirement links.
- Never commit `graphify-out/cache/`.

## 6. Commands

```
docker compose up -d db mail     # Postgres 16 on 127.0.0.1:5544; Mailpit SMTP :1025, inbox :8025
npm run db:migrate               # prisma migrate deploy (forward only)
npm run db:seed                  # idempotent
npm run dev                      # API on :4000
npm run worker                   # outbox + maintenance jobs
npm test                         # full suite, must stay green
npx tsc -p . --noEmit            # must stay clean
scripts/project-graph.sh         # refresh the graph
```

## 7. Done means

- [ ] `npx tsc -p . --noEmit` clean
- [ ] `npm test` green, no test removed or skipped
- [ ] no model, field, enum value, constraint or migration removed; new schema work is in a new migration
- [ ] new routes have `permit` + scope checks, write audit rows, and validate input with strict zod schemas
- [ ] requirement IDs cited; `.env.example` updated if config changed
- [ ] frontend updated in the same change if an API shape changed
- [ ] graph updated with graphify (no `STALE` output) (`scripts/project-graph.sh`)
