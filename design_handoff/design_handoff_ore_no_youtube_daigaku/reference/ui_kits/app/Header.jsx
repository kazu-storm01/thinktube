import React from 'react';

export function Logo({ size = 32 }) {
  return (
    <span className="ry-logo" style={{ width: size, height: size }}>
      <svg viewBox="0 0 64 64" width={size} height={size}>
        <rect width="64" height="64" rx="14" fill="#1a1a2e" />
        <rect x="11" y="18" width="42" height="28" rx="5" fill="#4f46e5" />
        <path d="M28 26 L28 38 L40 32 Z" fill="#ffffff" />
      </svg>
    </span>
  );
}

export function Header({ tab, setTab, user = 'kazu', onAdd, onStream }) {
  const tabs = [
    { id: 'videos', label: '動画' },
    { id: 'playlists', label: 'プレイリスト' },
    { id: 'notes', label: 'メモ' },
  ];
  return (
    <header className="ry-header">
      <div className="ry-header-left">
        <h1><Logo size={28} />俺のYouTube大学</h1>
        <nav className="ry-tabs" role="tablist">
          {tabs.map(t => (
            <button
              key={t.id}
              className={tab === t.id ? 'ry-tab active' : 'ry-tab'}
              onClick={() => setTab(t.id)}
              role="tab"
              aria-selected={tab === t.id}
            >{t.label}</button>
          ))}
        </nav>
      </div>
      <div className="ry-header-right">
        {tab === 'videos' && (
          <form className="ry-search" onSubmit={e => e.preventDefault()}>
            <input placeholder="YouTube検索..." />
            <button type="submit">検索</button>
          </form>
        )}
        {tab === 'videos' && (
          <button className="ry-btn-primary ry-btn-compact" onClick={onAdd}>＋ 追加</button>
        )}
        <button className="ry-btn-stream" onClick={onStream}>▶ 流し聴き</button>
        <button className="ry-btn-user">{user}</button>
      </div>
    </header>
  );
}
