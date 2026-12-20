import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import path from 'path';
import videosRouter from './routes/videos';
import youtubeRouter from './routes/youtube';
import playlistsRouter from './routes/playlists';
import notesRouter from './routes/notes';
import askRouter from './routes/ask';
import summaryRouter from './routes/summary';
import quizRouter from './routes/quiz';
import flashcardsRouter from './routes/flashcards';
import actionsRouter from './routes/actions';
import radioRouter from './routes/radio';
import subscriptionsRouter from './routes/subscriptions';
import ghostRouter from './routes/ghost';
import authRouter from './routes/auth';
import db from './db';

const PORT = Number(process.env.PORT) || 3003;
const isProd = process.env.NODE_ENV === 'production';

function validateJwtSecret(): void {
  if (process.env.NODE_ENV === 'test') return;

  const secret = process.env.JWT_SECRET ?? '';
  const weakSecrets = new Set([
    'test-secret',
    'change-me',
    'your_jwt_secret',
    'your-very-long-random-secret-here',
    'change-this-to-a-long-random-secret',
  ]);
  const invalid = !secret || secret.length < 32 || weakSecrets.has(secret);
  if (!invalid) return;

  const message = 'JWT_SECRET must be a random string of at least 32 characters.';
  if (isProd) {
    throw new Error(message);
  }
  process.stderr.write(`Warning: ${message}\n`);
}

export function createApp() {
  validateJwtSecret();

  const app = express();

  // リバースプロキシ背後で運用する場合のみ TRUST_PROXY を設定する。
  // 直アクセス（プロキシ無し）で有効にすると X-Forwarded-For を偽装され、
  // レート制限のキー（req.ip）をすり抜けられるため既定は無効。
  // 例: TRUST_PROXY=1（前段プロキシ1段）/ TRUST_PROXY=true / TRUST_PROXY=10.0.0.0/8
  const trustProxy = process.env.TRUST_PROXY;
  if (trustProxy) {
    app.set('trust proxy', trustProxy === 'true' ? true : /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);
  }

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'", 'https://www.youtube.com', 'https://s.ytimg.com'],
        'style-src': ["'self'", "'unsafe-inline'"],
        'img-src': ["'self'", 'data:', 'https:', 'http:'],
        'connect-src': ["'self'", 'https://www.googleapis.com', 'https://oauth2.googleapis.com', 'https://www.youtube.com'],
        'frame-src': ['https://www.youtube.com', 'https://www.youtube-nocookie.com'],
        'frame-ancestors': ["'none'"],
        // HTTPS（Caddy リバースプロキシ）で運用するため、http のサブリソースを
        // https へ自動昇格させる（useDefaults の既定どおり有効）。これがないと
        // DB に残る http のサムネイルURL等が混在コンテンツとしてブロックされる。
      },
    },
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: false,
  }));

  // CORS: 開発時のみローカルの Vite オリジンを許可。本番はサーバーが静的ファイルを配信するため不要。
  if (!isProd) {
    app.use(cors({
      origin: [
        'http://localhost:5173',
        'http://localhost:5174',
        'http://127.0.0.1:5173',
        'http://127.0.0.1:5174',
      ],
    }));
  } else if (process.env.CORS_ORIGIN) {
    // 本番でリバースプロキシ経由の場合など、明示的に指定することも可能
    app.use(cors({ origin: process.env.CORS_ORIGIN.split(',').map(s => s.trim()).filter(Boolean) }));
  }

  app.use(express.json({ limit: '1mb' }));

  app.use('/api/auth', authRouter);
  app.use('/api/videos', videosRouter);
  app.use('/api/youtube', youtubeRouter);
  app.use('/api/playlists', playlistsRouter);
  app.use('/api/notes', notesRouter);
  app.use('/api/ask', askRouter);
  app.use('/api/summary', summaryRouter);
  app.use('/api/quiz', quizRouter);
  app.use('/api/flashcards', flashcardsRouter);
  app.use('/api/actions', actionsRouter);
  app.use('/api/radio', radioRouter);
  app.use('/api/subscriptions', subscriptionsRouter);
  app.use('/api/ghost', ghostRouter);

  app.get('/health', (_req, res) => {
    try {
      db.prepare('SELECT 1').get();
      res.json({ status: 'ok', db: 'ok' });
    } catch {
      res.status(503).json({ status: 'error', db: 'error' });
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  if (isProd) {
    const clientDist = path.join(__dirname, '../public');

    app.get('/sw.js', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Service-Worker-Allowed', '/');
      res.sendFile(path.join(clientDist, 'sw.js'));
    });

    app.use(express.static(clientDist));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  return app;
}

export const app = createApp();

if (process.env.NODE_ENV !== 'test') {
  app.listen(PORT, () => {
    process.stdout.write(`Server running on http://localhost:${PORT}\n`);
  });
}
