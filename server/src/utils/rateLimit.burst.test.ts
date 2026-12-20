import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('tryConsumeAskBurst', () => {
  const originalBurst = process.env.ASK_BURST_MAX;
  const originalWindow = process.env.ASK_BURST_WINDOW_MS;

  afterEach(() => {
    if (originalBurst === undefined) {
      delete process.env.ASK_BURST_MAX;
    } else {
      process.env.ASK_BURST_MAX = originalBurst;
    }
    if (originalWindow === undefined) {
      delete process.env.ASK_BURST_WINDOW_MS;
    } else {
      process.env.ASK_BURST_WINDOW_MS = originalWindow;
    }
    vi.resetModules();
  });

  beforeEach(() => {
    vi.resetModules();
  });

  it('allows up to ASK_BURST_MAX requests per window then rejects', async () => {
    process.env.ASK_BURST_MAX = '3';
    delete process.env.ASK_BURST_WINDOW_MS;
    const { tryConsumeAskBurst } = await import('./rateLimit');
    const uid = 9_000_001;
    expect(tryConsumeAskBurst(uid)).toEqual({ ok: true });
    expect(tryConsumeAskBurst(uid)).toEqual({ ok: true });
    expect(tryConsumeAskBurst(uid)).toEqual({ ok: true });
    const fourth = tryConsumeAskBurst(uid);
    expect(fourth.ok).toBe(false);
    if (!fourth.ok) {
      expect(fourth.retryAfterSec).toBeGreaterThan(0);
    }
  });

  it('disables burst when ASK_BURST_MAX is 0', async () => {
    process.env.ASK_BURST_MAX = '0';
    const { tryConsumeAskBurst } = await import('./rateLimit');
    const uid = 9_000_002;
    for (let i = 0; i < 5; i += 1) {
      expect(tryConsumeAskBurst(uid)).toEqual({ ok: true });
    }
  });
});
