-- Hand-written physical design (SRS 11.14 - 11.16). Prisma cannot express these.

-- Statement timeout (FR-VAL-009)
DO $$ BEGIN
  EXECUTE format('ALTER DATABASE %I SET statement_timeout = %L', current_database(), '10s');
END $$;

-- ---------- audit_logs: monthly range partitions, append-only ----------
DROP TABLE "audit_logs";
CREATE TABLE "audit_logs" (
  "id" BIGSERIAL NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "actor_id" BIGINT,
  "role" VARCHAR(200),
  "action" VARCHAR(40) NOT NULL,
  "module" VARCHAR(40) NOT NULL,
  "entity_id" VARCHAR(64),
  "old_value" JSONB,
  "new_value" JSONB,
  "ip" TEXT,
  "user_agent" TEXT,
  "request_id" TEXT,
  "result" "AuditResult" NOT NULL DEFAULT 'success',
  CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id", "created_at")
) PARTITION BY RANGE ("created_at");
CREATE INDEX "audit_logs_module_entity_id_idx" ON "audit_logs"("module", "entity_id");
CREATE INDEX "audit_logs_actor_id_created_at_idx" ON "audit_logs"("actor_id", "created_at");
CREATE TABLE "audit_logs_default" PARTITION OF "audit_logs" DEFAULT;

CREATE OR REPLACE FUNCTION hrms_ensure_audit_partition(p_month date) RETURNS void AS $$
DECLARE
  start_d date := date_trunc('month', p_month)::date;
  end_d   date := (date_trunc('month', p_month) + interval '1 month')::date;
  part    text := 'audit_logs_' || to_char(start_d, 'YYYY_MM');
BEGIN
  IF to_regclass(part) IS NULL THEN
    EXECUTE format('CREATE TABLE %I PARTITION OF audit_logs FOR VALUES FROM (%L) TO (%L)', part, start_d, end_d);
  END IF;
END $$ LANGUAGE plpgsql;

SELECT hrms_ensure_audit_partition((date_trunc('month', now()) + make_interval(months => m))::date)
FROM generate_series(-1, 12) AS m;

CREATE OR REPLACE FUNCTION hrms_block_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'P0001';
END $$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION hrms_block_mutation();
CREATE TRIGGER leave_ledger_append_only BEFORE UPDATE OR DELETE ON "leave_ledger"
  FOR EACH ROW EXECUTE FUNCTION hrms_block_mutation();

-- Least-privilege template role for production (FR-AUD-003). Grant it to the app login.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_app') THEN
    CREATE ROLE hrms_app NOLOGIN;
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO hrms_app;
REVOKE UPDATE, DELETE ON "audit_logs", "leave_ledger" FROM hrms_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO hrms_app;

-- ---------- shifts: no overlapping assignment ----------
ALTER TABLE "employee_shifts"
  ADD CONSTRAINT "employee_shifts_dates_ck" CHECK ("effective_to" IS NULL OR "effective_to" >= "effective_from"),
  ADD COLUMN "valid_during" daterange GENERATED ALWAYS AS (daterange("effective_from", "effective_to", '[]')) STORED,
  ADD CONSTRAINT "employee_shifts_no_overlap" EXCLUDE USING gist ("employee_id" WITH =, "valid_during" WITH &&);

-- ---------- leave: no overlap among live requests ----------
ALTER TABLE "leave_requests"
  ADD CONSTRAINT "leave_requests_dates_ck" CHECK ("end_date" >= "start_date"),
  ADD CONSTRAINT "leave_requests_days_ck" CHECK ("total_days" >= 0.5 AND "total_days" <= 365),
  ADD CONSTRAINT "leave_requests_half_day_ck" CHECK (NOT "is_half_day" OR "start_date" = "end_date"),
  ADD COLUMN "period" daterange GENERATED ALWAYS AS (daterange("start_date", "end_date", '[]')) STORED,
  ADD CONSTRAINT "leave_requests_no_overlap" EXCLUDE USING gist ("employee_id" WITH =, "period" WITH &&)
    WHERE ("status" IN ('pending', 'approved', 'cancel_requested'));

ALTER TABLE "leave_balances"
  ADD CONSTRAINT "leave_balances_nonneg_ck" CHECK ("used" >= 0 AND "pending" >= 0);

-- ---------- approvals: exactly one typed FK ----------
ALTER TABLE "approval_requests"
  ADD CONSTRAINT "approval_requests_one_target_ck"
  CHECK (num_nonnulls("leave_request_id", "regularisation_id", "profile_change_id", "payroll_run_id") = 1);

-- ---------- misc checks / indexes ----------
ALTER TABLE "weekly_off_rules"
  ADD CONSTRAINT "weekly_off_rules_target_ck" CHECK (num_nonnulls("location_id", "shift_id") >= 1),
  ADD CONSTRAINT "weekly_off_rules_weekday_ck" CHECK ("weekday" BETWEEN 0 AND 6),
  ADD CONSTRAINT "weekly_off_rules_wom_ck" CHECK ("week_of_month" IS NULL OR "week_of_month" BETWEEN 1 AND 5);
ALTER TABLE "locations"
  ADD CONSTRAINT "locations_radius_ck" CHECK ("geo_radius_m" IS NULL OR "geo_radius_m" > 0);

CREATE INDEX "sessions_active_user_idx" ON "sessions"("user_id") WHERE "revoked_at" IS NULL;
CREATE INDEX "notifications_unread_idx" ON "notifications"("user_id") WHERE "read_at" IS NULL;
CREATE INDEX "employees_name_trgm_idx" ON "employees"
  USING gin ((coalesce("first_name", '') || ' ' || coalesce("last_name", '') || ' ' || "employee_code") gin_trgm_ops);

-- ---------- attendance lock ----------
CREATE OR REPLACE FUNCTION hrms_attendance_lock() RETURNS trigger AS $$
BEGIN
  IF OLD.is_locked AND (TG_OP = 'DELETE' OR NEW.is_locked) THEN
    RAISE EXCEPTION 'attendance day % is locked', OLD.date USING ERRCODE = 'P0002';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$ LANGUAGE plpgsql;
CREATE TRIGGER attendance_days_lock BEFORE UPDATE OR DELETE ON "attendance_days"
  FOR EACH ROW EXECUTE FUNCTION hrms_attendance_lock();

-- ---------- hierarchy guards ----------
CREATE OR REPLACE FUNCTION hrms_dept_cycle_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.parent_id IS NOT NULL AND EXISTS (
    WITH RECURSIVE up AS (
      SELECT id, parent_id FROM departments WHERE id = NEW.parent_id
      UNION ALL
      SELECT d.id, d.parent_id FROM departments d JOIN up ON d.id = up.parent_id
    ) SELECT 1 FROM up WHERE id = NEW.id
  ) THEN
    RAISE EXCEPTION 'department hierarchy cycle' USING ERRCODE = 'P0003';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER departments_cycle BEFORE INSERT OR UPDATE OF parent_id ON "departments"
  FOR EACH ROW EXECUTE FUNCTION hrms_dept_cycle_guard();

CREATE OR REPLACE FUNCTION hrms_manager_cycle_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.manager_id IS NOT NULL AND EXISTS (
    WITH RECURSIVE up AS (
      SELECT id, manager_id FROM employees WHERE id = NEW.manager_id
      UNION ALL
      SELECT e.id, e.manager_id FROM employees e JOIN up ON e.id = up.manager_id
    ) SELECT 1 FROM up WHERE id = NEW.id
  ) THEN
    RAISE EXCEPTION 'manager chain cycle' USING ERRCODE = 'P0003';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER employees_manager_cycle BEFORE INSERT OR UPDATE OF manager_id ON "employees"
  FOR EACH ROW EXECUTE FUNCTION hrms_manager_cycle_guard();
