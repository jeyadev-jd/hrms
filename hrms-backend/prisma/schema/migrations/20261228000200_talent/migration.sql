-- FR-LTR-001/003/005/006: recruitment, performance, assets, training (forward only).

CREATE TABLE "assets" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "category" VARCHAR(40) NOT NULL,
    "serial_no" VARCHAR(100),
    "status" VARCHAR(12) NOT NULL DEFAULT 'in_stock',
    "notes" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "assets_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "asset_assignments" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "asset_id" BIGINT NOT NULL,
    "employee_id" BIGINT NOT NULL,
    "assigned_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "returned_at" TIMESTAMPTZ,
    "condition" VARCHAR(200),
    "assigned_by" BIGINT NOT NULL,

    CONSTRAINT "asset_assignments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "training_programs" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "provider" VARCHAR(200),
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "mandatory" BOOLEAN NOT NULL DEFAULT false,
    "certificate_valid_months" INTEGER,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "training_programs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "training_enrollments" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "program_id" BIGINT NOT NULL,
    "employee_id" BIGINT NOT NULL,
    "status" VARCHAR(12) NOT NULL DEFAULT 'enrolled',
    "completed_on" DATE,
    "certificate_expires" DATE,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "training_enrollments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "performance_cycles" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'draft',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "performance_cycles_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "performance_reviews" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "cycle_id" BIGINT NOT NULL,
    "employee_id" BIGINT NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'self',
    "self_comment" TEXT,
    "self_rating" INTEGER,
    "manager_comment" TEXT,
    "manager_rating" INTEGER,
    "final_rating" INTEGER,
    "outcome" VARCHAR(20),
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "performance_reviews_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "performance_goals" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "review_id" BIGINT NOT NULL,
    "title" VARCHAR(300) NOT NULL,
    "kpi" VARCHAR(300),
    "weight" INTEGER NOT NULL DEFAULT 0,
    "self_score" INTEGER,
    "manager_score" INTEGER,

    CONSTRAINT "performance_goals_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "job_openings" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "department_id" BIGINT,
    "location_id" BIGINT,
    "openings" INTEGER NOT NULL DEFAULT 1,
    "description" TEXT,
    "status" VARCHAR(10) NOT NULL DEFAULT 'open',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_openings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "candidates" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "email" CITEXT NOT NULL,
    "phone" VARCHAR(20),
    "source" VARCHAR(40),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "candidates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "applications" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "opening_id" BIGINT NOT NULL,
    "candidate_id" BIGINT NOT NULL,
    "stage" VARCHAR(12) NOT NULL DEFAULT 'applied',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "applications_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "interviews" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "application_id" BIGINT NOT NULL,
    "scheduled_at" TIMESTAMPTZ NOT NULL,
    "interviewer_id" BIGINT NOT NULL,
    "result" VARCHAR(10),
    "feedback" TEXT,

    CONSTRAINT "interviews_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "offers" (
    "id" BIGSERIAL NOT NULL,
    "public_id" UUID NOT NULL,
    "application_id" BIGINT NOT NULL,
    "annual_ctc" DECIMAL(14,2) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "joining_date" DATE NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'made',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "offers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "assets_public_id_key" ON "assets"("public_id");

CREATE UNIQUE INDEX "assets_code_key" ON "assets"("code");

CREATE INDEX "assets_status_idx" ON "assets"("status");

CREATE UNIQUE INDEX "asset_assignments_public_id_key" ON "asset_assignments"("public_id");

CREATE INDEX "asset_assignments_employee_id_idx" ON "asset_assignments"("employee_id");

CREATE INDEX "asset_assignments_asset_id_idx" ON "asset_assignments"("asset_id");

CREATE UNIQUE INDEX "training_programs_public_id_key" ON "training_programs"("public_id");

CREATE UNIQUE INDEX "training_enrollments_public_id_key" ON "training_enrollments"("public_id");

CREATE INDEX "training_enrollments_employee_id_idx" ON "training_enrollments"("employee_id");

CREATE UNIQUE INDEX "training_enrollments_program_id_employee_id_key" ON "training_enrollments"("program_id", "employee_id");

CREATE UNIQUE INDEX "performance_cycles_public_id_key" ON "performance_cycles"("public_id");

CREATE UNIQUE INDEX "performance_reviews_public_id_key" ON "performance_reviews"("public_id");

CREATE INDEX "performance_reviews_employee_id_idx" ON "performance_reviews"("employee_id");

CREATE UNIQUE INDEX "performance_reviews_cycle_id_employee_id_key" ON "performance_reviews"("cycle_id", "employee_id");

CREATE UNIQUE INDEX "performance_goals_public_id_key" ON "performance_goals"("public_id");

CREATE INDEX "performance_goals_review_id_idx" ON "performance_goals"("review_id");

CREATE UNIQUE INDEX "job_openings_public_id_key" ON "job_openings"("public_id");

CREATE UNIQUE INDEX "candidates_public_id_key" ON "candidates"("public_id");

CREATE UNIQUE INDEX "candidates_email_key" ON "candidates"("email");

CREATE UNIQUE INDEX "applications_public_id_key" ON "applications"("public_id");

CREATE UNIQUE INDEX "applications_opening_id_candidate_id_key" ON "applications"("opening_id", "candidate_id");

CREATE UNIQUE INDEX "interviews_public_id_key" ON "interviews"("public_id");

CREATE INDEX "interviews_interviewer_id_scheduled_at_idx" ON "interviews"("interviewer_id", "scheduled_at");

CREATE UNIQUE INDEX "offers_public_id_key" ON "offers"("public_id");

CREATE UNIQUE INDEX "offers_application_id_key" ON "offers"("application_id");

ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "training_enrollments" ADD CONSTRAINT "training_enrollments_program_id_fkey" FOREIGN KEY ("program_id") REFERENCES "training_programs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "training_enrollments" ADD CONSTRAINT "training_enrollments_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "performance_reviews" ADD CONSTRAINT "performance_reviews_cycle_id_fkey" FOREIGN KEY ("cycle_id") REFERENCES "performance_cycles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "performance_reviews" ADD CONSTRAINT "performance_reviews_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "performance_goals" ADD CONSTRAINT "performance_goals_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "performance_reviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "job_openings" ADD CONSTRAINT "job_openings_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "job_openings" ADD CONSTRAINT "job_openings_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "applications" ADD CONSTRAINT "applications_opening_id_fkey" FOREIGN KEY ("opening_id") REFERENCES "job_openings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "applications" ADD CONSTRAINT "applications_candidate_id_fkey" FOREIGN KEY ("candidate_id") REFERENCES "candidates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "interviews" ADD CONSTRAINT "interviews_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "interviews" ADD CONSTRAINT "interviews_interviewer_id_fkey" FOREIGN KEY ("interviewer_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "offers" ADD CONSTRAINT "offers_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Allowed values (FR-LTR-001/003/005/006)
ALTER TABLE assets ADD CONSTRAINT assets_status_ck CHECK (status IN ('in_stock', 'assigned', 'repair', 'retired'));
ALTER TABLE training_enrollments ADD CONSTRAINT training_enrollments_status_ck CHECK (status IN ('enrolled', 'completed', 'cancelled'));
ALTER TABLE training_programs ADD CONSTRAINT training_programs_dates_ck CHECK (ends_on >= starts_on);
ALTER TABLE performance_cycles ADD CONSTRAINT performance_cycles_status_ck CHECK (status IN ('draft', 'open', 'closed'));
ALTER TABLE performance_cycles ADD CONSTRAINT performance_cycles_dates_ck CHECK (ends_on >= starts_on);
ALTER TABLE performance_reviews ADD CONSTRAINT performance_reviews_status_ck CHECK (status IN ('self', 'manager', 'hr', 'closed'));
ALTER TABLE performance_reviews ADD CONSTRAINT performance_reviews_ratings_ck CHECK (
  (self_rating IS NULL OR self_rating BETWEEN 1 AND 5) AND (manager_rating IS NULL OR manager_rating BETWEEN 1 AND 5) AND (final_rating IS NULL OR final_rating BETWEEN 1 AND 5));
ALTER TABLE performance_goals ADD CONSTRAINT performance_goals_weight_ck CHECK (weight BETWEEN 0 AND 100
  AND (self_score IS NULL OR self_score BETWEEN 1 AND 5) AND (manager_score IS NULL OR manager_score BETWEEN 1 AND 5));
ALTER TABLE job_openings ADD CONSTRAINT job_openings_status_ck CHECK (status IN ('open', 'on_hold', 'closed'));
ALTER TABLE job_openings ADD CONSTRAINT job_openings_openings_ck CHECK (openings >= 1);
ALTER TABLE applications ADD CONSTRAINT applications_stage_ck CHECK (stage IN ('applied', 'screening', 'interview', 'offer', 'hired', 'rejected', 'withdrawn'));
ALTER TABLE interviews ADD CONSTRAINT interviews_result_ck CHECK (result IS NULL OR result IN ('pass', 'fail', 'hold'));
ALTER TABLE offers ADD CONSTRAINT offers_status_ck CHECK (status IN ('made', 'accepted', 'declined', 'withdrawn'));
ALTER TABLE offers ADD CONSTRAINT offers_ctc_ck CHECK (annual_ctc > 0 AND currency ~ '^[A-Z]{3}$');
-- One person holds an asset at a time.
CREATE UNIQUE INDEX asset_assignments_one_open ON asset_assignments (asset_id) WHERE returned_at IS NULL;

-- Permissions for the new resources; roles get their seeded grants from the seed (catalog.ts).
INSERT INTO permissions (resource, action)
SELECT r, a FROM (VALUES ('assets'), ('training'), ('performance'), ('recruitment')) AS res(r)
CROSS JOIN (VALUES ('create'), ('read'), ('update'), ('delete'), ('approve'), ('export')) AS act(a)
ON CONFLICT (resource, action) DO NOTHING;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_app') THEN
    GRANT SELECT, INSERT, UPDATE ON assets, asset_assignments, training_programs, training_enrollments, performance_cycles,
      performance_reviews, job_openings, candidates, applications, interviews, offers TO hrms_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON performance_goals TO hrms_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO hrms_app;
  END IF;
END $$;
