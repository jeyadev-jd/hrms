# Security checklist verification, 31 December 2026

Checked against `Security_Checklist.pdf` (76 controls) and `Development_Security_Production_Review_Checklist.pdf` (170 checks; numbers below refer to it), on version 1.1.0 with synthetic data. This is a check by the project itself, not an independent penetration test and not a sign-off.

**Result: not satisfied yet.** Two Critical access-control tasks are open, and several items need a decision or the hosting environment.

## Failed

| Check | Finding | Task |
|---|---|---|
| 22, 23 Role-based access (Critical) | A Payroll Officer gets 403 on `POST /employees` but 202 on an employee import, so an import can create employees without that permission | GN-1 |
| 17 Revoke on change (High) | After a role's permissions are edited, its users' sessions stay open; 2-step sign-in is not asked for again | GN-2 |
| 118 Branch protection (High) | `main` was not protected at the time of the check. Since 1 Jan 2027 it needs a pull request, one review and passing CI, and refuses force-push and deletion. Still open: repository admins can bypass this | owner |
| 116 Dependency updates (High) | GitHub "Dependabot security updates" was off at the time of the check; switched on on 1 Jan 2027. The CI audit gate passes. Still open: one high advisory (zod 3) is allow-listed until 28 Feb 2027 | owner |
| 119 Pinned builds (Medium) | Base images and CI actions use version tags, not digests | open |
| 27 Hide existence (Medium) | Another employee's record answers 403, not 404 | open |

GN-3 and GN-4 (scope and role checks) were not re-tested here; until they are closed, section 3 cannot be called complete. The JD payroll tasks were closed after this check, in pull request #45 (January 2027); the payroll figures still need finance sign-off.

## Passed by a live test

| Area | What was tried | Result |
|---|---|---|
| 3-5 Sign-in limits | Burst of tries; 5 wrong passwords for a real and an unknown address; 5 parallel tries; guesses in change-password | limited or locked, same answer |
| 6 2-step | Code reused with a new ticket | 401 |
| 7, 11 Reset, logout | Link reused; logout with the wrong secret, then the right one | refused; session ends only with the real token |
| 9 SSO | Wrong issuer, audience, nonce, key, state; expired token | refused |
| 14, 16, 19 Tokens | Old refresh token replayed; refresh without CSRF token; `alg: none` | family ended; 403; 401 |
| 21, 23, 24 Access | Another employee's id; admin API as employee; extra field | 403; 403; 400 |
| 33, 38, 77, 85 Input | 10,000-character email; `sort=password`; page size 100,000; 2 MB body | 400; 400; 400; 413 |
| 40, 47, 48, 91 Output | SQL text in search; secret fields; error body; foreign origin | no rows; none; request id, no stack; not allowed |
| 60 Logs | Tokens in file links, query strings, headers and redirects, nginx and API | none logged |
| 70, 103 Database user | `DROP`, `CREATE`, `UPDATE`/`DELETE` on the audit log as `hrms_app` | refused |
| 71 Locked records | Changing a finalised payslip, also after erasure | refused |
| 56, 120-122 Edge | TLS 1.0/1.1; headers; container user; open ports | refused; present; non-root; only the web ports |
| 110, 111 Secrets | gitleaks over all 61 commits; `.env` files in Git; frontend bundle. GitHub push protection is on | nothing found |
| 124, 131 Recovery | Old version started on the new database schema; backup and restore drill | works; passed |
| 136, 137 Privacy | Full erasure; punch-location retention | see `tests/hp-auth-privacy.test.ts` |

The remaining checks are covered only by the test suite, by earlier records (`NFR_VERIFICATION.md`, `ASVS_L2_SELF_ASSESSMENT.md`) or not at all, and were not tried again.

## Needs a person or the hosting

- 58, 112: choose a key-management service; keys must not lie on the server's disk.
- 155: independent penetration test before go-live.
- 130, 133: off-site, undeletable backups. 108, 109: uptime check and log shipping. 170: SPF, DKIM, DMARC.
- 137: legal sign-off of the retention periods. 153: finance sign-off of payroll, tax and overtime figures.
- 51: ClamAV is tested in CI, not in this production-stack run.

## Known limits of the privacy work (HP-3, HP-4)

- Audit entries written before 1.1.0 keep their old values, because the audit log cannot be edited.
- Backups keep erased data until they expire. Uploaded import spreadsheets are not removed by an erasure.
- Text that other people typed elsewhere (for example an announcement) is not searched.
