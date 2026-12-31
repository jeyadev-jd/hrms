-- NK-8 / FR-VAL-008. Existing bump function respects explicit increments.
ALTER TABLE "shifts" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0);
CREATE TRIGGER "employees_bump_version" BEFORE UPDATE ON "employees" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
CREATE TRIGGER "leave_balances_bump_version" BEFORE UPDATE ON "leave_balances" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
CREATE TRIGGER "tax_declarations_bump_version" BEFORE UPDATE ON "tax_declarations" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
CREATE TRIGGER "assets_bump_version" BEFORE UPDATE ON "assets" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
CREATE TRIGGER "performance_reviews_bump_version" BEFORE UPDATE ON "performance_reviews" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
CREATE TRIGGER "applications_bump_version" BEFORE UPDATE ON "applications" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
CREATE TRIGGER "shifts_bump_version" BEFORE UPDATE ON "shifts" FOR EACH ROW EXECUTE FUNCTION hrms_bump_version();
