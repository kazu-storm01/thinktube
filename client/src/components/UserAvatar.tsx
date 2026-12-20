import type { CSSProperties } from 'react';
import {
  avatarColor,
  darken,
  lighten,
  rgbComponents,
  type AvatarColorPref,
  type AvatarStyle,
} from './avatarConfig';
import { loadAvatarColor, loadAvatarStyle } from '../hooks/useAvatarPrefs';

function initialOf(name: string): string {
  return Array.from(name.trim())[0]?.toLocaleUpperCase('ja-JP') || '?';
}

// かな・漢字・全角は画数が多く小サイズで潰れやすいので、別扱いで大きく細く描く。
function isWideChar(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return (
    (code >= 0x3040 && code <= 0x30ff) || // ひらがな・カタカナ
    (code >= 0x3400 && code <= 0x9fff) || // CJK統合漢字
    (code >= 0xf900 && code <= 0xfaff) || // CJK互換漢字
    (code >= 0xff00 && code <= 0xffef) // 全角英数・記号
  );
}

interface Props {
  name: string;
  seed: string;
  size?: 'sm' | 'md' | 'lg';
  // 指定時はその形・色で描画（設定のライブプレビュー用）。未指定なら保存値を読む。
  variant?: AvatarStyle;
  color?: AvatarColorPref;
}

export default function UserAvatar({ name, seed, size = 'md', variant, color }: Props) {
  const style = variant ?? loadAvatarStyle(seed);
  const colorPref = color ?? loadAvatarColor(seed);
  const base = colorPref !== 'auto' ? colorPref : avatarColor(seed);
  const initial = initialOf(name);
  const wideClass = isWideChar(initial) ? ' user-avatar--cjk' : '';
  const cssVars = {
    '--user-avatar-color': base,
    '--user-avatar-color-2': lighten(base, 0.32),
    '--user-avatar-color-l': lighten(base, 0.58),
    '--user-avatar-color-d': darken(base, 0.28),
    '--user-avatar-rgb': rgbComponents(base),
  } as CSSProperties;
  return (
    <span
      className={`user-avatar user-avatar--${size} user-avatar--${style}${wideClass}`}
      style={cssVars}
      aria-hidden="true"
    >
      {initial}
    </span>
  );
}
