import { useEffect, useRef, useState, useCallback } from 'react';

export interface KeyHint {
  label: string;
  id: number; // 同じアクション連打でも animation を再トリガーするための一意ID
}

/** ショートカット一覧モーダル用（実装と一致させる） */
export const PLAYER_KEYBOARD_HELP_ROWS: readonly { keys: string; desc: string }[] = [
  { keys: 'Space / K', desc: '再生・一時停止' },
  { keys: '← / J', desc: '10 秒戻る（Shift で 30 秒）' },
  { keys: '→ / L', desc: '10 秒進む（Shift で 30 秒）' },
  { keys: '↑ / ↓', desc: '音量 ±10%' },
  { keys: 'M', desc: 'ミュート切り替え' },
  { keys: 'N / P', desc: '次の動画 / 前の動画（リスト再生時のみ）' },
  { keys: '0〜9', desc: '動画の 0%〜90% の位置へジャンプ' },
  { keys: '?', desc: 'このショートカット一覧を開く' },
  {
    keys: 'Esc',
    desc: '開いているパネルやクイック質問を閉じる（上に何もなければプレーヤーを閉じる）',
  },
];

export const PLAYER_KEYBOARD_IFRAME_FOCUS_NOTE =
  'YouTube の再生画面内をクリックすると、フォーカスが動画枠に移り、このショートカットは届きません。その場合は YouTube 標準の操作（K / J / L など）を使うか、一覧・栞・ヘッダーなど枠外を一度クリックしてから再度お試しください。';

interface Options {
  playerRef: React.RefObject<YTPlayer | null>;
  onClose: () => void;
  onNext?: () => void; // undefined のとき "次なし" とみなしショートカット無効
  onPrev?: () => void; // undefined のとき "前なし" とみなしショートカット無効
  /** false のとき Esc で onClose しない（ショートカット一覧など別 UI が処理） */
  escapeClosesPlayerRef?: React.MutableRefObject<boolean>;
  onOpenHelp?: () => void;
}

interface Return {
  hint: KeyHint | null;
}

const INTERACTIVE_SELECTOR = [
  'button',
  'a[href]',
  'input',
  'textarea',
  'select',
  '[contenteditable]:not([contenteditable="false"])',
  '[role="button"]',
  '[role="link"]',
  '[role="checkbox"]',
  '[role="combobox"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="radio"]',
  '[role="slider"]',
  '[role="spinbutton"]',
  '[role="switch"]',
  '[role="tab"]',
  '[role="textbox"]',
].join(', ');

function shouldIgnorePlayerShortcut(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing) return true;
  if (!(event.target instanceof Element)) return false;
  if (event.target.closest(INTERACTIVE_SELECTOR)) return true;

  const dialog = event.target.closest('[role="dialog"], [role="alertdialog"]');
  return Boolean(dialog && dialog.getAttribute('data-player-shortcuts') !== 'true');
}

/**
 * YouTube IFrame Player のキーボードショートカットを管理するフック。
 *
 * ⚠️ 制約: YouTube iframe がフォーカスされている間、親 document の keydown は届かない。
 *   - プレーヤーオープン直後 (autoplay 前) はフォーカスが document 側にあるため有効。
 *   - コントロール・栞欄など iframe 外の要素を操作した後も有効。
 *   - iframe 内をクリックした後は YouTube のネイティブショートカット (K / J / L など) を使用。
 *
 * ショートカット一覧:
 *   スペース / K   再生・一時停止
 *   ← / J         −10秒
 *   → / L         +10秒
 *   Shift+← / F   −30秒
 *   Shift+→        +30秒
 *   ↑              音量 +10%
 *   ↓              音量 −10%
 *   M              ミュート切り替え
 *   N              次の動画
 *   P              前の動画
 *   0〜9           動画位置 0%〜90%
 *   Esc            開いているパネルを閉じる / なければプレーヤーを閉じる
 */
export function usePlayerKeyboard({
  playerRef,
  onClose,
  onNext,
  onPrev,
  escapeClosesPlayerRef,
  onOpenHelp,
}: Options): Return {
  const [hint, setHint] = useState<KeyHint | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const showHint = useCallback((label: string) => {
    clearTimeout(timerRef.current);
    setHint({ label, id: Date.now() });
    timerRef.current = setTimeout(() => setHint(null), 1200);
  }, []);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (shouldIgnorePlayerShortcut(e)) return;

      const player = playerRef.current;

      if (e.key === 'Escape') {
        if (escapeClosesPlayerRef?.current === false) return;
        onClose();
        return;
      }

      if ((e.key === '?' || (e.key === '/' && e.shiftKey)) && onOpenHelp) {
        e.preventDefault();
        onOpenHelp();
        return;
      }

      if (!player) return;

      switch (e.key) {
        // ── 再生・一時停止 ───────────────────────────
        case ' ':
        case 'k':
        case 'K': {
          e.preventDefault();
          const state = player.getPlayerState?.();
          if (state === 1) {
            player.pauseVideo?.();
            showHint('⏸');
          } else {
            player.playVideo?.();
            showHint('▶');
          }
          break;
        }

        // ── シーク -10s ─────────────────────────────
        case 'ArrowLeft':
        case 'j':
        case 'J': {
          e.preventDefault();
          const delta = e.shiftKey ? 30 : 10;
          const t = player.getCurrentTime?.() ?? 0;
          player.seekTo?.(Math.max(0, t - delta), true);
          showHint(`◀◀  −${delta}秒`);
          break;
        }

        // ── シーク +10s ─────────────────────────────
        case 'ArrowRight':
        case 'l':
        case 'L': {
          e.preventDefault();
          const delta = e.shiftKey ? 30 : 10;
          const t = player.getCurrentTime?.() ?? 0;
          player.seekTo?.(t + delta, true);
          showHint(`▶▶  +${delta}秒`);
          break;
        }

        // ── 音量 +10% ───────────────────────────────
        case 'ArrowUp': {
          e.preventDefault();
          if (player.isMuted?.()) player.unMute?.();
          const vol = Math.min(100, Math.round((player.getVolume?.() ?? 100) + 10));
          player.setVolume?.(vol);
          showHint(`🔊  ${vol}%`);
          break;
        }

        // ── 音量 -10% ───────────────────────────────
        case 'ArrowDown': {
          e.preventDefault();
          const vol = Math.max(0, Math.round((player.getVolume?.() ?? 100) - 10));
          player.setVolume?.(vol);
          showHint(`🔉  ${vol}%`);
          break;
        }

        // ── ミュート切り替え ─────────────────────────
        case 'm':
        case 'M': {
          e.preventDefault();
          if (player.isMuted?.()) {
            player.unMute?.();
            showHint('🔊  ミュート解除');
          } else {
            player.mute?.();
            showHint('🔇  ミュート');
          }
          break;
        }

        // ── 次の動画 ────────────────────────────────
        case 'n':
        case 'N': {
          if (onNext) {
            e.preventDefault();
            showHint('次の動画 ▶');
            onNext();
          }
          break;
        }

        // ── 前の動画 ────────────────────────────────
        case 'p':
        case 'P': {
          if (onPrev) {
            e.preventDefault();
            showHint('◀ 前の動画');
            onPrev();
          }
          break;
        }

        // ── 位置ジャンプ 0-9 ────────────────────────
        default: {
          if (/^[0-9]$/.test(e.key)) {
            e.preventDefault();
            const pct = parseInt(e.key, 10) * 10;
            const duration = player.getDuration?.() ?? 0;
            if (duration > 0) {
              player.seekTo?.(duration * pct / 100, true);
              showHint(`${pct}%`);
            }
          }
        }
      }
    };

    document.addEventListener('keydown', handler);
    return () => {
      document.removeEventListener('keydown', handler);
      clearTimeout(timerRef.current);
    };
  }, [playerRef, onClose, onNext, onPrev, showHint, escapeClosesPlayerRef, onOpenHelp]);

  return { hint };
}
