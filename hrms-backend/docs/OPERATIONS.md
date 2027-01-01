# Operations runbook

Production-readiness controls added from the security checklist. Each section: what it does, how to switch it on, how to check it.

## 1. Backups and restore drill

| | |
|---|---|
| Back up | `npm run backup` → `backups/hrms-<UTC>.dump` (pg_dump custom format) + `.files.tar.gz` (local storage) + `.sha256` |
| Verify | `npm run backup:verify` restores the newest dump into a throwaway `hrms_restore_test`, compares row counts and `hrms_app` grants with live, checks the files archive and migrations, drops the copy |
| Encrypt | set `BACKUP_GPG_KEY_FILE` (an exported public key) or `BACKUP_GPG_RECIPIENT` (a key in the keyring). Public key on the server, private key offline. The drill for an encrypted dump needs the private key (`GNUPGHOME`), so run it on the machine that holds it |
| Off-site | set `BACKUP_UPLOAD_CMD`, e.g. `aws s3 cp --sse AES256 <file> s3://hrms-backups/` style wrapper script |
| Keep | `BACKUP_KEEP_DAYS` (default 30) local copies |
| Production | the `backup` service in `deploy/docker-compose.prod.yml` (below), or `PG_DUMP=host` with `BACKUP_DATABASE_URL` (the owner, not `hrms_app`) on a backup host; files on S3: turn on bucket versioning + cross-region replication |

A failed dump, encryption or upload ends with a non-zero exit and leaves no half-written backup.

Schedule (cron on the server; the dump goes to the `hrms-backups` volume, so also set an off-site copy):
```
15 1 * * *  cd /srv/hrms/deploy && C="docker compose -f docker-compose.prod.yml --env-file .env.prod run --rm backup" && $C && $C scripts/backup/restore-test.sh || <alert command>
```
Target: RPO 24 h (daily dump; add WAL archiving / managed point-in-time recovery for less), RTO under 1 h.
Restore for real: on a new server first `CREATE ROLE hrms_app NOLOGIN;` (roles are not part of a dump). Create an empty database, `pg_restore --no-owner -d <db> hrms-….dump`, run `npm run db:migrate` against it, set the `hrms_app` password (`deploy/app-role.sh`), then point `DATABASE_URL` at it. Dumps made before 31 Dec 2026 hold no grants: `hrms_app` cannot use a copy restored from one until they are given again.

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
- The worker beats every 15 s on its own timer, also during a long job. One job or task running over 30 minutes is reported.
- Maintenance tasks are claimed in `system_heartbeats` (`task:<name>`), so several workers or a restart do not repeat them. A failed task runs again after 15 minutes.
- nginx answers 404 for `/metrics` and `/health/details`. Point Prometheus at `http://api:4000/metrics` on the Docker network.
- Watchdog in the API checks every minute and alerts `ALERT_EMAIL` and/or `ALERT_WEBHOOK_URL` once per new problem and once on recovery. Alerts go direct, not via the job queue, so a dead worker is still reported. Only one API instance alerts per minute.
- The watchdog cannot report its own API being down: add an external uptime check on `/ready` (any uptime service) and, if you run Prometheus, alert on `hrms_up < 1` for 5 minutes.

## 5. Dependency checks

`npm run audit:check` (both apps, in CI) fails on any high/critical advisory not listed in `security/audit-allowlist.json`. Every exception has a reason and an expiry date; an expired one fails CI again. Routine Dependabot updates are off. Dependabot opens pull requests for security fixes only. This needs "Dependabot alerts" and "Dependabot security updates" in the GitHub repository settings; both were switched on on 1 Jan 2027.
Open exceptions: Prisma CLI tooling (needs Prisma 8), zod 3 (needs zod 4 migration; request size and array caps mitigate).

## 6. Breached passwords

New and reset passwords are checked against Have I Been Pwned (k-anonymity: only the first 5 characters of the SHA-1 hash leave the server). Setting `security.password.breachCheck` = `hibp` (default) or `off`. If the service is unreachable the check is skipped and logged, so password resets keep working.

## 7. Production deployment (one server)

`deploy/` at the repo root holds the stack: `docker-compose.prod.yml` (db, one-shot migrate and app-role, api, worker, ClamAV, nginx, backup on demand), `nginx.conf` + `security-headers.conf` (TLS 1.2/1.3 only, HSTS, `/assets` cached a year, `index.html` no-cache, `/api` proxy with a rate limit), `web.Dockerfile`, `db-init.sql` (pg_stat_statements), `env.prod.example`.

```
cd deploy
cp env.prod.example .env.prod        # real secrets and HRMS_VERSION; never commit (.gitignore covers it)
mkdir certs && cp fullchain.pem privkey.pem certs/
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```
- `SERVER_NAME` is the public host name. Requests for any other name are dropped.
- **Database accounts.** Migrations and backups use the owner `hrms` (`DB_PASSWORD`). The API and worker use `hrms_app` (`APP_DB_PASSWORD`): data rights only, no schema changes, no edits to append-only tables. `app-role` sets its password on every `up`. A migration that adds an append-only table must `REVOKE UPDATE, DELETE` on it from `hrms_app`.
- **Upgrading a stack from before 31 Dec 2026:** add `SERVER_NAME` and `APP_DB_PASSWORD` to `.env.prod`. Its storage volume may belong to root; fix it once: `docker compose -f docker-compose.prod.yml --env-file .env.prod run --rm --no-deps -u root api chown -R app:app /data/storage`, and the same with `backup` for `/data/backups`.
- **Field keys.** `FIELD_ENCRYPTION_KEY` may be left out when `FIELD_KEYS_FILE`, `FIELD_KEYS_COMMAND` or `FIELD_ENCRYPTION_KEYS` supplies the keys. Without a `k1` key, `BLIND_INDEX_KEY` is required. On an existing database set it to the value in use, or duplicate checks and lookups on encrypted numbers stop matching.
- Migrations run in the `migrate` container before the API starts (forward only). Take a backup first; `npm run backup:verify` also applies pending migrations to a restored copy (NFR-DB-004).
- Every container: CPU/memory limit, `restart: unless-stopped`, logs rotated (50 MB × 20). Keep 90 days of logs by shipping them to the hosting log service (NFR-OPS-002).
- Postgres logs statements over 500 ms; review `pg_stat_statements` weekly (NFR-DB-002).
- Reports can read a replica: set `REPORTS_DATABASE_URL` (read-only user) (NFR-SCL-003).
- The access log holds no query strings and no file-link tokens. nginx's error log can still show a full request line when the API is unreachable, so limit who can read it.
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

## 9. Setting up a new client

One installation serves one client. The demo seed (`npm run db:seed`) is for development and refuses to run in production; `bootstrap-client` is the way to set up a real client.

1. Deploy the stack (section 7). The database is migrated and empty.
2. Copy `deploy/client.example.json` to `client.json` and fill it in: company, legal entity and country pack (`IN`, `AE`, `AE-DIFC`, `AE-ADGM`), employee-code format, first admin's email, locations, departments, designations, shifts, leave types. The leave quotas in the example are placeholders.
3. Check it. This does the whole setup and rolls it back:
   ```
   C="docker compose -f docker-compose.prod.yml --env-file .env.prod"
   $C run --rm -T --no-deps api node dist/bootstrap-client.js - < client.json
   ```
4. Run it again with `--apply`. The worker emails the admin a link, valid 72 hours, to choose a password. Without a mail server add `--print-link`: the link is shown once in the terminal; pass it on privately.
5. The admin signs in, sets up 2-step sign-in, and creates the HR and payroll logins.
6. Before the first payroll, the client's finance team confirms the statutory rates, tax slabs, payroll policy, overtime rules and leave rules. The defaults are not signed off.
7. Import employees, salaries and opening leave balances (Imports screen; always do the dry run first).
8. Turn on backups, off-site copy, alerts and the uptime check (sections 1 and 4) and run one restore drill.

Running it again with the same file adds what is missing and changes nothing that exists. It refuses a database that holds another company or demo data, and it never sets a password itself.

## 10. Releases, upgrades and rollback

Images are named `hrms-api`, `hrms-migrate`, `hrms-backup` and `hrms-web`, tagged with `HRMS_VERSION`. `GET /health/details` shows the version that is running. Never reuse a tag for different code.

**Release:** set the version in both `package.json` files, add it to `CHANGELOG.md`, merge with CI green, tag the commit `v<version>`. To build once and run elsewhere, set `HRMS_REGISTRY` and use `docker compose … --profile backup build` and `push`.

**Upgrade:**
1. Read the version's "Upgrade notes" in `CHANGELOG.md`.
2. Back up and run the restore drill (section 1).
3. Set the new `HRMS_VERSION` in `.env.prod`, then `docker compose -f docker-compose.prod.yml --env-file .env.prod --profile backup build` and `… up -d`.
4. Check `/ready`, the version in `/health/details`, a sign-in, and that the worker heartbeat is fresh.

Keep the previous version's images on the server until the new one has run for a while (do not `docker image prune -a`).

**Rollback of the code:** set `HRMS_VERSION` back and run `… up -d --no-build`. Migrations are forward only and stay applied; they add columns and tables, so the previous version keeps working on the newer schema unless the upgrade notes say otherwise.

**Rollback of the data** (only when a release damaged data; everything entered since the backup is lost): stop `api` and `worker`, keep a dump of the current state, then restore as in section 1 and start the previous version.
