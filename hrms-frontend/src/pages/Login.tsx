import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { QRCodeSVG } from 'qrcode.react';
import { api } from '../lib/api';
import { useAuth, type Me } from '../lib/auth';
import { Button, ErrorText, Field, Input, PasswordInput } from '../components/ui';
import { GmLogo } from '../components/GmLogo';

type Step = { kind: 'password' } | { kind: 'mfa'; ticket: string; setup: { secret: string; otpauthUri: string } | null } | { kind: 'forgot' };

export async function finishLogin(accessToken: string) {
  useAuth.getState().setToken(accessToken);
  useAuth.getState().setMe(await api<Me>('/me'));
}

export function AuthFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,42%)_1fr]">
      <div className="relative hidden overflow-hidden bg-[#050505] lg:block">
        <div className="absolute inset-0 bg-[radial-gradient(120%_70%_at_50%_0%,#262826_0%,#0b0c0b_55%,#050505_100%)]" />
        <div className="absolute inset-0 flex items-center justify-center pb-10"><GmLogo className="w-[min(62%,340px)]" /></div>
        <div className="pointer-events-none absolute bottom-[86px] left-1/2 h-10 w-3/4 -translate-x-1/2 rounded-full bg-brand/25 blur-2xl" />
        <div className="absolute inset-x-10 bottom-24 h-px bg-[linear-gradient(90deg,transparent,rgba(125,191,120,.9)_50%,transparent)]" />
        <p className="absolute bottom-10 left-10 right-10 font-display text-[22px] font-semibold leading-snug text-white">
          People, time and pay. <span className="text-brand">One place.</span>
        </p>
      </div>
      <div className="flex items-center justify-center bg-white px-6">
        <div className="w-full max-w-[340px]">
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
    const r = await api<{ accessToken?: string; mfaRequired?: boolean; mfaSetupRequired?: boolean; ticket?: string }>('/auth/login', { method: 'POST', body: { email, password } });
    if (r.mfaRequired) {
      const setup = r.mfaSetupRequired ? await api<{ secret: string; otpauthUri: string }>('/auth/mfa/setup', { method: 'POST', body: { ticket: r.ticket } }) : null;
      setStep({ kind: 'mfa', ticket: r.ticket!, setup });
      return;
    }
    await finishLogin(r.accessToken!);
    nav('/', { replace: true });
  }); };

  const submitCode = (e: FormEvent) => { e.preventDefault(); if (step.kind !== 'mfa') return; run(async () => {
    const r = await api<{ accessToken: string }>('/auth/mfa/verify', { method: 'POST', body: { ticket: step.ticket, code } });
    await finishLogin(r.accessToken);
    nav('/', { replace: true });
  }); };

  const submitForgot = (e: FormEvent) => { e.preventDefault(); run(async () => {
    await api('/auth/forgot-password', { method: 'POST', body: { email } });
    setSent(true);
  }); };

  return (
    <AuthFrame>
      {step.kind === 'password' && (
        <form onSubmit={submitPassword} className="space-y-4">
          <div>
            <h1 className="text-[22px] font-semibold">Sign in</h1>
            <p className="text-muted">Use your work email.</p>
          </div>
          <Field label="Email"><Input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></Field>
          <Field label="Password"><PasswordInput autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <ErrorText error={err} />
          <Button variant="primary" className="w-full" loading={busy}>Sign in</Button>
          <button type="button" onClick={() => { setStep({ kind: 'forgot' }); setErr(null); }} className="text-[12.5px] font-semibold text-brand-700 hover:underline">Forgot password?</button>
        </form>
      )}

      {step.kind === 'mfa' && (
        <form onSubmit={submitCode} className="space-y-4">
          <div>
            <h1 className="text-[22px] font-semibold">{step.setup ? 'Set up 2-step sign-in' : 'Enter code'}</h1>
            <p className="text-muted">{step.setup ? 'Scan with Google or Microsoft Authenticator.' : '6-digit code from your authenticator app.'}</p>
          </div>
          {step.setup && (
            <div className="flex items-center gap-4 rounded-lg border border-line p-3">
              <QRCodeSVG value={step.setup.otpauthUri} size={112} />
              <div className="min-w-0 text-[12px] text-muted">Can't scan? Enter key:<code className="mt-1 block break-all font-mono text-[11.5px] text-ink">{step.setup.secret}</code></div>
            </div>
          )}
          <Field label="Code"><Input inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus className="num tracking-[0.3em]" /></Field>
          <ErrorText error={err} />
          <Button variant="primary" className="w-full" loading={busy}>Verify</Button>
          <button type="button" onClick={() => { setStep({ kind: 'password' }); setCode(''); }} className="text-[12.5px] font-semibold text-muted hover:text-ink">Back</button>
        </form>
      )}

      {step.kind === 'forgot' && (
        <form onSubmit={submitForgot} className="space-y-4">
          <div>
            <h1 className="text-[22px] font-semibold">Reset password</h1>
            <p className="text-muted">We'll email a link valid for 30 minutes.</p>
          </div>
          {sent ? <p className="rounded-md bg-brand-50 px-3 py-2 text-brand-700">If the account exists, a link is on its way.</p> : (
            <>
              <Field label="Email"><Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></Field>
              <ErrorText error={err} />
              <Button variant="primary" className="w-full" loading={busy}>Send link</Button>
            </>
          )}
          <button type="button" onClick={() => { setStep({ kind: 'password' }); setSent(false); }} className="text-[12.5px] font-semibold text-muted hover:text-ink">Back to sign in</button>
        </form>
      )}
    </AuthFrame>
  );
}
