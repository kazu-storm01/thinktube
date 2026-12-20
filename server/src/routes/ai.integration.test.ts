import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const geminiMocks = vi.hoisted(() => ({
  modelNames: [] as string[],
}));

vi.mock('@google/generative-ai', () => ({
  SchemaType: {
    OBJECT: 'OBJECT',
    ARRAY: 'ARRAY',
    STRING: 'STRING',
    INTEGER: 'INTEGER',
  },
  GoogleGenerativeAI: class {
    getGenerativeModel(config: { model: string }) {
      geminiMocks.modelNames.push(config.model);
      return {
        async generateContent() {
          return {
            response: {
              text: () => JSON.stringify({
                opening: '番組を始めます。',
                bridges: [],
                closing: '番組を終わります。',
              }),
            },
          };
        },
        async generateContentStream() {
          return {
            stream: (async function* () {
              await new Promise(resolve => setTimeout(resolve, 20));
              yield { text: () => 'テスト応答' };
            })(),
          };
        },
      };
    }
  },
}));

describe('AI streaming integration', () => {
  let tempDir = '';
  let db: Database.Database;
  let api: request.SuperTest<request.Test>;
  let token = '';

  beforeAll(async () => {
    vi.resetModules();
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mypowerapp-ai-test-'));
    process.env.NODE_ENV = 'test';
    process.env.DB_PATH = path.join(tempDir, 'videos.db');
    process.env.JWT_SECRET = 'test-secret';
    process.env.GEMINI_API_KEY = 'test-key';
    process.env.GEMINI_FAST_MODEL = 'test-fast-model';
    process.env.GEMINI_HIGH_QUALITY_MODEL = 'test-high-model';

    const [{ app }, dbModule] = await Promise.all([
      import('../index'),
      import('../db'),
    ]);
    api = request(app);
    db = dbModule.default;

    const registered = await api.post('/api/auth/register').send({
      username: 'alice',
      password: 'secret123',
    });
    token = registered.body.token as string;
  });

  afterAll(async () => {
    db.close();
    await fs.rm(tempDir, { recursive: true, force: true });
    delete process.env.DB_PATH;
    delete process.env.JWT_SECRET;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_FAST_MODEL;
    delete process.env.GEMINI_HIGH_QUALITY_MODEL;
    vi.resetModules();
  });

  it('continues an ask stream after request body reception closes', async () => {
    const response = await api
      .post('/api/ask')
      .set('Authorization', `Bearer ${token}`)
      .send({
        youtubeId: 'dQw4w9WgXcQ',
        question: 'この動画の要点は？',
        currentTime: 0,
      });

    expect(response.status).toBe(200);
    expect(response.text).toContain('テスト応答');
    expect(response.text).toContain('"done":true');
    expect(geminiMocks.modelNames.at(-1)).toBe('test-fast-model');
  });

  it('continues a summary stream after request body reception closes', async () => {
    const response = await api
      .post('/api/summary')
      .set('Authorization', `Bearer ${token}`)
      .send({
        youtubeId: 'dQw4w9WgXcQ',
        length: 'short',
      });

    expect(response.status).toBe(200);
    expect(response.text).toContain('テスト応答');
    expect(response.text).toContain('"done":true');
  });

  it('uses the high-quality model only when explicitly requested', async () => {
    const response = await api
      .post('/api/ask')
      .set('Authorization', `Bearer ${token}`)
      .send({
        youtubeId: 'dQw4w9WgXcQ',
        question: '詳しく説明して',
        currentTime: 0,
        quality: 'high',
      });

    expect(response.status).toBe(200);
    expect(geminiMocks.modelNames.at(-1)).toBe('test-high-model');
  });

  it('does not satisfy a high-quality summary request from the fast cache', async () => {
    db.prepare(`
      INSERT INTO videos (
        user_id, youtube_id, title, summary, summary_generated_at, summary_length
      ) VALUES (1, 'highCache01', 'Cached video', 'cached summary', '2026-01-01', 'short')
    `).run();

    const response = await api
      .post('/api/summary')
      .set('Authorization', `Bearer ${token}`)
      .send({
        youtubeId: 'highCache01',
        length: 'short',
        quality: 'high',
      });

    expect(response.status).toBe(200);
    expect(response.text).toContain('テスト応答');
    expect(geminiMocks.modelNames.at(-1)).toBe('test-high-model');
  });

  it('returns a validated education radio script', async () => {
    const response = await api
      .post('/api/radio/script')
      .set('Authorization', `Bearer ${token}`)
      .send({
        programName: 'テスト番組',
        items: [{
          youtubeId: 'dQw4w9WgXcQ',
          title: 'テスト動画',
        }],
      });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      opening: '番組を始めます。',
      bridges: [],
      closing: '番組を終わります。',
    });
  });
});
