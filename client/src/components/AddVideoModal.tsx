import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { createVideo, extractYoutubeId, fetchYouTubeInfo, getAllTags, getErrorMessage, getRegisteredYoutubeIds, searchYouTube, setTodayFlag } from '../api';
import type { YouTubeSearchResult } from '../api';
import { useModal } from '../hooks/useModal';
import { useToast } from './Toast';
import TagInput from './TagInput';
import { CloseMark } from './IconMarks';

interface Props {
  onClose: () => void;
  onAdded: () => void;
  initialQuery?: string;
}

interface UrlVideo {
  youtubeId: string;
  title: string;
  thumbnail: string;
  channel: string;
}

function looksLikeUrl(value: string): boolean {
  return extractYoutubeId(value) !== null;
}

function normalizeTags(value: string): string {
  return value
    .split(/[\s,]+/)
    .map(tag => tag.trim())
    .filter(Boolean)
    .join(', ');
}

const RECOMMENDATION_CATEGORIES = [
  { key: 'business', label: 'ビジネス', query: 'ビジネス 経営 起業 解説' },
  { key: 'technology', label: 'テクノロジー', query: 'テクノロジー AI 最新 解説' },
  { key: 'ai', label: 'AI', query: 'AI 活用 生成AI 解説' },
  { key: 'programming', label: 'プログラミング', query: 'プログラミング TypeScript React 学習' },
] as const;

type RecommendationCategory = typeof RECOMMENDATION_CATEGORIES[number];

export default function AddVideoModal({ onClose, onAdded, initialQuery = '' }: Props) {
  const titleId = useId();
  const modalRef = useModal(onClose, { history: true });
  const toast = useToast();
  const fetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestIdRef = useRef(0);
  const initialInput = initialQuery.trim();

  const [input, setInput] = useState(initialQuery);
  const [mode, setMode] = useState<'idle' | 'url' | 'search'>(
    initialInput ? (looksLikeUrl(initialInput) ? 'url' : 'search') : 'idle',
  );
  const [fetching, setFetching] = useState(false);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [results, setResults] = useState<YouTubeSearchResult[]>([]);
  const [registeredIds, setRegisteredIds] = useState<Set<string>>(new Set());
  const [urlVideo, setUrlVideo] = useState<UrlVideo | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editTags, setEditTags] = useState('');
  const [allTags, setAllTags] = useState<string[]>([]);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [selectedRecommendation, setSelectedRecommendation] = useState<RecommendationCategory | null>(null);
  const [resultCategoryLabel, setResultCategoryLabel] = useState<string | null>(null);

  useEffect(() => {
    getAllTags().then(setAllTags).catch(() => { /* optional */ });
    getRegisteredYoutubeIds().then(ids => setRegisteredIds(new Set(ids))).catch(() => { /* optional */ });
  }, []);

  useEffect(() => {
    if (!initialInput) return;
    if (looksLikeUrl(initialInput)) {
      loadUrlInfo(initialInput);
    } else {
      void doSearch(initialInput);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // クリップボードに YouTube URL があれば自動で入力（共有等の初期値が無いときだけ）。
  // 権限が無い/Clipboard API 非対応の環境では何もしない。
  useEffect(() => {
    if (initialInput) return;
    const reading = navigator.clipboard?.readText?.();
    if (!reading) return;
    reading
      .then(text => {
        const trimmed = text.trim();
        if (trimmed && looksLikeUrl(trimmed)) {
          setInput(trimmed);
          setMode('url');
          loadUrlInfo(trimmed);
        }
      })
      .catch(() => { /* 読み取り不可は無視 */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    return () => {
      if (fetchTimerRef.current) clearTimeout(fetchTimerRef.current);
    };
  }, []);

  const loadUrlInfo = (value: string) => {
    if (fetchTimerRef.current) clearTimeout(fetchTimerRef.current);
    const requestId = ++requestIdRef.current;
    fetchTimerRef.current = setTimeout(async () => {
      setFetching(true);
      setUrlVideo(null);
      try {
        const info = await fetchYouTubeInfo(value);
        if (requestId !== requestIdRef.current) return;
        setUrlVideo({
          youtubeId: info.youtube_id,
          title: info.title,
          thumbnail: info.thumbnail,
          channel: info.author,
        });
        setEditTitle(info.title);
        setEditTags('');
      } catch (e: unknown) {
        if (requestId !== requestIdRef.current) return;
        setError(getErrorMessage(e, '動画情報を取得できませんでした'));
      } finally {
        if (requestId === requestIdRef.current) {
          setFetching(false);
        }
      }
    }, 500);
  };

  const handleInputChange = (value: string) => {
    setInput(value);
    setError('');
    setHasSearched(false);
    setSelectedRecommendation(null);
    setResultCategoryLabel(null);
    requestIdRef.current += 1;

    if (!value.trim()) {
      if (fetchTimerRef.current) clearTimeout(fetchTimerRef.current);
      setMode('idle');
      setResults([]);
      setUrlVideo(null);
      setFetching(false);
      setSearching(false);
      return;
    }

    if (looksLikeUrl(value)) {
      setMode('url');
      setResults([]);
      setExpandedId(null);
      setResultCategoryLabel(null);
      loadUrlInfo(value);
      return;
    }

    setMode('search');
    setUrlVideo(null);
    setResults([]);
    setExpandedId(null);
    if (fetchTimerRef.current) clearTimeout(fetchTimerRef.current);
    setFetching(false);
  };

  const doSearch = async (query: string, recommendation?: RecommendationCategory | null) => {
    const q = query.trim();
    if (!q) return;
    if (q.length < 2) {
      setError('検索キーワードは2文字以上で入力してください');
      setHasSearched(true);
      setResults([]);
      setResultCategoryLabel(null);
      return;
    }

    if (fetchTimerRef.current) {
      clearTimeout(fetchTimerRef.current);
      fetchTimerRef.current = null;
    }
    const requestId = ++requestIdRef.current;
    setMode('search');
    setSearching(true);
    setFetching(false);
    setHasSearched(true);
    setError('');
    setResults([]);
    setExpandedId(null);
    setUrlVideo(null);
    try {
      const data = await searchYouTube(q);
      if (requestId !== requestIdRef.current) return;
      setResults(data);
      setResultCategoryLabel(recommendation?.label ?? null);
      if (data.length === 0) {
        setError('検索結果が見つかりませんでした');
      }
    } catch (e: unknown) {
      if (requestId !== requestIdRef.current) return;
      setError(getErrorMessage(e, '検索できませんでした'));
    } finally {
      if (requestId === requestIdRef.current) {
        setSearching(false);
      }
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const value = input.trim();
    if (!value) return;
    if (selectedRecommendation && selectedRecommendation.label === value) {
      void doSearch(selectedRecommendation.query, selectedRecommendation);
      return;
    }
    if (selectedRecommendation) {
      setSelectedRecommendation(null);
      setResultCategoryLabel(null);
    }
    if (looksLikeUrl(value)) {
      loadUrlInfo(value);
      return;
    }
    void doSearch(value);
  };

  const addVideo = async (params: {
    youtubeId: string;
    title: string;
    thumbnail: string;
    channel: string;
    tags?: string;
    category?: string;
    addToToday?: boolean;
  }) => {
    if (registeredIds.has(params.youtubeId)) {
      toast.info('この動画はライブラリに保存済みです');
      return;
    }
    setAddingId(params.youtubeId);
    try {
      const created = await createVideo({
        youtube_id: params.youtubeId,
        title: params.title,
        thumbnail: params.thumbnail,
        category: params.category ?? '',
        tags: normalizeTags(params.tags ?? ''),
        status: 'unwatched',
        memo: '',
        channel_name: params.channel,
      });
      setRegisteredIds(prev => new Set([...prev, params.youtubeId]));
      if (params.addToToday) {
        try {
          await setTodayFlag(created.id, true);
        } catch {
          // 動画自体は追加済みなので「追加失敗」と誤解させない
          toast.error('動画はライブラリに保存しましたが、今日のキューに追加できませんでした');
          onAdded();
          return;
        }
      }
      toast.success(params.addToToday ? '今日のキューに追加しました' : 'ライブラリに保存しました');
      onAdded();
    } catch (e: unknown) {
      toast.error(getErrorMessage(e, '追加できませんでした'));
    } finally {
      setAddingId(null);
    }
  };

  const handleQuickAdd = (result: YouTubeSearchResult) => {
    void addVideo({
      youtubeId: result.youtube_id,
      title: result.title,
      thumbnail: result.thumbnail,
      channel: result.channel,
      category: resultCategoryLabel ?? undefined,
      addToToday: true,
    });
  };

  const handleExpandedSubmit = (e: FormEvent, result: YouTubeSearchResult) => {
    e.preventDefault();
    if (!editTitle.trim()) return;
    void addVideo({
      youtubeId: result.youtube_id,
      title: editTitle.trim(),
      thumbnail: result.thumbnail,
      channel: result.channel,
      tags: editTags,
      category: resultCategoryLabel ?? undefined,
      addToToday: true,
    });
  };

  const handleUrlSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!urlVideo || !editTitle.trim()) return;
    void addVideo({
      youtubeId: urlVideo.youtubeId,
      title: editTitle.trim(),
      thumbnail: urlVideo.thumbnail,
      channel: urlVideo.channel,
      tags: editTags,
      addToToday: true,
    });
  };

  const handleUrlLibrarySubmit = () => {
    if (!urlVideo || !editTitle.trim()) return;
    void addVideo({
      youtubeId: urlVideo.youtubeId,
      title: editTitle.trim(),
      thumbnail: urlVideo.thumbnail,
      channel: urlVideo.channel,
      tags: editTags,
    });
  };

  const handleRecommendationClick = (category: RecommendationCategory) => {
    setSelectedRecommendation(category);
    setInput(category.label);
    void doSearch(category.query, category);
  };

  const toggleDetails = (result: YouTubeSearchResult) => {
    if (expandedId === result.youtube_id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(result.youtube_id);
    setEditTitle(result.title);
    setEditTags('');
  };

  const urlVideoRegistered = urlVideo ? registeredIds.has(urlVideo.youtubeId) : false;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        ref={modalRef}
        className="modal add-video-modal"
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="add-video-header">
          <h2 id={titleId}>動画を追加</h2>
          <button className="modal-close" onClick={onClose} aria-label="閉じる"><CloseMark /></button>
        </div>
        <p className="add-video-purpose">
          「今日のキューに追加」が基本。後で見る動画だけ「ライブラリに保存」へ。
        </p>

        <form className="search-input-row add-video-search-row" onSubmit={handleSubmit}>
          <input
            type="text"
            className="search-query-input"
            value={input}
            onChange={e => handleInputChange(e.target.value)}
            placeholder="YouTube URL または キーワード"
            aria-label="追加する動画のURLまたは検索キーワード"
            autoFocus
          />
          <button
            type="submit"
            className="btn-primary search-btn"
            disabled={!input.trim() || searching || fetching}
          >
            {mode === 'url' ? '取得' : '検索'}
          </button>
        </form>

        <div className="recommendation-chips" aria-label="おすすめカテゴリ">
          <span className="recommendation-chips-label">おすすめ</span>
          <div className="recommendation-chip-list">
            {RECOMMENDATION_CATEGORIES.map(category => (
              <button
                key={category.key}
                type="button"
                className={`recommendation-chip ${selectedRecommendation?.key === category.key ? 'active' : ''}`}
                onClick={() => handleRecommendationClick(category)}
                disabled={searching || fetching}
                aria-pressed={selectedRecommendation?.key === category.key}
              >
                {category.label}
              </button>
            ))}
          </div>
        </div>

        {fetching && <p className="add-video-state" aria-live="polite"><span className="inline-spinner" aria-hidden="true" />動画情報を取得中...</p>}
        {searching && <p className="add-video-state" aria-live="polite"><span className="inline-spinner" aria-hidden="true" />検索中...</p>}
        {error && !searching && !fetching && (
          <div className="add-video-error" role="alert">
            <p className="error-msg">{error}</p>
            {input.trim() && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setError('');
                  if (looksLikeUrl(input.trim())) loadUrlInfo(input.trim());
                  else void doSearch(input.trim(), selectedRecommendation);
                }}
              >
                再試行
              </button>
            )}
          </div>
        )}

        {results.length > 0 && (
          <div className="add-video-results">
            {results.map(result => {
              const isRegistered = registeredIds.has(result.youtube_id);
              const isExpanded = expandedId === result.youtube_id;
              const isAdding = addingId === result.youtube_id;

              return (
                <div key={result.youtube_id} className={`add-video-item ${isRegistered ? 'registered' : ''} ${isExpanded ? 'expanded' : ''}`}>
                  <div className="add-video-item-row">
                    <div className="add-video-thumb-wrap">
                      <img
                        loading="lazy"
                        src={result.thumbnail}
                        alt={result.title}
                        className="add-video-item-thumb"
                        onError={e => {
                          const target = e.target as HTMLImageElement;
                          if (!target.dataset.fallback) {
                            target.dataset.fallback = '1';
                            target.src = `https://img.youtube.com/vi/${result.youtube_id}/mqdefault.jpg`;
                          }
                        }}
                      />
                      {result.duration && <span className="add-video-duration">{result.duration}</span>}
                    </div>
                    <div className="add-video-item-info">
                      <span className="add-video-item-title">{result.title}</span>
                      <span className="add-video-item-channel">{result.channel}</span>
                    </div>
                    {isRegistered ? (
                      <span className="add-video-item-registered">ライブラリに保存済み</span>
                    ) : (
                      <div className="add-video-item-actions">
                        <button
                          type="button"
                          className="btn-secondary add-video-detail-btn"
                          onClick={() => toggleDetails(result)}
                        >
                          詳細
                        </button>
                        <button
                          type="button"
                          className="btn-primary add-video-add-btn"
                          onClick={() => handleQuickAdd(result)}
                          disabled={isAdding}
                        >
                          {isAdding ? '追加中' : '今日のキューに追加'}
                        </button>
                      </div>
                    )}
                  </div>

                  {isExpanded && !isRegistered && (
                    <form className="add-video-expand-form" onSubmit={e => handleExpandedSubmit(e, result)}>
                      <div className="form-group">
                        <label>
                          タイトル
                          <input type="text" value={editTitle} onChange={e => setEditTitle(e.target.value)} />
                        </label>
                      </div>
                      <div className="form-group">
                        <span className="form-label">タグ</span>
                        <TagInput value={editTags} onChange={setEditTags} suggestions={allTags} ariaLabel="タグ" />
                      </div>
                      <div className="add-video-expand-actions">
                        <button
                          type="button"
                          className="btn-ghost"
                          disabled={isAdding || !editTitle.trim()}
                          onClick={() => {
                            void addVideo({
                              youtubeId: result.youtube_id,
                              title: editTitle.trim(),
                              thumbnail: result.thumbnail,
                              channel: result.channel,
                              tags: editTags,
                              category: resultCategoryLabel ?? undefined,
                            });
                          }}
                        >
                          ライブラリに保存
                        </button>
                        <button type="submit" className="btn-primary" disabled={isAdding || !editTitle.trim()}>
                          {isAdding ? '追加中' : '今日のキューに追加'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {mode === 'search' && hasSearched && !searching && !results.length && !error && (
          <p className="add-video-state" aria-live="polite">検索結果がありません</p>
        )}

        {mode === 'url' && urlVideo && (
          <div className="add-video-url-result">
            <div className="add-video-url-preview">
              <img loading="lazy" src={urlVideo.thumbnail} alt={urlVideo.title} />
              <div className="add-video-url-meta">
                <span className="add-video-url-title">{urlVideo.title}</span>
                <span className="add-video-url-channel">{urlVideo.channel}</span>
              </div>
              {urlVideoRegistered && <span className="add-video-item-registered">ライブラリに保存済み</span>}
            </div>
            <form onSubmit={handleUrlSubmit} className="add-video-url-form">
              <div className="form-group">
                <label>
                  タイトル
                  <input type="text" value={editTitle} onChange={e => setEditTitle(e.target.value)} />
                </label>
              </div>
              <div className="form-group">
                <span className="form-label">タグ</span>
                <TagInput value={editTags} onChange={setEditTags} suggestions={allTags} ariaLabel="タグ" />
              </div>
              <div className="modal-actions">
                <button type="button" className="btn-ghost" disabled={urlVideoRegistered || addingId === urlVideo.youtubeId || !editTitle.trim()} onClick={handleUrlLibrarySubmit}>
                  ライブラリに保存
                </button>
                <button type="submit" className="btn-primary" disabled={urlVideoRegistered || addingId === urlVideo.youtubeId || !editTitle.trim()}>
                  {addingId === urlVideo.youtubeId ? '追加中' : '今日のキューに追加'}
                </button>
              </div>
            </form>
          </div>
        )}

        {!results.length && !(mode === 'url' && urlVideo) && (
          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>キャンセル</button>
          </div>
        )}
      </div>
    </div>
  );
}
