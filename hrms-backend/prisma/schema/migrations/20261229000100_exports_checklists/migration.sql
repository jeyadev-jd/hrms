-- FR-DLD-006 background exports; FR-LTR-002 onboarding/exit checklists. Hand-reviewed: generated-column drops and default changes from the diff removed.
CREATE TABLE "export_files" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" BIGINT NOT NULL,
    "report" VARCHAR(60) NOT NULL,
    "format" VARCHAR(10) NOT NULL,
    "rows" INTEGER NOT NULL DEFAULT 0,
    "status" VARCHAR(20) NOT NULL DEFAULT 'queued',
    "storage_key" VARCHAR(300),
    "file_name" VARCHAR(200),
    "error" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ready_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "export_files_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "checklist_templates" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "kind" VARCHAR(20) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "owner_role" VARCHAR(20) NOT NULL,
    "due_days" INTEGER NOT NULL DEFAULT 0,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "checklist_templates_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "checklist_tasks" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "employee_id" BIGINT NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "owner_role" VARCHAR(20) NOT NULL,
    "due_on" DATE,
    "done_at" TIMESTAMPTZ(6),
    "done_by" BIGINT,
    "note" VARCHAR(500),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "checklist_tasks_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "export_files_public_id_key" ON "export_files"("public_id");
CREATE INDEX "export_files_user_id_created_at_idx" ON "export_files"("user_id", "created_at");
CREATE UNIQUE INDEX "checklist_templates_public_id_key" ON "checklist_templates"("public_id");
CREATE UNIQUE INDEX "checklist_tasks_public_id_key" ON "checklist_tasks"("public_id");
CREATE INDEX "checklist_tasks_employee_id_kind_idx" ON "checklist_tasks"("employee_id", "kind");
ALTER TABLE "export_files" ADD CONSTRAINT "export_files_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "checklist_tasks" ADD CONSTRAINT "checklist_tasks_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "export_files" ADD CONSTRAINT "export_files_status_chk" CHECK ("status" IN ('queued', 'ready', 'failed'));
ALTER TABLE "export_files" ADD CONSTRAINT "export_files_format_chk" CHECK ("format" IN ('xlsx', 'pdf'));
ALTER TABLE "checklist_templates" ADD CONSTRAINT "checklist_templates_kind_chk" CHECK ("kind" IN ('onboarding', 'exit'));
ALTER TABLE "checklist_templates" ADD CONSTRAINT "checklist_templates_owner_chk" CHECK ("owner_role" IN ('hr', 'it', 'manager', 'finance', 'employee'));
ALTER TABLE "checklist_tasks" ADD CONSTRAINT "checklist_tasks_kind_chk" CHECK ("kind" IN ('onboarding', 'exit'));
ALTER TABLE "checklist_tasks" ADD CONSTRAINT "checklist_tasks_owner_chk" CHECK ("owner_role" IN ('hr', 'it', 'manager', 'finance', 'employee'));

-- Default checklists (editable data).
INSERT INTO "checklist_templates" ("kind", "title", "owner_role", "due_days", "sort_order") VALUES
 ('onboarding', 'Offer letter signed and filed', 'hr', 0, 1),
 ('onboarding', 'ID and address proof verified', 'hr', 3, 2),
 ('onboarding', 'Bank account and tax details collected', 'employee', 3, 3),
 ('onboarding', 'Laptop and access card issued', 'it', 1, 4),
 ('onboarding', 'Email and system accounts created', 'it', 1, 5),
 ('onboarding', 'Welcome meeting and goals set', 'manager', 7, 6),
 ('onboarding', 'Mandatory training enrolled', 'hr', 7, 7),
 ('exit', 'Handover notes completed', 'employee', -3, 1),
 ('exit', 'Manager clearance', 'manager', -1, 2),
 ('exit', 'Assets returned (laptop, card, others)', 'it', 0, 3),
 ('exit', 'System access revoked', 'it', 0, 4),
 ('exit', 'Advances and dues cleared', 'finance', 0, 5),
 ('exit', 'Exit interview held', 'hr', 0, 6),
 ('exit', 'Experience letter issued', 'hr', 2, 7);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "export_files", "checklist_templates", "checklist_tasks" TO hrms_app;
    GRANT USAGE, SELECT ON SEQUENCE "export_files_id_seq", "checklist_templates_id_seq", "checklist_tasks_id_seq" TO hrms_app;
  END IF;
END $$;
