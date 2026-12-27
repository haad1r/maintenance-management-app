import { X } from 'lucide-react';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { IconButton } from './controls';
import { cx } from './cx';

interface Toast {
  id: number;
  text: string;
  kind: 'ok' | 'error';
}
const ToastContext = createContext<(text: string, kind?: Toast['kind']) => void>(() => {});
/** Shows a short message. Errors stay until dismissed. */
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(0);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const remove = (id: number) => setToasts((list) => list.filter((t) => t.id !== id));
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const add = useCallback((text: string, kind: Toast['kind'] = 'ok') => {
    const id = next.current++;
    setToasts((list) => [...list.slice(-2), { id, text, kind }]);
    if (kind === 'ok') timers.current.add(setTimeout(() => remove(id), 4000));
  }, []);
  return (
    <ToastContext value={add}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-6 z-60 flex flex-col items-center gap-2 max-md:bottom-[calc(4.5rem+env(safe-area-inset-bottom))] max-md:px-3">
        {toasts.map((t) => (
          <div key={t.id} role={t.kind === 'error' ? 'alert' : 'status'} className={cx('pointer-events-auto flex items-center gap-3 rounded px-4 py-2 text-white shadow-lg', t.kind === 'error' ? 'bg-danger' : 'bg-ink')}>
            {t.text}
            <IconButton label="Dismiss" onClick={() => remove(t.id)} className="text-white hover:bg-white/20"><X size={16} aria-hidden /></IconButton>
          </div>
        ))}
      </div>
    </ToastContext>
  );
}
