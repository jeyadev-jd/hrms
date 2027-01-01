# Changelog

Versions follow `HRMS_VERSION`, the tag on the production images. Newest first.

## 1.1.0 (not released)

### Added
- `bootstrap-client`: sets up a real client on an empty database, with a dry run (OPERATIONS.md section 9).
- Production images tagged with a version; the running version is in `/health/details`.
- Runbook sections for client setup, upgrade and rollback; this changelog.
- `scripts/test-parallel.sh`: the whole test suite in parallel shards.

### Changed
- `prisma/seed.ts` holds demo data only. The setup every installation needs is in `src/provisioning/setup.ts`. Running the seed again no longer resets the permissions of existing roles.
- Phase 1 fixes from the December 2026 audit: see `docs/PHASE1_MERGE_AND_DEVOPS.md`.
- Payroll and approvals, JD-1 to JD-11: a run whose inputs changed after review must be processed again; nobody is settled twice; settlement debits encashed leave; salary changes inside a month are split by date; deduction components are deducted; a reviewed run can be returned to draft to correct attendance; approvals are paged. Runs in review before this version must be processed again before finalising.

### Security and privacy
- HP-1: sign-out needs the whole refresh token, not only the session id.
- HP-2: password links are no longer stored in the job queue. Failed jobs are deleted after 30 days.
- HP-3: erasure also clears identity numbers and their indexes, payslip identity, free-text reasons and comments, sessions, notifications and exports. Payslip figures stay locked.
- HP-4: the audit log no longer stores personal values, names approvers by public id, and hides pay from readers without access to pay.
- HP-5: single sign-on users are no longer asked for a new local password after 2-step sign-in or a refresh.
- HP-6: a one-time code works once; lockout does not reveal which addresses have an account, counts parallel attempts, and covers the change-password form; password links carry the token in the URL fragment; logs hold no query strings or file tokens; the personal data export masks the tax ID; security alerts are throttled per account.
- HP-7: punch-location retention follows the setting shown on the Settings screen.

### Upgrade notes
- `HRMS_VERSION` is required in `.env.prod`.
- Migration `20270103000100_hp_auth_privacy` replaces password links stored in old jobs. Links not yet emailed are made again.
- If "Retention" was never saved in Settings, punch locations are now deleted after 90 days (the default on the screen) instead of 365. The first nightly run after the upgrade deletes the older ones for good. Save another value before upgrading to keep them longer.
- Audit entries written before this version keep their values: the audit log cannot be edited.
