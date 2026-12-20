import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Components } from 'react-markdown';
import {
  askAi,
  addVideoNote,
  deleteVideoNote,
  fetchAiAskDailyUsage,
  type AiAskDailyUsage,
  type AiQuality,
} from '../api';
import { formatTime } from '../utils/format';
import { AI_INITIAL_CHIPS, AI_FOLLOWUP_CHIPS } from '../constants/aiChips';
import { useToast } from './Toast';
import { useAuth } from '../context/AuthContext';
import { BookmarkMark, CloseMark } from './IconMarks';

interface Message {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  atTime?: number;
  isError?: boolean;
}

interface Props {
  youtubeId: string;
  videoId?: number;
  getTime: () => number;
  onNoteSaved?: () => void;
  initialQuestion?: string;
  videoTitle?: string;
  videoChannel?: string;
  videoTags?: string;
  showUsage?: boolean;
  onUsageChanged?: () => void;
  onBusyChange?: (busy: boolean) => void;
  quality?: AiQuality;
}

function plainTextFromNodes(children: React.ReactNode): string {
  if (children == null || typeof children === 'boolean') return '';
  if (typeof children === 'string' || typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map(plainTextFromNodes).join('');
  if (typeof children === 'object' && children !== null && 'props' in children) {
    const p = (children as { props?: { children?: React.ReactNode } }).props;
    if (p?.children != null) return plainTextFromNodes(p.children);
  }
  return '';
}

function buildContextHint(title?: string, channel?: string, tags?: string): string | null {
  const parts: string[] = [];
  if (title?.trim()) parts.push(title.trim());
  if (channel?.trim()) parts.push(channel.trim());
  if (tags?.trim()) parts.push(tags.split(',').map(t => t.trim()).filter(Boolean).slice(0, 5).join('・'));
  if (parts.length === 0) return null;
  const line = `想定テーマ: ${parts.join(' ｜ ')}`;
  return line.length > 160 ? `${line.slice(0, 157)}…` : line;
}

function persistAiThread(key: string, messages: Message[], savedMap: Map<string, number>) {
  try {
    sessionStorage.setItem(
      key,
      JSON.stringify({
        messages,
        savedEntries: Array.from(savedMap.entries()),
      }),
    );
  } catch {
    /* quota / private mode */
  }
}

export default function AiChat({
  youtubeId,
  videoId,
  getTime,
  onNoteSaved,
  initialQuestion,
  videoTitle,
  videoChannel,
  videoTags,
  showUsage = true,
  onUsageChanged,
  onBusyChange,
  quality = 'fast',
}: Props) {
  const toast = useToast();
  const { user } = useAuth();
  // ユーザーごとに分離する（同一端末で別ユーザーのAI会話・保存メモIDが混ざるのを防ぐ）
  const storageKey = `aiChatThread:${user?.username ?? 'anon'}:${youtubeId}`;
  const [messages, setMessages] = useState<Message[]>([]);
  const [savedMap, setSavedMap] = useState<Map<string, number>>(() => new Map());
  const [storageReady, setStorageReady] = useState(false);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [autoSavePrompt, setAutoSavePrompt] = useState<string | null>(null);
  const [liveTime, setLiveTime] = useState(0);
  const [dailyUsage, setDailyUsage] = useState<AiAskDailyUsage | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const shouldAutoScrollRef = useRef(true);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const streamingIdRef = useRef<string | null>(null);
  const sentInitialRef = useRef<string | null>(null);
  const handleSendRef = useRef<(overrideText?: string) => void>(() => {});
  const messagesRef = useRef<Message[]>(messages);
  const savedMapRef = useRef<Map<string, number>>(savedMap);
  const mountedRef = useRef(true);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  messagesRef.current = messages;
  savedMapRef.current = savedMap;

  const contextHint = useMemo(
    () => buildContextHint(videoTitle, videoChannel, videoTags),
    [videoTitle, videoChannel, videoTags],
  );

  useEffect(() => {
    onBusyChange?.(streaming);
  }, [streaming, onBusyChange]);

  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  useEffect(() => {
    setStorageReady(false);
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (raw) {
        const p = JSON.parse(raw) as { messages?: Message[]; savedEntries?: [string, number][] };
        setMessages(Array.isArray(p.messages) ? p.messages : []);
        setSavedMap(new Map(Array.isArray(p.savedEntries) ? p.savedEntries : []));
      } else {
        setMessages([]);
        setSavedMap(new Map());
      }
    } catch {
      setMessages([]);
      setSavedMap(new Map());
    }
    sentInitialRef.current = null;
    setStorageReady(true);
  }, [storageKey]);

  /** パネル閉じ・動画切替: 直前のキーへ同期保存しストリーム中断（streaming 中は debounce 保存がスキップされるため必須） */
  useEffect(() => {
    const key = storageKey;
    return () => {
      abortRef.current?.abort();
      persistAiThread(key, messagesRef.current, savedMapRef.current);
    };
  }, [storageKey]);

  useEffect(() => {
    if (!storageReady || streaming) return;
    const t = window.setTimeout(() => {
      persistAiThread(storageKey, messages, savedMap);
    }, 400);
    return () => window.clearTimeout(t);
  }, [messages, savedMap, streaming, storageKey, storageReady]);

  useEffect(() => {
    const tick = () => setLiveTime(Math.floor(getTime()));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [getTime]);

  const refreshDailyUsage = useCallback(() => {
    void fetchAiAskDailyUsage()
      .then(u => {
        if (mountedRef.current) setDailyUsage(u);
      })
      .catch(() => {
        if (mountedRef.current) setDailyUsage(null);
      });
  }, []);

  useEffect(() => {
    if (!storageReady) return;
    refreshDailyUsage();
  }, [storageReady, refreshDailyUsage]);

  const handleSend = useCallback(
    async (overrideText?: string) => {
      const question = (overrideText !== undefined ? overrideText : input).trim();
      if (!question || streaming) return;

      const currentTime = Math.floor(getTime());
      const userMsg: Message = {
        id: `u-${Date.now()}`,
        role: 'user',
        text: question,
        atTime: currentTime,
      };
      const assistantId = `a-${Date.now()}`;
      const assistantMsg: Message = {
        id: assistantId,
        role: 'assistant',
        text: '',
      };

      streamingIdRef.current = assistantId;
      shouldAutoScrollRef.current = true;
      setMessages(prev => [...prev, userMsg, assistantMsg]);
      setInput('');
      setStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        await askAi(
          {
            youtubeId,
            question,
            currentTime,
            videoTitle: videoTitle?.trim() || undefined,
            videoChannel: videoChannel?.trim() || undefined,
            videoTags: videoTags?.trim() || undefined,
            quality,
          },
          chunk => {
            if (!mountedRef.current) return;
            setMessages(prev =>
              prev.map(m => (m.id === assistantId ? { ...m, text: m.text + chunk } : m)),
            );
          },
          controller.signal,
        );
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') return;
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : '';
        const errorText = msg.includes('GEMINI_API_KEY')
          ? 'APIキーが設定されていません。サーバーの .env ファイルを確認してください。'
          : msg || 'エラーが発生しました。もう一度お試しください。';
        setMessages(prev =>
          prev.map(m => (m.id === assistantId ? { ...m, text: errorText, isError: true } : m)),
        );
      } finally {
        if (mountedRef.current) {
          setStreaming(false);
          refreshDailyUsage();
          onUsageChanged?.();
          // ユーザーが中断したときは保存プロンプトを出さない
          if (videoId && streamingIdRef.current && !controller.signal.aborted) {
            const aid = streamingIdRef.current;
            setAutoSavePrompt(aid);
            if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
            autoSaveTimerRef.current = setTimeout(() => {
              if (!mountedRef.current) return;
              setAutoSavePrompt(prev => (prev === aid ? null : prev));
            }, 6000);
          }
          textareaRef.current?.focus();
        }
        streamingIdRef.current = null;
        abortRef.current = null;
      }
    },
    [
      input,
      streaming,
      getTime,
      youtubeId,
      videoId,
      videoTitle,
      videoChannel,
      videoTags,
      quality,
      refreshDailyUsage,
      onUsageChanged,
    ],
  );

  handleSendRef.current = (t?: string) => {
    void handleSend(t);
  };

  useEffect(() => {
    if (!storageReady) return;
    if (!initialQuestion || initialQuestion === sentInitialRef.current) return;
    if (messages.length > 0) return;
    sentInitialRef.current = initialQuestion;
    void handleSend(initialQuestion);
  }, [initialQuestion, storageReady, messages.length, handleSend]);

  useEffect(() => {
    if (messages.length === 0 || !shouldAutoScrollRef.current) return;
    const container = messagesContainerRef.current;
    if (container) container.scrollTop = container.scrollHeight;
  }, [messages]);

  const handleMessagesScroll = () => {
    const container = messagesContainerRef.current;
    if (!container) return;
    const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
    shouldAutoScrollRef.current = distanceFromBottom <= 80;
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, []);

  const handleStop = () => {
    abortRef.current?.abort();
    setStreaming(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const handleToggleNote = useCallback(
    async (msgId: string, text: string, atTime: number) => {
      if (!videoId || savingId === msgId) return;
      setSavingId(msgId);
      try {
        const noteId = savedMap.get(msgId);
        if (noteId != null) {
          await deleteVideoNote(videoId, noteId);
          setSavedMap(prev => {
            const next = new Map(prev);
            next.delete(msgId);
            return next;
          });
        } else {
          const note = await addVideoNote(videoId, {
            timestamp_seconds: atTime,
            content: `[AI] ${text}`,
          });
          setSavedMap(prev => new Map(prev).set(msgId, note.id));
        }
        onNoteSaved?.();
      } catch {
        toast.error('栞に保存できませんでした');
      } finally {
        setSavingId(null);
      }
    },
    [videoId, savedMap, savingId, onNoteSaved, toast],
  );

  const getAtTimeForAssistant = (msgId: string): number => {
    const idx = messages.findIndex(m => m.id === msgId);
    for (let i = idx - 1; i >= 0; i--) {
      if (messages[i].role === 'user' && messages[i].atTime != null) {
        return messages[i].atTime!;
      }
    }
    return 0;
  };

  const lastMsgId = messages[messages.length - 1]?.id;
  const lastAssistantMsgId = [...messages]
    .reverse()
    .find(m => m.role === 'assistant' && !m.isError)?.id;

  const assistantMarkdownComponents = useMemo((): Components => {
    return {
      strong({ children }) {
        const term = plainTextFromNodes(children).trim();
        if (!term || term.length > 80) return <strong>{children}</strong>;
        const askTerm = () => {
          handleSendRef.current(`「${term}」とは何ですか？簡潔に教えて`);
        };
        return (
          <span className="ai-term-wrap">
            <strong
              className="ai-md-term"
              title="Shift+クリックでも用語を質問できます"
              onClick={e => {
                if (e.shiftKey) {
                  e.preventDefault();
                  askTerm();
                }
              }}
            >
              {children}
            </strong>
            <button
              type="button"
              className="ai-term-ask-btn"
              aria-label={`「${term}」について質問する`}
              title="この用語について質問"
              onClick={e => {
                e.preventDefault();
                e.stopPropagation();
                askTerm();
              }}
            >
              <span aria-hidden="true">?</span>
            </button>
          </span>
        );
      },
    };
  }, []);

  const refTimeLabel =
    liveTime > 0 ? (
      <>
        送信時は <span className="ai-chat-ref-time-mark">{formatTime(liveTime)}</span> 付近を参照します
      </>
    ) : (
      <>送信時は現在の再生位置を参照します</>
    );

  return (
    <div className="ai-chat">
      {contextHint && (
        <div className="ai-chat-context-hint" title={contextHint}>
          {contextHint}
        </div>
      )}
      {showUsage && dailyUsage != null && (
        <div className="ai-chat-daily-usage" aria-live="polite">
          本日のAI利用: 残り {dailyUsage.askRemaining} 回（上限 {dailyUsage.askLimit}）
        </div>
      )}
      <div
        ref={messagesContainerRef}
        className="ai-chat-messages"
        onScroll={handleMessagesScroll}
        aria-busy={streaming}
      >
        <span className="sr-only" role="status" aria-live="polite">
          {streaming ? 'AIが回答を生成しています' : ''}
        </span>
        {messages.length === 0 ? (
          <div className="ai-chat-empty">
            <div className="ai-chat-empty-icon" aria-hidden="true">
              AI
            </div>
            <p>動画について質問できます</p>
            <p className="ai-chat-empty-hint">
              要約、用語解説、理解確認に使えます
            </p>
            <div className="ai-suggest-chips ai-suggest-chips-initial">
              {AI_INITIAL_CHIPS.map(chip => (
                <button key={chip} type="button" className="ai-chip" onClick={() => void handleSend(chip)}>
                  {chip}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map(m => (
            <div key={m.id} className={`ai-message ai-message-${m.role}`}>
              {m.role === 'user' && (
                <div className="ai-message-meta">
                  {m.atTime != null && m.atTime > 0 ? (
                    <>
                      <span className="ai-message-time">{formatTime(m.atTime)}</span> 付近の内容について
                    </>
                  ) : (
                    '動画の内容について'
                  )}
                </div>
              )}
              <div
                className={`ai-message-bubble ${m.isError ? 'ai-message-error' : ''} ${m.role === 'assistant' && streaming && m.id === lastMsgId ? 'ai-streaming' : ''}`}
              >
                {m.role === 'assistant' && !m.isError && m.text && !streaming && (
                  <div className="ai-bubble-icons">
                    {videoId && (
                      <button
                        type="button"
                        className={`ai-bubble-icon ${savedMap.has(m.id) ? 'saved' : ''}`}
                        onClick={() => void handleToggleNote(m.id, m.text, getAtTimeForAssistant(m.id))}
                        title={savedMap.has(m.id) ? '保存を解除' : '栞に保存'}
                        aria-label={savedMap.has(m.id) ? '栞の保存を解除' : '栞に保存'}
                        disabled={savingId === m.id}
                        aria-busy={savingId === m.id}
                      >
                        {savingId === m.id ? (
                          <span className="ai-tts-spinner" />
                        ) : (
                          <BookmarkMark size={13} filled={savedMap.has(m.id)} />
                        )}
                      </button>
                    )}
                  </div>
                )}
                {m.role === 'assistant' && !m.text && streaming && m.id === lastMsgId && (
                  <span className="ai-thinking">
                    <span className="ai-thinking-dots">
                      <span />
                      <span />
                      <span />
                    </span>
                    AIが回答を生成中…
                  </span>
                )}
                {m.role === 'assistant' &&
                  !m.isError &&
                  !m.text &&
                  !streaming &&
                  m.id === lastMsgId && (
                    <p className="ai-stale-incomplete-hint" role="status">
                      前回の回答が途中で終わっています。同じ内容でもう一度質問するか、下の入力から続きをどうぞ。
                    </p>
                  )}
                {m.role === 'assistant' && m.text ? (
                  <ReactMarkdown remarkPlugins={[remarkGfm]} components={assistantMarkdownComponents}>
                    {m.text}
                  </ReactMarkdown>
                ) : (
                  m.text
                )}
                {m.role === 'assistant' && streaming && m.id === lastMsgId && m.text && (
                  <span className="ai-cursor" />
                )}
              </div>

              {autoSavePrompt === m.id && !savedMap.has(m.id) && (
                <div className="ai-save-prompt">
                  <button
                    type="button"
                    className="ai-save-prompt-btn"
                    onClick={() => {
                      void handleToggleNote(m.id, m.text, getAtTimeForAssistant(m.id));
                      setAutoSavePrompt(null);
                    }}
                  >
                    栞に保存
                  </button>
                  <button type="button" className="ai-save-prompt-dismiss" onClick={() => setAutoSavePrompt(null)}>
                    <CloseMark size={18} />
                    <span className="sr-only">保存案内を閉じる</span>
                  </button>
                </div>
              )}

              {m.role === 'assistant' && !m.isError && !streaming && m.text && m.id === lastAssistantMsgId && (
                <div className="ai-suggest-chips">
                  {AI_FOLLOWUP_CHIPS.map(chip => (
                    <button key={chip} type="button" className="ai-chip" onClick={() => void handleSend(chip)}>
                      {chip}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))
        )}
        <div />
      </div>

      <div className="ai-chat-input-area">
        <div className="ai-chat-ref-time" aria-live="polite">
          {refTimeLabel}
        </div>
        <textarea
          ref={textareaRef}
          className="ai-chat-textarea"
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="質問を入力...（Enter で送信、Shift+Enter で改行）"
          aria-label="AIへの質問"
          rows={2}
          disabled={streaming}
          aria-busy={streaming}
        />
        <div className="ai-chat-actions">
          {streaming ? (
            <button type="button" className="ai-chat-stop" onClick={handleStop}>
              ■ 停止
            </button>
          ) : (
            <button
              type="button"
              className="ai-chat-send"
              onClick={() => void handleSend()}
              disabled={!input.trim()}
            >
              送信
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
