import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { GoogleGenerativeAI, SchemaType, type Schema } from '@google/generative-ai';
import db from '../db';
import { getErrorMessage, AiOutputError } from '../utils/errors';
import { decrementUsage, incrementUsage, tryConsumeAskBurst } from '../utils/rateLimit';
import { authenticateJWT } from '../middleware/auth';
import { parseRequest, sendValidationError, YOUTUBE_ID_RE, buildMetaBlock } from '../utils/validation';
import { aiQualitySchema, getGeminiModelName, type AiQuality } from '../utils/geminiModel';
import { getAiCache, setAiCache } from '../utils/aiCache';

const router = Router();

const MAX_ACTION_TEXT = 300;
const MAX_ACTIONS = 5;

// ── 生成: POST /api/actions/generate ───────────────────────────────────────
// ビジネス動画から「明日から使える具体アクション」を抽出する。
// クイズ/カードと同じ Gemini fileData + 構造化JSON + ai_cache パターン。

const generateRequestSchema = z.object({
  youtubeId: z.string().trim().regex(YOUTUBE_ID_RE, 'youtubeId の形式が不正です'),
  count: z.number().int().min(3).max(MAX_ACTIONS).optional(),
  videoTitle: z.string().trim().max(500).optional(),
  videoChannel: z.string().trim().max(200).optional(),
  quality: aiQualitySchema.optional(),
  refresh: z.boolean().optional(),
});

const actionsResponseSchema = z.object({
  actions: z.array(z.string().min(1)).min(1).max(MAX_ACTIONS),
});

const GEMINI_ACTIONS_SCHEMA: Schema = {
  type: SchemaType.OBJECT,
  properties: {
    actions: {
      type: SchemaType.ARRAY,
      items: { type: SchemaType.STRING },
    },
  },
  required: ['actions'],
};

/** アクション抽出の既定値（ルート・先読み生成で共有） */
export const ACTION_DEFAULTS = { count: 3 };

/**
 * アクション抽出のコア。ルートハンドラと先読み生成の両方から使う。
 * AI応答が壊れていた場合は AiOutputError を投げる。
 */
export async function generateActionsData(params: {
  apiKey: string;
  quality: AiQuality;
  youtubeId: string;
  count: number;
  videoTitle?: string;
  videoChannel?: string;
}): Promise<{ actions: string[] }> {
  const genAI = new GoogleGenerativeAI(params.apiKey);
  const model = genAI.getGenerativeModel({
    model: getGeminiModelName(params.quality),
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: GEMINI_ACTIONS_SCHEMA,
    },
  });

  const metaBlock = buildMetaBlock(params.videoTitle, params.videoChannel);
  const systemPrompt = `あなたはビジネス実務のコーチです。以下のYouTube動画を視聴し、視聴者が「明日から自分の仕事で実践できる具体的な行動」を${params.count}個、日本語で抽出してください。

各アクションの条件:
- 抽象的な学び（例「顧客を大切にする」）ではなく、具体的な行動にする
- 実行のきっかけ（いつ・どの場面で）を含めた「〜のとき、…する」の形にする
  （例「次の商談の前に、決裂した場合の代替案を1つ書き出す」）。
  きっかけは視聴者の仕事で実際に訪れる場面にすること
- 動画の内容に基づく。憶測で作らない
- 1つ40〜80字程度の短い行動文にする${metaBlock}`;

  const result = await model.generateContent([
    { fileData: { fileUri: `https://www.youtube.com/watch?v=${params.youtubeId}`, mimeType: 'video/mp4' } },
    systemPrompt,
  ]);

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(result.response.text());
  } catch {
    throw new AiOutputError('AIからの応答をJSONとして解析できませんでした');
  }
  const validated = actionsResponseSchema.safeParse(parsedJson);
  if (!validated.success) {
    throw new AiOutputError('AIからの応答が期待する形式ではありませんでした');
  }
  const actions = validated.data.actions.map(a => a.trim().slice(0, MAX_ACTION_TEXT)).filter(Boolean);
  if (actions.length === 0) {
    throw new AiOutputError('AIからの応答が期待する形式ではありませんでした');
  }
  return { actions };
}

router.post('/generate', authenticateJWT, async (req: Request, res: Response) => {
  let parsedBody: z.infer<typeof generateRequestSchema>;
  try {
    parsedBody = parseRequest(generateRequestSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) return;
    throw error;
  }

  const { youtubeId, count = 3, videoTitle, videoChannel, quality = 'fast', refresh = false } = parsedBody;

  const userId = req.user?.id;
  if (userId == null) return res.status(401).json({ error: '認証が必要です' });

  const cacheVariant = `${count}:${quality}`;
  if (!refresh) {
    const cached = getAiCache(userId, youtubeId, 'actions', cacheVariant);
    if (cached) {
      try {
        return res.json(JSON.parse(cached));
      } catch {
        // 壊れたキャッシュは無視して通常生成へ
      }
    }
  }

  const burst = tryConsumeAskBurst(userId);
  if (!burst.ok) {
    res.setHeader('Retry-After', String(burst.retryAfterSec));
    return res.status(429).json({
      error: `短時間にリクエストが集中しています。約${burst.retryAfterSec}秒後に再度お試しください。`,
    });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return res.status(500).json({ error: 'GEMINI_API_KEY が設定されていません' });

  const usage = incrementUsage(userId, 'ask');
  if (!usage.allowed) {
    return res.status(429).json({
      error: `本日のAI利用上限（${usage.limit}回）に達しました。明日またお試しください。`,
    });
  }

  try {
    const data = await generateActionsData({ apiKey, quality, youtubeId, count, videoTitle, videoChannel });
    setAiCache(userId, youtubeId, 'actions', cacheVariant, JSON.stringify(data));
    res.json(data);
  } catch (err: unknown) {
    decrementUsage(userId, 'ask');
    if (err instanceof AiOutputError) {
      return res.status(502).json({ error: err.message });
    }
    const message = getErrorMessage(err);
    // eslint-disable-next-line no-console
    console.error('action generation error:', err);
    const isUnsupported =
      message.includes('not supported') || message.includes('fileUri') || message.includes('INVALID_ARGUMENT');
    res.status(500).json({ error: isUnsupported ? 'この動画はAIが直接参照できませんでした。' : 'アクションの抽出に失敗しました' });
  }
});

// ── 保存済みアクションの取得/保存/更新 ─────────────────────────────────────

interface ActionRow {
  id: number;
  video_id: number;
  text: string;
  status: string;
  created_at: string;
  updated_at: string;
}

/** 動画の所有権を確認し、なければ null */
function ownedVideo(userId: number, videoId: number): { id: number } | null {
  const row = db.prepare('SELECT id FROM videos WHERE id = ? AND user_id = ?').get(videoId, userId) as
    | { id: number }
    | undefined;
  return row ?? null;
}

/** 先読み済みアクション候補の取得のみ（生成しない）。既定バリアントを返す */
router.get('/cached/:youtubeId', authenticateJWT, (req: Request, res: Response) => {
  const userId = req.user!.id;
  const youtubeId = String(req.params.youtubeId ?? '');
  if (!YOUTUBE_ID_RE.test(youtubeId)) {
    return res.status(400).json({ error: 'youtubeId の形式が不正です' });
  }
  const cached = getAiCache(userId, youtubeId, 'actions', `${ACTION_DEFAULTS.count}:fast`);
  if (!cached) return res.status(404).json({ error: 'まだ生成されていません' });
  try {
    return res.json(JSON.parse(cached));
  } catch {
    return res.status(404).json({ error: 'まだ生成されていません' });
  }
});

/** GET /api/actions — 全動画のアクションを横断取得（実践の振り返り用） */
router.get('/', authenticateJWT, (req: Request, res: Response) => {
  const userId = req.user!.id;
  const rows = db
    .prepare(`SELECT a.id, a.video_id, a.text, a.status, a.created_at, a.updated_at,
                     v.title AS video_title, v.youtube_id AS video_youtube_id, v.thumbnail AS video_thumbnail
              FROM action_items a
              JOIN videos v ON v.id = a.video_id AND v.user_id = a.user_id
              WHERE a.user_id = ?
              ORDER BY a.updated_at DESC, a.id DESC`)
    .all(userId);
  res.json(rows);
});

/** GET /api/actions/video/:videoId — 保存済みアクション一覧 */
router.get('/video/:videoId', authenticateJWT, (req: Request, res: Response) => {
  const userId = req.user!.id;
  const videoId = Number(req.params.videoId);
  if (!Number.isInteger(videoId)) return res.status(400).json({ error: 'videoId が不正です' });
  if (!ownedVideo(userId, videoId)) return res.status(404).json({ error: '動画が見つかりません' });

  const rows = db
    .prepare('SELECT id, video_id, text, status, created_at, updated_at FROM action_items WHERE user_id = ? AND video_id = ? ORDER BY id ASC')
    .all(userId, videoId) as ActionRow[];
  res.json(rows);
});

/** PUT /api/actions/video/:videoId — 実践リストを置き換える（採用） */
const saveSchema = z.object({
  texts: z.array(z.string().trim().min(1).max(MAX_ACTION_TEXT)).max(MAX_ACTIONS),
});
router.put('/video/:videoId', authenticateJWT, (req: Request, res: Response) => {
  const userId = req.user!.id;
  const videoId = Number(req.params.videoId);
  if (!Number.isInteger(videoId)) return res.status(400).json({ error: 'videoId が不正です' });
  if (!ownedVideo(userId, videoId)) return res.status(404).json({ error: '動画が見つかりません' });

  let body: z.infer<typeof saveSchema>;
  try {
    body = parseRequest(saveSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) return;
    throw error;
  }

  const replace = db.transaction((texts: string[]) => {
    db.prepare('DELETE FROM action_items WHERE user_id = ? AND video_id = ?').run(userId, videoId);
    const insert = db.prepare('INSERT INTO action_items (user_id, video_id, text, status) VALUES (?, ?, ?, ?)');
    for (const text of texts) insert.run(userId, videoId, text, 'todo');
  });
  replace(body.texts);

  const rows = db
    .prepare('SELECT id, video_id, text, status, created_at, updated_at FROM action_items WHERE user_id = ? AND video_id = ? ORDER BY id ASC')
    .all(userId, videoId) as ActionRow[];
  res.json(rows);
});

/** PATCH /api/actions/:id — ステータス更新（実践した/まだ/不要） */
const statusSchema = z.object({ status: z.enum(['todo', 'done', 'skip']) });
router.patch('/:id', authenticateJWT, (req: Request, res: Response) => {
  const userId = req.user!.id;
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'id が不正です' });

  let body: z.infer<typeof statusSchema>;
  try {
    body = parseRequest(statusSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) return;
    throw error;
  }

  const result = db
    .prepare("UPDATE action_items SET status = ?, updated_at = datetime('now', 'localtime') WHERE id = ? AND user_id = ?")
    .run(body.status, id, userId);
  if (result.changes === 0) return res.status(404).json({ error: 'アクションが見つかりません' });
  res.json({ id, status: body.status });
});

export default router;
