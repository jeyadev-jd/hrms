-- NK-1 / FR-ATT-010. A work date can belong to this month's run or the next.
-- Older runs have no recorded cutoff. Use the configured policy for those runs,
-- defaulting to calendar months. Explicit attendance row locks remain in force.
CREATE FUNCTION hrms_attendance_locked(emp bigint, work_day date)
RETURNS boolean LANGUAGE sql STABLE AS $$
  WITH bounds AS (
    SELECT date_trunc('month', work_day::timestamp)::date AS month_start,
           hrms_employee_entity(emp) AS entity_id,
           (SELECT id FROM legal_entities WHERE is_active ORDER BY id LIMIT 1) AS default_id
  ), candidates AS (
    SELECT r.period, b.month_start,
           COALESCE((r.rates_snapshot->>'attendanceCutoffDay')::int,
                    (SELECT (value->>'attendanceCutoffDay')::int FROM settings WHERE key = 'payroll.policy'),
                    0) AS cutoff
      FROM payroll_runs r CROSS JOIN bounds b
     WHERE r.kind = 'regular' AND r.status <> 'draft'
       AND r.period IN (b.month_start, (b.month_start + interval '1 month')::date)
       AND (r.legal_entity_id = b.entity_id OR (r.legal_entity_id IS NULL AND b.entity_id = b.default_id))
  )
  SELECT EXISTS (
    SELECT 1 FROM candidates
     WHERE CASE WHEN period = month_start THEN cutoff = 0 OR extract(day FROM work_day) <= cutoff
                ELSE cutoff > 0 AND extract(day FROM work_day) > cutoff END
  )
$$;

CREATE OR REPLACE FUNCTION hrms_attendance_period_lock() RETURNS trigger AS $$
BEGIN
  IF hrms_attendance_locked(NEW.employee_id, NEW.date) THEN RETURN NULL; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
