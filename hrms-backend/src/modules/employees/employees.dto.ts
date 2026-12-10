import type { Prisma } from '@prisma/client';
import { decrypt, mask } from '../../lib/crypto';
import { ymd } from '../../lib/dates';

export const empInclude = {
  department: { select: { publicId: true, name: true } },
  designation: { select: { publicId: true, name: true } },
  location: { select: { publicId: true, name: true } },
  manager: { select: { publicId: true, firstName: true, lastName: true } },
  user: { select: { publicId: true, email: true, roles: { select: { role: { select: { name: true } } } } } },
} as const;
export type EmpRow = Prisma.EmployeeGetPayload<{ include: typeof empInclude }>;

const name = (e: { firstName: string; lastName: string | null }) => [e.firstName, e.lastName].filter(Boolean).join(' ');
const safeDecrypt = (v: string | null) => { try { return v ? decrypt(v) : null; } catch { return null; } };

/** Output DTO (FR-VAL-006). Sensitive fields only with employee_sensitive:read in scope; always masked (FR-EMP-007). */
export function employeeDto(e: EmpRow, opts: { sensitive: boolean; personal: boolean }) {
  return {
    id: e.publicId, employeeCode: e.employeeCode, firstName: e.firstName, lastName: e.lastName, name: name(e),
    workEmail: e.workEmail, status: e.status, employmentType: e.employmentType,
    joiningDate: ymd(e.joiningDate), probationEndDate: e.probationEndDate ? ymd(e.probationEndDate) : null,
    lastWorkingDate: e.lastWorkingDate ? ymd(e.lastWorkingDate) : null,
    department: e.department ? { id: e.department.publicId, name: e.department.name } : null,
    designation: e.designation ? { id: e.designation.publicId, name: e.designation.name } : null,
    location: e.location ? { id: e.location.publicId, name: e.location.name } : null,
    manager: e.manager ? { id: e.manager.publicId, name: name(e.manager) } : null,
    user: e.user ? { id: e.user.publicId, email: e.user.email, roles: e.user.roles.map((r) => r.role.name) } : null,
    version: e.version,
    ...(opts.personal ? {
      phone: e.phone, dateOfBirth: e.dateOfBirth ? ymd(e.dateOfBirth) : null, gender: e.gender,
      geoConsent: e.geoConsent, birthdayOptIn: e.birthdayOptIn, uan: e.uan, esiNumber: e.esiNumber,
    } : {}),
    ...(opts.sensitive ? { panNumber: mask(safeDecrypt(e.panNumber)), aadhaarNumber: mask(safeDecrypt(e.aadhaarNumber)) } : {}),
  };
}
