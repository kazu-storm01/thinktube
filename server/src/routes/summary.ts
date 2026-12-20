import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { GoogleGenerativeAI } from '@google/generative-ai';
import db from '../db';
import { getErrorMessage } from '../utils/errors';
import { decrementUsage, incrementUsage, tryConsumeAskBurst } from '../utils/rateLimit';
import { authenticateJWT } from '../middleware/auth';
import { parseRequest, sendValidationError, YOUTUBE_ID_RE, buildMetaBlock } from '../utils/validation';
import { abortOnClientDisconnect } from '../utils/clientDisconnect';
import { aiQualitySchema, getGeminiModelName } from '../utils/geminiModel';

const router = Router();

const summaryLengthSchema = z.enum(['short', 'medium', 'detailed']);

const summaryRequestSchema = z.object({
  youtubeId: z.string().trim().regex(YOUTUBE_ID_RE, 'youtubeId の形式が不正です'),
  length: summaryLengthSchema.optional(),
  videoTitle: z.string().trim().max(500).optional(),
  videoChannel: z.string().trim().max(200).optional(),
  force: z.boolean().optional(),
  quality: aiQualitySchema.optional(),
});

const LENGTH_INSTRUCTIONS: Record<z.infer<typeof summaryLengthSchema>, string> = {
  short: '3〜5行の箇条書きで、最も重要なポイントだけを簡潔にまとめてください。',
  medium: '6〜10行の箇条書きで、主要な論点・キーワード・結論をバランス良くまとめてください。',
  detailed:
    '節を分けた詳細な要約を作成してください。導入・主要な論点・具体例・結論の順で、重要なキーワードを太字で示してください。',
};

/** 要約の既定値（ルート・先読み生成で共有） */
export const SUMMARY_DEFAULTS = { length: 'medium' as const };

/** 要約プロンプト（ルートハンドラと先読み生成で共有し、文言のドリフトを防ぐ） */
export function buildSummaryPrompt(length: z.infer<typeof summaryLengthSchema>, metaBlock: string): string {
  return `あなたは学習支援AIです。以下のYouTube動画を視聴し、日本語で学習者向けの要約を作成してください。
${LENGTH_INSTRUCTIONS[length]}

3週間後に読み返して30秒で内容を思い出せることが目的です。次のMarkdown構造で書いてください:
- 冒頭に「**一言で:** 」で始まる1行（動画全体の主張を1文で）
- 続いて重要ポイントの箇条書き（各行の先頭にキーワードを**太字**で置き、その後に説明）
- 最後に「**明日への示唆:** 」で始まる1行（視聴者が自分の仕事にどう活かすか）

内容は動画の実際の発言・具体例に基づき、憶測で補わないでください。${metaBlock}`;
}

/**
 * 動画要約: POST /api/summary
 *
 * 既存の /api/ask と同じ Gemini fileData パターンで YouTube URL を直接渡し、
 * 要約専用プロンプトで SSE ストリーミング応答を返す。
 * 日次レート制限は /api/ask と同じ枠を共有（GEMINI 呼び出しコストが同等のため）。
 * 一度生成された要約は videos.summary に保存され、再リクエストは DB から即返す。
 */
router.post('/', authenticateJWT, async (req: Request, res: Response) => {
  let parsedBody: z.infer<typeof summaryRequestSchema>;
  try {
    parsedBody = parseRequest(summaryRequestSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }

  const { youtubeId, length = 'medium', videoTitle, videoChannel, force, quality = 'fast' } = parsedBody;

  const userId = req.user?.id;
  if (userId == null) {
    return res.status(401).json({ error: '認証が必要です' });
  }

  // キャッシュヒット（同じ長さ設定で生成済みなら返す）
  if (!force && quality === 'fast') {
    const cached = db
      .prepare(
        `SELECT summary, summary_generated_at, summary_length
         FROM videos WHERE user_id = ? AND youtube_id = ?`,
      )
      .get(userId, youtubeId) as
      | { summary: string; summary_generated_at: string; summary_length: string }
      | undefined;
    if (cached && cached.summary && cached.summary_length === length) {
      return res.json({
        summary: cached.summary,
        generatedAt: cached.summary_generated_at,
        length,
        cached: true,
      });
    }
  }

  // レート制限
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

  // クライアント切断で Gemini 呼び出しも中断する
  const abortController = new AbortController();
  const clientGone = abortOnClientDisconnect(req, res, abortController);
  let delivered = false;

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const modelName = getGeminiModelName(quality);
    const model = genAI.getGenerativeModel({ model: modelName });

    const metaBlock = buildMetaBlock(videoTitle, videoChannel);

    const systemPrompt = buildSummaryPrompt(length, metaBlock);

    const result = await model.generateContentStream([
      {
        fileData: {
          fileUri: `https://www.youtube.com/watch?v=${youtubeId}`,
          mimeType: 'video/mp4',
        },
      },
      systemPrompt,
    ], { signal: abortController.signal });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    let accumulated = '';
    const sendChunk = (text: string) => {
      accumulated += text;
      delivered = true;
      res.write(`data: ${JSON.stringify({ text })}\n\n`);
    };
    const sendDone = () => res.write(`data: ${JSON.stringify({ done: true })}\n\n`);

    for await (const chunk of result.stream) {
      if (clientGone()) break;
      const text = chunk.text();
      if (text) sendChunk(text);
    }
    // クライアントが切断していたら送信もキャッシュ保存もしない
    if (clientGone()) return;
    sendDone();

    // 完了後、DBにキャッシュを保存（所有権チェック込みで UPDATE）
    if (accumulated.trim()) {
      const cacheUpdate = db.prepare(
        `UPDATE videos
         SET summary = ?, summary_generated_at = datetime('now','localtime'), summary_length = ?
         WHERE user_id = ? AND youtube_id = ?`,
      ).run(accumulated, length, userId, youtubeId);
      // 動画が未登録だと changes=0 でキャッシュされず、毎回 AI 枠を再消費してしまう。
      // 黙って消えないよう記録しておく。
      if (cacheUpdate.changes === 0) {
        // eslint-disable-next-line no-console
        console.warn(`summary cache skipped (video not registered): user=${userId} youtube=${youtubeId}`);
      }
    }
  } catch (err: unknown) {
    // クライアント都合の切断は返金もエラー送信もしない
    if (clientGone()) return;
    // 1文字も届いていなければ消費分を返金（ヘッダ送出後でも未達なら返金する）
    if (!delivered) decrementUsage(userId, 'ask');
    const message = getErrorMessage(err);
    // eslint-disable-next-line no-console
    console.error('summary stream error:', err);
    const isUnsupported =
      message.includes('not supported') ||
      message.includes('fileUri') ||
      message.includes('INVALID_ARGUMENT');
    const userMsg = isUnsupported ? 'この動画はAIが直接参照できませんでした。' : 'AI要約の生成に失敗しました';
    if (res.headersSent) {
      res.write(`data: ${JSON.stringify({ error: userMsg })}\n\n`);
    } else {
      res.status(500).json({ error: userMsg });
    }
  } finally {
    if (!res.writableEnded) res.end();
  }
});

/** キャッシュされた要約の取得のみ（生成しない） */
router.get('/:youtubeId', authenticateJWT, (req: Request, res: Response) => {
  const userId = req.user?.id;
  if (userId == null) {
    return res.status(401).json({ error: '認証が必要です' });
  }

  const youtubeId = String(req.params.youtubeId ?? '');
  if (!YOUTUBE_ID_RE.test(youtubeId)) {
    return res.status(400).json({ error: 'youtubeId の形式が不正です' });
  }

  const row = db
    .prepare(
      `SELECT summary, summary_generated_at, summary_length
       FROM videos WHERE user_id = ? AND youtube_id = ?`,
    )
    .get(userId, youtubeId) as
    | { summary: string; summary_generated_at: string; summary_length: string }
    | undefined;

  if (!row || !row.summary) {
    return res.status(404).json({ error: 'まだ要約は生成されていません' });
  }

  res.json({
    summary: row.summary,
    generatedAt: row.summary_generated_at,
    length: row.summary_length,
    cached: true,
  });
});

export default router;
