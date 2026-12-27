# Response to "HRMS SRS v0.3 — Review and change document" (15 Dec 2026)

What was changed in code on 16 Dec 2026, and what is still open. D = drawback, CR = change request (numbers from the review).
Status: **Done** (built and covered by a named test), **Partial**, **Open** (not started), **Decision** (needs the owner).

Tests: `hrms-backend/tests/review-v03.test.ts` (17 tests) plus the updated `tests/payroll.test.ts`. Full suite: 79 passing.
Migrations: `20261216000100_review_v03`, `20261216000200_finance_claim_level` (forward only).

## Done in this round

| Item | Change | Where | Test |
|---|---|---|---|
| D12, CR-09 | Seeded Auditor loses payroll, payslips, salary, claims and documents; needs 2-step sign-in. Data migration fixes existing installs. | `rbac/catalog.ts`, migration 100 | `D12: the seeded Auditor…` |
| D13, CR-09 | Opening a sensitive file (ID proof, PAN…) also needs `employee_sensitive:read` in scope. | `documents.routes.ts` | `D13: a manager can list…` |
| D14, CR-09 | 2-step sign-in for any role with sensitive access at dept/all scope, whatever its name. | `rbac/catalog.ts` `grantsNeedMfa`, `auth.service.ts` | `D14: any role…` |
| D15, CR-10 | Labour Codes wage rule: Basic+DA topped up to 50% of pay for PF, encashment and gratuity. Setting `payroll.wageRule`. | `engine.ts` `codeWages` | `D15: Labour Codes…` |
| D16, CR-10 | Gratuity in final settlement (fixed-term after 1 year, cap, 6-month round-up); statutory bonus monthly. Settings `payroll.gratuity`, `payroll.bonus` (bonus off by default). | `payroll.service.ts` `gratuityAmount`, `engine.ts` | `D16: …` (2 tests) |
| D17, CR-06 | Off-cycle final-settlement runs for named employees, with a due date (separation + 2 working days, setting `payroll.settlement`). Attendance lock and regular-run uniqueness now apply to regular runs only; settled people are left out of the month's regular run. | `payroll.service.ts`, `payroll.routes.ts`, migration 100, Payroll screen | `CR-06: off-cycle…` |
| D18, CR-11 | "Tax year", Form 130 and Form 138 from tax year 2026-27; built-in 2026-27 slab rows. | `tds.ts` `taxForms`, `payroll-files.routes.ts`, Payslips screen | `D18: …` |
| D19 | Rebate marginal relief was already in the code; the v0.3 text was wrong. Now proven: ₹12.1 lakh pays ₹10,400. | `tds.ts` | `D19: …` |
| D20, CR-11 | Employee tax declaration (regime, earlier employer salary and TDS, rent, sections) with payroll approval; HRA exemption; section caps; age-based old-regime slabs. | `declaration.routes.ts`, `tds.ts`, Tax declaration screen | `D20`, `CR-11` tests |
| D22, CR-07 | Place of supply: hotel and restaurant where the property is; services to a registered buyer at the buyer's state. Tax lines as printed are checked. | `gst/gst.ts`, `reimbursement.routes.ts`, Claims screen | GST tests |
| D23, CR-07 | Credit only with a company GSTIN on the invoice, registration in that state, no s.17(5) block. Claimant can no longer set the flag. | `gst/gst.ts` `itcBlocker` | `D23: …` |
| D24, CR-07 | Finance level (Payroll Officer) after the manager on claims; finance alone grants or drops credit. | seed, migration 200, `/reimbursements/:id/itc` | `payroll.test.ts` GST tests |
| D25–D27, D29, CR-13 | Settings for pay-day basis (calendar / 30 / 26), encashment divisor, maker-checker mode (second person, or same person with an audited reason), missing punch = LOP now **off** by default. | `lib/settings.ts`, `engine.ts`, `payroll.service.ts` | `D25`, `CR-06` tests |
| D3, CR-04, CR-05 | Every setting declared in one registry (type, default, limits, owner, pack). API validates against it; Settings screen is generated from it. Three settings that were saved but never read are now used (day-status ratios, password length, back-dated leave). | `lib/settings.ts`, `platform.routes.ts`, Settings screen | `CR-04/05` test |
| D31, CR-10 | PT precedence written down (month row > gender row > narrowest band); overlapping bands refused on save. | `statutory.ts` `ptOverlap` | `D31: …` |
| Table 4.2a | LWF `{"rules": []}` no longer switches LWF off (empty = built-in list; `disabled: true` turns it off). Password minimum 10 everywhere. Approval-flows screen no longer says payroll is "HR Admin approves". | `statutory.ts`, Settings, Flows screen | `CR-04/05` test |

## Partial

| Item | Done | Missing |
|---|---|---|
| CR-04 | Declared settings and generated forms. | Settings are not yet supplied by jurisdiction packs; the Statutory screen is still hand-built. |
| CR-13 / D28 | Pay-day basis, divisor, maker-checker, missing punch. | Attendance cut-off date: needs the attendance lock to follow the cut-off window instead of the calendar month. |
| D20 | Declarations and approval. | Proof upload against each declared section. |
| D8 | — | Re-check FR-AUTH-003, 011, FR-ORG-005, FR-APR-005 by running them, then update status. |

## Open (not started)

| Item | Why not yet |
|---|---|
| CR-01, CR-03, CR-22, D1, D2, FR-JUR, FR-PEN | Core / jurisdiction pack split, calculator contract, UAE mainland and DIFC packs. Needs the tenancy decision first (below). Indian logic still lives in `modules/payroll` and `modules/gst`. |
| CR-02, D5 | Legal-entity model. Waits on the tenancy decision. |
| CR-08, D6–D11 | SRS v0.4 with Implemented/Verified columns, test links and script-generated totals. This file is the interim trace. |
| CR-12, D21 | DPDP Rules breach workflow (in force 13 May 2027). |
| CR-14, D30 | Sandwich rule, pro-rata credit, negative balance. |
| CR-15 | Currency on every amount, locale, Arabic/RTL. |
| CR-16, CR-17 | Document-type registry per pack; calendar recalculation on late holiday change. |
| CR-18, D32 | Shared object storage, key rotation with re-encryption. |
| CR-19–21, D33–D35 | Module switches, contributor guide split, numbering, screen catalogue with populated data. |
| D10 | Backups, penetration test, malware scanning, monitoring. |

## Decisions needed (review section 12)

1. Tenancy: one deployment per client, or shared multi-tenant. Blocks CR-02 and the pack split.
2. First UAE zones: mainland only, or mainland and DIFC.
3. Who signs off pack figures.
4. Arabic scope for the first UAE release.

## Note on one schema change

`payroll_runs.period` was unique for all runs. It is now unique for regular runs only (partial index), so an off-cycle run can share the month. No data or column was removed.

## Round 2 (16 Dec 2026): core + jurisdiction packs

| Item | Status | What |
|---|---|---|
| CR-02 / FR-JUR-001/002 | Done | `legal_entities` (country, pack, currency, weekend, registrations); employee entity = own → location's → default; nationality and `statutoryIds` on employees; tenancy = one install per client, many entities |
| CR-03 / FR-PEN-001/002 | Done | `src/packs/engine.ts` runs ordered pack calculators; India moved to `src/packs/in`; 600-case parity test against the frozen v0.3 engine |
| FR-PEN-003 | Done | alternative calculators per obligation, chosen per entity (UAE gratuity vs savings scheme) |
| FR-PEN-004 | Done | off-cycle due date from the pack (India 2 working days setting, UAE 14 days) |
| FR-PEN-005 | Partial | currency on runs, payslips and claims; rounding still 2 decimals for all currencies |
| FR-JUR-003 | Partial | pack + version + `packFrom` per entity; effective-dated switching mid-period not yet |
| FR-JUR-004 | Partial | `tests/core-neutral.test.ts` ratchet; 15 legacy core files (154 mentions) still to move |
| CR-04 / FR-CFG-002 | Done | packs declare settings; Settings screen badges per pack |
| CR-07 / FR-CLM-001 | Done | claim tax by pack: GST (India), VAT + TRN (UAE), tax lines and currency recorded |
| CR-16 / FR-DOC-008 | Partial | packs declare document types (PAN, Aadhaar; Emirates ID, visa, work permit); upload does not yet enforce them |
| CR-22 | Done (v0.1) | UAE mainland: GPSSA/ADPF, gratuity 21/30 days, savings scheme, WPS SIF, VAT. DIFC: DEWS 5.83/8.33%. Specialist sign-off needed |
| FR-LOC-001 | Partial | amount in words per pack (lakh/crore, international); Arabic not started |

## Round 3 (16 Dec 2026)

| Item | Status | Where |
|---|---|---|
| FR-LOC-001 Arabic on documents (UAE packs) | Done for payslips: bilingual EN/AR labels, AED, amount in words, entity name | `packs/ae/arabic.ts`, `payroll-files.routes.ts`; test in `packs-uae.test.ts` |
| FR-JUR-003 Pack switch with effective date | Done: switch only from the 1st of a month, after the current pack date, never into a processed period; history kept | `org/entities.routes.ts`, `entities-v2.test.ts` |
| FR-DOC-008 Pack document types | Done: upload checks type against core + pack list, enforces expiry where required; upload form lists pack types | `documents.routes.ts`, `pages/Documents.tsx` |
| R5 India files in the India pack | Done: NEFT, PF ECR, ESI, PT, TDS built by `packs/in/files.ts`; old URLs delegate | `payroll-files.routes.ts` |
| Regular-run lookups per entity | Done: period lock, adjustments, claim payout, overtime payout and reports use the employee's entity | `org/entities.ts` (`regularRunFor`, `runEntityWhere`) |
| Letters in Arabic | Open | — |
| UI redesign | Done: new tokens, skeleton loading, top progress bar, page transitions, full-width layout, modal portal, scroll handling | `index.css`, `components/ui.tsx`, `layout/Shell.tsx` |

## Round 4 (27 Dec 2026)

| Item | Status | Where |
|---|---|---|
| CR-04 settings generated from declarations | Done: settings and company salary components from declarations; India's dated rate tables keep a pack-owned tab ("Statutory (India)") | `lib/settings.ts`, `pages/admin/Components.tsx` |
| CR-08 SRS v0.4 | Done: generated, Verified / Implemented / In progress, code and test links, counted totals, 4.2a resolved | `docs/HRMS_SRS_v0.4.md` / `.pdf`, `docs/source/make_srs_v04.py` |
| FR-CFG-003 component formulas | Done: restricted grammar (numbers, codes, + - * / ( ), min, max, round), earlier components only, dependants re-checked; "Company rules" in salary revision | `lib/formula.ts`, `tests/formula.test.ts` |
| FR-EXT-001 client extensions | Done: `extendPack()` adds/replaces calculators, settings, document types; registered as `<BASE>+<CLIENT>` | `src/packs/extensions.ts`, `src/packs/clients/`, `tests/client-extension.test.ts` |
