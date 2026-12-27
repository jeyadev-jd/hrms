# S-02 Data model (generated)

Generated from `prisma/schema/*.prisma` and the migrations. 67 tables. Do not edit by hand: run `docs/source/specs_gen.py`.

- **Append-only** (DB triggers refuse UPDATE/DELETE): `audit_logs`, `consents`, `leave_ledger`, `policies`, `policy_acks`.
- **Effective-dated** (D-06): `salary_structures` by valid_during (EXCLUDE no overlap); `employee_shifts` by valid_during (EXCLUDE no overlap); `statutory_configs` by valid_from; `pt_slabs` by valid_from; `tax_slabs` by tax year; `settings` by valid_from; `legal_entities` by pack_from + pack_history. Rows used by a finalised run are never edited; payslips keep a full input snapshot.
- **Encrypted** (D-08): AES-256-GCM, ciphertext `v2.<kid>.<iv>.<tag>.<ct>`; equality lookups use the `*_bidx` HMAC column.
- **IDs** (D-03): `id` BIGINT is internal and never leaves the API; `public_id` UUID is the external reference.
- **Money** (D-04): `NUMERIC(12,2)` (fixed scale) in the database and `number` rounded to 2 places in code; every payroll run and payslip carries its `currency`.
- **Time** (D-05): instants are `timestamptz` (UTC); attendance/leave/payroll dates are `date` in the location (else entity) time zone.

| Area | Tables |
|---|---|
| attendance | `shifts`, `employee_shifts`, `attendance_events`, `attendance_days`, `attendance_regularisations`, `anomaly_rules`, `attendance_anomalies` |
| employee | `employees`, `employee_addresses`, `emergency_contacts`, `employment_history`, `bank_accounts`, `documents`, `profile_change_requests` |
| extras | `letter_templates`, `announcements`, `policies`, `policy_acks`, `import_jobs`, `overtime_requests`, `comp_off_requests`, `probation_actions`, `consents`, `data_requests`, `separation_requests` |
| identity | `users`, `sessions`, `password_reset_tokens`, `roles`, `permissions`, `role_permissions`, `user_roles`, `user_permission_overrides` |
| leave | `leave_types`, `leave_requests`, `leave_request_history`, `leave_balances`, `leave_ledger` |
| org | `departments`, `designations`, `legal_entities`, `locations`, `holidays`, `weekly_off_rules` |
| payroll | `salary_components`, `salary_structures`, `salary_structure_lines`, `statutory_configs`, `pt_slabs`, `tax_slabs`, `payroll_runs`, `payslips`, `payslip_lines`, `payroll_adjustments`, `reimbursement_claims`, `tax_declarations` |
| platform | `notifications`, `notification_templates`, `audit_logs`, `settings`, `idempotency_keys`, `jobs` |
| workflow | `approval_flows`, `approval_steps`, `approval_requests`, `approval_actions`, `approval_delegations` |

## attendance

### `shifts`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `name` | VarChar(60) | unique |  |
| `start_time` | VarChar(5) |  | HH:MM |
| `end_time` | VarChar(5) |  |  |
| `break_minutes` | Int | default 0 |  |
| `grace_minutes` | Int | default 0 |  |
| `ot_threshold_minutes` | Int | default 30 |  |
| `crosses_midnight` | Boolean | default false |  |
| `is_active` | Boolean | default true |  |

### `employee_shifts` · effective-dated

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `employee_id` | BigInt |  |  |
| `shift_id` | BigInt |  |  |
| `effective_from` | Date |  |  |
| `effective_to` | Date | null |  |

Foreign keys: `employeeId` → Employee (on delete Restrict); `shiftId` → Shift (on delete Restrict)

Database rules: CHECK `employee_shifts_dates_ck` (20261210000100_constraints)

### `attendance_events`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `employee_id` | BigInt |  |  |
| `punched_at` | Timestamptz |  |  |
| `type` | PunchType |  |  |
| `source` | PunchSource | default web |  |
| `ip` | String | null |  |
| `device_hash` | String | null |  |
| `geo_lat` | Decimal(9, 6) | null |  |
| `geo_lng` | Decimal(9, 6) | null |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `employeeId` → Employee (on delete Restrict)

Indexes / keys: `@@index([employeeId, punchedAt(sort: Desc)])`; `@@index([deviceHash, punchedAt])`

### `attendance_days`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `employee_id` | BigInt |  |  |
| `date` | Date |  |  |
| `shift_id` | BigInt | null |  |
| `first_in` | Timestamptz | null |  |
| `last_out` | Timestamptz | null |  |
| `worked_minutes` | Int | default 0 |  |
| `late_minutes` | Int | default 0 |  |
| `early_exit_minutes` | Int | default 0 |  |
| `overtime_minutes` | Int | default 0 |  |
| `status` | DayStatus | default absent |  |
| `is_locked` | Boolean | default false |  |
| `updated_at` | Timestamptz |  |  |

Foreign keys: `employeeId` → Employee (on delete Restrict); `shiftId` → Shift (on delete Restrict)

Indexes / keys: `@@unique([employeeId, date])`; `@@index([date, status])`

Database rules: trigger `attendance_days_lock` before update or delete (20261210000100_constraints); trigger `attendance_days_period_lock` before insert (20261210000600_attendance_period_lock)

### `attendance_regularisations`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `employee_id` | BigInt |  |  |
| `date` | Date |  |  |
| `requested_in` | Timestamptz | null |  |
| `requested_out` | Timestamptz | null |  |
| `reason` | String |  |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `employeeId` → Employee (on delete Restrict)

### `anomaly_rules`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `code` | VarChar(40) |  |  |
| `params` | Json | default "{}" |  |
| `location_id` | BigInt | null |  |
| `is_enabled` | Boolean | default true |  |

Foreign keys: `locationId` → Location (on delete Restrict)

Indexes / keys: `@@unique([code, locationId])`

### `attendance_anomalies`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `event_id` | BigInt | null |  |
| `employee_id` | BigInt |  |  |
| `rule_id` | BigInt | null |  |
| `rule_code` | VarChar(40) |  |  |
| `score` | Decimal(5, 2) | default 1 |  |
| `details` | Json | default "{}" |  |
| `status` | AnomalyStatus | default open |  |
| `reviewer_id` | BigInt | null |  |
| `outcome` | String | null |  |
| `notes` | String | null |  |
| `created_at` | Timestamptz | default now() |  |
| `reviewed_at` | Timestamptz | null |  |

Foreign keys: `eventId` → AttendanceEvent (on delete Restrict); `employeeId` → Employee (on delete Restrict); `ruleId` → AnomalyRule (on delete Restrict)

Indexes / keys: `@@index([status, createdAt])`; `@@index([employeeId])`

## employee

### `employees`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `user_id` | BigInt | unique, null |  |
| `employee_code` | VarChar(30) | unique |  |
| `first_name` | VarChar(80) |  |  |
| `last_name` | VarChar(80) | null |  |
| `work_email` | Citext | unique, null |  |
| `phone` | VarChar(20) | null |  |
| `date_of_birth` | Date | null |  |
| `gender` | VarChar(20) | null |  |
| `joining_date` | Date |  |  |
| `probation_end_date` | Date | null |  |
| `last_working_date` | Date | null |  |
| `employment_type` | EmploymentType | default full_time |  |
| `status` | EmployeeStatus | default active |  |
| `department_id` | BigInt | null |  |
| `designation_id` | BigInt | null |  |
| `location_id` | BigInt | null |  |
| `legal_entity_id` | BigInt | null | FR-JUR-002: employing legal entity; when null, the location's entity, then the default entity. |
| `nationality` | VarChar(2) | null | ISO 3166-1 alpha-2. Packs use it where the law depends on it (UAE pension for nationals). |
| `statutory_ids` | Json | default "{}" | Pack-defined identifiers that are not secret, e.g. {"molPersonId": "..."} for UAE WPS. |
| `manager_id` | BigInt | null |  |
| `pan_number` | String | null | **encrypted** encrypted |
| `aadhaar_number` | String | null | **encrypted** encrypted |
| `pan_bidx` | Char(64) | unique, null | **encrypted** D-08 blind indexes (HMAC) for uniqueness and lookup on the encrypted numbers. |
| `aadhaar_bidx` | Char(64) | unique, null |  |
| `uan` | VarChar(12) | unique, null | EPFO Universal Account Number |
| `esi_number` | VarChar(17) | unique, null |  |
| `geo_consent` | Boolean | default false |  |
| `birthday_opt_in` | Boolean | default false |  |
| `version` | Int | default 1 |  |
| `deleted_at` | Timestamptz | null |  |
| `created_at` | Timestamptz | default now() |  |
| `updated_at` | Timestamptz |  |  |
| `anonymised_at` | Timestamptz | null |  |

Foreign keys: `userId` → User (on delete Restrict); `departmentId` → Department (on delete Restrict); `designationId` → Designation (on delete Restrict); `locationId` → Location (on delete Restrict); `legalEntityId` → LegalEntity (on delete Restrict); `managerId` → Employee (on delete Restrict)

Indexes / keys: `@@index([managerId])`; `@@index([departmentId, status])`

Database rules: trigger `employees_manager_cycle` before insert or update of manager_id (20261210000100_constraints); CHECK `employees_nationality_ck` (20261216000300_legal_entities)

### `employee_addresses`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `employee_id` | BigInt |  |  |
| `type` | AddressType |  |  |
| `line1` | VarChar(200) |  |  |
| `line2` | VarChar(200) | null |  |
| `city` | VarChar(80) |  |  |
| `state` | VarChar(80) |  |  |
| `postal_code` | VarChar(12) |  |  |
| `country` | VarChar(60) | default "India" |  |

Foreign keys: `employeeId` → Employee (on delete Restrict)

### `emergency_contacts`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `employee_id` | BigInt |  |  |
| `name` | VarChar(120) |  |  |
| `relation` | VarChar(40) |  |  |
| `phone` | VarChar(20) |  |  |

Foreign keys: `employeeId` → Employee (on delete Restrict)

### `employment_history`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `employee_id` | BigInt |  |  |
| `field` | VarChar(40) |  |  |
| `old_value` | String | null |  |
| `new_value` | String | null |  |
| `effective_from` | Date |  |  |
| `changed_by` | BigInt | null |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `employeeId` → Employee (on delete Restrict)

Indexes / keys: `@@index([employeeId])`

### `bank_accounts`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `employee_id` | BigInt |  |  |
| `account_no` | String |  | **encrypted** encrypted |
| `account_bidx` | Char(64) | null | D-08 blind index |
| `last4` | VarChar(4) |  |  |
| `ifsc` | VarChar(11) |  |  |
| `is_primary` | Boolean | default false |  |

Foreign keys: `employeeId` → Employee (on delete Restrict)

Indexes / keys: `@@index([accountBidx])`

### `documents`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `employee_id` | BigInt |  |  |
| `type` | VarChar(40) |  |  |
| `storage_key` | String | unique |  |
| `file_name` | VarChar(200) |  |  |
| `mime` | VarChar(100) |  |  |
| `size` | Int |  |  |
| `expiry_date` | Date | null |  |
| `is_sensitive` | Boolean | default true |  |
| `reminder_at` | Timestamptz | null |  |
| `deleted_at` | Timestamptz | null |  |
| `uploaded_by` | BigInt | null |  |
| `created_at` | Timestamptz | default now() |  |
| `tax_declaration_id` | BigInt | null | N-08: proof attached to a tax declaration (type tax_proof), with {section, amount} in meta. |
| `meta` | Json | default "{}" |  |

Foreign keys: `employeeId` → Employee (on delete Restrict); `taxDeclarationId` → TaxDeclaration (on delete Restrict)

Indexes / keys: `@@index([employeeId])`; `@@index([taxDeclarationId])`

Database rules: CHECK `documents_size_ck` (20261210000700_extras)

### `profile_change_requests`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `employee_id` | BigInt |  |  |
| `field` | VarChar(40) |  |  |
| `new_value` | String |  | **encrypted** encrypted |
| `status` | ChangeRequestStatus | default pending |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `employeeId` → Employee (on delete Restrict)

## extras

### `letter_templates`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `code` | VarChar(40) | unique |  |
| `name` | VarChar(120) |  |  |
| `body` | String |  |  |
| `doc_type` | VarChar(40) | default "letter" |  |
| `is_active` | Boolean | default true |  |
| `updated_at` | Timestamptz |  |  |

### `announcements`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `title` | VarChar(200) |  |  |
| `body` | String |  |  |
| `department_ids` | BigInt[] |  |  |
| `published_by` | BigInt | null |  |
| `expires_at` | Date | null |  |
| `created_at` | Timestamptz | default now() |  |

Indexes / keys: `@@index([createdAt])`

### `policies` · append-only

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `code` | VarChar(40) |  |  |
| `version` | Int |  |  |
| `title` | VarChar(200) |  |  |
| `body` | String |  |  |
| `published_by` | BigInt | null |  |
| `created_at` | Timestamptz | default now() |  |

Indexes / keys: `@@unique([code, version])`

Database rules: trigger `policies_append_only` before update or delete (20261210000700_extras)

### `policy_acks` · append-only

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `policy_id` | BigInt |  |  |
| `employee_id` | BigInt |  |  |
| `ack_at` | Timestamptz | default now() |  |

Foreign keys: `policyId` → Policy (on delete Restrict); `employeeId` → Employee (on delete Restrict)

Indexes / keys: `@@unique([policyId, employeeId])`

Database rules: trigger `policy_acks_append_only` before update or delete (20261210000700_extras)

### `import_jobs`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `type` | ImportType |  |  |
| `status` | ImportStatus | default queued |  |
| `dry_run` | Boolean | default true |  |
| `file_name` | VarChar(200) |  |  |
| `storage_key` | String |  |  |
| `total_rows` | Int | default 0 |  |
| `ok_rows` | Int | default 0 |  |
| `errors` | Json | default "[]" |  |
| `created_by` | BigInt |  |  |
| `created_at` | Timestamptz | default now() |  |
| `finished_at` | Timestamptz | null |  |

### `overtime_requests`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `employee_id` | BigInt |  |  |
| `date` | Date |  |  |
| `minutes` | Int |  |  |
| `approved_minutes` | Int | null |  |
| `reason` | VarChar(500) |  |  |
| `status` | RequestStatus | default pending |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `employeeId` → Employee (on delete Restrict)

Indexes / keys: `@@unique([employeeId, date])`

Database rules: CHECK `overtime_minutes_ck` (20261210000700_extras)

### `comp_off_requests`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `employee_id` | BigInt |  |  |
| `work_date` | Date |  |  |
| `days` | Decimal(3, 1) |  |  |
| `reason` | VarChar(500) |  |  |
| `status` | RequestStatus | default pending |  |
| `expires_on` | Date | null |  |
| `lapsed_at` | Timestamptz | null |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `employeeId` → Employee (on delete Restrict)

Indexes / keys: `@@unique([employeeId, workDate])`

Database rules: CHECK `comp_off_days_ck` (20261210000700_extras)

### `probation_actions`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `employee_id` | BigInt |  |  |
| `outcome` | ProbationOutcome |  |  |
| `new_end_date` | Date | null |  |
| `reason` | VarChar(1000) |  |  |
| `status` | RequestStatus | default pending |  |
| `created_by` | BigInt |  |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `employeeId` → Employee (on delete Restrict)

Database rules: CHECK `probation_extend_ck` (20261210000700_extras)

### `consents` · append-only

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `employee_id` | BigInt |  |  |
| `purpose` | VarChar(40) |  |  |
| `granted` | Boolean |  |  |
| `notice_version` | VarChar(20) |  |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `employeeId` → Employee (on delete Restrict)

Indexes / keys: `@@index([employeeId, purpose, createdAt])`

Database rules: CHECK `consents_purpose_ck` (20261210000700_extras); trigger `consents_append_only` before update or delete (20261210000700_extras)

### `data_requests`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `employee_id` | BigInt |  |  |
| `type` | DataRequestType |  |  |
| `reason` | VarChar(1000) | null |  |
| `status` | RequestStatus | default pending |  |
| `decided_by` | BigInt | null |  |
| `decision_note` | VarChar(1000) | null |  |
| `completed_at` | Timestamptz | null |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `employeeId` → Employee (on delete Restrict)

### `separation_requests`
N-02: employee resignation routed through approvals; approval records the separation.

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `employee_id` | BigInt |  |  |
| `last_working_date` | Date |  |  |
| `reason` | VarChar(1000) |  |  |
| `status` | RequestStatus | default pending |  |
| `created_by` | BigInt |  |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `employeeId` → Employee (on delete Restrict)

Indexes / keys: `@@index([employeeId, status])`

## identity

### `users`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `email` | Citext | unique |  |
| `password_hash` | String |  |  |
| `is_active` | Boolean | default true |  |
| `mfa_secret` | String | null | **encrypted** AES-GCM encrypted |
| `mfa_enabled` | Boolean | default false |  |
| `failed_attempts` | Int | default 0 |  |
| `locked_until` | Timestamptz | null |  |
| `must_change_password` | Boolean | default true |  |
| `last_login_at` | Timestamptz | null |  |
| `created_at` | Timestamptz | default now() |  |
| `updated_at` | Timestamptz |  |  |

Foreign keys: 

### `sessions`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | Uuid | PK, default uuid() |  |
| `user_id` | BigInt |  |  |
| `family_id` | Uuid |  |  |
| `refresh_hash` | String | unique |  |
| `ip` | String | null |  |
| `user_agent` | String | null |  |
| `last_seen_at` | Timestamptz | default now() |  |
| `expires_at` | Timestamptz |  |  |
| `absolute_expires_at` | Timestamptz |  |  |
| `revoked_at` | Timestamptz | null |  |
| `replaced_by` | Uuid | null |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `userId` → User (on delete Restrict)

Indexes / keys: `@@index([familyId])`; `@@index([userId])`

### `password_reset_tokens`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `user_id` | BigInt |  |  |
| `token_hash` | String | unique |  |
| `expires_at` | Timestamptz |  |  |
| `used_at` | Timestamptz | null |  |

Foreign keys: `userId` → User (on delete Restrict)

### `roles`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `name` | VarChar(60) | unique |  |
| `description` | String | null |  |
| `is_system` | Boolean | default false |  |
| `requires_mfa` | Boolean | default false |  |
| `created_at` | Timestamptz | default now() |  |

### `permissions`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `resource` | VarChar(60) |  |  |
| `action` | VarChar(20) |  |  |

Indexes / keys: `@@unique([resource, action])`

### `role_permissions`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `role_id` | BigInt |  |  |
| `permission_id` | BigInt |  |  |
| `scope` | Scope |  |  |

Foreign keys: `roleId` → Role (on delete Cascade); `permissionId` → Permission (on delete Cascade)

Indexes / keys: `@@id([roleId, permissionId])`

### `user_roles`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `user_id` | BigInt |  |  |
| `role_id` | BigInt |  |  |

Foreign keys: `userId` → User (on delete Cascade); `roleId` → Role (on delete Restrict)

Indexes / keys: `@@id([userId, roleId])`

### `user_permission_overrides`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `user_id` | BigInt |  |  |
| `permission_id` | BigInt |  |  |
| `effect` | OverrideEffect |  |  |
| `scope` | Scope | default own |  |
| `expires_at` | Timestamptz | null |  |

Foreign keys: `userId` → User (on delete Cascade); `permissionId` → Permission (on delete Cascade)

Indexes / keys: `@@unique([userId, permissionId])`

## leave

### `leave_types`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `code` | VarChar(10) | unique |  |
| `name` | VarChar(80) |  |  |
| `is_paid` | Boolean | default true |  |
| `annual_quota` | Decimal(5, 2) | default 0 |  |
| `accrual` | Accrual | default yearly |  |
| `carry_forward_limit` | Decimal(5, 2) | default 0 |  |
| `encashable` | Boolean | default false |  |
| `eligibility` | Json | default "{}" | { gender?: string, allowDuringProbation?: bool } |
| `is_active` | Boolean | default true |  |

### `leave_requests`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `employee_id` | BigInt |  |  |
| `leave_type_id` | BigInt |  |  |
| `start_date` | Date |  |  |
| `end_date` | Date |  |  |
| `is_half_day` | Boolean | default false |  |
| `total_days` | Decimal(5, 2) |  |  |
| `reason` | String |  |  |
| `status` | LeaveStatus | default pending |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `employeeId` → Employee (on delete Restrict); `leaveTypeId` → LeaveType (on delete Restrict)

Indexes / keys: `@@index([status, employeeId])`

Database rules: CHECK `leave_requests_dates_ck` (20261210000100_constraints)

### `leave_request_history`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `leave_request_id` | BigInt |  |  |
| `from_status` | LeaveStatus | null |  |
| `to_status` | LeaveStatus |  |  |
| `changed_by` | BigInt | null |  |
| `remarks` | String | null |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `leaveRequestId` → LeaveRequest (on delete Restrict)

### `leave_balances`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `employee_id` | BigInt |  |  |
| `leave_type_id` | BigInt |  |  |
| `year` | SmallInt |  |  |
| `allocated` | Decimal(5, 2) | default 0 |  |
| `used` | Decimal(5, 2) | default 0 |  |
| `pending` | Decimal(5, 2) | default 0 |  |
| `version` | Int | default 1 |  |

Foreign keys: `employeeId` → Employee (on delete Restrict); `leaveTypeId` → LeaveType (on delete Restrict)

Indexes / keys: `@@id([employeeId, leaveTypeId, year])`

Database rules: CHECK `leave_balances_nonneg_ck` (20261210000100_constraints)

### `leave_ledger` · append-only

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `employee_id` | BigInt |  |  |
| `leave_type_id` | BigInt |  |  |
| `year` | SmallInt |  |  |
| `entry_type` | LedgerEntryType |  |  |
| `days` | Decimal(5, 2) |  |  |
| `leave_request_id` | BigInt | null |  |
| `note` | String | null |  |
| `created_by` | BigInt | null |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `employeeId` → Employee (on delete Restrict); `leaveTypeId` → LeaveType (on delete Restrict); `leaveRequestId` → LeaveRequest (on delete Restrict)

Indexes / keys: `@@index([employeeId, leaveTypeId, year])`

Database rules: trigger `leave_ledger_append_only` before update or delete (20261210000100_constraints)

## org

### `departments`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `code` | VarChar(20) | unique |  |
| `name` | VarChar(120) |  |  |
| `parent_id` | BigInt | null |  |
| `head_employee_id` | BigInt | null |  |
| `is_active` | Boolean | default true |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `parentId` → Department (on delete Restrict); `headEmployeeId` → Employee (on delete Restrict)

Database rules: trigger `departments_cycle` before insert or update of parent_id (20261210000100_constraints)

### `designations`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `code` | VarChar(20) | unique |  |
| `name` | VarChar(120) |  |  |
| `grade` | VarChar(20) | null |  |
| `is_active` | Boolean | default true |  |
| `created_at` | Timestamptz | default now() |  |

### `legal_entities` · effective-dated
FR-JUR-001 (review CR-02): a legal entity (company registration) in one country. Each runs one jurisdiction pack (FR-JUR-003) from packFrom. A client can have several, e.g. an Indian company and a Dubai branch.

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `code` | VarChar(20) | unique |  |
| `name` | VarChar(200) |  |  |
| `country` | VarChar(2) |  | ISO 3166-1 alpha-2 |
| `pack_code` | VarChar(20) |  | IN, AE, AE-DIFC ... |
| `pack_from` | Date | default now() |  |
| `pack_history` | Json | default "[]" | FR-JUR-003: earlier packs, newest first: [{"pack": "IN", "from": "2026-04-01", "to": "2027-03-31"}]. |
| `currency` | VarChar(3) |  | ISO 4217 |
| `locale` | VarChar(20) | default "en-IN" |  |
| `time_zone` | VarChar(60) | default "Asia/Kolkata" |  |
| `weekend_days` | Int[] | default [0] | Weekend days, 0 = Sunday ... 6 = Saturday (FR-CAL-001). |
| `registrations` | Json | default "{}" | Tax, social-security and labour registrations, e.g. {"gstin": "...", "pfCode": "..."} or {"molEstablishmentId": "..."}. |
| `calculator_choices` | Json | default "{}" | FR-PEN-003: chosen alternative calculator per obligation, e.g. {"end_of_service": "ae.savings_scheme"}. |
| `settings` | Json | default "{}" | Per-entity values for the pack's declared settings (override the company-wide value). |
| `is_active` | Boolean | default true |  |
| `created_at` | Timestamptz | default now() |  |

Database rules: CHECK `legal_entities_country_ck` (20261216000300_legal_entities); CHECK `legal_entities_currency_ck` (20261216000300_legal_entities)

### `locations`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `name` | VarChar(120) | unique |  |
| `address` | String | null |  |
| `state` | VarChar(60) | null | state (India), emirate (UAE), or other first-level region |
| `zone` | VarChar(40) | null | FR-JUR-002: free zone or similar sub-jurisdiction inside the region, e.g. DIFC. |
| `legal_entity_id` | BigInt | null |  |
| `time_zone` | VarChar(60) | default "Asia/Kolkata" |  |
| `geo_lat` | Decimal(9, 6) | null |  |
| `geo_lng` | Decimal(9, 6) | null |  |
| `geo_radius_m` | Int | null |  |
| `geo_block` | Boolean | default false |  |
| `is_active` | Boolean | default true |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `legalEntityId` → LegalEntity (on delete Restrict)

Database rules: CHECK `locations_radius_ck` (20261210000100_constraints)

### `holidays`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `location_id` | BigInt |  |  |
| `date` | Date |  |  |
| `name` | VarChar(120) |  |  |
| `is_optional` | Boolean | default false |  |

Foreign keys: `locationId` → Location (on delete Restrict)

Indexes / keys: `@@unique([locationId, date])`

### `weekly_off_rules`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `location_id` | BigInt | null |  |
| `shift_id` | BigInt | null |  |
| `weekday` | SmallInt |  | 0=Sun..6=Sat |
| `week_of_month` | SmallInt | null | null = every week |

Foreign keys: `locationId` → Location (on delete Restrict); `shiftId` → Shift (on delete Restrict)

Database rules: CHECK `weekly_off_rules_target_ck` (20261210000100_constraints)

## payroll

### `salary_components`
Earnings / deductions catalogue (FR-PAY-001). Indian defaults: BASIC, HRA, CONV, LTA, SPECIAL.

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `code` | VarChar(20) | unique |  |
| `name` | VarChar(80) |  |  |
| `kind` | ComponentKind |  |  |
| `calc` | ComponentCalc | default fixed |  |
| `percent` | Decimal(5, 2) | null | for percent_of_basic |
| `is_taxable` | Boolean | default true |  |
| `is_pf_wage` | Boolean | default false | counts towards EPF wages |
| `is_esi_wage` | Boolean | default true |  |
| `sort_order` | Int | default 0 |  |
| `is_active` | Boolean | default true |  |

### `salary_structures` · effective-dated
Dated versions; never overwritten (FR-PAY-002). valid_during + EXCLUDE added in SQL.

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `employee_id` | BigInt |  |  |
| `effective_from` | Date |  |  |
| `effective_to` | Date | null |  |
| `ctc_annual` | Decimal(12, 2) |  |  |
| `tax_regime` | TaxRegimeType | default new |  |
| `pf_applicable` | Boolean | default true |  |
| `esi_applicable` | Boolean | default true |  |
| `pt_applicable` | Boolean | default true |  |
| `declared_deductions` | Decimal(12, 2) | default 0 | Annual exemptions/deductions declared for the old regime (80C, 80D, HRA exemption...) - FR-PAY-011. |
| `created_by` | BigInt | null |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `employeeId` → Employee (on delete Restrict)

Indexes / keys: `@@index([employeeId])`

Database rules: CHECK `salary_structures_dates_ck` (20261210000300_payroll)

### `salary_structure_lines`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `structure_id` | BigInt |  |  |
| `component_id` | BigInt |  |  |
| `monthly_amount` | Decimal(12, 2) |  |  |

Foreign keys: `structureId` → SalaryStructure (on delete Cascade); `componentId` → SalaryComponent (on delete Restrict)

Indexes / keys: `@@unique([structureId, componentId])`

Database rules: CHECK `salary_structure_lines_amount_ck` (20261210000300_payroll)

### `statutory_configs` · effective-dated
PF / ESI rates versioned by date (FR-PAY-003). rates jsonb: see payroll/statutory.ts.

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `valid_from` | Date | unique |  |
| `rates` | Json |  |  |
| `notes` | String | null |  |

### `pt_slabs` · effective-dated
Professional tax by state. month = null applies every month; a row with month (1-12) overrides that month (e.g. Maharashtra 300 in February). Gross range is monthly gross.

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `state` | VarChar(60) |  |  |
| `min_salary` | Decimal(12, 2) |  |  |
| `max_salary` | Decimal(12, 2) | null |  |
| `amount` | Decimal(12, 2) |  |  |
| `month` | SmallInt | null |  |
| `gender` | VarChar(20) | null | some states exempt women below a threshold |
| `valid_from` | Date | default now() |  |

Indexes / keys: `@@index([state])`

### `tax_slabs` · effective-dated
Income-tax slabs per financial year and regime (u/s 115BAC for new).

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `fy_start_year` | SmallInt |  |  |
| `regime` | TaxRegimeType |  |  |
| `standard_deduction` | Decimal(12, 2) |  |  |
| `rebate_limit` | Decimal(14, 2) |  |  |
| `rebate_max` | Decimal(12, 2) |  |  |
| `cess_rate` | Decimal(5, 4) |  |  |
| `slabs` | Json |  | [{ upTo: number|null, rate: 0.05 }] |

Indexes / keys: `@@unique([fyStartYear, regime])`

### `payroll_runs`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `period` | Date |  | First day of the month. Unique for regular runs only (partial index in SQL); off-cycle runs share the period. |
| `kind` | PayrollRunKind | default regular |  |
| `legal_entity_id` | BigInt | null | FR-JUR / CR-02: each run belongs to one legal entity (and so one pack and one currency). |
| `currency` | VarChar(3) | default "INR" |  |
| `employee_ids` | BigInt[] | default [] | Off-cycle only: employees in the run, why, and the legal due date supplied by the pack (FR-PEN-004). |
| `reason` | VarChar(40) | null | final_settlement | correction |
| `due_date` | Date | null |  |
| `status` | PayrollStatus | default draft |  |
| `rates_snapshot` | Json | null |  |
| `totals` | Json | null |  |
| `inputs` | Json | default "{}" | HR corrections on a draft run: { lop: { "<employee public id>": days } } |
| `processed_by` | BigInt | null |  |
| `processed_at` | Timestamptz | null |  |
| `finalised_by` | BigInt | null |  |
| `finalised_at` | Timestamptz | null |  |
| `paid_at` | Timestamptz | null |  |
| `payment_ref` | VarChar(100) | null |  |
| `created_by` | BigInt | null |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `legalEntityId` → LegalEntity (on delete Restrict)

Indexes / keys: `@@index([period])`

Database rules: CHECK `payroll_runs_period_ck` (20261210000300_payroll); trigger `payroll_runs_lock` before update or delete (20261210000300_payroll); CHECK `payroll_runs_off_cycle_ck` (20261216000100_review_v03)

### `payslips`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `run_id` | BigInt |  |  |
| `employee_id` | BigInt |  |  |
| `calendar_days` | SmallInt |  |  |
| `payable_days` | Decimal(5, 2) |  |  |
| `lop_days` | Decimal(5, 2) |  |  |
| `gross` | Decimal(12, 2) |  |  |
| `deductions` | Decimal(12, 2) |  |  |
| `net` | Decimal(12, 2) |  |  |
| `employer_cost` | Decimal(12, 2) |  |  |
| `currency` | VarChar(3) | default "INR" | FR-PEN-005: every amount on the payslip is in this currency. |
| `snapshot` | Json |  | Frozen copy of everything the payslip, statutory files and bank file need (name, UAN, bank last4, PF/ESI wages...). |
| `pdf_key` | String | null |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `runId` → PayrollRun (on delete Restrict); `employeeId` → Employee (on delete Restrict)

Indexes / keys: `@@unique([runId, employeeId])`; `@@index([employeeId])`

Database rules: trigger `payslips_lock` before insert or update or delete (20261210000300_payroll); trigger `payslips_lock` before insert or update or delete (20261210000500_payslip_lock_fix)

### `payslip_lines`
Component code/name copied on purpose: issued payslips never change when the catalogue does.

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `payslip_id` | BigInt |  |  |
| `component_code` | VarChar(20) |  |  |
| `component_name` | VarChar(80) |  |  |
| `kind` | VarChar(20) |  | earning | deduction | employer |
| `amount` | Decimal(12, 2) |  |  |
| `sort_order` | Int | default 0 |  |

Foreign keys: `payslipId` → Payslip (on delete Cascade)

Database rules: trigger `payslip_lines_lock` before insert or update or delete (20261210000300_payroll); trigger `payslip_lines_lock` before insert or update or delete (20261210000500_payslip_lock_fix)

### `payroll_adjustments`
One-time bonus / arrears / recovery / reimbursement (FR-PAY-006). run_id is set when a run picks it up.

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `employee_id` | BigInt |  |  |
| `period` | Date |  | month it should be paid in |
| `run_id` | BigInt | null |  |
| `component_id` | BigInt | null |  |
| `code` | VarChar(20) |  |  |
| `label` | VarChar(120) |  |  |
| `kind` | ComponentKind |  |  |
| `amount` | Decimal(12, 2) |  |  |
| `is_taxable` | Boolean | default true |  |
| `reason` | String |  |  |
| `reimbursement_id` | BigInt | unique, null |  |
| `created_by` | BigInt | null |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `employeeId` → Employee (on delete Restrict); `runId` → PayrollRun (on delete Restrict); `componentId` → SalaryComponent (on delete Restrict); `reimbursementId` → ReimbursementClaim (on delete Restrict)

Indexes / keys: `@@index([period, employeeId])`

Database rules: CHECK `payroll_adjustments_amount_ck` (20261210000300_payroll)

### `reimbursement_claims`
Expense claim backed by a GST tax invoice. Tax split follows CGST/IGST Acts: same state -> CGST+SGST, else IGST.

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `employee_id` | BigInt |  |  |
| `category` | VarChar(40) |  | travel, food, internet, medical, ... |
| `bill_number` | VarChar(40) |  |  |
| `bill_date` | Date |  |  |
| `vendor_name` | VarChar(200) |  |  |
| `vendor_gstin` | VarChar(15) | null |  |
| `buyer_gstin` | VarChar(15) | null | CR-07: recipient GSTIN printed on the invoice (must be one of the company's registrations for credit). |
| `tax_kind` | VarChar(10) | default "gst" | FR-CLM-001: claim tax by pack - 'gst' (India), 'vat' (UAE) ... and the supplier's tax id (GSTIN, TRN ...). |
| `vendor_tax_id` | VarChar(20) | null |  |
| `tax_lines` | Json | default "[]" | Tax lines as printed on the invoice, e.g. [{"code":"VAT","rate":5,"amount":12.5}]. |
| `currency` | VarChar(3) | default "INR" |  |
| `supply_kind` | VarChar(20) | default "service" | goods | service | hotel | restaurant - decides the place-of-supply rule (IGST Act s.10 / s.12). |
| `place_of_supply` | VarChar(2) | null | GST state code |
| `hsn_sac` | VarChar(8) | null |  |
| `taxable_value` | Decimal(12, 2) |  |  |
| `gst_rate` | Decimal(5, 2) | default 0 |  |
| `tax_type` | VarChar(20) |  | IntraState | InterState | Unregistered |
| `cgst` | Decimal(12, 2) | default 0 |  |
| `sgst` | Decimal(12, 2) | default 0 |  |
| `igst` | Decimal(12, 2) | default 0 |  |
| `total` | Decimal(12, 2) |  |  |
| `itc_eligible` | Boolean | default false | set by the finance approval level, never the claimant |
| `itc_reason` | VarChar(200) | null | Why credit is not available (blocked s.17(5), no company GSTIN, not registered in that state...) - null if eligible. |
| `itc_decided_by` | BigInt | null |  |
| `description` | String | null |  |
| `status` | ClaimStatus | default pending |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `employeeId` → Employee (on delete Restrict)

Indexes / keys: `@@index([employeeId, status])`

Database rules: CHECK `reimbursement_claims_gstin_ck` (20261210000300_payroll)

### `tax_declarations`
FR-PAY-011 / CR-11: the employee's own tax declaration per tax year, checked by payroll before it counts.

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `employee_id` | BigInt |  |  |
| `tax_year` | SmallInt |  | start year: 2026 = tax year 2026-27 |
| `regime` | TaxRegimeType | default new |  |
| `prev_employer_income` | Decimal(12, 2) | default 0 | Mid-year joiners: salary and TDS from earlier employers in the same tax year. |
| `prev_employer_tds` | Decimal(12, 2) | default 0 |  |
| `rent_paid_annual` | Decimal(12, 2) | default 0 | HRA exemption inputs (old regime): annual rent paid and whether the city is a metro (50% vs 40% of basic). |
| `metro_city` | Boolean | default false |  |
| `sections` | Json | default "{}" | Old-regime deductions by section, e.g. {"80C": 150000, "80D": 25000}. Capped by the pack's limits. |
| `status` | DeclarationStatus | default draft |  |
| `review_note` | String | null |  |
| `reviewed_by` | BigInt | null |  |
| `reviewed_at` | Timestamptz | null |  |
| `version` | Int | default 1 |  |
| `created_at` | Timestamptz | default now() |  |
| `updated_at` | Timestamptz |  |  |

Foreign keys: `employeeId` → Employee (on delete Restrict)

Indexes / keys: `@@unique([employeeId, taxYear])`

## platform

### `notifications`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `user_id` | BigInt |  |  |
| `type` | VarChar(40) |  |  |
| `title` | VarChar(200) |  |  |
| `link` | String | null |  |
| `read_at` | Timestamptz | null |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `userId` → User (on delete Cascade)

Indexes / keys: `@@index([userId, readAt])`

### `notification_templates`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `code` | VarChar(60) | unique |  |
| `channel` | Channel |  |  |
| `subject` | String |  |  |
| `body` | String |  |  |

### `audit_logs` · append-only
Partitioned by month in raw SQL; app role has INSERT/SELECT only.

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | default autoincrement() |  |
| `created_at` | Timestamptz | default now() |  |
| `actor_id` | BigInt | null |  |
| `role` | VarChar(200) | null |  |
| `action` | VarChar(40) |  |  |
| `module` | VarChar(40) |  |  |
| `entity_id` | VarChar(64) | null |  |
| `old_value` | Json | null |  |
| `new_value` | Json | null |  |
| `ip` | String | null |  |
| `user_agent` | String | null |  |
| `request_id` | String | null |  |
| `result` | AuditResult | default success |  |

Indexes / keys: `@@id([id, createdAt])`; `@@index([module, entityId])`; `@@index([actorId, createdAt])`

Database rules: trigger `audit_logs_append_only` before update or delete (20261210000100_constraints)

### `settings` · effective-dated

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `key` | VarChar(80) | PK |  |
| `value` | Json |  |  |
| `valid_from` | Date | default now() |  |
| `updated_by` | BigInt | null |  |
| `updated_at` | Timestamptz |  |  |

### `idempotency_keys`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `user_id` | BigInt |  |  |
| `key` | VarChar(100) |  |  |
| `method` | VarChar(10) |  |  |
| `path` | String |  |  |
| `status_code` | Int |  |  |
| `body` | Json |  |  |
| `created_at` | Timestamptz | default now() |  |

Indexes / keys: `@@id([userId, key])`

### `jobs`
Transactional outbox: rows inserted in the business transaction, executed by the worker after commit.

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `name` | VarChar(60) |  |  |
| `payload` | Json |  |  |
| `status` | JobStatus | default queued |  |
| `attempts` | Int | default 0 |  |
| `run_at` | Timestamptz | default now() |  |
| `last_error` | String | null |  |
| `created_at` | Timestamptz | default now() |  |

Indexes / keys: `@@index([status, runAt])`

## workflow

### `approval_flows`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `request_type` | RequestType | unique |  |
| `is_active` | Boolean | default true |  |

### `approval_steps`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `flow_id` | BigInt |  |  |
| `level` | SmallInt |  |  |
| `approver_rule` | ApproverRule |  |  |
| `role_id` | BigInt | null |  |
| `user_id` | BigInt | null |  |
| `min_days` | Decimal(5, 2) | null | step applies only if request days >= minDays |
| `escalate_after_h` | Int | null |  |

Foreign keys: `flowId` → ApprovalFlow (on delete Cascade); `roleId` → Role (on delete Restrict)

Indexes / keys: `@@unique([flowId, level])`

### `approval_requests`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `flow_id` | BigInt | null |  |
| `request_type` | RequestType |  |  |
| `requester_id` | BigInt |  | employee id |
| `leave_request_id` | BigInt | null |  |
| `regularisation_id` | BigInt | null |  |
| `profile_change_id` | BigInt | null |  |
| `payroll_run_id` | BigInt | null |  |
| `reimbursement_id` | BigInt | null |  |
| `overtime_id` | BigInt | null |  |
| `comp_off_id` | BigInt | null |  |
| `probation_action_id` | BigInt | null |  |
| `separation_request_id` | BigInt | null |  |
| `steps_snapshot` | Json | null | S-04: the steps that applied when the request started; later flow edits do not change in-flight requests. |
| `current_level` | SmallInt | default 1 |  |
| `status` | ApprovalStatus | default pending |  |
| `created_at` | Timestamptz | default now() |  |
| `updated_at` | Timestamptz |  |  |

Foreign keys: `flowId` → ApprovalFlow (on delete Restrict); `leaveRequestId` → LeaveRequest (on delete Restrict); `regularisationId` → AttendanceRegularisation (on delete Restrict); `profileChangeId` → ProfileChangeRequest (on delete Restrict); `reimbursementId` → ReimbursementClaim (on delete Restrict); `overtimeId` → OvertimeRequest (on delete Restrict); `compOffId` → CompOffRequest (on delete Restrict); `probationActionId` → ProbationAction (on delete Restrict); `separationRequestId` → SeparationRequest (on delete Restrict)

Indexes / keys: `@@index([status, currentLevel])`

Database rules: CHECK `approval_requests_one_target_ck` (20261210000100_constraints); CHECK `approval_requests_one_target_ck` (20261210000300_payroll); CHECK `approval_requests_one_target_ck` (20261210000700_extras); CHECK `approval_requests_one_target_ck` (20261225000200_delegation_separation)

### `approval_actions`

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `approval_request_id` | BigInt |  |  |
| `step_id` | BigInt | null |  |
| `level` | SmallInt |  |  |
| `actor_id` | BigInt |  | user id |
| `decision` | Decision |  |  |
| `comment` | String | null |  |
| `created_at` | Timestamptz | default now() |  |

Foreign keys: `approvalRequestId` → ApprovalRequest (on delete Restrict); `stepId` → ApprovalStep (on delete SetNull)

### `approval_delegations`
FR-APR-005: an approver hands their approvals to someone else for a date range. Revoked rows are kept.

| Column | Type | Keys / null / default | Notes |
|---|---|---|---|
| `id` | BigInt | PK, default autoincrement() |  |
| `public_id` | Uuid | unique, default uuid() |  |
| `from_user_id` | BigInt |  |  |
| `to_user_id` | BigInt |  |  |
| `starts_on` | Date |  |  |
| `ends_on` | Date |  |  |
| `request_types` | RequestType[] |  | Empty = every request type. |
| `reason` | VarChar(500) |  |  |
| `created_at` | Timestamptz | default now() |  |
| `revoked_at` | Timestamptz | null |  |

Foreign keys: `fromUserId` → User (on delete Restrict); `toUserId` → User (on delete Restrict)

Indexes / keys: `@@index([fromUserId, startsOn, endsOn])`

## Enums

- `PunchType`: in, out
- `PunchSource`: web, mobile, device
- `DayStatus`: present, absent, half_day, on_leave, holiday, weekly_off, on_duty
- `AnomalyStatus`: open, under_review, dismissed, confirmed
- `EmployeeStatus`: active, on_notice, inactive, terminated
- `EmploymentType`: full_time, part_time, contract, intern
- `AddressType`: current, permanent
- `ChangeRequestStatus`: pending, approved, rejected, cancelled
- `ImportType`: employees, leave_balances, salary_structures
- `ImportStatus`: queued, running, validated, completed, failed
- `RequestStatus`: pending, approved, rejected, cancelled
- `ProbationOutcome`: confirm, extend, end
- `DataRequestType`: export, erasure
- `Scope`: own, team, dept, all
- `OverrideEffect`: grant, deny
- `Accrual`: yearly, monthly
- `LeaveStatus`: draft, pending, approved, rejected, cancel_requested, cancelled
- `LedgerEntryType`: credit, debit, reserve, release, lapse
- `ComponentKind`: earning, deduction
- `ComponentCalc`: fixed, percent_of_basic, balance // takes whatever is left of monthly CTC gross (e.g. Special Allowance)
- `TaxRegimeType`: old, new
- `PayrollStatus`: draft, processing, review, finalised, paid
- `PayrollRunKind`: regular, off_cycle
- `DeclarationStatus`: draft, submitted, approved, rejected
- `ClaimStatus`: pending, approved, rejected, cancelled, paid
- `AuditResult`: success, failure
- `Channel`: in_app, email
- `JobStatus`: queued, running, done, failed
- `RequestType`: leave, regularisation, profile_change, payroll, reimbursement, overtime, comp_off, probation, separation
- `ApproverRule`: manager, dept_head, role, user
- `ApprovalStatus`: pending, approved, rejected, cancelled
- `Decision`: approve, reject
