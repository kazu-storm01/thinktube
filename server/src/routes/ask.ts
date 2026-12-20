import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { getErrorMessage } from '../utils/errors';
import { decrementUsage, getUsage, incrementUsage, tryConsumeAskBurst } from '../utils/rateLimit';
import { authenticateJWT } from '../middleware/auth';
import { parseRequest, sendValidationError, YOUTUBE_ID_RE } from '../utils/validation';
import { abortOnClientDisconnect } from '../utils/clientDisconnect';
import { aiQualitySchema, getGeminiModelName } from '../utils/geminiModel';

const router = Router();

/** 質問本文の最大文字数（超過は 400）。トークン・負荷の暴発を防ぐ。 */
const ASK_MAX_QUESTION_CHARS = (() => {
  const n = Number(process.env.ASK_MAX_QUESTION_CHARS);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 100_000) : 12_000;
})();

const askRequestSchema = z.object({
  youtubeId: z.string().trim().regex(YOUTUBE_ID_RE, 'youtubeId の形式が不正です'),
  currentTime: z.number().finite().min(0, 'currentTime は 0 以上で入力してください').optional(),
  question: z.string().trim().min(1, 'question は必須です'),
  videoTitle: z.string().trim().max(500).optional(),
  videoChannel: z.string().trim().max(200).optional(),
  videoTags: z.string().trim().max(1000).optional(),
  quality: aiQualitySchema.optional(),
});

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/** 本日の AI 質問の利用状況（日次上限のみ。短時間バーストは含めない） */
router.get('/usage', authenticateJWT, (req: Request, res: Response) => {
  const userId = req.user?.id;
  if (userId == null) {
    return res.status(401).json({ error: '認証が必要です' });
  }
  const u = getUsage(userId);
  const askRemaining = Math.max(0, u.askLimit - u.ask);
  res.json({
    askUsed: u.ask,
    askLimit: u.askLimit,
    askRemaining,
  });
});

router.post('/', authenticateJWT, async (req: Request, res: Response) => {
  let parsedBody: z.infer<typeof askRequestSchema>;
  try {
    parsedBody = parseRequest(askRequestSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }

  const { youtubeId, currentTime, question, videoTitle, videoChannel, videoTags, quality = 'fast' } = parsedBody;
  const q = question;
  if (q.length > ASK_MAX_QUESTION_CHARS) {
    return res.status(400).json({
      error: `質問が長すぎます（最大 ${ASK_MAX_QUESTION_CHARS} 文字）`,
    });
  }

  const userId = req.user?.id;
  if (userId == null) {
    return res.status(401).json({ error: '認証が必要です' });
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
      error: `本日のAI質問上限（${usage.limit}回）に達しました。明日またお試しください。`,
    });
  }

  const sendError = (message: string) => {
    if (res.headersSent) {
      res.write(`data: ${JSON.stringify({ error: message })}\n\n`);
      return;
    }

    res.status(500).json({ error: message });
  };

  // クライアントが切断したら Gemini 呼び出しも中断する（無駄な生成・コストを防ぐ）
  const abortController = new AbortController();
  const clientGone = abortOnClientDisconnect(req, res, abortController);
  // 1文字でもユーザーに届いたか。届いていなければ失敗時に返金する。
  let delivered = false;

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const modelName = getGeminiModelName(quality);
    const model = genAI.getGenerativeModel({ model: modelName });

    const timeStr = typeof currentTime === 'number' && currentTime > 0
      ? formatTime(currentTime)
      : null;

    let systemContext = timeStr
      ? `あなたは学習支援AIです。ユーザーが YouTube 動画を視聴中に疑問に感じた箇所を日本語でわかりやすく解説してください。現在の再生位置は ${timeStr} です。その付近の内容を中心に答えてください。`
      : `あなたは学習支援AIです。ユーザーが YouTube 動画を視聴中に疑問に感じた箇所を日本語でわかりやすく解説してください。`;

    const metaLines: string[] = [];
    if (videoTitle && String(videoTitle).trim()) {
      metaLines.push(`動画タイトル: ${String(videoTitle).trim()}`);
    }
    if (videoChannel && String(videoChannel).trim()) {
      metaLines.push(`チャンネル: ${String(videoChannel).trim()}`);
    }
    if (videoTags && String(videoTags).trim()) {
      metaLines.push(`タグ: ${String(videoTags).trim()}`);
    }
    if (metaLines.length > 0) {
      systemContext += `\n\n【動画メタデータ（参考）】\n${metaLines.join('\n')}`;
    }

    const result = await model.generateContentStream([
      {
        fileData: {
          fileUri: `https://www.youtube.com/watch?v=${youtubeId}`,
          mimeType: 'video/mp4',
        },
      },
      `${systemContext}\n\n質問: ${question}`,
    ], { signal: abortController.signal });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    const sendChunk = (text: string) =>
      res.write(`data: ${JSON.stringify({ text })}\n\n`);
    const sendDone = () =>
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
    for await (const chunk of result.stream) {
      if (clientGone()) break;
      const text = chunk.text();
      if (text) {
        sendChunk(text);
        delivered = true;
      }
    }
    if (!clientGone()) sendDone();
  } catch (err: unknown) {
    // クライアント都合の切断はユーザー起因なので返金もエラー送信もしない
    if (clientGone()) return;
    // 1文字も届いていなければ消費分を返金（ヘッダ送出後でも未達なら返金する）
    if (!delivered) decrementUsage(userId, 'ask');
    const message = getErrorMessage(err);
    // 動画がアクセス不可の場合はわかりやすいメッセージに変換
    if (message.includes('not supported') || message.includes('fileUri') || message.includes('INVALID_ARGUMENT')) {
      sendError('この動画はAIが直接参照できませんでした。動画のタイトルや内容について一般的な質問として回答します。');
    } else {
      // eslint-disable-next-line no-console
      console.error('ask stream error:', err);
      sendError('AI応答の生成に失敗しました');
    }
  } finally {
    if (!res.writableEnded) res.end();
  }
});

export default router;
