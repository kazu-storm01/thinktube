// PWAインストール用の beforeinstallprompt を「アプリ起動時」に捕まえて退避する。
//
// このイベントは読み込み直後に一度だけ発火する。インストールバナーは
// ログイン後にしかマウントされないため、コンポーネント側でリスナーを
// 登録すると発火に間に合わず取りこぼす（＝バナーが永遠に出ない）。
// そこで main.tsx から最優先で読み込み、ここで先に捕まえておく。

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    // ブラウザ既定のミニ案内を抑止し、自前バナーで案内する
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    deferredPrompt = null;
    emit();
  });
}

export function getInstallPrompt(): BeforeInstallPromptEvent | null {
  return deferredPrompt;
}

/** すでにインストール済み（スタンドアロン起動）か */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    // iOS Safari
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function isInstalled(): boolean {
  return installed;
}

export function clearInstallPrompt(): void {
  deferredPrompt = null;
}

/** 退避済みイベントの更新を購読する。返り値で解除。 */
export function subscribeInstallPrompt(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
