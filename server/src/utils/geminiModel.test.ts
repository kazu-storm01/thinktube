import { afterEach, describe, expect, it } from 'vitest';
import { getGeminiModelName } from './geminiModel';

describe('getGeminiModelName', () => {
  const originalFast = process.env.GEMINI_FAST_MODEL;
  const originalHigh = process.env.GEMINI_HIGH_QUALITY_MODEL;
  const originalLegacy = process.env.GEMINI_MODEL;

  afterEach(() => {
    if (originalFast === undefined) delete process.env.GEMINI_FAST_MODEL;
    else process.env.GEMINI_FAST_MODEL = originalFast;
    if (originalHigh === undefined) delete process.env.GEMINI_HIGH_QUALITY_MODEL;
    else process.env.GEMINI_HIGH_QUALITY_MODEL = originalHigh;
    if (originalLegacy === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = originalLegacy;
  });

  it('uses current stable defaults', () => {
    delete process.env.GEMINI_FAST_MODEL;
    delete process.env.GEMINI_HIGH_QUALITY_MODEL;
    delete process.env.GEMINI_MODEL;
    expect(getGeminiModelName('fast')).toBe('gemini-3.1-flash-lite');
    expect(getGeminiModelName('high')).toBe('gemini-3.5-flash');
  });

  it('uses separate configured models for each quality', () => {
    process.env.GEMINI_FAST_MODEL = 'fast-model';
    process.env.GEMINI_HIGH_QUALITY_MODEL = 'high-model';
    expect(getGeminiModelName('fast')).toBe('fast-model');
    expect(getGeminiModelName('high')).toBe('high-model');
  });
});
