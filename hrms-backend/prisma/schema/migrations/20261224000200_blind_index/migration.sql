-- D-08: blind indexes (HMAC-SHA256, hex) for equality lookup and uniqueness on encrypted numbers.
-- Additive only. Existing rows are back-filled by scripts/rotate-field-keys.ts (needs the app keys).
ALTER TABLE "employees" ADD COLUMN "pan_bidx" CHAR(64);
ALTER TABLE "employees" ADD COLUMN "aadhaar_bidx" CHAR(64);
ALTER TABLE "bank_accounts" ADD COLUMN "account_bidx" CHAR(64);

CREATE UNIQUE INDEX "employees_pan_bidx_key" ON "employees"("pan_bidx");
CREATE UNIQUE INDEX "employees_aadhaar_bidx_key" ON "employees"("aadhaar_bidx");
CREATE INDEX "bank_accounts_account_bidx_idx" ON "bank_accounts"("account_bidx");
