-- C-06: import replies carry totals and when the data was written; commit may skip invalid rows.
ALTER TABLE "import_jobs"
  ADD COLUMN "committed_at" TIMESTAMPTZ,
  ADD COLUMN "skip_invalid" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN "skipped_rows" INTEGER NOT NULL DEFAULT 0 CHECK ("skipped_rows" >= 0);
-- Re-check of a failed commit goes back to a dry run.
INSERT INTO "workflow_edges" ("table_name", "from_status", "to_status") VALUES ('import_jobs', 'completed', 'queued') ON CONFLICT DO NOTHING;
