# S-03 State machines

Status: **Implemented** for the machines below; the API rejects any transition not in the tables (409 `CONFLICT` or 422).
States come from the Postgres enums in `prisma/schema` (see S-02).

Legend: actor = who may trigger it; side effect = what happens in the same transaction.

## Leave request (`LeaveStatus`)

```
draft ─▶ pending ─▶ approved ─▶ cancel_requested ─▶ cancelled
            │           ▲               │
            ├─▶ rejected└───────────────┘ (cancellation rejected)
            └─▶ cancelled
```

| From | To | Actor | Side effect |
|---|---|---|---|
| — | pending | employee (own) or HR on behalf | ledger **reserve** (hold), approval started |
| pending | approved | approver (final level) | reserve → **debit**; attendance days marked on leave |
| pending | rejected | approver, comment required | **release** the hold |
| pending | cancelled | requester | release the hold; approval cancelled |
| approved (future start) | cancel_requested | requester | new approval for the cancellation |
| cancel_requested | cancelled | approver | negative debit returns the days; unlocked attendance days reset |
| cancel_requested | approved | approver rejects cancellation | none |

Terminal: rejected, cancelled. **Approved leave whose start has passed cannot be cancelled by the employee**; HR corrects it. If its payroll month is already locked, the correction is a credit in the ledger plus a reversing LOP adjustment in the **next** run (the locked month is never reopened).

## Approval request (`ApprovalStatus`)

pending → approved (last level approves) · pending → rejected (any level rejects, comment required) · pending → cancelled (requester withdraws). Each decision writes `approval_actions`; the domain handler runs in the same transaction (S-04).

## Payroll run (`PayrollStatus`)

```
draft ─▶ processing ─▶ review ─▶ finalised ─▶ paid
  ▲          │           │
  └──────────┴───────────┘  re-process while not finalised
```

| From | To | Actor | Side effect |
|---|---|---|---|
| draft/review | processing → review | payroll officer (`payroll_runs:create`) | attendance period locked, payslips computed with input snapshot |
| review | finalised | `payroll_runs:finalise`; another officer in strict mode, or the same one with an audited reason | DB trigger locks run and payslips; claims marked paid; encashed leave leaves the ledger |
| finalised | paid | `payroll_runs:mark_paid` | `paidAt`, `paymentRef` |

**A finalised run never reopens.** Corrections go into the next regular run as adjustments, or into an off-cycle run (final settlement, correction).

## Other machines

| Machine | States | Rules |
|---|---|---|
| Attendance regularisation | pending → approved / rejected / cancelled | approved → day rebuilt from the corrected times; locked days refused |
| Overtime | pending → approved / rejected / cancelled | approved minutes paid in the next run |
| Comp-off | pending → approved / rejected / cancelled | approved → ledger credit with expiry; expired credit lapses (worker) |
| Reimbursement claim | pending → approved → paid; pending → rejected / cancelled | manager then finance; payout as a non-taxable adjustment in the next open month |
| Tax declaration | draft → submitted → approved / rejected; approved/rejected → submitted (resubmit) | approved rows are locked; proofs attach while not approved |
| Import job | queued → running → validated → completed; any → failed | commit only from validated with zero errors |
| Data request (privacy) | pending → approved / rejected | erasure only after the retention period (S-08) |
| Probation action | pending → approved / rejected | approved → employee record updated (confirm / extend / end) |
| Profile change | pending → approved / rejected / cancelled | approved → field written (encrypted where needed) |
| Employee | active → on_notice → inactive / terminated | HR records a separation directly, or an approved resignation sets on_notice; login disabled after last working day (worker) |
| Resignation (`separation_requests`) | pending → approved / rejected / cancelled | manager then HR; one pending per employee (unique index); withdraw while pending |
| Job (outbox) | queued → running → done; running → queued (retry, backoff) → failed after 5 attempts (dead letter) | stuck "running" > 15 min is re-queued (W-05) |

