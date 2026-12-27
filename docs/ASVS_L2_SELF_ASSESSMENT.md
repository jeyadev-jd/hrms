# OWASP ASVS 4.0.3 Level 2: self-assessment (NFR-SEC-001)

Scope from the SRS: V2 authentication, V3 session management, V4 access control, V5 validation and encoding.
Assessed 27 Dec 2026 against the code at that date. **This is a self-assessment, not an independent audit**;
the penetration test (NFR-SEC-004) is the independent check. Result per group: Pass, Partial (with what is
missing) or N/A. Tests are in `hrms-backend/tests/`.

## V2 Authentication

| ASVS | Control | Where | Evidence | Result |
|---|---|---|---|---|
| 2.1.1–2.1.2 | Passwords ≥ 12 characters, up to 128 | `security.password.minLength` setting (12), zod max | settings test, admin-screens test | Pass |
| 2.1.7 | Check new passwords against breached sets | HIBP range API, k-anonymity (5-char prefix only) | `password-breach.test.ts` (4 tests) | Pass |
| 2.1.9 | No composition rules beyond length | length + breach check only | code review | Pass |
| 2.2.1 | Anti-automation: lockout after repeated failures | 5 failures → 15 min lock; IP rate limit on sign-in (shared store) | `auth.test.ts` "locks the account after 5 failures" | Pass |
| 2.2.3 | Notify user after auth changes | email on password change, MFA enrol/reset | `auth.service.ts` notify | Pass |
| 2.4.1 | Passwords stored with an approved KDF | argon2id, m=19 MiB, t=2, p=1 (OWASP minimum) | `modules/auth/passwords.ts` | Pass |
| 2.5.1–2.5.4 | Reset is a single-use, time-limited, random token; no hints | 32-byte random token, only its SHA-256 stored, lifetime from `resetTokenMinutes`, earlier tokens voided, same answer whether or not the email exists | `auth.service.ts` `forgotPassword`, code review | Pass |
| 2.7 / 2.8 | Second factor: TOTP | otplib TOTP; mandatory for any role with sensitive access at dept/all scope (`grantsNeedMfa`) | `auth.test.ts` "requires TOTP for privileged roles" | Pass |
| 2.10 | Service credentials not in code | env vars, KMS command / secret file for field keys | `config/env.ts`, `.env.example` placeholders | Pass |
| 2.x SSO | OIDC with PKCE, state, nonce; id_token signature, issuer, audience, expiry checked | `modules/auth/sso.ts` | `sso.test.ts` (13 tests) | Pass |

## V3 Session management

| ASVS | Control | Where | Evidence | Result |
|---|---|---|---|---|
| 3.1.1 | Tokens never in URLs | access token in memory only; refresh in httpOnly cookie; SSO result in URL fragment, single-use ticket | frontend `lib/auth.ts`, `sso.ts` | Pass |
| 3.2.1–3.2.3 | New random token on sign-in; ≥ 128-bit; stored safely | 256-bit refresh token, hashed in DB; rotated on every refresh | `auth.test.ts` "rotates refresh tokens" | Pass |
| 3.3.1–3.3.2 | Logout and expiry invalidate; idle and absolute timeouts | logout revokes the token family; short-lived access token; refresh refused past the session's idle expiry or absolute expiry (`absoluteExpiresAt` carried across rotations) | `auth.service.ts` refresh, `auth.test.ts` | Pass |
| 3.3.4 | User can see and end active sessions | `/auth/sessions`, "My sessions" card | `screens-p123.test.ts` | Pass |
| 3.4.1–3.4.3 | Cookies Secure, HttpOnly, SameSite | `secure` in production, `httpOnly`, `sameSite=lax`, path-scoped | `modules/auth/sessions.ts` | Pass |
| 3.5.3 | Stateless tokens signed and checked | HS256 access token, issuer/expiry checked; secret ≥ 32 chars enforced at start | `config/env.ts`, `middleware/core.ts` | Pass |
| 3.7.1 | Re-authentication for sensitive actions | password change needs the current password; MFA reset by admin is audited | code review | Pass |
| — | Refresh reuse detection | reuse revokes the whole family and raises a security alert | `auth.test.ts`, `securityScan` in `partials.test.ts` | Pass |
| — | CSRF | double-submit token on refresh and every cookie-auth write | `auth.test.ts` "refresh requires the CSRF header" | Pass |

## V4 Access control

| ASVS | Control | Where | Evidence | Result |
|---|---|---|---|---|
| 4.1.1–4.1.3 | Enforced on the server, least privilege, deny by default | `permit()` on routes; roles as data; scope own/team/dept/all | `guard-sweep.test.ts`: every mounted route and method, called anonymously, is refused except a fixed list of 15 public auth/health routes; `rbac-leave.test.ts` (15 tests) for role and scope | Pass |
| 4.1.5 | Access control fails safely | errors → 403 problem details, logged as `access_denied` audit rows | `partials.test.ts` | Pass |
| 4.2.1 | No IDOR: object access checked against scope | `assertEmployeeInScope`, `employeeScopeWhere`; public UUIDs, internal ids never sent | `rbac-leave.test.ts`, `partials.test.ts` (tax statement of another employee → 403), design-change tests (no internal ids) | Pass |
| 4.2.2 | Anti-CSRF on state changes | see V3 | — | Pass |
| 4.3.1 | Admin interfaces need MFA | MFA forced for sensitive dept/all grants | `auth.test.ts` | Pass |
| 4.3.2 | No directory browsing / metadata leaks | files only via 5-minute signed links; storage keys pattern-checked | `storage.test.ts` "refuses keys outside the pattern" | Pass |
| 4.3.3 | Extra checks for high-value actions | maker-checker on payroll finalise; approvals; idempotency keys on money-moving POSTs | `payroll.test.ts` | Pass |

## V5 Validation, sanitisation, encoding

| ASVS | Control | Where | Evidence | Result |
|---|---|---|---|---|
| 5.1.1–5.1.4 | Strict input schemas; mass-assignment blocked; allow-lists | zod `.strict()` on every body and query; unknown fields and sort params → 400 | `auth.test.ts` "rejects unknown fields", `partials.test.ts` (unknown filters → 400) | Pass |
| 5.2.x | Sanitise rich text / templates | letters are rendered to PDF as plain text (`letterPdf`); email templates fill only `{{title}}` and `{{link}}`; no user HTML is rendered | `documents.routes.ts`, `platform.routes.ts` | Pass |
| 5.2.6 | SSRF | no user-supplied URLs fetched (OIDC endpoints from env only) | code review | Pass |
| 5.3.3 | Output encoding against XSS | React escapes output; no `dangerouslySetInnerHTML` anywhere in the frontend; API responses carry CSP `default-src 'none'; frame-ancestors 'none'` (helmet) | grep, `app.ts` | Pass (a CSP for the web app's own pages is a recommended next step) |
| 5.3.4–5.3.5 | Parameterised queries | Prisma; raw SQL only as tagged templates (`$queryRaw\`…${v}\``) | code review | Pass |
| 5.3.9 | Spreadsheet formula injection in exports | cells starting `= + - @` prefixed with `'` | `lib/export.ts` | Pass |
| 12.x (files) | Upload type by content, size limit, virus scan | magic-byte sniff, 10 MB cap, ClamAV fail-closed | `virus-scan.test.ts`, `documents` tests | Pass |

## Open points

- Independent penetration test (NFR-SEC-004): needs an outside tester.
- Logins from a new country (NFR-OPS-003): needs a GeoIP database.
- ASVS V8 (data protection), V9 (communications) and V14 (configuration) are out of the SRS scope for NFR-SEC-001; the TLS and header checks in `NFR_VERIFICATION.md` cover the main V9/V14 items.
