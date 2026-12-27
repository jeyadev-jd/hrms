-- Leave applied by someone else for an employee (HR, or anyone granted leave_on_behalf:create) records who did it.
ALTER TABLE "leave_requests" ADD COLUMN "applied_by" BIGINT REFERENCES "users"("id") ON DELETE SET NULL;
