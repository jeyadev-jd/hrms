-- FR-JUR-003: packs used by an entity before its current one. Forward only.
ALTER TABLE "legal_entities" ADD COLUMN "pack_history" JSONB NOT NULL DEFAULT '[]';
