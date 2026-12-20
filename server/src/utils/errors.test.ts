import { describe, expect, it } from 'vitest';
import { getErrorMessage, isSqliteError } from './errors';

describe('getErrorMessage', () => {
  it('returns message for Error', () => {
    expect(getErrorMessage(new Error('x'))).toBe('x');
  });

  it('returns fallback for non-Error', () => {
    expect(getErrorMessage(null)).toBe('不明なエラーが発生しました');
    expect(getErrorMessage('oops')).toBe('不明なエラーが発生しました');
  });
});

describe('isSqliteError', () => {
  it('narrows Error with string code', () => {
    const e = new Error('db') as Error & { code: string };
    e.code = 'SQLITE_BUSY';
    expect(isSqliteError(e)).toBe(true);
  });

  it('rejects plain Error', () => {
    expect(isSqliteError(new Error('x'))).toBe(false);
  });
});
