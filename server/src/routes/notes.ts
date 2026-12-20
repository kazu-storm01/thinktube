import { Router, Request, Response } from 'express';
import { z } from 'zod';
import db from '../db';
import { authenticateJWT } from '../middleware/auth';
import { parseRequest, positiveIntSchema, sendValidationError } from '../utils/validation';

const router = Router();

const noteIdParamsSchema = z.object({
  noteId: positiveIntSchema,
});

router.use(authenticateJWT);

// 全ノート一覧（動画情報 JOIN、検索対応）
// GET /api/notes?search=keyword
router.get('/', (req: Request, res: Response) => {
  const { search } = req.query;
  let query = `
    SELECT n.id, n.video_id, n.timestamp_seconds, n.content, n.created_at,
           v.title as video_title, v.youtube_id as video_youtube_id,
           v.thumbnail as video_thumbnail, v.channel_name as video_channel_name,
           COALESCE((
             SELECT cs.thumbnail
             FROM channel_subscriptions cs
             WHERE cs.user_id = v.user_id
               AND cs.title = v.channel_name
             LIMIT 1
           ), '') as video_channel_avatar
    FROM video_notes n
    JOIN videos v ON n.video_id = v.id
    WHERE v.user_id = ?
  `;
  const params: unknown[] = [req.user!.id];
  if (search) {
    query += ' AND n.content LIKE ?';
    params.push(`%${search}%`);
  }
  query += ' ORDER BY n.created_at DESC';
  const notes = db.prepare(query).all(...params);
  res.json(notes);
});

// ノート削除（動画IDなしで直接削除）
// DELETE /api/notes/:noteId
router.delete('/:noteId', (req: Request, res: Response) => {
  let params: z.infer<typeof noteIdParamsSchema>;
  try {
    params = parseRequest(noteIdParamsSchema, req.params);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }
  // ユーザーが所有する動画のノートのみ削除可能
  db.prepare(`
    DELETE FROM video_notes
    WHERE id = ?
      AND video_id IN (SELECT id FROM videos WHERE user_id = ?)
  `).run(params.noteId, req.user!.id);
  res.json({ ok: true });
});

export default router;
