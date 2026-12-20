import { describe, expect, it } from 'vitest';
import { formatTime, parseSqliteDate } from './format';

describe('format utilities', () => {
  it('formats playback seconds', () => {
    expect(formatTime(125)).toBe('2:05');
  });

  it('parses SQLite local datetime without relying on space-separated Date parsing', () => {
    const parsed = parseSqliteDate('2026-06-18 09:30:00');
    expect(Number.isNaN(parsed.getTime())).toBe(false);
    expect(parsed.getFullYear()).toBe(2026);
    expect(parsed.getMonth()).toBe(5);
    expect(parsed.getDate()).toBe(18);
  });
});
