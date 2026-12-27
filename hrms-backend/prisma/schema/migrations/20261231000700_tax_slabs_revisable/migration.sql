-- D-06: a tax year's slabs can change mid-year (budget amendments); TDS re-projects from the next run.
-- History is kept in rule_revisions, and each run stores its own rates snapshot, so the freeze is not needed here.
DROP TRIGGER IF EXISTS tax_slabs_used_guard ON "tax_slabs";
