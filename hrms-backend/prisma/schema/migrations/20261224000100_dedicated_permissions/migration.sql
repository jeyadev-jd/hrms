-- C-09 (GM HRMS design change document): resources that borrowed another resource's permission get their own.
-- Data-only and additive: every role (system and custom) that held the borrowed permission receives the new one
-- with the same scope, so nobody loses access. The old grants stay; admins can now remove them independently.

INSERT INTO permissions (resource, action)
SELECT r, a FROM (VALUES
  ('payroll_runs', 'finalise'), ('payroll_runs', 'mark_paid'),
  ('tax_declarations', 'create'), ('tax_declarations', 'read'), ('tax_declarations', 'approve'),
  ('policies', 'create'), ('policies', 'read'), ('policies', 'update'), ('policies', 'delete'),
  ('holidays', 'create'), ('holidays', 'read'), ('holidays', 'update'), ('holidays', 'delete'),
  ('weekly_offs', 'create'), ('weekly_offs', 'read'), ('weekly_offs', 'update'), ('weekly_offs', 'delete'),
  ('probation', 'read')
) AS v(r, a)
ON CONFLICT (resource, action) DO NOTHING;

WITH map(old_res, old_act, new_res, new_act) AS (VALUES
  ('payroll_runs', 'approve', 'payroll_runs', 'finalise'),
  ('payroll_runs', 'approve', 'payroll_runs', 'mark_paid'),
  ('salary_structures', 'update', 'tax_declarations', 'read'),
  ('salary_structures', 'update', 'tax_declarations', 'approve'),
  ('payslips', 'read', 'tax_declarations', 'read'),
  ('payslips', 'read', 'tax_declarations', 'create'),
  ('announcements', 'create', 'policies', 'create'),
  ('announcements', 'read', 'policies', 'read'),
  ('announcements', 'update', 'policies', 'update'),
  ('announcements', 'delete', 'policies', 'delete'),
  ('shifts', 'create', 'holidays', 'create'), ('shifts', 'read', 'holidays', 'read'),
  ('shifts', 'update', 'holidays', 'update'), ('shifts', 'delete', 'holidays', 'delete'),
  ('shifts', 'create', 'weekly_offs', 'create'), ('shifts', 'read', 'weekly_offs', 'read'),
  ('shifts', 'update', 'weekly_offs', 'update'), ('shifts', 'delete', 'weekly_offs', 'delete'),
  ('employees', 'read', 'probation', 'read')
)
INSERT INTO role_permissions (role_id, permission_id, scope)
SELECT rp.role_id, np.id, rp.scope
  FROM role_permissions rp
  JOIN permissions op ON op.id = rp.permission_id
  JOIN map m ON m.old_res = op.resource AND m.old_act = op.action
  JOIN permissions np ON np.resource = m.new_res AND np.action = m.new_act
ON CONFLICT (role_id, permission_id) DO NOTHING;
