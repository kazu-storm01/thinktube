import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import type { Video } from '../../types';
import { recordPlay, updateVideo, savePosition, completeVideo, createVideo, getRegisteredYoutubeIds, getVideoSuggestions, type VideoNote } from '../../api';

import { useYTPlayer } from '../../hooks/useYTPlayer';
import {
  PLAYBACK_RATES,
  loadPreferredRate,
  savePreferredRate,
  loadRepeatMode,
  saveRepeatMode,
  nextRepeatMode,
  type RepeatMode,
  getVideos,
  getInitialIndex,
  findNextTodayIndex,
} from './playerHelpers';
import type { PlayerLaunchVisual, PlayerMode } from '../../playerTypes';
import {
  usePlayerKeyboard,
  PLAYER_KEYBOARD_HELP_ROWS,
  PLAYER_KEYBOARD_IFRAME_FOCUS_NOTE,
} from '../../hooks/usePlayerKeyboard';
import { useModal } from '../../hooks/useModal';
import { useNotes } from '../../hooks/useNotes';
import { useSleepTimer } from '../../hooks/useSleepTimer';
import { useEducationRadio } from '../../hooks/useEducationRadio';
import { useToast } from '../Toast';
import { isAxiosError } from 'axios';
import { formatTime } from '../../utils/format';
import AiStudyModal from '../AiStudyModal';
import ConfirmDialog from '../ConfirmDialog';
import { BookmarkMark, CloseMark, PlusMark, SparkleMark } from '../IconMarks';
import ShinkinguunPlayer from '../ShinkinguunPlayer';
import { PixelConfetti } from '../PixelMarks';

/** スリープ（三日月）アイコン */
function SleepIcon({ size = 16 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
      <path d="M12 3c-4.97 0-9 4.03-9 9s4.03 9 9 9 9-4.03 9-9c0-.46-.04-.92-.1-1.36-.98 1.37-2.58 2.26-4.4 2.26-2.98 0-5.4-2.42-5.4-5.4 0-1.81.89-3.42 2.26-4.4-.44-.06-.9-.1-1.36-.1z" />
    </svg>
  );
}


interface Props {
  mode: PlayerMode;
  onClose: () => void;
  onFloat?: (youtubeId: string, title: string, currentTime?: number, videoId?: number) => void;
  onWatched?: () => void;
  /** 次の動画の提案をクリックしたとき、その動画で新しい再生セッションを開く */
  onPlayVideo?: (video: Video) => void;
  openAiOnMount?: boolean;
  initialRadioMode?: boolean;
  launchVisual?: PlayerLaunchVisual;
  closeRequestKey?: number;
}


export default function UnifiedPlayer({
  mode,
  onClose,
  onFloat,
  onWatched,
  onPlayVideo,
  openAiOnMount,
  initialRadioMode,
  launchVisual,
  closeRequestKey = 0,
}: Props) {
  const toast = useToast();
  // toast 自体は毎レンダリング再生成されるため、安定な error を取り出して useCallback の依存に使う
  const toastError = toast.error;
  const toastInfo = toast.info;

  const videos = useMemo(() => getVideos(mode), [mode]);
  const [currentIndex, setCurrentIndex] = useState(() => getInitialIndex(mode, videos));
  const [sidebarTab, setSidebarTab] = useState<'list' | 'notes'>('list');
  const [keyboardHelpOpen, setKeyboardHelpOpen] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(Boolean(openAiOnMount));
  const [summaryInitialTab, setSummaryInitialTab] = useState<'summary' | 'quiz'>('summary');
  const [showLaunchVisual, setShowLaunchVisual] = useState(Boolean(launchVisual));
  // プレイヤーを開くたびに約20%（5回に1回くらい）だけマスコットを出す（毎回だと気が散るため）
  const [showMascot] = useState(() => Math.random() < 0.2);
  // 視聴完了のたびに増やし、マスコットにお祝いさせる
  const [mascotCelebrate, setMascotCelebrate] = useState(0);
  // 流れ主導: 単体再生の終了時に自動で開いたクイズを閉じたら、次の動画提案へ進む
  const autoQuizFollowupRef = useRef(false);
  const [listEndDialogOpen, setListEndDialogOpen] = useState(false);
  const [nextSuggestions, setNextSuggestions] = useState<Video[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(loadPreferredRate);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>(loadRepeatMode);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  // 内容（メモ・AI要約）を持つ栞の削除確認。素の「栞」（位置のみ）は即削除。
  const [pendingDeleteNote, setPendingDeleteNote] = useState<VideoNote | null>(null);
  // 'video' = この動画が埋め込み再生不可 / 'api' = プレイヤー本体の読み込み失敗（再試行で直る見込み）
  const [playerError, setPlayerError] = useState<false | 'video' | 'api'>(false);
  const [playerReloadKey, setPlayerReloadKey] = useState(0);
  // レジューム時に「最初から」を選べる通知（秒）
  const [resumeNotice, setResumeNotice] = useState<number | null>(null);
  const escapeClosesPlayerRef = useRef(true);
  const pendingListReplayFromStartRef = useRef(false);
  const handledCloseRequestRef = useRef(closeRequestKey);
  const closingRef = useRef(false);
  const currentIndexRef = useRef(0);
  const videosRef = useRef(videos);
  const playerRef = useRef<YTPlayer | null>(null);
  const completedVideoIdsRef = useRef<Set<number>>(new Set());
  const completionPendingIdsRef = useRef<Set<number>>(new Set());
  const todayWatchedIdsRef = useRef<Set<number>>(new Set());
  const [todayWatchedIds, setTodayWatchedIds] = useState<Set<number>>(new Set());
  // youtube モード: DB未登録動画の登録済みID管理
  const [registeredIds, setRegisteredIds] = useState<Set<string>>(new Set());
  const [addingYtId, setAddingYtId] = useState<string | null>(null);
  // スリープモード（寝ながら再生）
  const [sleepMenuOpen, setSleepMenuOpen] = useState(false);
  const [sleepDeadline, setSleepDeadline] = useState<number | null>(null);
  const [sleepUntilVideoEnd, setSleepUntilVideoEnd] = useState(false);
  const [sleepMinutes, setSleepMinutes] = useState<number | null>(null);
  const [dimmed, setDimmed] = useState(false);
  const sleepUntilVideoEndRef = useRef(false);
  useEffect(() => { sleepUntilVideoEndRef.current = sleepUntilVideoEnd; }, [sleepUntilVideoEnd]);
  // onStateChange（終了ハンドラ）から最新値を読むため ref で保持
  const repeatModeRef = useRef(repeatMode);
  useEffect(() => { repeatModeRef.current = repeatMode; }, [repeatMode]);

  const sleepActive = sleepDeadline != null || sleepUntilVideoEnd;

  const isYoutube = mode.type === 'youtube';
  const isDbMode = !isYoutube; // DB操作が有効なモード
  const isList = mode.type !== 'single';
  const current = videos[currentIndex];
  const canWriteNote = isDbMode && current?.id > 0;
  const radioProgramName = mode.type === 'playlist'
    ? mode.playlist.name
    : mode.type === 'youtube'
      ? mode.playlistTitle
      : '今日のキュー';

  const educationRadio = useEducationRadio({
    initialEnabled: Boolean(initialRadioMode),
    eligible: isList,
    videos,
    programName: radioProgramName,
    playerRef,
    onError: toastError,
    onInfo: toastInfo,
    onEnabled: () => {
      setRepeatMode('off');
      saveRepeatMode('off');
    },
  });
  const educationRadioRef = useRef(educationRadio);
  educationRadioRef.current = educationRadio;

  useEffect(() => {
    if (!educationRadio.enabled || repeatMode === 'off') return;
    setRepeatMode('off');
    saveRepeatMode('off');
  }, [educationRadio.enabled, repeatMode]);

  const cycleRepeat = () => {
    if (educationRadio.enabled) return;
    setRepeatMode(prev => {
      const next = nextRepeatMode(prev);
      saveRepeatMode(next);
      return next;
    });
  };
  const repeatTitle = educationRadio.enabled
    ? '教育ラジオ中はリピートを変更できません'
    : `リピート: ${repeatMode === 'one' ? '1本' : repeatMode === 'all' ? '全体' : 'オフ'}。押すと切り替え`;

  // refsを最新に保つ
  useEffect(() => { currentIndexRef.current = currentIndex; }, [currentIndex]);
  useEffect(() => { videosRef.current = videos; }, [videos]);
  useEffect(() => { todayWatchedIdsRef.current = todayWatchedIds; }, [todayWatchedIds]);

  useEffect(() => {
    if (!launchVisual || launchVisual.youtubeId !== current?.youtube_id) {
      setShowLaunchVisual(false);
      return;
    }
    setShowLaunchVisual(true);
    const timer = window.setTimeout(() => setShowLaunchVisual(false), 1150);
    return () => window.clearTimeout(timer);
  }, [launchVisual, current?.youtube_id]);

  useEffect(() => {
    if (openAiOnMount) {
      setSummaryInitialTab('summary');
      setSummaryOpen(true);
    }
  }, [openAiOnMount, current?.youtube_id]);

  // youtubeモード: 登録済みIDを取得
  useEffect(() => {
    if (!isYoutube) return;
    getRegisteredYoutubeIds().then(ids => setRegisteredIds(new Set(ids))).catch(() => { /* non-critical */ });
  }, [isYoutube]);

  // ノート管理
  const {
    notes, noteInput, setNoteInput, addingNote, noteSaving,
    handleAddNote, handleQuickNote, handleDeleteNote, toggleAddingNote,
    reload: reloadNotes,
  } = useNotes(current?.id ?? 0);

  const markTodayVideoWatched = useCallback((video: Video) => {
    if (mode.type !== 'today' || !isDbMode || video.id <= 0) return;

    const nextWatchedIds = new Set(todayWatchedIdsRef.current);
    nextWatchedIds.add(video.id);
    todayWatchedIdsRef.current = nextWatchedIds;
    setTodayWatchedIds(nextWatchedIds);

    completionPendingIdsRef.current.add(video.id);
    completeVideo(video.id)
      .then(() => {
        completionPendingIdsRef.current.delete(video.id);
        completedVideoIdsRef.current.add(video.id);
        setMascotCelebrate(k => k + 1);
        mode.onVideoWatched?.(video.id);
      })
      .catch(() => toastError('視聴完了を保存できませんでした'));
  }, [isDbMode, mode, toastError]);

  const completeDbVideo = useCallback((video: Video) => {
    if (!isDbMode || video.id <= 0) return;
    if (mode.type === 'today') {
      markTodayVideoWatched(video);
      onWatched?.();
      return;
    }

    completionPendingIdsRef.current.add(video.id);
    completeVideo(video.id)
      .then(() => {
        completionPendingIdsRef.current.delete(video.id);
        completedVideoIdsRef.current.add(video.id);
        setMascotCelebrate(k => k + 1);
        onWatched?.();
      })
      .catch(() => toastError('視聴完了を保存できませんでした'));
  }, [isDbMode, markTodayVideoWatched, mode.type, onWatched, toastError]);

  const isTodayVideoWatched = useCallback((video: Video) => (
    video.status === 'watched' || todayWatchedIds.has(video.id)
  ), [todayWatchedIds]);

  const shouldSaveCurrentPosition = (video: Video) => (
    isDbMode &&
    !completedVideoIdsRef.current.has(video.id) &&
    !(mode.type === 'today' && isTodayVideoWatched(video))
  );

  // 動画終了時のコールバック
  // スリープ状態をすべて解除（タイマー・暗転）
  const clearSleep = useCallback(() => {
    setSleepDeadline(null);
    setSleepUntilVideoEnd(false);
    setSleepMinutes(null);
    setDimmed(false);
  }, []);

  // タイマー到達時: 再生を一時停止して解除
  const handleSleepElapsed = useCallback(() => {
    try { playerRef.current?.pauseVideo?.(); } catch { /* non-critical */ }
    clearSleep();
    toast.info('スリープタイマーで停止しました');
  // playerRef は安定 ref
  }, [clearSleep, toast]);

  const { remainingSec } = useSleepTimer({
    deadline: sleepDeadline,
    keepScreenOn: sleepActive || dimmed || educationRadio.enabled,
    onElapsed: handleSleepElapsed,
  });

  const onStateChange = useCallback((state: number) => {
    if (state !== 0) return; // 0 = ended

    const finishingSleep = sleepUntilVideoEndRef.current;
    const repeat = repeatModeRef.current;
    const replayCurrent = () => {
      playerRef.current?.seekTo?.(0, true);
      playerRef.current?.playVideo?.();
    };
    // 1本リピート（単体動画では全体リピートも同義）: 最初から再生し直す。
    // 完了処理・次へ・サジェストはスキップ。スリープ「この動画の最後で」は優先。
    if (!finishingSleep && (repeat === 'one' || (mode.type === 'single' && repeat === 'all'))) {
      replayCurrent();
      return;
    }

    if (mode.type === 'single') {
      completeDbVideo(mode.video);
      if (sleepUntilVideoEndRef.current) {
        clearSleep();
        toast.info('この動画の最後でスリープ停止しました');
        return;
      }
      if (isDbMode && mode.video.id > 0) {
        // 流れ主導: 見終わったら聞かれなくてもクイズで仕上げの想起へ
        // （先読み済みなら即表示）。スリープ中は静かにしておく。
        // クイズを閉じたら従来どおり次の動画提案を出す
        const sleeping = sleepDeadline != null;
        if (!sleeping) {
          autoQuizFollowupRef.current = true;
          window.setTimeout(() => {
            if (closingRef.current) return;
            setSummaryInitialTab('quiz');
            setSummaryOpen(true);
          }, 600);
        }
        getVideoSuggestions(mode.video.id)
          .then(list => {
            setNextSuggestions(list);
            if (sleeping || !autoQuizFollowupRef.current) setShowSuggestions(true);
          })
          .catch(() => { /* non-critical */ });
      }
      return;
    }

    const idx = currentIndexRef.current;
    const list = videosRef.current;
    const finished = list[idx];

    if (finished && isDbMode) {
      completeDbVideo(finished);
    }

    // 「この動画の最後で」スリープ: 次へ進めずに停止
    if (sleepUntilVideoEndRef.current) {
      clearSleep();
      toast.info('この動画の最後でスリープ停止しました');
      return;
    }

    // 全体リピート: 視聴済みに関係なくインデックス順で巡回し、末尾で先頭へ戻る
    if (repeat === 'all') {
      if (idx < list.length - 1) {
        setCurrentIndex(idx + 1);
      } else if (idx === 0) {
        replayCurrent(); // 1本だけのリストは setCurrentIndex(0) が効かないため再生し直す
      } else {
        setCurrentIndex(0);
      }
      return;
    }

    if (mode.type === 'today') {
      const nextIndex = findNextTodayIndex(
        list,
        idx,
        todayWatchedIdsRef.current,
        mode.replayWatched,
      );
      if (nextIndex >= 0) {
        educationRadioRef.current.runNaturalAdvance(idx, nextIndex, () => setCurrentIndex(nextIndex));
      } else {
        educationRadioRef.current.runNaturalFinish(() => setListEndDialogOpen(true));
      }
    } else if (idx < list.length - 1) {
      educationRadioRef.current.runNaturalAdvance(idx, idx + 1, () => setCurrentIndex(idx + 1));
    } else {
      educationRadioRef.current.runNaturalFinish(() => setListEndDialogOpen(true));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode.type, isDbMode, completeDbVideo, clearSleep, toast, sleepDeadline]);

  // 単体は initialTime。DB登録済みのリスト（today / playlist）は保存済み再生位置でレジューム。
  // youtube（流し聴き）は DB 未登録のため資料なし。
  let resumeStart: number | undefined;
  if (mode.type === 'single') {
    const t = mode.initialTime;
    resumeStart = t != null && t > 0 ? Math.floor(t) : undefined;
  } else if ((mode.type === 'today' || mode.type === 'playlist') && current) {
    const r = Math.floor(Number((current as Video).last_position_seconds) || 0);
    resumeStart = mode.type === 'today' && isTodayVideoWatched(current)
      ? undefined
      : r > 0 ? r : undefined;
  } else {
    resumeStart = undefined;
  }

  // 再生速度: プレイヤー準備完了時に適用（Task 2.2）
  const handlePlayerReady = useCallback(() => {
    const rate = loadPreferredRate();
    if (rate !== 1) {
      try { playerRef.current?.setPlaybackRate?.(rate); } catch { /* non-critical */ }
    }
    void educationRadioRef.current.handlePlayerReady();
  }, []);

  // YT Player
  const { containerRef } = useYTPlayer({
    videoId: current?.youtube_id ?? '',
    reloadKey: playerReloadKey,
    startTime: resumeStart,
    onStateChange,
    onReady: handlePlayerReady,
    onError: code => setPlayerError(code === -1 ? 'api' : 'video'),
    externalPlayerRef: playerRef,
  });

  const retryPlayerLoad = () => {
    setPlayerError(false);
    setPlayerReloadKey(k => k + 1);
  };

  useEffect(() => {
    setPlayerError(false);
  }, [current?.youtube_id]);

  // レジューム位置がある動画では「最初から」を選べる通知を出す
  useEffect(() => {
    setResumeNotice(resumeStart && resumeStart > 0 ? resumeStart : null);
    // resumeStart は current?.id から導出されるため依存は current?.id で十分
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id]);

  const restartFromBeginning = () => {
    try {
      playerRef.current?.seekTo?.(0, true);
      playerRef.current?.playVideo?.();
    } catch { /* non-critical */ }
    setResumeNotice(null);
  };

  const openAiStudy = (tab: 'summary' | 'quiz') => {
    setSummaryInitialTab(tab);
    setSummaryOpen(true);
  };

  const startReviewNote = () => {
    if (!canWriteNote) return;
    setListEndDialogOpen(false);
    setShowSuggestions(false);
    setSidebarTab('notes');
    if (!addingNote) toggleAddingNote();
    setNoteInput('');
  };

  // リスト再生時の視聴記録（DB登録済み動画のみ）
  // 自動連続再生で毎回トーストが出ると煩いので、失敗通知はセッション中1回だけにする。
  const recordErrorNotifiedRef = useRef(false);
  useEffect(() => {
    if (!current || mode.type === 'single' || !isDbMode) return;
    const notifyOnce = () => {
      if (recordErrorNotifiedRef.current) return;
      recordErrorNotifiedRef.current = true;
      toastError('再生を記録できませんでした。連続記録に反映されない場合があります');
    };
    recordPlay(current.id).catch(notifyOnce);
    if (current.status === 'unwatched') {
      updateVideo(current.id, { ...current, status: 'watching' }).catch(notifyOnce);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, mode.type, isDbMode]);

  // 全画面時に横向きロック / 解除時にビューポートリセット
  useEffect(() => {
    const onFullscreenChange = () => {
      const o = screen.orientation as ScreenOrientation & { lock?: (t: string) => Promise<void>; unlock?: () => void };
      if (!o?.lock) return;

      if (document.fullscreenElement) {
        o.lock('landscape').catch(() => { /* non-critical */ });
      } else {
        o.unlock?.();

        // orientation変更完了を待ってからviewportを強制リフレッシュ
        const resetViewport = () => {
          const vp = document.querySelector('meta[name="viewport"]');
          if (!vp) return;
          const original = vp.getAttribute('content') || 'width=device-width, initial-scale=1.0';
          // 一時的に異なるscaleを設定してブラウザに再計算を強制
          vp.setAttribute('content', 'width=device-width, initial-scale=0.9, maximum-scale=1.0');
          // 2フレーム待って確実に反映させてから元に戻す
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              vp.setAttribute('content', original);
            });
          });
        };

        // orientationchangeイベントを待つ（タイムアウト付き）
        let handled = false;
        const onOrientationChange = () => {
          if (handled) return;
          handled = true;
          window.removeEventListener('orientationchange', onOrientationChange);
          setTimeout(resetViewport, 200);
        };
        window.addEventListener('orientationchange', onOrientationChange);
        // orientationchangeが発火しない場合のフォールバック
        setTimeout(() => {
          if (!handled) {
            handled = true;
            window.removeEventListener('orientationchange', onOrientationChange);
            resetViewport();
          }
        }, 500);
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  // インデックス移動（DB登録済みなら再生位置保存）
  const goTo = (idx: number) => {
    if (idx < 0 || idx >= videos.length) return;
    educationRadio.cancelForManualAction();
    if (current && shouldSaveCurrentPosition(current)) {
      const seconds = Math.floor(playerRef.current?.getCurrentTime?.() ?? 0);
      if (seconds >= 10) {
        savePosition(current.id, seconds).catch(() => toast.error('再生位置を保存できませんでした'));
      }
    }
    setCurrentIndex(idx);
  };

  const handleNext = () => {
    educationRadio.cancelForManualAction();
    if (mode.type === 'today' && current) {
      completeDbVideo(current);
      const nextIndex = findNextTodayIndex(
        videos,
        currentIndex,
        todayWatchedIdsRef.current,
        mode.replayWatched,
      );
      if (nextIndex >= 0) {
        setCurrentIndex(nextIndex);
      } else {
        setListEndDialogOpen(true);
      }
      return;
    }
    goTo(currentIndex + 1);
  };

  const skipUnavailableVideo = () => {
    educationRadio.cancelForManualAction();
    if (mode.type === 'today') {
      const nextIndex = findNextTodayIndex(
        videos,
        currentIndex,
        todayWatchedIdsRef.current,
        mode.replayWatched,
      );
      if (nextIndex >= 0) {
        setCurrentIndex(nextIndex);
      } else {
        setListEndDialogOpen(true);
      }
      return;
    }
    goTo(currentIndex + 1);
  };

  // 閉じる操作を先に反映し、再生状態の保存は画面遷移を止めずに続行する。
  const handleClose = () => {
    if (closingRef.current) return;
    closingRef.current = true;
    educationRadio.stop();

    const pendingCompletionIds = Array.from(completionPendingIdsRef.current);
    const positionToSave = current && shouldSaveCurrentPosition(current)
      && !pendingCompletionIds.includes(current.id)
      ? Math.floor(playerRef.current?.getCurrentTime?.() ?? 0)
      : 0;

    onClose();

    void (async () => {
      let failed = false;
      for (const videoId of pendingCompletionIds) {
        try {
          await completeVideo(videoId);
          completionPendingIdsRef.current.delete(videoId);
          completedVideoIdsRef.current.add(videoId);
        } catch {
          failed = true;
        }
      }
      if (failed) {
        toast.error('視聴完了を保存できませんでした');
      }
      if (current && positionToSave >= 10) {
        try {
          await savePosition(current.id, positionToSave);
        } catch {
          toast.error('再生位置を保存できませんでした');
        }
      }
    })();
  };

  useEffect(() => {
    if (handledCloseRequestRef.current === closeRequestKey) return;
    handledCloseRequestRef.current = closeRequestKey;
    handleClose();
    // 戻る要求ごとに、その時点のプレイヤー状態を通常の閉じる処理へ渡す。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closeRequestKey]);

  const playerModalRef = useModal(
    handleClose,
    { lockScroll: true, initialFocus: 'container' },
  );
  const keyboardHelpModalRef = useModal(
    () => setKeyboardHelpOpen(false),
    { enabled: keyboardHelpOpen, history: true },
  );
  const listEndModalRef = useModal(
    () => setListEndDialogOpen(false),
    { enabled: listEndDialogOpen, history: true },
  );
  const suggestionsModalRef = useModal(
    () => setShowSuggestions(false),
    { enabled: showSuggestions && nextSuggestions.length > 0, history: true },
  );
  const sleepModalRef = useModal(
    () => setSleepMenuOpen(false),
    { enabled: sleepMenuOpen, history: true },
  );
  const moreMenuModalRef = useModal(
    () => setMoreMenuOpen(false),
    { enabled: moreMenuOpen, history: true, initialFocus: 'container' },
  );

  // モーダル/ポップアップ表示中は Esc でプレーヤーごと閉じない。
  // AiStudyModal(summaryOpen) は自前の Esc を持つ。次の動画提案(showSuggestions)と
  // listEndDialog はバックドロップで閉じる設計のため、ここで誤終了だけ防ぐ。
  escapeClosesPlayerRef.current =
    !keyboardHelpOpen && !listEndDialogOpen && !moreMenuOpen && !pendingDeleteNote
    && !sleepMenuOpen && !dimmed && !summaryOpen && !showSuggestions;

  // スリープタイマー設定
  const startSleepTimer = (minutes: number) => {
    setSleepUntilVideoEnd(false);
    setSleepMinutes(minutes);
    setSleepDeadline(Date.now() + minutes * 60_000);
    setSleepMenuOpen(false);
    toast.success(`${minutes}分後に停止します`);
  };
  const startSleepUntilVideoEnd = () => {
    setSleepDeadline(null);
    setSleepMinutes(null);
    setSleepUntilVideoEnd(true);
    setSleepMenuOpen(false);
    toast.success('この動画の最後で停止します');
  };
  const enterDim = () => {
    setSleepMenuOpen(false);
    setDimmed(true);
  };

  // キーボードショートカット
  const { hint } = usePlayerKeyboard({
    playerRef,
    onClose: handleClose,
    onNext: isList && (mode.type === 'today' || currentIndex < videos.length - 1) ? handleNext : undefined,
    onPrev: isList && currentIndex > 0 ? () => goTo(currentIndex - 1) : undefined,
    escapeClosesPlayerRef,
    onOpenHelp: () => setKeyboardHelpOpen(true),
  });

  // Esc: 暗転を閉じる（スリープメニューは useModal で処理）
  useEffect(() => {
    if (!dimmed) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      setDimmed(false);
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [dimmed]);

  // リスト終端「最初から再生」: DB レジューム後に 0 秒へ寄せる
  useEffect(() => {
    if (!pendingListReplayFromStartRef.current) return;
    const vid = current?.youtube_id;
    if (!vid) return;
    const t = window.setTimeout(() => {
      const yt = playerRef.current;
      if (!pendingListReplayFromStartRef.current || !yt) return;
      pendingListReplayFromStartRef.current = false;
      try {
        yt.seekTo(0, true);
        yt.playVideo?.();
      } catch { /* non-critical */ }
    }, 450);
    return () => window.clearTimeout(t);
  // playerRef は useYTPlayer の安定 ref — 依存配列に含めない
  }, [currentIndex, current?.youtube_id]);

  // 再生速度変更（Task 2.2）
  const handleRateChange = (rate: number) => {
    setPlaybackRate(rate);
    savePreferredRate(rate);
    try { playerRef.current?.setPlaybackRate?.(rate); } catch { /* non-critical */ }
  };

  // ミニプレーヤーに切替
  const handleFloat = () => {
    if (!current || !onFloat) return;
    educationRadio.cancelForManualAction();
    const currentTime = playerRef.current?.getCurrentTime?.() ?? 0;
    onFloat(current.youtube_id, current.title, Math.floor(currentTime), isDbMode ? current.id : undefined);
    onClose();
  };

  // youtubeモード: 動画をDB登録
  const handleAddYtVideo = async (v: Video) => {
    setAddingYtId(v.youtube_id);
    try {
      await createVideo({
        youtube_id: v.youtube_id,
        title: v.title,
        thumbnail: v.thumbnail,
        category: '',
        tags: '',
        status: 'unwatched',
        memo: '',
        channel_name: v.channel_name,
      });
      setRegisteredIds(prev => new Set([...prev, v.youtube_id]));
    } catch (e: unknown) {
      if (isAxiosError(e) && e.response?.status === 409) {
        // すでに登録済み → 登録済み扱いにする
        setRegisteredIds(prev => new Set([...prev, v.youtube_id]));
      } else {
        toast.error('動画を登録できませんでした');
      }
    } finally { setAddingYtId(null); }
  };

  const getCurrentSecond = () => Math.floor(playerRef.current?.getCurrentTime?.() ?? 0);

  const handleAddBookmark = async () => {
    if (!canWriteNote || noteSaving) return;
    const second = getCurrentSecond();
    const saved = await handleQuickNote(second, '栞');
    if (saved) toast.success(`栞を挟みました ${formatTime(second)}`);
  };

  if (!current) return null;

  const todayNextIndex = mode.type === 'today'
    ? findNextTodayIndex(videos, currentIndex, todayWatchedIds, mode.replayWatched)
    : -1;
  const todayNextLabel = todayNextIndex >= 0 ? '✓ 見た & 次へ' : '✓ 見た & 完了';

  // G3a: セッション文脈（モード + リスト時は n/total）
  const sessionProgress =
    isList && videos.length > 0 ? `${currentIndex + 1} / ${videos.length}` : null;
  // 今日のキュー: 残り本数（DBの視聴済みステータスを正とする）
  const todayRemaining = mode.type === 'today'
    ? videos.filter(v => !isTodayVideoWatched(v)).length
    : 0;
  let sessionKind = '';
  let sessionName: string | null = null;
  if (mode.type === 'single') {
    sessionKind = '単体再生';
  } else if (mode.type === 'today') {
    sessionKind = '今日のキュー';
  } else if (mode.type === 'playlist') {
    sessionKind = 'プレイリスト';
    sessionName = mode.playlist.name;
  } else {
    sessionKind = '流し聴き';
    sessionName = mode.playlistTitle;
  }

  const activeLaunchVisual = launchVisual?.youtubeId === current.youtube_id ? launchVisual : null;
  const launchInitial = (activeLaunchVisual?.channelName || activeLaunchVisual?.title || current.title || '?')
    .trim()
    .charAt(0)
    .toUpperCase();

  return (
    <div className="player-overlay">
      <div
        className={`player-container${mode.type === 'today' ? ' player-container--today-queue' : ''}${mode.type === 'single' && notes.length === 0 && !addingNote ? ' player-container--compact-notes' : ''}${educationRadio.enabled ? ' player-container--radio' : ''}`}
        onClick={e => e.stopPropagation()}
        ref={playerModalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="player-title"
        data-player-shortcuts="true"
        tabIndex={-1}
        style={{ outline: 'none' }}
      >
        {showLaunchVisual && activeLaunchVisual && (
          <div className="player-launch-art" aria-hidden="true">
            <div className="player-launch-avatar">
              {activeLaunchVisual.channelAvatar ? (
                <img src={activeLaunchVisual.channelAvatar} alt="" />
              ) : (
                <span>{launchInitial}</span>
              )}
            </div>
            {activeLaunchVisual.channelName && (
              <div className="player-launch-channel">{activeLaunchVisual.channelName}</div>
            )}
            <div className="player-launch-title">{activeLaunchVisual.title}</div>
          </div>
        )}
        {/* 再生文脈・タイトル・進捗を1段にまとめた共通ヘッダー */}
        <div
          className="player-session-bar"
          role="status"
          aria-live="polite"
          aria-atomic="true"
          aria-label={
            sessionProgress
              ? `${sessionKind}${sessionName ? `・${sessionName}` : ''}、全${videos.length}本中の${currentIndex + 1}本目`
              : sessionKind
          }
        >
          <div className="player-session-context">
            <span className="player-session-kind">{sessionKind}</span>
            {sessionName && (
              <span className="player-session-name" title={sessionName}>
                {sessionName}
              </span>
            )}
          </div>
          <h2 id="player-title" className="player-title player-session-title">{current.title}</h2>
          {sessionProgress && (
            <span className="player-session-progress">{sessionProgress}</span>
          )}
          {mode.type === 'today' && (
            <span className="player-session-progress">
              {mode.replayWatched ? '再視聴' : `残り${todayRemaining}本`}
            </span>
          )}
          {showMascot && <ShinkinguunPlayer celebrateKey={mascotCelebrate} />}
          <button className="player-close player-close--bar" onClick={handleClose} aria-label="閉じる"><CloseMark /></button>
        </div>

        {/* ボディ */}
        <div className="player-body">
          <div className="player-main">
            <div className={`player-iframe-wrap${playerError ? ' player-iframe-wrap--error' : ''}`}>
              <div ref={containerRef} aria-hidden={playerError ? true : undefined} style={{ position: 'absolute', inset: 0 }} />
              {playerError === 'api' && (
                <div className="player-load-error" role="alert">
                  <strong>プレイヤーを読み込めませんでした</strong>
                  <span>通信状態を確認して、もう一度お試しください。</span>
                  <div className="player-load-error-actions">
                    <button type="button" className="btn-primary" onClick={retryPlayerLoad}>
                      再試行
                    </button>
                    <a
                      className="btn-secondary"
                      href={`https://www.youtube.com/watch?v=${current.youtube_id}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      YouTubeで見る
                    </a>
                  </div>
                </div>
              )}
              {playerError === 'video' && (
                <div className="player-load-error" role="alert">
                  <strong>この動画をアプリ内で再生できません</strong>
                  <span>
                    {isList && (mode.type === 'today' || currentIndex < videos.length - 1)
                      ? 'YouTubeで開くか、次の動画へ進んでください。'
                      : 'YouTubeで開いて視聴してください。'}
                  </span>
                  <div className="player-load-error-actions">
                    <a
                      className="btn-primary"
                      href={`https://www.youtube.com/watch?v=${current.youtube_id}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      YouTubeで見る
                    </a>
                    {isList && (mode.type === 'today' || currentIndex < videos.length - 1) && (
                      <button type="button" className="btn-secondary" onClick={skipUnavailableVideo}>
                        次へ
                      </button>
                    )}
                  </div>
                </div>
              )}
              {hint && (
                <div key={hint.id} className="player-keyboard-hint" role="status" aria-live="polite">
                  {hint.label}
                </div>
              )}
            </div>
            {resumeNotice != null && (
              <div className="player-resume-bar" role="status">
                <span className="player-resume-text">{formatTime(resumeNotice)} から再開しました</span>
                <button type="button" className="player-resume-restart" onClick={restartFromBeginning}>
                  最初から見る
                </button>
                <button
                  type="button"
                  className="player-resume-dismiss"
                  onClick={() => setResumeNotice(null)}
                  aria-label="閉じる"
                >
                  <CloseMark size={18} />
                </button>
              </div>
            )}
            {educationRadio.enabled
              && (educationRadio.stage === 'preparing' || educationRadio.djText) && (
                <div className="player-radio-caption">
                  <div className="player-radio-caption-copy">
                    <span className="player-radio-label">教育ラジオ</span>
                    <span className="player-radio-text">
                      {educationRadio.djText || '番組を準備しています…'}
                    </span>
                  </div>
                  {educationRadio.djText && (
                    <button type="button" onClick={educationRadio.skipSpeech}>
                      スキップ
                    </button>
                  )}
                </div>
              )}
            {/* 全画面共通の操作バー。主操作だけを表に出し、設定系は「その他」に集約する。 */}
            <div className="player-below">
              <h2 className="player-title player-title--below">{current.title}</h2>
              <div className="player-below-actions">
                {canWriteNote && (
                  <button
                    type="button"
                    className="player-below-bookmark"
                    onClick={handleAddBookmark}
                    disabled={noteSaving}
                    aria-busy={noteSaving}
                  >
                    <BookmarkMark size={16} />
                    栞を挟む
                  </button>
                )}
                <button
                  type="button"
                  className="player-study-btn player-study-btn--icon"
                  onClick={() => openAiStudy('summary')}
                  aria-label="AI学習を開く"
                  title="AI学習"
                >
                  <SparkleMark size={20} />
                </button>
                <button
                  type="button"
                  className="player-more-trigger"
                  onClick={() => setMoreMenuOpen(true)}
                  aria-label="その他の操作"
                  aria-expanded={moreMenuOpen}
                  aria-controls="player-more-panel"
                >
                    その他
                    {remainingSec != null && <span className="player-sleep-remaining">{formatTime(remainingSec)}</span>}
                </button>
              </div>
            </div>
            {isList && (
              <div className="playlist-controls">
                <button
                  className="btn-secondary"
                  disabled={currentIndex === 0}
                  onClick={() => goTo(currentIndex - 1)}
                  aria-label="前の動画"
                >← 前へ</button>
                <span className="playlist-progress">{currentIndex + 1} / {videos.length}</span>
                <button
                  className="btn-secondary"
                  disabled={mode.type !== 'today' && currentIndex === videos.length - 1}
                  onClick={handleNext}
                  aria-label={mode.type === 'today' ? todayNextLabel : '次の動画'}
                >{mode.type === 'today' ? todayNextLabel : '次へ →'}</button>
              </div>
            )}
          </div>

          {/* サイドバー */}
          <div
            id="player-sidebar-region"
            className="player-sidebar"
            role="region"
            aria-label="再生リストと栞"
          >
                {/* リストモード: タブ切り替え */}
                {isList && (
                  <div className="sidebar-tabs">
                    <button
                      className={`sidebar-tab ${sidebarTab === 'list' ? 'active' : ''}`}
                      onClick={() => setSidebarTab('list')}
                    >
                      {mode.type === 'today' ? 'キュー一覧' : '再生リスト'} ({videos.length})
                    </button>
                    {isDbMode && (
                      <button
                        className={`sidebar-tab ${sidebarTab === 'notes' ? 'active' : ''}`}
                        onClick={() => setSidebarTab('notes')}
                      >
                        栞 {notes.length > 0 && <span className="player-notes-count">{notes.length}</span>}
                      </button>
                    )}
                  </div>
                )}

                {/* 動画リスト */}
                {isList && sidebarTab === 'list' && (
                  <div className="playlist-sidebar-list">
                    {videos.map((v, idx) => (
                      <div
                        key={v.youtube_id}
                        className={`playlist-item ${idx === currentIndex ? 'active' : ''} ${mode.type === 'today' && isTodayVideoWatched(v) ? 'watched' : ''}`}
                        role="button"
                        tabIndex={0}
                        onClick={() => goTo(idx)}
                        onKeyDown={e => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            goTo(idx);
                          }
                        }}
                      >
                        <img loading="lazy"
                          src={v.thumbnail || `https://img.youtube.com/vi/${v.youtube_id}/mqdefault.jpg`}
                          alt=""
                        />
                        <div className="playlist-item-info">
                          <span className="playlist-item-num">{idx + 1}</span>
                          <span className="playlist-item-title">{v.title}</span>
                        </div>
                        {mode.type === 'today' && isTodayVideoWatched(v) && (
                          <span className={`playlist-item-watched${todayWatchedIds.has(v.id) ? ' playlist-item-watched--live' : ''}`}>✓</span>
                        )}
                        {isYoutube && (
                          registeredIds.has(v.youtube_id)
                            ? <span className="yt-video-registered-text">登録済</span>
                            : <button
                                className="yt-video-add-btn"
                                onClick={e => { e.stopPropagation(); handleAddYtVideo(v); }}
                                onKeyDown={e => e.stopPropagation()}
                                disabled={addingYtId === v.youtube_id}
                                aria-busy={addingYtId === v.youtube_id}
                                aria-label="動画一覧に追加"
                                title="動画一覧に追加"
                              >{addingYtId === v.youtube_id ? '...' : <PlusMark size={18} />}</button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* ノートセクション（DB登録済みモードのみ） */}
                {isDbMode && (!isList || sidebarTab === 'notes') && (
                  <div className="player-notes-section">
                    <div className="player-notes-header">
                      <span className="player-notes-title">
                        栞 {notes.length > 0 && <span className="player-notes-count">{notes.length}</span>}
                      </span>
                      <button
                        className="player-note-add-btn"
                        onClick={toggleAddingNote}
                        aria-expanded={addingNote}
                      >
                        {addingNote ? '閉じる' : 'メモを付ける'}
                      </button>
                    </div>

                    {addingNote && (
                      <div className="player-note-input-wrap">
                        <textarea
                          className="player-note-textarea"
                          value={noteInput}
                          onChange={e => setNoteInput(e.target.value)}
                          placeholder="栞に残すメモ（Enter で保存）"
                          aria-label="この再生位置へのメモ"
                          autoFocus
                          rows={2}
                          onKeyDown={e => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              handleAddNote(getCurrentSecond());
                            }
                          }}
                        />
                        <button
                          className="btn-primary player-note-save-btn"
                          onClick={() => handleAddNote(getCurrentSecond())}
                          disabled={!noteInput.trim() || noteSaving}
                          aria-busy={noteSaving}
                        >
                          {noteSaving ? '保存中...' : '栞を保存'}
                        </button>
                      </div>
                    )}

                    {notes.length > 0 ? (
                      <ul className="player-notes-list">
                        {notes.map(n => (
                          <li key={n.id} className="player-note-item">
                            <button
                              className="player-note-time"
                              onClick={() => playerRef.current?.seekTo?.(n.timestamp_seconds, true)}
                              title="この時刻にジャンプ"
                            >
                              {formatTime(n.timestamp_seconds)}
                            </button>
                            <span className="player-note-content">{n.content === '栞' ? '' : n.content}</span>
                            <button
                              className="player-note-delete"
                              onClick={() => {
                                // メモ・AI要約など内容を持つ栞は確認してから削除（誤タップでの喪失防止）
                                if (n.content && n.content !== '栞') setPendingDeleteNote(n);
                                else void handleDeleteNote(n.id);
                              }}
                              aria-label="栞を削除"
                            ><CloseMark size={18} /></button>
                          </li>
                        ))}
                      </ul>
                    ) : !addingNote && (
                      <p className="player-notes-empty">
                        「栞を挟む」は位置だけ保存。「メモを付ける」は内容も一緒に残せます。
                      </p>
                    )}
                  </div>
                )}
          </div>
        </div>
      </div>

      {moreMenuOpen && createPortal(
        <div className="player-more-overlay">
          <button
            type="button"
            className="player-more-backdrop"
            onClick={() => setMoreMenuOpen(false)}
            aria-label="再生設定を閉じる"
          />
          <div
            id="player-more-panel"
            className="player-more-panel"
            ref={moreMenuModalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="player-more-title"
            tabIndex={-1}
          >
            <div className="player-more-panel-header">
              <h2 id="player-more-title">再生設定</h2>
              <button type="button" className="player-more-panel-close" onClick={() => setMoreMenuOpen(false)} aria-label="閉じる">
                <CloseMark size={18} />
              </button>
            </div>
            <div className="player-more-panel-content">
              <label className="player-more-setting">
                <span>再生速度</span>
                <select
                  className="player-rate-select"
                  value={playbackRate}
                  onChange={e => handleRateChange(Number(e.target.value))}
                  aria-label="再生速度"
                >
                  {PLAYBACK_RATES.map(r => (
                    <option key={r} value={r}>
                      {r === 1 ? '等倍' : `${r}x`}
                    </option>
                  ))}
                </select>
              </label>
              {isList && (
                <button
                  type="button"
                  className="player-setting-action"
                  onClick={() => educationRadio.setEnabled(!educationRadio.enabled)}
                  aria-pressed={educationRadio.enabled}
                >
                  <span>教育ラジオ</span>
                  <span className={`player-setting-state${educationRadio.enabled ? ' active' : ''}`}>
                    {educationRadio.enabled ? 'オン' : 'オフ'}
                  </span>
                </button>
              )}
              <button
                type="button"
                className="player-setting-action"
                onClick={cycleRepeat}
                aria-label={repeatTitle}
                title={repeatTitle}
                disabled={educationRadio.enabled}
              >
                <span>リピート</span>
                <span className={`player-setting-state${repeatMode !== 'off' ? ' active' : ''}`}>
                  {educationRadio.enabled
                    ? '使用不可'
                    : repeatMode === 'one' ? '1本' : repeatMode === 'all' ? '全体' : 'オフ'}
                </span>
              </button>
              {onFloat && (
                <button type="button" onClick={() => { setMoreMenuOpen(false); handleFloat(); }}>
                  ミニプレーヤー
                </button>
              )}
              <button type="button" onClick={() => { setMoreMenuOpen(false); setSleepMenuOpen(true); }}>
                <SleepIcon />
                {sleepActive ? 'スリープ設定を変更' : 'スリープ'}
              </button>
              <button type="button" className="player-more-keyboard" onClick={() => { setMoreMenuOpen(false); setKeyboardHelpOpen(true); }}>
                キーボード操作
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {keyboardHelpOpen && (
        <div
          className="player-keyboard-help-backdrop"
          onClick={e => {
            e.stopPropagation();
            setKeyboardHelpOpen(false);
          }}
        >
          <div
            ref={keyboardHelpModalRef}
            className="player-keyboard-help-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="player-keyboard-help-title"
            tabIndex={-1}
            onClick={e => e.stopPropagation()}
          >
            <div className="player-keyboard-help-header">
              <h3 id="player-keyboard-help-title">キーボードショートカット</h3>
              <button
                type="button"
                className="player-keyboard-help-close"
                onClick={() => setKeyboardHelpOpen(false)}
                aria-label="閉じる"
              >
                <CloseMark size={18} />
              </button>
            </div>
            <p className="player-keyboard-help-note">{PLAYER_KEYBOARD_IFRAME_FOCUS_NOTE}</p>
            <table className="player-keyboard-help-table">
              <tbody>
                {PLAYER_KEYBOARD_HELP_ROWS.map(row => (
                  <tr key={row.keys}>
                    <th scope="row">{row.keys}</th>
                    <td>{row.desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {listEndDialogOpen && (
        <div
          className="player-list-end-backdrop"
          onClick={e => {
            e.stopPropagation();
            setListEndDialogOpen(false);
          }}
        >
          <div
            ref={listEndModalRef}
            className="player-list-end-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="player-list-end-title"
            tabIndex={-1}
            onClick={e => e.stopPropagation()}
          >
            {mode.type === 'playlist' ? (
              <>
                <div className="player-list-end-celebrate" aria-hidden="true"><PixelConfetti /></div>
                <h3 id="player-list-end-title">プレイリスト完了！</h3>
                <p className="player-list-end-desc">
                  「{mode.playlist.name}」（{videos.length}本）を最後まで視聴しました。
                </p>
              </>
            ) : mode.type === 'today' ? (
              <>
                <div className="player-list-end-celebrate" aria-hidden="true"><PixelConfetti /></div>
                <h3 id="player-list-end-title">今日のキュー完了！</h3>
                <p className="player-list-end-desc">
                  今日のキューを最後まで視聴しました。
                </p>
              </>
            ) : (
              <h3 id="player-list-end-title">リストの最後まで再生しました</h3>
            )}
            {mode.type !== 'playlist' && mode.type !== 'today' && (
              <p className="player-list-end-desc">一覧に戻るか、最初の動画からもう一度再生できます。</p>
            )}
            <div className="player-review-actions" aria-label="1分復習">
              <span className="player-review-label">1分復習</span>
              <button
                type="button"
                className="player-review-chip"
                onClick={() => {
                  setListEndDialogOpen(false);
                  openAiStudy('summary');
                }}
              >
                要約
              </button>
              <button
                type="button"
                className="player-review-chip"
                onClick={() => {
                  setListEndDialogOpen(false);
                  openAiStudy('quiz');
                }}
              >
                クイズ
              </button>
              {canWriteNote && (
                <button
                  type="button"
                  className="player-review-chip"
                  onClick={startReviewNote}
                >
                  メモ
                </button>
              )}
            </div>
            <div className="player-list-end-actions">
              <button
                type="button"
                className="btn-secondary player-list-end-btn"
                onClick={() => {
                  setListEndDialogOpen(false);
                  void handleClose();
                }}
              >
                一覧に戻る
              </button>
              <button
                type="button"
                className="btn-primary player-list-end-btn"
                onClick={() => {
                  setListEndDialogOpen(false);
                  pendingListReplayFromStartRef.current = true;
                  setCurrentIndex(0);
                }}
              >
                最初から再生
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 次の動画提案ダイアログ（Task 2.1）*/}
      {showSuggestions && nextSuggestions.length > 0 && (
        <div
          className="player-list-end-backdrop"
          onClick={e => {
            e.stopPropagation();
            setShowSuggestions(false);
          }}
        >
          <div
            ref={suggestionsModalRef}
            className="player-list-end-panel player-suggestions-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="next-suggestions-title"
            tabIndex={-1}
            onClick={e => e.stopPropagation()}
          >
            <h3 id="next-suggestions-title">次に見る動画</h3>
            <p className="player-list-end-desc">関連動画のおすすめです</p>
            <div className="player-review-actions" aria-label="1分復習">
              <span className="player-review-label">1分復習</span>
              <button
                type="button"
                className="player-review-chip"
                onClick={() => {
                  setShowSuggestions(false);
                  openAiStudy('summary');
                }}
              >
                要約
              </button>
              <button
                type="button"
                className="player-review-chip"
                onClick={() => {
                  setShowSuggestions(false);
                  openAiStudy('quiz');
                }}
              >
                クイズ
              </button>
              {canWriteNote && (
                <button
                  type="button"
                  className="player-review-chip"
                  onClick={startReviewNote}
                >
                  メモ
                </button>
              )}
            </div>
            <div className="player-suggestions-list">
              {nextSuggestions.map(v => (
                <button
                  key={v.id}
                  type="button"
                  className="player-suggestion-item"
                  onClick={() => {
                    setShowSuggestions(false);
                    if (onPlayVideo) {
                      onPlayVideo(v);
                    } else {
                      onClose();
                    }
                  }}
                >
                  <img
                    src={v.thumbnail || `https://img.youtube.com/vi/${v.youtube_id}/mqdefault.jpg`}
                    alt=""
                    className="player-suggestion-thumb"
                  />
                  <div className="player-suggestion-info">
                    <span className="player-suggestion-title">{v.title}</span>
                    {v.category && <span className="player-suggestion-meta">{v.category}</span>}
                  </div>
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn-secondary player-list-end-btn"
              style={{ marginTop: 'var(--space-4)' }}
              onClick={() => {
                setShowSuggestions(false);
                void handleClose();
              }}
            >
              一覧に戻る
            </button>
          </div>
        </div>
      )}
      {summaryOpen && (
        <AiStudyModal
          video={current}
          onClose={() => {
            setSummaryOpen(false);
            // 自動で開いたクイズの後は、従来の「次の動画提案」へ流す
            if (autoQuizFollowupRef.current) {
              autoQuizFollowupRef.current = false;
              setShowSuggestions(true);
            }
          }}
          onNoteSaved={reloadNotes}
          getTime={() => Math.floor(playerRef.current?.getCurrentTime?.() ?? 0)}
          initialTab={summaryInitialTab}
          embedded
        />
      )}

      {pendingDeleteNote && (
        <ConfirmDialog
          message="この栞を削除しますか？メモ・要約の内容も一緒に削除されます。"
          confirmLabel="削除"
          onConfirm={() => {
            const id = pendingDeleteNote.id;
            setPendingDeleteNote(null);
            void handleDeleteNote(id);
          }}
          onCancel={() => setPendingDeleteNote(null)}
        />
      )}

      {/* スリープ設定メニュー */}
      {sleepMenuOpen && (
        <div className="player-sleep-overlay" onClick={() => setSleepMenuOpen(false)}>
          <div
            ref={sleepModalRef}
            className="player-sleep-menu"
            role="dialog"
            aria-modal="true"
            aria-label="スリープ設定"
            tabIndex={-1}
            onClick={e => e.stopPropagation()}
          >
            <h3 className="player-sleep-title"><SleepIcon size={18} />スリープ</h3>
            <p className="player-sleep-label">タイマーで自動停止</p>
            <div className="player-sleep-options">
              {[15, 30, 45, 60].map(m => (
                <button
                  key={m}
                  type="button"
                  className={`player-sleep-opt ${sleepMinutes === m ? 'active' : ''}`}
                  onClick={() => startSleepTimer(m)}
                >
                  {m}分
                </button>
              ))}
              <button
                type="button"
                className={`player-sleep-opt ${sleepUntilVideoEnd ? 'active' : ''}`}
                onClick={startSleepUntilVideoEnd}
              >
                この動画の最後で
              </button>
            </div>
            {sleepActive && (
              <button type="button" className="player-sleep-clear" onClick={clearSleep}>
                タイマーを解除{remainingSec != null ? `（残り ${formatTime(remainingSec)}）` : ''}
              </button>
            )}
            <p className="player-sleep-label">画面</p>
            <button type="button" className="player-sleep-dim-btn" onClick={enterDim}>
              画面を暗くする
            </button>
            <p className="player-sleep-note">
              寝ながら聴く用です。スマホの仕様上、画面を完全に消すと再生は止まります。画面を暗いまま再生し、タイマーで自動停止します。
            </p>
            <div className="player-sleep-foot">
              <button type="button" className="btn-secondary" onClick={() => setSleepMenuOpen(false)}>閉じる</button>
            </div>
          </div>
        </div>
      )}

      {/* 暗転（スリープ画面）— タップで解除 */}
      {dimmed && (
        <button type="button" className="player-dim" onClick={() => setDimmed(false)} aria-label="スリープ画面を解除">
          {remainingSec != null && <span className="player-dim-timer">{formatTime(remainingSec)}</span>}
          <span className="player-dim-hint">タップで戻る</span>
        </button>
      )}
    </div>
  );
}
