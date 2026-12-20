import { useCallback, useEffect, useState } from 'react';

export type ThemeMode = 'light' | 'dark' | 'system';

const STORAGE_KEY = 'theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

function getStorageKey(username?: string): string {
  return username ? `${STORAGE_KEY}:${username}` : STORAGE_KEY;
}

function readStored(username?: string): ThemeMode {
  try {
    const raw = localStorage.getItem(getStorageKey(username)) ?? localStorage.getItem(STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  } catch {
    // localStorage 不可環境ではデフォルトに戻す
  }
  return 'system';
}

function resolveEffective(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'system') {
    return window.matchMedia(DARK_QUERY).matches ? 'dark' : 'light';
  }
  return mode;
}

// PWA/ブラウザ外装（ステータスバー等）の色。--color-bg-page と揃える
const THEME_COLORS: Record<'light' | 'dark', string> = {
  light: '#f7f7f8',
  dark: '#212121',
};

function applyTheme(effective: 'light' | 'dark') {
  document.documentElement.setAttribute('data-theme', effective);
  // アプリ内テーマ切替（自動/ライト/ダーク）に外装色も追随させる
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', THEME_COLORS[effective]);
}

export function useTheme(username?: string) {
  const [mode, setModeState] = useState<ThemeMode>(() => readStored(username));
  const [effective, setEffective] = useState<'light' | 'dark'>(() => resolveEffective(readStored(username)));

  useEffect(() => {
    setModeState(readStored(username));
  }, [username]);

  // mode 変更 → 実効テーマ決定 & DOM 反映
  useEffect(() => {
    const next = resolveEffective(mode);
    setEffective(next);
    applyTheme(next);
  }, [mode]);

  // system モード時は OS 設定変更に追従
  useEffect(() => {
    if (mode !== 'system') return;
    const mql = window.matchMedia(DARK_QUERY);
    const onChange = (ev: MediaQueryListEvent) => {
      const next = ev.matches ? 'dark' : 'light';
      setEffective(next);
      applyTheme(next);
    };
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [mode]);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    try {
      localStorage.setItem(getStorageKey(username), next);
    } catch {
      // 書き込み失敗時は状態のみ反映
    }
  }, [username]);

  return { mode, effective, setMode };
}
