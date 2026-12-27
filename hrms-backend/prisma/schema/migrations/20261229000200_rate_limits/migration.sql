-- NFR-SCL-001: shared rate-limit counters so several API instances enforce one limit (RATE_LIMIT_STORE=postgres).
-- Not a Prisma model: written only with raw SQL by src/lib/rate-store.ts. Rows are short-lived counters.
CREATE TABLE "rate_limit_hits" (
  "key"      VARCHAR(200) PRIMARY KEY,
  "hits"     INTEGER NOT NULL,
  "reset_at" TIMESTAMPTZ(6) NOT NULL
);
CREATE INDEX "rate_limit_hits_reset_idx" ON "rate_limit_hits" ("reset_at");
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "rate_limit_hits" TO hrms_app;
  END IF;
END $$;
