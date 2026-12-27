-- D-07: every editable resource carries a version; a stale version returns 409.
-- The trigger bumps the version on any real change, so writes that skip the API check still move it on.
CREATE OR REPLACE FUNCTION hrms_bump_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.version = OLD.version AND (to_jsonb(NEW) - 'version') IS DISTINCT FROM (to_jsonb(OLD) - 'version') THEN
    NEW.version := OLD.version + 1;
  END IF;
  RETURN NEW;
END $$;
ALTER TABLE "anomaly_rules" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0);
CREATE TRIGGER "anomaly_rules_bump_version" BEFORE UPDATE ON "anomaly_rules" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
ALTER TABLE "attendance_anomalies" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0);
CREATE TRIGGER "attendance_anomalies_bump_version" BEFORE UPDATE ON "attendance_anomalies" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
ALTER TABLE "approval_flows" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0);
CREATE TRIGGER "approval_flows_bump_version" BEFORE UPDATE ON "approval_flows" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
ALTER TABLE "attendance_days" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0);
CREATE TRIGGER "attendance_days_bump_version" BEFORE UPDATE ON "attendance_days" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
ALTER TABLE "checklist_templates" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0);
CREATE TRIGGER "checklist_templates_bump_version" BEFORE UPDATE ON "checklist_templates" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
ALTER TABLE "letter_templates" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0);
CREATE TRIGGER "letter_templates_bump_version" BEFORE UPDATE ON "letter_templates" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
ALTER TABLE "leave_types" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0);
CREATE TRIGGER "leave_types_bump_version" BEFORE UPDATE ON "leave_types" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
ALTER TABLE "legal_entities" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0);
CREATE TRIGGER "legal_entities_bump_version" BEFORE UPDATE ON "legal_entities" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
ALTER TABLE "departments" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0);
CREATE TRIGGER "departments_bump_version" BEFORE UPDATE ON "departments" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
ALTER TABLE "designations" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0);
CREATE TRIGGER "designations_bump_version" BEFORE UPDATE ON "designations" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
ALTER TABLE "locations" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0);
CREATE TRIGGER "locations_bump_version" BEFORE UPDATE ON "locations" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
ALTER TABLE "salary_components" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0);
CREATE TRIGGER "salary_components_bump_version" BEFORE UPDATE ON "salary_components" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
ALTER TABLE "notification_templates" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0);
CREATE TRIGGER "notification_templates_bump_version" BEFORE UPDATE ON "notification_templates" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
ALTER TABLE "settings" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0);
CREATE TRIGGER "settings_bump_version" BEFORE UPDATE ON "settings" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
ALTER TABLE "breach_incidents" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0);
CREATE TRIGGER "breach_incidents_bump_version" BEFORE UPDATE ON "breach_incidents" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
ALTER TABLE "job_openings" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0);
CREATE TRIGGER "job_openings_bump_version" BEFORE UPDATE ON "job_openings" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
ALTER TABLE "employee_addresses" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0);
CREATE TRIGGER "employee_addresses_bump_version" BEFORE UPDATE ON "employee_addresses" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
ALTER TABLE "emergency_contacts" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0);
CREATE TRIGGER "emergency_contacts_bump_version" BEFORE UPDATE ON "emergency_contacts" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
ALTER TABLE "bank_accounts" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0);
CREATE TRIGGER "bank_accounts_bump_version" BEFORE UPDATE ON "bank_accounts" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
ALTER TABLE "roles" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0);
CREATE TRIGGER "roles_bump_version" BEFORE UPDATE ON "roles" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
