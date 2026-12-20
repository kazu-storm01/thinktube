import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { GoogleGenerativeAI, SchemaType, type Schema } from '@google/generative-ai';
import { getErrorMessage, AiOutputError } from '../utils/errors';
import { decrementUsage, incrementUsage, tryConsumeAskBurst } from '../utils/rateLimit';
import { authenticateJWT } from '../middleware/auth';
import { parseRequest, sendValidationError, YOUTUBE_ID_RE, buildMetaBlock } from '../utils/validation';
import { aiQualitySchema, getGeminiModelName, type AiQuality } from '../utils/geminiModel';
import { getAiCache, setAiCache } from '../utils/aiCache';

const router = Router();

const quizRequestSchema = z.object({
  youtubeId: z.string().trim().regex(YOUTUBE_ID_RE, 'youtubeId の形式が不正です'),
  difficulty: z.enum(['easy', 'normal', 'hard']).optional(),
  count: z.number().int().min(3).max(10).optional(),
  videoTitle: z.string().trim().max(500).optional(),
  videoChannel: z.string().trim().max(200).optional(),
  quality: aiQualitySchema.optional(),
  refresh: z.boolean().optional(),
});

/** Gemini が返す JSON を再バリデーションするスキーマ */
const quizItemSchema = z.object({
  question: z.string().min(1),
  choices: z.array(z.string().min(1)).length(4),
  correctIndex: z.number().int().min(0).max(3),
  explanation: z.string().min(1),
});
const quizResponseSchema = z.object({
  items: z.array(quizItemSchema).min(1).max(10),
});

const DIFFICULTY_INSTRUCTIONS: Record<'easy' | 'normal' | 'hard', string> = {
  easy: '初学者向けの基本的な問題。動画の主題と主要な用語の理解を確認します。',
  normal: '中級者向けの問題。動画の具体例や因果関係の理解を問います。',
  hard: '上級者向けの応用問題。動画の内容を踏まえた推論や比較を要します。',
};

/** Gemini の responseSchema は独自の JSON スキーマ形式 */
const GEMINI_QUIZ_SCHEMA: Schema = {
  type: SchemaType.OBJECT,
  properties: {
    items: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          question: { type: SchemaType.STRING },
          choices: {
            type: SchemaType.ARRAY,
            items: { type: SchemaType.STRING },
          },
          correctIndex: { type: SchemaType.INTEGER },
          explanation: { type: SchemaType.STRING },
        },
        required: ['question', 'choices', 'correctIndex', 'explanation'],
      },
    },
  },
  required: ['items'],
};

/** クイズ生成の既定値（ルート・先読み生成で共有） */
export const QUIZ_DEFAULTS = { difficulty: 'normal' as const, count: 5 };

/**
 * クイズ生成のコア。プロンプト・スキーマ・検証を一元化し、
 * ルートハンドラと先読み生成(utils/precompute)の両方から使う。
 * AI応答が壊れていた場合は AiOutputError を投げる。
 */
export async function generateQuizData(params: {
  apiKey: string;
  quality: AiQuality;
  youtubeId: string;
  difficulty: 'easy' | 'normal' | 'hard';
  count: number;
  videoTitle?: string;
  videoChannel?: string;
}): Promise<{ items: z.infer<typeof quizItemSchema>[] }> {
  const genAI = new GoogleGenerativeAI(params.apiKey);
  const model = genAI.getGenerativeModel({
    model: getGeminiModelName(params.quality),
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: GEMINI_QUIZ_SCHEMA,
    },
  });

  const metaBlock = buildMetaBlock(params.videoTitle, params.videoChannel);
  const systemPrompt = `あなたはビジネス学習のコーチです。以下のYouTube動画を視聴し、学習者向けに4択クイズを${params.count}問、日本語で作成してください。
難易度: ${DIFFICULTY_INSTRUCTIONS[params.difficulty]}

問題の配分:
- 1問だけ、動画の重要な主張・用語の理解を確認する問題にする
- 残りはすべて「適用問題」にする: 視聴者が仕事で直面しそうな具体的な場面を短く設定し、
  「この動画の考え方に従うなら、どう行動すべきか」を問う。場面は動画の主張が
  効いてくる現実的な状況にすること

各問題には以下を含めてください:
- question: 問題文（適用問題は「あなたは〜」で始まる場面設定を含める）
- choices: 4つの選択肢（もっともらしいが動画の主張に反する誤答を含める）
- correctIndex: 正解の選択肢のインデックス（0〜3）
- explanation: 正解の理由。動画のどの主張・場面に基づくかを必ず示す

動画の実際の内容に基づき、憶測で作らないでください。${metaBlock}`;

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
  const validated = quizResponseSchema.safeParse(parsedJson);
  if (!validated.success) {
    throw new AiOutputError('AIからの応答が期待する形式ではありませんでした');
  }
  for (const item of validated.data.items) {
    if (item.correctIndex >= item.choices.length) {
      throw new AiOutputError('AIから不正なクイズデータを受信しました');
    }
  }
  return validated.data;
}

/**
 * クイズ自動生成: POST /api/quiz
 *
 * 動画要約と同じ Gemini fileData パターンだが、構造化 JSON 出力を要求する。
 * Gemini が壊れた JSON を返した場合に備え、レスポンスを zod で再検証してから返す。
 */
router.post('/', authenticateJWT, async (req: Request, res: Response) => {
  let parsedBody: z.infer<typeof quizRequestSchema>;
  try {
    parsedBody = parseRequest(quizRequestSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }

  const { youtubeId, difficulty = 'normal', count = 5, videoTitle, videoChannel, quality = 'fast', refresh = false } = parsedBody;

  const userId = req.user?.id;
  if (userId == null) {
    return res.status(401).json({ error: '認証が必要です' });
  }

  // キャッシュ確認（課金・レート消費より前）。同じ動画・難易度・問数・品質なら即返し。
  // 「作り直す」(refresh=true) のときはキャッシュを無視して新しく生成する。
  const cacheVariant = `${difficulty}:${count}:${quality}`;
  if (!refresh) {
    const cached = getAiCache(userId, youtubeId, 'quiz', cacheVariant);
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
    const validated = await generateQuizData({ apiKey, quality, youtubeId, difficulty, count, videoTitle, videoChannel });
    setAiCache(userId, youtubeId, 'quiz', cacheVariant, JSON.stringify(validated));
    res.json(validated);
  } catch (err: unknown) {
    if (err instanceof AiOutputError) {
      // 有効なクイズがユーザーに届かないので消費分を返金
      decrementUsage(userId, 'ask');
      return res.status(502).json({ error: err.message });
    }
    // ユーザーに何も届いていなければ消費分を返金
    decrementUsage(userId, 'ask');
    const message = getErrorMessage(err);
    // eslint-disable-next-line no-console
    console.error('quiz generation error:', err);
    const isUnsupported =
      message.includes('not supported') ||
      message.includes('fileUri') ||
      message.includes('INVALID_ARGUMENT');
    const userMsg = isUnsupported ? 'この動画はAIが直接参照できませんでした。' : 'クイズの生成に失敗しました';
    res.status(500).json({ error: userMsg });
  }
});

/** 先読み済みクイズの取得のみ（生成しない）。既定バリアントを返す */
router.get('/cached/:youtubeId', authenticateJWT, (req: Request, res: Response) => {
  const userId = req.user!.id;
  const youtubeId = String(req.params.youtubeId ?? '');
  if (!YOUTUBE_ID_RE.test(youtubeId)) {
    return res.status(400).json({ error: 'youtubeId の形式が不正です' });
  }
  const cached = getAiCache(userId, youtubeId, 'quiz', `${QUIZ_DEFAULTS.difficulty}:${QUIZ_DEFAULTS.count}:fast`);
  if (!cached) return res.status(404).json({ error: 'まだ生成されていません' });
  try {
    return res.json(JSON.parse(cached));
  } catch {
    return res.status(404).json({ error: 'まだ生成されていません' });
  }
});

export default router;
