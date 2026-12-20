# Web app UI kit — 俺のYouTube大学

Click-through recreation of the single web surface. Covers the main `動画` tab
with header, stats, filters, video grid, full-screen player modal, add-video
modal, login, and toast — all the primary high-signal surfaces of the app.

## Files

- `index.html` — interactive demo; mount point + inline App
- `styles.css` — prefixed (`ry-`) stylesheet lifted from the codebase
- `Header.jsx` — header + tabs + search + actions (reference component file)
- `VideoCard.jsx` — thumbnail card + 3-dot menu + status badge
- `Widgets.jsx` — StatsWidget + Filters + Toast
- `Modals.jsx` — LoginPage, PlayerModal, AddVideoModal

The runnable demo inlines copies of these components into `index.html` to avoid
cross-file-scope issues in the no-build Babel setup. The JSX files act as
drop-in references for production code.

## Try it

1. Open `index.html`
2. Click a video thumbnail → opens the full-screen player with playlist sidebar
3. Click `＋ 追加` → add-video modal with fake YouTube search
4. Click `···` on any card → 3-dot menu with playlist / AI / edit / delete
5. Click ☀ on a thumbnail → toggles "今日のキュー" state
6. Switch tabs — playlists/notes are stub surfaces (codebase replicates deep per-tab UI, out of scope here)

## What's intentionally not recreated

- Drag-to-reorder in playlists
- Real YouTube IFrame API playback (thumbnail placeholder instead)
- AI streaming panel (Gemini)
- Mobile bottom-nav + FAB (desktop-only in this kit)
- Dark theme toggle (system tokens support it — `data-theme="dark"` on `<html>`)
