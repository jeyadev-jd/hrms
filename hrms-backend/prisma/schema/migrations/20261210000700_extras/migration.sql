-- CreateEnum
CREATE TYPE "ImportType" AS ENUM ('employees', 'leave_balances', 'salary_structures');

-- CreateEnum
CREATE TYPE "ImportStatus" AS ENUM ('queued', 'running', 'validated', 'completed', 'failed');

-- CreateEnum
CREATE TYPE "RequestStatus" AS ENUM ('pending', 'approved', 'rejected', 'cancelled');

-- CreateEnum
CREATE TYPE "ProbationOutcome" AS ENUM ('confirm', 'extend', 'end');

-- CreateEnum
CREATE TYPE "DataRequestType" AS ENUM ('export', 'erasure');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "RequestType" ADD VALUE 'overtime';
ALTER TYPE "RequestType" ADD VALUE 'comp_off';
ALTER TYPE "RequestType" ADD VALUE 'probation';

-- AlterTable
ALTER TABLE "approval_requests" ADD COLUMN     "comp_off_id" BIGINT,
ADD COLUMN     "overtime_id" BIGINT,
ADD COLUMN     "probation_action_id" BIGINT;

-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "deleted_at" TIMESTAMPTZ,
ADD COLUMN     "is_sensitive" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "reminder_at" TIMESTAMPTZ;

-- AlterTable

-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "anonymised_at" TIMESTAMPTZ;

-- AlterTable

-- AlterTable

-- CreateTable
CREATE TABLE "letter_templates" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "body" TEXT NOT NULL,
    "doc_type" VARCHAR(40) NOT NULL DEFAULT 'letter',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "letter_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "announcements" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "body" TEXT NOT NULL,
    "department_ids" BIGINT[],
    "published_by" BIGINT,
    "expires_at" DATE,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "announcements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "policies" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "version" INTEGER NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "body" TEXT NOT NULL,
    "published_by" BIGINT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "policy_acks" (
    "id" BIGSERIAL NOT NULL,
    "policy_id" BIGINT NOT NULL,
    "employee_id" BIGINT NOT NULL,
    "ack_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "policy_acks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_jobs" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "type" "ImportType" NOT NULL,
    "status" "ImportStatus" NOT NULL DEFAULT 'queued',
    "dry_run" BOOLEAN NOT NULL DEFAULT true,
    "file_name" VARCHAR(200) NOT NULL,
    "storage_key" TEXT NOT NULL,
    "total_rows" INTEGER NOT NULL DEFAULT 0,
    "ok_rows" INTEGER NOT NULL DEFAULT 0,
    "errors" JSONB NOT NULL DEFAULT '[]',
    "created_by" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ,

    CONSTRAINT "import_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "overtime_requests" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "employee_id" BIGINT NOT NULL,
    "date" DATE NOT NULL,
    "minutes" INTEGER NOT NULL,
    "approved_minutes" INTEGER,
    "reason" VARCHAR(500) NOT NULL,
    "status" "RequestStatus" NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "overtime_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comp_off_requests" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "employee_id" BIGINT NOT NULL,
    "work_date" DATE NOT NULL,
    "days" DECIMAL(3,1) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "status" "RequestStatus" NOT NULL DEFAULT 'pending',
    "expires_on" DATE,
    "lapsed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comp_off_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "probation_actions" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "employee_id" BIGINT NOT NULL,
    "outcome" "ProbationOutcome" NOT NULL,
    "new_end_date" DATE,
    "reason" VARCHAR(1000) NOT NULL,
    "status" "RequestStatus" NOT NULL DEFAULT 'pending',
    "created_by" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "probation_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consents" (
    "id" BIGSERIAL NOT NULL,
    "employee_id" BIGINT NOT NULL,
    "purpose" VARCHAR(40) NOT NULL,
    "granted" BOOLEAN NOT NULL,
    "notice_version" VARCHAR(20) NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_requests" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "employee_id" BIGINT NOT NULL,
    "type" "DataRequestType" NOT NULL,
    "reason" VARCHAR(1000),
    "status" "RequestStatus" NOT NULL DEFAULT 'pending',
    "decided_by" BIGINT,
    "decision_note" VARCHAR(1000),
    "completed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "data_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "letter_templates_public_id_key" ON "letter_templates"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "letter_templates_code_key" ON "letter_templates"("code");

-- CreateIndex
CREATE UNIQUE INDEX "announcements_public_id_key" ON "announcements"("public_id");

-- CreateIndex
CREATE INDEX "announcements_created_at_idx" ON "announcements"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "policies_public_id_key" ON "policies"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "policies_code_version_key" ON "policies"("code", "version");

-- CreateIndex
CREATE UNIQUE INDEX "policy_acks_policy_id_employee_id_key" ON "policy_acks"("policy_id", "employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "import_jobs_public_id_key" ON "import_jobs"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "overtime_requests_public_id_key" ON "overtime_requests"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "overtime_requests_employee_id_date_key" ON "overtime_requests"("employee_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "comp_off_requests_public_id_key" ON "comp_off_requests"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "comp_off_requests_employee_id_work_date_key" ON "comp_off_requests"("employee_id", "work_date");

-- CreateIndex
CREATE UNIQUE INDEX "probation_actions_public_id_key" ON "probation_actions"("public_id");

-- CreateIndex
CREATE INDEX "consents_employee_id_purpose_created_at_idx" ON "consents"("employee_id", "purpose", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "data_requests_public_id_key" ON "data_requests"("public_id");

-- AddForeignKey
ALTER TABLE "policy_acks" ADD CONSTRAINT "policy_acks_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "policies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policy_acks" ADD CONSTRAINT "policy_acks_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "overtime_requests" ADD CONSTRAINT "overtime_requests_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comp_off_requests" ADD CONSTRAINT "comp_off_requests_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "probation_actions" ADD CONSTRAINT "probation_actions_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consents" ADD CONSTRAINT "consents_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_overtime_id_fkey" FOREIGN KEY ("overtime_id") REFERENCES "overtime_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_comp_off_id_fkey" FOREIGN KEY ("comp_off_id") REFERENCES "comp_off_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_probation_action_id_fkey" FOREIGN KEY ("probation_action_id") REFERENCES "probation_actions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------- hand-written constraints ----------
ALTER TABLE "approval_requests" DROP CONSTRAINT "approval_requests_one_target_ck";
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_one_target_ck"
  CHECK (num_nonnulls("leave_request_id", "regularisation_id", "profile_change_id", "payroll_run_id", "reimbursement_id", "overtime_id", "comp_off_id", "probation_action_id") = 1);

ALTER TABLE "overtime_requests" ADD CONSTRAINT "overtime_minutes_ck" CHECK ("minutes" BETWEEN 1 AND 960 AND ("approved_minutes" IS NULL OR "approved_minutes" BETWEEN 0 AND "minutes"));
ALTER TABLE "comp_off_requests" ADD CONSTRAINT "comp_off_days_ck" CHECK ("days" IN (0.5, 1));
ALTER TABLE "probation_actions" ADD CONSTRAINT "probation_extend_ck" CHECK ("outcome" <> 'extend' OR "new_end_date" IS NOT NULL);
ALTER TABLE "documents" ADD CONSTRAINT "documents_size_ck" CHECK ("size" > 0 AND "size" <= 10485760);
ALTER TABLE "consents" ADD CONSTRAINT "consents_purpose_ck" CHECK ("purpose" IN ('geo_location', 'birthday_display', 'photo', 'marketing'));

-- Policy acknowledgements and consents are evidence: append-only.
CREATE OR REPLACE FUNCTION hrms_append_only() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'P0002'; END $$ LANGUAGE plpgsql;
CREATE TRIGGER policy_acks_append_only BEFORE UPDATE OR DELETE ON "policy_acks" FOR EACH ROW EXECUTE FUNCTION hrms_append_only();
CREATE TRIGGER consents_append_only BEFORE UPDATE OR DELETE ON "consents" FOR EACH ROW EXECUTE FUNCTION hrms_append_only();
CREATE TRIGGER policies_append_only BEFORE UPDATE OR DELETE ON "policies" FOR EACH ROW EXECUTE FUNCTION hrms_append_only();

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "letter_templates", "announcements", "import_jobs", "overtime_requests", "comp_off_requests", "probation_actions", "data_requests" TO hrms_app;
    GRANT SELECT, INSERT ON "policies", "policy_acks", "consents" TO hrms_app;
    GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO hrms_app;
  END IF;
END $$;
