# S-05 Payroll calculation and golden cases

Status: **Implemented** engine; golden cases exist as automated tests but are **not yet signed off** by a qualified payroll/tax professional for each pack.
Code: `src/packs/engine.ts` (pure), `src/modules/payroll/payroll.service.ts` (gathers inputs), pack calculators.

## Order of operations (one employee, one month)

1. **Employment window**: from max(joining date, 1st) to min(last working day, month end). Outside → skipped.
2. **Structure**: the salary structure in force for the month (no-overlap constraint guarantees one).
3. **Payable days**: `payroll.policy.payableDaysBasis` = calendar | fixed 30 | fixed 26.
4. **LOP**: from attendance days (absent, half day, unpaid leave; missing days only if `missingAttendanceIsLop`), or the reviewer's override.
5. **Proration**: factor = (payable − LOP) / payable, applied to each structure line.
6. **Adjustments**: bonus, arrears, recoveries, claim payouts, leave encashment (`payroll_adjustments` for the month).
7. **Pack calculators** in order (S-01 §3): statutory deductions, employer costs, accruals.
8. **Rounding**: each line to 2 decimals (currency minor unit); pack rules may round further (e.g. PF to the rupee).
9. **Snapshot**: every input above plus pack code/version, rates and slabs, frozen on the payslip.

## Lock

Processing locks the month's attendance for that entity. Finalising locks the run and its payslips (DB trigger). Corrections after that: next-run adjustments or an off-cycle run. A salary revision dated inside a finalised month creates arrears automatically (N-05, `modules/payroll/arrears.ts`): for each locked month, (new − old monthly lines) × days paid / calendar days, and only the days from the revision date in its first month. Each month becomes one taxable `ARREARS` adjustment (a recovery if negative) in the next open month.

## Off-cycle

`kind = settlement | correction`; one per employee per purpose; due date = last working day + pack `settlementDue` (India 2 working days, UAE 14 calendar days). Final settlement adds unused encashable leave and the pack's end-of-service amount.

## Golden cases (automated)

| Case | Test |
|---|---|
| Full month, low wage (PF, ESI) | `payroll-engine.test.ts` "low wage" |
| High wage, PF ceiling | "high wage" |
| LOP days | "LOP prorates over calendar days" |
| Old / new regime TDS, 87A marginal relief | "new regime", "old regime", "TDS spreads" |
| Adjustments (bonus, reimbursement, recovery) | "adjustments" |
| Exit: off-cycle final settlement and due date | `review-v03.test.ts` "CR-06" |
| Leave encashment while employed | `design-change.test.ts` "N-03" |
| UAE national under GPSSA | `packs-uae.test.ts` "GPSSA for a UAE national" |
| UAE expat with gratuity | "no income tax; expatriate has no pension" , "gratuity: 21 days …" |
| DIFC employee under DEWS | "DEWS 5.83% … 8.33% after" |
| India v0.3 parity | `pack-parity.test.ts` |
| Back-dated revision with arrears | `remaining.test.ts` "N-05" |

**Missing from the minimum set:** mid-month joiner (whole engine run). **Sign-off:** a hand-calculated spreadsheet per pack, reviewed by the client's finance team, before go-live.

## Sources

Every statutory figure is a dated row or a pack setting with its legal source in the setting help text; the client's finance team confirms them before go-live.
