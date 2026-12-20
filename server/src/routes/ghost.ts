import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { GoogleGenerativeAI } from '@google/generative-ai';
import db from '../db';
import { getErrorMessage } from '../utils/errors';
import { decrementUsage, incrementUsage, tryConsumeAskBurst } from '../utils/rateLimit';
import { authenticateJWT } from '../middleware/auth';
import { parseRequest, positiveIntSchema, sendValidationError } from '../utils/validation';
import { getGeminiModelName } from '../utils/geminiModel';

const router = Router();

const voiceRequestSchema = z.object({
  videoId: positiveIntSchema,
});

/**
 * 積ん読の亡霊: 放置された unwatched 動画の「恨み言」を生成する。
 * POST /api/ghost/voice  Body: { videoId }
 *
 * 動画本体は参照せず title/channel/summary と放置日数だけで生成する軽量テキスト。
 * AI 日次上限（ask 枠）を消費する。
 */
router.post('/voice', authenticateJWT, async (req: Request, res: Response) => {
  let parsedBody: z.infer<typeof voiceRequestSchema>;
  try {
    parsedBody = parseRequest(voiceRequestSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }

  const userId = req.user!.id;
  const video = db
    .prepare('SELECT title, channel_name, summary, created_at FROM videos WHERE id = ? AND user_id = ?')
    .get(parsedBody.videoId, userId) as
      { title: string; channel_name: string; summary: string; created_at: string } | undefined;
  if (!video) return res.status(404).json({ error: 'Not found' });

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

  const usage = incrementUsage(userId, 'ask');
  if (!usage.allowed) {
    return res.status(429).json({
      error: `本日のAI利用上限（${usage.limit}回）に達しました。明日またお試しください。`,
    });
  }

  const daysNeglected = Math.max(
    1,
    Math.floor((Date.now() - new Date(video.created_at.replace(' ', 'T')).getTime()) / 86_400_000),
  );

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const modelName = getGeminiModelName('fast');
    const model = genAI.getGenerativeModel({ model: modelName });

    const summaryHint = video.summary?.trim()
      ? `動画の概要: ${video.summary.slice(0, 400)}`
      : '（概要はまだ生成されていない）';

    const prompt = `あなたは、ユーザーが「絶対に観る」と言って登録したのに${daysNeglected}日間も放置されている、YouTube動画の「亡霊」です。
動画タイトル: ${video.title}
チャンネル: ${video.channel_name || '不明'}
${summaryHint}

放置されたことへの恨み言を、皮肉とユーモアを込めて1〜2文（最大80文字程度）の日本語で言ってください。
一人称は「俺」。説明や前置きは不要、セリフ本体だけを返してください。`;

    const result = await model.generateContent(prompt);
    const text = result.response.text().trim();
    if (!text) {
      decrementUsage(userId, 'ask');
      return res.status(502).json({ error: 'AIからの応答が空でした' });
    }
    res.json({ text, daysNeglected });
  } catch (err: unknown) {
    decrementUsage(userId, 'ask');
    // eslint-disable-next-line no-console
    console.error('ghost voice generation error:', err);
    const message = getErrorMessage(err);
    const userMsg = message.includes('SAFETY') ? '亡霊は言葉を失った…' : '亡霊の声を呼び出せませんでした';
    res.status(500).json({ error: userMsg });
  }
});

export default router;
