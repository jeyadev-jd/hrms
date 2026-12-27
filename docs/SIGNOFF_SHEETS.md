# HRMS sign-off sheets

Items that software cannot close: a named person must agree, sign and date them. Engineering has built each item and proposed an answer; nothing here is final until signed.
How to use: fill **Decision** (Agreed / Changed / Rejected), the person, and the date. Anything marked "Changed" goes back to engineering as a change request.

---

## 1. Design decisions D-01 to D-08 and the pagination rule

Source: `GM HRMS design change document`, response in `docs/DESIGN_CHANGE_RESPONSE.md`.

| ID | Topic | Proposed answer (as built) | Decision | Client (name, date) | GM IT (name, date) |
|---|---|---|---|---|---|
| D-01 | Tenancy | One deployment per client; no `tenant_id`; one client can hold several legal entities | | | |
| D-02 | Customisation | Configuration + country packs + extension points only; the core is never forked per client | | | |
| D-03 | IDs | Internal ids never leave the API; `public_id` only; opaque list cursors | | | |
| D-04 | Money | `NUMERIC(12,2)`, 2-decimal rounding, currency on every run and payslip | | | |
| D-05 | Time | UTC instants; attendance day = date at shift start in the location time zone | | | |
| D-06 | Effective dating | No-overlap constraints on salary, shifts, leave; rates by valid-from date; payslip snapshot | | | |
| D-07 | API conventions | RFC 9457 errors, 201 on create, ETag/version conflicts, idempotency keys | | | |
| D-07a | Pagination rule | Worklists and admin lists: pages of 50, max 100, `{items, page, pageSize, total}`; append-only logs: cursor `{items, nextCursor}`; asking for more than 100 is refused | | | |
| D-08 | Encryption | Field encryption for PAN/ID/bank; keys from a secret file or key-service command; managed key service chosen per client | | | |
| D-08a | Key service per client | Which key service (AWS KMS / Azure Key Vault / GCP KMS / Vault) and who holds admin access | | | |

---

## 2. Payroll figures, per country

Signed by a qualified payroll or tax professional for that country. Each row is an automated test that already passes. **Engineering check** = what the figure was compared with on 27 Dec 2026; it is not a sign-off.

### India (pack IN)

| Test | What it asserts | Engineering check | Decision | Signed (name, qualification, date) |
|---|---|---|---|---|
| low wage | PF 12%, ESI covered, EPS/EPF employer split | EPF Act: 12% employee and employer; EPS 8.33% of wages | | |
| high wage | PF on ₹15,000 ceiling (₹1,800), EPS capped ₹1,250 | EPFO wage ceiling ₹15,000; EPS 8.33% × 15,000 = ₹1,250 | | |
| ESI | 0.75% employee / 3.25% employer up to ₹21,000; waiver at ≤ ₹176/day | ESIC rates and ceiling; waiver rule per ESI Act | | |
| LOP | Prorates over calendar days; ESI eligibility unchanged | Company policy setting (payable days), not law | | |
| new regime | No tax up to ₹12 lakh taxable (87A), marginal relief above | Budget 2025 slabs, kept in Budget 2026; Income-tax Act 2025 from 1 Apr 2026 | | |
| old regime, TDS spread | Old slabs with deductions; tax spread over months left | Income-tax Act; employer TDS practice | | |
| adjustments | Bonus taxable; reimbursement not taxable; recovery deducted | General tax treatment; bill-backed reimbursements | | |
| GST on claims | Hotel taxed in the hotel's state; food credit blocked; finance owns the credit | IGST Act s.12(3); CGST Act s.17(5) | | |
| Labour Codes, gratuity, bonus, PT, LWF | Values in Configuration → Statutory | Wage rule from 21 Nov 2025; bonus and gratuity limits await rules (settings) | | |

### UAE mainland (pack AE)

| Test | What it asserts | Engineering check | Decision | Signed |
|---|---|---|---|---|
| no income tax | No tax on salary; expatriates have no pension | UAE: no personal income tax | | |
| GPSSA | UAE national: 11% employee, 15% employer less 2.5% government share below AED 20,000 | GPSSA rules for new joiners since 2023 | | |
| gratuity | 21 days/year for 5 years, 30 after; none under 1 year; cap 2 years' pay; paid within 14 days | FDL 33/2021 Art. 51; UAE government portal | | |
| savings scheme | 5.83% / 8.33% of basic instead of gratuity | Cabinet Resolution 96/2023 (optional scheme) | | |
| WPS SIF | One EDR per employee + SCR control line | MoHRE WPS format; Resolution 340/2026 timing | | |
| VAT claims | TRN check; food VAT not recoverable | UAE VAT law, input tax rules | | |

### DIFC (pack AE-DIFC)

| Test | What it asserts | Engineering check | Decision | Signed |
|---|---|---|---|---|
| DEWS | 5.83% under 5 years, 8.33% after; GCC nationals excluded; no gratuity lump sum | DIFC Employment Law 2/2019; DEWS rules | | |

### ADGM (pack AE-ADGM)

| Test | What it asserts | Engineering check | Decision | Signed |
|---|---|---|---|---|
| ADPF pension | UAE nationals contribute to the Abu Dhabi Pension Fund | **Open point.** The ADPF guide gives 11% / 15% for members since 1 Dec 2023 but **5% / 5% for earlier members**, and no confirmed government share. The code uses the GPSSA figures (11 / 15, 2.5% share) for everyone. The specialist must confirm before go-live. This also affects mainland employees working in Abu Dhabi. | | |
| Gratuity | Mainland day rates by default; savings scheme as the alternative | ADGM Employment Regulations (2024 revision): confirm day rates and qualifying-scheme rules | | |

---

## 3. Record retention (S-08)

Signed by counsel for each jurisdiction. Shown in the app under Privacy → "How long records are kept" with a "Needs legal check" badge until signed and `verified` is set to true in the pack. Erasure waits for the **longer** of the two periods.

| Pack | Employee records | Payroll / tax records | Breach notice | Engineering check (27 Dec 2026) | Decision | Counsel (name, date) |
|---|---|---|---|---|---|---|
| India (IN) | 8 years | 8 years | 72 h | Companies Act 2013 s.128(5) books 8 years; DPDP Rules 2025 detailed breach report within 72 h | | |
| UAE mainland (AE) | **2 years** (was 5) | 5 years | none set (PDPL regulations pending) | FDL 33/2021: worker files ≥ 2 years after end of service (MoHRE); VAT records 5 years | | |
| DIFC (AE-DIFC) | 6 years | 6 years | 72 h target | DIFC Employment Law 2/2019: 6 years after termination (secondary sources; check the article in the July 2025 consolidated text) | | |
| ADGM (AE-ADGM) | **2 years** (was 6) | 5 years | 72 h | ADGM Employment Regulations 2019 s.11: 2 years after termination; 2024 Regulations defer to DP Regulations 2021; VAT 5 years | | |

Sources checked: MoHRE employer awareness package; Gulf News summary of FDL 33/2021; ADGM Employment Regulations 2019 and EAO FAQs on assets.adgm.com; DIFC Employment Law texts on difc.ae; ADPF Guide for Entities (pension.gov.ae).

---

## 4. Arabic text

| Item | Decision | Reviewer (native speaker, date) |
|---|---|---|
| Interface strings: `hrms-frontend/src/lib/i18n-ar.ts` (540 entries) | | |
| Payslip and letter PDFs in Arabic | | |
