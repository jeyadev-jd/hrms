import { useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Button, Field, ErrorText, PasswordInput } from '../components/ui';
import { AuthFrame, finishLogin } from './Login';
import { toast } from '../components/toast';
import { call } from '../lib/api-client';
import { tt } from '../lib/i18n';
import { returnLocation } from '../lib/return-location';

/** Used for the forced first-login change and for reset links (#token=; links sent before 31 Dec 2026 use ?token=). */
export default function ChangePassword() {
  const nav = useNavigate();
  const { state, hash, search } = useLocation();
  const [token] = useState(() => new URLSearchParams(hash.slice(1)).get('token') ?? new URLSearchParams(search).get('token'));
  // HP-6: take the token out of the address bar and the browser history once it is read.
  useEffect(() => { if (token) window.history.replaceState(window.history.state, '', window.location.pathname); }, [token]);
  const signedIn = useAuth((s) => !!s.token);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (next !== confirm) return setErr(new Error('Passwords do not match'));
    setBusy(true); setErr(null);
    try {
      if (token) {
        await call('/auth/reset-password', 'post', { body: { token, newPassword: next } });
        toast.ok('Password set. Sign in.');
        nav('/login', { replace: true });
      } else {
        const r = await api<{ accessToken: string }>('/auth/change-password', { method: 'POST', body: { currentPassword: current, newPassword: next } });
        await finishLogin(r.accessToken);
        toast.ok('Password changed');
        nav(returnLocation(state?.from), { replace: true });
      }
    } catch (e) { setErr(e); } finally { setBusy(false); }
  }

  return (
    <AuthFrame>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <h1 className="page-title">{token ? tt("Set password") : tt("New password")}</h1>
          <p className="text-muted">{tt("At least 10 characters. Avoid common words.")}</p>
        </div>
        {!token && signedIn && <Field label={tt("Current password")}><PasswordInput autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>}
        <Field label={tt("New password")}><PasswordInput autoComplete="new-password" minLength={10} required value={next} onChange={(e) => setNext(e.target.value)} /></Field>
        <Field label={tt("Confirm")}><PasswordInput autoComplete="new-password" minLength={10} required value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
        <ErrorText error={err} />
        <Button variant="primary" className="w-full" loading={busy}>{tt("Save")}</Button>
      </form>
    </AuthFrame>
  );
}
