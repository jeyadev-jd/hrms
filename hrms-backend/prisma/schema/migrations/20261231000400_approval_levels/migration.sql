-- S-04: nth-level manager (manager_depth) and parallel steps where all resolved approvers must approve (require_all).
ALTER TABLE "approval_steps"
  ADD COLUMN "manager_depth" SMALLINT NOT NULL DEFAULT 1 CHECK ("manager_depth" BETWEEN 1 AND 10),
  ADD COLUMN "require_all" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD CONSTRAINT "approval_steps_manager_depth_rule" CHECK ("manager_depth" = 1 OR "approver_rule" = 'manager');
