-- FR-CLM-001 / review CR-07: claim tax recorded per pack (GST, VAT ...). Existing rows are GST. Forward only.
ALTER TABLE "reimbursement_claims" ADD COLUMN "tax_kind" VARCHAR(10) NOT NULL DEFAULT 'gst',
ADD COLUMN "vendor_tax_id" VARCHAR(20),
ADD COLUMN "tax_lines" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN "currency" VARCHAR(3) NOT NULL DEFAULT 'INR';
UPDATE "reimbursement_claims" SET "vendor_tax_id" = "vendor_gstin" WHERE "vendor_gstin" IS NOT NULL AND "vendor_tax_id" IS NULL;
