-- FR-NOT-005: per-user opt-outs for non-critical email
ALTER TABLE "users" ADD COLUMN "notification_prefs" JSONB NOT NULL DEFAULT '{}';

-- FR-PRV-007 / CR-12: personal-data breach register
CREATE TABLE "breach_incidents" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "legal_entity_id" BIGINT,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT NOT NULL,
    "severity" VARCHAR(10) NOT NULL,
    "affected_count" INTEGER NOT NULL DEFAULT 0,
    "detected_at" TIMESTAMPTZ NOT NULL,
    "regulator_due_at" TIMESTAMPTZ NOT NULL,
    "regulator_notified_at" TIMESTAMPTZ,
    "subjects_notified_at" TIMESTAMPTZ,
    "status" VARCHAR(12) NOT NULL DEFAULT 'open',
    "closing_note" TEXT,
    "created_by" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    CONSTRAINT "breach_incidents_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "breach_incidents_severity_check" CHECK ("severity" IN ('low', 'medium', 'high')),
    CONSTRAINT "breach_incidents_status_check" CHECK ("status" IN ('open', 'notified', 'closed')),
    CONSTRAINT "breach_incidents_affected_check" CHECK ("affected_count" >= 0)
);
CREATE UNIQUE INDEX "breach_incidents_public_id_key" ON "breach_incidents"("public_id");
CREATE INDEX "breach_incidents_status_regulator_due_at_idx" ON "breach_incidents"("status", "regulator_due_at");
ALTER TABLE "breach_incidents" ADD CONSTRAINT "breach_incidents_legal_entity_id_fkey" FOREIGN KEY ("legal_entity_id") REFERENCES "legal_entities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_app') THEN
    GRANT SELECT, INSERT, UPDATE ON "breach_incidents" TO hrms_app;
    GRANT USAGE, SELECT ON SEQUENCE "breach_incidents_id_seq" TO hrms_app;
  END IF;
END $$;
