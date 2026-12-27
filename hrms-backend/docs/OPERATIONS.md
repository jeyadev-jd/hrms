# Operations runbook

Production-readiness controls added from the security checklist. Each section: what it does, how to switch it on, how to check it.

## 1. Backups and restore drill

| | |
|---|---|
| Back up | `npm run backup` → `backups/hrms-<UTC>.dump` (pg_dump custom format) + `.files.tar.gz` (local storage) + `.sha256` |
| Verify | `npm run backup:verify` restores the newest dump into a throwaway `hrms_restore_test`, compares row counts with live, checks migrations, drops the copy |
| Encrypt | set `BACKUP_GPG_RECIPIENT` (public key on the server, private key offline) |
| Off-site | set `BACKUP_UPLOAD_CMD`, e.g. `aws s3 cp --sse AES256 <file> s3://hrms-backups/` style wrapper script |
| Keep | `BACKUP_KEEP_DAYS` (default 14) local copies |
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
