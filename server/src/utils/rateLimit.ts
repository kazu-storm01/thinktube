import db from '../db';

// 1日あたりの利用上限（環境変数で上書き可）
const DAILY_ASK_LIMIT = Number(process.env.DAILY_ASK_LIMIT) || 50;
const DAILY_TTS_LIMIT = Number(process.env.DAILY_TTS_LIMIT) || 30;
// AI先読み生成（登録時に裏で温める）はユーザーのask枠とは別勘定で日次上限を持つ
const DAILY_PRECOMPUTE_LIMIT = Number(process.env.DAILY_PRECOMPUTE_LIMIT) || 24;

// AI 質問の短時間バースト制限の設定（環境変数で上書き可）
const ASK_BURST_MAX_RAW = process.env.ASK_BURST_MAX;
const ASK_BURST_WINDOW_MS =
  Number(process.env.ASK_BURST_WINDOW_MS) > 0 ? Number(process.env.ASK_BURST_WINDOW_MS) : 60_000;

type AskBurstBucket = { count: number; resetAt: number };
const askBurstBuckets = new Map<number, AskBurstBucket>();

function askBurstMax(): number {
  if (ASK_BURST_MAX_RAW === undefined || ASK_BURST_MAX_RAW === '') {
    return 15;
  }
  const n = Number(ASK_BURST_MAX_RAW);
  if (!Number.isFinite(n) || n <= 0) {
    return 0;
  }
  return Math.floor(n);
}

function pruneExpiredAskBurstBuckets(now: number) {
  if (askBurstBuckets.size < 256) return;
  for (const [id, b] of askBurstBuckets) {
    if (b.resetAt <= now) {
      askBurstBuckets.delete(id);
    }
  }
}

export function tryConsumeAskBurst(userId: number): { ok: true } | { ok: false; retryAfterSec: number } {
  const max = askBurstMax();
  if (max <= 0) {
    return { ok: true };
  }

  const now = Date.now();
  pruneExpiredAskBurstBuckets(now);

  const b = askBurstBuckets.get(userId);
  if (!b || b.resetAt <= now) {
    askBurstBuckets.set(userId, { count: 1, resetAt: now + ASK_BURST_WINDOW_MS });
    return { ok: true };
  }
  if (b.count >= max) {
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((b.resetAt - now) / 1000)) };
  }
  b.count += 1;
  askBurstBuckets.set(userId, b);
  return { ok: true };
}

type UsageType = 'ask' | 'tts' | 'precompute';

const LIMITS: Record<UsageType, number> = {
  ask: DAILY_ASK_LIMIT,
  tts: DAILY_TTS_LIMIT,
  precompute: DAILY_PRECOMPUTE_LIMIT,
};

const COLS: Record<UsageType, string> = {
  ask: 'ask_count',
  tts: 'tts_count',
  precompute: 'precompute_count',
};

function today(): string {
  const row = db.prepare("SELECT date('now', 'localtime') AS d").get() as { d: string };
  return row.d;
}

function ensureUsageRow(userId: number, date: string, column: string) {
  db.prepare(`
    INSERT INTO daily_usage (user_id, date, ${column})
    VALUES (?, ?, 0)
    ON CONFLICT(user_id, date) DO NOTHING
  `).run(userId, date);
}

export function incrementUsage(userId: number, type: UsageType): { allowed: boolean; remaining: number; limit: number } {
  const d = today();
  const limit = LIMITS[type];
  const col = COLS[type];

  ensureUsageRow(userId, d, col);

  const row = db.prepare(`
    SELECT ${col} as count FROM daily_usage WHERE user_id = ? AND date = ?
  `).get(userId, d) as { count: number };

  const current = row.count;

  if (current >= limit) {
    return { allowed: false, remaining: 0, limit };
  }

  db.prepare(`
    UPDATE daily_usage SET ${col} = ${col} + 1 WHERE user_id = ? AND date = ?
  `).run(userId, d);

  return { allowed: true, remaining: limit - current - 1, limit };
}

/**
 * 消費の返金。AI呼び出し前に incrementUsage で枠を確保し、
 * 呼び出しが失敗した（ユーザーに何も届かなかった）場合に呼ぶ。
 */
export function decrementUsage(userId: number, type: UsageType): void {
  const d = today();
  const col = COLS[type];
  db.prepare(`
    UPDATE daily_usage SET ${col} = MAX(${col} - 1, 0) WHERE user_id = ? AND date = ?
  `).run(userId, d);
}

export function getUsage(userId: number): { ask: number; tts: number; askLimit: number; ttsLimit: number } {
  const d = today();
  const row = db.prepare(`
    SELECT ask_count, tts_count FROM daily_usage WHERE user_id = ? AND date = ?
  `).get(userId, d) as { ask_count: number; tts_count: number } | undefined;

  return {
    ask: row?.ask_count ?? 0,
    tts: row?.tts_count ?? 0,
    askLimit: LIMITS.ask,
    ttsLimit: LIMITS.tts,
  };
}

export const checkAndIncrement = incrementUsage;
