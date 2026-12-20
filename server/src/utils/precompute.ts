import { GoogleGenerativeAI } from '@google/generative-ai';
import db from '../db';
import { buildMetaBlock } from './validation';
import { getGeminiModelName } from './geminiModel';
import { getAiCache, setAiCache } from './aiCache';
import { incrementUsage, decrementUsage } from './rateLimit';
import { generateQuizData, QUIZ_DEFAULTS } from '../routes/quiz';
import { generateFlashcardsData, FLASHCARD_DEFAULTS } from '../routes/flashcards';
import { generateActionsData, ACTION_DEFAULTS } from '../routes/actions';
import { buildSummaryPrompt, SUMMARY_DEFAULTS } from '../routes/summary';

// AI先読み生成: 動画を登録した瞬間に、裏で要約・クイズ・カード・アクションを
// 温めておく。ユーザーがAI学習を開いたときには生成済み＝一瞬で表示される。
//
// - ユーザーの対話用 ask 枠は消費しない。専用の precompute 日次予算
//   (DAILY_PRECOMPUTE_LIMIT、既定24回=動画6本ぶん) でAPIコストを抑える
// - 予算切れ・失敗時は黙ってスキップする。従来のオンデマンド生成が
//   そのまま生きているので、機能は何も壊れない
// - 生成順は要約が先（カードが要約を参照材料に使うため）

const KIND_DELAY_MS = 1500; // 連続呼び出しの間隔（APIへの気配り）

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

interface PrecomputeParams {
  userId: number;
  youtubeId: string;
  videoTitle?: string;
  videoChannel?: string;
}

/** 要約を非ストリーミングで1回生成し、videos.summary が空なら保存する */
async function generateSummaryToDb(apiKey: string, p: PrecomputeParams): Promise<void> {
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({ model: getGeminiModelName('fast') });
  const prompt = buildSummaryPrompt(SUMMARY_DEFAULTS.length, buildMetaBlock(p.videoTitle, p.videoChannel));
  const result = await model.generateContent([
    { fileData: { fileUri: `https://www.youtube.com/watch?v=${p.youtubeId}`, mimeType: 'video/mp4' } },
    prompt,
  ]);
  const text = result.response.text().trim();
  if (!text) throw new Error('empty summary');
  // ユーザーが先に生成していたら上書きしない。動画が削除済みなら changes=0 で無害
  db.prepare(
    `UPDATE videos
     SET summary = ?, summary_generated_at = datetime('now','localtime'), summary_length = ?
     WHERE user_id = ? AND youtube_id = ? AND COALESCE(summary, '') = ''`,
  ).run(text, SUMMARY_DEFAULTS.length, p.userId, p.youtubeId);
}

/**
 * 登録直後に呼ぶ fire-and-forget の先読み。登録APIの応答は一切待たせない。
 */
export function schedulePrecompute(p: PrecomputeParams): void {
  void runPrecompute(p).catch(err => {
    // eslint-disable-next-line no-console
    console.error(`precompute failed: youtube=${p.youtubeId}`, err);
  });
}

async function runPrecompute(p: PrecomputeParams): Promise<void> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return;

  const meta = { videoTitle: p.videoTitle, videoChannel: p.videoChannel };
  const jobs: { kind: string; has: () => boolean; gen: () => Promise<void> }[] = [
    {
      kind: 'summary',
      has: () => {
        const row = db
          .prepare('SELECT summary FROM videos WHERE user_id = ? AND youtube_id = ?')
          .get(p.userId, p.youtubeId) as { summary: string } | undefined;
        // 行が消えている（登録直後に削除された）場合も生成不要
        return !row || Boolean(row.summary);
      },
      gen: () => generateSummaryToDb(apiKey, p),
    },
    {
      kind: 'quiz',
      has: () => Boolean(getAiCache(p.userId, p.youtubeId, 'quiz', `${QUIZ_DEFAULTS.difficulty}:${QUIZ_DEFAULTS.count}:fast`)),
      gen: async () => {
        const data = await generateQuizData({ apiKey, quality: 'fast', youtubeId: p.youtubeId, ...QUIZ_DEFAULTS, ...meta });
        setAiCache(p.userId, p.youtubeId, 'quiz', `${QUIZ_DEFAULTS.difficulty}:${QUIZ_DEFAULTS.count}:fast`, JSON.stringify(data));
      },
    },
    {
      kind: 'flashcards',
      has: () => Boolean(getAiCache(p.userId, p.youtubeId, 'flashcards', `${FLASHCARD_DEFAULTS.count}:fast`)),
      gen: async () => {
        const data = await generateFlashcardsData({ apiKey, quality: 'fast', userId: p.userId, youtubeId: p.youtubeId, count: FLASHCARD_DEFAULTS.count, ...meta });
        setAiCache(p.userId, p.youtubeId, 'flashcards', `${FLASHCARD_DEFAULTS.count}:fast`, JSON.stringify(data));
      },
    },
    {
      kind: 'actions',
      has: () => Boolean(getAiCache(p.userId, p.youtubeId, 'actions', `${ACTION_DEFAULTS.count}:fast`)),
      gen: async () => {
        const data = await generateActionsData({ apiKey, quality: 'fast', youtubeId: p.youtubeId, count: ACTION_DEFAULTS.count, ...meta });
        setAiCache(p.userId, p.youtubeId, 'actions', `${ACTION_DEFAULTS.count}:fast`, JSON.stringify(data));
      },
    },
  ];

  for (const job of jobs) {
    try {
      if (job.has()) continue;
    } catch {
      continue;
    }
    // 日次予算を1件ぶん確保（超過したら残りは静かに諦める）
    const budget = incrementUsage(p.userId, 'precompute');
    if (!budget.allowed) {
      // eslint-disable-next-line no-console
      console.log(`precompute budget exhausted: user=${p.userId} youtube=${p.youtubeId} (${job.kind} 以降をスキップ)`);
      return;
    }
    try {
      await job.gen();
    } catch (err) {
      // 失敗は返金して次へ。オンデマンド生成が生きているので致命的ではない
      decrementUsage(p.userId, 'precompute');
      // eslint-disable-next-line no-console
      console.error(`precompute ${job.kind} failed: youtube=${p.youtubeId}`, err);
    }
    await sleep(KIND_DELAY_MS);
  }
}
