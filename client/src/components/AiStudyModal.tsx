import { useState, useEffect, useCallback, useRef } from 'react';
import type { KeyboardEvent } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useModal } from '../hooks/useModal';
import {
  addVideoNote,
  fetchAiAskDailyUsage,
  fetchCachedSummary,
  fetchCachedQuiz,
  fetchCachedFlashcards,
  fetchCachedActions,
  generateSummary,
  generateQuiz,
  generateFlashcards,
  generateActions,
  recordRecall,
  getVideoActions,
  saveVideoActions,
  updateActionStatus,
  type AiAskDailyUsage,
  type AiQuality,
  type SummaryLength,
  type VideoSummary,
  type QuizItem,
  type Flashcard,
  type ActionItem,
  type ActionStatus,
  getErrorMessage,
} from '../api';
import type { Video } from '../types';
import AiChat from './AiChat';
import { useToast } from './Toast';
import { CloseMark } from './IconMarks';

interface Props {
  video: Video;
  onClose: () => void;
  /** 栞への保存成功時に呼ばれる（プレイヤー内の栞一覧を即時更新するため） */
  onNoteSaved?: () => void;
  getTime?: () => number;
  initialTab?: Tab;
  embedded?: boolean;
}

type Tab = 'summary' | 'quiz' | 'actions';

const LENGTH_LABELS: Record<SummaryLength, string> = {
  short: '短く',
  medium: '標準',
  detailed: '詳細',
};

export default function AiStudyModal({
  video,
  onClose,
  onNoteSaved,
  getTime,
  initialTab = 'summary',
  embedded = false,
}: Props) {
  const modalRef = useModal(onClose, { history: true });
  const [tab, setTab] = useState<Tab>(initialTab);
  // 試すタブの中身: クイズが既定、カードは同じ「思い出す」道具として切替
  const [tryMode, setTryMode] = useState<'quiz' | 'cards'>('quiz');
  // 質問はタブではなく常駐バーから開くドロワー
  const [askOpen, setAskOpen] = useState(false);
  const [usage, setUsage] = useState<AiAskDailyUsage | null>(null);
  const [quality, setQuality] = useState<AiQuality>('fast');
  const [busy, setBusy] = useState(false);
  const useFastQuality = useCallback(() => setQuality('fast'), []);

  const refreshUsage = useCallback(() => {
    void fetchAiAskDailyUsage()
      .then(setUsage)
      .catch(() => setUsage(null));
  }, []);

  useEffect(() => {
    refreshUsage();
  }, [refreshUsage]);

  const selectTab = (next: Tab) => {
    setAskOpen(false);
    setTab(next);
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const tabs: Tab[] = ['summary', 'quiz', 'actions'];
    const currentIndex = tabs.indexOf(tab);
    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabs.length - 1;
    else return;

    event.preventDefault();
    selectTab(tabs[nextIndex]);
    const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    buttons?.[nextIndex]?.focus();
  };

  return (
    <div
      className={embedded ? 'ai-study-panel-overlay' : 'modal-overlay'}
      onClick={onClose}
    >
      <div
        ref={modalRef}
        className={embedded ? 'ai-study-panel' : 'modal modal-wide'}
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-study-heading"
        tabIndex={-1}
      >
        <div className="ai-study-header">
          <div className="ai-study-heading">
            <h2 id="ai-study-heading">AI学習</h2>
            <p className="ai-study-title" title={video.title}>{video.title}</p>
          </div>
          <button type="button" className="modal-close" onClick={onClose} aria-label="閉じる"><CloseMark /></button>
        </div>
        <div className="ai-study-meta">
          {usage && (
            <div className="ai-study-usage" aria-live="polite">
              AI残り {usage.askRemaining}/{usage.askLimit}
            </div>
          )}
          <button
            type="button"
            className={`ai-quality-toggle${quality === 'high' ? ' active' : ''}`}
            aria-pressed={quality === 'high'}
            onClick={() => setQuality(current => current === 'fast' ? 'high' : 'fast')}
            disabled={busy}
            title={quality === 'high' ? '高品質モデルを使用中' : '高速モデルを使用中'}
          >
            {quality === 'high' ? '高品質' : '高速'}
          </button>
        </div>
        <div className="ai-study-tabs" role="tablist" aria-label="AI学習メニュー">
          <button
            type="button"
            role="tab"
            id="ai-tab-summary"
            aria-controls="ai-panel-summary"
            aria-selected={tab === 'summary'}
            tabIndex={tab === 'summary' ? 0 : -1}
            className={tab === 'summary' ? 'ai-study-tab active' : 'ai-study-tab'}
            onClick={() => selectTab('summary')}
            onKeyDown={handleTabKeyDown}
          >
            要約
          </button>
          <button
            type="button"
            role="tab"
            id="ai-tab-quiz"
            aria-controls="ai-panel-quiz"
            aria-selected={tab === 'quiz'}
            tabIndex={tab === 'quiz' ? 0 : -1}
            className={tab === 'quiz' ? 'ai-study-tab active' : 'ai-study-tab'}
            onClick={() => selectTab('quiz')}
            onKeyDown={handleTabKeyDown}
          >
            試す
          </button>
          <button
            type="button"
            role="tab"
            id="ai-tab-actions"
            aria-controls="ai-panel-actions"
            aria-selected={tab === 'actions'}
            tabIndex={tab === 'actions' ? 0 : -1}
            className={tab === 'actions' ? 'ai-study-tab active' : 'ai-study-tab'}
            onClick={() => selectTab('actions')}
            onKeyDown={handleTabKeyDown}
          >
            実践
          </button>
        </div>
        <div
          className="ai-study-body"
          id={askOpen ? 'ai-panel-question' : `ai-panel-${tab}`}
          role={askOpen ? undefined : 'tabpanel'}
          aria-labelledby={askOpen ? undefined : `ai-tab-${tab}`}
          aria-label={askOpen ? 'この動画に質問' : undefined}
          tabIndex={0}
        >
          {askOpen ? (
            <>
              <div className="ai-ask-head">
                <button type="button" className="ai-ask-back" onClick={() => setAskOpen(false)}>
                  ← 戻る
                </button>
                <span className="ai-ask-head-title">この動画に質問</span>
              </div>
              <QuestionPanel
                video={video}
                quality={quality}
                onBusyChange={setBusy}
                getTime={getTime ?? (() => 0)}
                onNoteSaved={onNoteSaved}
                onUsageChanged={refreshUsage}
              />
            </>
          ) : (
            <>
              {tab === 'summary' && (
                <SummaryPanel
                  video={video}
                  quality={quality}
                  onBusyChange={setBusy}
                  onUseFastQuality={useFastQuality}
                  onNoteSaved={onNoteSaved}
                  onUsageChanged={refreshUsage}
                />
              )}
              {tab === 'quiz' && (
                <>
                  <div className="ai-try-toggle-row">
                    <button
                      type="button"
                      className="ai-try-toggle"
                      onClick={() => setTryMode(m => (m === 'quiz' ? 'cards' : 'quiz'))}
                    >
                      {tryMode === 'quiz' ? 'カードでめくる' : 'クイズに戻る'}
                    </button>
                  </div>
                  {tryMode === 'quiz' ? (
                    <QuizPanel
                      video={video}
                      quality={quality}
                      onBusyChange={setBusy}
                      onUseFastQuality={useFastQuality}
                      onUsageChanged={refreshUsage}
                    />
                  ) : (
                    <FlashcardPanel
                      video={video}
                      quality={quality}
                      onBusyChange={setBusy}
                      onUseFastQuality={useFastQuality}
                      onNoteSaved={onNoteSaved}
                      onUsageChanged={refreshUsage}
                    />
                  )}
                </>
              )}
              {tab === 'actions' && (
                <ActionPanel
                  video={video}
                  quality={quality}
                  onBusyChange={setBusy}
                  onUseFastQuality={useFastQuality}
                  onUsageChanged={refreshUsage}
                />
              )}
            </>
          )}
        </div>
        {!askOpen && (
          <button type="button" className="ai-ask-bar" onClick={() => setAskOpen(true)}>
            この動画についてAIに質問…
          </button>
        )}
      </div>
    </div>
  );
}

function SummaryPanel({
  video,
  quality,
  onBusyChange,
  onUseFastQuality,
  onNoteSaved,
  onUsageChanged,
}: {
  video: Video;
  quality: AiQuality;
  onBusyChange: (busy: boolean) => void;
  onUseFastQuality: () => void;
  onNoteSaved?: () => void;
  onUsageChanged?: () => void;
}) {
  const toast = useToast();
  const [length, setLength] = useState<SummaryLength>('medium');
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [error, setError] = useState('');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [cached, setCached] = useState<VideoSummary | null>(null);
  const requestRef = useRef<AbortController | null>(null);

  useEffect(() => () => requestRef.current?.abort(), []);
  useEffect(() => {
    onBusyChange(loading);
  }, [loading, onBusyChange]);
  useEffect(() => () => onBusyChange(false), [onBusyChange]);

  useEffect(() => {
    if (!loading) {
      setElapsedSeconds(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [loading]);

  // 初回マウントでキャッシュを確認
  useEffect(() => {
    let alive = true;
    fetchCachedSummary(video.youtube_id).then(s => {
      if (!alive) return;
      if (s) {
        setCached(s);
        setText(s.summary);
        setLength(s.length);
      }
    });
    return () => { alive = false; };
  }, [video.youtube_id]);

  const run = useCallback(
    async (force: boolean, requestedQuality: AiQuality = quality) => {
      requestRef.current?.abort();
      const controller = new AbortController();
      requestRef.current = controller;
      setLoading(true);
      setElapsedSeconds(0);
      setError('');
      setText('');
      try {
        let accumulated = '';
        const result = await generateSummary(
          {
            youtubeId: video.youtube_id,
            length,
            videoTitle: video.title,
            videoChannel: video.channel_name,
            force,
            quality: requestedQuality,
          },
          chunk => {
            if (controller.signal.aborted) return;
            accumulated += chunk;
            setText(prev => prev + chunk);
          },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        if (result) {
          // JSON レスポンス（キャッシュヒット）
          setText(result.summary);
          setCached(result);
        } else {
          setCached({ summary: accumulated, generatedAt: new Date().toISOString(), length, cached: false });
        }
      } catch (e: unknown) {
        if (controller.signal.aborted) return;
        setError(getErrorMessage(e, '要約を生成できませんでした'));
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          onUsageChanged?.();
        }
        if (requestRef.current === controller) requestRef.current = null;
      }
    },
    [video.youtube_id, video.title, video.channel_name, length, quality, onUsageChanged],
  );

  const cancelGeneration = () => {
    requestRef.current?.abort();
    requestRef.current = null;
    setLoading(false);
    setError('生成を中止しました。内容と長さを確認して、もう一度お試しください。');
  };

  const saveSummaryToNote = useCallback(async () => {
    const summary = text.trim();
    if (!summary || savingNote) return;

    setSavingNote(true);
    setError('');
    try {
      await addVideoNote(video.id, {
        timestamp_seconds: 0,
        content: `# AI要約\n\n${summary}`,
      });
      toast.success('要約を栞に保存しました');
      onNoteSaved?.();
    } catch (e: unknown) {
      // 保存操作の失敗はパネル内表示ではなくトーストで通知（AiChat の栞保存と統一）
      toast.error(getErrorMessage(e, '栞に保存できませんでした'));
    } finally {
      setSavingNote(false);
    }
  }, [savingNote, text, toast, video.id, onNoteSaved]);

  return (
    <div className="ai-panel">
      <div className="ai-panel-controls">
        <div className="ai-length-group" role="group" aria-label="要約の長さ">
          {(['short', 'medium', 'detailed'] as SummaryLength[]).map(l => (
            <button
              key={l}
              type="button"
              className={length === l ? 'ai-length-btn active' : 'ai-length-btn'}
              onClick={() => setLength(l)}
              aria-pressed={length === l}
              disabled={loading}
            >
              {LENGTH_LABELS[l]}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="btn-primary"
          onClick={() => run(false)}
          disabled={loading}
          aria-busy={loading}
        >
          {loading ? `生成中 ${elapsedSeconds}秒` : cached && cached.length === length ? '再表示' : '要約を生成'}
        </button>
        {loading && (
          <button type="button" className="btn-secondary" onClick={cancelGeneration}>
            中止
          </button>
        )}
        {cached && cached.summary && (
          <button
            type="button"
            className="btn-secondary"
            onClick={() => run(true)}
            disabled={loading}
            title="キャッシュを無視して再生成"
          >
            再生成
          </button>
        )}
        {text.trim() && (
          <button
            type="button"
            className="btn-secondary"
            onClick={saveSummaryToNote}
            disabled={loading || savingNote}
          >
            {savingNote ? '保存中…' : '栞に保存'}
          </button>
        )}
      </div>

      {loading && (
        <p className="ai-generation-status" role="status" aria-live="polite">
          通常は30秒ほどです。画面を閉じずにお待ちください。
        </p>
      )}
      {error && (
        <div className="ai-generation-error" role="alert">
          <p className="error-msg">{error}</p>
          {!loading && (
            <>
              <button type="button" className="btn-secondary" onClick={() => void run(false)}>
                再試行
              </button>
              {quality === 'high' && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    onUseFastQuality();
                    void run(false, 'fast');
                  }}
                >
                  高速で再試行
                </button>
              )}
            </>
          )}
        </div>
      )}

      {text ? (
        <div className="ai-panel-content markdown-body">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
        </div>
      ) : !loading ? (
        <p className="ai-panel-empty">長さを選んで「要約を生成」を押してください。まず要約で全体をつかむのがおすすめです。</p>
      ) : null}

      {cached?.generatedAt && !loading && (
        <p className="ai-panel-meta">生成日時: {cached.generatedAt}</p>
      )}
    </div>
  );
}

function FlashcardPanel({
  video,
  quality,
  onBusyChange,
  onUseFastQuality,
  onNoteSaved,
  onUsageChanged,
}: {
  video: Video;
  quality: AiQuality;
  onBusyChange: (busy: boolean) => void;
  onUseFastQuality: () => void;
  onNoteSaved?: () => void;
  onUsageChanged?: () => void;
}) {
  const toast = useToast();
  const [cards, setCards] = useState<Flashcard[] | null>(null);
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [loading, setLoading] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [error, setError] = useState('');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const requestRef = useRef<AbortController | null>(null);

  useEffect(() => () => requestRef.current?.abort(), []);
  useEffect(() => {
    onBusyChange(loading);
  }, [loading, onBusyChange]);
  useEffect(() => () => onBusyChange(false), [onBusyChange]);

  useEffect(() => {
    if (!loading) {
      setElapsedSeconds(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [loading]);

  const generate = useCallback(async (requestedQuality: AiQuality = quality, refresh = false) => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setElapsedSeconds(0);
    setError('');
    setCards(null);
    setIndex(0);
    setFlipped(false);
    try {
      const res = await generateFlashcards({
        youtubeId: video.youtube_id,
        videoTitle: video.title,
        videoChannel: video.channel_name,
        quality: requestedQuality,
        refresh,
      }, controller.signal);
      if (controller.signal.aborted) return;
      setCards(res.cards);
    } catch (e: unknown) {
      if (controller.signal.aborted) return;
      setError(getErrorMessage(e, 'カードを生成できませんでした'));
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        onUsageChanged?.();
      }
      if (requestRef.current === controller) requestRef.current = null;
    }
  }, [video.youtube_id, video.title, video.channel_name, quality, onUsageChanged]);

  const cancelGeneration = () => {
    requestRef.current?.abort();
    requestRef.current = null;
    setLoading(false);
    setError('生成を中止しました。もう一度お試しください。');
  };

  // 先読み済みのカード（登録時に裏で生成）があれば即表示する
  useEffect(() => {
    let alive = true;
    void fetchCachedFlashcards(video.youtube_id).then(res => {
      if (alive && res && res.cards.length > 0) {
        setCards(current => current ?? res.cards);
      }
    });
    return () => { alive = false; };
  }, [video.youtube_id]);

  const showCard = (next: number) => {
    if (!cards) return;
    setIndex(Math.max(0, Math.min(next, cards.length - 1)));
    setFlipped(false);
  };

  const saveCardsToNote = useCallback(async () => {
    if (!cards?.length || savingNote) return;

    setSavingNote(true);
    try {
      const content = [
        '# フラッシュカード',
        '',
        ...cards.flatMap((card, i) => [
          `## ${i + 1}. ${card.front}`,
          '',
          card.back,
          '',
        ]),
      ].join('\n').trim();

      await addVideoNote(video.id, {
        timestamp_seconds: 0,
        content,
      });
      toast.success('カードを栞に保存しました');
      onNoteSaved?.();
    } catch (e: unknown) {
      toast.error(getErrorMessage(e, '栞に保存できませんでした'));
    } finally {
      setSavingNote(false);
    }
  }, [cards, onNoteSaved, savingNote, toast, video.id]);

  const current = cards?.[index];

  return (
    <div className="ai-panel">
      <div className="ai-panel-controls">
        <button
          type="button"
          className="btn-primary"
          onClick={() => void generate(undefined, cards != null)}
          disabled={loading}
          aria-busy={loading}
        >
          {loading ? `生成中 ${elapsedSeconds}秒` : cards ? 'カードを作り直す' : 'カードを生成'}
        </button>
        {loading && (
          <button type="button" className="btn-secondary" onClick={cancelGeneration}>
            中止
          </button>
        )}
        {cards?.length ? (
          <button
            type="button"
            className="btn-secondary"
            onClick={saveCardsToNote}
            disabled={loading || savingNote}
          >
            {savingNote ? '保存中…' : '栞に保存'}
          </button>
        ) : null}
      </div>

      {error && (
        <div className="ai-generation-error" role="alert">
          <p className="error-msg">{error}</p>
          {!loading && (
            <>
              <button type="button" className="btn-secondary" onClick={() => void generate()}>
                再試行
              </button>
              {quality === 'high' && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    onUseFastQuality();
                    void generate('fast');
                  }}
                >
                  高速で再試行
                </button>
              )}
            </>
          )}
        </div>
      )}

      {!cards && !loading && !error && (
        <p className="ai-panel-empty">「カードを生成」を押すと、要約の要点を表/答えのカードにします。答えを隠して自分でテストできます。</p>
      )}
      {loading && (
        <p className="ai-generation-status" role="status" aria-live="polite">
          動画を見てカードを作成中です。通常は30秒ほどです。
        </p>
      )}
      {loading && (
        <div className="skeleton-lines" aria-hidden="true">
          <div className="skeleton skeleton-line" />
          <div className="skeleton skeleton-line" />
          <div className="skeleton skeleton-line short" />
        </div>
      )}

      {current && (
        <div className="flashcard-deck">
          <p className="flashcard-progress" aria-live="polite">{index + 1} / {cards!.length}</p>
          <button
            type="button"
            className={`flashcard${flipped ? ' flipped' : ''}`}
            onClick={() => setFlipped(f => !f)}
            aria-label={flipped ? '問いに戻す' : '答えを表示する'}
          >
            <span className="flashcard-side">{flipped ? '答え' : '問い'}</span>
            <span className="flashcard-text">{flipped ? current.back : current.front}</span>
            {!flipped && <span className="flashcard-hint">タップで答えを表示</span>}
          </button>
          <div className="flashcard-nav">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => showCard(index - 1)}
              disabled={index === 0}
            >
              前へ
            </button>
            <button type="button" className="btn-secondary" onClick={() => setFlipped(f => !f)}>
              {flipped ? '問いに戻す' : '答えを見る'}
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => showCard(index + 1)}
              disabled={index === cards!.length - 1}
            >
              次へ
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const DIFFICULTY_LABELS: Record<'easy' | 'normal' | 'hard', string> = {
  easy: 'やさしい',
  normal: '標準',
  hard: '難しい',
};

function QuizPanel({
  video,
  quality,
  onBusyChange,
  onUseFastQuality,
  onUsageChanged,
}: {
  video: Video;
  quality: AiQuality;
  onBusyChange: (busy: boolean) => void;
  onUseFastQuality: () => void;
  onUsageChanged?: () => void;
}) {
  const toast = useToast();
  const [difficulty, setDifficulty] = useState<'easy' | 'normal' | 'hard'>('normal');
  const [items, setItems] = useState<QuizItem[] | null>(null);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const requestRef = useRef<AbortController | null>(null);

  useEffect(() => () => requestRef.current?.abort(), []);
  useEffect(() => {
    onBusyChange(loading);
  }, [loading, onBusyChange]);
  useEffect(() => () => onBusyChange(false), [onBusyChange]);

  useEffect(() => {
    if (!loading) {
      setElapsedSeconds(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [loading]);

  const generate = useCallback(async (requestedQuality: AiQuality = quality, refresh = false) => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setElapsedSeconds(0);
    setError('');
    setItems(null);
    setAnswers({});
    setSubmitted(false);
    try {
      const res = await generateQuiz({
        youtubeId: video.youtube_id,
        difficulty,
        videoTitle: video.title,
        videoChannel: video.channel_name,
        quality: requestedQuality,
        refresh,
      }, controller.signal);
      if (controller.signal.aborted) return;
      setItems(res.items);
    } catch (e: unknown) {
      if (controller.signal.aborted) return;
      setError(getErrorMessage(e, 'クイズを生成できませんでした'));
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        onUsageChanged?.();
      }
      if (requestRef.current === controller) requestRef.current = null;
    }
  }, [video.youtube_id, video.title, video.channel_name, difficulty, quality, onUsageChanged]);

  const cancelGeneration = () => {
    requestRef.current?.abort();
    requestRef.current = null;
    setLoading(false);
    setError('生成を中止しました。難易度を確認して、もう一度お試しください。');
  };

  // 先読み済みのクイズ（登録時に裏で生成）があれば、生成ボタンを待たず即表示する
  useEffect(() => {
    let alive = true;
    void fetchCachedQuiz(video.youtube_id).then(res => {
      if (alive && res && res.items.length > 0) {
        setItems(current => current ?? res.items);
      }
    });
    return () => { alive = false; };
  }, [video.youtube_id]);

  const allAnswered = items != null && Object.keys(answers).length === items.length;
  const score = items
    ? items.reduce((n, item, i) => n + (answers[i] === item.correctIndex ? 1 : 0), 0)
    : 0;

  return (
    <div className="ai-panel">
      <div className="ai-panel-controls">
        <div className="ai-length-group" role="group" aria-label="難易度">
          {(['easy', 'normal', 'hard'] as const).map(d => (
            <button
              key={d}
              type="button"
              className={difficulty === d ? 'ai-length-btn active' : 'ai-length-btn'}
              onClick={() => setDifficulty(d)}
              aria-pressed={difficulty === d}
              disabled={loading}
            >
              {DIFFICULTY_LABELS[d]}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="btn-primary"
          onClick={() => void generate(undefined, items != null)}
          disabled={loading}
          aria-busy={loading}
        >
          {loading ? `生成中 ${elapsedSeconds}秒` : items ? 'クイズを作り直す' : 'クイズを生成'}
        </button>
        {loading && (
          <button type="button" className="btn-secondary" onClick={cancelGeneration}>
            中止
          </button>
        )}
      </div>

      {error && (
        <div className="ai-generation-error" role="alert">
          <p className="error-msg">{error}</p>
          {!loading && (
            <>
              <button type="button" className="btn-secondary" onClick={() => void generate()}>
                再試行
              </button>
              {quality === 'high' && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    onUseFastQuality();
                    void generate('fast');
                  }}
                >
                  高速で再試行
                </button>
              )}
            </>
          )}
        </div>
      )}

      {!items && !loading && !error && (
        <p className="ai-panel-empty">難易度を選んで「クイズを生成」を押すと、動画の内容から4択問題を作ります。要約・カードのあとの仕上げに効果的です。</p>
      )}
      {loading && (
        <p className="ai-generation-status" role="status" aria-live="polite">
          動画を見て問題を作成中です。通常は30秒ほどです。
        </p>
      )}
      {loading && (
        <div className="skeleton-lines" aria-hidden="true">
          <div className="skeleton skeleton-line" />
          <div className="skeleton skeleton-line" />
          <div className="skeleton skeleton-line short" />
        </div>
      )}

      {items && (
        <>
          <div className="quiz-list">
            {items.map((item, qi) => (
              <div className="quiz-item" key={qi}>
                <p className="quiz-question">{qi + 1}. {item.question}</p>
                <div className="quiz-choices">
                  {item.choices.map((choice, ci) => {
                    const selected = answers[qi] === ci;
                    let cls = 'quiz-choice';
                    if (submitted) {
                      if (ci === item.correctIndex) cls += ' correct';
                      else if (selected) cls += ' wrong';
                    } else if (selected) {
                      cls += ' selected';
                    }
                    return (
                      <button
                        key={ci}
                        type="button"
                        className={cls}
                        disabled={submitted}
                        onClick={() => setAnswers(prev => ({ ...prev, [qi]: ci }))}
                      >
                        {choice}
                      </button>
                    );
                  })}
                </div>
                {submitted && <p className="quiz-explanation">{item.explanation}</p>}
              </div>
            ))}
          </div>

          {submitted ? (
            <div className="quiz-result">
              <p className={`quiz-score${score === items.length ? ' quiz-score--perfect' : ''}`}>
                正解 {score} / {items.length}{score === items.length ? ' — 全問正解！' : ''}
              </p>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  // 同じ問題を解き直す（再生成しない＝AI枠を消費しない。想起の反復に有効）
                  setAnswers({});
                  setSubmitted(false);
                }}
                disabled={loading}
              >
                解き直す
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn-primary quiz-submit"
              onClick={() => {
                setSubmitted(true);
                // クイズ採点 = 記憶への再接触。成績付きで記録し、正答率が低い場合は
                // サーバー側で「そろそろ復習」の基準日を進めない（早く復習に戻す）
                if (video.id > 0) {
                  const correctCount = items.reduce(
                    (n, item, i) => n + (answers[i] === item.correctIndex ? 1 : 0), 0);
                  recordRecall(video.id, { correctCount, totalCount: items.length })
                    .catch(() => toast.error('復習を記録できませんでした'));
                }
              }}
              disabled={!allAnswered}
            >
              {allAnswered ? '採点する' : 'すべて回答してください'}
            </button>
          )}
        </>
      )}
    </div>
  );
}

function ActionPanel({
  video,
  quality,
  onBusyChange,
  onUseFastQuality,
  onUsageChanged,
}: {
  video: Video;
  quality: AiQuality;
  onBusyChange: (busy: boolean) => void;
  onUseFastQuality: () => void;
  onUsageChanged?: () => void;
}) {
  const toast = useToast();
  const [saved, setSaved] = useState<ActionItem[] | null>(null);
  const [suggestions, setSuggestions] = useState<string[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [savingList, setSavingList] = useState(false);
  const [error, setError] = useState('');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [updatingIds, setUpdatingIds] = useState<Set<number>>(new Set());
  const requestRef = useRef<AbortController | null>(null);

  useEffect(() => () => requestRef.current?.abort(), []);
  useEffect(() => {
    onBusyChange(loading);
  }, [loading, onBusyChange]);
  useEffect(() => () => onBusyChange(false), [onBusyChange]);

  useEffect(() => {
    if (!loading) {
      setElapsedSeconds(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [loading]);

  // 保存済みの実践アクションを取得。無ければ先読み済みの候補（登録時に裏で生成）を即表示する
  useEffect(() => {
    let alive = true;
    getVideoActions(video.id)
      .then(rows => {
        if (!alive) return;
        setSaved(rows);
        if (rows.length === 0) {
          void fetchCachedActions(video.youtube_id).then(res => {
            if (alive && res && res.actions.length > 0) {
              setSuggestions(current => current ?? res.actions);
            }
          });
        }
      })
      .catch(() => { if (alive) setSaved([]); });
    return () => { alive = false; };
  }, [video.id, video.youtube_id]);

  const generate = useCallback(async (requestedQuality: AiQuality = quality, refresh = false) => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setElapsedSeconds(0);
    setError('');
    setSuggestions(null);
    try {
      const res = await generateActions({
        youtubeId: video.youtube_id,
        videoTitle: video.title,
        videoChannel: video.channel_name,
        quality: requestedQuality,
        refresh,
      }, controller.signal);
      if (controller.signal.aborted) return;
      setSuggestions(res.actions);
    } catch (e: unknown) {
      if (controller.signal.aborted) return;
      setError(getErrorMessage(e, 'アクションを抽出できませんでした'));
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        onUsageChanged?.();
      }
      if (requestRef.current === controller) requestRef.current = null;
    }
  }, [video.youtube_id, video.title, video.channel_name, quality, onUsageChanged]);

  const cancelGeneration = () => {
    requestRef.current?.abort();
    requestRef.current = null;
    setLoading(false);
    setError('生成を中止しました。もう一度お試しください。');
  };

  const saveList = useCallback(async () => {
    if (!suggestions?.length || savingList) return;
    setSavingList(true);
    setError('');
    try {
      const rows = await saveVideoActions(video.id, suggestions);
      setSaved(rows);
      setSuggestions(null);
      toast.success('実践リストに保存しました');
    } catch (e: unknown) {
      toast.error(getErrorMessage(e, '保存できませんでした'));
    } finally {
      setSavingList(false);
    }
  }, [suggestions, savingList, toast, video.id]);

  const toggleDone = async (item: ActionItem) => {
    const next: ActionStatus = item.status === 'done' ? 'todo' : 'done';
    setUpdatingIds(prev => new Set(prev).add(item.id));
    setSaved(prev => prev?.map(a => (a.id === item.id ? { ...a, status: next } : a)) ?? prev);
    try {
      await updateActionStatus(item.id, next);
    } catch (e: unknown) {
      setSaved(prev => prev?.map(a => (a.id === item.id ? { ...a, status: item.status } : a)) ?? prev);
      toast.error(getErrorMessage(e, '更新できませんでした'));
    } finally {
      setUpdatingIds(prev => {
        const n = new Set(prev);
        n.delete(item.id);
        return n;
      });
    }
  };

  const hasSaved = saved != null && saved.length > 0;
  const doneCount = saved?.filter(a => a.status === 'done').length ?? 0;

  return (
    <div className="ai-panel">
      <div className="ai-panel-controls">
        <button
          type="button"
          className="btn-primary"
          onClick={() => void generate(undefined, hasSaved || suggestions != null)}
          disabled={loading}
          aria-busy={loading}
        >
          {loading ? `抽出中 ${elapsedSeconds}秒` : hasSaved || suggestions ? 'アクションを作り直す' : 'アクションを抽出'}
        </button>
        {loading && (
          <button type="button" className="btn-secondary" onClick={cancelGeneration}>
            中止
          </button>
        )}
      </div>

      {error && (
        <div className="ai-generation-error" role="alert">
          <p className="error-msg">{error}</p>
          {!loading && (
            <>
              <button type="button" className="btn-secondary" onClick={() => void generate()}>
                再試行
              </button>
              {quality === 'high' && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    onUseFastQuality();
                    void generate('fast');
                  }}
                >
                  高速で再試行
                </button>
              )}
            </>
          )}
        </div>
      )}

      {!hasSaved && !suggestions && !loading && !error && (
        <p className="ai-panel-empty">この動画から「明日から仕事で実践できる具体アクション」を抽出します。</p>
      )}
      {loading && (
        <p className="ai-generation-status" role="status" aria-live="polite">
          動画を見てアクションを抽出中です。通常は30秒ほどです。
        </p>
      )}
      {loading && (
        <div className="skeleton-lines" aria-hidden="true">
          <div className="skeleton skeleton-line" />
          <div className="skeleton skeleton-line" />
          <div className="skeleton skeleton-line short" />
        </div>
      )}

      {suggestions && (
        <div className="action-suggestions">
          <ul className="action-list">
            {suggestions.map((text, i) => (
              <li key={i} className="action-suggestion">{text}</li>
            ))}
          </ul>
          <button type="button" className="btn-primary" onClick={saveList} disabled={savingList}>
            {savingList ? '保存中…' : '実践リストに保存'}
          </button>
        </div>
      )}

      {hasSaved && !suggestions && (
        <div className="action-saved">
          <p className="action-saved-progress">実践 {doneCount} / {saved!.length}</p>
          <ul className="action-list">
            {saved!.map(item => (
              <li key={item.id} className={`action-item${item.status === 'done' ? ' done' : ''}`}>
                <label className="action-check">
                  <input
                    type="checkbox"
                    checked={item.status === 'done'}
                    disabled={updatingIds.has(item.id)}
                    onChange={() => void toggleDone(item)}
                  />
                  <span>{item.text}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function QuestionPanel({
  video,
  quality,
  onBusyChange,
  getTime,
  onNoteSaved,
  onUsageChanged,
}: {
  video: Video;
  quality: AiQuality;
  onBusyChange: (busy: boolean) => void;
  getTime: () => number;
  onNoteSaved?: () => void;
  onUsageChanged?: () => void;
}) {
  return (
    <div className="ai-question-panel">
      <AiChat
        youtubeId={video.youtube_id}
        videoId={video.id}
        getTime={getTime}
        onNoteSaved={onNoteSaved}
        onUsageChanged={onUsageChanged}
        onBusyChange={onBusyChange}
        showUsage={false}
        videoTitle={video.title}
        videoChannel={video.channel_name}
        videoTags={video.tags}
        quality={quality}
      />
    </div>
  );
}
