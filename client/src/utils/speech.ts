export type SpeechResult = 'ended' | 'cancelled' | 'error' | 'timeout' | 'unsupported';

let preferredVoice: SpeechSynthesisVoice | null = null;
let activeCancel: (() => void) | null = null;
let speechSequence = 0;

export function isSpeechSupported(): boolean {
  return typeof window !== 'undefined'
    && typeof window.speechSynthesis?.speak === 'function'
    && typeof SpeechSynthesisUtterance !== 'undefined';
}

export function primeSpeechVoices(): () => void {
  if (!isSpeechSupported()) return () => {};

  const pickVoice = () => {
    preferredVoice = window.speechSynthesis.getVoices()
      .find(voice => voice.lang.toLowerCase().startsWith('ja')) ?? null;
  };
  pickVoice();
  window.speechSynthesis.addEventListener('voiceschanged', pickVoice);
  return () => window.speechSynthesis.removeEventListener('voiceschanged', pickVoice);
}

export function cancelSpeech(): void {
  speechSequence += 1;
  activeCancel?.();
  activeCancel = null;
  if (isSpeechSupported()) window.speechSynthesis.cancel();
}

export function speak(text: string, timeoutMs = 30_000): Promise<SpeechResult> {
  if (!isSpeechSupported()) return Promise.resolve('unsupported');
  if (!text.trim()) return Promise.resolve('ended');

  cancelSpeech();
  const sequence = speechSequence;

  return new Promise(resolve => {
    let settled = false;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'ja-JP';
    if (preferredVoice) utterance.voice = preferredVoice;

    const finish = (result: SpeechResult) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (activeCancel === cancelCurrent) activeCancel = null;
      utterance.onend = null;
      utterance.onerror = null;
      resolve(result);
    };
    const cancelCurrent = () => finish('cancelled');
    activeCancel = cancelCurrent;

    utterance.onend = () => {
      if (sequence !== speechSequence) return;
      finish('ended');
    };
    utterance.onerror = () => {
      if (sequence !== speechSequence) return;
      finish('error');
    };
    const timer = window.setTimeout(() => {
      if (sequence !== speechSequence) return;
      window.speechSynthesis.cancel();
      finish('timeout');
    }, timeoutMs);

    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      finish('error');
    }
  });
}
