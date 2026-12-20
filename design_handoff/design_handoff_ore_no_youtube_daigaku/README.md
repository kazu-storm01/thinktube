# Handoff: 俺のYouTube大学 Design System

## Overview

A complete design system for **俺のYouTube大学 (Ore no YouTube Daigaku)** — a
Japanese YouTube study-video companion. The system covers the entire web app:
login, main video library, full-screen player with playlist sidebar, add-video
modal, stats widget, toast notifications, and both desktop + mobile layouts,
with a dark-theme variant.

This bundle is the contract between design and implementation for the
`kazu-storm01/MyPowerApp` repo (or any rewrite of it).

## About the Design Files

The files in this bundle are **design references created in HTML** — prototypes
showing intended look and behavior, **not production code to copy directly**.

The target codebase is **React + Vite + TypeScript** (see `client/src/`). Your
task is to **apply these design tokens and component patterns to the existing
codebase's components**, not to ship the HTML. The tokens already align with the
repo's `client/src/styles/tokens.css` variable names — in most cases a single
token-file replacement + per-component CSS cleanup is the right move.

If starting from scratch on another stack (Next.js, SwiftUI, etc.), use the
tokens + iconography rules in this README as the source of truth and recreate
the components in the target framework's idioms.

## Fidelity

**High-fidelity (hifi).** Final colors, typography, spacing, and interactions
are pixel-specified via CSS custom properties. Recreate the UI pixel-perfectly
using the codebase's patterns. Interactive prototype at
`reference/ui_kits/app/index.html` is the behavioral spec; static overview at
`reference/overview.html` is the layout spec.

## Screens / Views

All copy below is Japanese and must ship as-is.

### 01 — Login / 新規登録

- **Purpose:** Single-user auth via username+password OR Google OAuth
- **Layout:** Centered card on page-bg (`#f0f2f5`), card width 380px, padding
  `40px 36px`, radius `16px`, shadow `0 4px 24px rgba(0,0,0,.1)`
- **Components:**
  - Title `俺のYouTube大学` — 24px / 700 / `#1f2937`, center-aligned
  - Subtitle `ログイン` or `新規登録` — 16px / 400 / `#888`, center, 28px bottom margin
  - Input fields (username, password) — width 100%, border `1px #d1d5db`, radius
    `8px`, padding `9px 12px`, 14px text. Focus: border `#4f46e5`.
  - Primary button `ログイン` / `登録する` — full-width, bg `#4f46e5`, white, radius
    `8px`, padding `12px`, 16px / 600. Hover bg `#4338ca`. Press `scale(.97)`.
  - Divider with `または` label — thin line + centered caption (12px / `#9ca3af`)
  - Google button — white, border `1px #d1d5db`, radius `8px`, inline SVG Google
    G (four brand colors as paths), `Googleでログイン` label 14px / 500 / `#3c4043`
  - Toggle link `アカウントがない場合は 新規登録` — underlined, color `#4a90d9`, hover `#2b6cb0`
- **State:** `mode: 'login' | 'register'`, `username`, `password`
- **Validation:** password ≥ 6 chars on register (show inline message if short)

### 02 — Main library (main app surface)

- **Purpose:** Browse / search / filter YouTube videos the user has saved
- **Layout:**
  - Fixed dark header (bg `#1a1a2e`, padding `14px 28px`, shadow `0 2px 8px rgba(0,0,0,.2)`)
  - Main column max-width `1200px`, auto-margin, padding `24px 20px 96px`
  - Stats row (4 cards) → Filters row → video grid (auto-fill minmax 280px, 20px gap)
- **Header contents (left to right):**
  - Brand lockup: 28px indigo tile + play glyph + wordmark `俺のYouTube大学` (20px / 700 / `.5px` letter-spacing, white)
  - Tabs: `動画` / `プレイリスト` / `メモ` — 14px, inactive `rgba(255,255,255,.65)`, active white w/ `rgba(255,255,255,.15)` bg + 2px `#a5b4fc` underline that slides between tabs
  - Search: dark-translucent input + button, radius 10px (split L/R), placeholder `YouTube検索...`
  - `＋ 追加` — indigo pill, 14px / 600, `6 × 14` padding (compact)
  - `▶ 流し聴き` — translucent indigo pill, border `1px rgba(165,180,252,.5)`, rounded-full
  - User chip — transparent, border `1px rgba(255,255,255,.25)`, rounded-full
- **Stats cards (4 columns):**
  - `登録動画` — white card
  - `今週完了` — `#eef2ff` bg, value `#4338ca`
  - `視聴済み` — `#d1fae5` bg, value `#065f46`
  - `日連続` — `#fef3c7` bg, value `#78350f`
  - Each: radius 12px, padding 14px, `shadow-sm`, value 24px / 700, label 12px / `#6b7280`
  - Progress bar below: 8px tall, bg `#e5e7eb`, fill `#4f46e5`, rounded-full + counter label `48% 完了（23/48本）`
- **Filters:** text input (min-width 220px) + status select. 1px border `#d1d5db`, radius 8px, padding `8px 12px`.
- **Video card:** 280px min-width, white, radius 12px, `shadow-sm` rest → `shadow-md` + `translateY(-2px)` on hover (200ms ease)
  - Thumbnail: 16:9, top-radius 12px, youtube `mqdefault.jpg`
  - Play overlay: full-thumb, `rgba(0,0,0,.45)` on hover, 48px ▶ glyph fade-in
  - Status badge top-right: padding `3px 8px`, radius 12px, 12px / 600
    - `未視聴`: `#fef3c7` / `#78350f`
    - `視聴中`: `#dbeafe` / `#1e40af`
    - `視聴済`: `#d1fae5` / `#065f46`
  - Today toggle top-left: 28px circle, `rgba(255,255,255,.88)`, ☀ glyph, active state fills `#f59e0b` white
  - Info region: 12px/14px padding
    - Title 16px / 600 / `#1f2937`, 2-line clamp, 1.4 line-height
    - Channel 12px / `#6b7280`
    - Tag chips: `#f3f4f6` bg, `#6b7280` text, radius 4px, padding `2px 7px`, 12px
    - 3-dot menu button: 32×28, `···` 18px / 700 / 2px letter-spacing, `#9ca3af`, hover bg `#f3f4f6`
- **Empty state:** `動画がまだありません。＋ 追加 からYouTubeのURLを貼ってください。` — 14px / `#9ca3af`, 60px vertical padding, centered

### 03 — 3-dot menu (dropdown on video card)

- Triggered by `···` button, absolute-positioned above the button
- Container: white, radius 8px, `shadow-lg` (`0 4px 16px rgba(0,0,0,.16)`), min-width 200px, 4px padding
- Entry animation: `scale(.95) translateY(8px)` → `scale(1) translateY(0)`, 150ms `cubic-bezier(.34,1.56,.64,1)`
- Items (each with inline 14×14 SVG, fill currentColor):
  - `プレイリストに追加` — list-plus glyph
  - `AI学習（要約・クイズ）` — academic-cap glyph (path in `ui_kits/app/index.html`)
  - `編集` — pencil glyph
  - `削除` — trash glyph, text color `#ef4444`
- Item hover: bg flips to `#eef2ff`, text + icon become `#4f46e5`
- Delete hover: bg `#fef2f2`, text stays `#ef4444`

### 04 — Full-screen player modal

- **Purpose:** YouTube IFrame playback with playlist sidebar, notes tab, AI panel
- **Layout:**
  - Fixed overlay, bg `rgba(0,0,0,.85)`, z-index 200, 16px padding
  - Container: max-width 1280px, radius 12px, bg `#000`, shadow `0 24px 80px rgba(0,0,0,.6)`, flex column
  - Top session bar: `rgba(0,0,0,.55)` bg, padding `8px 16px`, 12px text
    - Kind label `プレイリスト` — 12px / 700 / `#a5b4fc`
    - Name ellipsized — `rgba(255,255,255,.75)`
    - Progress pill `3 / 12` — `rgba(165,180,252,.12)` bg, 600 weight, `padding 2px 10px`, rounded-full
  - Body: flex row, main player (flex 1) + sidebar (300px)
  - Main player header: `#1a1a2e` bg, padding `10px 14px`, title 14px / 600 / white, action buttons `▭` / `✦ AI` / `×`
  - Frame: 16:9 aspect, black bg, YouTube iframe
  - Controls row: `#1a1a2e` bg, centered, `◂ 前へ`, progress, `次へ ▸` — translucent-white pill buttons
  - Sidebar: `#1a1a2e` bg, 300px width, border-left `1px rgba(255,255,255,.08)`
    - Tab row: `再生リスト` / `メモ`, inactive `rgba(255,255,255,.45)`, active white + `#a5b4fc` 2px bottom border + `rgba(165,180,252,.06)` bg
    - Playlist items: flex row, 60px thumb + title, active bg `#2d2b55`
- **State:** `currentVideo`, `playlist`, `activeTab: 'list' | 'notes' | 'ai'`, `resumePosition`
- **Entry animation:** `fadeIn` on overlay (200ms ease-out), modal scaleIn (250ms `ease-out-back`)

### 05 — Add-video modal

- Overlay `rgba(0,0,0,.5)`, centered modal
- Modal: white, radius 16px, max-width 620px, height 82vh, shadow-modal (`0 20px 60px rgba(0,0,0,.3)`)
- Header: `動画を追加` 20px / 700 + close `×`
- Search input: full-width, border `1px #d1d5db`, radius 8px, padding `10px 14px`
- Results list: scrollable, 8px gap. Each item: 80×45 thumb, title 14px / 500, channel 12px / `#9ca3af`, `＋` button 36×36 circle, `1.5px #4f46e5` border, hover fills indigo white
- **Behavior:** paste URL → auto-fetch title/thumbnail, or search query → YouTube Data API

### 06 — Toast

- Fixed bottom-right, 24px offset, flex-column 8px gap
- Each toast: radius 8px, padding `12px 16px`, white text, 14px, `shadow-lg`
- Bg: success `#065f46`, error `#dc2626`, info `#1a1a2e`
- Icon slot: success `✓`, error `✕`, info `ⓘ` (20px wide, centered)
- Entry: `translateX(20px)` + `opacity 0` → 0 / 1, 300ms `ease-out-back`
- Auto-dismiss 2.8s; click to dismiss early

### 07 — Mobile (< 768px)

- Header collapses: brand + hamburger + user chip only
- Bottom nav fixed: 48px tall, white, 1px top border, 3 columns (動画 / リスト / メモ), 18×18 SVG above 9px label, active `#4f46e5`
- FAB for `＋ 追加`: 48×48 circle, `#4f46e5` bg, white `＋` 22px, `shadow 0 8px 20px rgba(79,70,229,.35)`, positioned 14px from right, 64px from bottom (above bottom nav)
- Player sidebar becomes bottom sheet: radius `14px 14px 0 0`, grab handle (36×4 `#d1d5db` pill), tab row same as desktop
- Single-column video grid (cards span 100%)

### 08 — Dark theme

- Toggle via `data-theme="dark"` on `<html>` — all tokens have dark-mode overrides
- Page bg `#0b1220`, card bg `#162033` (border `1px #1f2940`)
- Accent shifts to `#818cf8` (indigo-400); status pills use darker-mode variants
- Chrome unchanged (header was already dark)
- See `reference/colors_and_type.css` `[data-theme='dark']` block for full mapping

## Interactions & Behavior

- **Card hover:** 200ms `translateY(-2px)` + shadow escalation sm→md
- **Button press:** `scale(0.97)` on active (no color change)
- **Disabled button:** `opacity .4–.6`; loading variant animates a gentle `btnPulse`
- **Modal enter:** fade 200ms + scale-in 250ms `cubic-bezier(.34, 1.56, .64, 1)`
- **Toast:** slide 300ms with overshoot easing; stacks vertically, FIFO dismiss
- **Dropdown:** same scaleIn as modal, dismisses on outside-click
- **Tab underline:** `width` + `left` animate together, 250ms `cubic-bezier(.4,0,.2,1)`
- **`prefers-reduced-motion`:** global override — duration 0.01ms, animation-iteration 1
- **Focus:** always `2px solid #4f46e5` + 2px outline-offset (never removed)

## State Management

- **Auth:** JWT in `localStorage`, decoded into `{ userId, username, email }` context
- **Videos:** server-backed list `{ id, title, channel, thumbnail, status, tags[], isToday, resumeSeconds, playlistIds[] }`. Optimistic updates for status toggle + today pin.
- **Player session:** `{ kind: 'library' | 'playlist' | 'today' | 'stream', items, index, resumeMap }`
- **Toasts:** local array, auto-dismiss timer per id
- **Theme:** `data-theme` attribute on `<html>`, persisted to `localStorage`

## Design Tokens

See `reference/colors_and_type.css` for the canonical, full token sheet.
Abridged:

**Colors:**
- Background: `--color-bg-primary:#1a1a2e` · `--color-bg-secondary:#16213e` · `--color-bg-page:#f0f2f5` · `--color-bg-card:#ffffff` · `--color-bg-card-hover:#f8f9fa`
- Text: `--color-text-heading:#1f2937` · `--color-text-primary:#222222` · `--color-text-secondary:#6b7280` · `--color-text-muted:#9ca3af` · `--color-text-on-dark:#e0e0e0`
- Accent: `--color-accent:#4f46e5` · `--color-accent-hover:#4338ca` · `--color-accent-light:#a5b4fc` · `--color-accent-bg:#eef2ff`
- Semantic: danger `#ef4444` / success `#22c55e` / warning `#f59e0b` + each's light bg
- Borders: `#e5e7eb` ambient, `#d1d5db` inputs

**Spacing (4px grid):** 4 / 8 / 12 / 16 / 20 / 24 / 32 / 40

**Radii:** 2 / 4 / 8 / 12 / 16 / ∞

**Shadows:**
- `--shadow-sm: 0 1px 4px rgba(0,0,0,.08)` — card rest
- `--shadow-md: 0 2px 8px rgba(0,0,0,.12)` — card hover
- `--shadow-lg: 0 4px 16px rgba(0,0,0,.16)` — dropdowns, toasts
- `--shadow-modal: 0 20px 60px rgba(0,0,0,.3)`
- `--shadow-player: 0 24px 80px rgba(0,0,0,.6)`

**Typography:**
- Family: `-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif` (system stack — Japanese resolves to OS default: SF JP / Yu Gothic / Hiragino)
- Sizes: 10.4 / 12 / 14 / 16 / 18 / 20 / 24 / 32 / 48
- Weights: 400 / 500 / 600 / 700
- Line-height: 1.25 headings, 1.5 body

**Motion:**
- `--transition-fast: 150ms ease` — hover / focus / dropdown
- `--transition-normal: 250ms ease` — tabs, theme
- `--ease-out-back: cubic-bezier(.34, 1.56, .64, 1)` — modal, toast, dropdown
- `--ease-out-smooth: cubic-bezier(.16, 1, .3, 1)` — player

## Assets

- `reference/assets/logo.svg` — **placeholder** indigo tile + play glyph. The real product logo is not in the repo subtree imported here; use the app's `public/icon-192.png` if available.
- `reference/assets/google-g.svg` — Google G official four-path SVG (lifted verbatim from `client/src/components/LoginPage.tsx`)
- `reference/assets/icon-videos.svg` / `icon-playlists.svg` / `icon-notes.svg` — bottom-nav Material-style filled paths, 24×24
- **Iconography rule:** inline 24×24 filled-path SVG (`fill="currentColor"`) or Unicode glyphs (`＋ ▶ ✦ ☀ ··· ✎ ✓ ✕ ⓘ`). **Never Lucide / Heroicons / Feather / Material Icons font.** YouTube thumbnails are the only raster imagery (`https://img.youtube.com/vi/{id}/mqdefault.jpg`).

## Content / Copy

- **Language:** 100% Japanese UI. No `あなた`. No honorifics.
- **Numbers:** half-width digits with Japanese counter suffixes (`12本`, `5日連続`, `3件`)
- **Tone:** conversational polite-neutral (`する`/です). Terminal `。` on full sentences (onboarding step copy, empty-state explanations). No terminal punctuation on button labels or chips.
- **Specific strings to ship verbatim:**
  - Brand: `俺のYouTube大学`
  - Nav: `動画` / `プレイリスト` / `メモ`
  - Actions: `＋ 追加` / `▶ 流し聴き` / `はじめる` / `保存` / `キャンセル` / `削除` / `編集`
  - Login: `ログイン` / `新規登録` / `ユーザー名を入力` / `パスワードを入力` / `6文字以上` / `アカウントがない場合は 新規登録` / `Googleでログイン` / `または`
  - Menu: `プレイリストに追加` / `AI学習（要約・クイズ）`
  - Status: `未視聴` / `視聴中` / `視聴済`
  - Stats: `登録動画` / `今週完了` / `視聴済み` / `日連続` / `{n}% 完了（{w}/{t}本）`
  - Toast: `プレイリストに追加しました` / `動画の取得に失敗しました` / `視聴位置を保存しました`
  - Empty: `動画がまだありません。＋ 追加 からYouTubeのURLを貼ってください。`

## Files in this bundle

```
design_handoff_ore_no_youtube_daigaku/
├── README.md                      ← this file (start here)
├── reference/
│   ├── colors_and_type.css        ← CANONICAL token sheet — drop into codebase
│   ├── overview.html              ← 11 screens at a glance (layout spec)
│   ├── ui_kits/app/
│   │   ├── index.html             ← interactive click-through prototype (behavioral spec)
│   │   ├── styles.css             ← prefixed (ry-) component CSS matching codebase class shapes
│   │   ├── Header.jsx             ← React reference components
│   │   ├── VideoCard.jsx
│   │   ├── Widgets.jsx
│   │   └── Modals.jsx
│   ├── preview/*.html             ← 23 specimen cards (per-token, per-component)
│   └── assets/                    ← logo, google-g, nav icons
```

## How to apply this to the existing codebase (React / Vite)

1. **Replace tokens:** copy the `:root { … }` block from `reference/colors_and_type.css`
   into `client/src/styles/tokens.css`. Variable names align — this single edit
   propagates across all components.
2. **Verify each component** against the corresponding preview card + section
   above. Differences are usually:
   - Hover/focus polish (add `translateY(-2px)` + shadow escalation)
   - Focus outlines (`2px solid var(--color-accent)` + offset 2px)
   - Motion consistency (use the named `--ease-out-*` tokens)
   - Iconography compliance (replace any imported icon sets with inline 24×24 SVG)
3. **Dark theme:** ensure `<html data-theme="dark">` toggle is wired; tokens are ready.
4. **Do NOT** copy `ry-*` prefixed classes — they're for the standalone UI kit.
   Use the existing component class names (`.video-card`, `.header`, etc.) and
   adjust their CSS to match.

## Open questions

- **Logo:** real product logo not in the imported subtree — currently using a
  placeholder indigo tile. Confirm final mark before ship.
- **AI panel UX:** the player's `✦ AI` button is stubbed here; spec the
  streaming summary + quiz generation flow separately.
- **Playlist drag-reorder:** not covered in mocks; codebase has it — keep existing behavior.
