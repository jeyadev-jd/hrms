# Phase 1 merge and DevOps tasks (31 December 2026)

The 33 pull requests MB-1 to MB-15 (#12 to #26) and NK-1 to NK-18 (#27 to #44) were read, merged and tested together. Each one passed CI alone; the points below only appear, or were only found, when they are combined.

## Changes made on top of the pull requests

| From | Problem | Fix |
|---|---|---|
| NK-2 + NK-11 | A half day of leave with no work in the other half cost no pay, because the leave marker looked like half a day worked | The other half counts as missing attendance. Absent plus half a day of unpaid leave is one full day (`lopDays`) |
| NK-15 + NK-8 | The settings tests saved without the version that NK-8 made mandatory (FR-VAL-008) | Tests send the version; the second of two concurrent saves gets `STALE_VERSION` |
| NK-8 | Changing a job opening twice in a row failed as stale | The screen keeps the version returned by the save |
| NK-6 | After a server error, every retry of the same form got the stored error for 24 hours | The browser drops the key when the server replays an error |

## DevOps tasks

| Task | Done |
|---|---|
| AS-1 | API and worker connect as `hrms_app`. Missing grants added, direct rights on audit partitions removed, partition function is `SECURITY DEFINER` |
| AS-2 | Data folders belong to the app user. nginx: `/ready`, private `/metrics` and `/health/details`, redirect to a fixed host, CSP |
| AS-3 | Backups keep grants, encrypt, work with `PG_DUMP=host`, and fail loudly. The drill reads encrypted dumps. New `backup` service, because uploaded files in the Docker volume were not backed up |
| AS-4 | A failed export is retried with its rows. No link after the expiry time |
| AS-5 | `FIELD_ENCRYPTION_KEY` is optional with a key file, command or keyring |
| AS-6 | The gate already failed closed (PR #10). Tests added |
| AS-7 | Heartbeat on its own timer, tasks claimed by one worker, last run kept in the database, reminders sent once and not missed after downtime, running jobs renewed |
| AS-8 | Payroll run, finalise, year end and device import may run 5 minutes. Clean-up and retention work in batches |
| AS-9 | Indexes on foreign keys and filters |
| AS-10 | Daily attendance, expiring documents, checklist worklist, leave calendar, applicants and enrolments are paged. The approvals inbox no longer misses requests behind the first 500 |
| AS-11 | The example `METRICS_TOKEN` passes validation |
| AS-12 | `.pyc` files removed and ignored. CI runs frontend lint and tests, builds the production stack and runs a restore drill. README, AGENTS and OPERATIONS updated |

## Open

- Graph copies and PDF files stay in Git: `AGENTS.md` requires the graph, and removing documents needs the owner's decision.
- Short lookup lists (departments, designations, locations) keep a limit of 1,000.
- A check-in after midnight for a night shift is recorded on the calendar date of the punch, not on the shift's date.
