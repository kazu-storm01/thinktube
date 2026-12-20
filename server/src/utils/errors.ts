/** better-sqlite3 エラーの型ガード */
interface SqliteError extends Error {
  code: string;
}

export function isSqliteError(e: unknown): e is SqliteError {
  return e instanceof Error && 'code' in e && typeof (e as SqliteError).code === 'string';
}

export function getErrorMessage(e: unknown): string {
  return e instanceof Error ? e.message : '不明なエラーが発生しました';
}

/** AIの応答が壊れていた（JSON解析不能・形式不一致）ことを表す。HTTP 502 相当 */
export class AiOutputError extends Error {}
