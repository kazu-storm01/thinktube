import React, { useState } from 'react';

export function StatusBadge({ status }) {
  const labels = { unwatched: '未視聴', watching: '視聴中', watched: '視聴済' };
  return <span className={`ry-status ry-status-${status}`}>{labels[status]}</span>;
}

export function VideoCard({ video, onPlay, onToggleToday }) {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div className="ry-card">
      <div className="ry-thumb">
        <img src={video.thumbnail} alt="" loading="lazy" />
        <button className="ry-play" onClick={onPlay} aria-label="再生">▶</button>
        <StatusBadge status={video.status} />
        <button
          className={`ry-today${video.isToday ? ' active' : ''}`}
          onClick={onToggleToday}
          aria-label="今日のキュー"
        >☀</button>
      </div>
      <div className="ry-info">
        <h3 title={video.title}>{video.title}</h3>
        {video.channel && <span className="ry-channel">{video.channel}</span>}
        {video.tags?.length > 0 && (
          <div className="ry-meta">
            {video.tags.map(t => <span key={t} className="ry-tag">{t}</span>)}
          </div>
        )}
        <div className="ry-actions">
          <div className="ry-menu-wrap">
            <button className="ry-menu-btn" onClick={e => { e.stopPropagation(); setMenuOpen(v => !v); }}>···</button>
            {menuOpen && (
              <div className="ry-menu" onClick={e => e.stopPropagation()}>
                <button><Svg d="M14 10H2v2h12v-2zm0-4H2v2h12V6zm4 8v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zM2 16h8v-2H2v2z" />プレイリストに追加</button>
                <button><Svg d="M12 3L1 9l11 6 9-4.91V17h2V9L12 3zm-7 13v4l7 4 7-4v-4l-7 4-7-4z" />AI学習（要約・クイズ）</button>
                <button><Svg d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 000-1.41l-2.34-2.34a1 1 0 00-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z" />編集</button>
                <button className="ry-menu-danger"><Svg d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" />削除</button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Svg({ d }) {
  return <svg viewBox="0 0 24 24" width="14" height="14"><path d={d} fill="currentColor" /></svg>;
}

export function VideoGrid({ videos, onPlay, onToggleToday }) {
  if (!videos.length) return <div className="ry-empty">動画がまだありません。＋ 追加 からYouTubeのURLを貼ってください。</div>;
  return (
    <div className="ry-grid">
      {videos.map(v => <VideoCard key={v.id} video={v} onPlay={() => onPlay(v)} onToggleToday={() => onToggleToday(v)} />)}
    </div>
  );
}
