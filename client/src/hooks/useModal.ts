import { useEffect, useRef } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not(:disabled)',
  'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

const modalStack: symbol[] = [];
let scrollLockCount = 0;
let previousBodyOverflow = '';
let historyModalSequence = 0;
let historyBackPending: Promise<void> | null = null;
const inertCounts = new WeakMap<HTMLElement, number>();
const originallyInert = new WeakMap<HTMLElement, boolean>();
const MODAL_HISTORY_KEY = 'myPowerAppModal';

function consumeModalHistory(historyId: string) {
  if (window.history.state?.[MODAL_HISTORY_KEY] !== historyId) return;

  let finish: (() => void) | undefined;
  const pending = new Promise<void>(resolve => {
    finish = resolve;
  });
  historyBackPending = pending;

  let finished = false;
  const complete = () => {
    if (finished) return;
    finished = true;
    window.removeEventListener('popstate', complete);
    finish?.();
    if (historyBackPending === pending) historyBackPending = null;
  };

  window.addEventListener('popstate', complete, { once: true });
  window.history.back();
  window.setTimeout(complete, 500);
}

interface UseModalOptions {
  enabled?: boolean;
  lockScroll?: boolean;
  initialFocus?: 'first' | 'container';
  history?: boolean;
}

function getFocusableElements(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
    .filter(element => element.getClientRects().length > 0 && element.getAttribute('aria-hidden') !== 'true');
}

function lockBodyScroll() {
  if (scrollLockCount === 0) {
    previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  scrollLockCount += 1;
}

function unlockBodyScroll() {
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount === 0) {
    document.body.style.overflow = previousBodyOverflow;
  }
}

function inertModalBackground(modal: HTMLElement): () => void {
  const overlay = modal.closest<HTMLElement>(
    '.modal-overlay, .player-overlay, .player-keyboard-help-backdrop, .player-list-end-backdrop, .player-sleep-overlay, .ai-study-panel-overlay, .player-more-overlay, .header-dropdown-layer',
  ) ?? modal;
  const parent = overlay.parentElement;
  if (!parent) return () => {};

  const siblings = Array.from(parent.children)
    .filter((element): element is HTMLElement => element instanceof HTMLElement && element !== overlay);

  siblings.forEach(element => {
    const count = inertCounts.get(element) ?? 0;
    if (count === 0) originallyInert.set(element, element.inert);
    inertCounts.set(element, count + 1);
    element.inert = true;
  });

  return () => {
    siblings.forEach(element => {
      const nextCount = Math.max(0, (inertCounts.get(element) ?? 1) - 1);
      if (nextCount > 0) {
        inertCounts.set(element, nextCount);
        return;
      }
      inertCounts.delete(element);
      element.inert = originallyInert.get(element) ?? false;
      originallyInert.delete(element);
    });
  };
}

/**
 * モーダルのアクセシビリティを管理するフック。
 * - Escキーで閉じる
 * - フォーカストラップ（Tab循環）
 * - 開いた時の初期フォーカスと、閉じた時のフォーカス復帰
 * - 必要に応じた背景スクロール抑止
 */
export function useModal(onClose: () => void, options: UseModalOptions = {}) {
  const {
    enabled = true,
    lockScroll = true,
    initialFocus = 'first',
    history = false,
  } = options;
  const modalRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!enabled) return;

    const modalId = Symbol('modal');
    const historyId = history ? `modal-${++historyModalSequence}` : '';
    modalStack.push(modalId);
    previousFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

    if (lockScroll) lockBodyScroll();
    const restoreBackground = modalRef.current
      ? inertModalBackground(modalRef.current)
      : () => {};

    const handleKeyDown = (e: KeyboardEvent) => {
      if (modalStack.at(-1) !== modalId) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (e.key !== 'Tab' || !modalRef.current) return;

      const focusable = getFocusableElements(modalRef.current);
      if (focusable.length === 0) {
        e.preventDefault();
        modalRef.current.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const activeElement = document.activeElement;

      if (e.shiftKey && (activeElement === first || !modalRef.current.contains(activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (activeElement === last || !modalRef.current.contains(activeElement))) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);

    const handlePopState = () => {
      if (!history || modalStack.at(-1) !== modalId) return;
      if (window.history.state?.[MODAL_HISTORY_KEY] === historyId) return;
      onCloseRef.current();
    };

    let active = true;
    let historyPushed = false;
    const historyTimer = history
      ? window.setTimeout(async () => {
          if (historyBackPending) await historyBackPending;
          if (!active) return;
          window.history.pushState(
            { ...(window.history.state ?? {}), [MODAL_HISTORY_KEY]: historyId },
            '',
            window.location.href,
          );
          historyPushed = true;
          window.addEventListener('popstate', handlePopState);
        }, 0)
      : undefined;

    const animationFrame = requestAnimationFrame(() => {
      const modal = modalRef.current;
      if (!modal || modalStack.at(-1) !== modalId) return;
      const focusTarget = initialFocus === 'container'
        ? modal
        : modal.querySelector<HTMLElement>('[autofocus]')
          ?? getFocusableElements(modal)[0]
          ?? modal;
      focusTarget.focus();
    });

    return () => {
      active = false;
      cancelAnimationFrame(animationFrame);
      document.removeEventListener('keydown', handleKeyDown, true);
      if (history) {
        window.clearTimeout(historyTimer);
        window.removeEventListener('popstate', handlePopState);
        if (historyPushed) consumeModalHistory(historyId);
      }
      const stackIndex = modalStack.lastIndexOf(modalId);
      if (stackIndex >= 0) modalStack.splice(stackIndex, 1);
      if (lockScroll) unlockBodyScroll();
      restoreBackground();

      const previousFocus = previousFocusRef.current;
      if (previousFocus?.isConnected) {
        window.setTimeout(() => {
          if (previousFocus.isConnected) previousFocus.focus();
        }, 0);
      }
    };
  }, [enabled, history, initialFocus, lockScroll]);

  return modalRef;
}
