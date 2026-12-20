import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('API integration', () => {
  let tempDir = '';
  let db: Database.Database;
  let api: request.SuperTest<request.Test>;

  beforeEach(async () => {
    vi.resetModules();
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mypowerapp-test-'));
    process.env.NODE_ENV = 'test';
    process.env.DB_PATH = path.join(tempDir, 'videos.db');
    process.env.JWT_SECRET = 'test-secret';
    delete process.env.GEMINI_API_KEY;

    const [{ app }, dbModule] = await Promise.all([
      import('../index'),
      import('../db'),
    ]);

    api = request(app);
    db = dbModule.default;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    db?.close();
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
    }

    delete process.env.DB_PATH;
    delete process.env.JWT_SECRET;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.FRONTEND_URL;
    delete process.env.BACKEND_URL;
    process.env.NODE_ENV = 'test';
    vi.resetModules();
  });

  async function register(username: string) {
    const response = await api.post('/api/auth/register').send({
      username,
      password: 'secret123',
    });

    expect(response.status).toBe(201);
    return response.body as { token: string; refreshToken: string; username: string };
  }

  it('reports app and database health', async () => {
    const response = await api.get('/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', db: 'ok' });
  });

  it('returns the subscribed channel avatar with bookmark entries', async () => {
    const registered = await register('bookmark-user');
    const video = db.prepare(`
      INSERT INTO videos (user_id, youtube_id, title, thumbnail, channel_name)
      VALUES (1, 'video-1', 'Video 1', 'video-thumb', 'Channel 1')
    `).run();
    db.prepare(`
      INSERT INTO channel_subscriptions (
        user_id, channel_id, title, thumbnail, uploads_playlist_id
      ) VALUES (1, 'channel-1', 'Channel 1', 'channel-avatar', 'uploads-1')
    `).run();
    db.prepare(`
      INSERT INTO video_notes (video_id, timestamp_seconds, content)
      VALUES (?, 42, '栞')
    `).run(video.lastInsertRowid);

    const response = await api
      .get('/api/notes')
      .set('Authorization', `Bearer ${registered.token}`);

    expect(response.status).toBe(200);
    expect(response.body[0]).toMatchObject({
      video_channel_name: 'Channel 1',
      video_channel_avatar: 'channel-avatar',
    });
  });

  it('does not create duplicate bookmarks at the same position (idempotent + unique index)', async () => {
    const registered = await register('dup-user');
    const userId = (db.prepare('SELECT id FROM users WHERE username = ?').get('dup-user') as { id: number }).id;
    const videoId = Number(
      db.prepare("INSERT INTO videos (user_id, youtube_id, title) VALUES (?, 'dupnote0001', 'V')").run(userId).lastInsertRowid,
    );
    const post = () => api
      .post(`/api/videos/${videoId}/notes`)
      .set('Authorization', `Bearer ${registered.token}`)
      .send({ timestamp_seconds: 42, content: '栞' });

    const first = await post();
    const second = await post();
    expect(first.status).toBe(201);
    expect([200, 201]).toContain(second.status);
    expect(second.body.id).toBe(first.body.id);
    const count = (db.prepare('SELECT COUNT(*) AS c FROM video_notes WHERE video_id = ?').get(videoId) as { c: number }).c;
    expect(count).toBe(1);
  });

  it('returns a generic error for duplicate usernames', async () => {
    await register('alice');

    const response = await api.post('/api/auth/register').send({
      username: 'alice',
      password: 'secret123',
    });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: '登録に失敗しました' });
  });

  it('rejects passwords that exceed bcrypts 72-byte limit', async () => {
    const response = await api.post('/api/auth/register').send({
      username: 'alice',
      password: 'あ'.repeat(25),
    });

    expect(response.status).toBe(400);
    expect(response.body.error).toContain('72バイト以内');
  });

  it('returns JSON 404 for unknown API routes', async () => {
    const response = await api.get('/api/does-not-exist');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: 'Not found' });
  });

  it('stores refresh tokens as hashes and rotates them on refresh', async () => {
    const registered = await register('alice');
    const stored = db
      .prepare('SELECT token FROM refresh_tokens WHERE user_id = 1')
      .get() as { token: string };
    const expectedHash = crypto.createHash('sha256').update(registered.refreshToken).digest('hex');

    expect(stored.token).toBe(expectedHash);
    expect(stored.token).not.toBe(registered.refreshToken);

    const response = await api.post('/api/auth/refresh').send({
      refreshToken: registered.refreshToken,
    });

    expect(response.status).toBe(200);
    expect(response.body.refreshToken).toBeTruthy();
    expect(response.body.refreshToken).not.toBe(registered.refreshToken);
  });

  it('updates the display name without changing the login username', async () => {
    const registered = await register('profile-user');

    const updated = await api
      .patch('/api/auth/me')
      .set('Authorization', `Bearer ${registered.token}`)
      .send({ displayName: '学習 太郎' });

    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({
      username: 'profile-user',
      displayName: '学習 太郎',
    });

    const me = await api
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${registered.token}`);
    expect(me.body).toMatchObject({
      username: 'profile-user',
      displayName: '学習 太郎',
    });

    const login = await api.post('/api/auth/login').send({
      username: 'profile-user',
      password: 'secret123',
    });
    expect(login.status).toBe(200);
  });

  it('rejects an empty display name', async () => {
    const registered = await register('profile-validation');
    const response = await api
      .patch('/api/auth/me')
      .set('Authorization', `Bearer ${registered.token}`)
      .send({ displayName: '   ' });

    expect(response.status).toBe(400);
  });

  it('invalidates the current refresh token on logout', async () => {
    const registered = await register('alice');

    const logout = await api.post('/api/auth/logout').send({
      refreshToken: registered.refreshToken,
    });
    expect(logout.status).toBe(200);
    expect(logout.body).toEqual({ ok: true });

    const refresh = await api.post('/api/auth/refresh').send({
      refreshToken: registered.refreshToken,
    });
    expect(refresh.status).toBe(401);
  });

  it('exchanges Google OAuth callbacks through a one-time code', async () => {
    process.env.GOOGLE_CLIENT_ID = 'client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'client-secret';
    process.env.FRONTEND_URL = 'http://localhost:5173';
    process.env.BACKEND_URL = 'http://localhost:3003';

    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'google-access-token' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          sub: 'google-user-id',
          name: 'Google User',
          email: 'google@example.com',
          email_verified: true,
        }),
      } as Response);

    const callback = await api
      .get('/api/auth/google/callback')
      .query({ code: 'oauth-code', state: 'state-key' });

    expect(callback.status).toBe(302);
    const location = callback.headers.location as string;
    expect(location).toContain('oauth_code=');
    expect(location).not.toContain('google_token=');

    const hash = new URL(location).hash.slice(1);
    const code = new URLSearchParams(hash).get('oauth_code');
    expect(code).toBeTruthy();

    const exchange = await api.post('/api/auth/oauth/exchange').send({ code });
    expect(exchange.status).toBe(200);
    expect(exchange.body.token).toBeTruthy();
    expect(exchange.body.refreshToken).toBeTruthy();

    const reuse = await api.post('/api/auth/oauth/exchange').send({ code });
    expect(reuse.status).toBe(401);
  });

  it('rejects password login for Google-only users without a server error', async () => {
    db.prepare('INSERT INTO users (username, password_hash, google_id, email) VALUES (?, NULL, ?, ?)')
      .run('google-only', 'google-user-id', 'google@example.com');

    const response = await api.post('/api/auth/login').send({
      username: 'google-only',
      password: 'secret123',
    });

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: 'ユーザー名またはパスワードが間違っています' });
  });

  it('does not auto-link a Google login to an existing account by matching email', async () => {
    process.env.GOOGLE_CLIENT_ID = 'client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'client-secret';
    process.env.FRONTEND_URL = 'http://localhost:5173';
    process.env.BACKEND_URL = 'http://localhost:3003';

    // 同じメールを持つパスワードユーザー（google_id 未設定）
    const alice = await register('alice');
    db.prepare('UPDATE users SET email = ? WHERE username = ?')
      .run('shared@example.com', alice.username);

    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'google-access-token' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          sub: 'brand-new-google-id',
          name: 'Intruder',
          email: 'shared@example.com',
          email_verified: true,
        }),
      } as Response);

    const callback = await api
      .get('/api/auth/google/callback')
      .query({ code: 'oauth-code', state: 'state-key' });
    expect(callback.status).toBe(302);
    const code = new URLSearchParams(
      new URL(callback.headers.location as string).hash.slice(1),
    ).get('oauth_code');
    const exchange = await api.post('/api/auth/oauth/exchange').send({ code });
    expect(exchange.status).toBe(200);

    // alice には連携されず、別の新規ユーザーが作られる
    expect(exchange.body.username).not.toBe('alice');
    const aliceRow = db.prepare('SELECT google_id FROM users WHERE username = ?')
      .get('alice') as { google_id: string | null };
    expect(aliceRow.google_id).toBeNull();
    const newUser = db.prepare('SELECT username FROM users WHERE google_id = ?')
      .get('brand-new-google-id') as { username: string } | undefined;
    expect(newUser).toBeTruthy();
    expect(newUser!.username).not.toBe('alice');
  });

  it('rejects linking a Google account that already belongs to another user', async () => {
    process.env.GOOGLE_CLIENT_ID = 'client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'client-secret';
    process.env.FRONTEND_URL = 'http://localhost:5173';
    process.env.BACKEND_URL = 'http://localhost:3003';

    const alice = await register('alice');
    const bob = await register('bob');
    db.prepare('UPDATE users SET google_id = ? WHERE username = ?')
      .run('google-user-id', alice.username);

    const nonceResponse = await api
      .post('/api/auth/link-nonce')
      .set('Authorization', `Bearer ${bob.token}`)
      .send();
    expect(nonceResponse.status).toBe(200);

    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'google-access-token' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          sub: 'google-user-id',
          name: 'Google User',
          email: 'google@example.com',
          email_verified: true,
        }),
      } as Response);

    const callback = await api
      .get('/api/auth/google/callback')
      .query({ code: 'oauth-code', state: `link:state-key:${nonceResponse.body.nonce}` });

    expect(callback.status).toBe(302);
    expect(callback.headers.location).toContain('error=google_already_linked');

    const aliceUser = db
      .prepare('SELECT google_id FROM users WHERE username = ?')
      .get(alice.username) as { google_id: string | null };
    const bobUser = db
      .prepare('SELECT google_id FROM users WHERE username = ?')
      .get(bob.username) as { google_id: string | null };
    expect(aliceUser.google_id).toBe('google-user-id');
    expect(bobUser.google_id).toBeNull();
  });

  it('does not consume ask usage when the Gemini key is missing', async () => {
    const { token } = await register('alice');

    const response = await api
      .post('/api/ask')
      .set('Authorization', `Bearer ${token}`)
      .send({
        youtubeId: 'dQw4w9WgXcQ',
        question: '動画の要点は？',
      });

    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: 'GEMINI_API_KEY が設定されていません' });

    const usage = db
      .prepare("SELECT ask_count FROM daily_usage WHERE user_id = 1 AND date = date('now', 'localtime')")
      .get() as { ask_count: number } | undefined;

    expect(usage?.ask_count ?? 0).toBe(0);
  });

  it('rejects invalid youtube IDs before ask generation', async () => {
    const { token } = await register('alice');

    const response = await api
      .post('/api/ask')
      .set('Authorization', `Bearer ${token}`)
      .send({
        youtubeId: '../not-a-youtube-id',
        question: '動画の要点は？',
      });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'youtubeId の形式が不正です' });
  });

  it('validates video payloads before writing', async () => {
    const { token } = await register('alice');

    const response = await api
      .post('/api/videos')
      .set('Authorization', `Bearer ${token}`)
      .send({
        youtube_id: 'dQw4w9WgXcQ',
        title: '',
        status: 'broken',
      });

    expect(response.status).toBe(400);
    expect(response.body.error).toBeTruthy();
  });

  it('rejects attaching another users video to a playlist', async () => {
    const alice = await register('alice');
    const bob = await register('bob');

    const videoResponse = await api
      .post('/api/videos')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        youtube_id: 'dQw4w9WgXcQ',
        title: 'Alice video',
        status: 'unwatched',
      });
    expect(videoResponse.status).toBe(201);

    const playlistResponse = await api
      .post('/api/playlists')
      .set('Authorization', `Bearer ${bob.token}`)
      .send({
        name: 'Bob playlist',
      });
    expect(playlistResponse.status).toBe(201);

    const attachResponse = await api
      .post(`/api/playlists/${playlistResponse.body.id}/videos`)
      .set('Authorization', `Bearer ${bob.token}`)
      .send({
        video_id: videoResponse.body.id,
      });

    expect(attachResponse.status).toBe(404);
    expect(attachResponse.body).toEqual({ error: 'Not found' });
  });

  it('lists only long-neglected unwatched videos as ghosts', async () => {
    const alice = await register('alice');
    const userId = (db.prepare('SELECT id FROM users WHERE username = ?').get('alice') as { id: number }).id;
    const staleId = Number(
      db.prepare(
        "INSERT INTO videos (user_id, youtube_id, title, status, created_at) VALUES (?, 'staleghost1', 'Stale', 'unwatched', datetime('now','localtime','-40 days'))",
      ).run(userId).lastInsertRowid,
    );
    db.prepare(
      "INSERT INTO videos (user_id, youtube_id, title, status, created_at) VALUES (?, 'recentvid01', 'Recent', 'unwatched', datetime('now','localtime'))",
    ).run(userId);
    db.prepare(
      "INSERT INTO videos (user_id, youtube_id, title, status, created_at) VALUES (?, 'watchedold1', 'Watched', 'watched', datetime('now','localtime','-40 days'))",
    ).run(userId);

    const res = await api.get('/api/videos/ghosts').set('Authorization', `Bearer ${alice.token}`);
    expect(res.status).toBe(200);
    const ids = (res.body as { id: number }[]).map(v => v.id);
    expect(ids).toEqual([staleId]);
  });

  it('dismisses a ghost without deleting the registered video', async () => {
    const alice = await register('ghost-owner');
    const bob = await register('ghost-other');
    const userId = (db.prepare('SELECT id FROM users WHERE username = ?').get('ghost-owner') as { id: number }).id;
    const videoId = Number(
      db.prepare(
        "INSERT INTO videos (user_id, youtube_id, title, status, created_at) VALUES (?, 'dismissghost', 'Dismiss me', 'unwatched', datetime('now','localtime','-40 days'))",
      ).run(userId).lastInsertRowid,
    );
    const playlistId = Number(
      db.prepare("INSERT INTO playlists (user_id, name) VALUES (?, 'Ghost list')")
        .run(userId).lastInsertRowid,
    );
    db.prepare('INSERT INTO playlist_videos (playlist_id, video_id, position) VALUES (?, ?, 0)')
      .run(playlistId, videoId);
    db.prepare("INSERT INTO video_notes (video_id, timestamp_seconds, content) VALUES (?, 12, '栞')")
      .run(videoId);

    const otherUserDismiss = await api
      .put(`/api/videos/${videoId}/ghost-dismiss`)
      .set('Authorization', `Bearer ${bob.token}`);

    const dismiss = await api
      .put(`/api/videos/${videoId}/ghost-dismiss`)
      .set('Authorization', `Bearer ${alice.token}`);
    const firstDismissedAt = (
      db.prepare('SELECT ghost_dismissed_at FROM videos WHERE id = ?').get(videoId) as { ghost_dismissed_at: string }
    ).ghost_dismissed_at;
    const dismissAgain = await api
      .put(`/api/videos/${videoId}/ghost-dismiss`)
      .set('Authorization', `Bearer ${alice.token}`);
    const secondDismissedAt = (
      db.prepare('SELECT ghost_dismissed_at FROM videos WHERE id = ?').get(videoId) as { ghost_dismissed_at: string }
    ).ghost_dismissed_at;
    const ghosts = await api
      .get('/api/videos/ghosts')
      .set('Authorization', `Bearer ${alice.token}`);
    const video = await api
      .get(`/api/videos/${videoId}`)
      .set('Authorization', `Bearer ${alice.token}`);

    expect(otherUserDismiss.status).toBe(404);
    expect(dismiss.status).toBe(200);
    expect(dismissAgain.status).toBe(200);
    expect(secondDismissedAt).toBe(firstDismissedAt);
    expect(ghosts.body).toEqual([]);
    expect(video.status).toBe(200);
    expect(video.body).toMatchObject({ id: videoId, title: 'Dismiss me', status: 'unwatched' });
    expect(video.body.ghost_dismissed_at).toBeTruthy();
    expect(db.prepare('SELECT COUNT(*) AS count FROM video_notes WHERE video_id = ?').get(videoId))
      .toEqual({ count: 1 });
    expect(db.prepare('SELECT COUNT(*) AS count FROM playlist_videos WHERE video_id = ?').get(videoId))
      .toEqual({ count: 1 });
  });

  it('rejects ghost dismissal for a video that is not a stale unwatched ghost', async () => {
    const alice = await register('recent-owner');
    const created = await api
      .post('/api/videos')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ youtube_id: 'recentghost1', title: 'Recent video' });

    const response = await api
      .put(`/api/videos/${created.body.id}/ghost-dismiss`)
      .set('Authorization', `Bearer ${alice.token}`);

    expect(response.status).toBe(404);
  });

  it('returns an existing note when the same bookmark is submitted twice', async () => {
    const alice = await register('note-owner');
    const created = await api
      .post('/api/videos')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ youtube_id: 'samebookmark', title: 'Bookmark video' });
    const payload = { timestamp_seconds: 20, content: '栞' };

    const first = await api
      .post(`/api/videos/${created.body.id}/notes`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send(payload);
    const second = await api
      .post(`/api/videos/${created.body.id}/notes`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send(payload);

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.id).toBe(first.body.id);
    expect(db.prepare('SELECT COUNT(*) AS count FROM video_notes WHERE video_id = ?').get(created.body.id))
      .toEqual({ count: 1 });
  });

  it('sets today queue state idempotently', async () => {
    const alice = await register('alice');
    const created = await api
      .post('/api/videos')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ youtube_id: 'todaystate1', title: 'Today state' });
    expect(created.status).toBe(201);

    const addOnce = await api
      .put(`/api/videos/${created.body.id}/today`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ enabled: true });
    const addTwice = await api
      .put(`/api/videos/${created.body.id}/today`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ enabled: true });

    expect(addOnce.status).toBe(200);
    expect(addTwice.status).toBe(200);
    expect(addTwice.body.today_date).toBe(addOnce.body.today_date);

    const removeOnce = await api
      .put(`/api/videos/${created.body.id}/today`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ enabled: false });
    const removeTwice = await api
      .put(`/api/videos/${created.body.id}/today`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ enabled: false });

    expect(removeOnce.body.today_date).toBe('');
    expect(removeTwice.body.today_date).toBe('');
  });

  it('clears only the current day queue and preserves older leftovers', async () => {
    const alice = await register('alice');
    const userId = (db.prepare('SELECT id FROM users WHERE username = ?').get('alice') as { id: number }).id;
    db.prepare(
      "INSERT INTO videos (user_id, youtube_id, title, today_date) VALUES (?, 'todayclear1', 'Today', date('now','localtime'))",
    ).run(userId);
    const leftoverId = Number(
      db.prepare(
        "INSERT INTO videos (user_id, youtube_id, title, today_date) VALUES (?, 'oldleftover', 'Old', date('now','localtime','-1 day'))",
      ).run(userId).lastInsertRowid,
    );

    const cleared = await api
      .post('/api/videos/today/clear')
      .set('Authorization', `Bearer ${alice.token}`);

    expect(cleared.status).toBe(200);
    expect(cleared.body.affected).toBe(1);
    const leftover = db.prepare('SELECT today_date FROM videos WHERE id = ?').get(leftoverId) as { today_date: string };
    expect(leftover.today_date).not.toBe('');
  });

  it('completes a video atomically', async () => {
    const alice = await register('alice');
    const created = await api
      .post('/api/videos')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ youtube_id: 'completevid', title: 'Complete', status: 'watching' });
    db.prepare('UPDATE videos SET last_position_seconds = 123 WHERE id = ?').run(created.body.id);

    const completed = await api
      .post(`/api/videos/${created.body.id}/complete`)
      .set('Authorization', `Bearer ${alice.token}`);

    expect(completed.status).toBe(200);
    expect(completed.body.status).toBe('watched');
    expect(completed.body.last_position_seconds).toBe(0);
  });
});
