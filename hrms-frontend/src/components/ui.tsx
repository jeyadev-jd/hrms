import { clsx } from 'clsx';
import { Eye, EyeOff, Inbox, Loader2, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { createElement, useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { tt } from '../lib/i18n';

/** Translate when the value is a plain string; JSX passes through (FR-LOC-001). */
const tx = (v: ReactNode) => (typeof v === 'string' ? tt(v) : v);

export const cx = clsx;

/* ---------- buttons ---------- */
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'dark';
const VARIANT: Record<Variant, string> = {
  primary: 'bg-brand text-white shadow-sm hover:bg-brand-600 active:bg-brand-700',
  secondary: 'bg-white text-ink border border-line shadow-[var(--shadow-card)] hover:bg-canvas hover:border-ink-2/20',
  ghost: 'text-ink-2 hover:bg-ink/[.05] hover:text-ink',
  danger: 'bg-white text-danger border border-danger/25 hover:bg-danger/[.06]',
  dark: 'bg-ink text-white hover:bg-ink-2',
};
const SIZE = { sm: 'min-h-10 px-3 sm:min-h-8 text-label gap-1.5', md: 'min-h-11 px-3 sm:min-h-10 sm:px-4 text-sm gap-2', lg: 'min-h-11 px-5 text-sm gap-2' };

export function Button({ variant = 'secondary', size = 'md', loading, className, children, disabled, ...p }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: keyof typeof SIZE; loading?: boolean }) {
  return (
    <button
      {...p}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx('inline-flex max-w-full shrink-0 select-none text-center wrap-anywhere sm:whitespace-nowrap items-center justify-center rounded-lg font-semibold transition-[background,color,border,box-shadow,transform] duration-150 active:translate-y-px disabled:pointer-events-none disabled:opacity-50',
        SIZE[size], VARIANT[variant], className)}
    >
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  );
}

/* ---------- form controls ---------- */
const fieldBase = 'min-w-0 max-w-full rounded-lg border border-control bg-white px-3 text-sm font-normal text-ink transition-[border,box-shadow] placeholder:text-muted hover:border-muted/70 focus:border-brand focus-visible:outline-none focus:ring-3 focus:ring-brand/15 user-invalid:border-danger aria-invalid:border-danger disabled:cursor-not-allowed disabled:bg-canvas disabled:text-muted';
// Callers that pass their own width (w-44, min-w-…, flex-1) keep it; otherwise the control fills its cell.
const sized = (c?: string) => (c && /(^|\s)(w-|min-w-|max-w-|flex-1)/.test(c) ? '' : 'w-full');
const control = fieldBase + ' h-11 sm:h-10';
export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(control, sized(className), className)} />;
export function Select({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...p} className={cx(control, sized(className), 'cursor-pointer appearance-none truncate pe-9', className)}>
      {/* Allow long selected labels to ellipsize independently of the picker arrow. */}
      {'HTMLSelectedContentElement' in window && !p.multiple && (
        <button type="button" className="block w-full truncate text-start">{createElement('selectedcontent')}</button>
      )}
      {children}
    </select>
  );
}
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx(fieldBase, 'w-full min-h-21 py-2.5 leading-relaxed', className)} />;

export function Field({ label, error, hint, children, className }: { label: string; error?: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block min-w-0 max-w-full', className)}>
      <span className="mb-1.5 block text-label font-semibold text-ink-2">{tx(label)}</span>
      {children}
      {error ? <span role="alert" className="mt-1.5 block text-label font-medium text-danger">{error}</span> : hint ? <span className="mt-1.5 block text-xs text-muted">{hint}</span> : null}
    </label>
  );
}

/** Horizontal filter / action bar that sits at the top of a card. */
export const Toolbar = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={cx('toolbar flex flex-wrap items-end gap-3 border-b border-line p-3 sm:px-5 sm:py-4', className)}>{children}</div>
);

/* ---------- surfaces ---------- */
export function Card({ title, sub, action, children, className, pad = true }: { title?: ReactNode; sub?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={cx('min-w-0 overflow-hidden rounded-[var(--radius-card)] border border-line bg-white shadow-[var(--shadow-card)]', className)}>
      {title && (
        <header className="flex min-h-14 flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
          <div className="min-w-0 flex-[1_1_10rem]">
            <h2 className="wrap-anywhere text-base font-bold">{tx(title)}</h2>
            {sub && <p className="mt-0.5 text-label text-muted">{tx(sub)}</p>}
          </div>
          {action && <div className="ms-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">{action}</div>}
        </header>
      )}
      <div className={pad ? 'p-4 sm:p-5' : ''}>{children}</div>
    </section>
  );
}

const TONE = {
  green: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  gray: 'bg-canvas text-ink-2 ring-line',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  red: 'bg-red-50 text-red-700 ring-red-200',
  blue: 'bg-blue-50 text-blue-700 ring-blue-200',
  dark: 'bg-ink text-white ring-ink',
};
export type Tone = keyof typeof TONE;
export const Badge = ({ tone = 'gray', children }: { tone?: Tone; children: ReactNode }) => (
  <span className={cx('inline-flex min-h-6 whitespace-nowrap items-center gap-1 rounded-full px-2 text-xs font-semibold capitalize ring-1 ring-inset', TONE[tone])}>{children}</span>
);

const STATUS_TONE: Record<string, Tone> = {
  approved: 'green', present: 'green', active: 'green', finalised: 'green', paid: 'dark', confirmed: 'red',
  pending: 'amber', review: 'amber', under_review: 'amber', cancel_requested: 'amber', half_day: 'amber', on_notice: 'amber', processing: 'blue', draft: 'gray', open: 'amber', submitted: 'amber',
  rejected: 'red', absent: 'red', terminated: 'red', cancelled: 'gray', dismissed: 'gray', inactive: 'gray',
  on_leave: 'blue', holiday: 'gray', weekly_off: 'gray', on_duty: 'blue',
};
const DOT: Record<Tone, string> = { green: 'bg-emerald-600', gray: 'bg-muted/60', amber: 'bg-amber-500', red: 'bg-red-500', blue: 'bg-blue-500', dark: 'bg-brand-100' };
export const Status = ({ value }: { value: string }) => {
  const t = STATUS_TONE[value] ?? 'gray';
  return <Badge tone={t}><span className={cx('size-1.5 rounded-full', DOT[t])} />{tt(value.replace(/_/g, ' '))}</Badge>;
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
            <td key={c}><Skeleton className={cx(c === 0 ? 'w-36' : c === cols - 1 ? 'ms-auto w-12' : 'w-20', 'opacity-90')} /></td>
          ))}
        </tr>
      ))}
    </>
  );
}

/** Full-page placeholder: header, stat row and a card. */
export function PageLoader() {
  return (
    <div className="animate-fade-in" role="status" aria-label={tt("Loading")}>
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
      <p className="text-sm text-muted">{tt(text)}</p>
      {action}
    </div>
  );
}

/* ---------- page furniture ---------- */
export function PageHeader({ title, sub, actions }: { title: string; sub?: string; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 sm:mb-6 sm:gap-4">
      <div className="min-w-0">
        <h1 className="page-title">{tt(title)}</h1>
        {sub && <p className="mt-1 text-sm text-muted">{tt(sub)}</p>}
      </div>
      {actions && <div className="ms-auto flex max-w-full flex-wrap items-center justify-end gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, sub, accent, icon: Icon, loading }: { label: string; value: ReactNode; sub?: ReactNode; accent?: boolean; icon?: typeof Inbox; loading?: boolean }) {
  return (
    <div className={cx('min-w-0 rounded-[var(--radius-card)] border bg-white p-3 sm:p-5 shadow-[var(--shadow-card)]', accent ? 'border-brand/60 ring-1 ring-brand/20' : 'border-line')}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-label font-semibold text-muted">{label}</span>
        {Icon && <span className={cx('grid size-8 place-items-center rounded-lg', accent ? 'bg-brand-50 text-brand-700' : 'bg-canvas text-ink-2')}><Icon className="size-4" strokeWidth={1.9} /></span>}
      </div>
      {loading ? <Skeleton className="mt-3 h-7 w-24" /> : <div className="num mt-2 wrap-anywhere text-[1.375rem] xl:text-[1.625rem] font-bold leading-none tracking-tight">{value}</div>}
      {sub && <div className="mt-2 text-label text-muted">{sub}</div>}
    </div>
  );
}

export function Table({ head, children, empty, loading, stackOnMobile, emptyText = 'No matching records.' }: { head: ReactNode[]; children: ReactNode; empty?: boolean; loading?: boolean; stackOnMobile?: boolean; emptyText?: string }) {
  // Rows not here yet (e.g. data?.items.map on undefined data) mean the query is still loading.
  const busy = loading ?? children === undefined;
  return (
    <div tabIndex={0} className="w-full min-w-0 focus-visible:-outline-offset-2 overflow-x-auto overscroll-x-contain sm:max-h-[max(16rem,calc(100dvh-16rem))]">
      <table className={cx('w-full text-start', stackOnMobile && !busy && 'record-table')}>
        <thead>
          <tr className="sticky top-0 z-[1] border-b border-line bg-canvas text-label font-semibold text-ink-2">
            {head.map((h, i) => <th key={i} scope="col" className="whitespace-nowrap px-3 py-3 sm:px-4 sm:py-3.5 xl:px-5">{tx(h)}</th>)}
          </tr>
        </thead>
        <tbody className="[&>tr]:border-b [&>tr]:border-line-2 [&>tr:last-child]:border-0 [&_td]:px-3 sm:[&_td]:px-4 xl:[&_td]:px-5 [&_td]:py-3.5 [&_td]:align-middle [&>tr]:transition-colors [&>tr:hover]:bg-brand-50/70">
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
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-3 sm:px-5 text-label text-muted">
      <span className="num">{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}</span>
      <div className="flex flex-wrap items-center gap-2">
        <span className="num">{tt("Page")} {page} of {pages}</span>
        <Button size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>{tt("Previous")}</Button>
        <Button size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>{tt("Next")}</Button>
      </div>
    </div>
  );
}

/** In-page views share their active indicator with route navigation. */
export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: [T, ReactNode][] }) {
  return (
    <div role="tablist" className="tab-bar">
      {items.map(([k, label], index) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} tabIndex={value === k ? 0 : -1}
          onClick={() => onChange(k)}
          onKeyDown={(e) => {
            const last = items.length - 1;
            const next = e.key === 'ArrowRight' ? (index + 1) % items.length
              : e.key === 'ArrowLeft' ? (index + last) % items.length
              : e.key === 'Home' ? 0 : e.key === 'End' ? last : undefined;
            if (next === undefined) return;
            e.preventDefault();
            e.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
            onChange(items[next][0]);
          }}>{label}</button>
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
    <div className="fixed inset-0 z-50 flex animate-fade-in items-end justify-center bg-ink/40 sm:items-start sm:p-4 sm:pt-[6dvh] backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className={cx('flex max-h-[94dvh] w-full animate-pop-in flex-col overflow-hidden rounded-t-2xl sm:max-h-[88dvh] sm:rounded-2xl border border-line bg-white shadow-[var(--shadow-pop)]', width)}>
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-6 sm:py-4">
          <h2 className="text-base font-bold">{title}</h2>
          <button onClick={onClose} aria-label={tt("Close")} className="-me-1.5 shrink-0 rounded-lg p-3 sm:p-1.5 text-muted transition-colors hover:bg-ink/5 hover:text-ink"><X className="size-4" /></button>
        </div>
        <div className="overscroll-contain overflow-y-auto px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-5">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export const ErrorText = ({ error }: { error: unknown }) =>
  error ? <p role="alert" className="animate-fade-in wrap-anywhere rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-label font-medium text-red-700">{(error as Error).message}</p> : null;

/** Password input with show/hide toggle. */
export function PasswordInput({ className, ...p }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input {...p} type={show ? 'text' : 'password'} className={cx(control, 'w-full pe-10', className)} />
      <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? tt("Hide password") : tt("Show password")}
        className="absolute end-1.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted transition-colors hover:bg-ink/5 hover:text-ink">
        {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}
