/**
 * 秒数を "m:ss" 形式の文字列に変換する
 */
export function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/**
 * ローカルタイムゾーンで今日の日付を 'YYYY-MM-DD' 形式で返す
 * toLocaleDateString('sv') は常に YYYY-MM-DD 形式でローカル日付を返す
 */
export function getTodayDateStr(): string {
  return new Date().toLocaleDateString('sv');
}

/** SQLiteの `YYYY-MM-DD HH:mm:ss` をSafariでも解釈できるDateへ変換する */
export function parseSqliteDate(value: string): Date {
  return new Date(value.includes('T') ? value : value.replace(' ', 'T'));
}
