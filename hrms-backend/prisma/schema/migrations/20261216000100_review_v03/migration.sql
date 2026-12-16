-- HRMS SRS v0.3 review (15 Dec 2026): CR-06, CR-07, CR-09, CR-11. Forward-only; nothing is dropped except
-- the full unique index on payroll_runs.period, replaced by a partial one.

-- CreateEnum
CREATE TYPE "PayrollRunKind" AS ENUM ('regular', 'off_cycle');

-- CreateEnum
CREATE TYPE "DeclarationStatus" AS ENUM ('draft', 'submitted', 'approved', 'rejected');

-- CR-06: period stays unique for regular runs only; off-cycle runs share the month.
DROP INDEX "payroll_runs_period_key";

-- AlterTable
ALTER TABLE "payroll_runs" ADD COLUMN     "due_date" DATE,
ADD COLUMN     "employee_ids" BIGINT[] DEFAULT ARRAY[]::BIGINT[],
ADD COLUMN     "kind" "PayrollRunKind" NOT NULL DEFAULT 'regular',
ADD COLUMN     "reason" VARCHAR(40);

-- AlterTable
ALTER TABLE "reimbursement_claims" ADD COLUMN     "buyer_gstin" VARCHAR(15),
ADD COLUMN     "itc_decided_by" BIGINT,
ADD COLUMN     "itc_reason" VARCHAR(200),
ADD COLUMN     "supply_kind" VARCHAR(20) NOT NULL DEFAULT 'service';

-- CreateTable
CREATE TABLE "tax_declarations" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "employee_id" BIGINT NOT NULL,
    "tax_year" SMALLINT NOT NULL,
    "regime" "TaxRegimeType" NOT NULL DEFAULT 'new',
    "prev_employer_income" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "prev_employer_tds" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "rent_paid_annual" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "metro_city" BOOLEAN NOT NULL DEFAULT false,
    "sections" JSONB NOT NULL DEFAULT '{}',
    "status" "DeclarationStatus" NOT NULL DEFAULT 'draft',
    "review_note" TEXT,
    "reviewed_by" BIGINT,
    "reviewed_at" TIMESTAMPTZ,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "tax_declarations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tax_declarations_public_id_key" ON "tax_declarations"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "tax_declarations_employee_id_tax_year_key" ON "tax_declarations"("employee_id", "tax_year");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_runs_regular_period_key" ON "payroll_runs"("period") WHERE "kind" = 'regular';

-- CreateIndex
CREATE INDEX "payroll_runs_period_idx" ON "payroll_runs"("period");

-- AddForeignKey
ALTER TABLE "tax_declarations" ADD CONSTRAINT "tax_declarations_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_off_cycle_ck"
  CHECK ("kind" = 'regular' OR (cardinality("employee_ids") > 0 AND "reason" IS NOT NULL));

-- Attendance locks only when the regular run for the month leaves draft; an off-cycle settlement must not
-- freeze everyone else's attendance.
CREATE OR REPLACE FUNCTION hrms_attendance_period_lock() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM payroll_runs WHERE period = date_trunc('month', NEW.date)::date AND kind = 'regular' AND status <> 'draft') THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

-- CR-09 / D12-D13: the seeded Auditor role loses pay, claim and document access and needs 2-step sign-in.
-- Only the system role is touched; custom roles are left to the client.
DELETE FROM role_permissions rp USING roles r, permissions p
 WHERE rp.role_id = r.id AND rp.permission_id = p.id AND r.name = 'Auditor' AND r.is_system
   AND p.resource IN ('payroll_config', 'salary_structures', 'payroll_runs', 'payslips', 'reimbursements', 'documents');
UPDATE roles SET requires_mfa = true, description = 'Internal / external auditor (read-only, no pay data)' WHERE name = 'Auditor' AND is_system;

-- D-table 4.2a: payroll.lwf was saved as {"rules": []}, which switched LWF off. Drop that empty row so the
-- seeded defaults apply again; a client that really wants no LWF sets {"rules": [], "disabled": true}.
DELETE FROM settings WHERE key = 'payroll.lwf' AND value = '{"rules": []}'::jsonb;

-- D29: a missing punch no longer becomes loss of pay by default; only an explicit saved choice keeps it.
-- (No data change: the code default changes. Recorded here for the audit trail of the review.)

-- Grants for the app role (insert/select-only audit role is unchanged).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "tax_declarations" TO hrms_app;
    GRANT USAGE, SELECT ON SEQUENCE "tax_declarations_id_seq" TO hrms_app;
  END IF;
END $$;
