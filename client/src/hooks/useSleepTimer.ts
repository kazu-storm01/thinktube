import { useEffect, useRef, useState } from 'react';

interface WakeLockSentinelLike {
  release: () => Promise<void>;
  released: boolean;
}

/**
 * 寝ながら再生用のスリープタイマー＋画面スリープ抑止（Wake Lock）。
 * - deadline（停止時刻のepoch ms）まで残り秒をカウントし、到達したら onElapsed を一度だけ呼ぶ。
 * - keepScreenOn の間は画面の自動オフを防ぎ、音声が途切れないようにする
 *   （非対応端末では何もしない）。
 */
export function useSleepTimer(opts: {
  deadline: number | null;
  keepScreenOn: boolean;
  onElapsed: () => void;
}): { remainingSec: number | null } {
  const { deadline, keepScreenOn, onElapsed } = opts;
  const [remainingSec, setRemainingSec] = useState<number | null>(null);
  const onElapsedRef = useRef(onElapsed);
  useEffect(() => { onElapsedRef.current = onElapsed; }, [onElapsed]);

  // カウントダウン
  useEffect(() => {
    if (deadline == null) {
      setRemainingSec(null);
      return;
    }
    let fired = false;
    const tick = () => {
      const left = Math.max(0, Math.round((deadline - Date.now()) / 1000));
      setRemainingSec(left);
      if (left <= 0 && !fired) {
        fired = true;
        clearInterval(id);
        onElapsedRef.current();
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [deadline]);

  // Wake Lock（画面スリープ抑止）
  useEffect(() => {
    if (!keepScreenOn) return;
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
    };
    if (!nav.wakeLock) return;

    let sentinel: WakeLockSentinelLike | null = null;
    let cancelled = false;

    const acquire = async () => {
      try {
        const s = await nav.wakeLock!.request('screen');
        if (cancelled) { void s.release(); return; }
        sentinel = s;
      } catch {
        /* 非対応・権限なしなどは無視 */
      }
    };

    // Wake Lock はタブが背面に回ると解放されるため、戻ったら取り直す
    const onVisible = () => {
      if (document.visibilityState === 'visible') void acquire();
    };

    void acquire();
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      if (sentinel && !sentinel.released) void sentinel.release();
    };
  }, [keepScreenOn]);

  return { remainingSec };
}
