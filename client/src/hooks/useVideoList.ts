import { useEffect, useState, useCallback, useRef } from 'react';
import type { Video } from '../types';
import { getDashboard, getErrorMessage, type LearningStats } from '../api';

/** サーバー `server/src/routes/videos.ts` の `CONTINUE_WATCHING_LIMIT` と同じ */
const CONTINUE_WATCHING_DASHBOARD_CAP = 10;

const FILTER_KEY = 'video_list_filters_v1';

interface PersistedFilters {
  search?: string;
  unwatchedOnly?: boolean;
}

function loadFilters(): PersistedFilters {
  try {
    const raw = localStorage.getItem(FILTER_KEY);
    return raw ? JSON.parse(raw) as PersistedFilters : {};
  } catch {
    return {};
  }
}

export function useVideoList() {
  const requestIdRef = useRef(0);
  const [videos, setVideos] = useState<Video[]>([]);
  const [todayVideos, setTodayVideos] = useState<Video[]>([]);
  const [leftoverCount, setLeftoverCount] = useState(0);
  const [continueWatching, setContinueWatching] = useState<Video[]>([]);
  const [reviewVideos, setReviewVideos] = useState<Video[]>([]);
  const initial = loadFilters();
  const [search, setSearch] = useState(initial.search ?? '');
  const [unwatchedOnly, setUnwatchedOnly] = useState(initial.unwatchedOnly ?? false);
  const [stats, setStats] = useState<LearningStats>({
    totalVideos: 0, watchedCount: 0, watchingCount: 0,
    unwatchedCount: 0, thisWeekWatched: 0, streak: 0,
  });
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');

  // 1回のAPI呼び出しで全データ取得（旧: 5回のAPI呼び出し）
  const loadAll = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setLoadError('');
    try {
      const data = await getDashboard({
        search: search || undefined,
        status: unwatchedOnly ? 'unwatched' : undefined,
      });
      if (requestId !== requestIdRef.current) return;
      setVideos(data.videos);
      setTodayVideos(data.today);
      setLeftoverCount(data.leftoverCount ?? 0);
      setContinueWatching(
        data.continueWatching.slice(0, CONTINUE_WATCHING_DASHBOARD_CAP),
      );
      setReviewVideos(data.reviewVideos ?? []);
      if (data.stats) setStats(data.stats);
    } catch (error: unknown) {
      if (requestId !== requestIdRef.current) return;
      setLoadError(navigator.onLine === false
        ? 'オフラインです。接続が戻ってから再試行してください'
        : getErrorMessage(error, '動画を読み込めませんでした'));
    } finally {
      if (requestId === requestIdRef.current) setLoaded(true);
    }
  }, [search, unwatchedOnly]);

  useEffect(() => { loadAll(); }, [loadAll]);

  // 検索条件を localStorage に永続化
  useEffect(() => {
    const data: PersistedFilters = { search, unwatchedOnly };
    try { localStorage.setItem(FILTER_KEY, JSON.stringify(data)); } catch { /* non-critical */ }
  }, [search, unwatchedOnly]);

  const todayIds = new Set(todayVideos.map(v => v.id));

  return {
    videos,
    loaded,
    loadError,
    todayVideos,
    todayIds,
    leftoverCount,
    continueWatching,
    reviewVideos,
    stats,
    search, setSearch,
    unwatchedOnly, setUnwatchedOnly,
    reloadAll: loadAll,
    retryLoad: loadAll,
  };
}
