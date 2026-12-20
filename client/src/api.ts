import axios from 'axios';
import type { Video, Status, Playlist, PlaylistDetail } from './types';

// 本番は同一オリジン (/api)、開発は localhost:3003
const BASE_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3003/api';

const api = axios.create({ baseURL: BASE_URL });

const TOKEN_KEY = 'auth_token';
const USER_KEY = 'auth_username';
const DISPLAY_NAME_KEY = 'auth_display_name';
const REFRESH_KEY = 'auth_refresh_token';
const SESSION_EXPIRED_KEY = 'auth_session_expired';

function clearAuthSession(markExpired: boolean) {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  localStorage.removeItem(DISPLAY_NAME_KEY);
  localStorage.removeItem(REFRESH_KEY);
  if (markExpired) {
    sessionStorage.setItem(SESSION_EXPIRED_KEY, '1');
  }
  window.dispatchEvent(new CustomEvent('auth:logout'));
}

// Authorization ヘッダーを自動付与するインターセプター
api.interceptors.request.use(config => {
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// 401 を受け取ったらリフレッシュトークンで再取得を試みる。
// AxiosとSSE用fetchで同じPromiseを共有し、同時更新によるトークンローテーション競合を防ぐ。
let refreshPromise: Promise<string> | null = null;

function refreshAccessToken(): Promise<string> {
  if (refreshPromise) return refreshPromise;

  const refreshToken = localStorage.getItem(REFRESH_KEY);
  if (!refreshToken) {
    clearAuthSession(true);
    return Promise.reject(new Error('リフレッシュトークンがありません'));
  }

  refreshPromise = axios.post<{ token: string; refreshToken: string; username: string }>(
    `${BASE_URL}/auth/refresh`,
    { refreshToken },
  ).then(res => {
    const { token, refreshToken: newRefresh, username } = res.data;
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(REFRESH_KEY, newRefresh);
    localStorage.setItem(USER_KEY, username);
    return token;
  }).catch(error => {
    clearAuthSession(true);
    throw error;
  }).finally(() => {
    refreshPromise = null;
  });

  return refreshPromise;
}

api.interceptors.response.use(
  res => res,
  async err => {
    const originalRequest = err.config;
    if (!axios.isAxiosError(err) || err.response?.status !== 401 || originalRequest._retry) {
      return Promise.reject(err);
    }

    originalRequest._retry = true;
    try {
      const token = await refreshAccessToken();
      originalRequest.headers = originalRequest.headers ?? {};
      originalRequest.headers.Authorization = `Bearer ${token}`;
      return api(originalRequest);
    } catch {
      return Promise.reject(err);
    }
  }
);

async function authenticatedFetch(url: string, init: RequestInit): Promise<Response> {
  const request = (token: string | null) => {
    const headers = new Headers(init.headers);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return fetch(url, { ...init, headers });
  };

  let response = await request(localStorage.getItem(TOKEN_KEY));
  if (response.status !== 401 || !localStorage.getItem(REFRESH_KEY)) return response;

  const token = await refreshAccessToken();
  response = await request(token);
  return response;
}

/** axios エラーまたは通常の Error から表示メッセージを取り出すユーティリティ */
export function getErrorMessage(e: unknown, fallback: string): string {
  if (axios.isAxiosError(e)) {
    const data = e.response?.data as { error?: string } | undefined;
    return data?.error ?? fallback;
  }
  return e instanceof Error ? e.message : fallback;
}

// ── 認証 API ────────────────────────────────────────────────────────────

interface AuthResponse {
  token: string;
  username: string;
  displayName?: string;
  refreshToken?: string;
}

export async function loginUser(username: string, password: string): Promise<AuthResponse> {
  try {
    const res = await api.post<AuthResponse>('/auth/login', { username, password });
    return res.data;
  } catch (e: unknown) {
    throw new Error(getErrorMessage(e, 'ログインできませんでした'));
  }
}

export async function registerUser(username: string, password: string): Promise<AuthResponse> {
  try {
    const res = await api.post<AuthResponse>('/auth/register', { username, password });
    return res.data;
  } catch (e: unknown) {
    throw new Error(getErrorMessage(e, '登録できませんでした'));
  }
}

export async function exchangeOAuthCode(code: string): Promise<AuthResponse> {
  try {
    const res = await api.post<AuthResponse>('/auth/oauth/exchange', { code });
    return res.data;
  } catch (e: unknown) {
    throw new Error(getErrorMessage(e, 'Googleでログインできませんでした'));
  }
}

export async function createLinkNonce(): Promise<string> {
  const res = await api.post<{ nonce: string }>('/auth/link-nonce');
  return res.data.nonce;
}

export async function logoutUser(refreshToken: string): Promise<void> {
  await api.post('/auth/logout', { refreshToken });
}

export interface CurrentUser {
  id: number;
  username: string;
  displayName: string;
}

export const getCurrentUser = () =>
  api.get<CurrentUser>('/auth/me').then(response => response.data);

export const updateCurrentUser = (displayName: string) =>
  api.patch<CurrentUser>('/auth/me', { displayName }).then(response => response.data);

// ── 動画 API ────────────────────────────────────────────────────────────

export interface DayActivity {
  day: string; // YYYY-MM-DD（ローカル）
  count: number;
}

export interface LearningStats {
  totalVideos: number;
  watchedCount: number;
  watchingCount: number;
  unwatchedCount: number;
  thisWeekWatched: number;
  streak: number;
  heatmap?: DayActivity[];
}

export interface DashboardResponse {
  videos: Video[];
  today: Video[];
  continueWatching: Video[];
  reviewVideos: Video[];
  stats: LearningStats;
  leftoverCount: number;
}

export const getDashboard = (params?: { status?: Status; search?: string }) =>
  api.get<DashboardResponse>('/videos/dashboard', { params }).then(r => r.data);

export const getVideos = (params?: { status?: Status; category?: string; search?: string; today?: boolean; sort?: string }) =>
  api.get<Video[]>('/videos', { params }).then(r => r.data);

export const getVideo = (id: number) =>
  api.get<Video>(`/videos/${id}`).then(r => r.data);

export const getVideoSuggestions = (id: number) =>
  api.get<Video[]>(`/videos/${id}/suggestions`).then(r => r.data);

export const createVideo = (data: Pick<Video, 'youtube_id' | 'title' | 'thumbnail' | 'category' | 'tags' | 'status' | 'memo'> & { channel_name?: string }) =>
  api.post<Video>('/videos', data).then(r => r.data);

export const updateVideo = (id: number, data: Partial<Video>) =>
  api.put<Video>(`/videos/${id}`, data).then(r => r.data);

export const deleteVideo = (id: number) =>
  api.delete(`/videos/${id}`).then(r => r.data);

export const dismissGhost = (id: number) =>
  api.put<{ success: boolean }>(`/videos/${id}/ghost-dismiss`).then(r => r.data);

export type BulkAction = 'delete' | 'set-category' | 'add-tags' | 'remove-tags';
export const bulkUpdateVideos = (ids: number[], action: BulkAction, value?: string) =>
  api.post<{ ok: boolean; affected: number }>('/videos/bulk', { ids, action, value }).then(r => r.data);

export const renameTag = (from: string, to: string) =>
  api.patch<{ ok: boolean; affected: number }>('/videos/tags/rename', { from, to }).then(r => r.data);

export const deleteTag = (tag: string) =>
  api.delete<{ ok: boolean; affected: number }>(`/videos/tags/${encodeURIComponent(tag)}`).then(r => r.data);

// ── プレイリスト API ─────────────────────────────────────────────────────

export const getPlaylists = () =>
  api.get<Playlist[]>('/playlists').then(r => r.data);

export const getPlaylist = (id: number) =>
  api.get<PlaylistDetail>(`/playlists/${id}`).then(r => r.data);

export const createPlaylist = (data: { name: string; description?: string }) =>
  api.post<Playlist>('/playlists', data).then(r => r.data);

export const updatePlaylist = (id: number, data: { name: string; description?: string }) =>
  api.put<Playlist>(`/playlists/${id}`, data).then(r => r.data);

export const deletePlaylist = (id: number) =>
  api.delete(`/playlists/${id}`).then(r => r.data);

export const addVideoToPlaylist = (playlistId: number, videoId: number) =>
  api.post(`/playlists/${playlistId}/videos`, { video_id: videoId }).then(r => r.data);

export const removeVideoFromPlaylist = (playlistId: number, videoId: number) =>
  api.delete(`/playlists/${playlistId}/videos/${videoId}`).then(r => r.data);

export const reorderPlaylistVideos = (playlistId: number, videoIds: number[]) =>
  api.put(`/playlists/${playlistId}/videos/reorder`, { video_ids: videoIds }).then(r => r.data);

// ── 再生記録 API ─────────────────────────────────────────────────────────

export const recordPlay = (id: number) =>
  api.post<Video>(`/videos/${id}/play`).then(r => r.data);

/**
 * 想起の記録（クイズ採点など）。play_count は増やさず「そろそろ復習」の基準日だけ更新する。
 * 成績を渡すと、正答率が低い場合はサーバー側で基準日を進めない（早く復習に戻る）。
 */
export const recordRecall = (id: number, result?: { correctCount: number; totalCount: number }) =>
  api.post<{ ok: boolean; recalled: boolean }>(`/videos/${id}/recall`, result).then(r => r.data);

// ── YouTube API ──────────────────────────────────────────────────────────

export interface YouTubeInfo {
  youtube_id: string;
  title: string;
  thumbnail: string;
  author: string;
}

export interface YouTubeSearchResult {
  youtube_id: string;
  title: string;
  channel: string;
  thumbnail: string;
  duration: string;
}

export const searchYouTube = (q: string) =>
  api.get<YouTubeSearchResult[]>('/youtube/search', { params: { q } }).then(r => r.data);

export interface YouTubeChannel {
  id: string;
  title: string;
  description: string;
  thumbnail: string;
}

export interface YouTubePlaylist {
  id: string;
  title: string;
  itemCount: number;
  isUploads?: boolean;
  thumbnail: string;
}

export interface YouTubePlaylistVideo {
  youtube_id: string;
  title: string;
  thumbnail: string;
  channel: string;
  publishedAt: string;
}

export interface PlaylistVideosResult {
  videos: YouTubePlaylistVideo[];
  nextPageToken: string | null;
  totalResults: number;
}

export const searchChannels = (q: string) =>
  api.get<YouTubeChannel[]>('/youtube/channels', { params: { q } }).then(r => r.data);

export const getChannelPlaylists = (channelId: string) =>
  api.get<YouTubePlaylist[]>(`/youtube/channels/${channelId}/playlists`).then(r => r.data);

export const getPlaylistVideos = (playlistId: string, pageToken?: string) =>
  api.get<PlaylistVideosResult>(`/youtube/playlists/${playlistId}/videos`, {
    params: pageToken ? { pageToken } : {},
  }).then(r => r.data);

export const getRegisteredYoutubeIds = () =>
  api.get<string[]>('/videos/youtube-ids').then(r => r.data);

export interface ChannelSubscription {
  id: number;
  channel_id: string;
  title: string;
  thumbnail: string;
  uploads_playlist_id: string;
  favorite: number; // 1 = お気に入り（新着を自動でライブラリへ取り込む）
  created_at: string;
}

export const getSubscriptions = () =>
  api.get<ChannelSubscription[]>('/subscriptions').then(r => r.data);

export const subscribeChannel = (channel: { channel_id: string; title: string; thumbnail?: string }) =>
  api.post<ChannelSubscription>('/subscriptions', channel).then(r => r.data);

export const unsubscribeChannel = (id: number) =>
  api.delete(`/subscriptions/${id}`).then(r => r.data);

export const setSubscriptionFavorite = (id: number, favorite: boolean) =>
  api.patch<ChannelSubscription>(`/subscriptions/${id}/favorite`, { favorite }).then(r => r.data);

export const getAllTags = () =>
  api.get<string[]>('/videos/tags').then(r => r.data);

export const setTodayFlag = (id: number, enabled: boolean) =>
  api.put<{ today_date: string }>(`/videos/${id}/today`, { enabled }).then(r => r.data);

export const clearTodayQueue = () =>
  api.post<{ ok: true; affected: number }>('/videos/today/clear').then(r => r.data);

export const carryOverTodayQueue = () =>
  api.post<{ ok: true; affected: number }>('/videos/today/carry-over').then(r => r.data);

export const clearOldTodayQueue = () =>
  api.post<{ ok: true; affected: number }>('/videos/today/clear-old').then(r => r.data);

export const savePosition = (id: number, seconds: number) =>
  api.patch(`/videos/${id}/position`, { seconds }).then(r => r.data);

export const completeVideo = (id: number) =>
  api.post<Video>(`/videos/${id}/complete`).then(r => r.data);

// ── ノート API ───────────────────────────────────────────────────────────

export interface VideoNote {
  id: number;
  video_id: number;
  timestamp_seconds: number;
  content: string;
  created_at: string;
}

export const getVideoNotes = (videoId: number) =>
  api.get<VideoNote[]>(`/videos/${videoId}/notes`).then(r => r.data);

export const addVideoNote = (
  videoId: number,
  data: { timestamp_seconds: number; content: string },
) =>
  api.post<VideoNote>(`/videos/${videoId}/notes`, data).then(r => r.data);

export const deleteVideoNote = (videoId: number, noteId: number) =>
  api.delete(`/videos/${videoId}/notes/${noteId}`).then(r => r.data);

export interface NoteWithVideo {
  id: number;
  video_id: number;
  timestamp_seconds: number;
  content: string;
  created_at: string;
  video_title: string;
  video_youtube_id: string;
  video_thumbnail: string;
  video_channel_name: string;
  video_channel_avatar: string;
}

export const getAllNotes = (search?: string) =>
  api.get<NoteWithVideo[]>('/notes', { params: search ? { search } : {} }).then(r => r.data);

export const deleteNoteById = (noteId: number) =>
  api.delete(`/notes/${noteId}`).then(r => r.data);

// ── 積ん読の亡霊 ──────────────────────────────────────────────────────────
export const getGhosts = () =>
  api.get<Video[]>('/videos/ghosts').then(r => r.data);

export const summonGhostVoice = (videoId: number) =>
  api.post<{ text: string; daysNeglected: number }>('/ghost/voice', { videoId }).then(r => r.data);

// ── AI 質問 (SSE) ────────────────────────────────────────────────────────

export interface AiAskDailyUsage {
  askUsed: number;
  askLimit: number;
  askRemaining: number;
}

export type AiQuality = 'fast' | 'high';

export async function fetchAiAskDailyUsage(): Promise<AiAskDailyUsage> {
  const res = await api.get<AiAskDailyUsage>('/ask/usage');
  return res.data;
}

export async function askAi(
  params: {
    youtubeId: string;
    question: string;
    currentTime: number;
    videoTitle?: string;
    videoChannel?: string;
    videoTags?: string;
    quality?: AiQuality;
  },
  onChunk: (text: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await authenticatedFetch(`${BASE_URL}/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
    signal,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'ネットワークエラー' }));
    throw new Error((err as { error?: string }).error ?? 'APIエラー');
  }

  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      try {
        const data = JSON.parse(line.slice(6)) as { text?: string; error?: string; done?: boolean };
        if (data.error) throw new Error(data.error);
        if (data.text) onChunk(data.text);
      } catch (e) {
        if (e instanceof SyntaxError) continue;
        throw e;
      }
    }
  }
}

// ── 動画要約 ─────────────────────────────────────────────────────────────

export type SummaryLength = 'short' | 'medium' | 'detailed';

export interface VideoSummary {
  summary: string;
  generatedAt: string;
  length: SummaryLength;
  cached: boolean;
}

export interface RadioScript {
  opening: string;
  bridges: string[];
  closing: string;
}

export interface RadioScriptItem {
  youtubeId: string;
  title: string;
  channel?: string;
  summary?: string;
}

export async function generateRadioScript(
  params: { programName?: string; items: RadioScriptItem[] },
  signal?: AbortSignal,
): Promise<RadioScript> {
  const response = await api.post<RadioScript>('/radio/script', params, { signal });
  return response.data;
}

/** キャッシュされた要約の取得のみ（未生成なら 404） */
export async function fetchCachedSummary(youtubeId: string): Promise<VideoSummary | null> {
  try {
    const res = await api.get<VideoSummary>(`/summary/${youtubeId}`);
    return res.data;
  } catch {
    return null;
  }
}

/** 要約を生成（SSE）。キャッシュヒット時は JSON で即返るため onChunk は呼ばれない */
export async function generateSummary(
  params: {
    youtubeId: string;
    length?: SummaryLength;
    videoTitle?: string;
    videoChannel?: string;
    force?: boolean;
    quality?: AiQuality;
  },
  onChunk: (text: string) => void,
  signal?: AbortSignal,
): Promise<VideoSummary | null> {
  const res = await authenticatedFetch(`${BASE_URL}/summary`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
    signal,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'ネットワークエラー' }));
    throw new Error((err as { error?: string }).error ?? 'APIエラー');
  }

  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    // キャッシュヒット（ストリーミングではなく即返し）
    const data = (await res.json()) as VideoSummary;
    return data;
  }

  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      try {
        const data = JSON.parse(line.slice(6)) as { text?: string; error?: string; done?: boolean };
        if (data.error) throw new Error(data.error);
        if (data.text) onChunk(data.text);
      } catch (e) {
        if (e instanceof SyntaxError) continue;
        throw e;
      }
    }
  }
  return null;
}

// ── クイズ自動生成 ───────────────────────────────────────────────────────

export interface QuizItem {
  question: string;
  choices: string[];
  correctIndex: number;
  explanation: string;
}

export interface QuizResponse {
  items: QuizItem[];
}

/** 先読み済みクイズの取得のみ（生成しない・AI枠を消費しない） */
export async function fetchCachedQuiz(youtubeId: string): Promise<QuizResponse | null> {
  try {
    const res = await api.get<QuizResponse>(`/quiz/cached/${youtubeId}`);
    return res.data;
  } catch {
    return null;
  }
}

export async function generateQuiz(params: {
  youtubeId: string;
  difficulty?: 'easy' | 'normal' | 'hard';
  count?: number;
  videoTitle?: string;
  videoChannel?: string;
  quality?: AiQuality;
  /** true で既存キャッシュを無視して新しく生成（「クイズを作り直す」用） */
  refresh?: boolean;
}, signal?: AbortSignal): Promise<QuizResponse> {
  const res = await api.post<QuizResponse>('/quiz', params, { signal });
  return res.data;
}

export interface Flashcard {
  front: string;
  back: string;
}

export interface FlashcardResponse {
  cards: Flashcard[];
}

/** 先読み済みカードの取得のみ（生成しない・AI枠を消費しない） */
export async function fetchCachedFlashcards(youtubeId: string): Promise<FlashcardResponse | null> {
  try {
    const res = await api.get<FlashcardResponse>(`/flashcards/cached/${youtubeId}`);
    return res.data;
  } catch {
    return null;
  }
}

export async function generateFlashcards(params: {
  youtubeId: string;
  count?: number;
  videoTitle?: string;
  videoChannel?: string;
  quality?: AiQuality;
  /** true で既存キャッシュを無視して新しく生成（「作り直す」用） */
  refresh?: boolean;
}, signal?: AbortSignal): Promise<FlashcardResponse> {
  const res = await api.post<FlashcardResponse>('/flashcards', params, { signal });
  return res.data;
}

// ── 実践アクション ─────────────────────────────────────────────────────────

export type ActionStatus = 'todo' | 'done' | 'skip';

export interface ActionItem {
  id: number;
  video_id: number;
  text: string;
  status: ActionStatus;
  created_at: string;
  updated_at: string;
}

/** 先読み済みアクション候補の取得のみ（生成しない・AI枠を消費しない） */
export async function fetchCachedActions(youtubeId: string): Promise<{ actions: string[] } | null> {
  try {
    const res = await api.get<{ actions: string[] }>(`/actions/cached/${youtubeId}`);
    return res.data;
  } catch {
    return null;
  }
}

export async function generateActions(params: {
  youtubeId: string;
  count?: number;
  videoTitle?: string;
  videoChannel?: string;
  quality?: AiQuality;
  refresh?: boolean;
}, signal?: AbortSignal): Promise<{ actions: string[] }> {
  const res = await api.post<{ actions: string[] }>('/actions/generate', params, { signal });
  return res.data;
}

export interface ActionWithVideo extends ActionItem {
  video_title: string;
  video_youtube_id: string;
  video_thumbnail: string;
}

/** 全動画のアクションを横断取得（実践の振り返り用） */
export const getAllActions = () =>
  api.get<ActionWithVideo[]>('/actions').then(r => r.data);

export const getVideoActions = (videoId: number) =>
  api.get<ActionItem[]>(`/actions/video/${videoId}`).then(r => r.data);

export const saveVideoActions = (videoId: number, texts: string[]) =>
  api.put<ActionItem[]>(`/actions/video/${videoId}`, { texts }).then(r => r.data);

export const updateActionStatus = (id: number, status: ActionStatus) =>
  api.patch<{ id: number; status: ActionStatus }>(`/actions/${id}`, { status }).then(r => r.data);

// ── YouTube URL パース ───────────────────────────────────────────────────

export function extractYoutubeId(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    const host = parsed.hostname.replace(/^www\./, '');

    if (host === 'youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0];
      return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }

    if (host === 'youtube.com' || host === 'm.youtube.com') {
      const watchId = parsed.searchParams.get('v');
      if (watchId && /^[A-Za-z0-9_-]{11}$/.test(watchId)) return watchId;

      const parts = parsed.pathname.split('/').filter(Boolean);
      if (['shorts', 'live', 'embed'].includes(parts[0])) {
        const id = parts[1];
        return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
      }
    }
  } catch {
    // Fall through to regex fallback for pasted fragments.
  }

  const match = trimmed.match(/(?:v=|youtu\.be\/|shorts\/|live\/|embed\/)([A-Za-z0-9_-]{11})/);
  if (match) return match[1];
  return null;
}

export async function fetchYouTubeInfo(url: string): Promise<YouTubeInfo> {
  const youtubeId = extractYoutubeId(url);
  if (!youtubeId) throw new Error('有効なYouTube URLではありません');

  return api.get<YouTubeInfo>('/youtube/info', { params: { url } }).then(r => r.data);
}
