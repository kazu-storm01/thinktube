import { Router, Request, Response } from 'express';
import { z } from 'zod';
import db from '../db';
import { isSqliteError } from '../utils/errors';
import { authenticateJWT } from '../middleware/auth';
import { parseRequest, parseTags, positiveIntSchema, sendValidationError } from '../utils/validation';
import { schedulePrecompute } from '../utils/precompute';
import { applyRecall } from '../utils/reviewSchedule';

/** ダッシュボード「続きから」欄の最大件数（`updated_at` が新しい順） */
const CONTINUE_WATCHING_LIMIT = 10;

/** 「復習」欄の最大件数（期日は間隔反復 utils/reviewSchedule.ts が videos.next_review_at で管理） */
const REVIEW_LIMIT = 10;


const router = Router();

const MAX_VIDEO_TITLE_LENGTH = 500;
const MAX_THUMBNAIL_LENGTH = 1000;
const MAX_CATEGORY_LENGTH = 100;
const MAX_TAGS_LENGTH = 1000;
const MAX_MEMO_LENGTH = 5000;
const MAX_CHANNEL_NAME_LENGTH = 200;
const MAX_NOTE_LENGTH = 5000;
const MAX_BULK_IDS = 200;

const videoIdParamsSchema = z.object({
  id: positiveIntSchema,
});

const videoNoteParamsSchema = z.object({
  id: positiveIntSchema,
  noteId: positiveIntSchema,
});

const createVideoSchema = z.object({
  youtube_id: z.string().trim().min(1, 'youtube_id と title は必須です'),
  title: z.string().trim().min(1, 'youtube_id と title は必須です').max(MAX_VIDEO_TITLE_LENGTH),
  thumbnail: z.string().trim().max(MAX_THUMBNAIL_LENGTH).optional(),
  category: z.string().trim().max(MAX_CATEGORY_LENGTH).optional(),
  tags: z.string().trim().max(MAX_TAGS_LENGTH).optional(),
  status: z.enum(['unwatched', 'watching', 'watched']).optional(),
  memo: z.string().max(MAX_MEMO_LENGTH).optional(),
  channel_name: z.string().trim().max(MAX_CHANNEL_NAME_LENGTH).optional(),
});

const updateVideoSchema = z.object({
  title: z.string().trim().min(1, 'title は必須です').max(MAX_VIDEO_TITLE_LENGTH),
  category: z.string().trim().max(MAX_CATEGORY_LENGTH).optional(),
  tags: z.string().trim().max(MAX_TAGS_LENGTH).optional(),
  status: z.enum(['unwatched', 'watching', 'watched']),
  memo: z.string().max(MAX_MEMO_LENGTH).optional(),
});

const savePositionSchema = z.object({
  seconds: z.number().finite().min(0, 'seconds は0以上の数値が必要です'),
});

const setTodaySchema = z.object({
  enabled: z.boolean(),
});

const createNoteSchema = z.object({
  timestamp_seconds: z.number().finite().min(0, 'timestamp_seconds は0以上の数値が必要です').optional(),
  content: z.string().trim().min(1, '内容が必要です').max(MAX_NOTE_LENGTH),
});

// 全ルートに認証ミドルウェアを適用
router.use(authenticateJWT);

// 登録済みYouTube IDの一覧（/:id より前に定義必須）
router.get('/youtube-ids', (req: Request, res: Response) => {
  const rows = db
    .prepare('SELECT youtube_id FROM videos WHERE user_id = ?')
    .all(req.user!.id) as { youtube_id: string }[];
  res.json(rows.map(r => r.youtube_id));
});

// 全タグ一覧（/:id より前に定義必須）
router.get('/tags', (req: Request, res: Response) => {
  const rows = db
    .prepare("SELECT tags FROM videos WHERE user_id = ? AND tags != ''")
    .all(req.user!.id) as { tags: string }[];
  const tagSet = new Set<string>();
  rows.forEach(r => parseTags(r.tags).forEach(t => tagSet.add(t)));
  res.json([...tagSet].sort());
});

// ダッシュボード（一括取得）— reloadAll() の5 API呼び出しを1回に統合
router.get('/dashboard', (req: Request, res: Response) => {
  const userId = req.user!.id;

  // フィルター付き動画一覧。検索はタイトル・チャンネル・カテゴリ・タグ・メモ・要約を横断
  const { status, search } = req.query;
  let query = 'SELECT * FROM videos WHERE user_id = ?';
  const params: unknown[] = [userId];
  if (status) { query += ' AND status = ?'; params.push(status as string); }
  if (search) {
    query += ' AND (title LIKE ? OR channel_name LIKE ? OR category LIKE ? OR tags LIKE ? OR memo LIKE ? OR summary LIKE ?)';
    const keyword = `%${search}%`;
    params.push(keyword, keyword, keyword, keyword, keyword, keyword);
  }
  query += ' ORDER BY created_at DESC';
  const videos = db.prepare(query).all(...params);

  // 今日のキュー（キューに入れた順）
  const today = db.prepare("SELECT * FROM videos WHERE user_id = ? AND today_date = date('now', 'localtime') ORDER BY today_position ASC, created_at DESC")
    .all(userId);

  // 昨日以前のキューの未消化分（繰り越しバナー用）
  const leftoverRow = db.prepare(`
    SELECT COUNT(*) AS cnt FROM videos
    WHERE user_id = ? AND today_date != '' AND today_date < date('now', 'localtime') AND status != 'watched'
  `).get(userId) as { cnt: number };

  // 続きから再生（再生位置あり・更新が新しい順で上限件数）
  const continueWatching = db
    .prepare(
      'SELECT * FROM videos WHERE user_id = ? AND last_position_seconds > 0 ORDER BY updated_at DESC LIMIT ?',
    )
    .all(userId, CONTINUE_WATCHING_LIMIT);

  // 復習: 間隔反復の期日（next_review_at）が来た視聴済み動画。再接触に成功すると
  // 期日が先送りされて自然に外れ、失敗すると翌日また現れる。期日が空
  // （未再接触の旧データ）は洪水を避けて除外。前回のクイズ成績を1件添える。
  const reviewVideos = db
    .prepare(`SELECT v.*, re.correct_count AS last_correct_count, re.total_count AS last_total_count
              FROM videos v
              LEFT JOIN recall_events re ON re.id = (
                SELECT id FROM recall_events
                WHERE user_id = v.user_id AND video_id = v.id AND total_count IS NOT NULL
                ORDER BY id DESC LIMIT 1
              )
              WHERE v.user_id = ? AND v.status = 'watched'
                AND COALESCE(v.next_review_at, '') != ''
                AND date(v.next_review_at) <= date('now', 'localtime')
              ORDER BY date(v.next_review_at) ASC, v.last_recalled_at ASC
              LIMIT ?`)
    .all(userId, REVIEW_LIMIT);

  // 学習統計
  const statsRow = db.prepare(`
    SELECT
      COUNT(*) AS totalVideos,
      SUM(CASE WHEN status = 'watched' THEN 1 ELSE 0 END) AS watchedCount,
      SUM(CASE WHEN status = 'watching' THEN 1 ELSE 0 END) AS watchingCount,
      SUM(CASE WHEN status = 'unwatched' THEN 1 ELSE 0 END) AS unwatchedCount,
      SUM(CASE WHEN status = 'watched'
               AND updated_at >= date('now', '-6 days', 'localtime') THEN 1 ELSE 0 END) AS thisWeekWatched
    FROM videos WHERE user_id = ?
  `).get(userId) as {
    totalVideos: number;
    watchedCount: number;
    watchingCount: number;
    unwatchedCount: number;
    thisWeekWatched: number;
  };

  // ストリーク計算: 再生済み動画の updated_at から連続学習日数を算出
  const activityDays = db.prepare(`
    SELECT DISTINCT date(updated_at, 'localtime') AS day
    FROM videos
    WHERE user_id = ? AND play_count > 0
    ORDER BY day DESC
    LIMIT 365
  `).all(userId) as { day: string }[];

  let streak = 0;
  const todayStr = new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD
  for (let i = 0; i < activityDays.length; i++) {
    const expected = new Date(todayStr);
    expected.setDate(expected.getDate() - i);
    const expectedStr = expected.toLocaleDateString('sv-SE');
    if (activityDays[i].day === expectedStr) {
      streak++;
    } else {
      // 今日まだ未活動なら昨日からカウント開始
      if (i === 0 && activityDays[0].day !== todayStr) continue;
      break;
    }
  }

  // 学習カレンダー（ヒートマップ）用の日別活動数。streak と同じ基準（再生済み×updated_at）。
  const heatmap = db.prepare(`
    SELECT date(updated_at, 'localtime') AS day, COUNT(*) AS count
    FROM videos
    WHERE user_id = ? AND play_count > 0
      AND date(updated_at, 'localtime') >= date('now', '-83 days', 'localtime')
    GROUP BY day
  `).all(userId) as { day: string; count: number }[];

  const stats = {
    totalVideos: statsRow.totalVideos ?? 0,
    watchedCount: statsRow.watchedCount ?? 0,
    watchingCount: statsRow.watchingCount ?? 0,
    unwatchedCount: statsRow.unwatchedCount ?? 0,
    thisWeekWatched: statsRow.thisWeekWatched ?? 0,
    streak,
    heatmap,
  };

  res.json({ videos, today, continueWatching, reviewVideos, stats, leftoverCount: leftoverRow.cnt });
});

// 積ん読の亡霊: 長期間 unwatched のまま放置された動画（/:id より前に定義必須）
// GET /api/videos/ghosts
const GHOST_STALE_DAYS = 30;
router.get('/ghosts', (req: Request, res: Response) => {
  const ghosts = db
    .prepare(`SELECT * FROM videos
              WHERE user_id = ? AND status = 'unwatched'
                AND COALESCE(ghost_dismissed_at, '') = ''
                AND created_at <= datetime('now', 'localtime', ?)
              ORDER BY created_at ASC
              LIMIT 10`)
    .all(req.user!.id, `-${GHOST_STALE_DAYS} days`);
  res.json(ghosts);
});

// 亡霊表示から恒久的に除外する。動画本体は削除しない。
router.put('/:id/ghost-dismiss', (req: Request, res: Response) => {
  let params: z.infer<typeof videoIdParamsSchema>;
  try {
    params = parseRequest(videoIdParamsSchema, req.params);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) return;
    throw error;
  }

  const result = db.prepare(`
    UPDATE videos
    SET ghost_dismissed_at = CASE
      WHEN COALESCE(ghost_dismissed_at, '') = '' THEN datetime('now', 'localtime')
      ELSE ghost_dismissed_at
    END
    WHERE id = ? AND user_id = ?
      AND status = 'unwatched'
      AND created_at <= datetime('now', 'localtime', ?)
  `).run(params.id, req.user!.id, `-${GHOST_STALE_DAYS} days`);
  if (result.changes === 0) return res.status(404).json({ error: 'Not found' });
  res.json({ success: true });
});

// 関連動画サジェスト（/:id より前に定義必須）
router.get('/:id/suggestions', (req: Request, res: Response) => {
  let params: z.infer<typeof videoIdParamsSchema>;
  try {
    params = parseRequest(videoIdParamsSchema, req.params);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) return;
    throw error;
  }

  const { id } = params;
  const userId = req.user!.id;

  const source = db.prepare('SELECT * FROM videos WHERE id = ? AND user_id = ?')
    .get(id, userId) as { category: string; tags: string } | undefined;
  if (!source) return res.status(404).json({ error: 'Not found' });

  // 同カテゴリ or 共通タグの未視聴・視聴中動画を最大3件返す（自身は除く）
  const sourceTags = parseTags(source.tags);

  type VideoRow = { id: number; youtube_id: string; title: string; thumbnail: string; category: string; tags: string; status: string; memo: string; channel_name: string; play_count: number; last_position_seconds: number; today_date: string; created_at: string; updated_at: string };
  // 候補は新しい未視聴・視聴中から最大200件に絞る（全件をJSに載せて毎回スコアリングする
  // のを避ける）。提案は最大3件のヒューリスティックで、古い積ん読は実質候補にならないため
  // 直近200件で十分。idx_videos_user 索引と併せて走査も軽くなる。
  const candidates = db
    .prepare("SELECT * FROM videos WHERE user_id = ? AND id != ? AND status != 'watched' ORDER BY created_at DESC LIMIT 200")
    .all(userId, id) as VideoRow[];

  const scored = candidates.map(v => {
    let score = 0;
    if (source.category && v.category === source.category) score += 2;
    if (sourceTags.length > 0) {
      const vTags = parseTags(v.tags);
      const matches = sourceTags.filter(t => vTags.includes(t)).length;
      score += matches;
    }
    return { v, score };
  });

  const suggestions = scored
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(({ v }) => v);

  // 関連なければ未視聴動画からランダムに
  if (suggestions.length < 3) {
    const fallbacks = (candidates as VideoRow[])
      .filter(v => !suggestions.find(s => s.id === v.id))
      .slice(0, 3 - suggestions.length);
    suggestions.push(...fallbacks);
  }

  res.json(suggestions);
});

// 一覧取得
router.get('/', (req: Request, res: Response) => {
  const { status, category, search, today, sort } = req.query;
  let query = 'SELECT * FROM videos WHERE user_id = ?';
  const params: unknown[] = [req.user!.id];

  if (status) {
    query += ' AND status = ?';
    params.push(status as string);
  }
  if (category) {
    query += ' AND category = ?';
    params.push(category as string);
  }
  if (search) {
    query += ' AND (title LIKE ? OR tags LIKE ? OR memo LIKE ? OR summary LIKE ?)';
    const keyword = `%${search}%`;
    params.push(keyword, keyword, keyword, keyword);
  }
  if (today === 'true') {
    query += " AND today_date = date('now', 'localtime')";
  }

  if (sort === 'play_count') {
    query += ' ORDER BY play_count DESC, created_at DESC';
  } else if (today === 'true') {
    query += ' ORDER BY today_position ASC, created_at DESC';
  } else {
    query += ' ORDER BY created_at DESC';
  }
  const videos = db.prepare(query).all(...params);
  res.json(videos);
});

// 1件取得
router.get('/:id', (req: Request, res: Response) => {
  let params: z.infer<typeof videoIdParamsSchema>;
  try {
    params = parseRequest(videoIdParamsSchema, req.params);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }

  const { id } = params;
  const video = db
    .prepare('SELECT * FROM videos WHERE id = ? AND user_id = ?')
    .get(id, req.user!.id);
  if (!video) return res.status(404).json({ error: 'Not found' });
  res.json(video);
});

// 登録
router.post('/', (req: Request, res: Response) => {
  let parsedBody: z.infer<typeof createVideoSchema>;
  try {
    parsedBody = parseRequest(createVideoSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }

  const { youtube_id, title, thumbnail, category, tags, status, memo, channel_name } = parsedBody;
  try {
    const result = db
      .prepare(`
        INSERT INTO videos (user_id, youtube_id, title, thumbnail, category, tags, status, memo, channel_name)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        req.user!.id,
        youtube_id,
        title,
        thumbnail || '',
        category || '',
        tags || '',
        status || 'unwatched',
        memo || '',
        channel_name || ''
      );
    const video = db.prepare('SELECT * FROM videos WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json(video);
    // 登録した瞬間に裏でAIコンテンツ（要約/クイズ/カード/アクション）を温める。
    // ユーザーがAI学習を開く頃には生成済み＝待ち時間ゼロで表示される
    schedulePrecompute({
      userId: req.user!.id,
      youtubeId: youtube_id,
      videoTitle: title,
      videoChannel: channel_name || undefined,
    });
  } catch (e: unknown) {
    if (isSqliteError(e) && e.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({ error: 'この動画はすでに登録されています' });
    }
    // eslint-disable-next-line no-console
    console.error('video create failed:', e);
    res.status(500).json({ error: '動画の登録に失敗しました' });
  }
});

// 更新（所有確認を先に行い、SQLite の「値未変更で changes=0」でも 200 を維持）
router.put('/:id', (req: Request, res: Response) => {
  let params: z.infer<typeof videoIdParamsSchema>;
  let parsedBody: z.infer<typeof updateVideoSchema>;
  try {
    params = parseRequest(videoIdParamsSchema, req.params);
    parsedBody = parseRequest(updateVideoSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }

  const { id } = params;
  const { title, category, tags, status, memo } = parsedBody;
  const owned = db
    .prepare('SELECT id FROM videos WHERE id = ? AND user_id = ?')
    .get(id, req.user!.id);
  if (!owned) {
    return res.status(404).json({ error: 'Not found' });
  }
  db.prepare(`
    UPDATE videos
    SET title=?, category=?, tags=?, status=?, memo=?,
        updated_at=datetime('now','localtime')
    WHERE id=? AND user_id=?
  `).run(title, category || '', tags || '', status, memo || '', id, req.user!.id);
  const video = db.prepare('SELECT * FROM videos WHERE id = ?').get(id);
  res.json(video);
});

// 再生位置の保存
router.patch('/:id/position', (req: Request, res: Response) => {
  let params: z.infer<typeof videoIdParamsSchema>;
  let parsedBody: z.infer<typeof savePositionSchema>;
  try {
    params = parseRequest(videoIdParamsSchema, req.params);
    parsedBody = parseRequest(savePositionSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }

  const { id } = params;
  const { seconds } = parsedBody;
  db.prepare(
    "UPDATE videos SET last_position_seconds=?, updated_at=datetime('now','localtime') WHERE id=? AND user_id=?"
  ).run(Math.floor(seconds), id, req.user!.id);
  res.json({ ok: true });
});

// 視聴完了を原子的に保存する（視聴済みと再生位置0の片方だけが残るのを防ぐ）
router.post('/:id/complete', (req: Request, res: Response) => {
  const id = parseVideoId(req, res);
  if (id == null) return;

  const result = db.prepare(`
    UPDATE videos
    SET status = 'watched',
        last_position_seconds = 0,
        updated_at = datetime('now', 'localtime')
    WHERE id = ? AND user_id = ?
  `).run(id, req.user!.id);
  if (result.changes === 0) return res.status(404).json({ error: 'Not found' });

  const video = db.prepare('SELECT * FROM videos WHERE id = ? AND user_id = ?')
    .get(id, req.user!.id);
  res.json(video);
});

// 削除
router.delete('/:id', (req: Request, res: Response) => {
  let params: z.infer<typeof videoIdParamsSchema>;
  try {
    params = parseRequest(videoIdParamsSchema, req.params);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }
  db.prepare('DELETE FROM videos WHERE id = ? AND user_id = ?').run(params.id, req.user!.id);
  res.json({ success: true });
});

// 再生記録
router.post('/:id/play', (req: Request, res: Response) => {
  let params: z.infer<typeof videoIdParamsSchema>;
  try {
    params = parseRequest(videoIdParamsSchema, req.params);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }
  const { id } = params;
  // ユーザーが所有する動画のみ
  const video = db.prepare('SELECT id FROM videos WHERE id = ? AND user_id = ?').get(id, req.user!.id);
  if (!video) return res.status(404).json({ error: 'Not found' });
  // 再生 = 記憶への再接触（成功扱い）。間隔反復の期日を次の段へ進める
  db.prepare('UPDATE videos SET play_count = play_count + 1 WHERE id = ?').run(id);
  applyRecall(db, req.user!.id, id);
  const updated = db.prepare('SELECT * FROM videos WHERE id = ?').get(id);
  res.json(updated);
});

// 想起の記録（クイズ採点など、再生を伴わない記憶への再接触）。
// play_count は増やさず、間隔反復の期日だけを進める。
// 成績付きで正答率が低い場合は「覚えていなかった」ので期日は翌日に戻る。
const recallBodySchema = z.object({
  correctCount: z.number().int().min(0).optional(),
  totalCount: z.number().int().min(1).optional(),
});

router.post('/:id/recall', (req: Request, res: Response) => {
  let params: z.infer<typeof videoIdParamsSchema>;
  try {
    params = parseRequest(videoIdParamsSchema, req.params);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }
  let body: z.infer<typeof recallBodySchema>;
  try {
    body = parseRequest(recallBodySchema, req.body ?? {});
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }
  const { id } = params;

  const result =
    body.correctCount !== undefined && body.totalCount !== undefined
      ? { correctCount: body.correctCount, totalCount: body.totalCount }
      : undefined;
  const outcome = applyRecall(db, req.user!.id, id, result);
  if (!outcome) return res.status(404).json({ error: 'Not found' });
  res.json({ ok: true, recalled: outcome.passed, intervalDays: outcome.intervalDays });
});

// 今日のキュー 一括クリア（ログインユーザーの今日フラグをすべて外す）
router.post('/today/clear', (req: Request, res: Response) => {
  const result = db
    .prepare("UPDATE videos SET today_date = '' WHERE user_id = ? AND today_date = date('now', 'localtime')")
    .run(req.user!.id);
  res.json({ ok: true, affected: result.changes });
});

// 昨日以前の未消化キューを今日に繰り越す（キュー末尾に追加）
router.post('/today/carry-over', (req: Request, res: Response) => {
  const userId = req.user!.id;
  const leftovers = db.prepare(`
    SELECT id FROM videos
    WHERE user_id = ? AND today_date != '' AND today_date < date('now', 'localtime') AND status != 'watched'
    ORDER BY today_position ASC, created_at DESC
  `).all(userId) as { id: number }[];

  const carryOver = db.transaction(() => {
    const maxRow = db.prepare(`
      SELECT COALESCE(MAX(today_position), 0) AS maxPos FROM videos
      WHERE user_id = ? AND today_date = date('now', 'localtime')
    `).get(userId) as { maxPos: number };
    const update = db.prepare(
      "UPDATE videos SET today_date = date('now', 'localtime'), today_position = ? WHERE id = ?",
    );
    leftovers.forEach((v, i) => update.run(maxRow.maxPos + 1 + i, v.id));
  });
  carryOver();
  res.json({ ok: true, affected: leftovers.length });
});

// 昨日以前のキューを破棄（フラグのみ解除、動画は残る）
router.post('/today/clear-old', (req: Request, res: Response) => {
  const result = db.prepare(`
    UPDATE videos SET today_date = ''
    WHERE user_id = ? AND today_date != '' AND today_date < date('now', 'localtime')
  `).run(req.user!.id);
  res.json({ ok: true, affected: result.changes });
});

function setTodayState(userId: number, videoId: number, enabled: boolean): string | null {
  const video = db
    .prepare('SELECT today_date FROM videos WHERE id = ? AND user_id = ?')
    .get(videoId, userId) as { today_date: string } | undefined;
  if (!video) return null;

  const todayDate = (db.prepare("SELECT date('now', 'localtime') as d").get() as { d: string }).d;
  if (!enabled) {
    db.prepare("UPDATE videos SET today_date = '' WHERE id = ? AND user_id = ?").run(videoId, userId);
    return '';
  }
  if (video.today_date === todayDate) return todayDate;

  const addToQueue = db.transaction(() => {
    const maxRow = db.prepare(
      'SELECT COALESCE(MAX(today_position), 0) AS maxPos FROM videos WHERE user_id = ? AND today_date = ?',
    ).get(userId, todayDate) as { maxPos: number };
    db.prepare('UPDATE videos SET today_date = ?, today_position = ? WHERE id = ? AND user_id = ?')
      .run(todayDate, maxRow.maxPos + 1, videoId, userId);
  });
  addToQueue();
  return todayDate;
}

function parseVideoId(req: Request, res: Response): number | null {
  let params: z.infer<typeof videoIdParamsSchema>;
  try {
    params = parseRequest(videoIdParamsSchema, req.params);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return null;
    }
    throw error;
  }
  return params.id;
}

// 今日のキューを明示的に追加・削除する。再送しても状態が反転しない。
router.put('/:id/today', (req: Request, res: Response) => {
  const id = parseVideoId(req, res);
  if (id == null) return;

  let parsedBody: z.infer<typeof setTodaySchema>;
  try {
    parsedBody = parseRequest(setTodaySchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) return;
    throw error;
  }

  const todayDate = setTodayState(req.user!.id, id, parsedBody.enabled);
  if (todayDate == null) return res.status(404).json({ error: 'Not found' });
  res.json({ today_date: todayDate });
});

// 後方互換用トグル
router.post('/:id/today', (req: Request, res: Response) => {
  const id = parseVideoId(req, res);
  if (id == null) return;
  const video = db
    .prepare('SELECT today_date FROM videos WHERE id = ? AND user_id = ?')
    .get(id, req.user!.id) as { today_date: string } | undefined;
  if (!video) return res.status(404).json({ error: 'Not found' });
  const todayDate = (db.prepare("SELECT date('now', 'localtime') as d").get() as { d: string }).d;
  const nextDate = setTodayState(req.user!.id, id, video.today_date !== todayDate);
  res.json({ today_date: nextDate });
});

// ノート一覧
router.get('/:id/notes', (req: Request, res: Response) => {
  let params: z.infer<typeof videoIdParamsSchema>;
  try {
    params = parseRequest(videoIdParamsSchema, req.params);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }
  // ユーザーが所有する動画のノートのみ
  const video = db.prepare('SELECT id FROM videos WHERE id = ? AND user_id = ?').get(params.id, req.user!.id);
  if (!video) return res.status(404).json({ error: 'Not found' });
  const notes = db
    .prepare('SELECT * FROM video_notes WHERE video_id = ? ORDER BY timestamp_seconds ASC')
    .all(params.id);
  res.json(notes);
});

// ノート追加
router.post('/:id/notes', (req: Request, res: Response) => {
  let params: z.infer<typeof videoIdParamsSchema>;
  let parsedBody: z.infer<typeof createNoteSchema>;
  try {
    params = parseRequest(videoIdParamsSchema, req.params);
    parsedBody = parseRequest(createNoteSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }

  const { id } = params;
  const { timestamp_seconds, content } = parsedBody;
  const video = db.prepare('SELECT id FROM videos WHERE id = ? AND user_id = ?').get(id, req.user!.id);
  if (!video) return res.status(404).json({ error: 'Not found' });
  const timestamp = timestamp_seconds ?? 0;
  const existing = db.prepare(`
    SELECT * FROM video_notes
    WHERE video_id = ? AND timestamp_seconds = ? AND content = ?
    ORDER BY id ASC
    LIMIT 1
  `).get(id, timestamp, content);
  if (existing) return res.status(200).json(existing);
  // OR IGNORE で unique index（video_id, timestamp_seconds, content）と併せ、
  // 同時挿入の競合でも重複栞を作らない（冪等）
  const result = db
    .prepare('INSERT OR IGNORE INTO video_notes (video_id, timestamp_seconds, content) VALUES (?, ?, ?)')
    .run(id, timestamp, content);
  if (result.changes === 0) {
    const dup = db.prepare(
      'SELECT * FROM video_notes WHERE video_id = ? AND timestamp_seconds = ? AND content = ? ORDER BY id ASC LIMIT 1',
    ).get(id, timestamp, content);
    return res.status(200).json(dup);
  }
  const note = db.prepare('SELECT * FROM video_notes WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json(note);
});

// ノート削除
router.delete('/:id/notes/:noteId', (req: Request, res: Response) => {
  let params: z.infer<typeof videoNoteParamsSchema>;
  try {
    params = parseRequest(videoNoteParamsSchema, req.params);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }
  const video = db.prepare('SELECT id FROM videos WHERE id = ? AND user_id = ?').get(params.id, req.user!.id);
  if (!video) return res.status(404).json({ error: 'Not found' });
  db.prepare('DELETE FROM video_notes WHERE id = ? AND video_id = ?').run(params.noteId, params.id);
  res.json({ ok: true });
});

// 一括操作（/:id より後に定義 — マッチしないため問題なし）
const bulkSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(MAX_BULK_IDS),
  action: z.enum(['delete', 'set-category', 'add-tags', 'remove-tags']),
  value: z.string().trim().max(MAX_TAGS_LENGTH).optional(),
});

router.post('/bulk', (req: Request, res: Response) => {
  let body: z.infer<typeof bulkSchema>;
  try {
    body = parseRequest(bulkSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) return;
    throw error;
  }

  const userId = req.user!.id;
  const { ids, action, value } = body;

  // 所有権チェック: 指定 ID がすべてログインユーザーのものか確認
  const ownedIds = (db
    .prepare(`SELECT id FROM videos WHERE user_id = ? AND id IN (${ids.map(() => '?').join(',')})`)
    .all(userId, ...ids) as { id: number }[])
    .map(r => r.id);

  if (ownedIds.length === 0) return res.status(404).json({ error: 'Not found' });

  const placeholders = ownedIds.map(() => '?').join(',');

  db.transaction(() => {
    if (action === 'delete') {
      db.prepare(`DELETE FROM videos WHERE id IN (${placeholders}) AND user_id = ?`).run(...ownedIds, userId);
    } else if (action === 'set-category') {
      db.prepare(`UPDATE videos SET category = ?, updated_at = datetime('now','localtime') WHERE id IN (${placeholders}) AND user_id = ?`)
        .run(value ?? '', ...ownedIds, userId);
    } else if (action === 'add-tags') {
      const tag = (value ?? '').trim();
      if (tag) {
        const videos = db.prepare(`SELECT id, tags FROM videos WHERE id IN (${placeholders}) AND user_id = ?`).all(...ownedIds, userId) as { id: number; tags: string }[];
        for (const v of videos) {
          const existing = parseTags(v.tags);
          if (!existing.includes(tag)) {
            const updated = [...existing, tag].join(', ');
            db.prepare("UPDATE videos SET tags = ?, updated_at = datetime('now','localtime') WHERE id = ?").run(updated, v.id);
          }
        }
      }
    } else if (action === 'remove-tags') {
      const tag = (value ?? '').trim();
      if (tag) {
        const videos = db.prepare(`SELECT id, tags FROM videos WHERE id IN (${placeholders}) AND user_id = ?`).all(...ownedIds, userId) as { id: number; tags: string }[];
        for (const v of videos) {
          const updated = parseTags(v.tags).filter(t => t !== tag).join(', ');
          db.prepare("UPDATE videos SET tags = ?, updated_at = datetime('now','localtime') WHERE id = ?").run(updated, v.id);
        }
      }
    }
  })();

  res.json({ ok: true, affected: ownedIds.length });
});

// タグ一括リネーム
router.patch('/tags/rename', (req: Request, res: Response) => {
  const schema = z.object({
    from: z.string().trim().min(1).max(MAX_CATEGORY_LENGTH),
    to: z.string().trim().min(1).max(MAX_CATEGORY_LENGTH),
  });
  let body: z.infer<typeof schema>;
  try {
    body = parseRequest(schema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) return;
    throw error;
  }

  const userId = req.user!.id;
  const { from, to } = body;
  const fromTrimmed = from.trim();
  const toTrimmed = to.trim();

  const videos = db
    .prepare("SELECT id, tags FROM videos WHERE user_id = ? AND tags LIKE ?")
    .all(userId, `%${fromTrimmed}%`) as { id: number; tags: string }[];

  let affected = 0;
  db.transaction(() => {
    for (const v of videos) {
      const tags = parseTags(v.tags);
      const idx = tags.indexOf(fromTrimmed);
      if (idx === -1) continue;
      tags[idx] = toTrimmed;
      db.prepare("UPDATE videos SET tags = ?, updated_at = datetime('now','localtime') WHERE id = ?")
        .run(tags.join(', '), v.id);
      affected++;
    }
  })();

  res.json({ ok: true, affected });
});

// タグ一括削除
router.delete('/tags/:tag', (req: Request, res: Response) => {
  const tag = decodeURIComponent(req.params.tag as string).trim();
  if (!tag) return res.status(400).json({ error: 'tag required' });

  const userId = req.user!.id;
  const videos = db
    .prepare("SELECT id, tags FROM videos WHERE user_id = ? AND tags LIKE ?")
    .all(userId, `%${tag}%`) as { id: number; tags: string }[];

  let affected = 0;
  db.transaction(() => {
    for (const v of videos) {
      const updated = parseTags(v.tags).filter(t => t !== tag).join(', ');
      db.prepare("UPDATE videos SET tags = ?, updated_at = datetime('now','localtime') WHERE id = ?")
        .run(updated, v.id);
      affected++;
    }
  })();

  res.json({ ok: true, affected });
});

export default router;
