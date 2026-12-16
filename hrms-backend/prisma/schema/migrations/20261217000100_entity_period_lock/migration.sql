-- FR-ATT-010 with legal entities: a processed regular run locks attendance only for its own entity's employees.
-- Forward only; replaces the function body, keeps the trigger.
CREATE OR REPLACE FUNCTION hrms_employee_entity(emp BIGINT) RETURNS BIGINT AS $$
  SELECT COALESCE(e.legal_entity_id, l.legal_entity_id, (SELECT id FROM legal_entities WHERE is_active ORDER BY id LIMIT 1))
    FROM employees e LEFT JOIN locations l ON l.id = e.location_id WHERE e.id = emp
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION hrms_attendance_period_lock() RETURNS trigger AS $$
DECLARE ent BIGINT := hrms_employee_entity(NEW.employee_id);
        def BIGINT := (SELECT id FROM legal_entities WHERE is_active ORDER BY id LIMIT 1);
BEGIN
  IF EXISTS (SELECT 1 FROM payroll_runs
              WHERE period = date_trunc('month', NEW.date)::date AND kind = 'regular' AND status <> 'draft'
                AND (legal_entity_id = ent OR (legal_entity_id IS NULL AND ent = def))) THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
