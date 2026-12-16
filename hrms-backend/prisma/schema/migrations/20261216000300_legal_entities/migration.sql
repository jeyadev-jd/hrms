-- Review CR-02 / FR-JUR-001..003: legal entities, each running one jurisdiction pack. Forward only.

-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "legal_entity_id" BIGINT,
ADD COLUMN     "nationality" VARCHAR(2);

-- AlterTable
ALTER TABLE "locations" ADD COLUMN     "legal_entity_id" BIGINT,
ADD COLUMN     "zone" VARCHAR(40);

-- AlterTable
ALTER TABLE "payroll_runs" ADD COLUMN     "currency" VARCHAR(3) NOT NULL DEFAULT 'INR',
ADD COLUMN     "legal_entity_id" BIGINT;

-- AlterTable
ALTER TABLE "payslips" ADD COLUMN     "currency" VARCHAR(3) NOT NULL DEFAULT 'INR';

-- CreateTable
CREATE TABLE "legal_entities" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "country" VARCHAR(2) NOT NULL,
    "pack_code" VARCHAR(20) NOT NULL,
    "pack_from" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "currency" VARCHAR(3) NOT NULL,
    "locale" VARCHAR(20) NOT NULL DEFAULT 'en-IN',
    "time_zone" VARCHAR(60) NOT NULL DEFAULT 'Asia/Kolkata',
    "weekend_days" INTEGER[] DEFAULT ARRAY[0]::INTEGER[],
    "registrations" JSONB NOT NULL DEFAULT '{}',
    "calculator_choices" JSONB NOT NULL DEFAULT '{}',
    "settings" JSONB NOT NULL DEFAULT '{}',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_entities_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "legal_entities_public_id_key" ON "legal_entities"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "legal_entities_code_key" ON "legal_entities"("code");

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_legal_entity_id_fkey" FOREIGN KEY ("legal_entity_id") REFERENCES "legal_entities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "locations" ADD CONSTRAINT "locations_legal_entity_id_fkey" FOREIGN KEY ("legal_entity_id") REFERENCES "legal_entities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_legal_entity_id_fkey" FOREIGN KEY ("legal_entity_id") REFERENCES "legal_entities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- One default entity so existing data keeps working. Employees, locations and runs with no entity belong to it
-- (resolved in code), so finalised payroll rows are never touched.
INSERT INTO legal_entities (public_id, code, name, country, pack_code, currency, locale, time_zone, weekend_days, registrations)
SELECT gen_random_uuid(), 'DEFAULT', COALESCE((SELECT value->>'name' FROM settings WHERE key = 'company.profile'), 'Company'),
       'IN', 'IN', 'INR', 'en-IN', 'Asia/Kolkata', ARRAY[0],
       COALESCE((SELECT jsonb_build_object('gstin', value->>'gstin') FROM settings WHERE key = 'company.gst'), '{}'::jsonb)
WHERE NOT EXISTS (SELECT 1 FROM legal_entities);
UPDATE locations SET legal_entity_id = (SELECT id FROM legal_entities WHERE code = 'DEFAULT') WHERE legal_entity_id IS NULL;

-- A regular run is unique per entity and month (was: per month).
DROP INDEX IF EXISTS "payroll_runs_regular_period_key";
CREATE UNIQUE INDEX "payroll_runs_regular_entity_period_key" ON "payroll_runs"(COALESCE("legal_entity_id", 0), "period") WHERE "kind" = 'regular';

ALTER TABLE legal_entities ADD CONSTRAINT legal_entities_country_ck CHECK (country ~ '^[A-Z]{2}$');
ALTER TABLE legal_entities ADD CONSTRAINT legal_entities_currency_ck CHECK (currency ~ '^[A-Z]{3}$');
ALTER TABLE employees ADD CONSTRAINT employees_nationality_ck CHECK (nationality IS NULL OR nationality ~ '^[A-Z]{2}$');

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "legal_entities" TO hrms_app;
    GRANT USAGE, SELECT ON SEQUENCE "legal_entities_id_seq" TO hrms_app;
  END IF;
END $$;
