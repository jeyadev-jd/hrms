-- FR-CFG-003: company salary-component formulas. Additive only.
ALTER TYPE "ComponentCalc" ADD VALUE IF NOT EXISTS 'formula';
ALTER TABLE "salary_components" ADD COLUMN "formula" VARCHAR(200);
