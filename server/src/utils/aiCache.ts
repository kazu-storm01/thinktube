import db from '../db';

// AI応答キャッシュ（クイズ・ラジオ台本など）。
// 動画/キューの内容は不変なので実質永続キャッシュ。再生成したい時は呼び出し側で variant を変えるか
// （クイズの「作り直す」は refresh で素通りさせる）対応する。
// 読み書きの失敗は本処理を止めない（読み取り失敗＝ミス扱い、書込み失敗＝ログのみ）。

export function getAiCache(
  userId: number,
  youtubeId: string,
  kind: string,
  variant: string,
): string | null {
  try {
    const row = db
      .prepare(
        'SELECT content FROM ai_cache WHERE user_id = ? AND youtube_id = ? AND kind = ? AND variant = ?',
      )
      .get(userId, youtubeId, kind, variant) as { content: string } | undefined;
    return row?.content ?? null;
  } catch {
    return null;
  }
}

export function setAiCache(
  userId: number,
  youtubeId: string,
  kind: string,
  variant: string,
  content: string,
): void {
  try {
    db.prepare(
      `INSERT INTO ai_cache (user_id, youtube_id, kind, variant, content)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, youtube_id, kind, variant)
       DO UPDATE SET content = excluded.content, created_at = datetime('now', 'localtime')`,
    ).run(userId, youtubeId, kind, variant, content);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('ai_cache write failed:', err);
  }
}
