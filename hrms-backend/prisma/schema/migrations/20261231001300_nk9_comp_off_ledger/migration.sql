-- NK-9 / FR-OTC-003. Historical ledger entries are append-only.
ALTER TABLE "leave_ledger" ADD COLUMN "comp_off_id" BIGINT
  REFERENCES "comp_off_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "leave_ledger_comp_off_id_idx" ON "leave_ledger"("comp_off_id");
