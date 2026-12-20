import { Router, Request, Response } from 'express';
import { z } from 'zod';
import db from '../db';
import { isSqliteError } from '../utils/errors';
import { authenticateJWT } from '../middleware/auth';
import { parseRequest, positiveIntSchema, sendValidationError } from '../utils/validation';

const router = Router();

const playlistIdParamsSchema = z.object({
  id: positiveIntSchema,
});

const playlistVideoParamsSchema = z.object({
  id: positiveIntSchema,
  videoId: positiveIntSchema,
});

const createPlaylistSchema = z.object({
  name: z.string().trim().min(1, 'name は必須です'),
  description: z.string().optional(),
});

const addVideoSchema = z.object({
  video_id: positiveIntSchema,
});

const reorderPlaylistSchema = z.object({
  video_ids: z.array(positiveIntSchema).min(1, 'video_ids は必須です'),
});

router.use(authenticateJWT);

// プレイリスト一覧
router.get('/', (req: Request, res: Response) => {
  const playlists = db
    .prepare(`
      SELECT p.*, COUNT(pv.video_id) as video_count
      FROM playlists p
      LEFT JOIN playlist_videos pv ON p.id = pv.playlist_id
      WHERE p.user_id = ?
      GROUP BY p.id
      ORDER BY p.created_at DESC
    `)
    .all(req.user!.id);
  res.json(playlists);
});

// プレイリスト1件（動画付き）
router.get('/:id', (req: Request, res: Response) => {
  let params: z.infer<typeof playlistIdParamsSchema>;
  try {
    params = parseRequest(playlistIdParamsSchema, req.params);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }
  const playlist = db
    .prepare('SELECT * FROM playlists WHERE id = ? AND user_id = ?')
    .get(params.id, req.user!.id);
  if (!playlist) return res.status(404).json({ error: 'Not found' });
  const videos = db
    .prepare(`
      SELECT v.*, pv.position FROM videos v
      JOIN playlist_videos pv ON v.id = pv.video_id
      WHERE pv.playlist_id = ? AND v.user_id = ?
      ORDER BY pv.position ASC
    `)
    .all(params.id, req.user!.id);
  res.json({ ...playlist as object, videos });
});

// プレイリスト作成
router.post('/', (req: Request, res: Response) => {
  let parsedBody: z.infer<typeof createPlaylistSchema>;
  try {
    parsedBody = parseRequest(createPlaylistSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }
  const { name, description } = parsedBody;
  const result = db
    .prepare('INSERT INTO playlists (user_id, name, description) VALUES (?, ?, ?)')
    .run(req.user!.id, name, description || '');
  const playlist = db.prepare('SELECT * FROM playlists WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json(playlist);
});

// プレイリスト更新
router.put('/:id', (req: Request, res: Response) => {
  let params: z.infer<typeof playlistIdParamsSchema>;
  let parsedBody: z.infer<typeof createPlaylistSchema>;
  try {
    params = parseRequest(playlistIdParamsSchema, req.params);
    parsedBody = parseRequest(createPlaylistSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }
  const { id } = params;
  const { name, description } = parsedBody;
  const affected = db
    .prepare('UPDATE playlists SET name=?, description=? WHERE id=? AND user_id=?')
    .run(name, description || '', id, req.user!.id);
  if (affected.changes === 0) return res.status(404).json({ error: 'Not found' });
  const playlist = db.prepare('SELECT * FROM playlists WHERE id = ?').get(id);
  res.json(playlist);
});

// プレイリスト削除
router.delete('/:id', (req: Request, res: Response) => {
  let params: z.infer<typeof playlistIdParamsSchema>;
  try {
    params = parseRequest(playlistIdParamsSchema, req.params);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }
  db.prepare('DELETE FROM playlists WHERE id = ? AND user_id = ?').run(params.id, req.user!.id);
  res.json({ success: true });
});

// 動画を追加
router.post('/:id/videos', (req: Request, res: Response) => {
  let params: z.infer<typeof playlistIdParamsSchema>;
  let parsedBody: z.infer<typeof addVideoSchema>;
  try {
    params = parseRequest(playlistIdParamsSchema, req.params);
    parsedBody = parseRequest(addVideoSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }

  const { id } = params;
  const { video_id } = parsedBody;
  const playlist = db
    .prepare('SELECT id FROM playlists WHERE id = ? AND user_id = ?')
    .get(id, req.user!.id);
  if (!playlist) return res.status(404).json({ error: 'Not found' });
  const targetVideo = db
    .prepare('SELECT id, user_id FROM videos WHERE id = ?')
    .get(video_id) as { id: number; user_id: number } | undefined;
  if (!targetVideo || targetVideo.user_id !== req.user!.id) {
    return res.status(404).json({ error: 'Not found' });
  }

  // MAX(position) 取得と INSERT を原子的に行い、同時追加での position 重複を防ぐ
  const addVideoToPlaylist = db.transaction(() => {
    const maxPos = db
      .prepare('SELECT COALESCE(MAX(position), -1) as m FROM playlist_videos WHERE playlist_id = ?')
      .get(id) as { m: number };
    db.prepare(
      'INSERT INTO playlist_videos (playlist_id, video_id, position) VALUES (?, ?, ?)'
    ).run(id, video_id, maxPos.m + 1);
  });
  try {
    addVideoToPlaylist();
    res.json({ success: true });
  } catch (e: unknown) {
    if (isSqliteError(e) && e.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({ error: 'すでに追加されています' });
    }
    // eslint-disable-next-line no-console
    console.error('playlist add video failed:', e);
    res.status(500).json({ error: 'プレイリストへの追加に失敗しました' });
  }
});

// 動画を削除
router.delete('/:id/videos/:videoId', (req: Request, res: Response) => {
  let params: z.infer<typeof playlistVideoParamsSchema>;
  try {
    params = parseRequest(playlistVideoParamsSchema, req.params);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }
  const playlist = db
    .prepare('SELECT id FROM playlists WHERE id = ? AND user_id = ?')
    .get(params.id, req.user!.id);
  if (!playlist) return res.status(404).json({ error: 'Not found' });
  db.prepare('DELETE FROM playlist_videos WHERE playlist_id = ? AND video_id = ?')
    .run(params.id, params.videoId);
  res.json({ success: true });
});

// 順番を変更
router.put('/:id/videos/reorder', (req: Request, res: Response) => {
  let params: z.infer<typeof playlistIdParamsSchema>;
  let parsedBody: z.infer<typeof reorderPlaylistSchema>;
  try {
    params = parseRequest(playlistIdParamsSchema, req.params);
    parsedBody = parseRequest(reorderPlaylistSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }

  const { id } = params;
  const { video_ids } = parsedBody;
  const playlist = db
    .prepare('SELECT id FROM playlists WHERE id = ? AND user_id = ?')
    .get(id, req.user!.id);
  if (!playlist) return res.status(404).json({ error: 'Not found' });

  const currentRows = db
    .prepare(`
      SELECT v.id
      FROM playlist_videos pv
      JOIN videos v ON v.id = pv.video_id
      WHERE pv.playlist_id = ? AND v.user_id = ?
    `)
    .all(id, req.user!.id) as { id: number }[];
  const currentIds = currentRows.map(row => row.id);
  const requestedIds = new Set(video_ids);
  const currentIdSet = new Set(currentIds);
  const hasSameItems =
    requestedIds.size === video_ids.length &&
    currentIdSet.size === currentIds.length &&
    requestedIds.size === currentIdSet.size &&
    currentIds.every(videoId => requestedIds.has(videoId));
  if (!hasSameItems) {
    return res.status(400).json({ error: 'video_ids must match playlist videos' });
  }

  const update = db.prepare(
    'UPDATE playlist_videos SET position = ? WHERE playlist_id = ? AND video_id = ?'
  );
  const tx = db.transaction(() => {
    video_ids.forEach((vid: number, idx: number) => update.run(idx, id, vid));
  });
  tx();
  res.json({ success: true });
});

export default router;
