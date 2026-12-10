import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Button, ErrorText, Field, PasswordInput } from '../components/ui';
import { AuthFrame, finishLogin } from './Login';
import { toast } from '../components/toast';

/** Used for the forced first-login change and for reset links (?token=). */
export default function ChangePassword() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const token = params.get('token');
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
        await api('/auth/reset-password', { method: 'POST', body: { token, newPassword: next } });
        toast.ok('Password set. Sign in.');
        nav('/login', { replace: true });
      } else {
        const r = await api<{ accessToken: string }>('/auth/change-password', { method: 'POST', body: { currentPassword: current, newPassword: next } });
        await finishLogin(r.accessToken);
        toast.ok('Password changed');
        nav('/', { replace: true });
      }
    } catch (e) { setErr(e); } finally { setBusy(false); }
  }

  return (
    <AuthFrame>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <h1 className="text-[22px] font-semibold">{token ? 'Set password' : 'New password'}</h1>
          <p className="text-muted">At least 10 characters. Avoid common words.</p>
        </div>
        {!token && signedIn && <Field label="Current password"><PasswordInput autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>}
        <Field label="New password"><PasswordInput autoComplete="new-password" minLength={10} required value={next} onChange={(e) => setNext(e.target.value)} /></Field>
        <Field label="Confirm"><PasswordInput autoComplete="new-password" minLength={10} required value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
        <ErrorText error={err} />
        <Button variant="primary" className="w-full" loading={busy}>Save</Button>
      </form>
    </AuthFrame>
  );
}
