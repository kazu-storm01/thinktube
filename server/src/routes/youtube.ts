import { Router, Request, Response } from 'express';
import { authenticateJWT } from '../middleware/auth';
import { YOUTUBE_ID_RE } from '../utils/validation';

const router = Router();
router.use(authenticateJWT);

const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const SEARCH_RATE_WINDOW_MS = 60 * 1000;
const SEARCH_RATE_MAX = 20;
const CHANNEL_ID_RE = /^UC[\w-]{22}$/;
const PLAYLIST_ID_RE = /^[A-Za-z0-9_-]{10,80}$/;
const PAGE_TOKEN_RE = /^[A-Za-z0-9_-]{1,200}$/;

function extractYoutubeId(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    const host = parsed.hostname.replace(/^www\./, '');

    if (host === 'youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0];
      return id && YOUTUBE_ID_RE.test(id) ? id : null;
    }

    if (host === 'youtube.com' || host === 'm.youtube.com') {
      const watchId = parsed.searchParams.get('v');
      if (watchId && YOUTUBE_ID_RE.test(watchId)) return watchId;

      const parts = parsed.pathname.split('/').filter(Boolean);
      if (['shorts', 'live', 'embed'].includes(parts[0])) {
        const id = parts[1];
        return id && YOUTUBE_ID_RE.test(id) ? id : null;
      }
    }
  } catch {
    // Fall through to regex fallback for pasted fragments.
  }

  const match = trimmed.match(/(?:v=|youtu\.be\/|shorts\/|live\/|embed\/)([A-Za-z0-9_-]{11})/);
  if (match) return match[1];
  return null;
}

function requireApiKey(res: Response): string | null {
  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey || apiKey.includes('ここに')) {
    res.status(500).json({ error: 'YouTube APIキーが設定されていません' });
    return null;
  }
  return apiKey;
}

async function ytFetch<T>(url: string, res: Response): Promise<T | null> {
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) {
    const err = await response.json().catch(() => ({})) as { error?: { message?: string } };
    res.status(response.status).json({ error: err.error?.message || 'YouTube APIエラー' });
    return null;
  }
  return response.json() as Promise<T>;
}

function text(value: string | undefined): string {
  return (value ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

function formatDuration(isoDuration: string | undefined): string {
  if (!isoDuration) return '';
  const match = isoDuration.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!match) return '';

  const days = Number(match[1] ?? 0);
  const hours = Number(match[2] ?? 0) + days * 24;
  const minutes = Number(match[3] ?? 0);
  const seconds = Number(match[4] ?? 0);

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

router.get('/info', async (req: Request, res: Response) => {
  const url = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!url) {
    return res.status(400).json({ error: 'url is required' });
  }
  if (url.length > 300) {
    return res.status(400).json({ error: 'URLが長すぎます' });
  }

  const youtubeId = extractYoutubeId(url);
  if (!youtubeId) {
    return res.status(400).json({ error: '有効なYouTube URLではありません' });
  }

  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${youtubeId}&format=json`;
    const response = await fetch(oembedUrl, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) {
      return res.status(404).json({ error: '動画情報を取得できませんでした' });
    }
    const data = await response.json() as { title: string; author_name: string };
    res.json({
      youtube_id: youtubeId,
      title: text(data.title),
      thumbnail: `https://img.youtube.com/vi/${youtubeId}/mqdefault.jpg`,
      author: text(data.author_name),
    });
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('youtube /info oembed failed:', e);
    res.status(500).json({ error: '情報取得に失敗しました' });
  }
});

interface YouTubeSearchItem {
  id: { videoId?: string };
  snippet: {
    title: string;
    channelTitle: string;
  };
}

interface YouTubeVideoDetailItem {
  id: string;
  contentDetails?: {
    duration?: string;
  };
}

interface YouTubeSearchResult {
  youtube_id: string;
  title: string;
  channel: string;
  thumbnail: string;
  duration: string;
}

const searchCache = new Map<string, { expiresAt: number; data: YouTubeSearchResult[] }>();
const searchHitsByUser = new Map<number, number[]>();

// 期限切れの検索キャッシュと、もう参照されない古いユーザーのレート記録を掃除する。
// 毎回走査すると無駄なので、ある程度溜まってからまとめて間引く。
function pruneSearchMaps(now: number): void {
  if (searchCache.size >= 256) {
    for (const [key, entry] of searchCache) {
      if (entry.expiresAt <= now) searchCache.delete(key);
    }
  }
  if (searchHitsByUser.size >= 256) {
    for (const [uid, times] of searchHitsByUser) {
      if (times.every(t => now - t >= SEARCH_RATE_WINDOW_MS)) searchHitsByUser.delete(uid);
    }
  }
}

function allowSearch(userId: number): boolean {
  const now = Date.now();
  pruneSearchMaps(now);
  const hits = (searchHitsByUser.get(userId) ?? []).filter(time => now - time < SEARCH_RATE_WINDOW_MS);
  if (hits.length >= SEARCH_RATE_MAX) {
    searchHitsByUser.set(userId, hits);
    return false;
  }
  hits.push(now);
  searchHitsByUser.set(userId, hits);
  return true;
}

router.get('/search', async (req: Request, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q) return res.status(400).json({ error: '検索キーワードを入力してください' });
  if (q.length < 2) return res.status(400).json({ error: '検索キーワードは2文字以上で入力してください' });
  if (q.length > 80) return res.status(400).json({ error: '検索キーワードは80文字以内で入力してください' });

  const userId = req.user!.id;
  if (!allowSearch(userId)) {
    return res.status(429).json({ error: '検索回数が多すぎます。少し待ってから再試行してください' });
  }

  const cacheKey = q.toLowerCase();
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return res.json(cached.data);
  }

  const apiKey = requireApiKey(res);
  if (!apiKey) return;

  try {
    const searchUrl = new URL('https://www.googleapis.com/youtube/v3/search');
    searchUrl.searchParams.set('part', 'snippet');
    searchUrl.searchParams.set('q', q);
    searchUrl.searchParams.set('type', 'video');
    searchUrl.searchParams.set('maxResults', '10');
    searchUrl.searchParams.set('key', apiKey);

    const data = await ytFetch<{ items: YouTubeSearchItem[] }>(searchUrl.toString(), res);
    if (!data) return;

    const items = (data.items || [])
      .filter(item => item.id.videoId && YOUTUBE_ID_RE.test(item.id.videoId))
      .map(item => ({
        youtube_id: item.id.videoId as string,
        title: text(item.snippet.title),
        channel: text(item.snippet.channelTitle),
        thumbnail: `https://img.youtube.com/vi/${item.id.videoId}/mqdefault.jpg`,
      }));

    const durationById = new Map<string, string>();
    const ids = items.map(item => item.youtube_id);
    if (ids.length > 0) {
      const detailsUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
      detailsUrl.searchParams.set('part', 'contentDetails');
      detailsUrl.searchParams.set('id', ids.join(','));
      detailsUrl.searchParams.set('key', apiKey);
      const details = await ytFetch<{ items: YouTubeVideoDetailItem[] }>(detailsUrl.toString(), res);
      if (!details) return;
      for (const item of details.items || []) {
        durationById.set(item.id, formatDuration(item.contentDetails?.duration));
      }
    }

    const results = items.map(item => ({
      ...item,
      duration: durationById.get(item.youtube_id) ?? '',
    }));
    searchCache.set(cacheKey, { expiresAt: Date.now() + SEARCH_CACHE_TTL_MS, data: results });

    res.json(results);
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('youtube /search failed:', e);
    res.status(500).json({ error: '検索に失敗しました' });
  }
});

interface YouTubeChannelSearchItem {
  id: { channelId: string };
  snippet: {
    title: string;
    description: string;
    thumbnails: { default?: { url: string }; medium?: { url: string } };
  };
}

router.get('/channels', async (req: Request, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q) return res.status(400).json({ error: '検索キーワードを入力してください' });
  if (q.length < 2) return res.status(400).json({ error: '検索キーワードは2文字以上で入力してください' });
  if (q.length > 80) return res.status(400).json({ error: '検索キーワードは80文字以内で入力してください' });

  const userId = req.user!.id;
  if (!allowSearch(userId)) {
    return res.status(429).json({ error: '検索回数が多すぎます。少し待ってから再試行してください' });
  }

  const apiKey = requireApiKey(res);
  if (!apiKey) return;

  try {
    const url = new URL('https://www.googleapis.com/youtube/v3/search');
    url.searchParams.set('part', 'snippet');
    url.searchParams.set('type', 'channel');
    url.searchParams.set('q', q);
    url.searchParams.set('maxResults', '10');
    url.searchParams.set('key', apiKey);
    const data = await ytFetch<{ items: YouTubeChannelSearchItem[] }>(url.toString(), res);
    if (!data) return;

    res.json(data.items.map(item => ({
      id: item.id.channelId,
      title: text(item.snippet.title),
      description: text(item.snippet.description),
      thumbnail: item.snippet.thumbnails?.medium?.url || item.snippet.thumbnails?.default?.url || '',
    })));
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('youtube channel search failed:', e);
    res.status(500).json({ error: 'チャンネル検索に失敗しました' });
  }
});

interface YouTubeChannelItem {
  contentDetails: { relatedPlaylists: { uploads: string } };
  statistics: { videoCount: string };
}

interface YouTubePlaylistItem {
  id: string;
  snippet: {
    title: string;
    thumbnails: { default?: { url: string } };
  };
  contentDetails: { itemCount: number };
}

router.get('/channels/:channelId/playlists', async (req: Request, res: Response) => {
  const channelId = String(req.params.channelId ?? '');
  if (!CHANNEL_ID_RE.test(channelId)) {
    return res.status(400).json({ error: 'channelId が不正です' });
  }

  const userId = req.user!.id;
  if (!allowSearch(userId)) {
    return res.status(429).json({ error: '検索回数が多すぎます。少し待ってから再試行してください' });
  }

  const apiKey = requireApiKey(res);
  if (!apiKey) return;

  try {
    const channelUrl = new URL('https://www.googleapis.com/youtube/v3/channels');
    channelUrl.searchParams.set('part', 'contentDetails,statistics');
    channelUrl.searchParams.set('id', channelId);
    channelUrl.searchParams.set('key', apiKey);
    const channelData = await ytFetch<{ items: YouTubeChannelItem[] }>(channelUrl.toString(), res);
    if (!channelData) return;

    if (!channelData.items?.length) {
      return res.status(404).json({ error: 'チャンネルが見つかりません' });
    }

    const channel = channelData.items[0];
    const uploadsId = channel.contentDetails.relatedPlaylists.uploads;
    const videoCount = parseInt(channel.statistics.videoCount) || 0;

    const playlistsUrl = new URL('https://www.googleapis.com/youtube/v3/playlists');
    playlistsUrl.searchParams.set('part', 'snippet,contentDetails');
    playlistsUrl.searchParams.set('channelId', channelId);
    playlistsUrl.searchParams.set('maxResults', '50');
    playlistsUrl.searchParams.set('key', apiKey);
    const playlistsData = await ytFetch<{ items: YouTubePlaylistItem[] }>(playlistsUrl.toString(), res);
    if (!playlistsData) return;

    const result = [
      {
        id: uploadsId,
        title: '全動画',
        itemCount: videoCount,
        isUploads: true,
        thumbnail: '',
      },
      ...(playlistsData.items || []).map(item => ({
        id: item.id,
        title: text(item.snippet.title),
        itemCount: item.contentDetails.itemCount,
        isUploads: false,
        thumbnail: item.snippet.thumbnails?.default?.url || '',
      })),
    ];

    res.json(result);
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('youtube channel playlists failed:', e);
    res.status(500).json({ error: 'プレイリスト取得に失敗しました' });
  }
});

interface YouTubePlaylistVideoItem {
  snippet: {
    title: string;
    publishedAt: string;
    videoOwnerChannelTitle?: string;
  };
  contentDetails: { videoId: string };
}

router.get('/playlists/:playlistId/videos', async (req: Request, res: Response) => {
  const playlistId = String(req.params.playlistId ?? '');
  const pageToken = typeof req.query.pageToken === 'string' ? req.query.pageToken : undefined;
  if (!PLAYLIST_ID_RE.test(playlistId)) {
    return res.status(400).json({ error: 'playlistId が不正です' });
  }
  if (pageToken && !PAGE_TOKEN_RE.test(pageToken)) {
    return res.status(400).json({ error: 'pageToken が不正です' });
  }

  const userId = req.user!.id;
  if (!allowSearch(userId)) {
    return res.status(429).json({ error: '検索回数が多すぎます。少し待ってから再試行してください' });
  }

  const apiKey = requireApiKey(res);
  if (!apiKey) return;

  try {
    const url = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
    url.searchParams.set('part', 'snippet,contentDetails');
    url.searchParams.set('playlistId', playlistId);
    url.searchParams.set('maxResults', '50');
    url.searchParams.set('key', apiKey);
    if (pageToken) {
      url.searchParams.set('pageToken', pageToken);
    }

    const data = await ytFetch<{
      items: YouTubePlaylistVideoItem[];
      nextPageToken?: string;
      pageInfo: { totalResults: number };
    }>(url.toString(), res);
    if (!data) return;

    const videos = (data.items || [])
      .filter(item =>
        item.snippet.title !== 'Deleted video' &&
        item.snippet.title !== 'Private video' &&
        item.contentDetails.videoId
      )
      .map(item => {
        const videoId = item.contentDetails.videoId;
        return {
          youtube_id: videoId,
          title: text(item.snippet.title),
          thumbnail: `https://img.youtube.com/vi/${videoId}/mqdefault.jpg`,
          channel: text(item.snippet.videoOwnerChannelTitle),
          publishedAt: item.snippet.publishedAt,
        };
      });

    res.json({
      videos,
      nextPageToken: data.nextPageToken || null,
      totalResults: data.pageInfo?.totalResults || 0,
    });
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('youtube playlist videos failed:', e);
    res.status(500).json({ error: '動画一覧の取得に失敗しました' });
  }
});

export default router;
