-- CreateEnum
CREATE TYPE "ComponentKind" AS ENUM ('earning', 'deduction');

-- CreateEnum
CREATE TYPE "ComponentCalc" AS ENUM ('fixed', 'percent_of_basic', 'balance');

-- CreateEnum
CREATE TYPE "TaxRegimeType" AS ENUM ('old', 'new');

-- CreateEnum
CREATE TYPE "PayrollStatus" AS ENUM ('draft', 'processing', 'review', 'finalised', 'paid');

-- CreateEnum
CREATE TYPE "ClaimStatus" AS ENUM ('pending', 'approved', 'rejected', 'cancelled', 'paid');

-- AlterEnum
ALTER TYPE "RequestType" ADD VALUE 'reimbursement';

-- AlterTable
ALTER TABLE "approval_requests" ADD COLUMN     "reimbursement_id" BIGINT;

-- AlterTable

-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "esi_number" VARCHAR(17),
ADD COLUMN     "uan" VARCHAR(12);

-- AlterTable

-- CreateTable
CREATE TABLE "salary_components" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "kind" "ComponentKind" NOT NULL,
    "calc" "ComponentCalc" NOT NULL DEFAULT 'fixed',
    "percent" DECIMAL(5,2),
    "is_taxable" BOOLEAN NOT NULL DEFAULT true,
    "is_pf_wage" BOOLEAN NOT NULL DEFAULT false,
    "is_esi_wage" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "salary_components_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "salary_structures" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "employee_id" BIGINT NOT NULL,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "ctc_annual" DECIMAL(12,2) NOT NULL,
    "tax_regime" "TaxRegimeType" NOT NULL DEFAULT 'new',
    "pf_applicable" BOOLEAN NOT NULL DEFAULT true,
    "esi_applicable" BOOLEAN NOT NULL DEFAULT true,
    "pt_applicable" BOOLEAN NOT NULL DEFAULT true,
    "declared_deductions" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "created_by" BIGINT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "salary_structures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "salary_structure_lines" (
    "id" BIGSERIAL NOT NULL,
    "structure_id" BIGINT NOT NULL,
    "component_id" BIGINT NOT NULL,
    "monthly_amount" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "salary_structure_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "statutory_configs" (
    "id" BIGSERIAL NOT NULL,
    "valid_from" DATE NOT NULL,
    "rates" JSONB NOT NULL,
    "notes" TEXT,

    CONSTRAINT "statutory_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pt_slabs" (
    "id" BIGSERIAL NOT NULL,
    "state" VARCHAR(60) NOT NULL,
    "min_salary" DECIMAL(12,2) NOT NULL,
    "max_salary" DECIMAL(12,2),
    "amount" DECIMAL(12,2) NOT NULL,
    "month" SMALLINT,
    "gender" VARCHAR(20),
    "valid_from" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pt_slabs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tax_slabs" (
    "id" BIGSERIAL NOT NULL,
    "fy_start_year" SMALLINT NOT NULL,
    "regime" "TaxRegimeType" NOT NULL,
    "standard_deduction" DECIMAL(12,2) NOT NULL,
    "rebate_limit" DECIMAL(14,2) NOT NULL,
    "rebate_max" DECIMAL(12,2) NOT NULL,
    "cess_rate" DECIMAL(5,4) NOT NULL,
    "slabs" JSONB NOT NULL,

    CONSTRAINT "tax_slabs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_runs" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "period" DATE NOT NULL,
    "status" "PayrollStatus" NOT NULL DEFAULT 'draft',
    "rates_snapshot" JSONB,
    "totals" JSONB,
    "processed_by" BIGINT,
    "processed_at" TIMESTAMPTZ,
    "finalised_by" BIGINT,
    "finalised_at" TIMESTAMPTZ,
    "paid_at" TIMESTAMPTZ,
    "payment_ref" VARCHAR(100),
    "created_by" BIGINT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payslips" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "run_id" BIGINT NOT NULL,
    "employee_id" BIGINT NOT NULL,
    "calendar_days" SMALLINT NOT NULL,
    "payable_days" DECIMAL(5,2) NOT NULL,
    "lop_days" DECIMAL(5,2) NOT NULL,
    "gross" DECIMAL(12,2) NOT NULL,
    "deductions" DECIMAL(12,2) NOT NULL,
    "net" DECIMAL(12,2) NOT NULL,
    "employer_cost" DECIMAL(12,2) NOT NULL,
    "snapshot" JSONB NOT NULL,
    "pdf_key" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payslips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payslip_lines" (
    "id" BIGSERIAL NOT NULL,
    "payslip_id" BIGINT NOT NULL,
    "component_code" VARCHAR(20) NOT NULL,
    "component_name" VARCHAR(80) NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "payslip_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_adjustments" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "employee_id" BIGINT NOT NULL,
    "period" DATE NOT NULL,
    "run_id" BIGINT,
    "component_id" BIGINT,
    "code" VARCHAR(20) NOT NULL,
    "label" VARCHAR(120) NOT NULL,
    "kind" "ComponentKind" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "is_taxable" BOOLEAN NOT NULL DEFAULT true,
    "reason" TEXT NOT NULL,
    "reimbursement_id" BIGINT,
    "created_by" BIGINT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reimbursement_claims" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "employee_id" BIGINT NOT NULL,
    "category" VARCHAR(40) NOT NULL,
    "bill_number" VARCHAR(40) NOT NULL,
    "bill_date" DATE NOT NULL,
    "vendor_name" VARCHAR(200) NOT NULL,
    "vendor_gstin" VARCHAR(15),
    "place_of_supply" VARCHAR(2),
    "hsn_sac" VARCHAR(8),
    "taxable_value" DECIMAL(12,2) NOT NULL,
    "gst_rate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "tax_type" VARCHAR(20) NOT NULL,
    "cgst" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "sgst" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "igst" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(12,2) NOT NULL,
    "itc_eligible" BOOLEAN NOT NULL DEFAULT false,
    "description" TEXT,
    "status" "ClaimStatus" NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reimbursement_claims_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "salary_components_public_id_key" ON "salary_components"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "salary_components_code_key" ON "salary_components"("code");

-- CreateIndex
CREATE UNIQUE INDEX "salary_structures_public_id_key" ON "salary_structures"("public_id");

-- CreateIndex
CREATE INDEX "salary_structures_employee_id_idx" ON "salary_structures"("employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "salary_structure_lines_structure_id_component_id_key" ON "salary_structure_lines"("structure_id", "component_id");

-- CreateIndex
CREATE UNIQUE INDEX "statutory_configs_valid_from_key" ON "statutory_configs"("valid_from");

-- CreateIndex
CREATE INDEX "pt_slabs_state_idx" ON "pt_slabs"("state");

-- CreateIndex
CREATE UNIQUE INDEX "tax_slabs_fy_start_year_regime_key" ON "tax_slabs"("fy_start_year", "regime");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_runs_public_id_key" ON "payroll_runs"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_runs_period_key" ON "payroll_runs"("period");

-- CreateIndex
CREATE UNIQUE INDEX "payslips_public_id_key" ON "payslips"("public_id");

-- CreateIndex
CREATE INDEX "payslips_employee_id_idx" ON "payslips"("employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "payslips_run_id_employee_id_key" ON "payslips"("run_id", "employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_adjustments_public_id_key" ON "payroll_adjustments"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_adjustments_reimbursement_id_key" ON "payroll_adjustments"("reimbursement_id");

-- CreateIndex
CREATE INDEX "payroll_adjustments_period_employee_id_idx" ON "payroll_adjustments"("period", "employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "reimbursement_claims_public_id_key" ON "reimbursement_claims"("public_id");

-- CreateIndex
CREATE INDEX "reimbursement_claims_employee_id_status_idx" ON "reimbursement_claims"("employee_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "employees_uan_key" ON "employees"("uan");

-- CreateIndex
CREATE UNIQUE INDEX "employees_esi_number_key" ON "employees"("esi_number");

-- AddForeignKey
ALTER TABLE "salary_structures" ADD CONSTRAINT "salary_structures_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_structure_lines" ADD CONSTRAINT "salary_structure_lines_structure_id_fkey" FOREIGN KEY ("structure_id") REFERENCES "salary_structures"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_structure_lines" ADD CONSTRAINT "salary_structure_lines_component_id_fkey" FOREIGN KEY ("component_id") REFERENCES "salary_components"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "payroll_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_payslip_id_fkey" FOREIGN KEY ("payslip_id") REFERENCES "payslips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "payroll_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_component_id_fkey" FOREIGN KEY ("component_id") REFERENCES "salary_components"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_reimbursement_id_fkey" FOREIGN KEY ("reimbursement_id") REFERENCES "reimbursement_claims"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reimbursement_claims" ADD CONSTRAINT "reimbursement_claims_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_reimbursement_id_fkey" FOREIGN KEY ("reimbursement_id") REFERENCES "reimbursement_claims"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ================= hand-written (SRS 11.12 / 11.14 / 11.16) =================
ALTER TABLE "approval_requests" DROP CONSTRAINT "approval_requests_one_target_ck";
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_one_target_ck"
  CHECK (num_nonnulls("leave_request_id", "regularisation_id", "profile_change_id", "payroll_run_id", "reimbursement_id") = 1);

-- One active salary structure at a time.
ALTER TABLE "salary_structures"
  ADD CONSTRAINT "salary_structures_dates_ck" CHECK ("effective_to" IS NULL OR "effective_to" >= "effective_from"),
  ADD CONSTRAINT "salary_structures_ctc_ck" CHECK ("ctc_annual" >= 0 AND "ctc_annual" <= 999999999.99),
  ADD COLUMN "valid_during" daterange GENERATED ALWAYS AS (daterange("effective_from", "effective_to", '[]')) STORED,
  ADD CONSTRAINT "salary_structures_no_overlap" EXCLUDE USING gist ("employee_id" WITH =, "valid_during" WITH &&);

ALTER TABLE "salary_structure_lines" ADD CONSTRAINT "salary_structure_lines_amount_ck" CHECK ("monthly_amount" >= 0);
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_period_ck" CHECK (extract(day from "period") = 1);
ALTER TABLE "payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_amount_ck" CHECK ("amount" > 0 AND "amount" <= 9999999999.99);
ALTER TABLE "reimbursement_claims"
  ADD CONSTRAINT "reimbursement_claims_gstin_ck" CHECK ("vendor_gstin" IS NULL OR "vendor_gstin" ~ '^[0-9]{2}[A-Z0-9]{10}[0-9A-Z]Z[0-9A-Z]$'),
  ADD CONSTRAINT "reimbursement_claims_amount_ck" CHECK ("taxable_value" >= 0 AND "total" >= 0),
  ADD CONSTRAINT "reimbursement_claims_rate_ck" CHECK ("gst_rate" IN (0, 0.25, 3, 5, 12, 18, 28, 40));

-- Finalised payroll is immutable (FR-PAY-007). Only the Finalised -> Paid transition is allowed.
CREATE OR REPLACE FUNCTION hrms_payroll_run_lock() RETURNS trigger AS $$
BEGIN
  IF OLD.status IN ('finalised', 'paid') THEN
    IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'payroll run is locked' USING ERRCODE = 'P0002'; END IF;
    IF NOT (OLD.status = 'finalised' AND NEW.status = 'paid'
            AND NEW.period = OLD.period AND NEW.totals IS NOT DISTINCT FROM OLD.totals
            AND NEW.rates_snapshot IS NOT DISTINCT FROM OLD.rates_snapshot) THEN
      RAISE EXCEPTION 'payroll run is locked' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$ LANGUAGE plpgsql;
CREATE TRIGGER payroll_runs_lock BEFORE UPDATE OR DELETE ON "payroll_runs"
  FOR EACH ROW EXECUTE FUNCTION hrms_payroll_run_lock();

CREATE OR REPLACE FUNCTION hrms_payslip_lock() RETURNS trigger AS $$
DECLARE st "PayrollStatus";
BEGIN
  IF TG_TABLE_NAME = 'payslips' THEN
    SELECT status INTO st FROM payroll_runs WHERE id = COALESCE(NEW.run_id, OLD.run_id);
  ELSE
    SELECT r.status INTO st FROM payslips p JOIN payroll_runs r ON r.id = p.run_id WHERE p.id = COALESCE(NEW.payslip_id, OLD.payslip_id);
  END IF;
  -- pdf_key may be filled in after finalisation (PDF is rendered by the worker).
  IF st IN ('finalised', 'paid') AND NOT (TG_TABLE_NAME = 'payslips' AND TG_OP = 'UPDATE'
      AND NEW.net = OLD.net AND NEW.gross = OLD.gross AND NEW.deductions = OLD.deductions AND NEW.snapshot = OLD.snapshot) THEN
    RAISE EXCEPTION 'payslip is locked' USING ERRCODE = 'P0002';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$ LANGUAGE plpgsql;
CREATE TRIGGER payslips_lock BEFORE INSERT OR UPDATE OR DELETE ON "payslips"
  FOR EACH ROW EXECUTE FUNCTION hrms_payslip_lock();
CREATE TRIGGER payslip_lines_lock BEFORE INSERT OR UPDATE OR DELETE ON "payslip_lines"
  FOR EACH ROW EXECUTE FUNCTION hrms_payslip_lock();

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO hrms_app;
REVOKE UPDATE, DELETE ON "audit_logs", "leave_ledger" FROM hrms_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO hrms_app;
