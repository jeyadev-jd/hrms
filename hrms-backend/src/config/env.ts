import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  // Set in the image by its build (HRMS_VERSION build argument); shown in /health/details.
  HRMS_VERSION: z.string().max(60).default('dev'),
  PORT: z.coerce.number().int().default(4000),
  DATABASE_URL: z.string().url(),
  ACCESS_TOKEN_SECRET: z.string().min(32),
  // Optional when the keys come from FIELD_ENCRYPTION_KEYS, FIELD_KEYS_FILE or FIELD_KEYS_COMMAND (AS-5).
  FIELD_ENCRYPTION_KEY: z.string().refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes base64').optional(),
  // D-08 key rotation. FIELD_ENCRYPTION_KEYS = "kid:base64,kid:base64" (older keys stay for decryption);
  // FIELD_ENCRYPTION_KEY_ID picks the key new values are written with. Without them, FIELD_ENCRYPTION_KEY is key "k1".
  // In production the values come from the key-management service via the deployment, never from a committed file.
  FIELD_ENCRYPTION_KEYS: z.string().optional(),
  // D-08 key source outside the app's environment (KMS / secrets manager). Same "kid:base64,..." format.
  // FIELD_KEYS_FILE: a mounted secret file (e.g. Kubernetes/Vault agent/AWS Secrets Manager CSI).
  // FIELD_KEYS_COMMAND: a command that prints the keyring, e.g. a KMS decrypt of an encrypted keyring file.
  FIELD_KEYS_FILE: z.string().optional(),
  FIELD_KEYS_COMMAND: z.string().optional(),
  FIELD_ENCRYPTION_KEY_ID: z.string().regex(/^[a-z0-9-]{1,16}$/).default('k1'),
  // D-08 blind index: HMAC key for equality lookups on encrypted values. Derived from the k1 key when unset (dev).
  BLIND_INDEX_KEY: z.string().refine((v) => Buffer.from(v, 'base64').length >= 32, 'must be >= 32 bytes base64').optional(),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  APP_URL: z.string().url().default('http://localhost:5173'),
  // FR-AUTH-012: single sign-on over OpenID Connect (Google Workspace, Microsoft Entra ID, any OIDC provider).
  // All four set = SSO on. Users must already exist (matched by verified email); SSO never creates accounts.
  OIDC_ISSUER: z.string().url().optional(),
  OIDC_CLIENT_ID: z.string().min(1).optional(),
  OIDC_CLIENT_SECRET: z.string().min(1).optional(),
  OIDC_REDIRECT_URI: z.string().url().optional(),
  OIDC_LABEL: z.string().max(40).default('Single sign-on'),
  OIDC_ALLOWED_DOMAINS: z.string().optional(), // comma list, e.g. example.com; empty = any domain of an existing user
  STORAGE_DIR: z.string().default('./storage'),
  // CR-18 shared storage. s3 = any S3-compatible store (AWS S3 or MinIO); required to run more than one API instance.
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_ENDPOINT: z.string().url().optional(), // S3-compatible store e.g. http://127.0.0.1:8333; omit for AWS S3
  S3_FORCE_PATH_STYLE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  // Server-side encryption at rest. AES256 (S3-managed keys) by default; 'none' only for dev stores without SSE.
  S3_SSE: z.enum(['AES256', 'none']).default('AES256'),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_SECURE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().default('HRMS <no-reply@example.com>'),
  // Virus scanning (clamd). Unset: production refuses uploads; development stores them unscanned with a warning.
  CLAMAV_HOST: z.string().optional(),
  CLAMAV_PORT: z.coerce.number().int().default(3310),
  // Monitoring. METRICS_TOKEN protects GET /health/details and /metrics (unset = those routes return 404).
  // The watchdog alerts ALERT_EMAIL and/or ALERT_WEBHOOK_URL (JSON POST, e.g. Slack/Teams incoming webhook).
  METRICS_TOKEN: z.string().min(24).optional(),
  // FR-DLD-006: exports with more rows than this are rendered by the worker and offered as a download.
  // FR-SET-004: where backup.sh writes dumps and its status file (read-only for the API).
  BACKUP_DIR: z.string().default('./backups'),
  // NFR-SCL-001: 'postgres' shares rate limits across API instances; unset = postgres in production, memory otherwise.
  // Requests per minute per IP for /api (default 600). Raise only for a load test from one machine.
  API_RATE_LIMIT: z.coerce.number().int().min(1).default(600),
  // NFR-SCL-003: optional read replica for reports (read-only connection string).
  REPORTS_DATABASE_URL: z.string().url().optional(),
  RATE_LIMIT_STORE: z.enum(['memory', 'postgres']).optional(),
  EXPORT_SYNC_MAX: z.coerce.number().int().min(1).default(1000),
  ALERT_EMAIL: z.string().email().optional(),
  ALERT_WEBHOOK_URL: z.string().url().optional(),
}).superRefine((v, ctx) => {
  if (!v.FIELD_ENCRYPTION_KEY && !v.FIELD_ENCRYPTION_KEYS && !v.FIELD_KEYS_FILE && !v.FIELD_KEYS_COMMAND)
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['FIELD_ENCRYPTION_KEY'], message: 'no field encryption key source is set' });
});

// A blank line like `METRICS_TOKEN=` in .env means "not set", not an invalid value.
const parsed = schema.safeParse(Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== '')));
if (!parsed.success) {
  // Print only the variable names, never their values.
  console.error('Invalid environment:', Object.keys(parsed.error.flatten().fieldErrors).join(', '));
  process.exit(1);
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === 'production';

export const policy = {
  accessTokenTtlSec: 15 * 60,
  idleTimeoutMin: 30,
  absoluteSessionHours: 12,
  refreshTtlHours: 12,
  maxFailedLogins: 5,
  lockMinutes: 15,
  resetTokenMinutes: 30,
  inviteTokenHours: 72,
  mfaTicketTtlSec: 5 * 60,
  idempotencyHours: 24,
};
