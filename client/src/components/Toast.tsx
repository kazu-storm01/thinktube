import { useState, useEffect, useRef, useCallback, useMemo, createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import { CheckMark, CloseMark, InfoMark } from './IconMarks';

// ── 型定義 ──────────────────────────────────────
type ToastType = 'success' | 'error' | 'info';

interface ToastItem {
  id: number;
  type: ToastType;
  message: string;
  duration: number;
  removing?: boolean;
}

interface ToastContextValue {
  toast: (message: string, type?: ToastType, duration?: number) => void;
  success: (message: string) => void;
  error: (message: string) => void;
  info: (message: string) => void;
}

// ── Context ─────────────────────────────────────
const ToastContext = createContext<ToastContextValue | null>(null);

let nextId = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  // 自動削除タイマーを id 単位で保持し、アンマウント時にまとめて片付ける
  const timersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());

  const removeToast = useCallback((id: number) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    // まず退出アニメーション開始
    setToasts(prev => prev.map(t => t.id === id ? { ...t, removing: true } : t));
    // 300ms後にDOMから削除
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 300);
  }, []);

  // 自動削除タイマーは追加時に各トーストへ一度だけ張る。
  // effect で toasts 全体を見て作り直すと、新規追加のたびに既存トーストの
  // 消滅カウントがリセットされ表示時間が延び続けるため、ここで個別に管理する。
  const addToast = useCallback((message: string, type: ToastType = 'info', duration = 3000) => {
    const id = nextId++;
    setToasts(prev => [...prev, { id, type, message, duration }]);
    timersRef.current.set(id, setTimeout(() => removeToast(id), duration));
  }, [removeToast]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => timers.forEach(clearTimeout);
  }, []);

  // ctx を毎レンダー作り直すと、useToast を deps に含む呼び出し側の
  // useEffect/useCallback が無駄に再実行されるため安定参照にする
  const ctx: ToastContextValue = useMemo(() => ({
    toast: addToast,
    success: (msg: string) => addToast(msg, 'success', 2500),
    error: (msg: string) => addToast(msg, 'error', 4000),
    info: (msg: string) => addToast(msg, 'info', 3000),
  }), [addToast]);

  return (
    <ToastContext.Provider value={ctx}>
      {children}
      {toasts.length > 0 && (
        <div className="toast-container">
          {toasts.map(t => (
            <div
              key={t.id}
              className={`toast toast-${t.type} ${t.removing ? 'toast-exit' : ''}`}
              role={t.type === 'error' ? 'alert' : 'status'}
              aria-live={t.type === 'error' ? 'assertive' : 'polite'}
            >
              <span className="toast-icon">
                {t.type === 'success'
                  ? <CheckMark size={18} />
                  : t.type === 'error'
                    ? <CloseMark size={18} />
                    : <InfoMark size={18} />}
              </span>
              <span className="toast-message">{t.message}</span>
              <button
                type="button"
                className="toast-close"
                onClick={() => removeToast(t.id)}
                aria-label="通知を閉じる"
              >
                <CloseMark size={18} />
              </button>
            </div>
          ))}
        </div>
      )}
    </ToastContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}
