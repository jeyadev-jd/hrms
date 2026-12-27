-- S-03: allowed status moves are data; a trigger refuses any other move (e.g. paid back to draft).
CREATE TABLE "workflow_edges" (
  "table_name" VARCHAR(60) NOT NULL,
  "from_status" VARCHAR(30) NOT NULL,
  "to_status" VARCHAR(30) NOT NULL,
  CONSTRAINT "workflow_edges_pkey" PRIMARY KEY ("table_name", "from_status", "to_status")
);

INSERT INTO "workflow_edges" ("table_name", "from_status", "to_status") VALUES
  ('leave_requests', 'draft', 'pending'),
  ('leave_requests', 'draft', 'cancelled'),
  ('leave_requests', 'pending', 'approved'),
  ('leave_requests', 'pending', 'rejected'),
  ('leave_requests', 'pending', 'cancelled'),
  ('leave_requests', 'approved', 'cancel_requested'),
  ('leave_requests', 'approved', 'cancelled'),
  ('leave_requests', 'cancel_requested', 'cancelled'),
  ('leave_requests', 'cancel_requested', 'approved'),
  ('approval_requests', 'pending', 'approved'),
  ('approval_requests', 'pending', 'rejected'),
  ('approval_requests', 'pending', 'cancelled'),
  ('reimbursement_claims', 'pending', 'approved'),
  ('reimbursement_claims', 'pending', 'rejected'),
  ('reimbursement_claims', 'pending', 'cancelled'),
  ('reimbursement_claims', 'approved', 'paid'),
  ('reimbursement_claims', 'approved', 'cancelled'),
  ('tax_declarations', 'draft', 'submitted'),
  ('tax_declarations', 'submitted', 'approved'),
  ('tax_declarations', 'submitted', 'rejected'),
  ('tax_declarations', 'submitted', 'draft'),
  ('tax_declarations', 'rejected', 'submitted'),
  ('tax_declarations', 'rejected', 'draft'),
  ('tax_declarations', 'approved', 'submitted'),
  ('tax_declarations', 'approved', 'draft'),
  ('payroll_runs', 'draft', 'processing'),
  ('payroll_runs', 'processing', 'review'),
  ('payroll_runs', 'processing', 'draft'),
  ('payroll_runs', 'review', 'processing'),
  ('payroll_runs', 'review', 'finalised'),
  ('payroll_runs', 'finalised', 'paid'),
  ('import_jobs', 'queued', 'running'),
  ('import_jobs', 'queued', 'failed'),
  ('import_jobs', 'running', 'validated'),
  ('import_jobs', 'running', 'completed'),
  ('import_jobs', 'running', 'failed'),
  ('import_jobs', 'validated', 'queued'),
  ('import_jobs', 'failed', 'queued'),
  ('overtime_requests', 'pending', 'approved'),
  ('overtime_requests', 'pending', 'rejected'),
  ('overtime_requests', 'pending', 'cancelled'),
  ('overtime_requests', 'rejected', 'pending'),
  ('overtime_requests', 'cancelled', 'pending'),
  ('overtime_requests', 'approved', 'cancelled'),
  ('comp_off_requests', 'pending', 'approved'),
  ('comp_off_requests', 'pending', 'rejected'),
  ('comp_off_requests', 'pending', 'cancelled'),
  ('comp_off_requests', 'rejected', 'pending'),
  ('comp_off_requests', 'cancelled', 'pending'),
  ('comp_off_requests', 'approved', 'cancelled'),
  ('probation_actions', 'pending', 'approved'),
  ('probation_actions', 'pending', 'rejected'),
  ('probation_actions', 'pending', 'cancelled'),
  ('probation_actions', 'rejected', 'pending'),
  ('probation_actions', 'cancelled', 'pending'),
  ('probation_actions', 'approved', 'cancelled'),
  ('data_requests', 'pending', 'approved'),
  ('data_requests', 'pending', 'rejected'),
  ('data_requests', 'pending', 'cancelled'),
  ('data_requests', 'rejected', 'pending'),
  ('data_requests', 'cancelled', 'pending'),
  ('data_requests', 'approved', 'cancelled'),
  ('separation_requests', 'pending', 'approved'),
  ('separation_requests', 'pending', 'rejected'),
  ('separation_requests', 'pending', 'cancelled'),
  ('separation_requests', 'rejected', 'pending'),
  ('separation_requests', 'cancelled', 'pending'),
  ('separation_requests', 'approved', 'cancelled');

CREATE OR REPLACE FUNCTION hrms_check_workflow_edge() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status"::text IS DISTINCT FROM OLD."status"::text AND NOT EXISTS (
    SELECT 1 FROM "workflow_edges" e WHERE e."table_name" = TG_TABLE_NAME AND e."from_status" = OLD."status"::text AND e."to_status" = NEW."status"::text
  ) THEN
    RAISE EXCEPTION 'HRMS_BAD_TRANSITION: % cannot move from % to %', TG_TABLE_NAME, OLD."status", NEW."status" USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER leave_requests_workflow_guard BEFORE UPDATE OF "status" ON "leave_requests" FOR EACH ROW EXECUTE FUNCTION hrms_check_workflow_edge();
CREATE TRIGGER approval_requests_workflow_guard BEFORE UPDATE OF "status" ON "approval_requests" FOR EACH ROW EXECUTE FUNCTION hrms_check_workflow_edge();
CREATE TRIGGER reimbursement_claims_workflow_guard BEFORE UPDATE OF "status" ON "reimbursement_claims" FOR EACH ROW EXECUTE FUNCTION hrms_check_workflow_edge();
CREATE TRIGGER tax_declarations_workflow_guard BEFORE UPDATE OF "status" ON "tax_declarations" FOR EACH ROW EXECUTE FUNCTION hrms_check_workflow_edge();
CREATE TRIGGER payroll_runs_workflow_guard BEFORE UPDATE OF "status" ON "payroll_runs" FOR EACH ROW EXECUTE FUNCTION hrms_check_workflow_edge();
CREATE TRIGGER import_jobs_workflow_guard BEFORE UPDATE OF "status" ON "import_jobs" FOR EACH ROW EXECUTE FUNCTION hrms_check_workflow_edge();
CREATE TRIGGER overtime_requests_workflow_guard BEFORE UPDATE OF "status" ON "overtime_requests" FOR EACH ROW EXECUTE FUNCTION hrms_check_workflow_edge();
CREATE TRIGGER comp_off_requests_workflow_guard BEFORE UPDATE OF "status" ON "comp_off_requests" FOR EACH ROW EXECUTE FUNCTION hrms_check_workflow_edge();
CREATE TRIGGER probation_actions_workflow_guard BEFORE UPDATE OF "status" ON "probation_actions" FOR EACH ROW EXECUTE FUNCTION hrms_check_workflow_edge();
CREATE TRIGGER data_requests_workflow_guard BEFORE UPDATE OF "status" ON "data_requests" FOR EACH ROW EXECUTE FUNCTION hrms_check_workflow_edge();
CREATE TRIGGER separation_requests_workflow_guard BEFORE UPDATE OF "status" ON "separation_requests" FOR EACH ROW EXECUTE FUNCTION hrms_check_workflow_edge();
