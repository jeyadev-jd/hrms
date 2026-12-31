import type { Scope } from '@prisma/client';

export interface AuthContext {
  userId: bigint;
  userPublicId: string;
  sessionId: string;
  employeeId: bigint | null;
  departmentId: bigint | null;
  /** A new local password is due; false for a session opened through single sign-on (HP-5). */
  mustChangePassword: boolean;
  roles: string[];
  perms: Map<string, Scope>; // "resource:action" -> broadest scope
}

export interface RequestMeta {
  requestId: string;
  ip?: string;
  userAgent?: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export const meta = (req: { id: unknown; ip?: string; get(h: string): string | undefined }): RequestMeta => ({
  requestId: String(req.id),
  ip: req.ip,
  userAgent: req.get('user-agent'),
});
