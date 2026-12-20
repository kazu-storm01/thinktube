import { useCallback, useEffect, useState } from 'react';
import { AVATAR_STYLES, type AvatarStyle, type AvatarColorPref } from '../components/avatarConfig';

// 頭文字アバターの形・色をユーザー名キーで localStorage に保存（テーマと同じ流儀）。
const STYLE_KEY = 'avatar-style';
const COLOR_KEY = 'avatar-color';
const DEFAULT_STYLE: AvatarStyle = 'gradient';

function storageKey(base: string, username?: string): string {
  return username ? `${base}:${username}` : base;
}

export function loadAvatarStyle(username?: string): AvatarStyle {
  try {
    const raw = localStorage.getItem(storageKey(STYLE_KEY, username)) ?? localStorage.getItem(STYLE_KEY);
    if (raw && AVATAR_STYLES.some(style => style.id === raw)) return raw as AvatarStyle;
  } catch {
    // localStorage 不可環境ではデフォルトに戻す
  }
  return DEFAULT_STYLE;
}

export function loadAvatarColor(username?: string): AvatarColorPref {
  try {
    const raw = localStorage.getItem(storageKey(COLOR_KEY, username)) ?? localStorage.getItem(COLOR_KEY);
    if (raw === 'auto' || (raw && /^#[0-9a-fA-F]{6}$/.test(raw))) return raw;
  } catch {
    // 同上
  }
  return 'auto';
}

export function useAvatarPrefs(username?: string) {
  const [style, setStyleState] = useState<AvatarStyle>(() => loadAvatarStyle(username));
  const [color, setColorState] = useState<AvatarColorPref>(() => loadAvatarColor(username));

  useEffect(() => {
    setStyleState(loadAvatarStyle(username));
    setColorState(loadAvatarColor(username));
  }, [username]);

  const setStyle = useCallback((next: AvatarStyle) => {
    setStyleState(next);
    try {
      localStorage.setItem(storageKey(STYLE_KEY, username), next);
    } catch {
      // 書き込み失敗時は状態のみ反映
    }
  }, [username]);

  const setColor = useCallback((next: AvatarColorPref) => {
    setColorState(next);
    try {
      localStorage.setItem(storageKey(COLOR_KEY, username), next);
    } catch {
      // 同上
    }
  }, [username]);

  return { style, color, setStyle, setColor };
}
