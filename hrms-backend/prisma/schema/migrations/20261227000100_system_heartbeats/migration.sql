-- Monitoring: each long-running component (worker, API instances) records a heartbeat; /health/details and the
-- watchdog read it to tell whether the worker is alive and when each maintenance task last ran or failed.
CREATE TABLE "system_heartbeats" (
    "component" VARCHAR(60) NOT NULL,
    "beat_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "info" JSONB NOT NULL DEFAULT '{}',
    CONSTRAINT "system_heartbeats_pkey" PRIMARY KEY ("component")
);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_app') THEN
    GRANT SELECT, INSERT, UPDATE ON "system_heartbeats" TO hrms_app;
  END IF;
END $$;
