-- CR-07 / D24: reimbursement claims get a finance approval level (Payroll Officer) after the manager,
-- for installations whose reimbursement flow still has only the seeded single manager step.
INSERT INTO approval_steps (flow_id, level, approver_rule, role_id, escalate_after_h)
SELECT f.id, 2, 'role', r.id, 48
  FROM approval_flows f JOIN roles r ON r.name = 'Payroll Officer'
 WHERE f.request_type = 'reimbursement'
   AND (SELECT count(*) FROM approval_steps s WHERE s.flow_id = f.id) = 1
   AND EXISTS (SELECT 1 FROM approval_steps s WHERE s.flow_id = f.id AND s.level = 1 AND s.approver_rule = 'manager');
