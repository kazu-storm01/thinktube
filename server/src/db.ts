import Database from 'better-sqlite3';
import path from 'path';
import { runMigrations } from './migrations';

const dbPath =
  process.env.DB_PATH
    ? process.env.DB_PATH
    : process.env.NODE_ENV === 'production'
    ? process.env.DB_PATH ?? '/data/videos.db'
    : path.join(__dirname, '../../videos.db');

const db = new Database(dbPath);

// WAL モードで並行性を向上
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ── テーブル定義（最新スキーマ） ────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT    NOT NULL UNIQUE,
    display_name  TEXT    DEFAULT '',
    password_hash TEXT,
    google_id     TEXT    UNIQUE,
    email         TEXT,
    created_at    TEXT    DEFAULT (datetime('now', 'localtime'))
  );
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS videos (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id               INTEGER NOT NULL DEFAULT 1,
    youtube_id            TEXT    NOT NULL,
    title                 TEXT    NOT NULL,
    thumbnail             TEXT    DEFAULT '',
    category              TEXT    DEFAULT '',
    tags                  TEXT    DEFAULT '',
    status                TEXT    DEFAULT 'unwatched'
                          CHECK(status IN ('unwatched', 'watching', 'watched')),
    memo                  TEXT    DEFAULT '',
    channel_name          TEXT    DEFAULT '',
    play_count            INTEGER DEFAULT 0,
    today_flag            INTEGER DEFAULT 0,
    today_date            TEXT    DEFAULT '',
    today_position        INTEGER DEFAULT 0,
    last_position_seconds INTEGER DEFAULT 0,
    summary               TEXT    DEFAULT '',
    summary_generated_at  TEXT    DEFAULT '',
    summary_length        TEXT    DEFAULT '',
    last_recalled_at      TEXT    DEFAULT '',
    review_interval_days  INTEGER DEFAULT 0,
    next_review_at        TEXT    DEFAULT '',
    ghost_dismissed_at    TEXT    DEFAULT '',
    created_at            TEXT    DEFAULT (datetime('now', 'localtime')),
    updated_at            TEXT    DEFAULT (datetime('now', 'localtime')),
    UNIQUE(user_id, youtube_id)
  );

  CREATE TABLE IF NOT EXISTS playlists (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL DEFAULT 1,
    name        TEXT    NOT NULL,
    description TEXT    DEFAULT '',
    created_at  TEXT    DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS playlist_videos (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    video_id    INTEGER NOT NULL REFERENCES videos(id)    ON DELETE CASCADE,
    position    INTEGER NOT NULL DEFAULT 0,
    UNIQUE(playlist_id, video_id)
  );

  CREATE TABLE IF NOT EXISTS video_notes (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id          INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    timestamp_seconds INTEGER NOT NULL DEFAULT 0,
    content           TEXT    NOT NULL,
    created_at        TEXT    DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS refresh_tokens (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL,
    token      TEXT    NOT NULL UNIQUE,
    expires_at TEXT    NOT NULL,
    created_at TEXT    DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS daily_usage (
    user_id   INTEGER NOT NULL,
    date      TEXT    NOT NULL,
    ask_count INTEGER NOT NULL DEFAULT 0,
    tts_count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, date)
  );

  CREATE TABLE IF NOT EXISTS channel_subscriptions (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id             INTEGER NOT NULL,
    channel_id          TEXT    NOT NULL,
    title               TEXT    NOT NULL,
    thumbnail           TEXT    DEFAULT '',
    uploads_playlist_id TEXT    NOT NULL,
    favorite            INTEGER DEFAULT 0,
    created_at          TEXT    DEFAULT (datetime('now', 'localtime')),
    UNIQUE(user_id, channel_id)
  );

  CREATE TABLE IF NOT EXISTS recall_events (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id       INTEGER NOT NULL,
    video_id      INTEGER NOT NULL,
    correct_count INTEGER,
    total_count   INTEGER,
    passed        INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT    DEFAULT (datetime('now', 'localtime'))
  );

  CREATE INDEX IF NOT EXISTS idx_recall_events_video ON recall_events(user_id, video_id, id);
`);

// ── 旧スキーマからのマイグレーション ────────────────────────────────────
runMigrations(db);

export default db;
