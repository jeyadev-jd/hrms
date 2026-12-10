# HRMS

Human resource management system for an Indian company: people, organisation, attendance, leave, approvals, payroll with Indian statutory rules (PF, ESI, PT, LWF, TDS), GST-aware reimbursement claims, documents, reports and privacy (DPDP Act 2023).

| Folder | What |
|---|---|
| `hrms-backend/` | API and worker: Node 22, Express 5, TypeScript, Prisma 6, PostgreSQL 16 |
| `hrms-frontend/` | Web app: React 19, Vite 8, Tailwind CSS v4 |
| `docs/` | Requirements (`HRMS_SRS_v0.3.pdf`, as-built), screen catalogue, walkthrough videos |

**Read `hrms-backend/AGENTS.md` and `hrms-frontend/AGENTS.md` before changing anything.** They apply to people and AI assistants alike. Installing and updating the graphify knowledge graph is mandatory.

## Run locally

```
cd hrms-backend
cp .env.example .env            # then set the secrets
docker compose up -d db mail    # PostgreSQL on 127.0.0.1:5544, Mailpit inbox http://localhost:8025
npm install
npm run db:migrate && npm run db:seed
npm run dev                     # API on :4000
npm run worker                  # second terminal

cd ../hrms-frontend
npm install
npm run dev                     # http://localhost:5173
```

## Demo accounts (synthetic data, local development only)

All demo accounts use the password `Demo-Passw0rd!`.

| Email | Role | 2-step sign-in |
|---|---|---|
| admin@example.com | Super Admin | required |
| hr@example.com | HR Admin | required |
| payroll@example.com | Payroll Officer (maker) | required |
| payroll2@example.com | Payroll Officer (checker) | required |
| manager@example.com | Manager | — |
| employee@example.com | Employee | — |
| employee2@example.com | Employee | — |
| auditor@example.com | Auditor (read-only) | — |

On first sign-in an account that needs 2-step shows a QR code for any authenticator app. For scripted use, `npx tsx scripts/demo-mfa.ts` in `hrms-backend` enrols those accounts and writes their secrets to `.demo-mfa.json`, which git ignores.

Change every password and secret before any real deployment.

## Docs

- `docs/HRMS_SRS_v0.3.pdf` — requirements with as-built status; source `docs/HRMS_SRS_v0.3.md`, rebuilt by `docs/srs/make_srs_v03.py` and `docs/srs/render-pdf.mjs`
- `docs/screens/` — screenshots of every main screen by role; `docs/videos/` — walkthroughs
- `hrms-backend/docs/HRMS_SRS_v0.2.pdf` — original draft (data model, threat model, review checklist)
- `hrms-backend/graphify-out/graph.html` — knowledge graph of code + SRS
