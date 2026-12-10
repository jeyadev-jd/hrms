-- Split the payslip lock: one function per table (row types differ).
DROP TRIGGER IF EXISTS payslips_lock ON "payslips";
DROP TRIGGER IF EXISTS payslip_lines_lock ON "payslip_lines";
DROP FUNCTION IF EXISTS hrms_payslip_lock();

CREATE OR REPLACE FUNCTION hrms_payslip_lock() RETURNS trigger AS $$
DECLARE st "PayrollStatus";
BEGIN
  SELECT status INTO st FROM payroll_runs WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.run_id ELSE NEW.run_id END;
  IF st IN ('finalised', 'paid') THEN
    -- Only pdf_key may be filled in later; money and snapshot never change.
    IF TG_OP = 'UPDATE' AND NEW.net = OLD.net AND NEW.gross = OLD.gross AND NEW.deductions = OLD.deductions
       AND NEW.employer_cost = OLD.employer_cost AND NEW.snapshot = OLD.snapshot AND NEW.run_id = OLD.run_id AND NEW.employee_id = OLD.employee_id THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'payslip is locked' USING ERRCODE = 'P0002';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION hrms_payslip_line_lock() RETURNS trigger AS $$
DECLARE st "PayrollStatus";
BEGIN
  SELECT r.status INTO st FROM payslips p JOIN payroll_runs r ON r.id = p.run_id
  WHERE p.id = CASE WHEN TG_OP = 'DELETE' THEN OLD.payslip_id ELSE NEW.payslip_id END;
  IF st IN ('finalised', 'paid') THEN RAISE EXCEPTION 'payslip is locked' USING ERRCODE = 'P0002'; END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER payslips_lock BEFORE INSERT OR UPDATE OR DELETE ON "payslips" FOR EACH ROW EXECUTE FUNCTION hrms_payslip_lock();
CREATE TRIGGER payslip_lines_lock BEFORE INSERT OR UPDATE OR DELETE ON "payslip_lines" FOR EACH ROW EXECUTE FUNCTION hrms_payslip_line_lock();
