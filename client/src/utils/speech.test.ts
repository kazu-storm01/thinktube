// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cancelSpeech, speak } from './speech';

class FakeUtterance {
  text: string;
  lang = '';
  voice: SpeechSynthesisVoice | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(text: string) {
    this.text = text;
  }
}

describe('speech', () => {
  let current: FakeUtterance | null;

  beforeEach(() => {
    current = null;
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speak: vi.fn((utterance: FakeUtterance) => { current = utterance; }),
        cancel: vi.fn(),
        getVoices: vi.fn(() => []),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });
  });

  afterEach(() => {
    cancelSpeech();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('resolves when speech ends', async () => {
    const pending = speak('こんにちは');
    current?.onend?.();
    await expect(pending).resolves.toBe('ended');
  });

  it('resolves immediately when cancelled', async () => {
    const pending = speak('こんにちは');
    cancelSpeech();
    await expect(pending).resolves.toBe('cancelled');
  });

  it('resolves when speech synthesis reports an error', async () => {
    const pending = speak('こんにちは');
    current?.onerror?.();
    await expect(pending).resolves.toBe('error');
  });

  it('does not let an old utterance finish a newer one', async () => {
    const first = speak('一本目');
    const firstUtterance = current;
    const second = speak('二本目');

    firstUtterance?.onend?.();
    await expect(first).resolves.toBe('cancelled');
    expect(current?.text).toBe('二本目');

    current?.onend?.();
    await expect(second).resolves.toBe('ended');
  });

  it('times out without blocking playback', async () => {
    vi.useFakeTimers();
    const pending = speak('こんにちは', 100);
    await vi.advanceTimersByTimeAsync(100);
    await expect(pending).resolves.toBe('timeout');
  });
});
