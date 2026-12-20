import { Suspense, useState, useEffect, useRef } from 'react';
import { lazyWithReload } from '../utils/lazyWithReload';
import type { Video, Status } from '../types';
import { updateVideo, deleteVideo, recordPlay, setTodayFlag } from '../api';
import { getTodayDateStr } from '../utils/format';
import { useToast } from './Toast';
import { EditMark, MoreMark, PlayMark, QueueMark, TrashMark } from './IconMarks';
import EditVideoModal from './EditVideoModal';
import ConfirmDialog from './ConfirmDialog';
import ModalLoadingFallback from './ModalLoadingFallback';
import type { PlayerSession } from '../playerTypes';

const STATUS_LABELS: Record<Status, string> = {
  unwatched: '未視聴',
  watching: '視聴中',
  watched: '視聴済',
};

const AiStudyModal = lazyWithReload(() => import('./AiStudyModal'));

// 記憶の腐敗: 視聴済み動画が、最後に想起（再生）してからの経過日数で
// グレースケール化していく。再生すると last_recalled_at が更新され鮮度が戻る。
// 完全には消えないよう上限を設ける（最大70%グレー・透明度0.8）。
const DECAY_FULL_DAYS = 45;
function getDecay(video: Video): { grayscale: number; days: number } {
  if (video.status !== 'watched') return { grayscale: 0, days: 0 };
  const last = video.last_recalled_at || video.updated_at;
  if (!last) return { grayscale: 0, days: 0 };
  const ms = Date.now() - new Date(last.replace(' ', 'T')).getTime();
  const days = Math.floor(ms / 86_400_000);
  if (days <= 0) return { grayscale: 0, days: 0 };
  const grayscale = Math.min(0.7, (days / DECAY_FULL_DAYS) * 0.7);
  return { grayscale, days };
}

interface Props {
  video: Video;
  channelAvatar?: string;
  onUpdated: () => void;
  onOpenPlayer: (session: PlayerSession) => void;
}

export default function VideoCard({ video, channelAvatar, onUpdated, onOpenPlayer }: Props) {
  const [editing, setEditing] = useState(false);
  const [aiStudyOpen, setAiStudyOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const toast = useToast();

  useEffect(() => {
    if (!showMenu) return;
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }, [showMenu]);

  // メニュー外クリックで閉じる
  useEffect(() => {
    if (!showMenu) return;
    const close = () => setShowMenu(false);
    const timer = setTimeout(() => document.addEventListener('click', close), 0);
    return () => { clearTimeout(timer); document.removeEventListener('click', close); };
  }, [showMenu]);

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [],
    );
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);

    if (e.key === 'Escape') {
      e.preventDefault();
      setShowMenu(false);
      menuButtonRef.current?.focus();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;

    e.preventDefault();
    const direction = e.key === 'ArrowDown' ? 1 : -1;
    const nextIndex = (currentIndex + direction + items.length) % items.length;
    items[nextIndex]?.focus();
  };

  const handleStatusBadgeClick = async () => {
    const next: Status = video.status === 'watched' ? 'unwatched' : 'watched';
    try {
      await updateVideo(video.id, { ...video, status: next });
      onUpdated();
    } catch {
      toast.error('ステータスを更新できませんでした');
    }
  };

  const handlePlay = (resumeFrom?: number) => {
    // 再生記録(play_count/連続記録)の失敗は黙って消さず通知する
    recordPlay(video.id).catch(() => toast.error('再生を記録できませんでした'));
    onOpenPlayer({
      mode: { type: 'single', video, initialTime: resumeFrom },
      onClose: onUpdated,
      onWatched: onUpdated,
      launchVisual: {
        youtubeId: video.youtube_id,
        title: video.title,
        channelName: video.channel_name,
        channelAvatar,
        thumbnail: video.thumbnail,
      },
    });
    if (video.status === 'unwatched') {
      updateVideo(video.id, { ...video, status: 'watching' })
        .then(onUpdated)
        .catch(() => toast.error('視聴状態を更新できませんでした'));
    }
  };

  const handleTodayToggle = async () => {
    try {
      await setTodayFlag(video.id, !isToday);
      onUpdated();
    } catch {
      toast.error('今日のキューを更新できませんでした');
    }
  };

  const handleDelete = async () => {
    setConfirmDeleteOpen(false);
    try {
      await deleteVideo(video.id);
      toast.success('動画を削除しました');
      onUpdated();
    } catch {
      toast.error('動画を削除できませんでした');
    }
  };

  const isToday = video.today_date === getTodayDateStr();
  const decay = getDecay(video);
  const recallLabel = decay.days >= 14 ? `${decay.days}日ぶり` : '';
  return (
    <>
      <div className="video-card">
        <div className="video-thumbnail">
          <img loading="lazy"
            src={video.thumbnail || `https://img.youtube.com/vi/${video.youtube_id}/mqdefault.jpg`}
            alt=""
            style={decay.grayscale > 0
              ? { filter: `grayscale(${decay.grayscale})`, opacity: 1 - decay.grayscale * 0.28 }
              : undefined}
            title={decay.days >= 14 ? `最後の想起から${decay.days}日。再生すると記憶が戻ります` : undefined}
          />
          <button className="play-btn" onClick={() => handlePlay()} title="アプリ内で再生" aria-label="再生">
            <PlayMark size={24} />
          </button>
          <button
            type="button"
            className={`status-badge status-${video.status} status-badge-clickable`}
            onClick={handleStatusBadgeClick}
            title={video.status === 'watched' ? 'クリックで未視聴に戻す' : 'クリックで視聴済にする'}
            aria-label={`${STATUS_LABELS[video.status]}。${video.status === 'watched' ? '未視聴に戻す' : '視聴済みにする'}`}
          >
            {STATUS_LABELS[video.status]}
          </button>
          <button
            className={`btn-today-thumb ${isToday ? 'active' : ''}`}
            onClick={e => { e.stopPropagation(); handleTodayToggle(); }}
            title={isToday ? '今日のキューから外す' : '今日のキューに追加'}
            aria-label={isToday ? '今日のキューから外す' : '今日のキューに追加'}
          ><QueueMark size={18} /></button>
        </div>
        <div className="video-info">
          <div className="video-card-primary">
            <div className="video-card-copy">
              <h3 title={video.title}>{video.title}</h3>
              {video.channel_name && <span className="channel-name-label">{video.channel_name}</span>}
            </div>
            {/* 低頻度操作はメニューへ集約し、タイトルと再生を主役にする */}
            <div className="video-menu-wrap">
              <button
                ref={menuButtonRef}
                type="button"
                className="video-menu-btn"
                onClick={e => { e.stopPropagation(); setShowMenu(v => !v); }}
                aria-label="メニュー"
                aria-expanded={showMenu}
                aria-haspopup="menu"
              >
                <MoreMark />
              </button>
              {showMenu && (
                <div
                  ref={menuRef}
                  className="video-menu"
                  role="menu"
                  onClick={e => e.stopPropagation()}
                  onKeyDown={handleMenuKeyDown}
                >
                  <button role="menuitem" onClick={() => { setShowMenu(false); setAiStudyOpen(true); }}>
                    AI学習
                  </button>
                  <button role="menuitem" onClick={() => { setShowMenu(false); setEditing(true); }}>
                    <EditMark size={16} />
                    編集
                  </button>
                  <button role="menuitem" className="video-menu-danger" onClick={() => { setShowMenu(false); setConfirmDeleteOpen(true); }}>
                    <TrashMark size={16} />
                    削除
                  </button>
                </div>
              )}
            </div>
          </div>
          <div className="video-card-secondary" aria-label="動画の補足情報">
            {video.summary && <span className="summary-badge">要約あり</span>}
            {recallLabel && <span className="video-recall-label">{recallLabel}</span>}
          </div>
        </div>
      </div>
      {editing && (
        <EditVideoModal
          video={video}
          onClose={() => setEditing(false)}
          onUpdated={() => { setEditing(false); onUpdated(); }}
        />
      )}
      {aiStudyOpen && (
        <Suspense
          fallback={
            <ModalLoadingFallback
              history
              onClose={() => setAiStudyOpen(false)}
            />
          }
        >
          <AiStudyModal video={video} onClose={() => setAiStudyOpen(false)} />
        </Suspense>
      )}
      {confirmDeleteOpen && (
        <ConfirmDialog
          message={`「${video.title}」を削除しますか？`}
          onConfirm={() => { void handleDelete(); }}
          onCancel={() => setConfirmDeleteOpen(false)}
        />
      )}
    </>
  );
}
