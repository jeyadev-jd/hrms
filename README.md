# HRMS

Human resource management system for GM IT Solutions clients. One country-neutral core with jurisdiction packs for **India**, **UAE mainland**, **DIFC** and **ADGM**, and an English / Arabic (right-to-left) interface.

**What it covers**
- **People:** employees, organisation, legal entities, documents and letters, onboarding and exit checklists.
- **Time:** attendance with biometric import, shifts, holidays, leave ledger, overtime and comp-off.
- **Pay:** payroll runs with maker-checker, statutory calculators per country, tax declarations and proofs, claims with GST / VAT, final settlement, arrears.
- **Talent:** recruitment, performance, training, assets.
- **Control:** approval flows, roles and permissions, audit log, privacy (consents, data requests, breach register), reports, data imports.

## Repository

| Folder | What |
|---|---|
| `hrms-backend/` | API and worker: Node 22, Express 5, TypeScript, Prisma 6, PostgreSQL 16 |
| `hrms-frontend/` | Web app: React 19, Vite, Tailwind CSS v4, TanStack Query |
| `docs/` | Requirements, design and API docs, checklists, team guides, sign-off sheets |
| `deploy/` | Production stack: nginx with TLS, migrate step, limited database role, API, worker, ClamAV, backups |
| `security/` | Dependency audit allow-list |

## Before you change anything

Read **[`AGENTS.md`](AGENTS.md)**: the single rules file for people and AI assistants, with the do / don't list. Key points:
- **graphify:** installing it and keeping the project graph up to date is mandatory.
- **Database:** schema changes are new forward migrations only. Never reset, push or drop on a shared database.
- **No shortcuts:** never delete working code, tests or safeguards to make something pass.

## Run locally

Needs Node 22, Docker and Git.

```
cd hrms-backend
cp .env.example .env              # then set the secrets
docker compose up -d db mail      # PostgreSQL on 127.0.0.1:5544, Mailpit inbox http://localhost:8025
npm install
npm run db:migrate && npm run db:seed
npm run dev                       # API on http://localhost:4000
npm run worker                    # second terminal: background jobs

cd ../hrms-frontend
npm install
npm run dev                       # http://localhost:5173
```

Optional local services: `docker compose up -d s3 clamav` (S3-compatible storage and virus scanner). Sample payroll runs and claims: `npm run demo:data`.

## Demo accounts (synthetic, local development only)

All demo accounts share the password `Demo-Passw0rd!`.

| Email | Role | 2-step sign-in |
|---|---|---|
| admin@example.com | Super Admin | required |
| hr@example.com | HR Admin | required |
| payroll@example.com | Payroll Officer (maker) | required |
| payroll2@example.com | Payroll Officer (checker) | required |
| manager@example.com | Manager | — |
| employee@example.com, employee2@example.com | Employee | — |
| auditor@example.com | Auditor (read-only) | — |

Accounts that need 2-step sign-in show a QR code on first sign-in. For scripts, `npx tsx scripts/demo-mfa.ts` (in `hrms-backend`) enrols them and writes the secrets to `.demo-mfa.json`; git ignores that file.

Change every password and secret before any real deployment.

## Checks

| Where | Command | Must |
|---|---|---|
| backend | `npx tsc -p . --noEmit` | be clean |
| backend | `npm test` | pass |
| backend | `npm run contract:check` | report no breaking API change |
| backend | `npm run audit:check` | report no unapproved advisory |
| frontend | `npm run lint && npm test && npm run build` | succeed |
| both | `hrms-backend/scripts/project-graph.sh` | print no `STALE` |

CI runs these on every pull request and on `main`, except the graph. It also builds the production stack and runs a backup and restore drill.

## Production

See `deploy/` and the runbook `hrms-backend/docs/OPERATIONS.md`:
- backups with a tested restore;
- S3 storage and virus scanning;
- monitoring (`/health/details`, `/metrics`) and alerts.

Statutory figures, retention periods and the design decisions need sign-off before go-live: `docs/HRMS_Signoff_Sheets.pdf`.

## Documents

| File | What |
|---|---|
| `docs/HRMS_SRS_v0.4.pdf` (`.md` source), `docs/HRMS_SRS_v0.3.pdf` | Requirements |
| `docs/HRMS_Implementation_Checklist.pdf` | What is done and what is pending |
| `docs/HRMS_System_Design_and_Screen_Flows.pdf` | Architecture, activity flows, every screen and its API calls |
| `docs/HRMS_Design_API_Security_DB_Audit.pdf` | API contract, security, database safety, audit |
| `docs/HRMS_Code_Guide.pdf` | Code walkthrough |
| `docs/api/openapi.json` | API contract (generated) |
| `docs/team/` | User guide, quick-reference cards, training and rollout decks |
| `docs/DESIGN_CHANGE_RESPONSE.md`, `docs/REVIEW_v0.3_RESPONSE.md` | Change registers |
| `docs/CONTRIBUTIONS.txt` | Who did what |
| `hrms-backend/graphify-out/graph.html` | Knowledge graph of code, requirements and docs |

Generators for the PDFs are in `docs/source/`.
