// 頭文字アバターの形・色の共有定義。UserAvatar / 設定モーダル / useAvatarPrefs で使う。

export type AvatarStyle = 'gradient' | 'squircle' | 'glossy' | 'tint' | 'mono' | 'ring';
// 'auto' はユーザー名から自動。それ以外は #rrggbb。
export type AvatarColorPref = 'auto' | string;

export const AVATAR_COLORS = [
  '#365314',
  '#155e75',
  '#1e3a8a',
  '#4c1d95',
  '#701a75',
  '#7f1d1d',
  '#78350f',
  '#374151',
];

export const AVATAR_STYLES: { id: AvatarStyle; label: string }[] = [
  { id: 'gradient', label: 'グラデ円' },
  { id: 'squircle', label: '角丸' },
  { id: 'glossy', label: '光沢' },
  { id: 'tint', label: '淡色' },
  { id: 'mono', label: 'モノ' },
  { id: 'ring', label: 'リング' },
];

export function avatarColor(seed: string): string {
  let hash = 0;
  for (const character of seed) {
    hash = ((hash << 5) - hash + character.codePointAt(0)!) | 0;
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function mixChannel(hex: string, fn: (channel: number) => number): string {
  const value = Number.parseInt(hex.slice(1), 16);
  const part = (shift: number) =>
    Math.max(0, Math.min(255, fn((value >> shift) & 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${part(16)}${part(8)}${part(0)}`;
}

// 白方向に混ぜた明色（グラデ上側）。color-mix 非依存で全環境に対応。
export function lighten(hex: string, amount: number): string {
  return mixChannel(hex, channel => Math.round(channel + (255 - channel) * amount));
}

// 黒方向に寄せた暗色（グロッシーの陰）。
export function darken(hex: string, amount: number): string {
  return mixChannel(hex, channel => Math.round(channel * (1 - amount)));
}

// rgba() に渡す "r, g, b" 文字列（淡色の半透明用）。
export function rgbComponents(hex: string): string {
  const value = Number.parseInt(hex.slice(1), 16);
  return `${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}`;
}
