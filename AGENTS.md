# AGENTS.md — HRMS (single rules file)

The one rules file for this repository, for people and AI coding assistants. Claude Code reads it through `CLAUDE.md`; Codex, Cursor and other tools read `AGENTS.md` directly. Read it fully before your first edit.

If a request conflicts with a rule here, **stop and ask the owner**. Do not work around the rule.

```
~/hrms
  hrms-backend/    Express 5 + Prisma 6 + PostgreSQL 16 API, worker, tests
  hrms-frontend/   React 19 + Vite + Tailwind v4 web app
  docs/            SRS, design PDFs, change registers, checklists, team docs (generators in docs/source/)
  deploy/          production compose stack (nginx TLS, migrate step, hrms_app role, backup service, ClamAV)
  security/        dependency audit allow-list
```

Requirements: `hrms-backend/docs/HRMS_SRS_v0.2.pdf` (text copy `.txt`), `docs/HRMS_SRS_v0.3.md`, SRS v0.4 PDF in `docs/`.
Change tracking: `docs/DESIGN_CHANGE_RESPONSE.md` (GM design change document), `docs/REVIEW_v0.3_RESPONSE.md` (v0.3 review).

---

## 0. graphify is mandatory

Every contributor and every AI assistant **must** have graphify installed and **must** use it. A change that leaves the graph out of date is incomplete; reviewers reject it.

**Install (once per machine)**
```
uv tool install graphifyy            # or: pipx install graphifyy
graphify install --platform claude   # adds the /graphify skill to Claude Code
                                     # other tools: --platform codex|cursor|gemini|aider|...
```
Check: `graphify --help` works and `/graphify` is listed as a skill.

**Before you change anything** (run from `hrms-backend/`)
```
graphify query "<feature or screen>"  --graph graphify-out/graph.json
graphify affected "<file or symbol>"  --graph graphify-out/graph.json   # before editing, moving or deleting
graphify path "withTx()" "SRS area PAY" --graph graphify-out/graph.json
```
Also read `graphify-out/GRAPH_REPORT.md` to find where a feature lives.

**After every change**
| You changed | Run |
|---|---|
| Backend or frontend code | `hrms-backend/scripts/project-graph.sh` |
| SRS, README, this AGENTS.md or other docs | `/graphify hrms-backend --update` in Claude Code (from the repo root), then `scripts/project-graph.sh` |

- `STALE` in the script output means the update is not finished.
- The graph merges incrementally on top of the shared team graph. Never rebuild it from scratch or delete `graphify-out/` without the owner's OK.
- Never commit `graphify-out/cache/`.

| Graph file | What |
|---|---|
| `hrms-backend/graphify-out/graph.html` (copy in `docs/project-graph/`) | interactive graph |
| `hrms-backend/graphify-out/GRAPH_REPORT.md` | central nodes, clusters, gaps |
| `hrms-backend/graphify-out/graph.json` | data for query / path / explain / affected |
| `hrms-backend/docs/SRS_COVERAGE.md` | requirement ID → files that cite it |

Frontend nodes are prefixed `fe_`.

---

## 1. Do and don't

### Do
- **Do** query the graph and read the code before editing; run `graphify affected` before removing or moving anything.
- **Do** fix the cause when a typecheck, test or build fails.
- **Do** add every schema change as a **new forward migration** `hrms-backend/prisma/schema/migrations/YYYYMMDDHHMMSS_<name>/migration.sql`, then `npm run db:migrate` and `npx prisma generate`.
- **Do** run every write inside `withTx`, write the audit row with `audit(tx, …)` in the same transaction, and queue side effects with `enqueue` / `notify`.
- **Do** guard every new route with `permit(...)` plus a scope check (`employeeScopeWhere`, `assertEmployeeInScope`) and validate input with strict zod schemas (`.strict()`).
- **Do** check `version` with `expectVersion()` on every edit of an editable record and return `version` in its DTO.
- **Do** put country law in a jurisdiction pack (`src/packs/<code>/`) and client-specific behaviour in a client extension (`src/packs/clients/`).
- **Do** declare new settings in `lib/settings.ts` and read them with `getSetting()`.
- **Do** add a new backend area as one entry in `src/modules/manifest.ts` and its permissions in `modules/rbac/catalog.ts`.
- **Do** add a new status move as a row in `workflow_edges` (in a migration).
- **Do** add a test for new behaviour, and cite the requirement ID in a comment (`// FR-LEV-004: …`).
- **Do** run `npm run contract:update` after an API shape change and update the frontend in the same piece of work.
- **Do** send every visible frontend string through `tt()` and add its Arabic to `lib/i18n-ar.ts`.
- **Do** use the primitives in `components/ui.tsx` and the theme tokens in `index.css`.
- **Do** open every screen you touched in a browser against the running API and check for console errors.
- **Do** keep commits authored by the owner only, and update the graph before you call work done.

### Don't
- **Don't** delete, comment out, stub, `any`-cast or `@ts-ignore` working code to make something pass.
- **Don't** delete, `.skip`, `.only` or weaken a test to go green. If a requirement changed, update the test and name the requirement.
- **Don't** remove models, fields, enums, enum values, relations, indexes or constraints, and **don't** edit, rename or delete applied migrations.
- **Don't** run against the dev, shared or production database:
  - `prisma migrate reset`
  - `prisma db push` (any flags)
  - `DROP TABLE` / `DROP COLUMN` / `TRUNCATE`
  - deleting the Docker volume `hrms-db`

  Only `hrms_test`, `hrms_shadow` and `hrms_restore_test` may be reset.
- **Don't** weaken a security or integrity control (table in §2.3), turn off audit, or bypass `permit`.
- **Don't** remove code that looks unused but is registered by side effect: approval handlers, worker jobs, routers in the module manifest, seed entries.
- **Don't** name a statutory scheme (PF, ESI, GST, TDS, WPS, GPSSA…) in core code, and **don't** raise the legacy numbers in `tests/core-neutral.test.ts`.
- **Don't** fork the core or edit a pack for one client.
- **Don't** add syntax to salary formulas (`lib/formula.ts`) or put statutory logic in a formula.
- **Don't** touch `src/packs/in/reference-engine.ts` (frozen for the parity test).
- **Don't** read live approval-flow steps for an in-flight request (steps are pinned in `steps_snapshot`).
- **Don't** cap a list with a bare `take:` the user cannot page past.
- **Don't** log tokens, passwords, OTP secrets, full PAN, Aadhaar or bank numbers, or unmasked emails.
- **Don't** put real personal data anywhere. Demo users are synthetic `*@example.com`.
- **Don't** commit `.env`, keys, certificates, `.demo-mfa.json`, `.demo-passwords.json`, `backups/` or `deploy/.env.prod`.
- **Don't** store the access token outside memory, bypass `api()` with raw `fetch`, build file URLs by hand, or put personal data in query strings.
- **Don't** add a component library, gradients, glow effects, emoji or marketing-style copy to the UI.
- **Don't** use physical CSS classes (`ml-/mr-/pl-/pr-/left-/right-/text-left/text-right`); they break right-to-left.
- **Don't** mark legal, payroll or tax figures as verified or signed off on anyone's behalf.
- **Don't** push, merge, or delete branches without the owner's explicit OK.

---

## 2. Backend rules (`hrms-backend/`)

### 2.1 Schema
- Rename = add new column, copy data, deprecate the old one. Never drop. Type change = new column plus backfill.
- Hand-written SQL lives in migrations and Prisma cannot see it: CHECK and EXCLUDE constraints, triggers, partitions, grants, generated columns. When you use `prisma migrate diff`, remove spurious `DROP COLUMN "valid_during"` / `"period"` lines, keep every hand-written block, and review the SQL line by line.
- Adding a Postgres enum value needs its own migration step. Never recreate an enum type.

### 2.2 Public API
- You may add fields and routes. Renaming or removing one needs the frontend change in the same work.
- Lists (`lib/pagination.ts`): worklists and admin lists use `listPageQuery` → `{ items, page, pageSize, total }` (max 100); append-only logs use `cursorQuery` → `{ items, nextCursor }` and expose public ids only.
- Errors are RFC 9457 problem details with the legacy members `{ code, message, fields?, requestId }`. Build them with `problem()`; never drop the legacy members.
- Conflict codes clients rely on: `STALE_VERSION`, `BAD_TRANSITION`, `PERIOD_CLOSED`, `IDEMPOTENCY_KEY_REUSED`, `LOCKED`, `OVERLAP`.

### 2.3 Security and integrity controls (never weaken)

| Control | Where |
|---|---|
| Append-only `audit_logs`, `policy_acks`, `consents`, `policies`, `rule_revisions` | DB triggers |
| Payroll lock on finalised runs and payslips; maker-checker (`self_with_reason` demands an audited reason) | triggers + `payroll.service.ts` |
| Closed months: adjustments and rates used by a finalised run cannot change (`PERIOD_CLOSED`) | DB triggers |
| Allowed status moves only (`workflow_edges`, `BAD_TRANSITION`) | DB trigger on each status table |
| Version check on editable records (`STALE_VERSION`) | `lib/version.ts` + version triggers |
| 2-step sign-in for roles with sensitive access (`grantsNeedMfa`); single-use ticket; lockout | `rbac/catalog.ts`, `auth.service.ts` |
| Attendance period lock after payroll processing | trigger + `lockPeriod()` |
| Leave ledger is the source of truth; `leave_balances` is a cache, checked nightly | `leave.service.ts`, worker |
| Field encryption (PAN, Aadhaar, bank) with blind indexes; masking in DTOs | `lib/crypto.ts`, `employees.dto.ts` |
| RBAC on every route | `middleware/core.ts`, `modules/rbac` |
| CSRF double-submit, refresh-token rotation with reuse detection | `modules/auth` |
| Uploads checked by magic bytes and virus-scanned (fail closed); signed, expiring download links | `lib/storage.ts`, `lib/scan.ts` |
| Breached-password check (HIBP range, k-anonymity) | `modules/auth/passwords.ts` |
| Idempotency keys on money-moving POSTs, matched on request body | `middleware/idempotency.ts` |
| No personal values in the audit log; pay hidden from readers without pay access | `lib/audit.ts` (`sanitize`, `hidePay`) |
| No tokens in URLs' query strings, jobs or logs | `auth.service.ts` (`createPasswordLink`), `lib/logger.ts` (`requestLog`), `deploy/nginx.conf` |
| Dependency gate in CI (allow-list with reason and expiry) | `scripts/audit-check.mjs`, `security/audit-allowlist.json` |
| Statutory values are data, never hard-coded | `statutory_configs`, `pt_slabs`, `tax_slabs`, settings |

### 2.4 How things fit
- **Modules.** `src/modules/manifest.ts` lists every area and its routers; `app.ts` mounts from it (`auth` and signed files mount first). `tests/module-manifest.test.ts` fails if a router is left out. Optional modules can be switched off in Settings (`platform.modules`, `middleware/modules.ts`).
- **Write path.** `withTx` → `audit(tx, …)` → `enqueue`/`notify`. `worker.ts` runs jobs after commit, retries up to 5 times, and writes a heartbeat every 15 s (keep `beat()`).
- **Approvals.** `startApproval(tx, type, employeeId, { <targetId> })` + `registerApprovalHandler(type, …)`. Flows are data. Steps support `managerDepth` (nth manager up) and `requireAll` (every approver must approve). A new request type needs all of:
  1. an enum value;
  2. a nullable FK on `approval_requests`;
  3. the `num_nonnulls` CHECK in a new migration;
  4. the `Target` type in `approvals.service.ts`;
  5. the flow enum in `approvals.routes.ts`;
  6. a seeded flow;
  7. the type in frontend `pages/admin/Flows.tsx`.
- **Core + jurisdiction packs.** The core knows no country. Packs: India `in`, UAE mainland `ae`, DIFC `ae-difc`, ADGM `ae-adgm`, each a `JurisdictionPack` (`src/packs/types.ts`).
  - Each legal entity runs one pack; one payroll run = one entity and one currency.
  - Packs declare `retention` with `verified` (false until counsel signs off).
  - Add a country: new folder under `src/packs/`, one line in `registry.ts`, settings in `settings-index.ts`, tests. A core change it forces is a core defect: fix the core generically.
  - Client extensions: `ClientExtension` in `src/packs/clients/`, built with `extendPack()`, registered as `<BASE>+<CLIENT>`.
  - Salary formulas: numbers, CTC, CTC_M, earlier component codes, `+ - * / ( )`, `min`, `max`, `round`.
- **History.** Rules a run reads are versioned in `rule_revisions` (`lib/revisions.ts`); PT slabs are versioned by `valid_from`; tax slabs stay editable in-year with history kept.
- **Payroll.** `src/packs/engine.ts` is pure; `payroll.service.ts` gathers inputs and calls the entity's pack. States: draft → processing → review → finalised → paid. Finance must confirm all statutory figures.
- **Leave.** Ledger entries under a row lock; an EXCLUDE constraint blocks overlap. Leave on behalf needs `leave_on_behalf:create` and sets `appliedBy`.
- **Imports.** Upload → dry run → commit (or "import valid rows") → re-check. Replies carry `totals` and `committedAt`.
- **Files.** `lib/storage.ts` (local disk or S3). Every upload goes through `sniff()` then `assertClean()`. Never write files elsewhere.
- **Email.** `lib/mailer.ts` over SMTP; dev uses Mailpit; production requires TLS.
- **Operations.** Runbook `hrms-backend/docs/OPERATIONS.md`: backups, S3, ClamAV, monitoring, alerts.

---

## 3. Frontend rules (`hrms-frontend/`)

- Types in pages mirror API responses. Never "fix" a type error by changing what you send or expect; check the route in `hrms-backend/src/modules/**/*.routes.ts`.
- New code calls the API with `call()` (`lib/api-client.ts`), typed from the generated `lib/api-schema.ts`. Never edit `api-schema.ts` by hand.
- `tests/admin-screens.test.ts` (backend) sends exactly what the Configuration screens send. Change them together.
- The access token lives only in memory (`lib/auth.ts`). Refresh uses the httpOnly cookie plus `X-CSRF-Token`.
- `can()` / `useCan()` only hide UI; the API enforces permissions.
- Files download through `download()` or `openSigned()`. Money-moving POSTs send an `Idempotency-Key`.
- Paged lists show `<Pager>` and reset to page 1 when a filter changes. Edit forms send the record's `version`.
- **Language.** Every visible string through `tt()`; Arabic in `lib/i18n-ar.ts`. Shared primitives already translate plain-string props; don't wrap twice. Dates use `DL` from `lib/format.ts`.
- **Design.**
  - Bright theme from the GM logo: mint `#7DBF78` (`brand`) on white, dark sidebar (`ink`); tokens in `src/index.css`.
  - Short, plain text ("Sign in", "Nothing pending."). One-line subtitles at most.
  - Keep `components/GmLogo.tsx` (vector logo).
  - Login: dark logo panel left (~42%), form right, show/hide toggle on every password field (`PasswordInput`).
- **New page:**
  1. add the file in `pages/`;
  2. add the route in `App.tsx`;
  3. add the nav item in `layout/Shell.tsx`, guarded with `can(...)`.

  Cite the requirement ID on the component.

---

## 4. Commands

**Backend** (`hrms-backend/`)
```
docker compose up -d db mail          # Postgres 127.0.0.1:5544; Mailpit :1025 / inbox :8025
npm run db:migrate                    # forward only
npm run db:seed                       # idempotent
npm run dev                           # API on :4000
npm run worker                        # outbox + maintenance
npm test                              # full suite, must stay green
npx tsc -p . --noEmit                 # must stay clean
npm run contract:check | contract:update
npm run audit:check
npm run backup | backup:verify
npm run demo:data                     # dev only
scripts/project-graph.sh              # refresh the graph
```

**Frontend** (`hrms-frontend/`)
```
npm run dev       # http://localhost:5173, proxies /api to :4000
npx tsc -b        # must stay clean
npm run build     # must succeed
npm run lint      # oxlint
```

---

## 5. Done means

- [ ] graph queried before the change, and updated after it (no `STALE`)
- [ ] backend `npx tsc -p . --noEmit` clean and `npm test` green, no test removed or skipped
- [ ] frontend `npx tsc -b` clean and `npm run build` succeeds
- [ ] no model, field, enum value, constraint or migration removed; schema work in a new migration
- [ ] new routes: `permit` + scope, audit row, strict zod input, version check on edits
- [ ] `npm run contract:check` passes, or `contract:update` with the frontend change
- [ ] every touched screen opened in a browser with no console errors
- [ ] requirement IDs cited; `.env.example` updated if config changed
- [ ] no secrets or real personal data added
- [ ] change register or checklist in `docs/` updated if a tracked item changed
