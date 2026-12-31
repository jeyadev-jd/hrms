-- HP-6 / FR-AUTH-005: the last accepted one-time-code step, so a code cannot be used twice.
ALTER TABLE "users" ADD COLUMN "mfa_last_step" INTEGER;

-- HP-5 / FR-AUTH-012: a session opened through single sign-on does not need a new local password.
ALTER TABLE "sessions" ADD COLUMN "password_change_exempt" BOOLEAN NOT NULL DEFAULT false;

-- HP-2: reset and invite links used to be stored in the job payload. Replace them with a job that holds no secret:
-- the worker creates the link when it sends the email. This also cleans jobs that are done or failed.
UPDATE "jobs"
   SET "name" = 'auth.link',
       "payload" = jsonb_build_object('userId', "payload"->>'userId',
                                      'kind', CASE WHEN "payload"->>'subject' = 'Your HRMS account' THEN 'invite' ELSE 'reset' END)
 WHERE "name" = 'email.send' AND "payload" ? 'sensitive';

-- HP-3 / FR-PRV-003: what a payslip snapshot looks like once its employee has been erased. Pay figures stay.
CREATE OR REPLACE FUNCTION hrms_erased_snapshot(p_snapshot jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN jsonb_typeof(p_snapshot->'employee') = 'object' THEN
    jsonb_set(p_snapshot, '{employee}',
      ((p_snapshot->'employee') - ARRAY['uan', 'esiNumber', 'pan', 'joiningDate'])
      || '{"name": "Erased", "bank": null, "statutoryIds": {}}'::jsonb)
    ELSE p_snapshot END
$$;
GRANT EXECUTE ON FUNCTION hrms_erased_snapshot(jsonb) TO hrms_app;

-- The payslip lock stays. One more change is allowed on a locked payslip: removing the identity of an employee whose
-- record has been anonymised, and nothing else in the row's pay data.
CREATE OR REPLACE FUNCTION hrms_payslip_lock() RETURNS trigger AS $$
DECLARE st "PayrollStatus";
BEGIN
  SELECT status INTO st FROM payroll_runs WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.run_id ELSE NEW.run_id END;
  IF st IN ('finalised', 'paid') THEN
    -- Only pdf_key may be filled in later; money and snapshot never change.
    IF TG_OP = 'UPDATE' AND NEW.net = OLD.net AND NEW.gross = OLD.gross AND NEW.deductions = OLD.deductions
       AND NEW.employer_cost = OLD.employer_cost AND NEW.run_id = OLD.run_id AND NEW.employee_id = OLD.employee_id
       AND (NEW.snapshot = OLD.snapshot
            OR (NEW.snapshot = hrms_erased_snapshot(OLD.snapshot)
                AND EXISTS (SELECT 1 FROM employees e WHERE e.id = OLD.employee_id AND e.anonymised_at IS NOT NULL))) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'payslip is locked' USING ERRCODE = 'P0002';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$ LANGUAGE plpgsql;
