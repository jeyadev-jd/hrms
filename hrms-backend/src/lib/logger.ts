import pino from 'pino';

// FR-PRV-004: personal data and secrets are redacted from logs.
export const logger = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
  redact: {
    paths: [
      'req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]',
      '*.password', '*.newPassword', '*.currentPassword', '*.token', '*.refreshToken',
      '*.accountNo', '*.panNumber', '*.aadhaarNumber', '*.phone', '*.email', '*.mfaSecret',
    ],
    censor: '[redacted]',
  },
});
