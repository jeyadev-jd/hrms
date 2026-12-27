-- FR-LTR-001/003/005/006: give the seeded system roles their talent-module grants on existing installs.
-- Data-only and additive; mirrors TALENT in src/modules/rbac/catalog.ts. Custom roles are untouched.
WITH g(role_name, res, act, scope) AS (VALUES
  ('Super Admin','assets','create','all'),('Super Admin','assets','read','all'),('Super Admin','assets','update','all'),('Super Admin','assets','delete','all'),('Super Admin','assets','approve','all'),('Super Admin','assets','export','all'),
  ('Super Admin','training','create','all'),('Super Admin','training','read','all'),('Super Admin','training','update','all'),('Super Admin','training','delete','all'),('Super Admin','training','approve','all'),('Super Admin','training','export','all'),
  ('Super Admin','performance','create','all'),('Super Admin','performance','read','all'),('Super Admin','performance','update','all'),('Super Admin','performance','delete','all'),('Super Admin','performance','approve','all'),('Super Admin','performance','export','all'),
  ('Super Admin','recruitment','create','all'),('Super Admin','recruitment','read','all'),('Super Admin','recruitment','update','all'),('Super Admin','recruitment','delete','all'),('Super Admin','recruitment','approve','all'),('Super Admin','recruitment','export','all'),
  ('HR Admin','assets','create','all'),('HR Admin','assets','read','all'),('HR Admin','assets','update','all'),('HR Admin','assets','delete','all'),('HR Admin','assets','approve','all'),('HR Admin','assets','export','all'),
  ('HR Admin','training','create','all'),('HR Admin','training','read','all'),('HR Admin','training','update','all'),('HR Admin','training','delete','all'),('HR Admin','training','approve','all'),('HR Admin','training','export','all'),
  ('HR Admin','performance','create','all'),('HR Admin','performance','read','all'),('HR Admin','performance','update','all'),('HR Admin','performance','delete','all'),('HR Admin','performance','approve','all'),('HR Admin','performance','export','all'),
  ('HR Admin','recruitment','create','all'),('HR Admin','recruitment','read','all'),('HR Admin','recruitment','update','all'),('HR Admin','recruitment','delete','all'),('HR Admin','recruitment','approve','all'),('HR Admin','recruitment','export','all'),
  ('Manager','assets','read','team'),('Manager','training','read','team'),('Manager','performance','read','team'),('Manager','performance','update','team'),
  ('Employee','assets','read','own'),('Employee','training','read','own'),('Employee','performance','read','own'),('Employee','performance','update','own'),
  ('Auditor','assets','read','all'),('Auditor','training','read','all')
)
INSERT INTO role_permissions (role_id, permission_id, scope)
SELECT r.id, p.id, g.scope::"Scope"
  FROM g JOIN roles r ON r.name = g.role_name AND r.is_system
  JOIN permissions p ON p.resource = g.res AND p.action = g.act
ON CONFLICT (role_id, permission_id) DO NOTHING;
