-- Past approval actions keep their level when a flow is reconfigured.
ALTER TABLE "approval_actions" DROP CONSTRAINT "approval_actions_step_id_fkey";
ALTER TABLE "approval_actions" ADD CONSTRAINT "approval_actions_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "approval_steps"("id") ON DELETE SET NULL ON UPDATE CASCADE;
