import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { generateRadioScript, type RadioScript } from '../api';
import type { Video } from '../types';
import { cancelSpeech, isSpeechSupported, primeSpeechVoices, speak } from '../utils/speech';

export type RadioStage = 'off' | 'preparing' | 'opening' | 'playing' | 'bridge' | 'closing' | 'degraded';

interface Options {
  initialEnabled: boolean;
  eligible: boolean;
  videos: Video[];
  programName: string;
  playerRef: RefObject<YTPlayer | null>;
  onError: (message: string) => void;
  onInfo: (message: string) => void;
  onEnabled: () => void;
}

const PREPARE_TIMEOUT_MS = 4_000;
const SPEECH_UNAVAILABLE_MESSAGE = 'この端末では読み上げを利用できないため、通常再生を続けます';

export function useEducationRadio({
  initialEnabled,
  eligible,
  videos,
  programName,
  playerRef,
  onError,
  onInfo,
  onEnabled,
}: Options) {
  const [enabled, setEnabledState] = useState(initialEnabled && eligible);
  const [stage, setStage] = useState<RadioStage>(initialEnabled && eligible ? 'preparing' : 'off');
  const [djText, setDjText] = useState('');
  const scriptRef = useRef<RadioScript | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const requestSequenceRef = useRef(0);
  const sessionRef = useRef(0);
  const scriptPromiseRef = useRef<Promise<RadioScript | null>>(Promise.resolve(null));
  const startupPendingRef = useRef(initialEnabled && eligible);
  const unsupportedNotifiedRef = useRef(false);

  const invalidateActiveWork = useCallback((nextStage: RadioStage = 'off') => {
    sessionRef.current += 1;
    requestSequenceRef.current += 1;
    requestRef.current?.abort();
    requestRef.current = null;
    cancelSpeech();
    setDjText('');
    setStage(nextStage);
  }, []);

  const loadScript = useCallback(() => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    const requestSequence = ++requestSequenceRef.current;
    const request = generateRadioScript({
      programName,
      items: videos.map(video => ({
        youtubeId: video.youtube_id,
        title: video.title,
        channel: video.channel_name || undefined,
        summary: video.summary?.trim() || undefined,
      })),
    }, controller.signal)
      .then(script => {
        if (requestSequenceRef.current !== requestSequence || controller.signal.aborted) return null;
        scriptRef.current = script;
        requestRef.current = null;
        if (!startupPendingRef.current) setStage('playing');
        return script;
      })
      .catch(() => {
        if (controller.signal.aborted || requestSequenceRef.current !== requestSequence) return null;
        scriptRef.current = null;
        requestRef.current = null;
        setStage('degraded');
        onError('教育ラジオの台本を生成できませんでした。通常再生を続けます');
        return null;
      });
    scriptPromiseRef.current = request;
    return request;
  }, [onError, programName, videos]);

  useEffect(() => {
    if (!enabled || !eligible) return;
    const cleanupVoices = primeSpeechVoices();
    loadScript();
    return cleanupVoices;
  }, [eligible, enabled, loadScript]);

  useEffect(() => () => invalidateActiveWork(), [invalidateActiveWork]);

  const setEnabled = useCallback((next: boolean) => {
    if (!eligible || next === enabled) return;
    invalidateActiveWork(next ? 'preparing' : 'off');
    scriptRef.current = null;
    startupPendingRef.current = false;
    setEnabledState(next);
    if (next) onEnabled();
  }, [eligible, enabled, invalidateActiveWork, onEnabled]);

  const notifySpeechUnavailable = useCallback(() => {
    if (unsupportedNotifiedRef.current) return;
    unsupportedNotifiedRef.current = true;
    onInfo(SPEECH_UNAVAILABLE_MESSAGE);
  }, [onInfo]);

  const speakForStage = useCallback(async (text: string, speechStage: RadioStage): Promise<boolean> => {
    if (!text || !enabled) return true;
    const session = sessionRef.current;
    setStage(speechStage);
    setDjText(text);
    const result = await speak(text);
    if (session !== sessionRef.current || !enabled) return false;
    setDjText('');
    if (result === 'unsupported' || result === 'error' || result === 'timeout') {
      setStage('degraded');
      notifySpeechUnavailable();
    }
    return true;
  }, [enabled, notifySpeechUnavailable]);

  const handlePlayerReady = useCallback(async () => {
    if (!enabled || !eligible || !startupPendingRef.current) return;
    startupPendingRef.current = false;
    const session = sessionRef.current;
    try {
      playerRef.current?.pauseVideo?.();
    } catch {
      // YouTube Playerの準備状態によってはpauseできないため、通常の開始処理を続ける。
    }
    setStage('preparing');

    if (!isSpeechSupported()) {
      setStage('degraded');
      notifySpeechUnavailable();
      playerRef.current?.playVideo?.();
      return;
    }

    const timeout = new Promise<null>(resolve => {
      window.setTimeout(() => resolve(null), PREPARE_TIMEOUT_MS);
    });
    const pendingScript = requestRef.current ? scriptPromiseRef.current : loadScript();
    const script = await Promise.race([pendingScript, timeout]);
    if (session !== sessionRef.current || !enabled) return;
    if (!script) {
      setStage(scriptRef.current ? 'playing' : 'degraded');
      playerRef.current?.playVideo?.();
      return;
    }

    const canContinue = await speakForStage(script.opening, 'opening');
    if (canContinue && session === sessionRef.current) {
      setStage('playing');
      playerRef.current?.playVideo?.();
    }
  }, [eligible, enabled, loadScript, notifySpeechUnavailable, playerRef, speakForStage]);

  const runNaturalAdvance = useCallback((fromIndex: number, nextIndex: number, advance: () => void) => {
    if (!enabled) {
      advance();
      return;
    }
    const bridgeIndex = nextIndex === fromIndex + 1 ? fromIndex : Math.max(0, nextIndex - 1);
    const bridge = scriptRef.current?.bridges[bridgeIndex] ?? '';
    const session = sessionRef.current;
    void speakForStage(bridge, 'bridge').then(canContinue => {
      if (!canContinue || session !== sessionRef.current) return;
      setStage('playing');
      advance();
    });
  }, [enabled, speakForStage]);

  const runNaturalFinish = useCallback((finish: () => void) => {
    if (!enabled) {
      finish();
      return;
    }
    const session = sessionRef.current;
    const closing = scriptRef.current?.closing ?? '';
    void speakForStage(closing, 'closing').then(canContinue => {
      if (!canContinue || session !== sessionRef.current) return;
      setStage('playing');
      finish();
    });
  }, [enabled, speakForStage]);

  const cancelForManualAction = useCallback(() => {
    sessionRef.current += 1;
    cancelSpeech();
    if (requestRef.current) {
      requestSequenceRef.current += 1;
      requestRef.current.abort();
      requestRef.current = null;
      scriptRef.current = null;
      loadScript();
    }
    setDjText('');
    setStage(enabled ? 'playing' : 'off');
  }, [enabled, loadScript]);

  const skipSpeech = useCallback(() => {
    cancelSpeech();
  }, []);

  return {
    enabled,
    stage,
    djText,
    setEnabled,
    handlePlayerReady,
    runNaturalAdvance,
    runNaturalFinish,
    cancelForManualAction,
    skipSpeech,
    stop: invalidateActiveWork,
  };
}
