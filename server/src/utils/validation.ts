import type { Response } from 'express';
import { z, ZodError } from 'zod';

export class RequestValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RequestValidationError';
  }
}

export function parseRequest<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) {
    return result.data;
  }

  throw new RequestValidationError(formatZodError(result.error));
}

export function sendValidationError(res: Response, error: unknown): boolean {
  if (!(error instanceof RequestValidationError)) {
    return false;
  }

  res.status(400).json({ error: error.message });
  return true;
}

function formatZodError(error: ZodError): string {
  const firstIssue = error.issues[0];
  if (!firstIssue) {
    return '入力内容を確認してください';
  }

  return firstIssue.message;
}

export const positiveIntSchema = z.coerce.number().int().positive('ID が不正です');

/** カンマ区切りのタグ文字列を配列に変換（前後の空白と空要素は除去） */
export function parseTags(tags: string): string[] {
  return tags.split(',').map(t => t.trim()).filter(Boolean);
}

/** YouTube ID: 11文字の英数・ハイフン・アンダースコア */
export const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/** youtubeId, videoTitle, videoChannel から Gemini プロンプト用のメタブロックを組み立てる */
export function buildMetaBlock(videoTitle?: string, videoChannel?: string): string {
  const lines: string[] = [];
  if (videoTitle?.trim()) lines.push(`動画タイトル: ${videoTitle.trim()}`);
  if (videoChannel?.trim()) lines.push(`チャンネル: ${videoChannel.trim()}`);
  return lines.length > 0 ? `\n\n【動画メタデータ】\n${lines.join('\n')}` : '';
}
