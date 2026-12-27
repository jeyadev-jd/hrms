-- D-07: append-only logs expose public ids, never internal row numbers.
ALTER TABLE "audit_logs" ADD COLUMN "public_id" UUID NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE "attendance_events" ADD COLUMN "public_id" UUID NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX "attendance_events_public_id_key" ON "attendance_events" ("public_id");
