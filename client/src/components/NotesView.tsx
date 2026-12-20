import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { NoteWithVideo, ActionWithVideo, ActionStatus } from '../api';
import { getAllNotes, deleteNoteById, getVideo, getAllActions, updateActionStatus } from '../api';
import { formatTime, parseSqliteDate } from '../utils/format';
import type { PlayerSession } from '../playerTypes';
import { useToast } from './Toast';
import { useAuth } from '../context/AuthContext';
import { ChevronMark, CloseMark } from './IconMarks';

/** 栞一覧を Markdown テキストに変換 */
function notesToMarkdown(notes: NoteWithVideo[]): string {
  // 動画ごとにグループ化
  const grouped = new Map<number, { title: string; youtubeId: string; notes: NoteWithVideo[] }>();
  for (const note of notes) {
    const entry = grouped.get(note.video_id);
    if (entry) {
      entry.notes.push(note);
    } else {
      grouped.set(note.video_id, {
        title: note.video_title,
        youtubeId: note.video_youtube_id,
        notes: [note],
      });
    }
  }

  const lines: string[] = [];
  lines.push(`# 栞一覧`);
  lines.push(`> エクスポート日時: ${new Date().toLocaleString('ja-JP')}`);
  lines.push('');

  for (const [, group] of grouped) {
    lines.push(`## ${group.title}`);
    lines.push(`https://www.youtube.com/watch?v=${group.youtubeId}`);
    lines.push('');

    for (const note of group.notes) {
      const time = formatTime(note.timestamp_seconds);
      const isAi = note.content.startsWith('[AI] ');
      const content = note.content === '栞' ? '' : isAi ? note.content.slice(5) : note.content;
      const prefix = isAi ? '**[AI]** ' : '';
      lines.push(content ? `- **${time}** — ${prefix}${content}` : `- **${time}**`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

/** Markdown 文字列を .md ファイルとしてダウンロード */
function downloadMarkdown(md: string, filename: string) {
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

type NoteKind = 'summary' | 'flashcards' | 'bookmark';

/** ノート本文から種別を判定する（保存時の見出しで見分ける） */
function noteKind(content: string): NoteKind {
  if (content.startsWith('# フラッシュカード')) return 'flashcards';
  if (content.startsWith('# AI要約')) return 'summary';
  return 'bookmark';
}

/**
 * AI生成ノート（要約・フラッシュカード）の種別ラベルと、一覧表示用に
 * 整形した本文を返す。一覧はプレーンテキスト表示なので、見出しと装飾記号
 * (`# ` や `**`) を除いて読みやすくする。該当しなければ label は null。
 */
function describeNote(content: string): { label: string | null; text: string } {
  const match = content.match(/^# (.+?)\n\n([\s\S]*)$/);
  if (match) {
    const heading = match[1].trim();
    const label = heading === 'フラッシュカード' ? 'カード' : heading === 'AI要約' ? '要約' : null;
    if (label) {
      return { label, text: match[2].replace(/\*\*/g, '') };
    }
  }
  return { label: null, text: content };
}

/**
 * 「# フラッシュカード」ノートを問い/答えの配列に戻す。
 * 保存形式は `## 1. {front}\n\n{back}\n\n## 2. ...`（AiStudyModal の保存に対応）。
 */
function parseFlashcards(content: string): { front: string; back: string }[] {
  const cards: { front: string; back: string }[] = [];
  let cur: { front: string; back: string[] } | null = null;
  for (const line of content.split('\n')) {
    const heading = line.match(/^##\s*\d+\.\s*(.*)$/);
    if (heading) {
      if (cur) cards.push({ front: cur.front, back: cur.back.join('\n').trim() });
      cur = { front: heading[1].trim(), back: [] };
    } else if (cur) {
      cur.back.push(line);
    }
  }
  if (cur) cards.push({ front: cur.front, back: cur.back.join('\n').trim() });
  return cards.filter(c => c.front);
}

type ViewKey = 'review' | 'actions';

const VIEWS: { key: ViewKey; label: string }[] = [
  { key: 'review', label: '読み返す' },
  { key: 'actions', label: '実践' },
];

/** 動画ごとに栞を束ねる（取得順 = 新しい順の先頭出現を保つ） */
interface VideoNoteGroup {
  videoId: number;
  title: string;
  youtubeId: string;
  thumbnail: string;
  notes: NoteWithVideo[];
}

function groupNotesByVideo(notes: NoteWithVideo[]): VideoNoteGroup[] {
  const map = new Map<number, VideoNoteGroup>();
  for (const note of notes) {
    const entry = map.get(note.video_id);
    if (entry) {
      entry.notes.push(note);
    } else {
      map.set(note.video_id, {
        videoId: note.video_id,
        title: note.video_title,
        youtubeId: note.video_youtube_id,
        thumbnail: note.video_thumbnail,
        notes: [note],
      });
    }
  }
  return [...map.values()];
}

/**
 * オフライン読み返し用のローカルキャッシュ。最後に取得できた栞一覧を保存し、
 * 圏外では読み取り専用でそれを表示する（通勤中の復習を成立させる）。
 */
function notesCacheKey(username: string | undefined): string {
  return `notes_cache_v1:${username ?? 'anon'}`;
}

function saveNotesCache(username: string | undefined, notes: NoteWithVideo[]) {
  try { localStorage.setItem(notesCacheKey(username), JSON.stringify(notes)); } catch { /* 容量超過は無視 */ }
}

function loadNotesCache(username: string | undefined): NoteWithVideo[] | null {
  try {
    const raw = localStorage.getItem(notesCacheKey(username));
    return raw ? JSON.parse(raw) as NoteWithVideo[] : null;
  } catch {
    return null;
  }
}

interface Props {
  onOpenPlayer: (session: PlayerSession) => void;
  onOpenLibrary: () => void;
}

export default function NotesView({ onOpenPlayer, onOpenLibrary }: Props) {
  const toast = useToast();
  const [notes, setNotes] = useState<NoteWithVideo[]>([]);
  const [search, setSearch] = useState('');
  const [view, setView] = useState<ViewKey>('review');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  // オフラインでキャッシュ表示中かどうか（読み取り専用の注意書きを出す）
  const [offlineShown, setOfflineShown] = useState(false);
  const { user } = useAuth();
  // 検索のデバウンス中に古い応答が新しい結果を上書きしないよう、最新リクエストのみ反映する
  const loadReqRef = useRef(0);

  const load = useCallback(async (q: string) => {
    const reqId = ++loadReqRef.current;
    setLoading(true);
    setLoadError('');
    try {
      const data = await getAllNotes(q || undefined);
      if (reqId !== loadReqRef.current) return;
      setNotes(data);
      setOfflineShown(false);
      if (!q) saveNotesCache(user?.username, data);
    } catch {
      if (reqId !== loadReqRef.current) return;
      if (navigator.onLine === false) {
        // 圏外なら最後に取得できた栞を読み取り専用で表示（検索はローカルで絞る）
        const cached = loadNotesCache(user?.username);
        if (cached) {
          const keyword = q.trim().toLowerCase();
          setNotes(keyword
            ? cached.filter(n =>
                n.content.toLowerCase().includes(keyword) ||
                n.video_title.toLowerCase().includes(keyword))
            : cached);
          setOfflineShown(true);
        } else {
          setLoadError('オフラインです。接続が戻ってから再試行してください');
        }
      } else {
        setLoadError('栞を読み込めませんでした');
      }
    } finally {
      if (reqId === loadReqRef.current) setLoading(false);
    }
  }, [user?.username]);

  // 検索入力後 300ms のデバウンス
  useEffect(() => {
    const timer = setTimeout(() => load(search), search ? 300 : 0);
    return () => clearTimeout(timer);
  }, [search, load]);

  const noteGroups = useMemo(() => groupNotesByVideo(notes), [notes]);

  const handleNoteClick = async (note: NoteWithVideo) => {
    let video;
    try {
      video = await getVideo(note.video_id);
    } catch {
      toast.error('動画を開けませんでした');
      return;
    }
    onOpenPlayer({
      mode: { type: 'single', video, initialTime: note.timestamp_seconds },
      // プレイヤー内で栞を追加・削除した場合に一覧へ反映する
      onClose: () => load(search),
      launchVisual: {
        youtubeId: video.youtube_id,
        title: video.title,
        channelName: note.video_channel_name || video.channel_name,
        channelAvatar: note.video_channel_avatar,
        thumbnail: video.thumbnail,
      },
    });
  };

  const handleDelete = async (e: React.MouseEvent, noteId: number) => {
    e.stopPropagation();
    try {
      await deleteNoteById(noteId);
      setNotes(prev => prev.filter(n => n.id !== noteId));
    } catch {
      toast.error('栞を削除できませんでした');
    }
  };

  const renderNote = (note: NoteWithVideo) => {
    const kind = noteKind(note.content);
    if (kind === 'flashcards') {
      return <FlashcardNoteItem key={note.id} note={note} onDelete={handleDelete} />;
    }
    if (kind === 'summary') {
      return <SummaryNoteItem key={note.id} note={note} onDelete={handleDelete} />;
    }
    const { label, text } = describeNote(note.content);
    const content = note.content === '栞' ? '' : text;
    return (
      <li key={note.id} className="note-item">
        <button
          type="button"
          className="note-open-btn"
          onClick={() => void handleNoteClick(note)}
          title="この位置から再生"
          aria-label={`${note.video_title}を${formatTime(note.timestamp_seconds)}から再生`}
        >
          <img loading="lazy"
            className="note-thumb"
            src={note.video_thumbnail || `https://img.youtube.com/vi/${note.video_youtube_id}/mqdefault.jpg`}
            alt=""
          />
          <div className="note-body">
            <span className="note-video-title">
              {note.video_title}
            </span>
            <div className="note-content-row">
              <span className="note-timestamp-badge">
                {formatTime(note.timestamp_seconds)}
              </span>
              {label && <span className="note-type-badge">{label}</span>}
              <span className="note-content-text">
                {content}
              </span>
            </div>
          </div>
        </button>
        <button
          className="note-delete-btn"
          onClick={e => handleDelete(e, note.id)}
          title="栞を削除"
          aria-label="栞を削除"
        >
          <CloseMark size={18} />
        </button>
      </li>
    );
  };

  return (
    <div className="notes-view">
      <div className="notes-toolbar">
        <input
          type="text"
          className="notes-search-input"
          placeholder="栞を検索..."
          aria-label="栞を検索"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        {!loading && notes.length > 0 && view === 'review' && (
          <>
            <span className="notes-total">
              {`${notes.length} 件`}
            </span>
            <button
              className="notes-download-btn"
              onClick={() => {
                const md = notesToMarkdown(notes);
                const date = new Date().toISOString().slice(0, 10);
                downloadMarkdown(md, `notes-${date}.md`);
              }}
              title="Markdownとしてダウンロード"
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/>
              </svg>
              .md
            </button>
          </>
        )}
      </div>

      <div className="notes-filter" role="group" aria-label="表示切替">
        {VIEWS.map(f => (
          <button
            key={f.key}
            type="button"
            className={`notes-filter-chip${view === f.key ? ' active' : ''}`}
            aria-pressed={view === f.key}
            onClick={() => setView(f.key)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {offlineShown && (
        <p className="notes-offline-note" role="status">
          オフライン表示中 — 最後に取得した栞を表示しています
        </p>
      )}

      {view === 'actions' ? (
        <ActionsOverview search={search} />
      ) : loading ? (
        <div className="skeleton-list" role="status" aria-label="読み込み中">
          {Array.from({ length: 4 }, (_, i) => <div key={i} className="skeleton skeleton-row" />)}
        </div>
      ) : loadError ? (
        <div className="empty-state notes-error-state">
          <h3 className="empty-state-title">{loadError}</h3>
          <p className="empty-state-body">通信状態を確認して、もう一度お試しください。</p>
          <button
            type="button"
            className="btn-primary notes-retry-btn"
            onClick={() => void load(search)}
          >
            再試行
          </button>
        </div>
      ) : notes.length === 0 ? (
        search ? (
          <div className="empty-state">
            <p className="empty-state-body">一致する栞がありません。検索語を変えてお試しください。</p>
            <button type="button" className="btn-secondary" onClick={() => setSearch('')}>
              検索を解除
            </button>
          </div>
        ) : (
          <div className="empty-state">
            <h3 className="empty-state-title">栞はまだありません</h3>
            <p className="empty-state-body">動画を再生し、残したい位置で「栞を挟む」を押してください。</p>
            <button type="button" className="btn-primary" onClick={onOpenLibrary}>
              動画を選ぶ
            </button>
          </div>
        )
      ) : (
        <ul className="notes-list">
          {noteGroups.map(group => (
            <VideoNotesGroup
              key={group.videoId}
              group={group}
              forceOpen={Boolean(search)}
              renderNote={renderNote}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * 動画1本分の栞をまとめたグループ。「あの動画、何て言ってたっけ」に
 * 1タップで答えるため、頭の中の単位（動画）で束ねる。検索中は自動展開。
 */
function VideoNotesGroup({
  group,
  forceOpen,
  renderNote,
}: {
  group: VideoNoteGroup;
  forceOpen: boolean;
  renderNote: (note: NoteWithVideo) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const isOpen = open || forceOpen;
  const bookmarkCount = group.notes.filter(n => noteKind(n.content) === 'bookmark').length;
  const hasSummary = group.notes.some(n => noteKind(n.content) === 'summary');
  const hasCards = group.notes.some(n => noteKind(n.content) === 'flashcards');
  const digest = [
    bookmarkCount > 0 ? `栞${bookmarkCount}` : '',
    hasSummary ? '要約' : '',
    hasCards ? 'カード' : '',
  ].filter(Boolean).join(' · ');

  return (
    <li className="notes-group">
      <button
        type="button"
        className="notes-group-head"
        onClick={() => setOpen(o => !o)}
        aria-expanded={isOpen}
      >
        <img
          loading="lazy"
          className="note-thumb"
          src={group.thumbnail || `https://img.youtube.com/vi/${group.youtubeId}/mqdefault.jpg`}
          alt=""
        />
        <div className="note-body">
          <span className="note-video-title">{group.title}</span>
          <div className="note-content-row">
            <span className="note-content-text">{digest}</span>
          </div>
        </div>
        <span className="notes-group-chevron" aria-hidden="true">
          <ChevronMark direction={isOpen ? 'up' : 'down'} />
        </span>
      </button>
      {isOpen && (
        <ul className="notes-group-items">
          {group.notes.map(renderNote)}
        </ul>
      )}
    </li>
  );
}

/**
 * フラッシュカードのノート項目。動画再生ではなく「答えを隠した自己テスト」を提供する。
 * タップで開き、各カードの答えは個別に「答えを見る」で表示（想起練習を保つ）。
 */
function FlashcardNoteItem({
  note,
  onDelete,
}: {
  note: NoteWithVideo;
  onDelete: (e: React.MouseEvent, noteId: number) => void;
}) {
  const cards = useMemo(() => parseFlashcards(note.content), [note.content]);
  const [open, setOpen] = useState(false);
  const [revealed, setRevealed] = useState<Set<number>>(new Set());

  const toggleReveal = (i: number) =>
    setRevealed(prev => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  return (
    <li className="note-item note-item--flashcard">
      <button
        type="button"
        className="note-open-btn"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        aria-label={`${note.video_title}のフラッシュカードを復習`}
      >
        <img
          loading="lazy"
          className="note-thumb"
          src={note.video_thumbnail || `https://img.youtube.com/vi/${note.video_youtube_id}/mqdefault.jpg`}
          alt=""
        />
        <div className="note-body">
          <span className="note-video-title">{note.video_title}</span>
          <div className="note-content-row">
            <span className="note-type-badge">カード</span>
            <span className="note-content-text">
              {cards.length}枚 · タップで{open ? '閉じる' : '復習'}
            </span>
          </div>
        </div>
      </button>
      <button
        className="note-delete-btn"
        onClick={e => onDelete(e, note.id)}
        title="栞を削除"
        aria-label="栞を削除"
      >
        <CloseMark size={18} />
      </button>
      {open && (
        <ol className="note-flashcards">
          {cards.map((card, i) => (
            <li key={i} className="note-flashcard">
              <p className="note-flashcard-front">{i + 1}. {card.front}</p>
              {revealed.has(i) ? (
                <p className="note-flashcard-back">{card.back}</p>
              ) : (
                <button
                  type="button"
                  className="note-flashcard-reveal"
                  onClick={() => toggleReveal(i)}
                >
                  答えを見る
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
    </li>
  );
}

/** 「# AI要約」ノートの見出しを外し、本文の Markdown を返す */
function summaryBody(content: string): string {
  return content.replace(/^# AI要約\r?\n\r?\n?/, '').trim();
}

/**
 * AI要約のノート項目。剥き出しのプレーンテキストではなく、タップで展開して
 * 本来の Markdown（箇条書き・見出し・太字）で整形表示し、読みやすくする。
 */
function SummaryNoteItem({
  note,
  onDelete,
}: {
  note: NoteWithVideo;
  onDelete: (e: React.MouseEvent, noteId: number) => void;
}) {
  const body = useMemo(() => summaryBody(note.content), [note.content]);
  const [open, setOpen] = useState(false);

  return (
    <li className="note-item note-item--summary">
      <button
        type="button"
        className="note-open-btn"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        aria-label={`${note.video_title}の要約を${open ? '閉じる' : '開く'}`}
      >
        <img
          loading="lazy"
          className="note-thumb"
          src={note.video_thumbnail || `https://img.youtube.com/vi/${note.video_youtube_id}/mqdefault.jpg`}
          alt=""
        />
        <div className="note-body">
          <span className="note-video-title">{note.video_title}</span>
          <div className="note-content-row">
            <span className="note-type-badge">要約</span>
            <span className="note-content-text">タップで{open ? '閉じる' : '開く'}</span>
          </div>
        </div>
      </button>
      <button
        className="note-delete-btn"
        onClick={e => onDelete(e, note.id)}
        title="栞を削除"
        aria-label="栞を削除"
      >
        <CloseMark size={18} />
      </button>
      {open && (
        <div className="note-summary-body markdown-body">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{body}</ReactMarkdown>
        </div>
      )}
    </li>
  );
}

/**
 * 実践アクションの横断ビュー。全動画のアクションと実践状況をまとめて確認・更新できる。
 * チェック = 実践した(done)。「不要」にしたものは薄く表示する。
 */
function ActionsOverview({ search }: { search: string }) {
  const toast = useToast();
  const [actions, setActions] = useState<ActionWithVideo[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [updatingIds, setUpdatingIds] = useState<Set<number>>(new Set());

  const load = useCallback(async () => {
    setLoadError('');
    try {
      setActions(await getAllActions());
    } catch {
      setLoadError('実践リストを読み込めませんでした');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const filtered = useMemo(() => {
    if (!actions) return [];
    const q = search.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(a =>
      a.text.toLowerCase().includes(q) || a.video_title.toLowerCase().includes(q));
  }, [actions, search]);

  // 動画ごとにグループ化（取得順 = 更新が新しい順を維持）
  const groups = useMemo(() => {
    const map = new Map<number, { title: string; items: ActionWithVideo[] }>();
    for (const a of filtered) {
      const entry = map.get(a.video_id);
      if (entry) entry.items.push(a);
      else map.set(a.video_id, { title: a.video_title, items: [a] });
    }
    return [...map.values()];
  }, [filtered]);

  const doneCount = filtered.filter(a => a.status === 'done').length;
  const activeCount = filtered.filter(a => a.status !== 'skip').length;

  const toggleDone = async (item: ActionWithVideo) => {
    const next: ActionStatus = item.status === 'done' ? 'todo' : 'done';
    setUpdatingIds(prev => new Set(prev).add(item.id));
    setActions(prev => prev?.map(a => (a.id === item.id ? { ...a, status: next } : a)) ?? prev);
    try {
      await updateActionStatus(item.id, next);
    } catch {
      setActions(prev => prev?.map(a => (a.id === item.id ? { ...a, status: item.status } : a)) ?? prev);
      toast.error('更新できませんでした');
    } finally {
      setUpdatingIds(prev => {
        const n = new Set(prev);
        n.delete(item.id);
        return n;
      });
    }
  };

  if (loadError) {
    return (
      <div className="empty-state notes-error-state">
        <h3 className="empty-state-title">{loadError}</h3>
        <button type="button" className="btn-primary notes-retry-btn" onClick={() => void load()}>
          再試行
        </button>
      </div>
    );
  }
  if (actions == null) {
    return (
      <div className="skeleton-list" role="status" aria-label="読み込み中">
        {Array.from({ length: 3 }, (_, i) => <div key={i} className="skeleton skeleton-row" />)}
      </div>
    );
  }
  if (actions.length === 0) {
    return (
      <div className="empty-state">
        <h3 className="empty-state-title">実践リストはまだありません</h3>
        <p className="empty-state-body">動画のAI学習「実践」タブでアクションを抽出し、実践リストに保存してください。</p>
      </div>
    );
  }
  if (filtered.length === 0) {
    return (
      <div className="empty-state">
        <p className="empty-state-body">一致するアクションがありません。検索語を変えてお試しください。</p>
      </div>
    );
  }

  return (
    <div className="actions-overview">
      <p className="action-saved-progress">実践 {doneCount} / {activeCount}</p>
      {groups.map(group => (
        <section key={group.title + group.items[0].id} className="actions-overview-group">
          <h3 className="actions-overview-title" title={group.title}>{group.title}</h3>
          <ul className="action-list">
            {group.items.map(item => (
              <li
                key={item.id}
                className={`action-item${item.status === 'done' ? ' done' : ''}${item.status === 'skip' ? ' skipped' : ''}`}
              >
                <label className="action-check">
                  <input
                    type="checkbox"
                    checked={item.status === 'done'}
                    disabled={updatingIds.has(item.id)}
                    onChange={() => void toggleDone(item)}
                  />
                  <span>{item.text}</span>
                  {item.status === 'todo' && Date.now() - parseSqliteDate(item.created_at).getTime() > 3 * 24 * 60 * 60 * 1000 && (
                    <span className="action-skip-badge action-stale-badge">そろそろ</span>
                  )}
                  {item.status === 'skip' && <span className="action-skip-badge">不要</span>}
                </label>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
