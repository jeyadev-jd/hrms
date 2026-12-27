# S-08 Retention and data protection per pack

Status: **Done in code; figures need counsel sign-off.** Each country pack declares its retention minimums (`retention` in `src/packs/<code>/index.ts`, `verified: false`). The company setting `privacy.retention.employeeRecordYears` can lengthen them, never shorten (default 0 = country minimum). Erasure is refused before last working day + the employee's own pack retention. `GET /privacy/retention` and the Privacy screen show each pack with a "Needs legal check" badge until `verified` is set.

## Current behaviour

| Record | Setting | Default | Enforcement |
|---|---|---|---|
| Employee records after exit | pack `retention.employeeRecordYears` / `payrollYears`, plus `privacy.retention.employeeRecordYears` | IN 8 · AE 5 · DIFC 6 (company 0 = country minimum) | erasure refused before this (`POST /data-requests/:id/decide`), per employee's pack |
| Audit log | `privacy.retention.auditYears` | 8 | partitions kept; never edited |
| Punch location (lat/lng) | `privacy.retention.geoDays` | 90 days | nightly job clears |

**Erasure** = anonymisation: names, contact details, identifiers and files are removed; payroll amounts and audit rows stay (legal retention), linked to an anonymous record.

## Defaults per pack (in code, to confirm)

| Pack | Payroll & tax records | Employee file after exit | Source to confirm |
|---|---|---|---|
| IN | 8 years | 8 years | Income-tax Act (books of account), EPF/ESI rules, DPDP Act 2023 (erase when purpose served, subject to law) |
| AE | 2 years | 5 years | FDL 33/2021 (worker files ≥ 2 years after end of service), VAT law (5 years), PDPL 45/2021 |
| AE-DIFC | 6 years | 6 years | DIFC Employment Law 2/2019 (records 6 years after termination), DIFC DP Law No. 5 of 2020 |
| AE-ADGM | 2 years | 5 years | ADGM Employment Regulations 2019 s.11 (2 years after termination; 2024 Regulations defer to DP Regulations 2021), VAT law |

The "8-year rule" in the activity flow is the India default above, not a universal rule.

## Open

- Counsel sign-off of each pack's figures, then set `verified: true` in that pack (and bump its version).
- Consent purposes and notice versions per pack; data-export contents list.
- Breach-incident workflow with pack deadlines (DPDP 72 h report from 13 May 2027) — FR-PRV-007.

The erasure check uses the longest of the two columns, so UAE mainland and ADGM records still wait 5 years.
