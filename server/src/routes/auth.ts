import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import db from '../db';
import { isSqliteError } from '../utils/errors';
import { authenticateJWT } from '../middleware/auth';
import { parseRequest, sendValidationError } from '../utils/validation';

const router = Router();

const BCRYPT_ROUNDS = 10;
const TOKEN_EXPIRY = '1d'; // 1日間有効
const REFRESH_EXPIRY_DAYS = 30; // リフレッシュトークンは30日間有効
const LOGIN_FAIL_LIMIT = 10;
const LOGIN_WINDOW_MS = 5 * 60 * 1000;
// IP単位の総失敗数も別枠で制限する。username を変えるパスワードスプレーが
// IP:username キーだけだと回避できるため、IP 全体の上限を併設する。
const LOGIN_IP_FAIL_LIMIT = 30;
const REGISTER_LIMIT = 8;
const REGISTER_WINDOW_MS = 10 * 60 * 1000;
const REFRESH_FAIL_LIMIT = 20;
const REFRESH_WINDOW_MS = 5 * 60 * 1000;
const LINK_NONCE_LIMIT = 20;
const LINK_NONCE_WINDOW_MS = 60 * 1000;

type LimitBucket = { count: number; resetAt: number };
const loginFailBuckets = new Map<string, LimitBucket>();
const loginIpFailBuckets = new Map<string, LimitBucket>();
const registerBuckets = new Map<string, LimitBucket>();
const refreshFailBuckets = new Map<string, LimitBucket>();
const linkNonceBuckets = new Map<string, LimitBucket>();

// 期限切れエントリを掃除する。これを呼ばないと攻撃で多数の異なるキーを
// 投げられた際にメモリが際限なく増える。
function pruneExpiredBuckets(now: number): void {
  for (const buckets of [loginFailBuckets, loginIpFailBuckets, registerBuckets, refreshFailBuckets, linkNonceBuckets]) {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  }
}

function consumeLimit(buckets: Map<string, LimitBucket>, key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const current = buckets.get(key);
  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }
  current.count += 1;
  buckets.set(key, current);
  return current.count > limit;
}

function isLimited(buckets: Map<string, LimitBucket>, key: string, limit: number): boolean {
  const now = Date.now();
  const current = buckets.get(key);
  if (!current || current.resetAt <= now) return false;
  return current.count > limit;
}

// ── リンク用 nonce ストア（5分で自動期限切れ） ──────────────────────────
const NONCE_TTL = 5 * 60 * 1000;
const linkNonces = new Map<string, { userId: number; expires: number }>();
const oauthCodes = new Map<string, { userId: number; username: string; expires: number }>();

const passwordSchema = z.string()
  .min(6, 'パスワードは6文字以上で入力してください')
  .refine(password => Buffer.byteLength(password, 'utf8') <= 72, {
    message: 'パスワードはUTF-8で72バイト以内にしてください',
  });

const registerSchema = z.object({
  username: z.string().trim().min(2, 'ユーザー名は2〜30文字で入力してください').max(30, 'ユーザー名は2〜30文字で入力してください'),
  password: passwordSchema,
});

const loginSchema = z.object({
  username: z.string().trim().min(1, 'ユーザー名とパスワードを入力してください'),
  password: z.string()
    .min(1, 'ユーザー名とパスワードを入力してください')
    .refine(password => Buffer.byteLength(password, 'utf8') <= 72, {
      message: 'パスワードはUTF-8で72バイト以内にしてください',
    }),
});
const INVALID_LOGIN_MESSAGE = 'ユーザー名またはパスワードが間違っています';

const refreshSchema = z.object({
  refreshToken: z.string().trim().min(1, 'リフレッシュトークンが必要です'),
});

const oauthExchangeSchema = z.object({
  code: z.string().trim().min(1, '認証コードが必要です'),
});
const profileSchema = z.object({
  displayName: z.string()
    .trim()
    .min(1, '表示名を入力してください')
    .max(30, '表示名は30文字以内で入力してください')
    .refine(
      value => Array.from(value).every(character => {
        const codePoint = character.codePointAt(0) ?? 0;
        return codePoint >= 32 && codePoint !== 127;
      }),
      '表示名に使用できない文字が含まれています',
    ),
});

function cleanExpiredNonces() {
  const now = Date.now();
  for (const [k, v] of linkNonces) {
    if (v.expires < now) linkNonces.delete(k);
  }
}

function cleanExpiredOAuthCodes() {
  const now = Date.now();
  for (const [k, v] of oauthCodes) {
    if (v.expires < now) oauthCodes.delete(k);
  }
}

function makeRefreshTokenHash(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function makeOAuthCode(userId: number, username: string): string {
  cleanExpiredOAuthCodes();
  const code = crypto.randomBytes(32).toString('hex');
  oauthCodes.set(code, { userId, username, expires: Date.now() + NONCE_TTL });
  return code;
}

function makeToken(userId: number, username: string): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET が設定されていません');
  return jwt.sign({ id: userId, username }, secret, { expiresIn: TOKEN_EXPIRY, algorithm: 'HS256' });
}

const issueRefreshToken = db.transaction((userId: number, tokenHash: string, expiresAt: string) => {
  // 古いトークンをクリーン（1ユーザーあたり最大5トークン）
  db.prepare('DELETE FROM refresh_tokens WHERE user_id = ? AND id NOT IN (SELECT id FROM refresh_tokens WHERE user_id = ? ORDER BY created_at DESC LIMIT 4)').run(userId, userId);
  db.prepare('INSERT INTO refresh_tokens (user_id, token, expires_at) VALUES (?, ?, ?)').run(userId, tokenHash, expiresAt);
});

function makeRefreshToken(userId: number): string {
  const token = crypto.randomBytes(48).toString('hex');
  const tokenHash = makeRefreshTokenHash(token);
  const expiresAt = (
    db.prepare("SELECT datetime('now', 'localtime', ?) AS expiresAt")
      .get(`+${REFRESH_EXPIRY_DAYS} days`) as { expiresAt: string }
  ).expiresAt;
  issueRefreshToken(userId, tokenHash, expiresAt);
  return token;
}

// ── ユーザー登録 ────────────────────────────────────────────────────────
// POST /api/auth/register
// Body: { username: string, password: string }
router.post('/register', async (req: Request, res: Response) => {
  let parsedBody: z.infer<typeof registerSchema>;
  try {
    parsedBody = parseRequest(registerSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }

  const { username, password } = parsedBody;
  const registerKey = req.ip ?? req.socket.remoteAddress ?? 'unknown';
  if (consumeLimit(registerBuckets, registerKey, REGISTER_LIMIT, REGISTER_WINDOW_MS)) {
    return res.status(429).json({ error: '登録の試行回数が多すぎます。しばらくしてから再試行してください' });
  }

  try {
    const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const result = db
      .prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)')
      .run(username.trim(), hash);

    const userId = Number(result.lastInsertRowid);
    const token = makeToken(userId, username.trim());
    const refreshToken = makeRefreshToken(userId);
    return res.status(201).json({ token, refreshToken, username: username.trim() });
  } catch (e: unknown) {
    if (isSqliteError(e) && e.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(400).json({ error: '登録に失敗しました' });
    }
    return res.status(500).json({ error: '登録に失敗しました' });
  }
});

// ── ログイン ─────────────────────────────────────────────────────────────
// POST /api/auth/login
// Body: { username: string, password: string }
router.post('/login', async (req: Request, res: Response) => {
  let parsedBody: z.infer<typeof loginSchema>;
  try {
    parsedBody = parseRequest(loginSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }

  const { username, password } = parsedBody;
  const clientIp = req.ip ?? req.socket.remoteAddress ?? 'unknown';
  const normalizedUsername = username.trim();
  const loginKey = `${clientIp}:${normalizedUsername.toLowerCase()}`;
  // 失敗は「IP:username 単位」と「IP 単位」の両方に計上する。
  const recordLoginFailure = () => {
    consumeLimit(loginFailBuckets, loginKey, LOGIN_FAIL_LIMIT, LOGIN_WINDOW_MS);
    consumeLimit(loginIpFailBuckets, clientIp, LOGIN_IP_FAIL_LIMIT, LOGIN_WINDOW_MS);
  };
  if (
    isLimited(loginFailBuckets, loginKey, LOGIN_FAIL_LIMIT) ||
    isLimited(loginIpFailBuckets, clientIp, LOGIN_IP_FAIL_LIMIT)
  ) {
    return res.status(429).json({ error: '試行回数が多すぎます。しばらくしてから再試行してください' });
  }

  const user = db
    .prepare('SELECT id, username, password_hash FROM users WHERE username = ?')
    .get(normalizedUsername) as { id: number; username: string; password_hash: string | null } | undefined;

  if (!user) {
    recordLoginFailure();
    return res.status(401).json({ error: INVALID_LOGIN_MESSAGE });
  }

  if (!user.password_hash) {
    recordLoginFailure();
    return res.status(401).json({ error: INVALID_LOGIN_MESSAGE });
  }

  const valid = await bcrypt.compare(password, user.password_hash);
  if (!valid) {
    recordLoginFailure();
    return res.status(401).json({ error: INVALID_LOGIN_MESSAGE });
  }

  loginFailBuckets.delete(loginKey);
  const token = makeToken(user.id, user.username);
  const refreshToken = makeRefreshToken(user.id);
  return res.json({ token, refreshToken, username: user.username });
});

// ── Google OAuth callback (authorization code flow) ───────────────────────
// GET /api/auth/google/callback  ← Google がリダイレクトしてくるエンドポイント
router.get('/google/callback', async (req: Request, res: Response) => {
  const { code: googleCode, state, error } = req.query as Record<string, string>;
  const frontendUrl = process.env.FRONTEND_URL ?? 'http://localhost:5173';

  // state が "link:stateKey:nonce" の場合はアカウント連携モード
  const isLink = (state ?? '').startsWith('link:');
  const fail = (msg: string) =>
    res.redirect(`${frontendUrl}/#state=${encodeURIComponent(state ?? '')}&error=${encodeURIComponent(msg)}`);

  if (error || !googleCode) return fail('cancelled');

  try {
    const backendUrl = process.env.BACKEND_URL ?? 'http://localhost:3003';
    const redirectUri = `${backendUrl}/api/auth/google/callback`;

    // コードをアクセストークンに交換
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: googleCode,
        client_id: process.env.GOOGLE_CLIENT_ID ?? '',
        client_secret: process.env.GOOGLE_CLIENT_SECRET ?? '',
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });
    if (!tokenRes.ok) {
      const body = await tokenRes.text().catch(() => '(unreadable)');
      // eslint-disable-next-line no-console
      console.error('Google token exchange failed:', tokenRes.status, body);
      return fail('token_exchange_failed');
    }

    const tokenJson = await tokenRes.json() as { access_token?: string };
    const access_token = tokenJson.access_token;
    if (!access_token) {
      // eslint-disable-next-line no-console
      console.error('No access_token in Google response:', tokenJson);
      return fail('no_access_token');
    }

    // ユーザー情報取得
    const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${access_token}` },
    });
    if (!userRes.ok) return fail('userinfo_failed');

    const payload = await userRes.json() as { sub?: string; name?: string; email?: string; email_verified?: boolean };
    if (!payload.sub) return fail('invalid_user');

    const googleId = payload.sub;
    const email    = payload.email ?? '';
    const name     = payload.name ?? payload.email?.split('@')[0] ?? `user_${googleId.slice(-6)}`;

    // ── アカウント連携モード ────────────────────────────────────────────
    if (isLink) {
      // state = "link:stateKey:nonce" → nonce を取り出して検証
      const parts = (state ?? '').split(':');
      const nonce = parts.slice(2).join(':');
      cleanExpiredNonces();
      const entry = linkNonces.get(nonce);
      if (!entry) return fail('invalid_link_token');
      linkNonces.delete(nonce);
      const linkUserId = entry.userId;

      const existingGoogleUser = db
        .prepare('SELECT id FROM users WHERE google_id = ? AND id != ?')
        .get(googleId, linkUserId) as { id: number } | undefined;
      if (existingGoogleUser) {
        return fail('google_already_linked');
      }

      const linkUser = db
        .prepare('SELECT id, username FROM users WHERE id = ?')
        .get(linkUserId) as { id: number; username: string } | undefined;
      if (!linkUser) return fail('user_not_found');

      db.prepare("UPDATE users SET google_id = ?, email = COALESCE(NULLIF(email,''), ?) WHERE id = ?")
        .run(googleId, email, linkUserId);

      return res.redirect(
        `${frontendUrl}/#state=${encodeURIComponent(state ?? '')}&google_linked=true&google_user=${encodeURIComponent(linkUser.username)}`
      );
    }

    // ── 通常ログインモード ──────────────────────────────────────────────
    // google_id 一致のみで照合する。メール一致による自動連携は乗っ取り経路に
    // なるため行わない（既存アカウントへの連携は要ログインの link-nonce 経路のみ）。
    let user = db
      .prepare('SELECT id, username FROM users WHERE google_id = ?')
      .get(googleId) as { id: number; username: string } | undefined;

    if (!user) {
      let username = name.slice(0, 30);
      let suffix = 0;
      while (db.prepare('SELECT id FROM users WHERE username = ?').get(username)) {
        suffix += 1;
        username = `${name.slice(0, 27)}_${suffix}`;
      }
      const result = db
        .prepare('INSERT INTO users (username, password_hash, google_id, email) VALUES (?, NULL, ?, ?)')
        .run(username, googleId, email);
      user = { id: Number(result.lastInsertRowid), username };
    }

    const oauthCode = makeOAuthCode(user.id, user.username);
    return res.redirect(
      `${frontendUrl}/#state=${encodeURIComponent(state ?? '')}&oauth_code=${encodeURIComponent(oauthCode)}&google_user=${encodeURIComponent(user.username)}`
    );
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('Google callback error:', e);
    return fail('server_error');
  }
});

// ── OAuth 一回限りコード交換 ────────────────────────────────────────────
// POST /api/auth/oauth/exchange
// Body: { code: string }
router.post('/oauth/exchange', (req: Request, res: Response) => {
  let parsedBody: z.infer<typeof oauthExchangeSchema>;
  try {
    parsedBody = parseRequest(oauthExchangeSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }

  cleanExpiredOAuthCodes();
  const entry = oauthCodes.get(parsedBody.code);
  oauthCodes.delete(parsedBody.code);

  if (!entry) {
    return res.status(401).json({ error: 'Googleログインの有効期限が切れました' });
  }

  const token = makeToken(entry.userId, entry.username);
  const refreshToken = makeRefreshToken(entry.userId);
  return res.json({ token, refreshToken, username: entry.username });
});

// ── リンク用 nonce 発行 ──────────────────────────────────────────────────
// POST /api/auth/link-nonce  (認証必須)
// JWT をクライアントから state に載せる代わりに、短命 nonce をサーバーで管理する
router.post('/link-nonce', authenticateJWT, (req: Request, res: Response) => {
  const clientIp = req.ip ?? req.socket.remoteAddress ?? 'unknown';
  const nonceKey = `${req.user!.id}:${clientIp}`;
  if (consumeLimit(linkNonceBuckets, nonceKey, LINK_NONCE_LIMIT, LINK_NONCE_WINDOW_MS)) {
    return res.status(429).json({ error: 'nonce発行の上限に達しました。しばらくしてから再試行してください' });
  }
  cleanExpiredNonces();
  const nonce = crypto.randomBytes(24).toString('hex');
  linkNonces.set(nonce, { userId: req.user!.id, expires: Date.now() + NONCE_TTL });
  res.json({ nonce });
});

// ── 現在のユーザー情報 ────────────────────────────────────────────────────
// GET /api/auth/me  (認証必須)
router.get('/me', authenticateJWT, (req: Request, res: Response) => {
  const user = db.prepare('SELECT id, username, display_name FROM users WHERE id = ?')
    .get(req.user!.id) as { id: number; username: string; display_name: string } | undefined;
  if (!user) return res.status(404).json({ error: 'ユーザーが見つかりません' });
  return res.json({
    id: user.id,
    username: user.username,
    displayName: user.display_name || user.username,
  });
});

router.patch('/me', authenticateJWT, (req: Request, res: Response) => {
  let parsedBody: z.infer<typeof profileSchema>;
  try {
    parsedBody = parseRequest(profileSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) return;
    throw error;
  }

  db.prepare('UPDATE users SET display_name = ? WHERE id = ?')
    .run(parsedBody.displayName, req.user!.id);
  return res.json({
    id: req.user!.id,
    username: req.user!.username,
    displayName: parsedBody.displayName,
  });
});

// ── リフレッシュトークン ─────────────────────────────────────────────────
// POST /api/auth/refresh
// Body: { refreshToken: string }
router.post('/refresh', (req: Request, res: Response) => {
  let parsedBody: z.infer<typeof refreshSchema>;
  try {
    parsedBody = parseRequest(refreshSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }
  const { refreshToken } = parsedBody;
  const refreshTokenHash = makeRefreshTokenHash(refreshToken);
  const refreshKey = req.ip ?? req.socket.remoteAddress ?? 'unknown';
  if (isLimited(refreshFailBuckets, refreshKey, REFRESH_FAIL_LIMIT)) {
    return res.status(429).json({ error: '試行回数が多すぎます。しばらくしてから再試行してください' });
  }

  const row = db.prepare(
    `SELECT rt.id, rt.user_id, rt.expires_at, u.username,
            rt.expires_at <= datetime('now', 'localtime') AS expired
     FROM refresh_tokens rt
     JOIN users u ON rt.user_id = u.id
     WHERE rt.token = ?`
  ).get(refreshTokenHash) as {
    id: number;
    user_id: number;
    expires_at: string;
    username: string;
    expired: number;
  } | undefined;

  if (!row) {
    consumeLimit(refreshFailBuckets, refreshKey, REFRESH_FAIL_LIMIT, REFRESH_WINDOW_MS);
    return res.status(401).json({ error: '無効なリフレッシュトークンです' });
  }

  // 期限切れチェック
  if (row.expired === 1) {
    consumeLimit(refreshFailBuckets, refreshKey, REFRESH_FAIL_LIMIT, REFRESH_WINDOW_MS);
    db.prepare('DELETE FROM refresh_tokens WHERE id = ?').run(row.id);
    return res.status(401).json({ error: 'リフレッシュトークンが期限切れです' });
  }

  refreshFailBuckets.delete(refreshKey);
  // 旧トークンを削除し、新しいペアを発行（ローテーション）
  db.prepare('DELETE FROM refresh_tokens WHERE id = ?').run(row.id);
  const newToken = makeToken(row.user_id, row.username);
  const newRefreshToken = makeRefreshToken(row.user_id);

  return res.json({ token: newToken, refreshToken: newRefreshToken, username: row.username });
});

// ── 期限切れリフレッシュトークンの定期クリーン ────────────────────────────
// POST /api/auth/logout
// Body: { refreshToken: string }
router.post('/logout', (req: Request, res: Response) => {
  let parsedBody: z.infer<typeof refreshSchema>;
  try {
    parsedBody = parseRequest(refreshSchema, req.body);
  } catch (error: unknown) {
    if (sendValidationError(res, error)) {
      return;
    }
    throw error;
  }

  const refreshTokenHash = makeRefreshTokenHash(parsedBody.refreshToken);
  db.prepare('DELETE FROM refresh_tokens WHERE token = ?').run(refreshTokenHash);

  return res.json({ ok: true });
});

if (process.env.NODE_ENV !== 'test') {
  setInterval(() => {
    db.prepare("DELETE FROM refresh_tokens WHERE expires_at < datetime('now', 'localtime')").run();
    pruneExpiredBuckets(Date.now());
  }, 60 * 60 * 1000);
}

export default router;
