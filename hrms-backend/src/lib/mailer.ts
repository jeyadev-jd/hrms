import nodemailer from 'nodemailer';
import { env, isProd } from '../config/env';
import { logger } from './logger';

/**
 * Outbound email (FR-NOT-002). SMTP settings come from the environment.
 * Development uses Mailpit (docker compose service `mail`, UI on http://localhost:8025).
 * With no SMTP_HOST set, messages are only logged (and links redacted).
 */
let transport: ReturnType<typeof nodemailer.createTransport> | null = null;
function tx() {
  if (!env.SMTP_HOST) return null;
  transport ??= nodemailer.createTransport({
    host: env.SMTP_HOST, port: env.SMTP_PORT, secure: env.SMTP_SECURE,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    requireTLS: isProd && !env.SMTP_SECURE, // production mail must be encrypted in transit
  });
  return transport;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export async function sendMail(to: string, subject: string, link: string | null, body?: string) {
  const url = link ? (link.startsWith('http') ? link : `${env.APP_URL}${link}`) : null;
  const text = [body ?? subject, url ? `\nOpen: ${url}` : '', '\n\n— HRMS (automated message, do not reply)'].join('');
  const html = `<div style="font-family:system-ui,sans-serif;font-size:14px;color:#0b0d0c;max-width:520px">
  <div style="border-bottom:3px solid #7dbf78;padding-bottom:8px;margin-bottom:16px;font-weight:700">HRMS</div>
  <p>${esc(body ?? subject)}</p>
  ${url ? `<p><a href="${esc(url)}" style="display:inline-block;background:#7dbf78;color:#0b0d0c;padding:8px 14px;border-radius:6px;text-decoration:none;font-weight:600">Open</a></p>` : ''}
  <p style="color:#6b736d;font-size:12px;margin-top:24px">Automated message. Do not reply.</p></div>`;
  const t = tx();
  if (!t) {
    logger.info({ to: to.replace(/^(.).*@/, '$1***@'), subject }, 'email not sent: SMTP_HOST not configured');
    return false;
  }
  await t.sendMail({ from: env.MAIL_FROM, to, subject, text, html });
  return true;
}
