"""Build docs/HRMS_SRS_v0.3.md from v0.2 requirements + as-built status. Run from repo root:
   python3 docs/srs/make_srs_v03.py"""
import json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'hrms-backend/scripts'))
from srs_reqs import parse  # noqa: E402

reqs = parse(ROOT / 'hrms-backend/docs/HRMS_SRS_v0.2.txt')
cov = (ROOT / 'hrms-backend/docs/SRS_COVERAGE.md').read_text()
cited = {}
for line in cov.splitlines():
    m = re.match(r'\| ((?:FR|NFR)-[A-Z]+-\d{3}): .*\| (.*) \|$', line)
    if m and m.group(2) != '—':
        cited[m.group(1)] = m.group(2)

# Status for requirements not cited in code, checked by hand against the code on 10 Dec 2026.
MANUAL = {
    'Built': 'ANO-001 APR-002 APR-006 ATT-004 ATT-006 AUD-002 AUD-003 AUD-006 AUTH-001 AUTH-002 DLD-004 EMP-002 EMP-008 LEV-009 ORG-004 PAY-008 DSH-006 DSH-007 DSH-008 NOT-001 VAL-001 VAL-003 LTR-004 LET-002 LEV-003',
    'Partial': 'AUTH-003 DLD-003 DLD-005 DLD-006 ESS-001 ESS-003 PAY-011 ORG-005 LTR-002 APR-005 AUTH-011',
    'Not built': 'AUTH-012 ATT-013 EMP-009 ESS-006 NOT-004 NOT-005 SET-004 LTR-001 LTR-003 LTR-005 LTR-006',
}
manual = {f'FR-{k}': s for s, ks in MANUAL.items() for k in ks.split()}
NOTE = {
    'FR-AUTH-003': 'Minimum length enforced; common-password list not verified.',
    'FR-AUTH-011': 'Access/refresh lifetimes set; 30-min idle rule not verified.',
    'FR-APR-005': 'Delegation not verified end to end.',
    'FR-PAY-011': 'Regime and declared deductions are set by HR/Payroll on the salary revision; no employee declaration screen yet.',
    'FR-LTR-002': 'Final-month leave encashment built; checklists and clearance not built.',
    'FR-LTR-004': 'Built as GST-aware reimbursement claims paid through payroll.',
    'FR-DLD-006': 'Exports are generated in the request, not by the worker.',
    'FR-ESS-001': 'Profile, attendance, leave, payslips, Form 16 available; tax statement view not separate.',
    'FR-NOT-001': 'In-app notifications and SMTP email (Mailpit in development).',
    'FR-ORG-005': 'Not verified for all three entity types.',
}

def status(rid):
    if rid.startswith('NFR-') and rid[1:] in cited: return 'Built'
    if rid in cited: return 'Built'
    if rid in manual: return manual[rid]
    return 'Not verified'

rows_by_sec = {}
for r in reqs.values():
    rows_by_sec.setdefault(r['section'] or 'Non-functional and other requirements', []).append(r)
counts = {}
for r in reqs.values():
    counts[status(r['id'])] = counts.get(status(r['id']), 0) + 1

def esc(t): return t.replace('|', '/').strip()

shots = sorted(p.name for p in (ROOT / 'docs/screens').glob('*.png'))
def shot_title(n):
    n = n[:-4].split('-', 1)[1] if '-' in n else n
    return n.replace('-', ' ').replace('config ', 'configuration: ').capitalize()

out = []
w = out.append
w(f"""---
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

Current totals: {', '.join(f'**{v}** {k}' for k, v in sorted(counts.items(), key=lambda x: -x[1]))} of {len(reqs)} requirements.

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
""")
for sec, rows in rows_by_sec.items():
    w(f"\n### {sec}\n\n| ID | Requirement | Pri | Phase | Status | Note |\n|---|---|---|---|---|---|")
    for r in rows:
        st = status(r['id'])
        text = esc(r['text']) if r['text'] else '(see v0.2)'
        w(f"| {r['id']} | {text} | {r['priority']} | {r['phase']} | **{st}** | {esc(NOTE.get(r['id'], ''))} |")

w("""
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
""")

w("\n---\n\n## 8. Screen catalogue\n\nCaptured from the running system on 10 December 2026 with synthetic demo data. Videos of each role's walkthrough are in `docs/videos/`.\n")
for s in shots:
    w(f"\n**{shot_title(s)}**\n\n![{shot_title(s)}](screens/{s})\n")

w("""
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
""")

(ROOT / 'docs/HRMS_SRS_v0.3.md').write_text('\n'.join(out))
print('written', len(reqs), counts)
