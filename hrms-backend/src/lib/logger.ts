import pino from 'pino';

/** HP-6: a URL safe to log. Query strings and signed file links can hold tokens or names, so they are cut. */
export const logUrl = (url: string) => url.split('?')[0].replace(/(\/files\/)[^/]+/, '$1[redacted]');

// FR-PRV-004: personal data and secrets are redacted from logs.
const options: pino.LoggerOptions = {
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
  redact: {
    paths: [
      'req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]', 'res.headers.location', 'req.headers.referer', 'req.headers["x-csrf-token"]',
      '*.password', '*.newPassword', '*.currentPassword', '*.token', '*.refreshToken',
      '*.accountNo', '*.panNumber', '*.aadhaarNumber', '*.phone', '*.email', '*.mfaSecret',
    ],
    censor: '[redacted]',
  },
};
export const createLogger = (stream?: pino.DestinationStream, level?: string) => pino({ ...options, ...(level ? { level } : {}) }, stream as pino.DestinationStream);
export const logger = createLogger();

/**
 * Options for the request log (app.ts). The serializer is given to pino-http because it ignores the logger's own one.
 * It also drops the parsed query and route parameters, which repeat what the URL holds.
 */
export const requestLog = {
  serializers: {
    req: (r: { id: unknown; method: string; url: string; headers: unknown; remoteAddress?: string }) =>
      ({ id: r.id, method: r.method, url: logUrl(r.url), headers: r.headers, remoteAddress: r.remoteAddress }),
  },
};
