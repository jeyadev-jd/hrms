import { useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { QRCodeSVG } from 'qrcode.react';
import { api } from '../lib/api';
import { useAuth, type Me } from '../lib/auth';
import { Button, Input, Field, ErrorText, PasswordInput } from '../components/ui';
import { GmLogo } from '../components/GmLogo';
import { call } from '../lib/api-client';
import { tt } from '../lib/i18n';
import { returnLocation } from '../lib/return-location';

type Step = { kind: 'password' } | { kind: 'mfa'; ticket: string; setup: { secret: string; otpauthUri: string } | null } | { kind: 'forgot' };

export async function finishLogin(accessToken: string) {
  useAuth.getState().beginSession(accessToken);
  const profile = await api<Me>('/me');
  useAuth.getState().setMe(profile);
  return profile;
}

export function AuthFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh bg-white lg:grid-cols-[minmax(0,42%)_minmax(0,1fr)]">
      <div className="hidden min-w-0 flex-col justify-between bg-ink px-10 py-10 text-white lg:flex">
        <div className="flex flex-1 items-center justify-center">
          <GmLogo className="w-full max-w-72" />
        </div>
        <p className="border-t border-white/20 pt-5 font-display text-lg font-semibold">{tt("Human Resource Management System")}</p>
      </div>
      <main className="flex min-w-0 items-center justify-center px-5 py-10 sm:px-8">
        <div className="w-full max-w-sm">
          <div className="mb-7 inline-flex rounded-lg bg-ink p-3 lg:hidden"><GmLogo className="w-20" /></div>
          {children}
        </div>
      </main>
    </div>
  );
}

const SSO_ERRORS: Record<string, string> = {
  no_account: tt('No HRMS account uses that email. Ask HR.'),
  domain_not_allowed: tt('That email domain cannot sign in here.'),
  email_not_verified: tt('Your sign-in provider has not verified that email.'),
  locked: tt('This account is locked for a few minutes.'),
  expired: tt('Sign-in took too long. Try again.'),
};

export default function Login() {
  const nav = useNavigate();
  const { state } = useLocation();
  const [destination] = useState(() => {
    if (state?.from) return returnLocation(state.from);
    if (!window.location.hash) return '/';
    try { return returnLocation(sessionStorage.getItem('hrms-sso-return')); } catch { return '/'; }
  });
  const [step, setStep] = useState<Step>({ kind: 'password' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [sent, setSent] = useState(false);

  // FR-AUTH-012: single sign-on. The API hands back a 2-step ticket or an error in the URL fragment.
  const [sso, setSso] = useState<{ enabled: boolean; label: string } | null>(null);
  const [ssoErr, setSsoErr] = useState('');
  useEffect(() => {
    api<{ enabled: boolean; label: string }>('/auth/sso/config').then(setSso).catch(() => setSso(null));
    const h = new URLSearchParams(window.location.hash.slice(1));
    if (!h.size) return;
    window.history.replaceState(window.history.state, '', window.location.pathname);
    try { sessionStorage.removeItem('hrms-sso-return'); } catch { /* Storage is optional. */ }
    const t = h.get('sso_ticket'), e = h.get('sso_error');
    if (e) setSsoErr(SSO_ERRORS[e] ?? tt('Single sign-on failed. Try again or use your password.'));
    if (t) run(async () => {
      const setup = h.get('setup') === '1' ? await call('/auth/mfa/setup', 'post', { body: { ticket: t } }) : null;
      setStep({ kind: 'mfa', ticket: t, setup });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run(fn: () => Promise<void>) {
    setBusy(true); setErr(null);
    try { await fn(); } catch (e) { setErr(e); } finally { setBusy(false); }
  }

  const submitPassword = (e: FormEvent) => { e.preventDefault(); run(async () => {
    const r = await call('/auth/login', 'post', { body: { email, password } });
    if (r.mfaRequired) {
      const setup = r.mfaSetupRequired ? await call('/auth/mfa/setup', 'post', { body: { ticket: r.ticket } }) : null;
      setStep({ kind: 'mfa', ticket: r.ticket!, setup });
      return;
    }
    const profile = await finishLogin(r.accessToken!);
    nav(profile.mustChangePassword ? '/change-password' : destination, { replace: true, state: { from: destination } });
  }); };

  const submitCode = (e: FormEvent) => { e.preventDefault(); if (step.kind !== 'mfa') return; run(async () => {
    const r = await call('/auth/mfa/verify', 'post', { body: { ticket: step.ticket, code } });
    const profile = await finishLogin(r.accessToken);
    nav(profile.mustChangePassword ? '/change-password' : destination, { replace: true, state: { from: destination } });
  }); };

  const submitForgot = (e: FormEvent) => { e.preventDefault(); run(async () => {
    await call('/auth/forgot-password', 'post', { body: { email } });
    setSent(true);
  }); };

  return (
    <AuthFrame>
      {step.kind === 'password' && (
        <form onSubmit={submitPassword} className="space-y-4">
          <div>
            <h1 className="page-title">{tt("Sign in")}</h1>
            <p className="text-muted">{tt("Use your work email to access HRMS.")}</p>
          </div>
          <Field label={tt("Work email")}><Input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></Field>
          <Field label={tt("Password")}><PasswordInput autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <ErrorText error={err} />
          <Button variant="primary" className="w-full" loading={busy}>{tt("Sign in")}</Button>
          <button type="button" onClick={() => { setStep({ kind: 'forgot' }); setErr(null); }} className="text-label font-semibold text-brand-700 hover:underline">{tt("Forgot password?")}</button>
          {sso?.enabled && (
            <>
              <div className="flex items-center gap-3 text-xs text-muted"><span className="h-px flex-1 bg-line" />{tt("or")}<span className="h-px flex-1 bg-line" /></div>
              <a href="/api/v1/auth/sso/start" onClick={() => {
                try { sessionStorage.setItem('hrms-sso-return', destination); } catch { /* Storage is optional. */ }
              }} className="flex h-10 w-full items-center justify-center rounded-lg border border-line font-semibold hover:bg-surface-2">{sso.label}</a>
            </>
          )}
          {ssoErr && <p role="alert" className="text-label font-medium text-danger">{ssoErr}</p>}
        </form>
      )}

      {step.kind === 'mfa' && (
        <form onSubmit={submitCode} className="space-y-4">
          <div>
            <h1 className="page-title">{step.setup ? tt("Set up 2-step sign-in") : tt("Enter code")}</h1>
            <p className="text-muted">{step.setup ? tt("Scan with Google or Microsoft Authenticator.") : tt("6-digit code from your authenticator app.")}</p>
          </div>
          {step.setup && (
            <div className="flex items-center gap-4 rounded-lg border border-line p-3">
              <QRCodeSVG value={step.setup.otpauthUri} size={112} />
              <div className="min-w-0 text-xs text-muted">{tt("Can't scan? Enter key:")}<code dir="ltr" className="mt-1 block break-all font-mono text-xs text-ink">{step.setup.secret}</code></div>
            </div>
          )}
          <Field label={tt("Code")}><Input dir="ltr" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) & 15)).replace(/\D/g, ''))} autoFocus className="num tracking-[0.3em]" /></Field>
          <ErrorText error={err} />
          <Button variant="primary" className="w-full" loading={busy}>{tt("Verify")}</Button>
          <button type="button" onClick={() => { setStep({ kind: 'password' }); setCode(''); }} className="text-label font-semibold text-muted hover:text-ink">{tt("Back")}</button>
        </form>
      )}

      {step.kind === 'forgot' && (
        <form onSubmit={submitForgot} className="space-y-4">
          <div>
            <h1 className="page-title">{tt("Reset password")}</h1>
            <p className="text-muted">{tt("We'll email a link valid for 30 minutes.")}</p>
          </div>
          {sent ? <p className="rounded-md bg-brand-50 px-3 py-2 text-brand-700">{tt("If the account exists, a link is on its way.")}</p> : (
            <>
              <Field label={tt("Work email")}><Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></Field>
              <ErrorText error={err} />
              <Button variant="primary" className="w-full" loading={busy}>{tt("Send link")}</Button>
            </>
          )}
          <button type="button" onClick={() => { setStep({ kind: 'password' }); setSent(false); }} className="text-label font-semibold text-muted hover:text-ink">{tt("Back to sign in")}</button>
        </form>
      )}
    </AuthFrame>
  );
}
