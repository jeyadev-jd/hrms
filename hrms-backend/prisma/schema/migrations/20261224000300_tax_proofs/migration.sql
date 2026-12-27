-- N-08: tax declaration proofs reuse documents (type tax_proof). Additive only.
ALTER TABLE "documents" ADD COLUMN "tax_declaration_id" BIGINT;
ALTER TABLE "documents" ADD COLUMN "meta" JSONB NOT NULL DEFAULT '{}';
CREATE INDEX "documents_tax_declaration_id_idx" ON "documents"("tax_declaration_id");
ALTER TABLE "documents" ADD CONSTRAINT "documents_tax_declaration_id_fkey"
  FOREIGN KEY ("tax_declaration_id") REFERENCES "tax_declarations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
