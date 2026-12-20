import type { CSSProperties } from 'react';
import type { Video, Status } from '../../types';
import type { YouTubePlaylistVideo } from '../../api';
import type { PlayerMode } from '../../playerTypes';

// ── 再生速度の保存 ────────────────────────────────────────────────────────
const PLAYBACK_RATE_KEY = 'preferred_playback_rate';
export const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2];

function playbackRateStorageKey(): string {
  const username = localStorage.getItem('auth_username');
  return username ? `${PLAYBACK_RATE_KEY}:${username}` : PLAYBACK_RATE_KEY;
}

export function loadPreferredRate(): number {
  const stored = localStorage.getItem(playbackRateStorageKey())
    ?? localStorage.getItem(PLAYBACK_RATE_KEY);
  const v = parseFloat(stored ?? '');
  return PLAYBACK_RATES.includes(v) ? v : 1;
}

export function savePreferredRate(rate: number) {
  localStorage.setItem(playbackRateStorageKey(), String(rate));
}

// ── リピート再生の保存 ────────────────────────────────────────────────────
// off: リピートなし / one: 1本リピート / all: キュー・プレイリスト全体リピート
export type RepeatMode = 'off' | 'one' | 'all';
const REPEAT_MODE_KEY = 'preferred_repeat_mode';
const REPEAT_MODES: RepeatMode[] = ['off', 'one', 'all'];

export function loadRepeatMode(): RepeatMode {
  const v = localStorage.getItem(REPEAT_MODE_KEY);
  return v === 'one' || v === 'all' ? v : 'off';
}

export function saveRepeatMode(mode: RepeatMode) {
  localStorage.setItem(REPEAT_MODE_KEY, mode);
}

/** off → one → all → off の順で次のモードを返す */
export function nextRepeatMode(mode: RepeatMode): RepeatMode {
  return REPEAT_MODES[(REPEAT_MODES.indexOf(mode) + 1) % REPEAT_MODES.length];
}

// ── 再生対象の動画リスト導出 ──────────────────────────────────────────────
/** YouTubePlaylistVideo を Video 互換のオブジェクトに変換 */
export function ytToVideo(v: YouTubePlaylistVideo, idx: number): Video {
  return {
    id: -(idx + 1), // 負のIDでDB未登録を示す
    youtube_id: v.youtube_id,
    title: v.title,
    thumbnail: v.thumbnail,
    channel_name: v.channel,
    category: '', tags: '', status: 'unwatched' as Status,
    memo: '', play_count: 0, last_position_seconds: 0,
    today_date: '', created_at: '', updated_at: '',
  };
}

export function getVideos(mode: PlayerMode): Video[] {
  switch (mode.type) {
    case 'single': return [mode.video];
    case 'playlist': return mode.reversed ? [...mode.playlist.videos].reverse() : mode.playlist.videos;
    case 'today': return mode.videos;
    case 'youtube': return mode.videos.map(ytToVideo);
  }
}

export function getInitialIndex(mode: PlayerMode, videos: Video[]): number {
  if (mode.type !== 'today') return 0;
  if (mode.replayWatched) return 0;
  const index = videos.findIndex(v => v.status !== 'watched');
  return index >= 0 ? index : 0;
}

export function findNextUnwatchedIndex(videos: Video[], fromIndex: number, watchedIds: Set<number>): number {
  for (let i = fromIndex + 1; i < videos.length; i += 1) {
    const v = videos[i];
    if (v.status !== 'watched' && !watchedIds.has(v.id)) return i;
  }
  return -1;
}

export function findNextTodayIndex(
  videos: Video[],
  fromIndex: number,
  watchedIds: Set<number>,
  replayWatched = false,
): number {
  if (replayWatched) return fromIndex < videos.length - 1 ? fromIndex + 1 : -1;
  return findNextUnwatchedIndex(videos, fromIndex, watchedIds);
}

// ── クイック質問ポップアップの位置計算 ────────────────────────────────────
const QUICK_ASK_POPUP_MARGIN = 8;
const QUICK_ASK_POPUP_ESTIMATE_H = 260;

/** FAB 近傍の `.player-main` overflow クリップを避けるため viewport 固定配置 */
export function computeQuickAskPopupStyle(fab: HTMLButtonElement): CSSProperties {
  const margin = QUICK_ASK_POPUP_MARGIN;
  const vh = window.innerHeight;
  const vw = window.innerWidth;
  const r = fab.getBoundingClientRect();
  const spaceAbove = r.top - margin;
  const spaceBelow = vh - r.bottom - margin;
  const openAbove =
    spaceAbove >= QUICK_ASK_POPUP_ESTIMATE_H || spaceAbove >= spaceBelow;
  const maxH = Math.min(
    openAbove ? spaceAbove : spaceBelow,
    Math.floor(vh * 0.65),
  );
  const minW = Math.min(Math.max(200, r.width), vw - margin * 2);
  const right = Math.max(margin, vw - r.right);

  if (openAbove) {
    return {
      position: 'fixed',
      right,
      bottom: vh - r.top + margin,
      maxHeight: maxH,
      minWidth: minW,
      maxWidth: vw - margin * 2,
      zIndex: 10_000,
    };
  }
  return {
    position: 'fixed',
    top: r.bottom + margin,
    right,
    maxHeight: maxH,
    minWidth: minW,
    maxWidth: vw - margin * 2,
    zIndex: 10_000,
  };
}
