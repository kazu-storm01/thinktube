import { useEffect, useRef, useState } from 'react';
import { savePosition } from '../api';
import { loadYTApi } from '../utils/youtube';
import { useToast } from './Toast';
import { ChevronMark, CloseMark, SparkleMark } from './IconMarks';

interface Props {
  youtubeId: string;
  title: string;
  videoId?: number;
  startTime?: number;
  onClose: () => void;
  onExpand?: (currentTime: number) => void;
  onExpandWithAi?: (currentTime: number) => void;
}

export default function FloatingPlayer({ youtubeId, title, videoId, startTime, onClose, onExpand, onExpandWithAi }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YTPlayer | null>(null);
  const [minimized, setMinimized] = useState(false);
  const toast = useToast();

  useEffect(() => {
    let active = true;
    let timerId: ReturnType<typeof setTimeout> | undefined;
    loadYTApi().then(() => {
      if (!active) return;
      timerId = setTimeout(() => {
        timerId = undefined;
        if (!active || !containerRef.current) return;
        playerRef.current = new window.YT!.Player(containerRef.current, {
          videoId: youtubeId,
          playerVars: { autoplay: 1, rel: 0, playsinline: 1, ...(startTime ? { start: startTime } : {}) },
        });
      }, 0);
    }).catch(() => {
      if (active) toast.error('プレイヤーを読み込めませんでした。通信を確認してもう一度開いてください');
    });
    return () => {
      active = false;
      clearTimeout(timerId);
      if (playerRef.current) {
        try { playerRef.current.destroy(); } catch {}
        playerRef.current = null;
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [youtubeId]);

  // 閉じる前に再生位置を保存する（videoId が渡されている場合のみ）
  const handleClose = async () => {
    if (videoId != null) {
      const seconds = Math.floor(playerRef.current?.getCurrentTime?.() ?? startTime ?? 0);
      if (seconds >= 10) {
        try {
          await savePosition(videoId, seconds);
        } catch {
          toast.error('再生位置を保存できませんでした');
        }
      }
    }
    onClose();
  };

  const handleExpand = () => {
    const currentTime = Math.floor(playerRef.current?.getCurrentTime?.() ?? startTime ?? 0);
    onExpand?.(currentTime);
  };

  const handleExpandWithAi = () => {
    const currentTime = Math.floor(playerRef.current?.getCurrentTime?.() ?? startTime ?? 0);
    onExpandWithAi?.(currentTime);
  };

  return (
    <div className={`floating-player${minimized ? ' floating-player--minimized' : ''}`}>
      <div className="floating-player-header">
        <span className="floating-player-title" title={title}>{title}</span>
        <div className="floating-player-actions">
          {onExpandWithAi && (
            <button className="floating-player-ai" onClick={handleExpandWithAi} title="要約を開く（通常プレーヤーで開く）" aria-label="要約を開く">
              <SparkleMark size={18} />
            </button>
          )}
          {onExpand && (
            <button className="floating-player-expand" onClick={handleExpand} title="通常プレーヤーで再生" aria-label="通常プレーヤーで再生">
              ⊞
            </button>
          )}
          <button
            className="floating-player-minimize"
            onClick={() => setMinimized(v => !v)}
            title={minimized ? '展開' : '最小化'}
            aria-label={minimized ? '展開' : '最小化'}
          >
            <ChevronMark size={18} direction={minimized ? 'up' : 'down'} />
          </button>
          <button className="floating-player-close" onClick={handleClose} title="閉じる" aria-label="閉じる"><CloseMark size={18} /></button>
        </div>
      </div>
      <div className="floating-player-video" hidden={minimized}>
        <div ref={containerRef} style={{ position: 'absolute', inset: 0 }} />
      </div>
    </div>
  );
}
