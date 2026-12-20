import { useEffect, useMemo, useRef, useState } from 'react';
import type { Video } from '../types';
import { setTodayFlag, clearTodayQueue, carryOverTodayQueue, getSubscriptions, recordPlay, getGhosts, dismissGhost, type ChannelSubscription } from '../api';
import { useAuth } from '../context/AuthContext';
import { importFavoriteUploads } from '../utils/favoriteAutoImport';
import { useVideoList } from '../hooks/useVideoList';
import { formatTime, parseSqliteDate } from '../utils/format';
import VideoCard from './VideoCard';
import LearningCalendar from './LearningCalendar';
import ConfirmDialog from './ConfirmDialog';
import { useToast } from './Toast';
import type { PlayerSession } from '../playerTypes';
import { CheckMark, ChevronMark, CloseMark, LibraryMark, PlayMark, PlusMark, QueueMark, VideoMark } from './IconMarks';

interface Props {
  onOpenPlayer: (session: PlayerSession) => void;
  /** アプリショートカット「今日のキューを再生」からの起動時に true */
  autoPlayToday?: boolean;
  onAutoPlayConsumed?: () => void;
  /** 空状態などから「動画を追加」モーダルを開く */
  onAddVideo?: () => void;
}

function initialResumeSeconds(v: Video): number | undefined {
  const t = Math.floor(Number(v.last_position_seconds) || 0);
  return t > 0 ? t : undefined;
}

function sortTodayQueue(videos: Video[]): Video[] {
  return videos
    .map((video, index) => ({ video, index }))
    .sort((a, b) => {
      const aw = a.video.status === 'watched' ? 1 : 0;
      const bw = b.video.status === 'watched' ? 1 : 0;
      return aw - bw || a.index - b.index;
    })
    .map(item => item.video);
}

function pickTodaySuggestions(videos: Video[]): Video[] {
  return videos
    .filter(v => v.status !== 'watched')
    .map(video => {
      const resumeScore = Math.floor(Number(video.last_position_seconds) || 0) > 0 ? 2 : 0;
      const statusScore = video.status === 'watching' ? 3 : 0;
      const recentScore = parseSqliteDate(video.created_at).getTime() / 1_000_000_000_000;
      return { video, score: statusScore + resumeScore + recentScore };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(item => item.video);
}

function todaySuggestionReason(video: Video): string {
  if (Math.floor(Number(video.last_position_seconds) || 0) > 0) return '続きから';
  if (video.status === 'watching') return '視聴中';
  return '最近追加';
}

export default function VideoList({ onOpenPlayer, autoPlayToday, onAutoPlayConsumed, onAddVideo }: Props) {
  const [todayOpen, setTodayOpen] = useState(true);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [todayUpdatingIds, setTodayUpdatingIds] = useState<Set<number>>(new Set());
  const todayUpdatingIdsRef = useRef<Set<number>>(new Set());
  // 登録チャンネル（アバター表示と、お気に入りの新着自動取込・表紙の「新着」素材に使う）
  const [subscriptions, setSubscriptions] = useState<ChannelSubscription[]>([]);
  const autoImportRanRef = useRef(false);
  const { user } = useAuth();
  // 発掘: 30日以上放置された未視聴（旧・亡霊）。表紙の材料として使う
  const [ghosts, setGhosts] = useState<Video[]>([]);
  const carryOverRanRef = useRef(false);
  const toast = useToast();

  useEffect(() => {
    getSubscriptions()
      .then(setSubscriptions)
      .catch(() => { /* non-critical: アイコンは頭文字フォールバック */ });
    getGhosts()
      .then(setGhosts)
      .catch(() => { /* non-critical: 発掘は表紙の一材料にすぎない */ });
  }, []);

  const channelAvatars = useMemo(() => {
    const map: Record<string, string> = {};
    subscriptions.forEach(s => { if (s.thumbnail) map[s.title] = s.thumbnail; });
    return map;
  }, [subscriptions]);

  const favoriteChannels = useMemo(
    () => new Set(subscriptions.filter(s => s.favorite).map(s => s.title)),
    [subscriptions],
  );

  const {
    videos, loaded, loadError, todayVideos, todayIds, leftoverCount, continueWatching, reviewVideos,
    search, setSearch,
    unwatchedOnly, setUnwatchedOnly,
    reloadAll, retryLoad,
    stats,
  } = useVideoList();

  // お気に入りチャンネルの新着を1日1回だけ自動でライブラリへ取り込む
  useEffect(() => {
    if (subscriptions.length === 0 || autoImportRanRef.current) return;
    autoImportRanRef.current = true;
    importFavoriteUploads(subscriptions, user?.username ?? 'anon')
      .then(n => {
        if (n > 0) {
          toast.info(`お気に入りの新着${n}本をライブラリに追加しました`);
          reloadAll();
        }
      })
      .catch(() => { /* 自動取込は静かに諦め、翌日のスタンプで再試行される */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subscriptions]);

  const todayQueueVideos = sortTodayQueue(todayVideos);
  const nonTodayVideos = videos.filter(v => !todayIds.has(v.id));
  const showingDefaultList = !search && !unwatchedOnly;
  const continueLaneVideos = continueWatching.filter(v => !todayIds.has(v.id));
  const continueIds = new Set(continueLaneVideos.map(v => v.id));
  const todaySuggestions = todayQueueVideos.length === 0 && showingDefaultList
    ? pickTodaySuggestions(nonTodayVideos.filter(v => !continueIds.has(v.id)))
    : [];
  // お気に入りチャンネルの新着（48時間以内・未視聴）。新鮮なうちに表紙で薦める
  const FRESH_HOURS = 48;
  const freshPick = favoriteChannels.size === 0 ? undefined : nonTodayVideos
    .filter(v => v.status === 'unwatched'
      && favoriteChannels.has(v.channel_name)
      && Date.now() - parseSqliteDate(v.created_at).getTime() <= FRESH_HOURS * 3_600_000)
    .sort((a, b) => parseSqliteDate(b.created_at).getTime() - parseSqliteDate(a.created_at).getTime())[0];

  // 表紙（今日はこれ）: 開いて3秒で「次にやる1本」を1枚だけ示す。
  // 優先度: 今日のキューの未視聴 > そろそろ復習 > 新着 > 続きから > 発掘 > 候補
  type HeroSource = 'queue' | 'review' | 'fresh' | 'continue' | 'excavate' | 'suggestion' | 'rewatch';
  const heroPick = ((): { video: Video; reason: string; source: HeroSource } | null => {
    if (!showingDefaultList) return null;
    const queueNext = todayQueueVideos.find(v => v.status !== 'watched');
    if (queueNext) return { video: queueNext, reason: '今日のキュー', source: 'queue' };
    if (reviewVideos.length > 0) {
      const r = reviewVideos[0];
      const score = r.last_total_count ? ` · 前回 ${r.last_correct_count}/${r.last_total_count}` : '';
      return { video: r, reason: `そろそろ復習${score}`, source: 'review' };
    }
    if (freshPick) return { video: freshPick, reason: `新着 · ${freshPick.channel_name}`, source: 'fresh' };
    if (continueLaneVideos.length > 0) return { video: continueLaneVideos[0], reason: '続きから', source: 'continue' };
    if (ghosts.length > 0) return { video: ghosts[0], reason: '発掘', source: 'excavate' };
    if (todaySuggestions.length > 0) {
      return { video: todaySuggestions[0], reason: todaySuggestionReason(todaySuggestions[0]), source: 'suggestion' };
    }
    // 全部視聴済みで復習期限もまだ、の日でも表紙は絶やさない:
    // 最後の接触が最も古い視聴済みから「もう一度」を1本選ぶ
    const rewatch = nonTodayVideos
      .filter(v => v.status === 'watched' && !continueIds.has(v.id))
      .sort((a, b) => parseSqliteDate(a.updated_at).getTime() - parseSqliteDate(b.updated_at).getTime())[0];
    if (rewatch) return { video: rewatch, reason: 'もう一度', source: 'rewatch' };
    return null;
  })();
  const heroId = heroPick?.video.id ?? -1;
  const libraryVideos = showingDefaultList
    ? nonTodayVideos.filter(v => !continueIds.has(v.id) && !(heroPick?.source === 'suggestion' && v.id === heroId))
    : nonTodayVideos;
  const todayWatched = todayQueueVideos.filter(v => v.status === 'watched').length;
  const todayRemaining = todayQueueVideos.length - todayWatched;
  const todayProgressPct = todayQueueVideos.length > 0
    ? Math.round((todayWatched / todayQueueVideos.length) * 100)
    : 0;

  const getLaunchVisual = (v: Video) => ({
    youtubeId: v.youtube_id,
    title: v.title,
    channelName: v.channel_name,
    channelAvatar: channelAvatars[v.channel_name],
    thumbnail: v.thumbnail,
  });

  const openTodayQueue = (queue: Video[], initialRadioMode = false, replayWatched = false) => {
    onOpenPlayer({
      mode: { type: 'today', videos: queue, replayWatched, onVideoWatched: () => reloadAll() },
      onClose: reloadAll,
      initialRadioMode,
      launchVisual: getLaunchVisual(queue.find(v => v.status !== 'watched') ?? queue[0]),
    });
  };

  const openSingleVideo = (v: Video, resumeFrom?: number) => {
    onOpenPlayer({
      mode: { type: 'single', video: v, initialTime: resumeFrom },
      onClose: reloadAll,
      onWatched: reloadAll,
      launchVisual: getLaunchVisual(v),
    });
  };

  // 表紙の再生: 出どころに応じた自然な開き方をする。
  // キュー以外は単体再生のため、再生記録(play_count/連続記録)をここで打つ
  const playHero = () => {
    if (!heroPick) return;
    const v = heroPick.video;
    if (heroPick.source === 'queue') {
      openTodayQueue(todayQueueVideos, false, false);
      return;
    }
    recordPlay(v.id).catch(() => toast.error('再生を記録できませんでした'));
    if (heroPick.source === 'review' || heroPick.source === 'rewatch') {
      openSingleVideo(v);
      return;
    }
    openSingleVideo(v, initialResumeSeconds(v));
  };

  // 発掘（30日放置）を「もう追わない」ことにする（旧・亡霊の供養）
  const dismissHeroGhost = async (videoId: number) => {
    try {
      await dismissGhost(videoId);
      setGhosts(prev => prev.filter(g => g.id !== videoId));
      toast.success('供養しました');
    } catch {
      toast.error('供養できませんでした');
    }
  };

  // 今日のキューから1本だけランダムに再生する（未視聴優先、なければキュー全体から）
  const playRandomFromToday = (queue: Video[]) => {
    const unwatched = queue.filter(v => v.status !== 'watched');
    const candidates = unwatched.length > 0 ? unwatched : queue;
    if (candidates.length === 0) {
      toast.error('再生できる動画がありません');
      return;
    }
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    openSingleVideo(pick);
  };

  // 昨日の残りは聞かずに自動で今日へ繰り越す（管理作業をユーザーにさせない）。
  // 外したい動画は今日のキューの「外す」でいつでも整理できる
  useEffect(() => {
    if (!loaded || leftoverCount === 0 || carryOverRanRef.current) return;
    carryOverRanRef.current = true;
    carryOverTodayQueue()
      .then(() => {
        toast.info(`昨日の残り${leftoverCount}本を今日のキューに繰り越しました`);
        reloadAll();
      })
      .catch(() => toast.error('昨日の残りを繰り越せませんでした'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, leftoverCount]);

  // ショートカット起動時、初回ロード完了後に今日のキューを自動再生
  useEffect(() => {
    if (!autoPlayToday || !loaded) return;
    onAutoPlayConsumed?.();
    const queue = sortTodayQueue(todayVideos);
    openTodayQueue(queue, false, queue.every(v => v.status === 'watched'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPlayToday, loaded]);

  const updateTodayState = async (videoId: number, enabled: boolean) => {
    if (todayUpdatingIdsRef.current.has(videoId)) return;
    todayUpdatingIdsRef.current.add(videoId);
    setTodayUpdatingIds(prev => new Set(prev).add(videoId));
    try {
      await setTodayFlag(videoId, enabled);
      await reloadAll();
      if (enabled) setTodayOpen(true);
    } catch {
      toast.error(enabled ? '追加できませんでした' : '今日のキューから外せませんでした');
    } finally {
      todayUpdatingIdsRef.current.delete(videoId);
      setTodayUpdatingIds(prev => {
        const next = new Set(prev);
        next.delete(videoId);
        return next;
      });
    }
  };

  if (!loaded) {
    return (
      <div className="skeleton-page" role="status" aria-label="読み込み中">
        <div className="skeleton skeleton-lane" />
        <div className="skeleton skeleton-lane" />
        <div className="skeleton-grid" aria-hidden="true">
          {Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton skeleton-card" />)}
        </div>
      </div>
    );
  }

  return (
    <div>
      {heroPick && (
        <section className="today-hero" aria-label="今日のおすすめ">
          <button
            type="button"
            className="today-hero-media"
            onClick={playHero}
            aria-label={`${heroPick.video.title}を再生`}
          >
            {/* 表紙は最初に目に入る1枚なので優先読み込み+高解像度 */}
            <img
              src={heroPick.video.thumbnail || `https://img.youtube.com/vi/${heroPick.video.youtube_id}/hqdefault.jpg`}
              alt=""
              fetchPriority="high"
            />
            <span className="today-hero-scrim" aria-hidden="true" />
            <span className="today-hero-text">
              <span className="today-hero-reason">{heroPick.reason}</span>
              <span className="today-hero-title">{heroPick.video.title}</span>
            </span>
          </button>
          <div className="today-hero-actions">
            <button type="button" className="btn-primary today-hero-play" onClick={playHero}>
              <PlayMark size={18} /> 今すぐ観る
            </button>
            {heroPick.source === 'excavate' ? (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => void dismissHeroGhost(heroPick.video.id)}
              >
                供養する
              </button>
            ) : heroPick.source !== 'queue' && (
              <button
                type="button"
                className="btn-secondary"
                disabled={todayUpdatingIds.has(heroPick.video.id)}
                onClick={() => void updateTodayState(heroPick.video.id, true)}
              >
                今日のキューへ
              </button>
            )}
          </div>
        </section>
      )}

      <LearningCalendar stats={stats} />

      {todayQueueVideos.length > 0 && (
        <div className="home-lane home-lane--today">
          <div className="home-lane-header">
            <button
              type="button"
              className="home-lane-header-toggle"
              aria-expanded={todayOpen}
              aria-controls="today-queue-panel"
              id="today-queue-heading"
              onClick={() => setTodayOpen(v => !v)}
            >
              <span className="home-lane-icon"><QueueMark /></span>
              <span className="home-lane-title">今日のキュー</span>
              <span className="home-lane-toggle" aria-hidden="true">
                <ChevronMark size={18} direction={todayOpen ? 'up' : 'down'} />
              </span>
            </button>
            <div className="home-lane-header-extra">
              <span className="home-lane-count">{todayRemaining}本残り</span>
              <button
                type="button"
                className="today-play-all-btn"
                onClick={e => {
                  e.stopPropagation();
                  openTodayQueue(todayQueueVideos, false, todayRemaining === 0);
                }}
              >
                <PlayMark size={18} /> {todayRemaining === 0 ? 'もう一度再生' : 'まとめて再生'}
              </button>
              <details className="today-more-menu">
                <summary aria-label="今日のキューのその他の操作">その他</summary>
                <div className="today-more-menu-popover">
                  <button
                    type="button"
                    onClick={e => {
                      e.currentTarget.closest('details')?.removeAttribute('open');
                      playRandomFromToday(todayQueueVideos);
                    }}
                  >
                    ランダム1本
                  </button>
                  <button
                    type="button"
                    onClick={e => {
                      e.currentTarget.closest('details')?.removeAttribute('open');
                      openTodayQueue(todayQueueVideos, true, todayRemaining === 0);
                    }}
                  >
                    教育ラジオ
                  </button>
                  <button
                    type="button"
                    onClick={e => {
                      e.currentTarget.closest('details')?.removeAttribute('open');
                      setConfirmClearOpen(true);
                    }}
                  >
                    キューをクリア
                  </button>
                </div>
              </details>
            </div>
          </div>
          {todayQueueVideos.length > 1 && (
            <div
              className="today-progress-bar-wrap"
              role="progressbar"
              aria-label="今日のキューの進捗"
              aria-valuemin={0}
              aria-valuemax={todayQueueVideos.length}
              aria-valuenow={todayWatched}
              aria-valuetext={`${todayWatched}/${todayQueueVideos.length}本完了`}
            >
              <div className="today-progress-bar-track" title={`${todayWatched}/${todayQueueVideos.length} 完了`}>
                <div
                  className={`today-progress-bar-fill${todayProgressPct === 100 ? ' complete' : ''}`}
                  style={{ width: `${todayProgressPct}%` }}
                />
              </div>
            </div>
          )}
          <div
            id="today-queue-panel"
            className="home-lane-body--rail"
            role="region"
            aria-labelledby="today-queue-heading"
            hidden={!todayOpen}
          >
            {todayQueueVideos.map(v => {
              const pos = Math.floor(Number(v.last_position_seconds) || 0);
              const done = v.status === 'watched';
              const open = () => openSingleVideo(v, done ? undefined : initialResumeSeconds(v));
              return (
                <div
                  key={v.id}
                  className={`home-lane-rail-card ${done ? 'home-lane-rail-card--done' : ''}`}
                  title={v.title}
                >
                  <button
                    type="button"
                    className="home-lane-rail-open"
                    onClick={open}
                    aria-label={`${v.title}を再生`}
                  >
                    <span className="home-lane-rail-thumb">
                      <img
                        loading="lazy"
                        src={v.thumbnail || `https://img.youtube.com/vi/${v.youtube_id}/mqdefault.jpg`}
                        alt=""
                      />
                      {done
                        ? <span className="home-lane-rail-done" aria-hidden="true"><CheckMark /></span>
                        : <span className="home-lane-rail-play" aria-hidden="true"><PlayMark /></span>
                      }
                      {pos > 0 && !done && (
                        <span className="home-lane-rail-time">{formatTime(v.last_position_seconds)}</span>
                      )}
                    </span>
                    <span className="home-lane-rail-meta">
                      <span className="home-lane-rail-title">{v.title}</span>
                      {done && <span className="home-lane-rail-status">視聴済</span>}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="home-lane-rail-dismiss"
                    onClick={() => void updateTodayState(v.id, false)}
                    disabled={todayUpdatingIds.has(v.id)}
                    title="今日のキューから外す"
                    aria-label="今日のキューから外す"
                  ><CloseMark size={18} /></button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="home-lane-header library-header">
        <span className="home-lane-icon"><LibraryMark /></span>
        <span className="home-lane-title" id="library-heading" role="heading" aria-level={2}>
          ライブラリ
        </span>
        <div className="home-lane-header-extra">
          <span className="home-lane-count">{libraryVideos.length}本</span>
        </div>
      </div>

      <div className="filters">
        <div className="filter-primary-row">
          <input
            type="search"
            className="filter-search"
            placeholder="動画・チャンネル・タグを検索"
            aria-label="ライブラリを検索"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          <button
            type="button"
            className={`quick-filter-chip ${unwatchedOnly ? 'active' : ''}`}
            aria-pressed={unwatchedOnly}
            onClick={() => setUnwatchedOnly(v => !v)}
          >
            未視聴
          </button>
        </div>
      </div>

      {loadError ? (
        <div className="load-error" role="alert">
          <span>{loadError}</span>
          <button type="button" className="btn-secondary" onClick={() => void retryLoad()}>
            再試行
          </button>
        </div>
      ) : libraryVideos.length === 0 ? (
        search || unwatchedOnly ? (
          <p className="empty">条件に一致する動画がありません</p>
        ) : heroPick != null || todayQueueVideos.length > 0 ? (
          <p className="empty">未整理の動画はありません</p>
        ) : (
          <div className="empty-state">
            <div className="empty-state-icon"><VideoMark size={40} /></div>
            <h3 className="empty-state-title">まず動画を追加しよう</h3>
            <p className="empty-state-body">
              YouTubeのURLを貼り付けて、最初の学習を始めましょう。
            </p>
            <ol className="empty-state-steps" aria-label="使い始める手順">
              <li>動画を追加</li>
              <li>今日のキューへ</li>
              <li>再生して栞を保存</li>
            </ol>
            <div className="empty-state-actions">
              <button
                className="btn-primary"
                onClick={() => onAddVideo?.()}
              >
                <PlusMark size={18} /> 動画を追加
              </button>
            </div>
          </div>
        )
      ) : (
        <div className="video-grid">
          {libraryVideos.map(v => (
            <div key={v.id} className="video-card-wrap">
              <VideoCard
                video={v}
                channelAvatar={channelAvatars[v.channel_name]}
                onUpdated={reloadAll}
                onOpenPlayer={onOpenPlayer}
              />
            </div>
          ))}
        </div>
      )}
      {confirmClearOpen && (
        <ConfirmDialog
          message={`今日のキュー ${todayQueueVideos.length} 件をすべてクリアしますか？`}
          confirmLabel="クリア"
          onConfirm={async () => {
            setConfirmClearOpen(false);
            try {
              await clearTodayQueue();
              toast.success('今日のキューをクリアしました');
              reloadAll();
            } catch {
              toast.error('クリアできませんでした');
            }
          }}
          onCancel={() => setConfirmClearOpen(false)}
        />
      )}
    </div>
  );
}
