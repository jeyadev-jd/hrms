/**
 * AS Phase 3: the setup data every installation needs, for a real client and for the demo alike. No people, no
 * company data. Used by prisma/seed.ts (demo) and src/bootstrap-client.ts (production). Safe to run again: it adds
 * what is missing and never changes a row that is already there.
 */
import type { Tx } from '../lib/prisma';
import { DEFAULT_ROLES } from '../modules/rbac/catalog';
import type { JurisdictionPack } from '../packs/types';

export const LETTER_TEMPLATES = [
  { code: 'offer', name: 'Offer Letter', docType: 'offer_letter', body: 'Date: {{today}}\n\nDear {{employee.name}},\n\nWe are pleased to offer you the position of {{employee.designation}} in the {{employee.department}} department at {{company.name}}, based at {{employee.location}}.\n\nYour annual cost to company will be {{employee.ctcAnnual}}. Your expected date of joining is {{employee.joiningDate}}.\n\nPlease sign and return a copy of this letter to confirm your acceptance.\n\nFor {{company.name}}\n\nAuthorised Signatory' },
  { code: 'appointment', name: 'Appointment Letter', docType: 'appointment_letter', body: 'Date: {{today}}\n\nDear {{employee.name}} ({{employee.code}}),\n\nWe confirm your appointment as {{employee.designation}} with effect from {{employee.joiningDate}}. You will be on probation until {{employee.probationEndDate}}.\n\nYour terms of employment are governed by the company policies in force from time to time.\n\nFor {{company.name}}\n\nAuthorised Signatory' },
  { code: 'confirmation', name: 'Confirmation Letter', docType: 'confirmation_letter', body: 'Date: {{today}}\n\nDear {{employee.name}} ({{employee.code}}),\n\nWe are pleased to confirm your services as {{employee.designation}} on successful completion of your probation.\n\nFor {{company.name}}\n\nAuthorised Signatory' },
  { code: 'experience', name: 'Experience Certificate', docType: 'experience_letter', body: 'Date: {{today}}\n\nTO WHOMSOEVER IT MAY CONCERN\n\nThis is to certify that {{employee.name}} ({{employee.code}}) worked with {{company.name}} as {{employee.designation}} from {{employee.joiningDate}} to {{employee.lastWorkingDate}}.\n\nWe wish them the very best for the future.\n\nFor {{company.name}}\n\nAuthorised Signatory' },
  { code: 'relieving', name: 'Relieving Letter', docType: 'relieving_letter', body: 'Date: {{today}}\n\nDear {{employee.name}} ({{employee.code}}),\n\nThis is to confirm that you have been relieved from your duties as {{employee.designation}} at the close of business on {{employee.lastWorkingDate}}, and all dues have been settled.\n\nFor {{company.name}}\n\nAuthorised Signatory' },
];

/** Leave types the code itself relies on: comp-off credits and unpaid leave. */
const SYSTEM_LEAVE_TYPES = [
  { code: 'LOP', name: 'Loss of Pay', annualQuota: 0, isPaid: false },
  { code: 'CO', name: 'Compensatory Off', annualQuota: 0, isPaid: true },
];

async function setupRoles(db: Tx) {
  const permissions = new Map((await db.permission.findMany()).map((p) => [`${p.resource}:${p.action}`, p.id]));
  for (const [name, def] of Object.entries(DEFAULT_ROLES)) {
    // A role with grants belongs to the client, who may have changed it. Only a new or empty role is filled.
    const role = await db.role.upsert({ where: { name }, create: { name, description: def.description, isSystem: true, requiresMfa: def.requiresMfa }, update: {} });
    if (await db.rolePermission.count({ where: { roleId: role.id } })) continue;
    const grants = new Map<bigint, (typeof def.grants)[number][2]>();
    for (const [resource, actions, scope] of def.grants)
      for (const action of actions) {
        const key = `${resource}:${action}`;
        if (!permissions.has(key)) permissions.set(key, (await db.permission.create({ data: { resource, action } })).id);
        grants.set(permissions.get(key)!, scope);
      }
    await db.rolePermission.createMany({ data: [...grants].map(([permissionId, scope]) => ({ roleId: role.id, permissionId, scope })) });
  }
}

async function setupFlows(db: Tx) {
  // Default flows (Section 15 item 4): leave -> manager, then HR for > 5 days; regularisation -> manager; profile change -> HR.
  const hrRole = await db.role.findUniqueOrThrow({ where: { name: 'HR Admin' } });
  const financeRole = await db.role.findUniqueOrThrow({ where: { name: 'Payroll Officer' } });
  const flows: [ 'leave' | 'regularisation' | 'profile_change' | 'reimbursement' | 'overtime' | 'comp_off' | 'probation' | 'separation', { approverRule: 'manager' | 'role'; roleId?: bigint; minDays?: number; escalateAfterH?: number }[]][] = [
    ['leave', [{ approverRule: 'manager', escalateAfterH: 48 }, { approverRule: 'role', roleId: hrRole.id, minDays: 5.5, escalateAfterH: 48 }]],
    ['regularisation', [{ approverRule: 'manager', escalateAfterH: 48 }]],
    ['profile_change', [{ approverRule: 'role', roleId: hrRole.id, escalateAfterH: 72 }]],
    // D24: finance (Payroll Officer) approves after the manager and owns the input-tax-credit flag.
    ['reimbursement', [{ approverRule: 'manager', escalateAfterH: 48 }, { approverRule: 'role', roleId: financeRole.id, escalateAfterH: 48 }]],
    ['overtime', [{ approverRule: 'manager', escalateAfterH: 48 }]],
    ['comp_off', [{ approverRule: 'manager', escalateAfterH: 48 }]],
    ['probation', [{ approverRule: 'role', roleId: hrRole.id, escalateAfterH: 72 }]],
    ['separation', [{ approverRule: 'manager', escalateAfterH: 48 }, { approverRule: 'role', roleId: hrRole.id, escalateAfterH: 72 }]],
  ];
  for (const [requestType, steps] of flows) {
    const flow = await db.approvalFlow.upsert({ where: { requestType }, create: { requestType }, update: {} });
    if (await db.approvalStep.count({ where: { flowId: flow.id } })) continue;
    for (const [i, s] of steps.entries()) await db.approvalStep.create({ data: { flowId: flow.id, level: i + 1, ...s } });
  }
}

export async function setupCore(db: Tx, pack: JurisdictionPack) {
  await setupRoles(db);
  await setupFlows(db);
  for (const c of pack.defaultComponents) await db.salaryComponent.upsert({ where: { code: c.code }, create: c, update: {} });
  await pack.setup?.(db);
  for (const t of SYSTEM_LEAVE_TYPES) await db.leaveType.upsert({ where: { code: t.code }, create: t, update: {} });
  for (const l of LETTER_TEMPLATES) await db.letterTemplate.upsert({ where: { code: l.code }, create: l, update: {} });
}
