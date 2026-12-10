import { clsx } from 'clsx';
import { Eye, EyeOff, Loader2, X } from 'lucide-react';
import { useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';

export const cx = clsx;

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
const VARIANT: Record<Variant, string> = {
  primary: 'bg-brand text-ink hover:bg-brand-600 border border-brand-600/40',
  secondary: 'bg-white text-ink border border-line hover:border-ink-2/30 hover:bg-canvas',
  ghost: 'text-ink-2 hover:bg-ink/5',
  danger: 'bg-white text-danger border border-danger/30 hover:bg-danger/5',
};

export function Button({ variant = 'secondary', size = 'md', loading, className, children, disabled, ...p }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md'; loading?: boolean }) {
  return (
    <button
      {...p}
      disabled={disabled || loading}
      className={cx('inline-flex items-center justify-center gap-1.5 rounded-md font-semibold transition-colors disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap',
        size === 'sm' ? 'h-7 px-2.5 text-[12.5px]' : 'h-9 px-3.5 text-[13px]', VARIANT[variant], className)}
    >
      {loading && <Loader2 className="size-3.5 animate-spin" />}
      {children}
    </button>
  );
}

const field = 'h-9 w-full rounded-md border border-line bg-white px-2.5 text-[13.5px] placeholder:text-muted/70 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand/25 disabled:bg-canvas';
export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(field, className)} />;
export const Select = ({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(field, 'pr-7', className)}>{children}</select>;
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx(field, 'h-auto min-h-[72px] py-2', className)} />;

export function Field({ label, error, hint, children, className }: { label: string; error?: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1 block text-[12px] font-semibold text-ink-2">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-[12px] text-danger">{error}</span> : hint ? <span className="mt-1 block text-[12px] text-muted">{hint}</span> : null}
    </label>
  );
}

export function Card({ title, action, children, className, pad = true }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={cx('rounded-[var(--radius-card)] border border-line bg-white', className)}>
      {title && (
        <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
          <h2 className="text-[13px] font-semibold">{title}</h2>
          {action}
        </header>
      )}
      <div className={pad ? 'p-4' : ''}>{children}</div>
    </section>
  );
}

const TONE = {
  green: 'bg-brand-50 text-brand-700 ring-brand/30',
  gray: 'bg-canvas text-ink-2 ring-line',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  red: 'bg-red-50 text-red-700 ring-red-200',
  blue: 'bg-blue-50 text-blue-700 ring-blue-200',
  dark: 'bg-ink text-white ring-ink',
};
export type Tone = keyof typeof TONE;
export const Badge = ({ tone = 'gray', children }: { tone?: Tone; children: ReactNode }) => (
  <span className={cx('inline-flex h-5 items-center rounded px-1.5 text-[11.5px] font-semibold ring-1 ring-inset', TONE[tone])}>{children}</span>
);

const STATUS_TONE: Record<string, Tone> = {
  approved: 'green', present: 'green', active: 'green', finalised: 'green', paid: 'dark', confirmed: 'red',
  pending: 'amber', review: 'amber', under_review: 'amber', cancel_requested: 'amber', half_day: 'amber', on_notice: 'amber', processing: 'blue', draft: 'gray', open: 'amber',
  rejected: 'red', absent: 'red', terminated: 'red', cancelled: 'gray', dismissed: 'gray', inactive: 'gray',
  on_leave: 'blue', holiday: 'gray', weekly_off: 'gray', on_duty: 'blue',
};
export const Status = ({ value }: { value: string }) => <Badge tone={STATUS_TONE[value] ?? 'gray'}>{value.replace(/_/g, ' ')}</Badge>;

export const Spinner = ({ className }: { className?: string }) => <Loader2 className={cx('size-4 animate-spin text-muted', className)} />;

export function Empty({ text, action }: { text: string; action?: ReactNode }) {
  return <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-muted">{text}{action}</div>;
}

export function PageHeader({ title, sub, actions }: { title: string; sub?: string; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-[20px] font-semibold leading-tight">{title}</h1>
        {sub && <p className="mt-0.5 text-muted">{sub}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, sub, accent }: { label: string; value: ReactNode; sub?: ReactNode; accent?: boolean }) {
  return (
    <div className={cx('rounded-[var(--radius-card)] border bg-white px-4 py-3', accent ? 'border-brand/50' : 'border-line')}>
      <div className="text-[12px] font-medium text-muted">{label}</div>
      <div className="num mt-1 text-[22px] font-semibold leading-none">{value}</div>
      {sub && <div className="mt-1.5 text-[12px] text-muted">{sub}</div>}
    </div>
  );
}

export function Table({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty?: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left">
        <thead>
          <tr className="border-b border-line text-[11.5px] font-semibold uppercase tracking-wide text-muted">
            {head.map((h, i) => <th key={i} className="whitespace-nowrap px-4 py-2">{h}</th>)}
          </tr>
        </thead>
        <tbody className="[&>tr]:border-b [&>tr]:border-line/70 [&>tr:last-child]:border-0 [&_td]:px-4 [&_td]:py-2.5 [&>tr:hover]:bg-canvas/60">{children}</tbody>
      </table>
      {empty && <Empty text="Nothing here yet." />}
    </div>
  );
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  return (
    <div className="flex items-center justify-between border-t border-line px-4 py-2 text-[12.5px] text-muted">
      <span className="num">{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}</span>
      <div className="flex gap-1">
        <Button size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Prev</Button>
        <Button size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
      </div>
    </div>
  );
}

export function Modal({ open, onClose, title, children, width = 'max-w-md' }: { open: boolean; onClose: () => void; title: string; children: ReactNode; width?: string }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink/30 p-4 pt-[10vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className={cx('w-full rounded-xl border border-line bg-white shadow-[0_12px_40px_-12px_rgba(11,13,12,.25)]', width)}>
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-[14px] font-semibold">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="rounded p-1 text-muted hover:bg-ink/5"><X className="size-4" /></button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

export const ErrorText = ({ error }: { error: unknown }) =>
  error ? <p className="rounded-md bg-red-50 px-3 py-2 text-[12.5px] text-red-700">{(error as Error).message}</p> : null;

/** Password input with show/hide toggle. */
export function PasswordInput({ className, ...p }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input {...p} type={show ? 'text' : 'password'} className={cx(field, 'pr-9', className)} />
      <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'}
        className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-1.5 text-muted hover:text-ink">
        {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}
