-- AS-1 / FR-AUD-003: the API and the worker connect as hrms_app, not as the owner of the tables.
-- hrms_app gets data rights only: no DDL, no TRUNCATE, and no change to append-only records.
-- The role stays NOLOGIN here; deploy/app-role.sh gives it a password, so no credential is stored in a migration.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_app') THEN
    CREATE ROLE hrms_app NOLOGIN;
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO hrms_app;

-- Tables that earlier migrations created without a grant.
GRANT SELECT, INSERT, UPDATE, DELETE ON "mfa_tickets", "tax_proofs" TO hrms_app;
GRANT SELECT, INSERT ON "rule_revisions" TO hrms_app;
GRANT SELECT ON "workflow_edges" TO hrms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO hrms_app;
-- Prisma's own table does not exist in the shadow database that `prisma migrate diff` / `dev` replays into.
DO $$ BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    REVOKE ALL ON "_prisma_migrations" FROM hrms_app;
  END IF;
END $$;

-- Audit rows are read and written through the parent table. A right on a partition would go around the parent's.
DO $$
DECLARE part regclass;
BEGIN
  FOR part IN SELECT inhrelid::regclass FROM pg_inherits WHERE inhparent = 'audit_logs'::regclass LOOP
    EXECUTE format('REVOKE ALL ON %s FROM hrms_app', part);
  END LOOP;
END $$;

-- Tables made by later migrations are usable by the application. Append-only ones must still REVOKE UPDATE, DELETE.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO hrms_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO hrms_app;

-- The worker creates next month's audit partition. That is DDL, so this one function runs with its owner's rights,
-- with a fixed search_path so a caller cannot substitute other objects.
CREATE OR REPLACE FUNCTION hrms_ensure_audit_partition(p_month date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  start_d date := date_trunc('month', p_month)::date;
  end_d   date := (date_trunc('month', p_month) + interval '1 month')::date;
  part    text := 'audit_logs_' || to_char(start_d, 'YYYY_MM');
BEGIN
  IF p_month < now() - interval '2 months' OR p_month > now() + interval '24 months' THEN
    RAISE EXCEPTION 'audit partition month out of range: %', p_month;
  END IF;
  IF to_regclass('public.' || part) IS NULL THEN
    EXECUTE format('CREATE TABLE public.%I PARTITION OF public.audit_logs FOR VALUES FROM (%L) TO (%L)', part, start_d, end_d);
    EXECUTE format('REVOKE ALL ON public.%I FROM hrms_app', part);
  END IF;
END $$;
REVOKE ALL ON FUNCTION hrms_ensure_audit_partition(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION hrms_ensure_audit_partition(date) TO hrms_app;
