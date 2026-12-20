import { z } from 'zod';

export const aiQualitySchema = z.enum(['fast', 'high']);
export type AiQuality = z.infer<typeof aiQualitySchema>;

const DEFAULT_FAST_MODEL = 'gemini-3.1-flash-lite';
const DEFAULT_HIGH_QUALITY_MODEL = 'gemini-3.5-flash';

export function getGeminiModelName(quality: AiQuality = 'fast'): string {
  if (quality === 'high') {
    return process.env.GEMINI_HIGH_QUALITY_MODEL?.trim() || DEFAULT_HIGH_QUALITY_MODEL;
  }
  return process.env.GEMINI_FAST_MODEL?.trim()
    || process.env.GEMINI_MODEL?.trim()
    || DEFAULT_FAST_MODEL;
}
