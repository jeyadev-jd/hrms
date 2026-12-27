import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { QRCodeSVG } from 'qrcode.react';
import { api } from '../lib/api';
import { useAuth, type Me } from '../lib/auth';
import { Button, Input, Field, ErrorText, PasswordInput } from '../components/ui';
import { GmLogo } from '../components/GmLogo';
import { call } from '../lib/api-client';
import { tt } from '../lib/i18n';

type Step = { kind: 'password' } | { kind: 'mfa'; ticket: string; setup: { secret: string; otpauthUri: string } | null } | { kind: 'forgot' };

export async function finishLogin(accessToken: string) {
  useAuth.getState().setToken(accessToken);
  useAuth.getState().setMe(await api<Me>('/me'));
}

export function AuthFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,42%)_1fr]">
      <div className="relative hidden overflow-hidden bg-[#050505] lg:block">
        <div className="absolute inset-0 bg-[radial-gradient(120%_70%_at_50%_0%,#262826_0%,#0b0c0b_55%,#050505_100%)]" />
        <div className="absolute inset-0 flex items-center justify-center pb-10"><GmLogo className="w-[min(62%,21.25rem)]" /></div>
        <div className="pointer-events-none absolute bottom-21.5 start-1/2 h-10 w-3/4 -translate-x-1/2 rounded-full bg-logo/25 blur-2xl" />
        <div className="absolute inset-x-10 bottom-24 h-px bg-[linear-gradient(90deg,transparent,rgba(125,191,120,.9)_50%,transparent)]" />
        <p className="absolute bottom-10 start-10 end-10 font-display text-[1.375rem] font-semibold leading-snug text-white">
          Human Resource Management System
        </p>
      </div>
      <div className="flex items-center justify-center bg-white px-5 py-6 sm:px-6">
        <div className="w-full max-w-[21.25rem]">
          <div className="mb-8 inline-block rounded-lg bg-ink p-3 lg:hidden"><GmLogo className="w-20" /></div>
          {children}
        </div>
      </div>
    </div>
  );
}

export default function Login() {
  const nav = useNavigate();
  const [step, setStep] = useState<Step>({ kind: 'password' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [sent, setSent] = useState(false);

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
    await finishLogin(r.accessToken!);
    nav('/', { replace: true });
  }); };

  const submitCode = (e: FormEvent) => { e.preventDefault(); if (step.kind !== 'mfa') return; run(async () => {
    const r = await call('/auth/mfa/verify', 'post', { body: { ticket: step.ticket, code } });
    await finishLogin(r.accessToken);
    nav('/', { replace: true });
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
        </form>
      )}

      {step.kind === 'mfa' && (
        <form onSubmit={submitCode} className="space-y-4">
          <div>
            <h1 className="page-title">{step.setup ? tt("Set up 2-step sign-in") : tt("Enter code")}</h1>
            <p className="text-muted">{step.setup ? 'Scan with Google or Microsoft Authenticator.' : '6-digit code from your authenticator app.'}</p>
          </div>
          {step.setup && (
            <div className="flex items-center gap-4 rounded-lg border border-line p-3">
              <QRCodeSVG value={step.setup.otpauthUri} size={112} />
              <div className="min-w-0 text-xs text-muted">{tt("Can't scan? Enter key:")}<code className="mt-1 block break-all font-mono text-xs text-ink">{step.setup.secret}</code></div>
            </div>
          )}
          <Field label={tt("Code")}><Input inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus className="num tracking-[0.3em]" /></Field>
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
