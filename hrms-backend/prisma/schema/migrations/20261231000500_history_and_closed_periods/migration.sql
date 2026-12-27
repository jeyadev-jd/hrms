-- D-06: a row used by a finalised run is never edited; a change creates a new version.
-- 1. One append-only revision log for every rule a run reads (settings, statutory rates, PT slabs, tax slabs).
CREATE TABLE "rule_revisions" (
  "kind"       VARCHAR(30)  NOT NULL,
  "key"        VARCHAR(80)  NOT NULL,
  "version"    INTEGER      NOT NULL CHECK ("version" > 0),
  "value"      JSONB        NOT NULL,
  "valid_from" DATE,
  "changed_by" BIGINT       REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "rule_revisions_pkey" PRIMARY KEY ("kind", "key", "version")
);
CREATE TRIGGER rule_revisions_append_only BEFORE UPDATE OR DELETE ON "rule_revisions" FOR EACH ROW EXECUTE FUNCTION hrms_append_only();

-- Starting point: today's values become version 1.
INSERT INTO "rule_revisions" ("kind", "key", "version", "value", "valid_from", "changed_by")
  SELECT 'setting', s."key", 1, s."value", s."valid_from", s."updated_by" FROM "settings" s;
INSERT INTO "rule_revisions" ("kind", "key", "version", "value", "valid_from")
  SELECT 'statutory_rates', to_char(c."valid_from", 'YYYY-MM-DD'), 1, c."rates", c."valid_from" FROM "statutory_configs" c;
INSERT INTO "rule_revisions" ("kind", "key", "version", "value", "valid_from")
  SELECT 'tax_slabs', t."fy_start_year" || ':' || t."regime", 1, to_jsonb(t) - 'id', make_date(t."fy_start_year", 4, 1) FROM "tax_slabs" t;
INSERT INTO "rule_revisions" ("kind", "key", "version", "value", "valid_from")
  SELECT 'pt_slabs', p."state" || ':' || to_char(p."valid_from", 'YYYY-MM-DD'), 1, jsonb_agg(to_jsonb(p) - 'id' ORDER BY p."min_salary"), p."valid_from"
  FROM "pt_slabs" p GROUP BY p."state", p."valid_from";

-- 2. Months with a finalised or paid run are closed.
CREATE OR REPLACE FUNCTION hrms_month_closed(d DATE) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM "payroll_runs" r WHERE r."status" IN ('finalised', 'paid') AND r."period" = date_trunc('month', d)::date);
$$;
CREATE OR REPLACE FUNCTION hrms_employee_month_closed(emp BIGINT, d DATE) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM "payslips" p JOIN "payroll_runs" r ON r."id" = p."run_id"
                 WHERE p."employee_id" = emp AND r."status" IN ('finalised', 'paid') AND r."period" = date_trunc('month', d)::date);
$$;
CREATE OR REPLACE FUNCTION hrms_first_closed_month() RETURNS DATE LANGUAGE sql STABLE AS $$
  SELECT max(r."period") FROM "payroll_runs" r WHERE r."status" IN ('finalised', 'paid');
$$;

-- 3. Payroll inputs of a closed month cannot change (use an adjustment in an open month instead).
CREATE OR REPLACE FUNCTION hrms_guard_adjustment_period() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND hrms_employee_month_closed(OLD."employee_id", OLD."period") THEN
    RAISE EXCEPTION 'HRMS_PERIOD_CLOSED: payroll for this month is finalised' USING ERRCODE = '23514';
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND hrms_employee_month_closed(NEW."employee_id", NEW."period") THEN
    RAISE EXCEPTION 'HRMS_PERIOD_CLOSED: payroll for this month is finalised' USING ERRCODE = '23514';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER payroll_adjustments_closed_period BEFORE INSERT OR UPDATE OR DELETE ON "payroll_adjustments"
  FOR EACH ROW EXECUTE FUNCTION hrms_guard_adjustment_period();

-- 4. Rates already used by a closed month are frozen; add a row with a later valid_from instead.
CREATE OR REPLACE FUNCTION hrms_guard_used_rates() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE last_closed DATE := hrms_first_closed_month();
BEGIN
  IF last_closed IS NOT NULL AND OLD."valid_from" <= last_closed THEN
    RAISE EXCEPTION 'HRMS_PERIOD_CLOSED: these rates were used by a finalised payroll; add a new version with a later date' USING ERRCODE = '23514';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER statutory_configs_used_guard BEFORE UPDATE OR DELETE ON "statutory_configs" FOR EACH ROW EXECUTE FUNCTION hrms_guard_used_rates();
CREATE TRIGGER pt_slabs_used_guard BEFORE UPDATE OR DELETE ON "pt_slabs" FOR EACH ROW EXECUTE FUNCTION hrms_guard_used_rates();

CREATE OR REPLACE FUNCTION hrms_guard_used_tax_year() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE last_closed DATE := hrms_first_closed_month();
BEGIN
  IF last_closed IS NOT NULL AND make_date(OLD."fy_start_year", 4, 1) <= last_closed THEN
    RAISE EXCEPTION 'HRMS_PERIOD_CLOSED: this tax year already has a finalised payroll' USING ERRCODE = '23514';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER tax_slabs_used_guard BEFORE UPDATE OR DELETE ON "tax_slabs" FOR EACH ROW EXECUTE FUNCTION hrms_guard_used_tax_year();
