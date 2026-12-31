-- AS-9: indexes for foreign keys and filters that the API and the worker look up by. Without them these lookups,
-- and the foreign-key checks on delete, scan the whole table. Additive only.
CREATE INDEX IF NOT EXISTS "applications_candidate_id_idx" ON "applications"("candidate_id");
CREATE INDEX IF NOT EXISTS "approval_actions_approval_request_id_idx" ON "approval_actions"("approval_request_id");
CREATE INDEX IF NOT EXISTS "approval_delegations_to_user_id_idx" ON "approval_delegations"("to_user_id");
CREATE INDEX IF NOT EXISTS "approval_requests_comp_off_id_idx" ON "approval_requests"("comp_off_id");
CREATE INDEX IF NOT EXISTS "approval_requests_leave_request_id_idx" ON "approval_requests"("leave_request_id");
CREATE INDEX IF NOT EXISTS "approval_requests_overtime_id_idx" ON "approval_requests"("overtime_id");
CREATE INDEX IF NOT EXISTS "approval_requests_probation_action_id_idx" ON "approval_requests"("probation_action_id");
CREATE INDEX IF NOT EXISTS "approval_requests_profile_change_id_idx" ON "approval_requests"("profile_change_id");
CREATE INDEX IF NOT EXISTS "approval_requests_regularisation_id_idx" ON "approval_requests"("regularisation_id");
CREATE INDEX IF NOT EXISTS "approval_requests_reimbursement_id_idx" ON "approval_requests"("reimbursement_id");
CREATE INDEX IF NOT EXISTS "approval_requests_separation_request_id_idx" ON "approval_requests"("separation_request_id");
CREATE INDEX IF NOT EXISTS "approval_requests_requester_id_idx" ON "approval_requests"("requester_id");
CREATE INDEX IF NOT EXISTS "attendance_anomalies_event_id_idx" ON "attendance_anomalies"("event_id");
CREATE INDEX IF NOT EXISTS "attendance_days_shift_id_idx" ON "attendance_days"("shift_id");
CREATE INDEX IF NOT EXISTS "attendance_regularisations_employee_id_idx" ON "attendance_regularisations"("employee_id");
CREATE INDEX IF NOT EXISTS "bank_accounts_employee_id_idx" ON "bank_accounts"("employee_id");
CREATE INDEX IF NOT EXISTS "data_requests_employee_id_idx" ON "data_requests"("employee_id");
CREATE INDEX IF NOT EXISTS "emergency_contacts_employee_id_idx" ON "emergency_contacts"("employee_id");
CREATE INDEX IF NOT EXISTS "employee_addresses_employee_id_idx" ON "employee_addresses"("employee_id");
CREATE INDEX IF NOT EXISTS "employee_shifts_shift_id_idx" ON "employee_shifts"("shift_id");
CREATE INDEX IF NOT EXISTS "employees_designation_id_idx" ON "employees"("designation_id");
CREATE INDEX IF NOT EXISTS "employees_legal_entity_id_idx" ON "employees"("legal_entity_id");
CREATE INDEX IF NOT EXISTS "employees_location_id_idx" ON "employees"("location_id");
CREATE INDEX IF NOT EXISTS "interviews_application_id_idx" ON "interviews"("application_id");
CREATE INDEX IF NOT EXISTS "leave_ledger_leave_request_id_idx" ON "leave_ledger"("leave_request_id");
CREATE INDEX IF NOT EXISTS "leave_request_history_leave_request_id_idx" ON "leave_request_history"("leave_request_id");
CREATE INDEX IF NOT EXISTS "leave_requests_employee_id_idx" ON "leave_requests"("employee_id");
CREATE INDEX IF NOT EXISTS "leave_requests_leave_type_id_idx" ON "leave_requests"("leave_type_id");
CREATE INDEX IF NOT EXISTS "password_reset_tokens_user_id_idx" ON "password_reset_tokens"("user_id");
CREATE INDEX IF NOT EXISTS "payroll_adjustments_employee_id_idx" ON "payroll_adjustments"("employee_id");
CREATE INDEX IF NOT EXISTS "payroll_adjustments_run_id_idx" ON "payroll_adjustments"("run_id");
CREATE INDEX IF NOT EXISTS "payslip_lines_payslip_id_idx" ON "payslip_lines"("payslip_id");
CREATE INDEX IF NOT EXISTS "policy_acks_employee_id_idx" ON "policy_acks"("employee_id");
CREATE INDEX IF NOT EXISTS "probation_actions_employee_id_idx" ON "probation_actions"("employee_id");
CREATE INDEX IF NOT EXISTS "profile_change_requests_employee_id_idx" ON "profile_change_requests"("employee_id");
CREATE INDEX IF NOT EXISTS "user_roles_role_id_idx" ON "user_roles"("role_id");
CREATE INDEX IF NOT EXISTS "documents_expiry_date_idx" ON "documents"("expiry_date");
CREATE INDEX IF NOT EXISTS "checklist_tasks_due_on_idx" ON "checklist_tasks"("due_on");
CREATE INDEX IF NOT EXISTS "notifications_created_at_idx" ON "notifications"("created_at");

-- AS-7: remembers the last approval reminder, so a worker restart neither repeats nor misses one.
ALTER TABLE "approval_requests" ADD COLUMN "last_reminded_at" TIMESTAMPTZ(6);
