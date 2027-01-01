-- JD-5 / FR-ATT-010. Existing locks have no provable owner and stay protected.
ALTER TABLE attendance_days ADD COLUMN payroll_lock_id BIGINT REFERENCES payroll_runs(id) ON DELETE RESTRICT;
CREATE INDEX attendance_days_payroll_lock_id_idx ON attendance_days (payroll_lock_id);
ALTER TABLE attendance_days ADD CONSTRAINT attendance_payroll_lock_requires_lock
  CHECK (payroll_lock_id IS NULL OR is_locked);
INSERT INTO workflow_edges (table_name, from_status, to_status)
VALUES ('payroll_runs', 'review', 'draft');
