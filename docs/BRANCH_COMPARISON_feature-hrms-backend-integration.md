# feature/hrms-backend-integration vs main (27 Dec 2026)

Branch: 3 commits by Nikilesh-Gajan (1700206, 214b4b6, f24c811), based on be44bdc (before main's design-change rounds).
Trial merge: 72 conflicting files. His own status page says the migrations were never applied and the tests were not run.

## IDs that mean different things
The GM design change document defines C-01 "auth route contracts", C-03 "path params sent as body",
C-04 "required/optional markers" and C-06 "copy-pasted response shapes" as API-document fixes.
main treats them that way. The branch reuses those IDs for code features (MFA tickets, PT slab history,
required fields, import counts). The features are still useful; the labels do not match the document.

## Already in main (same goal)
| Item | main |
|---|---|
| Reject needs a comment (C-08) | approvals.routes.ts refine |
| Approval steps pinned per request (S-04) | approval_requests.steps_snapshot |
| Dedicated permissions (C-09) | migration 20261224000100 |
| Leave preview (C-12) | leave preview endpoint + form |
| Adjustments list / delete (N-05) | plus automatic arrears |
| Maker-checker + mark paid (N-07) | payroll.policy.makerChecker |
| Templates, permission overrides, sessions (N-10) | API + screens |
| Endpoint inventory / RBAC matrix (N-11, S-07) | openapi.json + specs/S-07 (generated) |
| PT slab history | pt_slabs |
| Blind indexes on PAN / Aadhaar / bank | *_bidx columns |
| Separations, leave encashment, probation reminders | present |

## Only on the branch (candidates to port)
| # | Feature | Value | Notes |
|---|---|---|---|
| 1 | Single-use MFA tickets (mfa_tickets table, consumed once) | High, security | main's ticket is a signed token, reusable until it expires |
| 2 | Closed-month guard: DB blocks edits to inputs of finalised payroll months | High, payroll safety | main locks runs and attendance months, not every input |
| 3 | Idempotency request hash: same key + different body is rejected | Medium, security | |
| 4 | DB workflow transition guards (status may move only along allowed edges) | Medium | |
| 5 | Version checks (409 on stale edit) on settings, addresses, contacts, bank, departments, designations, locations, entities, templates, anomaly rules, attendance days, approval requests / flows | Medium | main has them on fewer tables |
| 6 | Append-only settings history + payroll rule revisions (statutory configs, tax slabs) | Medium | main keeps one settings row; changes only in the audit log |
| 7 | Approval levels: manager depth (skip-level) and "all approvers must approve" | Medium | |
| 8 | Read / update routes for addresses, contacts, bank (with masking + versions) | Medium | main: create + employee change requests |
| 9 | Import re-check, skip invalid rows, total / valid / invalid counts | Medium | |
| 10 | HR applies leave on behalf of an employee (leave_on_behalf permission) | Medium | |
| 11 | Structured tax proofs (section, amount, submission number) | Medium | main links proof documents only |
| 12 | Public IDs on audit logs, attendance events, ledger, history (cursor paging) | Low | |
| 13 | Claim records pack code / version; ITC decision time | Low | |
| 14 | POST /employees/:id/shifts with effective dates | Low | main: POST /shifts/assignments |
| 15 | Reason required for account status change; role-permission body shape | Low | |

## Only in main (not on the branch)
ADGM pack, Arabic interface, recruitment / performance / training / assets, SSO, salary formulas,
client extensions, backups + restore drill, S3 storage, virus scan, monitoring, breach register,
RFC 9457 errors, paging rule, arrears, delegation, typed API client, contract drift check,
SRS v0.4, design / code / team documents, graph.

## Recommendation
Do not merge the branch. Port items 1-11 onto main one at a time as new forward migrations with tests,
starting with 1 and 2. Keep main's graph (the branch rewrites it).


## Outcome (27 Dec 2026)

The branch was not merged. Every item listed above as "only on his branch" is now built on `main` as new migrations with tests; see `DESIGN_CHANGE_RESPONSE.md` round 5. The branch stays on GitHub until Nikilesh confirms it can be closed.
