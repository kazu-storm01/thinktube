import { useEffect, useState } from 'react';
import { CloseMark } from './IconMarks';
import {
  getInstallPrompt,
  isInstalled,
  isStandalone,
  clearInstallPrompt,
  subscribeInstallPrompt,
  type BeforeInstallPromptEvent,
} from '../pwaInstall';

const DISMISSED_KEY = 'pwa_install_dismissed';
// 「✕」で閉じても永久に消さず、一定期間後にまた案内する
const DISMISS_DAYS = 14;

/** 「閉じる」の抑止期間がまだ有効か */
function dismissalActive(): boolean {
  const v = localStorage.getItem(DISMISSED_KEY);
  if (!v) return false;
  if (v === 'installed') return true; // 追加済みは恒久的に出さない
  const ts = Number(v);
  if (Number.isFinite(ts)) {
    return Date.now() - ts < DISMISS_DAYS * 24 * 60 * 60 * 1000;
  }
  return false; // 旧形式('1')などは期限切れ扱いで再表示
}

export default function PwaInstallBanner() {
  const [prompt, setPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (isStandalone() || dismissalActive()) return;

    const sync = () => {
      if (isInstalled()) {
        setVisible(false);
        return;
      }
      const p = getInstallPrompt();
      setPrompt(p);
      setVisible(!!p);
    };

    // 起動時に既に捕まえている可能性があるので、まず一度同期
    sync();
    return subscribeInstallPrompt(sync);
  }, []);

  if (!visible || !prompt) return null;

  const handleInstall = async () => {
    await prompt.prompt();
    const { outcome } = await prompt.userChoice;
    if (outcome === 'accepted') {
      localStorage.setItem(DISMISSED_KEY, 'installed');
    }
    clearInstallPrompt();
    setVisible(false);
  };

  const handleDismiss = () => {
    localStorage.setItem(DISMISSED_KEY, String(Date.now()));
    setVisible(false);
  };

  return (
    <div className="pwa-install-banner" role="banner">
      <div className="pwa-install-icon">
        <img src="/icon-192.png" alt="" width={36} height={36} />
      </div>
      <div className="pwa-install-text">
        <strong>ホーム画面に追加</strong>
        <span>アプリとしてホーム画面からすぐ開けます</span>
      </div>
      <button className="pwa-install-btn btn-primary btn-compact" onClick={handleInstall}>
        追加
      </button>
      <button className="pwa-install-dismiss" onClick={handleDismiss} aria-label="閉じる">
        <CloseMark size={18} />
      </button>
    </div>
  );
}
