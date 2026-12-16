-- FR-JUR-002: pack-defined, non-secret employee identifiers (UAE WPS person id etc.). Forward only.
ALTER TABLE "employees" ADD COLUMN "statutory_ids" JSONB NOT NULL DEFAULT '{}';
