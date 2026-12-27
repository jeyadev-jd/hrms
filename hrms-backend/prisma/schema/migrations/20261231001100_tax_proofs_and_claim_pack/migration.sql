-- Tax proofs as rows (section, amount, which submission they belong to) instead of JSON on the document.
ALTER TABLE "tax_declarations" ADD COLUMN "submission_no" INTEGER NOT NULL DEFAULT 0 CHECK ("submission_no" >= 0);
UPDATE "tax_declarations" SET "submission_no" = 1 WHERE "status" <> 'draft';

CREATE TABLE "tax_proofs" (
  "id"                 BIGSERIAL PRIMARY KEY,
  "tax_declaration_id" BIGINT        NOT NULL REFERENCES "tax_declarations"("id") ON DELETE RESTRICT,
  "document_id"        BIGINT        NOT NULL UNIQUE REFERENCES "documents"("id") ON DELETE RESTRICT,
  "section"            VARCHAR(20)   NOT NULL,
  "amount"             DECIMAL(14,2) NOT NULL CHECK ("amount" >= 0),
  "submission_no"      INTEGER       NOT NULL DEFAULT 0 CHECK ("submission_no" >= 0),
  "created_at"         TIMESTAMPTZ   NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "tax_proofs_declaration_idx" ON "tax_proofs" ("tax_declaration_id", "section");

INSERT INTO "tax_proofs" ("tax_declaration_id", "document_id", "section", "amount", "submission_no", "created_at")
  SELECT d."tax_declaration_id", d."id", COALESCE(d."meta"->>'section', 'UNKNOWN'), COALESCE((d."meta"->>'amount')::numeric, 0), t."submission_no", d."created_at"
  FROM "documents" d JOIN "tax_declarations" t ON t."id" = d."tax_declaration_id"
  WHERE d."type" = 'tax_proof';

-- FR-CLM-001: a claim records the pack (and its version) that judged its tax, and when finance decided the credit.
ALTER TABLE "reimbursement_claims"
  ADD COLUMN "pack_code" VARCHAR(30),
  ADD COLUMN "pack_version" VARCHAR(20),
  ADD COLUMN "itc_decided_at" TIMESTAMPTZ;
UPDATE "reimbursement_claims" SET "itc_decided_at" = "created_at" WHERE "itc_decided_by" IS NOT NULL;
