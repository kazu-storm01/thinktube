import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { runMigrations } from './migrations';

function columnNames(db: Database.Database, table: string): string[] {
  return (db.pragma(`table_info(${table})`) as { name: string }[]).map(c => c.name);
}

describe('runMigrations', () => {
  it('keeps related rows and current video columns when migrating an old single-user database', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');

    db.exec(`
      CREATE TABLE users (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        username      TEXT    NOT NULL UNIQUE,
        password_hash TEXT    NOT NULL,
        created_at    TEXT    DEFAULT (datetime('now', 'localtime'))
      );
      CREATE TABLE videos (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        youtube_id  TEXT    NOT NULL UNIQUE,
        title       TEXT    NOT NULL,
        thumbnail   TEXT    DEFAULT '',
        category    TEXT    DEFAULT '',
        tags        TEXT    DEFAULT '',
        status      TEXT    DEFAULT 'unwatched',
        memo        TEXT    DEFAULT '',
        created_at  TEXT    DEFAULT (datetime('now', 'localtime')),
        updated_at  TEXT    DEFAULT (datetime('now', 'localtime'))
      );
      CREATE TABLE playlists (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        name        TEXT    NOT NULL,
        description TEXT    DEFAULT '',
        created_at  TEXT    DEFAULT (datetime('now', 'localtime'))
      );
      CREATE TABLE playlist_videos (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
        video_id    INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
        position    INTEGER NOT NULL DEFAULT 0,
        UNIQUE(playlist_id, video_id)
      );
      CREATE TABLE video_notes (
        id                INTEGER PRIMARY KEY AUTOINCREMENT,
        video_id          INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
        timestamp_seconds INTEGER NOT NULL DEFAULT 0,
        content           TEXT    NOT NULL,
        created_at        TEXT    DEFAULT (datetime('now', 'localtime'))
      );

      INSERT INTO users (id, username, password_hash) VALUES (1, 'alice', 'hash');
      INSERT INTO videos (id, youtube_id, title, status) VALUES (1, 'abc12345678', 'Video', 'watching');
      INSERT INTO playlists (id, name) VALUES (1, 'List');
      INSERT INTO playlist_videos (playlist_id, video_id, position) VALUES (1, 1, 0);
      INSERT INTO video_notes (video_id, timestamp_seconds, content) VALUES (1, 12, 'Bookmark');
    `);

    runMigrations(db);

    const videoColumns = columnNames(db, 'videos');
    expect(videoColumns).toContain('user_id');
    expect(videoColumns).toContain('channel_name');
    expect(videoColumns).toContain('today_position');
    expect(videoColumns).toContain('summary');
    expect(videoColumns).toContain('summary_generated_at');
    expect(videoColumns).toContain('summary_length');
    expect(videoColumns).toContain('last_recalled_at');
    expect(videoColumns).toContain('ghost_dismissed_at');
    expect(columnNames(db, 'users')).toContain('display_name');

    const indexNames = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as { name: string }[])
      .map(r => r.name);
    expect(indexNames).toContain('idx_videos_user');
    expect(indexNames).toContain('idx_videos_user_today');
    expect(indexNames).toContain('idx_action_items_user');

    const tableNames = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
      .map(r => r.name);
    expect(tableNames).toContain('action_items');

    expect(db.prepare('SELECT COUNT(*) AS count FROM playlist_videos').get()).toEqual({ count: 1 });
    expect(db.prepare('SELECT COUNT(*) AS count FROM video_notes').get()).toEqual({ count: 1 });
    expect(db.prepare('SELECT user_id, title, status FROM videos WHERE id = 1').get()).toEqual({
      user_id: 1,
      title: 'Video',
      status: 'watching',
    });

    db.close();
  });

  it('assigns legacy rows to the existing user instead of hard-coding user id 1', () => {
    const db = new Database(':memory:');

    db.exec(`
      CREATE TABLE users (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        username      TEXT    NOT NULL UNIQUE,
        password_hash TEXT    NOT NULL,
        created_at    TEXT    DEFAULT (datetime('now', 'localtime'))
      );
      CREATE TABLE videos (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        youtube_id  TEXT    NOT NULL UNIQUE,
        title       TEXT    NOT NULL,
        status      TEXT    DEFAULT 'unwatched',
        created_at  TEXT    DEFAULT (datetime('now', 'localtime')),
        updated_at  TEXT    DEFAULT (datetime('now', 'localtime'))
      );
      CREATE TABLE playlists (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        name        TEXT    NOT NULL,
        created_at  TEXT    DEFAULT (datetime('now', 'localtime'))
      );

      INSERT INTO users (id, username, password_hash) VALUES (2, 'bob', 'hash');
      INSERT INTO videos (id, youtube_id, title) VALUES (1, 'def12345678', 'Video 2');
      INSERT INTO playlists (id, name) VALUES (1, 'List 2');
    `);

    runMigrations(db);

    expect(db.prepare('SELECT user_id FROM videos WHERE id = 1').get()).toEqual({ user_id: 2 });
    expect(db.prepare('SELECT user_id FROM playlists WHERE id = 1').get()).toEqual({ user_id: 2 });

    db.close();
  });

  it('adds ghost dismissal state to an existing multi-user database', () => {
    const db = new Database(':memory:');
    db.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT
      );
      CREATE TABLE videos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        youtube_id TEXT NOT NULL,
        title TEXT NOT NULL,
        status TEXT DEFAULT 'unwatched'
      );
      INSERT INTO users (id, username, password_hash) VALUES (1, 'alice', 'hash');
      INSERT INTO videos (id, user_id, youtube_id, title) VALUES (1, 1, 'legacyghost', 'Legacy');
    `);

    runMigrations(db);

    expect(columnNames(db, 'videos')).toContain('ghost_dismissed_at');
    expect(db.prepare('SELECT ghost_dismissed_at FROM videos WHERE id = 1').get())
      .toEqual({ ghost_dismissed_at: '' });
    db.close();
  });

  it('does not hide unexpected migration failures', () => {
    const db = new Database(':memory:');
    db.exec('CREATE VIEW videos AS SELECT 1 AS id');

    expect(() => runMigrations(db)).toThrow();
    db.close();
  });

  it('rewrites http thumbnail URLs to https and leaves https/empty ones untouched', () => {
    const db = new Database(':memory:');
    db.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT
      );
      CREATE TABLE videos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        youtube_id TEXT NOT NULL,
        title TEXT NOT NULL,
        thumbnail TEXT DEFAULT '',
        status TEXT DEFAULT 'unwatched'
      );
      INSERT INTO users (id, username, password_hash) VALUES (1, 'alice', 'hash');
      INSERT INTO videos (id, user_id, youtube_id, title, thumbnail) VALUES
        (1, 1, 'aaa11111111', 'http one',  'http://img.youtube.com/vi/aaa11111111/mqdefault.jpg'),
        (2, 1, 'bbb22222222', 'https one', 'https://img.youtube.com/vi/bbb22222222/mqdefault.jpg'),
        (3, 1, 'ccc33333333', 'empty',     '');
    `);

    runMigrations(db);

    const rows = db.prepare('SELECT id, thumbnail FROM videos ORDER BY id').all() as
      { id: number; thumbnail: string }[];
    expect(rows[0].thumbnail).toBe('https://img.youtube.com/vi/aaa11111111/mqdefault.jpg');
    expect(rows[1].thumbnail).toBe('https://img.youtube.com/vi/bbb22222222/mqdefault.jpg');
    expect(rows[2].thumbnail).toBe('');
    db.close();
  });
});
