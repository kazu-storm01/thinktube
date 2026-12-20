import { describe, expect, it, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import { applyRecall, nextIntervalDays, REVIEW_INTERVALS } from './reviewSchedule';

function makeDb(): Database.Database {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE videos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      review_interval_days INTEGER DEFAULT 0,
      next_review_at TEXT DEFAULT '',
      last_recalled_at TEXT DEFAULT ''
    );
    CREATE TABLE recall_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      video_id INTEGER NOT NULL,
      correct_count INTEGER,
      total_count INTEGER,
      passed INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now', 'localtime'))
    );
  `);
  db.prepare('INSERT INTO videos (user_id) VALUES (1)').run();
  return db;
}

function videoRow(db: Database.Database) {
  return db.prepare('SELECT * FROM videos WHERE id = 1').get() as {
    review_interval_days: number;
    next_review_at: string;
    last_recalled_at: string;
  };
}

function localDate(daysAhead: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  return d.toLocaleDateString('sv-SE'); // YYYY-MM-DD
}

describe('nextIntervalDays', () => {
  it('成功のたびに はしごを1段ずつ登る', () => {
    let interval = 0;
    const climbed: number[] = [];
    for (let i = 0; i < REVIEW_INTERVALS.length; i++) {
      interval = nextIntervalDays(interval, true);
      climbed.push(interval);
    }
    expect(climbed).toEqual(REVIEW_INTERVALS); // [1,3,7,14,30,60]
  });

  it('最終段で頭打ちになる', () => {
    expect(nextIntervalDays(60, true)).toBe(60);
  });

  it('失敗すると翌日に戻る', () => {
    expect(nextIntervalDays(30, false)).toBe(1);
  });

  it('旧・固定7日からの移行値(7)からは次の段(14)へ進む', () => {
    expect(nextIntervalDays(7, true)).toBe(14);
  });
});

describe('applyRecall', () => {
  let db: Database.Database;
  beforeEach(() => { db = makeDb(); });

  it('成績なし（再生）は成功扱いで期日を翌日に設定する', () => {
    const outcome = applyRecall(db, 1, 1);
    expect(outcome).toEqual({ passed: true, intervalDays: 1 });
    const row = videoRow(db);
    expect(row.review_interval_days).toBe(1);
    expect(row.next_review_at).toBe(localDate(1));
    expect(row.last_recalled_at).not.toBe('');
  });

  it('合格(50%以上)で間隔が伸び、履歴が残る', () => {
    applyRecall(db, 1, 1, { correctCount: 3, totalCount: 4 }); // 0 → 1
    const outcome = applyRecall(db, 1, 1, { correctCount: 2, totalCount: 4 }); // 1 → 3（ちょうど50%は合格）
    expect(outcome).toEqual({ passed: true, intervalDays: 3 });
    expect(videoRow(db).next_review_at).toBe(localDate(3));

    const events = db.prepare('SELECT * FROM recall_events ORDER BY id').all() as
      { correct_count: number; total_count: number; passed: number }[];
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({ correct_count: 2, total_count: 4, passed: 1 });
  });

  it('不合格(50%未満)で翌日に戻る', () => {
    db.prepare('UPDATE videos SET review_interval_days = 14').run();
    const outcome = applyRecall(db, 1, 1, { correctCount: 1, totalCount: 4 });
    expect(outcome).toEqual({ passed: false, intervalDays: 1 });
    const row = videoRow(db);
    expect(row.review_interval_days).toBe(1);
    expect(row.next_review_at).toBe(localDate(1));
  });

  it('他人の動画や存在しない動画には null を返し、何も書かない', () => {
    expect(applyRecall(db, 2, 1)).toBeNull();
    expect(applyRecall(db, 1, 99)).toBeNull();
    expect(db.prepare('SELECT COUNT(*) AS c FROM recall_events').get()).toEqual({ c: 0 });
    expect(videoRow(db).review_interval_days).toBe(0);
  });
});
