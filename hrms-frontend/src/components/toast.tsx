import { tt } from '../lib/i18n';
import { create } from 'zustand';
import { CheckCircle2, AlertCircle } from 'lucide-react';

type T = { id: number; text: string; tone: 'ok' | 'err' };
const useToasts = create<{ items: T[]; push: (t: Omit<T, 'id'>) => void }>((set) => ({
  items: [],
  push: (t) => {
    const id = Date.now() + Math.random();
    set((s) => ({ items: [...s.items, { ...t, id }] }));
    setTimeout(() => set((s) => ({ items: s.items.filter((x) => x.id !== id) })), 3500);
  },
}));

export const toast = {
  ok: (text: string) => useToasts.getState().push({ text: tt(text), tone: 'ok' }),
  err: (e: unknown) => useToasts.getState().push({ text: e instanceof Error ? e.message : String(e), tone: 'err' }),
};

export function Toasts() {
  const items = useToasts((s) => s.items);
  return (
    <div className="pointer-events-none fixed bottom-4 end-4 z-[60] flex max-w-[min(28rem,100vw-2rem)] wrap-anywhere flex-col gap-2" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className="pointer-events-auto flex items-center gap-2 rounded-lg bg-ink px-3.5 py-2.5 text-label text-white shadow-lg">
          {t.tone === 'ok' ? <CheckCircle2 className="size-4 text-brand" /> : <AlertCircle className="size-4 text-red-400" />}
          {t.text}
        </div>
      ))}
    </div>
  );
}
