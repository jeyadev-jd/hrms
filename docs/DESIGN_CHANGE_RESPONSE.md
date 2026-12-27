# Response to "GM HRMS design change document" (22 Dec 2026)

Each change ID from the document, what was done, and where. Status uses the document's terms:
**Done** = implemented or applied to the design doc · **Proposed answer** = implemented the document's proposal, needs both sign-offs · **Open** = not done.

Two findings shape this response:

1. **Many C-items were errors in the generated design doc, not in the code.** The old generator guessed bodies and flags with regular expressions. It is replaced: the backend test suite now records the real zod schemas and responses (`src/lib/contract.ts`), and `docs/source/build_contract.py` turns them into `docs/api/openapi.json` and the design doc. 138 of 183 operations are captured from tests; the other 45 are marked **unverified** in the design doc.
2. All P0 decisions were implemented as the document **proposes**. They still need the "Agreed" sign-off from both sides.

## Decisions

| ID | Status | What was done |
|---|---|---|
| D-01 Tenancy | Proposed answer | One deployment per client; no `tenant_id`. Forward-only migrations run with `npm run db:migrate`. |
| D-02 Customisation | Proposed answer | Config + packs + extension points only. Extension points today: pack interface (S-01), settings registry, approval flows, salary components, letter templates, notification templates (N-10). Webhooks: open. |
| D-03 IDs | Done | Internal `id` never leaves the API; `public_id` only. Pagination cursors are now opaque (`c1.<base64url>`), so no row id leaks there either. |
| D-04 Money | Done | `NUMERIC(12,2)` in the database, rounded to 2 places in code, currency on every run and payslip. Rounding beyond that is a pack rule. |
| D-05 Time | Done | `timestamptz` UTC instants; attendance day = date at shift start in the location (else entity) time zone; nightly day builder uses that zone (W-01). |
| D-06 Effective dating | Done | EXCLUDE no-overlap on salary structures, employee shifts, leave; rates by `valid_from`; payslip snapshot holds every input and the pack version. |
| D-07 API conventions | Done · Proposed answer awaiting sign-off (pagination rule) | Errors are RFC 9457 problem details (`application/problem+json`, `type/title/status/detail/instance`), legacy `code/message/fields` kept. Creates return 201 + resource. Stale `version` → 409. Idempotency-Key on money/attendance/leave POSTs. Pagination (round 3): one rule in `lib/pagination.ts`. Worklists and admin lists return `{ items, page, pageSize, total }` (default 50, max 100, `pageSize=101` → 400); append-only logs (audit, notifications, punches) use opaque cursors. The seven lists that were silently capped at 50–500 rows now page, with a pager on screen. |
| D-08 Encryption | Done (code + key sources) · Open (KMS account setup) | Keys can now come from a mounted secret file (`FIELD_KEYS_FILE`, must be chmod 600) or a command (`FIELD_KEYS_COMMAND`, e.g. a KMS decrypt), so they stay out of `.env`. Ciphertext `v2.<kid>.…` carries its key id; keyring `FIELD_ENCRYPTION_KEYS` + `FIELD_ENCRYPTION_KEY_ID`; `scripts/rotate-field-keys.ts` re-encrypts and back-fills; HMAC blind indexes (`pan_bidx`, `aadhaar_bidx` unique, `account_bidx`); audited `POST /employees/:id/reveal` with a reason, `employee_sensitive:export` only. Choosing and configuring the KMS account per client: deployment work, open. |

## Corrections

| ID | Status | Finding · change |
|---|---|---|
| C-01 Auth routes | Done (doc) | Code was already right: login sends email+password, forgot-password always answers the same, MFA uses the ticket, refresh rotates with reuse detection, reset revokes sessions. The doc said "signed in" because the generator had no public flag; it now shows **public**. |
| C-02 Bodies | Done | Doc bodies now come from the real schemas. Code changes: reject requires `comment`; mark-paid takes `paidOn` (+ `paymentRef`). Document upload is a raw file with query fields (`type`, `fileName`, `expiryDate`), not multipart — the contract says so. |
| C-03 Path params as body | Done (doc) | Generator bug; real bodies shown (e.g. settings `value`, `validFrom`). |
| C-04 Required markers | Done (doc) | Generator bug; markers now from zod `isOptional()` (e.g. leave `startDate`/`endDate` required). |
| C-05 Creates return lists | Done (doc) | Code already returned 201 + resource; doc now shows the captured response. |
| C-06 Copy-pasted responses | Done (doc) | Generator bug; captured responses shown. |
| C-07 GETs writing tables | Done (doc) | Generator counted code after the handler; it now stops at the handler and follows real imports. |
| C-08 Approvals "no table" | Done | Doc shows approval_requests/actions/flows; decision body `comment`; S-04 written. |
| C-09 Dedicated permissions | Done | New: `tax_declarations:*`, `policies:*`, `holidays:*`, `weekly_offs:*`, `probation:read`, `payroll_runs:finalise`, `payroll_runs:mark_paid`. Migration `20261224000100` gives every role that held the borrowed permission the new one (same scope), so no one loses access. |
| C-10 Screen ownership | Done (doc) | Payroll screen only **reads** entities (no POST /employees or /legal-entities in its code). Probation stays reachable from Employees. |
| C-11 Leave ledger | Done (doc) | Code already writes the ledger (reserve on apply, debit on approve, release on reject/cancel) with balances updated in the same transaction and checked nightly. |
| C-12 Leave preview | Done | Returns `totalDays`, `excludedDays`, balance (available, after), overlaps and every policy violation; the apply form shows them and blocks submit. |

## New endpoints and jobs

| ID | Status | What |
|---|---|---|
| N-01 Profile changes | Done (existed) | `POST/GET /me/profile-change-requests`, approval type `profile_change`. |
| N-02 Separation | Done | HR can still record one directly (`POST /employees/:id/separation`). New: employee resigns (`POST/GET/DELETE /me/resignation`), manager then HR approve (`separation` approval type), approval sets on notice; HR list `GET /separation-requests`; Resignation card on My profile. |
| N-03 Leave encashment | Done | `POST /leave-encashments`: encashable types only, ledger debit + payroll earning in one transaction, priced by the pack. |
| N-04 Bank, addresses, contacts | Done (existed) | `POST /employees/:id/bank-accounts|addresses|emergency-contacts`; bank numbers encrypted + blind index. |
| N-05 Adjustments | Done | `GET /payroll/adjustments`, `DELETE /payroll/adjustments/:id` (not for claims or finalised months). New: a salary revision dated inside a finalised month creates `ARREARS` adjustments in the next open month (`modules/payroll/arrears.ts`); Adjustments card on Payroll runs. |
| N-06 Import dry run | Done (existed) | Upload validates (dry run), row errors, re-upload, commit. |
| N-07 Maker-checker | Done (existed) | `payroll.policy.makerChecker` = `different_user` (strict) or `self_with_reason` (audited); runs store processedBy/finalisedBy. |
| N-08 Tax proofs | Done | `POST/GET /me/tax-declarations/:year/proofs`, `GET /tax-declarations/:id/proofs`; documents type `tax_proof`; upload card on the Tax declaration page. |
| N-09 Shift reassignment | Done (existed) | `POST /shifts/assignments`, `GET /employees/:id/shifts`. |
| N-10 Admin endpoints | Done (API + screens) | `/notification-templates` (used by the email worker), `/users/:id/permission-overrides` (also trigger 2-step sign-in), `GET/DELETE /users/:id/sessions`; anomaly rules existed. Screens: Configuration → Email templates; Roles & users → Access (overrides + sessions); Employee → Leave tab (encashment). |
| N-11 Unshown endpoints | Done | 183 endpoints; 141 used by a screen. The rest are listed with permissions in `docs/specs/S-07_rbac_matrix.md` and in `openapi.json`; none deleted. |
| W-01 Day builder | Done | Per punch (existed) + nightly pass for yesterday per location time zone. |
| W-02 Anomalies | Done (existed) | Evaluated on punch and regularisation. |
| W-03 Accrual | Done | Monthly accrual job (idempotent by month); carry-forward/lapse via year-end run (existed). |
| W-04 Reminders | Done (existed) | Document expiry and probation reminders, daily. |
| W-05 Outbox | Done | Retry with backoff, dead letter after 5; new: stuck "running" jobs re-queued after 15 minutes. |
| W-06 Approval reminders | Done (existed) | Hourly, per step `escalateAfterH`. |

## Specifications

| ID | Status | File |
|---|---|---|
| S-01 Pack contract | Done | `specs/S-01_country_pack_contract.md` |
| S-02 Data model | Done (generated) | `specs/S-02_data_model.md` (65 tables) |
| S-03 State machines | Done | `specs/S-03_state_machines.md` |
| S-04 Approval engine | Done | `specs/S-04_approval_engine.md` |
| S-05 Payroll + golden cases | Done (tests) · Open (sign-off) | `specs/S-05_payroll_calculation.md` |
| S-06 API contract | Done (generated + drift check + typed client) | `api/openapi.json`; `npm run contract:check` fails on removed operations, lost response fields or new required inputs; runs in `.github/workflows/ci.yml` |
| S-07 RBAC matrix | Done (generated) | `specs/S-07_rbac_matrix.md` |
| S-08 Retention | Done in code · Open (legal sign-off of figures) | `specs/S-08_retention.md`; each pack declares `retention` (IN 8 / AE 5 / DIFC 6 years, sources, `verified: false`) |

## Open questions — proposed answers used

| Question | Answer used |
|---|---|
| Deployment per client or shared? | One per client (D-01) |
| Data residency | Per deployment; choose the region per client |
| Finance role | Permission set on Payroll Officer; a client may split it into a custom role (S-07) |
| "Team" scope | Direct reports only |
| Can a finalised run reopen? | No; next run or off-cycle |
| Approved leave cancelled after lock | HR ledger credit + reversing adjustment in the next run |
| `leave_balances` table or view | Stored table, updated in the same transaction, checked nightly |
| Who applies leave on behalf | HR (`leave_requests:create` at dept/all scope) |
| Pagination | Cursor for logs, pages elsewhere |
| DIFC standalone or variant | Standalone pack reusing the UAE pension calculator |
| 8-year rule | India default; per-pack defaults proposed in S-08 |
| Which unshown endpoints stay | All (none deleted) |

## Round 2 (25 Dec 2026)

| Item | Status | Where |
|---|---|---|
| FR-APR-005 delegation | Done | `approval_delegations`; `GET/POST/DELETE /me/delegations`; delegates join the approver list for the date range (optionally per request type); Approvals page card |
| S-04 versioned flows | Done | `approval_requests.steps_snapshot` pins the steps at start; flow edits affect only new requests |
| N-02 resignation via approvals | Done | see N-02 |
| N-05 automatic arrears | Done | see N-05 |
| D-08 key sources | Done | `FIELD_KEYS_FILE`, `FIELD_KEYS_COMMAND` |
| S-06 drift check + CI | Done | `scripts/contract-check.sh`, `docs/source/contract_drift.py`, `.github/workflows/ci.yml` |
| Screens for API-only items | Done | Email templates, user Access, Adjustments, Leave encashment, Delegation, Resignation |
| D-01..D-08 and open-question sign-off | Open (people) | Needs "Agreed" from both sides |
| Golden payroll cases sign-off | Open (people) | A payroll professional per country |
| KMS account per client | Open (deployment) | Pick AWS KMS / Azure Key Vault / GCP KMS / Vault; point `FIELD_KEYS_COMMAND` at it |

Also fixed while doing this: `GET /users/:id/sessions` no longer returns internal session ids (D-03).

## Round 3 (27 Dec 2026)

| Item | Status | Where |
|---|---|---|
| Pagination rule (D-07) | Done; rule awaits sign-off with D-01..D-08 | `lib/pagination.ts` (`listPageQuery`); data requests, separations, profile changes, regularisations, tax declarations, imports, payroll adjustments; `tests/retention-paging.test.ts` |
| Generated TypeScript client (S-06) | Done | `docs/source/gen_client.py` → `hrms-frontend/src/lib/api-schema.ts` (192 operations); `lib/api-client.ts` `call(path, method, { path, query, body })`; `npm run gen:api`, `npm run check:api` in CI; first user: Privacy screen |
| Contract capture of query parameters | Fixed | Express 5 rebuilds `req.query` on every read, so it was never recorded (0 operations had query params; now 38). The 11 "breaking" lines this exposed were long-standing required query fields, accepted into the baseline. `npm run contract:update` accepts a new baseline and regenerates the client |
| S-08 retention per pack | Done in code; figures need counsel | `PackRetention` in `packs/types.ts`; `retentionFor()` = longest of pack minimums and company setting (can lengthen, never shorten; default 0 = country minimum); erasure checks the employee's own pack; `GET /privacy/retention`; Privacy screen card "How long records are kept" |
| Date-dependent test | Fixed | `tests/rbac-leave.test.ts` half-day check: +20 and +22 days both fell on Mon 18 Jan 2027, so "several days" was one day. End date is now always a later weekday |


## Round 4 (27 Dec 2026): production readiness, cleanup, ADGM, Arabic

| Item | Status | Where |
|---|---|---|
| Backups + restore drill | Done (daily dump; point-in-time recovery open) | `hrms-backend/scripts/backup/`, `docs/OPERATIONS.md` |
| Shared file storage (S3-compatible) | Done | `lib/storage.ts`, compose `s3` |
| Virus scan on uploads | Done (fail closed) | `lib/scan.ts`, compose `clamav` |
| Monitoring and alerts | Done (external uptime check still to add) | `lib/monitor.ts`, `/health/details`, `/metrics` |
| Dependency checks in CI | Done (3 allow-listed advisories with expiry) | `scripts/audit-check.mjs`, `security/audit-allowlist.json`, Dependabot |
| Breached-password check | Done | `modules/auth/passwords.ts` |
| Screens on the typed client | Partial: 85 of 158 calls moved; the rest have response shapes the contract types as `unknown` | `hrms-frontend/src/pages/**` |
| Flaky payroll test | Fixed: the test picked "the first pending claim" while another test file created claims in parallel | `tests/payroll.test.ts` |
| Demo data | Done: paid November run, December in review, claims | `scripts/demo-data.ts` |
| Docs regenerated | Done | `docs/*.pdf`, `hrms-system.html` |
| Sign-off sheets | Ready for signatures | `docs/SIGNOFF_SHEETS.md` / `.pdf` |
| ADGM pack | Done (figures need specialist sign-off) | `src/packs/ae-adgm` |
| Arabic interface, right-to-left | Done: 540 strings; data from the API stays as stored; needs native review | `hrms-frontend/src/lib/i18n*.ts` |

## Round 5 (27 Dec 2026): gaps found against the document's own bullets

A line-by-line comparison with Nikilesh's branch showed nine rows marked Done above that missed part of what the document asks. All nine are now built on `main`, with tests in `hrms-backend/tests/gm-gaps.test.ts`, `mfa-ticket.test.ts`, `idempotency-hash.test.ts` and `module-manifest.test.ts`.

| Item | Was missing | Now |
|---|---|---|
| C-01 | 2-step ticket reusable until expiry; wrong codes did not count to lockout | Ticket is single-use (`mfa_tickets`), wrong codes count toward lockout, a lock burns the ticket |
| D-07 | Same Idempotency-Key with a different body replayed the old reply | Request hash stored; a different body gets 422 `IDEMPOTENCY_KEY_REUSED` |
| D-07 | Version checks on a few tables only | `version` + trigger on 20 editable tables; stale version gets 409 `STALE_VERSION`; DTOs return `version` |
| D-07 | Logs exposed internal row numbers | `public_id` on audit logs and punches; lists return uuids, cursor stays opaque |
| D-06 | Settings and rates edited in place | Append-only `rule_revisions` for settings, statutory rates, PT and tax slabs; `GET /settings/:key/revisions`; PT slabs versioned by date; adjustments and rates used by a finalised month refused by the database (`PERIOD_CLOSED`) |
| S-04 | One manager level; one approver per step | `managerDepth` (nth manager up) and `requireAll` (every approver must approve) on flow steps |
| S-03 | Status flows enforced in code only | `workflow_edges` table + trigger on 11 tables; any other move gets 409 `BAD_TRANSITION` |
| C-06 | Import reply had no totals or commit time | `totals { total, valid, invalid, skipped }` and `committedAt` on every import reply |
| N-04 | Create-only routes for addresses, contacts, bank | `PATCH` for each, version-checked, audited, bank masked |

Also ported from the branch (his own additions, not in the document): leave on behalf (`leave_on_behalf:create`, `appliedOnBehalf` on the request), import re-check and "import valid rows", `POST /employees/:id/shifts`, a reason when disabling or enabling an account, structured tax proofs (`tax_proofs` with submission number), and pack code/version plus credit-decision time on claims.

Tax slabs stay editable inside a tax year (budget amendments); history is kept in `rule_revisions` and each run stores its own rates snapshot.

Modularity: `src/modules/manifest.ts` is now the single list of backend areas; `app.ts` mounts from it and a test fails if a router is left out.
