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

const flashcardRequestSchema = z.object({
  youtubeId: z.string().trim().regex(YOUTUBE_ID_RE, 'youtubeId の形式が不正です'),
  count: z.number().int().min(3).max(8).optional(),
  videoTitle: z.string().trim().max(500).optional(),
  videoChannel: z.string().trim().max(200).optional(),
  quality: aiQualitySchema.optional(),
  refresh: z.boolean().optional(),
});

/** Gemini が返す JSON を再バリデーションするスキーマ */
const flashcardSchema = z.object({
  front: z.string().min(1),
  back: z.string().min(1),
});
const flashcardResponseSchema = z.object({
  cards: z.array(flashcardSchema).min(1).max(8),
});

/** Gemini の responseSchema は独自の JSON スキーマ形式 */
const GEMINI_FLASHCARD_SCHEMA: Schema = {
  type: SchemaType.OBJECT,
  properties: {
    cards: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          front: { type: SchemaType.STRING },
          back: { type: SchemaType.STRING },
        },
        required: ['front', 'back'],
      },
    },
  },
  required: ['cards'],
};

/** フラッシュカード生成の既定値（ルート・先読み生成で共有） */
export const FLASHCARD_DEFAULTS = { count: 5 };

/**
 * フラッシュカード生成のコア。ルートハンドラと先読み生成の両方から使う。
 * 既存の要約(videos.summary)があれば参照に含める。
 * AI応答が壊れていた場合は AiOutputError を投げる。
 */
export async function generateFlashcardsData(params: {
  apiKey: string;
  quality: AiQuality;
  userId: number;
  youtubeId: string;
  count: number;
  videoTitle?: string;
  videoChannel?: string;
}): Promise<{ cards: { front: string; back: string }[] }> {
  const genAI = new GoogleGenerativeAI(params.apiKey);
  const model = genAI.getGenerativeModel({
    model: getGeminiModelName(params.quality),
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: GEMINI_FLASHCARD_SCHEMA,
    },
  });

  const metaBlock = buildMetaBlock(params.videoTitle, params.videoChannel);
  const summaryRow = db
    .prepare('SELECT summary FROM videos WHERE user_id = ? AND youtube_id = ?')
    .get(params.userId, params.youtubeId) as { summary: string } | undefined;
  const summaryBlock = summaryRow?.summary
    ? `\n\n参考: この動画の要約は以下です。これを踏まえて要点をカード化してください。\n---\n${summaryRow.summary}\n---`
    : '';

  const systemPrompt = `あなたは学習支援AIです。以下のYouTube動画を視聴し、学習者が後から「思い出す」ための暗記カード（フラッシュカード）を${params.count}枚、日本語で作成してください。

問いの型を混ぜてください:
- 用語型（「〇〇とは何か？」）だけに偏らせない
- 「なぜ〜なのか？」「〜はどうやるのか？」のような、理解と手順を問うカードを半数以上にする

各カードには以下を含めてください:
- front: 問い（短い質問文）
- back: 答え（簡潔で正確に1〜3文）。可能なら動画内で語られた具体例やエピソードを
  1つ添える（思い出す手がかりになる）

動画の実際の内容に基づき、憶測で作らないでください。${metaBlock}${summaryBlock}`;

  const result = await model.generateContent([
    {
      fileData: {
        fileUri: `https://www.youtube.com/watch?v=${params.youtubeId}`,
        mimeType: 'video/mp4',
      },
    },
    systemPrompt,
  ]);

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(result.response.text());
  } catch {
    throw new AiOutputError('AIからの応答をJSONとして解析できませんでした');
  }
  const validated = flashcardResponseSchema.safeParse(parsedJson);
  if (!validated.success) {
    throw new AiOutputError('AIからの応答が期待する形式ではありませんでした');
  }
  return validated.data;
}

/**
 * フラッシュカード生成: POST /api/flashcards
 *
 * クイズ(/api/quiz)と同じ Gemini fileData + 構造化 JSON パターン。
 * 要約を「読む」だけで終わらせず「思い出す」ための表/裏カードを作る。
 * 既に要約(videos.summary)があれば参照として渡し、要約と地続きの内容にする。
 */
router.post('/', authenticateJWT, async (req: Request, res: Response) => {
  let parsedBody: z.infer<typeof flashcardRequestSchema>;
  try {
    parsedBody = parseRequest(flashcardRequestSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }

  const { youtubeId, count = 5, videoTitle, videoChannel, quality = 'fast', refresh = false } = parsedBody;

  const userId = req.user?.id;
  if (userId == null) {
    return res.status(401).json({ error: '認証が必要です' });
  }

  // キャッシュ確認（課金・レート消費より前）。同じ動画・枚数・品質なら即返し。
  // 「作り直す」(refresh=true) のときはキャッシュを無視して新しく生成する。
  const cacheVariant = `${count}:${quality}`;
  if (!refresh) {
    const cached = getAiCache(userId, youtubeId, 'flashcards', cacheVariant);
    if (cached) {
      try {
        return res.json(JSON.parse(cached));
      } catch {
        // 壊れたキャッシュは無視して通常生成へ進む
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
  if (!apiKey) {
    return res.status(500).json({ error: 'GEMINI_API_KEY が設定されていません' });
  }

  // 日次上限はチェックと消費を同時に行う（並行リクエストでのすり抜け防止。失敗時はcatchで返金）
  const usage = incrementUsage(userId, 'ask');
  if (!usage.allowed) {
    return res.status(429).json({
      error: `本日のAI利用上限（${usage.limit}回）に達しました。明日またお試しください。`,
    });
  }

  try {
    const validated = await generateFlashcardsData({ apiKey, quality, userId, youtubeId, count, videoTitle, videoChannel });
    setAiCache(userId, youtubeId, 'flashcards', cacheVariant, JSON.stringify(validated));
    res.json(validated);
  } catch (err: unknown) {
    // ユーザーに何も届いていなければ消費分を返金
    decrementUsage(userId, 'ask');
    if (err instanceof AiOutputError) {
      return res.status(502).json({ error: err.message });
    }
    const message = getErrorMessage(err);
    // eslint-disable-next-line no-console
    console.error('flashcard generation error:', err);
    const isUnsupported =
      message.includes('not supported') ||
      message.includes('fileUri') ||
      message.includes('INVALID_ARGUMENT');
    const userMsg = isUnsupported ? 'この動画はAIが直接参照できませんでした。' : 'カードの生成に失敗しました';
    res.status(500).json({ error: userMsg });
  }
});

/** 先読み済みカードの取得のみ（生成しない）。既定バリアントを返す */
router.get('/cached/:youtubeId', authenticateJWT, (req: Request, res: Response) => {
  const userId = req.user!.id;
  const youtubeId = String(req.params.youtubeId ?? '');
  if (!YOUTUBE_ID_RE.test(youtubeId)) {
    return res.status(400).json({ error: 'youtubeId の形式が不正です' });
  }
  const cached = getAiCache(userId, youtubeId, 'flashcards', `${FLASHCARD_DEFAULTS.count}:fast`);
  if (!cached) return res.status(404).json({ error: 'まだ生成されていません' });
  try {
    return res.json(JSON.parse(cached));
  } catch {
    return res.status(404).json({ error: 'まだ生成されていません' });
  }
});

export default router;
