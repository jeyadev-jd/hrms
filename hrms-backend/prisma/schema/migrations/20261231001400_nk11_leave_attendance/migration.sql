-- FR-LEV-008. Do not infer ownership of pre-existing attendance records.
ALTER TABLE "attendance_days" ADD COLUMN "leave_request_id" BIGINT
  REFERENCES "leave_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "attendance_days_leave_request_id_idx" ON "attendance_days"("leave_request_id");
