# Operations runbook

Production-readiness controls added from the security checklist. Each section: what it does, how to switch it on, how to check it.

## 1. Backups and restore drill

| | |
|---|---|
| Back up | `npm run backup` → `backups/hrms-<UTC>.dump` (pg_dump custom format) + `.files.tar.gz` (local storage) + `.sha256` |
| Verify | `npm run backup:verify` restores the newest dump into a throwaway `hrms_restore_test`, compares row counts with live, checks migrations, drops the copy |
| Encrypt | set `BACKUP_GPG_RECIPIENT` (public key on the server, private key offline) |
| Off-site | set `BACKUP_UPLOAD_CMD`, e.g. `aws s3 cp --sse AES256 <file> s3://hrms-backups/` style wrapper script |
| Keep | `BACKUP_KEEP_DAYS` (default 30) local copies |
| Production | `PG_DUMP=host` and run from a backup host; files on S3: turn on bucket versioning + cross-region replication |

Schedule (cron on the backup host):
```
15 1 * * *  cd /srv/hrms/hrms-backend && npm run backup && npm run backup:verify || <alert command>
```
Target: RPO 24 h (daily dump; add WAL archiving / managed point-in-time recovery for less), RTO under 1 h.
Restore for real: create an empty database, `pg_restore --no-owner -d <db> hrms-….dump`, point `DATABASE_URL` at it, `npm run db:migrate`.

## 2. Shared file storage (S3-compatible)

`STORAGE_DRIVER=s3` with `S3_BUCKET`, `S3_REGION`, credentials (`S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`, or the host's IAM role), and `S3_ENDPOINT` + `S3_FORCE_PATH_STYLE=true` for non-AWS stores. Required before running more than one API instance.
- Objects are private, server-side encrypted (`S3_SSE=AES256`, default), keys are random UUIDs; downloads still go through the API's 5-minute signed links.
- Dev store: `docker compose up -d s3 && npm run storage:init` (SeaweedFS; MinIO images are no longer published publicly). `npm run test:s3` runs the storage and document tests against it.
- Moving existing local files: copy `storage/<prefix>/<year>/<uuid>` to the same keys in the bucket.

## 3. Virus scanning

`CLAMAV_HOST` / `CLAMAV_PORT` (clamd). Every upload (documents, tax proofs, imports) is scanned before it is stored.
- Infected → 422 `MALWARE_DETECTED`, nothing stored. Scanner down → 503 (fail closed).
- Production with no `CLAMAV_HOST` refuses uploads. Development stores them with a warning.
- Dev: `docker compose up -d clamav` (first start downloads signatures). `npm run test:av` checks it with the EICAR test file.

## 4. Monitoring and alerts

| Endpoint | Use |
|---|---|
| `GET /health` | liveness (process up) |
| `GET /ready` | load-balancer readiness (database reachable) |
| `GET /health/details` | all checks as JSON; 503 when the database is down. Needs `Authorization: Bearer $METRICS_TOKEN` |
| `GET /metrics` | the same as Prometheus text (`hrms_check_ok{check=…}`, `hrms_check_value`, `hrms_up`) |

Checks: database, worker heartbeat (stale after 120 s), job backlog (>10 min), failed jobs (24 h), maintenance-task errors, storage, virus scanner, disk (<10 % free).
- Watchdog in the API checks every minute and alerts `ALERT_EMAIL` and/or `ALERT_WEBHOOK_URL` once per new problem and once on recovery. Alerts go direct, not via the job queue, so a dead worker is still reported. Only one API instance alerts per minute.
- The watchdog cannot report its own API being down: add an external uptime check on `/ready` (any uptime service) and, if you run Prometheus, alert on `hrms_up < 1` for 5 minutes.

## 5. Dependency checks

`npm run audit:check` (both apps, in CI) fails on any high/critical advisory not listed in `security/audit-allowlist.json`. Every exception has a reason and an expiry date; an expired one fails CI again. Dependabot (`.github/dependabot.yml`) opens weekly update PRs.
Open exceptions: Prisma CLI tooling (needs Prisma 8), zod 3 (needs zod 4 migration; request size and array caps mitigate).

## 6. Breached passwords

New and reset passwords are checked against Have I Been Pwned (k-anonymity: only the first 5 characters of the SHA-1 hash leave the server). Setting `security.password.breachCheck` = `hibp` (default) or `off`. If the service is unreachable the check is skipped and logged, so password resets keep working.

## 7. Production deployment (one server)

`deploy/` at the repo root holds the stack: `docker-compose.prod.yml` (db, one-shot migrate, api, worker, ClamAV, nginx), `nginx.conf` + `security-headers.conf` (TLS 1.2/1.3 only, HSTS, `/assets` cached a year, `index.html` no-cache, `/api` proxy with a rate limit), `web.Dockerfile`, `db-init.sql` (pg_stat_statements), `env.prod.example`.

```
cd deploy
cp env.prod.example .env.prod        # real secrets; never commit (.gitignore covers it)
mkdir certs && cp fullchain.pem privkey.pem certs/
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```
- Migrations run in the `migrate` container before the API starts (forward only). Take a backup first; `npm run backup:verify` also applies pending migrations to a restored copy (NFR-DB-004).
- Every container: CPU/memory limit, `restart: unless-stopped`, logs rotated (50 MB × 20). Keep 90 days of logs by shipping them to the hosting log service (NFR-OPS-002).
- Postgres logs statements over 500 ms; review `pg_stat_statements` weekly (NFR-DB-002).
- Reports can read a replica: set `REPORTS_DATABASE_URL` (read-only user) (NFR-SCL-003).
- Outside the stack (hosting): disk encryption on the volume, a 1-minute uptime check on `https://<host>/health`, off-site backup target and the GPG key, key rotation every 90 days (`scripts/rotate-field-keys.ts`).
- Checked 27 Dec 2026 by running the whole stack locally: see `../docs/NFR_VERIFICATION.md`.

## 8. Re-running the performance checks

Never against the dev or production database.
1. Reset and seed the throwaway database, then add 1,000 synthetic employees:
   `npx tsx scripts/perf/seed-1000.ts 1000 2026-11` with `DATABASE_URL=…/hrms_test` (the script refuses any other database).
2. `npm run build`, then start the API on port 4100 against `hrms_test` with `API_RATE_LIMIT=1000000` (one machine sends all the load).
3. `node scripts/perf/load.mjs` (per-endpoint and 200-user mix), `node scripts/perf/load-payroll.mjs payroll` (payroll for all employees).
4. Frontend: `npx vite preview --port 4173` in `hrms-frontend`, then `node scripts/perf/page-timing.mjs`.
Record the date and machine with each result.
