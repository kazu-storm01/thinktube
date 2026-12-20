import type Database from 'better-sqlite3';

type ColumnInfo = { name: string; notnull?: number };

export function runMigrations(db: Database.Database): void {
  addColumns(db);
  migratePasswordHashNullable(db);
  migrateMultiUser(db);
  ensureUserIndexes(db);
  normalizeThumbnailUrls(db);
}

// 過去に http:// で保存されたサムネURLは、HTTPS配信時に混在コンテンツとして
// ブラウザにブロックされ画像が割れる。対象はいずれも https 対応の画像CDNなので、
// 先頭の http:// を https:// に書き換える（http://=7文字、substr(col,8)で残りを取る）。
// 既に https のものは対象外なので毎起動で実行しても安全（冪等）。
function normalizeThumbnailUrls(db: Database.Database): void {
  const tryRun = (sql: string) => {
    try {
      db.exec(sql);
    } catch {
      // 対象テーブル/カラムが存在しない環境では無視する
    }
  };
  tryRun("UPDATE videos SET thumbnail = 'https://' || substr(thumbnail, 8) WHERE thumbnail LIKE 'http://%'");
  tryRun("UPDATE channel_subscriptions SET thumbnail = 'https://' || substr(thumbnail, 8) WHERE thumbnail LIKE 'http://%'");
  tryRun("UPDATE youtube_playlists SET channel_thumbnail = 'https://' || substr(channel_thumbnail, 8) WHERE channel_thumbnail LIKE 'http://%'");
}

function tableExists(db: Database.Database, table: string): boolean {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table);
  return Boolean(row);
}

function getColumns(db: Database.Database, table: string): Set<string> {
  if (!tableExists(db, table)) return new Set();
  return new Set((db.pragma(`table_info(${table})`) as ColumnInfo[]).map(c => c.name));
}

function valueExpr(columns: Set<string>, column: string, fallback: string): string {
  return columns.has(column) ? `COALESCE(${column}, ${fallback})` : fallback;
}

function getLegacyOwnerId(db: Database.Database): number {
  const row = db
    .prepare('SELECT id FROM users ORDER BY id ASC LIMIT 1')
    .get() as { id: number } | undefined;
  return row?.id ?? 1;
}

function runWithForeignKeysDisabled(db: Database.Database, fn: () => void): void {
  const row = db.pragma('foreign_keys') as { foreign_keys: number }[];
  const wasEnabled = row[0]?.foreign_keys === 1;

  if (wasEnabled) db.pragma('foreign_keys = OFF');
  try {
    db.transaction(fn)();
  } finally {
    if (wasEnabled) db.pragma('foreign_keys = ON');
  }
}

function addColumns(db: Database.Database): void {
  const tryExec = (sql: string) => {
    try {
      db.exec(sql);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : '';
      if (/duplicate column name/i.test(message)) return;
      throw error;
    }
  };

  tryExec('ALTER TABLE videos ADD COLUMN play_count INTEGER DEFAULT 0');
  tryExec('ALTER TABLE videos ADD COLUMN today_flag INTEGER DEFAULT 0');
  tryExec("ALTER TABLE videos ADD COLUMN today_date TEXT DEFAULT ''");
  tryExec('ALTER TABLE videos ADD COLUMN today_position INTEGER DEFAULT 0');
  tryExec('ALTER TABLE videos ADD COLUMN last_position_seconds INTEGER DEFAULT 0');

  tryExec(`
    CREATE TABLE IF NOT EXISTS video_notes (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      video_id          INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
      timestamp_seconds INTEGER NOT NULL DEFAULT 0,
      content           TEXT    NOT NULL,
      created_at        TEXT    DEFAULT (datetime('now', 'localtime'))
    )
  `);

  tryExec("ALTER TABLE videos ADD COLUMN channel_name TEXT DEFAULT ''");
  tryExec("ALTER TABLE videos ADD COLUMN summary TEXT DEFAULT ''");
  tryExec("ALTER TABLE videos ADD COLUMN summary_generated_at TEXT DEFAULT ''");
  tryExec("ALTER TABLE videos ADD COLUMN summary_length TEXT DEFAULT ''");

  tryExec('ALTER TABLE users ADD COLUMN google_id TEXT');
  tryExec('ALTER TABLE users ADD COLUMN email TEXT');
  tryExec("ALTER TABLE users ADD COLUMN display_name TEXT DEFAULT ''");
  tryExec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_id ON users(google_id) WHERE google_id IS NOT NULL");

  tryExec("ALTER TABLE videos ADD COLUMN last_recalled_at TEXT DEFAULT ''");
  // channel_subscriptions が無い素のDB（テスト等）では db.ts が最新スキーマで作るので何もしない
  if (tableExists(db, 'channel_subscriptions')) {
    tryExec("ALTER TABLE channel_subscriptions ADD COLUMN favorite INTEGER DEFAULT 0");
  }
  tryExec("ALTER TABLE videos ADD COLUMN review_interval_days INTEGER DEFAULT 0");
  tryExec("ALTER TABLE videos ADD COLUMN next_review_at TEXT DEFAULT ''");
  // 旧・固定7日ルールからの移行: 再接触済みの動画は従来の期日（最終接触+7日）を
  // 引き継ぐ。移行後は next_review_at が埋まるため再実行しても対象なし（冪等）
  tryExec(`UPDATE videos SET review_interval_days = 7,
           next_review_at = date(last_recalled_at, '+7 days')
           WHERE COALESCE(next_review_at, '') = '' AND COALESCE(last_recalled_at, '') != ''`);
  tryExec("ALTER TABLE videos ADD COLUMN ghost_dismissed_at TEXT DEFAULT ''");

  // 栞/メモの重複防止（同一動画・同一秒・同一本文は1件まで）。
  // 既存DBに重複があると作成に失敗するため tryExec で安全にスキップする
  tryExec("CREATE UNIQUE INDEX IF NOT EXISTS idx_video_notes_unique ON video_notes(video_id, timestamp_seconds, content)");

  // AI応答キャッシュ（クイズ・ラジオ台本など）。動画/キューの内容は不変なので実質永続。
  // kind='quiz' は youtube_id + variant(難易度:問数:品質)、kind='radio' は youtube_id='' + variant(キュー署名)。
  tryExec(`
    CREATE TABLE IF NOT EXISTS ai_cache (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL,
      youtube_id  TEXT    NOT NULL DEFAULT '',
      kind        TEXT    NOT NULL,
      variant     TEXT    NOT NULL,
      content     TEXT    NOT NULL,
      created_at  TEXT    NOT NULL DEFAULT (datetime('now', 'localtime'))
    )
  `);
  tryExec("CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_cache_unique ON ai_cache(user_id, youtube_id, kind, variant)");

  // AI先読み生成（動画登録時に裏で要約/クイズ等を温める）の日次予算カウンタ。
  // daily_usage は db.ts が作るため通常は存在するが、素のDB（テスト等）では無いので確認する
  if (tableExists(db, 'daily_usage')) {
    tryExec('ALTER TABLE daily_usage ADD COLUMN precompute_count INTEGER DEFAULT 0');
  }

  // 実践アクション: ビジネス動画から抽出した「明日から使える行動」。
  // status: 'todo'（未実践）/ 'done'（実践した）/ 'skip'（今回は不要）。
  // 数日後の「実践フォローアップ」導線で todo を再浮上させる。
  tryExec(`
    CREATE TABLE IF NOT EXISTS action_items (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL,
      video_id    INTEGER NOT NULL,
      text        TEXT    NOT NULL,
      status      TEXT    NOT NULL DEFAULT 'todo',
      created_at  TEXT    NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at  TEXT    NOT NULL DEFAULT (datetime('now', 'localtime'))
    )
  `);
  tryExec("CREATE INDEX IF NOT EXISTS idx_action_items_user ON action_items(user_id, video_id)");
  tryExec("CREATE INDEX IF NOT EXISTS idx_action_items_status ON action_items(user_id, status)");
}

function ensureUserIndexes(db: Database.Database): void {
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_id ON users(google_id) WHERE google_id IS NOT NULL");
  // /dashboard は videos を user_id 単独や (user_id, today_date) で何度も絞り込む。
  // user_id 索引が無いとフルスキャンになり、動画増加で全画面が線形に遅くなるため索引を張る。
  // user_id 列は migrateMultiUser 後に存在が保証されるので、ここ（その後）で作成する。
  db.exec("CREATE INDEX IF NOT EXISTS idx_videos_user ON videos(user_id)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_videos_user_today ON videos(user_id, today_date)");
}

function migratePasswordHashNullable(db: Database.Database): void {
  const col = (db.pragma('table_info(users)') as ColumnInfo[])
    .find(c => c.name === 'password_hash');
  if (!col || !col.notnull) return;

  runWithForeignKeysDisabled(db, () => {
    db.exec(`
      CREATE TABLE users_new (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        username      TEXT    NOT NULL UNIQUE,
        display_name  TEXT    DEFAULT '',
        password_hash TEXT,
        google_id     TEXT,
        email         TEXT,
        created_at    TEXT    DEFAULT (datetime('now', 'localtime'))
      );
      INSERT INTO users_new (id, username, display_name, password_hash, google_id, email, created_at)
        SELECT id, username, COALESCE(display_name, ''), password_hash, google_id, email, created_at FROM users;
      DROP TABLE users;
      ALTER TABLE users_new RENAME TO users;
    `);
  });
}

function migrateMultiUser(db: Database.Database): void {
  const videoColumns = getColumns(db, 'videos');
  const needsVideos = videoColumns.size > 0 && !videoColumns.has('user_id');
  const needsPlaylists = tableExists(db, 'playlists') && !getColumns(db, 'playlists').has('user_id');
  const needsQueue = tableExists(db, 'queue') && !getColumns(db, 'queue').has('user_id');
  const needsYoutubePlaylists =
    tableExists(db, 'youtube_playlists') && !getColumns(db, 'youtube_playlists').has('user_id');

  if (!needsVideos && !needsPlaylists && !needsQueue && !needsYoutubePlaylists) return;

  const legacyOwnerId = getLegacyOwnerId(db);
  runWithForeignKeysDisabled(db, () => {
    if (needsVideos) migrateVideosToUser(db, videoColumns, legacyOwnerId);
    if (needsPlaylists) migratePlaylistsToUser(db, legacyOwnerId);
    if (needsQueue) migrateQueueToUser(db, legacyOwnerId);
    if (needsYoutubePlaylists) migrateYoutubePlaylistsToUser(db, legacyOwnerId);
  });
}

function migrateVideosToUser(db: Database.Database, columns: Set<string>, legacyOwnerId: number): void {
  db.exec(`
    CREATE TABLE videos_new (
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
      ghost_dismissed_at    TEXT    DEFAULT '',
      created_at            TEXT    DEFAULT (datetime('now', 'localtime')),
      updated_at            TEXT    DEFAULT (datetime('now', 'localtime')),
      UNIQUE(user_id, youtube_id)
    );
    INSERT INTO videos_new (
      id, user_id, youtube_id, title, thumbnail, category, tags, status, memo,
      channel_name, play_count, today_flag, today_date, today_position,
      last_position_seconds, summary, summary_generated_at, summary_length,
      last_recalled_at, ghost_dismissed_at, created_at, updated_at
    )
    SELECT
      id,
      ${legacyOwnerId},
      youtube_id,
      title,
      ${valueExpr(columns, 'thumbnail', "''")},
      ${valueExpr(columns, 'category', "''")},
      ${valueExpr(columns, 'tags', "''")},
      ${valueExpr(columns, 'status', "'unwatched'")},
      ${valueExpr(columns, 'memo', "''")},
      ${valueExpr(columns, 'channel_name', "''")},
      ${valueExpr(columns, 'play_count', '0')},
      ${valueExpr(columns, 'today_flag', '0')},
      ${valueExpr(columns, 'today_date', "''")},
      ${valueExpr(columns, 'today_position', '0')},
      ${valueExpr(columns, 'last_position_seconds', '0')},
      ${valueExpr(columns, 'summary', "''")},
      ${valueExpr(columns, 'summary_generated_at', "''")},
      ${valueExpr(columns, 'summary_length', "''")},
      ${valueExpr(columns, 'last_recalled_at', "''")},
      ${valueExpr(columns, 'ghost_dismissed_at', "''")},
      ${valueExpr(columns, 'created_at', "datetime('now', 'localtime')")},
      ${valueExpr(columns, 'updated_at', "datetime('now', 'localtime')")}
    FROM videos;
    DROP TABLE videos;
    ALTER TABLE videos_new RENAME TO videos;
  `);
}

function migratePlaylistsToUser(db: Database.Database, legacyOwnerId: number): void {
  const columns = getColumns(db, 'playlists');
  db.exec(`
    CREATE TABLE playlists_new (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL DEFAULT 1,
      name        TEXT    NOT NULL,
      description TEXT    DEFAULT '',
      created_at  TEXT    DEFAULT (datetime('now', 'localtime'))
    );
    INSERT INTO playlists_new (id, user_id, name, description, created_at)
    SELECT
      id,
      ${legacyOwnerId},
      name,
      ${valueExpr(columns, 'description', "''")},
      ${valueExpr(columns, 'created_at', "datetime('now', 'localtime')")}
    FROM playlists;
    DROP TABLE playlists;
    ALTER TABLE playlists_new RENAME TO playlists;
  `);
}

function migrateQueueToUser(db: Database.Database, legacyOwnerId: number): void {
  const columns = getColumns(db, 'queue');
  db.exec(`
    CREATE TABLE queue_new (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id   INTEGER NOT NULL DEFAULT 1,
      video_id  INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
      position  INTEGER NOT NULL DEFAULT 0,
      added_at  TEXT    DEFAULT (datetime('now', 'localtime')),
      UNIQUE(user_id, video_id)
    );
    INSERT INTO queue_new (id, user_id, video_id, position, added_at)
    SELECT
      id,
      ${legacyOwnerId},
      video_id,
      ${valueExpr(columns, 'position', '0')},
      ${valueExpr(columns, 'added_at', "datetime('now', 'localtime')")}
    FROM queue;
    DROP TABLE queue;
    ALTER TABLE queue_new RENAME TO queue;
  `);
}

function migrateYoutubePlaylistsToUser(db: Database.Database, legacyOwnerId: number): void {
  const columns = getColumns(db, 'youtube_playlists');
  db.exec(`
    CREATE TABLE youtube_playlists_new (
      id                   INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id              INTEGER NOT NULL DEFAULT 1,
      youtube_playlist_id  TEXT    NOT NULL,
      title                TEXT    NOT NULL,
      channel_name         TEXT    NOT NULL,
      channel_thumbnail    TEXT    DEFAULT '',
      video_count          INTEGER DEFAULT 0,
      memo                 TEXT    DEFAULT '',
      created_at           TEXT    DEFAULT (datetime('now', 'localtime')),
      UNIQUE(user_id, youtube_playlist_id)
    );
    INSERT INTO youtube_playlists_new (
      id, user_id, youtube_playlist_id, title, channel_name,
      channel_thumbnail, video_count, memo, created_at
    )
    SELECT
      id,
      ${legacyOwnerId},
      youtube_playlist_id,
      title,
      channel_name,
      ${valueExpr(columns, 'channel_thumbnail', "''")},
      ${valueExpr(columns, 'video_count', '0')},
      ${valueExpr(columns, 'memo', "''")},
      ${valueExpr(columns, 'created_at', "datetime('now', 'localtime')")}
    FROM youtube_playlists;
    DROP TABLE youtube_playlists;
    ALTER TABLE youtube_playlists_new RENAME TO youtube_playlists;
  `);
}
