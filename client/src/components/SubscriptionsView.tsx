import { useEffect, useState, useCallback, useRef } from 'react';
import {
  getSubscriptions, subscribeChannel, unsubscribeChannel, setSubscriptionFavorite,
  searchChannels, getPlaylistVideos, getRegisteredYoutubeIds,
  createVideo, getErrorMessage,
} from '../api';
import type { ChannelSubscription, YouTubeChannel, YouTubePlaylistVideo } from '../api';
import { useToast } from './Toast';
import { PlusMark, VideoMark, StarMark } from './IconMarks';
import ConfirmDialog from './ConfirmDialog';

export default function SubscriptionsView() {
  const toast = useToast();
  const [subs, setSubs] = useState<ChannelSubscription[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [subsError, setSubsError] = useState('');
  const [selected, setSelected] = useState<ChannelSubscription | null>(null);

  // 新着動画
  const [videos, setVideos] = useState<YouTubePlaylistVideo[]>([]);
  const [videosLoading, setVideosLoading] = useState(false);
  const [videosError, setVideosError] = useState('');
  const [registeredIds, setRegisteredIds] = useState<Set<string>>(new Set());
  const [addingId, setAddingId] = useState<string | null>(null);
  const [hideAdded, setHideAdded] = useState(false);
  const [bulkAdding, setBulkAdding] = useState(false);

  // チャンネル追加（検索）
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<YouTubeChannel[]>([]);
  const [searchError, setSearchError] = useState('');
  const searchRequestIdRef = useRef(0);
  const videosRequestIdRef = useRef(0);

  const [confirmRemove, setConfirmRemove] = useState<ChannelSubscription | null>(null);

  const loadSubs = useCallback(async (autoSelect: boolean) => {
    setSubsError('');
    try {
      const data = await getSubscriptions();
      setSubs(data);
      if (autoSelect && data.length > 0) setSelected(prev => prev ?? data[0]);
    } catch {
      setSubsError('登録チャンネルを読み込めませんでした');
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => { loadSubs(true); }, [loadSubs]);

  const loadVideos = useCallback(async (sub: ChannelSubscription) => {
    const requestId = ++videosRequestIdRef.current;
    setVideosLoading(true);
    setVideosError('');
    try {
      const [data, ids] = await Promise.all([
        getPlaylistVideos(sub.uploads_playlist_id),
        getRegisteredYoutubeIds(),
      ]);
      if (requestId !== videosRequestIdRef.current) return;
      setVideos(data.videos);
      setRegisteredIds(new Set(ids));
    } catch (e: unknown) {
      if (requestId !== videosRequestIdRef.current) return;
      setVideosError(getErrorMessage(e, '新着を読み込めませんでした'));
    } finally {
      if (requestId === videosRequestIdRef.current) setVideosLoading(false);
    }
  }, []);

  // 選択チャンネルの新着を取得
  useEffect(() => {
    if (!selected) {
      videosRequestIdRef.current++;
      setVideos([]);
      setVideosError('');
      setVideosLoading(false);
      return;
    }
    void loadVideos(selected);
  }, [selected, loadVideos]);

  const toggleFavorite = async (sub: ChannelSubscription) => {
    const next = !sub.favorite;
    const apply = (fav: boolean) => {
      setSubs(prev => {
        const updated = prev.map(x => (x.id === sub.id ? { ...x, favorite: fav ? 1 : 0 } : x));
        return [...updated].sort((a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0));
      });
      setSelected(prev => (prev?.id === sub.id ? { ...prev, favorite: fav ? 1 : 0 } : prev));
    };
    apply(next); // 楽観更新
    try {
      await setSubscriptionFavorite(sub.id, next);
    } catch {
      apply(!next);
      toast.error('お気に入りを更新できませんでした');
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const searchQuery = query.trim();
    if (!searchQuery) return;
    const requestId = ++searchRequestIdRef.current;
    setSearching(true);
    setSearchError('');
    setResults([]);
    try {
      const data = await searchChannels(searchQuery);
      if (requestId !== searchRequestIdRef.current) return;
      setResults(data);
      if (data.length === 0) setSearchError('チャンネルが見つかりませんでした');
    } catch (e: unknown) {
      if (requestId !== searchRequestIdRef.current) return;
      setSearchError(getErrorMessage(e, 'チャンネルを検索できませんでした'));
    } finally {
      if (requestId === searchRequestIdRef.current) setSearching(false);
    }
  };

  const handleSubscribe = async (ch: YouTubeChannel) => {
    try {
      const created = await subscribeChannel({ channel_id: ch.id, title: ch.title, thumbnail: ch.thumbnail });
      toast.success(`「${ch.title}」を登録しました`);
      setSearchOpen(false);
      setQuery('');
      setResults([]);
      await loadSubs(false);
      setSelected(created);
    } catch (e: unknown) {
      toast.error(getErrorMessage(e, 'チャンネルを登録できませんでした'));
    }
  };

  const handleUnsubscribe = async (sub: ChannelSubscription) => {
    setConfirmRemove(null);
    try {
      await unsubscribeChannel(sub.id);
      toast.success('登録を解除しました');
      setSubs(prev => prev.filter(s => s.id !== sub.id));
      setSelected(cur => (cur?.id === sub.id ? null : cur));
    } catch {
      toast.error('登録を解除できませんでした');
    }
  };

  const handleAdd = async (v: YouTubePlaylistVideo) => {
    setAddingId(v.youtube_id);
    try {
      await createVideo({
        youtube_id: v.youtube_id,
        title: v.title,
        thumbnail: v.thumbnail,
        category: '',
        tags: '',
        status: 'unwatched',
        memo: '',
        channel_name: v.channel,
      });
      setRegisteredIds(prev => new Set([...prev, v.youtube_id]));
      toast.success('ライブラリに追加しました');
    } catch (e: unknown) {
      toast.error(getErrorMessage(e, '追加できませんでした'));
    } finally {
      setAddingId(null);
    }
  };

  // 未追加の新着をまとめてライブラリに追加
  const handleBulkAdd = async () => {
    const targets = videos.filter(v => !registeredIds.has(v.youtube_id));
    if (targets.length === 0 || bulkAdding) return;
    setBulkAdding(true);
    let added = 0;
    for (const v of targets) {
      try {
        await createVideo({
          youtube_id: v.youtube_id,
          title: v.title,
          thumbnail: v.thumbnail,
          category: '',
          tags: '',
          status: 'unwatched',
          memo: '',
          channel_name: v.channel,
        });
        added++;
        setRegisteredIds(prev => new Set([...prev, v.youtube_id]));
      } catch {
        /* 個別失敗はスキップ（件数に数えない） */
      }
    }
    setBulkAdding(false);
    if (added > 0) toast.success(`${added}本をライブラリに追加しました`);
    else toast.error('追加できませんでした');
  };

  const unaddedCount = videos.filter(v => !registeredIds.has(v.youtube_id)).length;
  const shownVideos = hideAdded ? videos.filter(v => !registeredIds.has(v.youtube_id)) : videos;

  if (!loaded) {
    return (
      <div className="skeleton-list" role="status" aria-label="読み込み中">
        {Array.from({ length: 4 }, (_, i) => <div key={i} className="skeleton skeleton-row" />)}
      </div>
    );
  }

  return (
    <div className="subs-view">
      {subs.length > 0 && <div className="subs-channel-toolbar">
        <button
          type="button"
          className="subs-add-channel-btn"
          onClick={() => setSearchOpen(v => !v)}
          aria-expanded={searchOpen}
        >
          <PlusMark size={18} /> チャンネルを追加
        </button>
      </div>}

      {/* 登録チャンネルの横並び */}
      <div className="subs-channel-bar">
        {subs.map(s => (
          <button
            key={s.id}
            className={selected?.id === s.id ? 'subs-channel-chip active' : 'subs-channel-chip'}
            onClick={() => setSelected(s)}
            title={s.title}
          >
            {s.thumbnail
              ? <img loading="lazy" src={s.thumbnail} alt="" className="subs-channel-avatar" />
              : <span className="subs-channel-avatar subs-channel-avatar--ph">{s.title[0]}</span>}
            <span className="subs-channel-name">{s.title}</span>
            {Boolean(s.favorite) && <StarMark size={12} filled className="subs-chip-star" />}
          </button>
        ))}
      </div>

      {/* チャンネル検索 */}
      {searchOpen && (
        <div className="subs-search">
          <form className="search-input-row" onSubmit={handleSearch}>
            <input
              type="text"
              className="search-query-input"
              value={query}
              aria-label="追加するチャンネルを検索"
              onChange={e => {
                searchRequestIdRef.current++;
                setSearching(false);
                setResults([]);
                setSearchError('');
                setQuery(e.target.value);
              }}
              placeholder="チャンネル名を入力（例: ゆっくり解説）"
              autoFocus
            />
            <button type="submit" className="btn-primary search-btn" disabled={searching || !query.trim()}>
              {searching ? '検索中...' : '検索'}
            </button>
          </form>
          {searchError && <p className="error-msg">{searchError}</p>}
          {results.length > 0 && (
            <div className="channel-list">
              {results.map(ch => {
                const already = subs.some(s => s.channel_id === ch.id);
                return (
                  <div key={ch.id} className="channel-card">
                    <div className="channel-card-thumb">
                      {ch.thumbnail
                        ? <img loading="lazy" src={ch.thumbnail} alt={ch.title} />
                        : <div className="channel-thumb-placeholder">{ch.title[0]}</div>}
                    </div>
                    <div className="channel-card-info">
                      <span className="channel-card-title">{ch.title}</span>
                      <span className="channel-card-desc">{ch.description}</span>
                    </div>
                    {already ? (
                      <span className="yt-video-registered-text">登録済</span>
                    ) : (
                      <button className="btn-primary btn-sm" onClick={() => handleSubscribe(ch)}>登録</button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 本体 */}
      {subsError ? (
        <div className="empty-state subs-error-state">
          <h3 className="empty-state-title">{subsError}</h3>
          <p className="empty-state-body">通信状態を確認して、もう一度お試しください。</p>
          <button
            type="button"
            className="btn-primary subs-retry-btn"
            onClick={() => {
              setLoaded(false);
              void loadSubs(true);
            }}
          >
            再試行
          </button>
        </div>
      ) : subs.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon"><VideoMark size={40} /></div>
          <h3 className="empty-state-title">最初のチャンネルを登録しましょう</h3>
          <p className="empty-state-body">
            登録すると、新着動画をここからまとめてライブラリへ追加できます。
          </p>
          <button type="button" className="btn-primary" onClick={() => setSearchOpen(true)}>
            <PlusMark size={18} /> チャンネルを追加
          </button>
        </div>
      ) : selected ? (
        <div className="subs-uploads">
          <div className="subs-uploads-head">
            <span className="subs-uploads-title">{selected.title} の新着</span>
            <button
              className={`subs-fav-btn${selected.favorite ? ' active' : ''}`}
              onClick={() => void toggleFavorite(selected)}
              aria-pressed={Boolean(selected.favorite)}
              title={selected.favorite
                ? 'お気に入り解除（新着の自動取り込みを止める）'
                : 'お気に入りに追加（新着を毎日最大3本、自動でライブラリへ）'}
            >
              <StarMark size={14} filled={Boolean(selected.favorite)} /> お気に入り
            </button>
            <button
              className="subs-unsub-btn"
              onClick={() => setConfirmRemove(selected)}
              title="このチャンネルの登録を解除"
            >
              登録解除
            </button>
          </div>
          {videosLoading ? (
            <p className="channel-import-loading">新着を取得中...</p>
          ) : videosError ? (
            <div className="subs-uploads-error">
              <p className="error-msg">{videosError}</p>
              <button
                type="button"
                className="btn-primary subs-retry-btn"
                onClick={() => void loadVideos(selected)}
              >
                再試行
              </button>
            </div>
          ) : (
            <>
              {videos.length > 0 && (
                <div className="subs-uploads-toolbar">
                  <span className="subs-uploads-count">未追加 {unaddedCount}本</span>
                  <label className="subs-toggle">
                    <input
                      type="checkbox"
                      checked={hideAdded}
                      onChange={e => setHideAdded(e.target.checked)}
                    />
                    未追加のみ
                  </label>
                  <button
                    className="subs-bulk-add-btn"
                    disabled={unaddedCount === 0 || bulkAdding}
                    onClick={handleBulkAdd}
                  >
                    {bulkAdding ? '追加中…' : `未追加${unaddedCount}本をまとめて追加`}
                  </button>
                </div>
              )}
              {shownVideos.length === 0 ? (
                <p className="empty">
                  {hideAdded && videos.length > 0
                    ? '未追加の動画はありません。「未追加のみ」を外すと追加済みの動画を確認できます。'
                    : '新着動画はありません。別のチャンネルを選ぶか、時間をおいて確認してください。'}
                </p>
              ) : (
                <div className="yt-video-list">
                  {shownVideos.map(v => {
                    const isRegistered = registeredIds.has(v.youtube_id);
                    return (
                      <div key={v.youtube_id} className={`yt-video-row ${isRegistered ? 'subs-video-row--added' : ''}`}>
                        <div className="yt-video-thumb-wrap">
                          <img loading="lazy" src={v.thumbnail} alt={v.title} />
                        </div>
                        <span className="yt-video-title">{v.title}</span>
                        {isRegistered ? (
                          <span className="subs-added-tag">追加済</span>
                        ) : (
                          <button
                            className="subs-add-btn"
                            disabled={addingId === v.youtube_id}
                            onClick={() => handleAdd(v)}
                          >
                            {addingId === v.youtube_id ? '追加中' : <><PlusMark size={16} /> 追加</>}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      ) : null}

      {confirmRemove && (
        <ConfirmDialog
          message={`「${confirmRemove.title}」の登録を解除しますか？`}
          confirmLabel="解除"
          onConfirm={() => { void handleUnsubscribe(confirmRemove); }}
          onCancel={() => setConfirmRemove(null)}
        />
      )}
    </div>
  );
}
