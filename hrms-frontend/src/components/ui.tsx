import { clsx } from 'clsx';
import { Eye, EyeOff, Inbox, Loader2, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';

export const cx = clsx;

/* ---------- buttons ---------- */
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'dark';
const VARIANT: Record<Variant, string> = {
  primary: 'bg-brand text-ink shadow-[inset_0_-1px_0_rgba(0,0,0,.08)] hover:bg-brand-600 active:bg-brand-700 active:text-white',
  secondary: 'bg-white text-ink border border-line shadow-[var(--shadow-card)] hover:bg-canvas hover:border-ink-2/20',
  ghost: 'text-ink-2 hover:bg-ink/[.05] hover:text-ink',
  danger: 'bg-white text-danger border border-danger/25 hover:bg-danger/[.06]',
  dark: 'bg-ink text-white hover:bg-ink-2',
};
const SIZE = { sm: 'h-8 px-3 text-[12.5px] gap-1.5', md: 'h-9 px-4 text-[13.5px] gap-2', lg: 'h-11 px-5 text-[14px] gap-2' };

export function Button({ variant = 'secondary', size = 'md', loading, className, children, disabled, ...p }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: keyof typeof SIZE; loading?: boolean }) {
  return (
    <button
      {...p}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx('inline-flex select-none items-center justify-center whitespace-nowrap rounded-lg font-semibold transition-[background,color,border,box-shadow,transform] duration-150 active:translate-y-px disabled:pointer-events-none disabled:opacity-50',
        SIZE[size], VARIANT[variant], className)}
    >
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  );
}

/* ---------- form controls ---------- */
const fieldBase = 'h-10 rounded-lg border border-line bg-white px-3 text-[14px] text-ink shadow-[var(--shadow-card)] transition-[border,box-shadow] placeholder:text-muted/70 hover:border-ink-2/25 focus:border-brand-600 focus:outline-none focus:ring-4 focus:ring-brand/20 disabled:cursor-not-allowed disabled:bg-canvas disabled:text-muted';
// Callers that pass their own width (w-44, min-w-…, flex-1) keep it; otherwise the control fills its cell.
const sized = (c?: string) => (c && /(^|\s)(w-|min-w-|max-w-|flex-1)/.test(c) ? '' : 'w-full');
const field = fieldBase + ' w-full';
export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(fieldBase, sized(className), className)} />;
export const Select = ({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(fieldBase, sized(className), 'cursor-pointer appearance-none pr-9', className)}>{children}</select>;
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx(field, 'h-auto min-h-[84px] py-2.5 leading-relaxed', className)} />;

export function Field({ label, error, hint, children, className }: { label: string; error?: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1.5 block text-[12.5px] font-semibold text-ink-2">{label}</span>
      {children}
      {error ? <span className="mt-1.5 block text-[12px] font-medium text-danger">{error}</span> : hint ? <span className="mt-1.5 block text-[12px] text-muted">{hint}</span> : null}
    </label>
  );
}

/** Horizontal filter / action bar that sits at the top of a card. */
export const Toolbar = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={cx('flex flex-wrap items-center gap-2.5 border-b border-line px-5 py-3', className)}>{children}</div>
);

/* ---------- surfaces ---------- */
export function Card({ title, sub, action, children, className, pad = true }: { title?: ReactNode; sub?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={cx('overflow-hidden rounded-[var(--radius-card)] border border-line bg-white shadow-[var(--shadow-card)]', className)}>
      {title && (
        <header className="flex min-h-[52px] items-center justify-between gap-3 border-b border-line px-5 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-[14px] font-bold">{title}</h2>
            {sub && <p className="mt-0.5 text-[12.5px] text-muted">{sub}</p>}
          </div>
          {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
        </header>
      )}
      <div className={pad ? 'p-5' : ''}>{children}</div>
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
  <span className={cx('inline-flex h-[22px] items-center gap-1 rounded-full px-2 text-[11.5px] font-semibold capitalize ring-1 ring-inset', TONE[tone])}>{children}</span>
);

const STATUS_TONE: Record<string, Tone> = {
  approved: 'green', present: 'green', active: 'green', finalised: 'green', paid: 'dark', confirmed: 'red',
  pending: 'amber', review: 'amber', under_review: 'amber', cancel_requested: 'amber', half_day: 'amber', on_notice: 'amber', processing: 'blue', draft: 'gray', open: 'amber', submitted: 'amber',
  rejected: 'red', absent: 'red', terminated: 'red', cancelled: 'gray', dismissed: 'gray', inactive: 'gray',
  on_leave: 'blue', holiday: 'gray', weekly_off: 'gray', on_duty: 'blue',
};
const DOT: Record<Tone, string> = { green: 'bg-brand-600', gray: 'bg-muted/60', amber: 'bg-amber-500', red: 'bg-red-500', blue: 'bg-blue-500', dark: 'bg-brand' };
export const Status = ({ value }: { value: string }) => {
  const t = STATUS_TONE[value] ?? 'gray';
  return <Badge tone={t}><span className={cx('size-1.5 rounded-full', DOT[t])} />{value.replace(/_/g, ' ')}</Badge>;
};

/* ---------- loading ---------- */
export const Spinner = ({ className }: { className?: string }) => <Loader2 className={cx('size-4 animate-spin text-muted', className)} />;
export const Skeleton = ({ className }: { className?: string }) => <span aria-hidden className={cx('skeleton block h-3.5', className)} />;

/** Placeholder rows shaped like the table that is loading. */
export function SkeletonRows({ cols, rows = 6 }: { cols: number; rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <tr key={r} aria-hidden>
          {Array.from({ length: cols }, (_, c) => (
            <td key={c}><Skeleton className={cx(c === 0 ? 'w-36' : c === cols - 1 ? 'ml-auto w-12' : 'w-20', 'opacity-90')} /></td>
          ))}
        </tr>
      ))}
    </>
  );
}

/** Full-page placeholder: header, stat row and a card. */
export function PageLoader() {
  return (
    <div className="animate-fade-in" role="status" aria-label="Loading">
      <Skeleton className="mb-2 h-6 w-56" />
      <Skeleton className="mb-7 h-3.5 w-36" />
      <div className="mb-5 grid grid-cols-2 gap-4 md:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <div key={i} className="rounded-[var(--radius-card)] border border-line bg-white p-5"><Skeleton className="mb-3 w-20" /><Skeleton className="h-6 w-28" /></div>)}
      </div>
      <div className="rounded-[var(--radius-card)] border border-line bg-white p-5">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="mb-4 h-4 last:mb-0" />)}</div>
    </div>
  );
}

export function Empty({ text, action, icon: Icon = Inbox }: { text: string; action?: ReactNode; icon?: typeof Inbox }) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-14 text-center">
      <span className="grid size-11 place-items-center rounded-full bg-canvas ring-1 ring-line"><Icon className="size-5 text-muted" strokeWidth={1.8} /></span>
      <p className="text-[13.5px] text-muted">{text}</p>
      {action}
    </div>
  );
}

/* ---------- page furniture ---------- */
export function PageHeader({ title, sub, actions }: { title: string; sub?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-[24px] font-bold leading-tight tracking-tight">{title}</h1>
        {sub && <p className="mt-1 text-[13.5px] text-muted">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, sub, accent, icon: Icon, loading }: { label: string; value: ReactNode; sub?: ReactNode; accent?: boolean; icon?: typeof Inbox; loading?: boolean }) {
  return (
    <div className={cx('rounded-[var(--radius-card)] border bg-white p-5 shadow-[var(--shadow-card)]', accent ? 'border-brand/60 ring-1 ring-brand/20' : 'border-line')}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-semibold text-muted">{label}</span>
        {Icon && <span className={cx('grid size-8 place-items-center rounded-lg', accent ? 'bg-brand-50 text-brand-700' : 'bg-canvas text-ink-2')}><Icon className="size-4" strokeWidth={1.9} /></span>}
      </div>
      {loading ? <Skeleton className="mt-3 h-7 w-24" /> : <div className="num mt-2 text-[26px] font-bold leading-none tracking-tight">{value}</div>}
      {sub && <div className="mt-2 text-[12.5px] text-muted">{sub}</div>}
    </div>
  );
}

export function Table({ head, children, empty, loading, emptyText = 'Nothing here yet.' }: { head: ReactNode[]; children: ReactNode; empty?: boolean; loading?: boolean; emptyText?: string }) {
  // Rows not here yet (e.g. data?.items.map on undefined data) mean the query is still loading.
  const busy = loading ?? children === undefined;
  return (
    <div className="max-h-[calc(100vh-260px)] min-h-0 overflow-auto overscroll-contain">
      <table className="w-full text-left">
        <thead>
          <tr className="sticky top-0 z-[1] border-b border-line bg-[#f9faf8] text-[11.5px] font-bold uppercase tracking-[0.06em] text-muted">
            {head.map((h, i) => <th key={i} className="whitespace-nowrap px-5 py-3 first:pl-5">{h}</th>)}
          </tr>
        </thead>
        <tbody className="[&>tr]:border-b [&>tr]:border-line-2 [&>tr:last-child]:border-0 [&_td]:px-5 [&_td]:py-3.5 [&_td]:align-middle [&>tr]:transition-colors [&>tr:hover]:bg-brand-50/40">
          {busy ? <SkeletonRows cols={head.length} /> : children}
        </tbody>
      </table>
      {empty && !busy && <Empty text={emptyText} />}
    </div>
  );
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  return (
    <div className="flex items-center justify-between border-t border-line px-5 py-3 text-[12.5px] text-muted">
      <span className="num">{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}</span>
      <div className="flex items-center gap-2">
        <span className="num">Page {page} of {pages}</span>
        <Button size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
        <Button size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
      </div>
    </div>
  );
}

/** Segmented tabs for switching views inside a page. */
export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: [T, ReactNode][] }) {
  return (
    <div role="tablist" className="inline-flex rounded-lg border border-line bg-canvas p-1">
      {items.map(([k, l]) => (
        <button key={k} role="tab" aria-selected={value === k} onClick={() => onChange(k)}
          className={cx('h-8 rounded-md px-3.5 text-[13px] font-semibold transition-all', value === k ? 'bg-white text-ink shadow-[var(--shadow-card)]' : 'text-muted hover:text-ink')}>{l}</button>
      ))}
    </div>
  );
}

export function Modal({ open, onClose, title, children, width = 'max-w-md' }: { open: boolean; onClose: () => void; title: string; children: ReactNode; width?: string }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = prev; };
  }, [open, onClose]);
  if (!open) return null;
  // Portal to <body>: an animated (transformed) page wrapper would otherwise trap position:fixed.
  return createPortal(
    <div className="fixed inset-0 z-50 flex animate-fade-in items-start justify-center bg-ink/40 p-4 pt-[6vh] backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className={cx('flex max-h-[88vh] w-full animate-pop-in flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-[var(--shadow-pop)]', width)}>
        <div className="flex shrink-0 items-center justify-between border-b border-line px-6 py-4">
          <h2 className="text-[16px] font-bold">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="-mr-1.5 rounded-lg p-1.5 text-muted transition-colors hover:bg-ink/5 hover:text-ink"><X className="size-4" /></button>
        </div>
        <div className="overscroll-contain overflow-y-auto px-6 py-5">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export const ErrorText = ({ error }: { error: unknown }) =>
  error ? <p role="alert" className="animate-fade-in rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] font-medium text-red-700">{(error as Error).message}</p> : null;

/** Password input with show/hide toggle. */
export function PasswordInput({ className, ...p }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input {...p} type={show ? 'text' : 'password'} className={cx(field, 'pr-10', className)} />
      <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'}
        className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted transition-colors hover:bg-ink/5 hover:text-ink">
        {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}
