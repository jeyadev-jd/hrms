# S-04 Approval engine

Status: **Implemented** for leave, regularisation, overtime, comp-off, reimbursement, probation, profile change, separation (resignation). Tax declarations are decided directly by payroll (one level, no chain).
Code: `hrms-backend/src/modules/approvals/approvals.service.ts`, tables `approval_flows`, `approval_steps`, `approval_requests`, `approval_actions`.

## Flow

```
module ── startApproval(tx, type, employee, target, days) ──▶ approval_requests (pending, level 1)
                                                            └▶ notify level-1 approvers
approver ── POST /approvals/:id/approve|reject {comment} ──▶ approval_actions row
     ├─ more levels? ─▶ currentLevel = next, notify next approvers
     └─ last level / reject ─▶ request status + domain handler (onApproved / onRejected) in the SAME transaction
```

## Approver resolution (per step)

| Rule | Approvers |
|---|---|
| `manager` | the requester's reporting manager |
| `dept_head` | head of the requester's department |
| `role` | every active user with that role (any one may act) |
| `user` | a named user |

- **Self-approval is impossible**: the requester is removed from every approver list (FR-APR-003).
- **Nobody left** (no manager, manager exited, role empty) → HR Admins become the approvers.
- **Condition**: a step may apply only when `days ≥ minDays` (e.g. HR approves leave longer than 5 days).
- **Reminders / escalation**: a step with `escalateAfterH` reminds approvers hourly once overdue (W-06).

## Rules

| Case | Behaviour |
|---|---|
| Two approvers act at once | the request row is locked `FOR UPDATE`; the second gets 409 "already decided" |
| Requester cancels mid-flow | request → cancelled, handler releases holds (leave) |
| Reject | `comment` required (C-02) |
| Flow edited while requests are in flight | the steps are pinned on the request when it starts (`steps_snapshot`); later edits apply to new requests only |
| Approver on leave | delegation (FR-APR-005): `POST /me/delegations` names a person and date range (optionally per request type). Delegates are added to the approver list; the original approver keeps the right. Revoked delegations are kept for audit |

## Request types → domain handler

| Type | On approve | On reject |
|---|---|---|
| leave | reserve → debit, days marked on leave | release hold |
| regularisation | day rebuilt from corrected times | none |
| overtime | minutes eligible for next run | none |
| comp_off | ledger credit with expiry | none |
| reimbursement | next level (finance) or payout adjustment | none |
| probation | employee record updated | none |
| profile_change | field written | none |
| separation | employee on notice with the agreed last working day | none |

Adding a type: enum value, nullable FK on `approval_requests`, `num_nonnulls` CHECK in a new migration, `Target` type, route enum, seeded flow, frontend `Flows.tsx` (backend AGENTS.md §4).
