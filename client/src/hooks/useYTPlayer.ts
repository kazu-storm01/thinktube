import { useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';
import { loadYTApi } from '../utils/youtube';

interface Options {
  videoId: string;
  reloadKey?: number;
  autoplay?: boolean;
  startTime?: number;
  onStateChange?: (state: number) => void;
  onReady?: () => void;
  onError?: (code: number) => void;
  externalPlayerRef?: MutableRefObject<YTPlayer | null>;
}

/**
 * YouTube IFrame Player のライフサイクルを管理するフック。
 * 共通ロジック（API読み込み、プレーヤー生成、破棄、動画切替）を集約する。
 */
export function useYTPlayer({
  videoId,
  reloadKey = 0,
  autoplay = true,
  startTime,
  onStateChange,
  onReady,
  onError,
  externalPlayerRef,
}: Options) {
  const containerRef = useRef<HTMLDivElement>(null);
  const internalPlayerRef = useRef<YTPlayer | null>(null);
  const playerRef = externalPlayerRef ?? internalPlayerRef;
  const playerReadyRef = useRef(false);
  const pendingVideoIdRef = useRef<string | null>(null);
  /** loadVideoById の start が効かない場合に onStateChange で一度だけ seekTo する */
  const pendingResumeSeekRef = useRef<number | null>(null);
  /** 最新の開始秒数（videoId 切替時の loadVideoById と onReady の保留読込で共有） */
  const startTimeRef = useRef(startTime);
  // コールバックの最新値をrefで保持（stale closure防止）
  const onStateChangeRef = useRef(onStateChange);
  const onReadyRef = useRef(onReady);
  const onErrorRef = useRef(onError);

  useEffect(() => { startTimeRef.current = startTime; }, [startTime]);
  useEffect(() => { onStateChangeRef.current = onStateChange; }, [onStateChange]);
  useEffect(() => { onReadyRef.current = onReady; }, [onReady]);
  useEffect(() => { onErrorRef.current = onError; }, [onError]);

  // 動画IDが変わったらプレーヤーを更新
  useEffect(() => {
    if (!videoId) return;

    const queueResumeSeek = (startSec: number) => {
      pendingResumeSeekRef.current = startSec > 0 ? startSec : null;
    };

    const onYtStateChange = (data: number) => {
      const pending = pendingResumeSeekRef.current;
      const PS = window.YT?.PlayerState;
      if (pending != null && pending > 0 && PS && (data === PS.PLAYING || data === PS.CUED)) {
        try {
          playerRef.current?.seekTo?.(pending, true);
        } catch { /* non-critical */ }
        pendingResumeSeekRef.current = null;
      }
      onStateChangeRef.current?.(data);
    };

    // 既存プレーヤーがある場合は動画を切り替え
    if (playerRef.current) {
      if (playerReadyRef.current) {
        const startSec = Math.floor(startTimeRef.current ?? 0);
        try {
          if (startSec > 0) {
            queueResumeSeek(startSec);
            playerRef.current.loadVideoById(videoId, startSec);
          } else {
            pendingResumeSeekRef.current = null;
            playerRef.current.loadVideoById(videoId);
          }
        } catch { /* non-critical */ }
      } else {
        pendingVideoIdRef.current = videoId;
      }
      return;
    }

    // プレーヤー新規作成
    playerReadyRef.current = false;
    pendingVideoIdRef.current = null;
    let active = true;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    loadYTApi().then(() => {
      if (!active) return;
      // setTimeout(0) でマクロタスクに延期 — React StrictMode の二重 effect 対策
      timerId = setTimeout(() => {
        timerId = undefined;
        if (!active || !containerRef.current) return;
        const initialStart = Math.floor(startTimeRef.current ?? 0);
        queueResumeSeek(initialStart);
        playerRef.current = new window.YT!.Player(containerRef.current, {
          videoId,
          playerVars: {
            autoplay: autoplay ? 1 : 0,
            rel: 0,
            playsinline: 1,
            ...(initialStart > 0 ? { start: initialStart } : {}),
          },
          events: {
            onReady: () => {
              playerReadyRef.current = true;
              if (pendingVideoIdRef.current) {
                const vid = pendingVideoIdRef.current;
                const startSec = Math.floor(startTimeRef.current ?? 0);
                try {
                  if (startSec > 0) {
                    queueResumeSeek(startSec);
                    playerRef.current?.loadVideoById(vid, startSec);
                  } else {
                    pendingResumeSeekRef.current = null;
                    playerRef.current?.loadVideoById(vid);
                  }
                } catch { /* non-critical */ }
                pendingVideoIdRef.current = null;
              }
              onReadyRef.current?.();
            },
            onStateChange: (event: { data: number }) => {
              onYtStateChange(event.data);
            },
            onError: (event: { data: number }) => {
              onErrorRef.current?.(event.data);
            },
          },
        });
      }, 0);
    }).catch(() => {
      // API本体の読み込み失敗（回線断など）。動画固有のエラーと区別できるよう -1 を渡す
      if (active) onErrorRef.current?.(-1);
    });

    return () => { active = false; clearTimeout(timerId); };
  }, [autoplay, videoId, reloadKey, playerRef]);

  // アンマウント時にプレーヤーを破棄
  useEffect(() => {
    return () => {
      playerReadyRef.current = false;
      pendingVideoIdRef.current = null;
      pendingResumeSeekRef.current = null;
      if (playerRef.current) {
        try { playerRef.current.destroy(); } catch {}
        playerRef.current = null;
      }
    };
  }, [playerRef]);

  return { containerRef, playerRef };
}
