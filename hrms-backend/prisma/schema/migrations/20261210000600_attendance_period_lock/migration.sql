-- FR-ATT-010: once a month's payroll is processed, no new attendance rows appear for it either.
CREATE OR REPLACE FUNCTION hrms_attendance_period_lock() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM payroll_runs WHERE period = date_trunc('month', NEW.date)::date AND status <> 'draft') THEN
    RETURN NULL; -- silently skipped; explicit corrections are refused by the API before reaching here
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER attendance_days_period_lock BEFORE INSERT ON "attendance_days"
  FOR EACH ROW EXECUTE FUNCTION hrms_attendance_period_lock();
