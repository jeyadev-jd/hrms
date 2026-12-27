-- FR-APR-005 delegation, N-02 separation requests, S-04 pinned approval steps. Additive only.

CREATE TABLE "separation_requests" (
  "id" BIGSERIAL NOT NULL,
  "public_id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "employee_id" BIGINT NOT NULL,
  "last_working_date" DATE NOT NULL,
  "reason" VARCHAR(1000) NOT NULL,
  "status" "RequestStatus" NOT NULL DEFAULT 'pending',
  "created_by" BIGINT NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "separation_requests_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "separation_requests_public_id_key" ON "separation_requests"("public_id");
CREATE INDEX "separation_requests_employee_id_status_idx" ON "separation_requests"("employee_id", "status");
ALTER TABLE "separation_requests" ADD CONSTRAINT "separation_requests_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- One open resignation per employee.
CREATE UNIQUE INDEX "separation_requests_one_pending" ON "separation_requests"("employee_id") WHERE "status" = 'pending';

CREATE TABLE "approval_delegations" (
  "id" BIGSERIAL NOT NULL,
  "public_id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "from_user_id" BIGINT NOT NULL,
  "to_user_id" BIGINT NOT NULL,
  "starts_on" DATE NOT NULL,
  "ends_on" DATE NOT NULL,
  "request_types" "RequestType"[] NOT NULL DEFAULT ARRAY[]::"RequestType"[],
  "reason" VARCHAR(500) NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revoked_at" TIMESTAMPTZ,
  CONSTRAINT "approval_delegations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "approval_delegations_range_ck" CHECK ("ends_on" >= "starts_on" AND "ends_on" - "starts_on" <= 366),
  CONSTRAINT "approval_delegations_not_self_ck" CHECK ("from_user_id" <> "to_user_id")
);
CREATE UNIQUE INDEX "approval_delegations_public_id_key" ON "approval_delegations"("public_id");
CREATE INDEX "approval_delegations_from_user_id_starts_on_ends_on_idx" ON "approval_delegations"("from_user_id", "starts_on", "ends_on");
ALTER TABLE "approval_delegations" ADD CONSTRAINT "approval_delegations_from_user_id_fkey" FOREIGN KEY ("from_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "approval_delegations" ADD CONSTRAINT "approval_delegations_to_user_id_fkey" FOREIGN KEY ("to_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "approval_requests" ADD COLUMN "separation_request_id" BIGINT;
ALTER TABLE "approval_requests" ADD COLUMN "steps_snapshot" JSONB;
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_separation_request_id_fkey" FOREIGN KEY ("separation_request_id") REFERENCES "separation_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------- hand-written constraints ----------
ALTER TABLE "approval_requests" DROP CONSTRAINT "approval_requests_one_target_ck";
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_one_target_ck"
  CHECK (num_nonnulls("leave_request_id", "regularisation_id", "profile_change_id", "payroll_run_id", "reimbursement_id", "overtime_id", "comp_off_id", "probation_action_id", "separation_request_id") = 1);

-- Same grants as the other tables for the app role.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "separation_requests", "approval_delegations" TO hrms_app;
    GRANT USAGE, SELECT ON SEQUENCE "separation_requests_id_seq", "approval_delegations_id_seq" TO hrms_app;
  END IF;
END $$;
