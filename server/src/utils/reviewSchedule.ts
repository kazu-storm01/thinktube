import type { Database } from 'better-sqlite3';

/**
 * 忘却曲線ベースの間隔反復（SRS）。
 * 記憶への再接触（動画の再生・クイズの採点）が成功するたびに次の復習までの
 * 間隔が伸び、失敗すると翌日に戻る。動画ごとに videos.next_review_at を持ち、
 * ダッシュボードの「そろそろ復習」はこの期日で並ぶ。
 * 旧・固定7日ルールからの移行は migrations.ts が next_review_at を埋める。
 */

/** 復習間隔のはしご（日）。成功のたびに次の段へ、最終段で頭打ち */
export const REVIEW_INTERVALS = [1, 3, 7, 14, 30, 60];

/** クイズの正答率がこの値未満なら「覚えていなかった」= 失敗 */
export const RECALL_PASS_RATIO = 0.5;

/** 現在の間隔と成否から次の間隔を返す。失敗は最初の段（翌日）へ戻る */
export function nextIntervalDays(currentDays: number, passed: boolean): number {
  if (!passed) return REVIEW_INTERVALS[0];
  for (const step of REVIEW_INTERVALS) {
    if (step > currentDays) return step;
  }
  return REVIEW_INTERVALS[REVIEW_INTERVALS.length - 1];
}

export interface RecallResult {
  correctCount: number;
  totalCount: number;
}

export interface RecallOutcome {
  passed: boolean;
  intervalDays: number;
}

/**
 * 再接触を1回記録する。成績なし（動画の再生など）は成功扱い。
 * videos の復習スケジュールを進め、recall_events に履歴を残す。
 * 対象が見つからなければ null。
 */
export function applyRecall(
  db: Database,
  userId: number,
  videoId: number,
  result?: RecallResult,
): RecallOutcome | null {
  const row = db
    .prepare('SELECT review_interval_days FROM videos WHERE id = ? AND user_id = ?')
    .get(videoId, userId) as { review_interval_days: number | null } | undefined;
  if (!row) return null;

  const passed = !result || result.totalCount <= 0
    ? true
    : result.correctCount / result.totalCount >= RECALL_PASS_RATIO;
  const intervalDays = nextIntervalDays(row.review_interval_days ?? 0, passed);

  db.prepare(
    `UPDATE videos
     SET last_recalled_at = datetime('now', 'localtime'),
         review_interval_days = ?,
         next_review_at = date('now', 'localtime', ?)
     WHERE id = ? AND user_id = ?`,
  ).run(intervalDays, `+${intervalDays} days`, videoId, userId);

  db.prepare(
    `INSERT INTO recall_events (user_id, video_id, correct_count, total_count, passed)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(userId, videoId, result?.correctCount ?? null, result?.totalCount ?? null, passed ? 1 : 0);

  return { passed, intervalDays };
}
