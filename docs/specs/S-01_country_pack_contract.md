# S-01 Country pack contract

Status: **Implemented** (India, UAE mainland, DIFC written against it). Sign-off of statutory figures: open.
Code: `hrms-backend/src/packs/types.ts` (contract), `src/packs/engine.ts` (core runner), `src/packs/registry.ts`.

## 1. What the core owns, what a pack owns

| Core (no country names; `tests/core-neutral.test.ts` enforces it) | Pack (`src/packs/<code>/`) |
|---|---|
| Run lifecycle draft → processing → review → finalised → paid, locking, maker-checker | Calculators (statutory deductions, employer costs, accruals) |
| Payslip lines, rounding to 2 places, snapshots | Rate tables it reads (dated rows in `statutory_configs`, `pt_slabs`, `tax_slabs`) |
| Leave ledger, attendance, approvals, RBAC, audit, documents | Document types and number patterns |
| Off-cycle runs; the due date comes from the pack | `settlementDue` (India 2 working days, UAE 14 days) |
| Claim workflow; tax lines from the invoice | `claimTax`: tax-ID validator, rates (GST / VAT) |
| Settings registry and generated screens | `settings`: declared keys, types, defaults, owner role |
| Currency per run, locale, amount in words hook | `currency`, `locale`, `amountInWords`, `documentLanguages`, `translations` |
| Bank/statutory file download and audit | `files`: builders for ECR, ESI, Form 138, WPS SIF … |

## 2. The interface

```ts
interface JurisdictionPack {
  code: 'IN' | 'AE' | 'AE-DIFC' | string;   // registry key
  version: string;                           // bumped on every legal change
  country: string; currency: string; locale: string; defaultWeekend: number[];
  settings: SettingDecl[];                   // FR-CFG-002
  componentClasses(c): string[];             // salary component -> wage classes ('pf', 'esi', 'basic' …)
  prepare({ period }): Promise<base>;        // once per run: rates, slabs, settings for that month
  employeeInputs(tx, args): Promise<{ params, adjustments, snapshot }>; // per employee: YTD, declarations, settlement items
  calculators: Calculator[];                 // ordered; alternatives share an `obligation` (FR-PEN-003)
  encashmentDayRate?(lines, divisor): Promise<number>; // N-03
  settlementDue: { days, workingDays };
  documentTypes: DocumentTypeDecl[]; files: PackFile[]; claimTax?: ClaimTax;
  totals: Record<string, string[]>; amountInWords(n, currency): string;
}
interface Calculator { code; label; obligation?; isDefault?; run(ctx: CalcContext): void }  // pure, no I/O
```

`CalcContext` in: month, calendar/payable/LOP days, salary lines with classes, employee facts (age, gender, nationality, region, tenure), pack params. Out: `lines` (earning / deduction / employer), `statutory` (filing data), `accruals` (provisions not paid this month).

## 3. Calculators per pack

| Pack | Calculators in order | Alternatives |
|---|---|---|
| IN | wage rule (50 % Labour Codes) → bonus → PF/EPS/EDLI → ESI → PT → TDS → LWF → payslip lines | — |
| AE | pension (GPSSA / ADPF / GCC extension, by nationality and emirate) → end of service | gratuity (default) or alternative savings scheme |
| AE-DIFC | pension → DEWS | — |

## 4. Rates for a period

A calculator never hard-codes a rate. `prepare()` loads the row whose `valid_from` is the latest on or before the first day of the run month (tax slabs: the tax year containing the month). The resolved values are copied into each payslip snapshot, so a finalised month reproduces exactly even after rates change.

## 5. Versioning and switching packs

- An entity runs one pack at a time: `legal_entities.pack_code`, `pack_from`, `pack_history[]` (append-only).
- The pack for a run is the one in force on the run month (`packCodeFor(entity, period)`).
- Switching is allowed only from a month with no processed run; earlier months keep their pack.
- Historical payslips never recalculate: their snapshot holds pack code, pack version and every input.
- An in-flight (draft/review) run of the switch month must be deleted and re-created; finalised runs are untouched.

## 6. Adding a country

1. New folder `src/packs/<code>/` implementing the interface.
2. One line in `registry.ts`; its settings in `settings-index.ts`.
3. Golden test set (S-05) signed off for that country before the pack is enabled.
4. If the core has to change, that is a core defect: fix it generically.

## 7. Open

- DIFC is a standalone pack that **reuses** the UAE pension calculator (import, not copy). Proposed answer to the open question; to confirm.
- ADGM: same interface, not started.
