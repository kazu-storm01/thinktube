import { Router, Request, Response } from 'express';
import { z } from 'zod';
import db from '../db';
import { isSqliteError } from '../utils/errors';
import { authenticateJWT } from '../middleware/auth';
import { parseRequest, positiveIntSchema, sendValidationError } from '../utils/validation';

const router = Router();
router.use(authenticateJWT);

// YouTube のチャンネルID（UC...）からアップロード再生リストID（UU...）を導出する。
// チャンネルの「全アップロード」プレイリストは UC を UU に置き換えたIDになる仕様。
const CHANNEL_ID_RE = /^UC[\w-]{22}$/;

const subscribeSchema = z.object({
  channel_id: z.string().trim().regex(CHANNEL_ID_RE, 'channel_id が不正です'),
  title: z.string().trim().min(1, 'title は必須です').max(200),
  thumbnail: z.string().trim().max(1000).optional(),
});

const idParamsSchema = z.object({
  id: positiveIntSchema,
});

// 登録チャンネル一覧（お気に入りを先頭に）
router.get('/', (req: Request, res: Response) => {
  const rows = db
    .prepare('SELECT * FROM channel_subscriptions WHERE user_id = ? ORDER BY favorite DESC, created_at DESC')
    .all(req.user!.id);
  res.json(rows);
});

// お気に入りの切り替え（お気に入り = 新着を自動でライブラリへ取り込む対象）
const favoriteSchema = z.object({ favorite: z.boolean() });
router.patch('/:id/favorite', (req: Request, res: Response) => {
  let params: z.infer<typeof idParamsSchema>;
  let body: z.infer<typeof favoriteSchema>;
  try {
    params = parseRequest(idParamsSchema, req.params);
    body = parseRequest(favoriteSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }
  const result = db
    .prepare('UPDATE channel_subscriptions SET favorite = ? WHERE id = ? AND user_id = ?')
    .run(body.favorite ? 1 : 0, params.id, req.user!.id);
  if (result.changes === 0) return res.status(404).json({ error: 'チャンネルが見つかりません' });
  res.json(db.prepare('SELECT * FROM channel_subscriptions WHERE id = ?').get(params.id));
});

// チャンネルを登録
router.post('/', (req: Request, res: Response) => {
  let body: z.infer<typeof subscribeSchema>;
  try {
    body = parseRequest(subscribeSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }

  const uploadsPlaylistId = 'UU' + body.channel_id.slice(2);
  try {
    const result = db
      .prepare(
        `INSERT INTO channel_subscriptions (user_id, channel_id, title, thumbnail, uploads_playlist_id)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(req.user!.id, body.channel_id, body.title, body.thumbnail ?? '', uploadsPlaylistId);
    const row = db
      .prepare('SELECT * FROM channel_subscriptions WHERE id = ?')
      .get(result.lastInsertRowid);
    res.status(201).json(row);
  } catch (e: unknown) {
    if (isSqliteError(e) && e.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({ error: 'このチャンネルは登録済みです' });
    }
    // eslint-disable-next-line no-console
    console.error('subscription create failed:', e);
    res.status(500).json({ error: 'チャンネルの登録に失敗しました' });
  }
});

// チャンネル登録を解除
router.delete('/:id', (req: Request, res: Response) => {
  let params: z.infer<typeof idParamsSchema>;
  try {
    params = parseRequest(idParamsSchema, req.params);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }
  db.prepare('DELETE FROM channel_subscriptions WHERE id = ? AND user_id = ?')
    .run(params.id, req.user!.id);
  res.json({ success: true });
});

export default router;
