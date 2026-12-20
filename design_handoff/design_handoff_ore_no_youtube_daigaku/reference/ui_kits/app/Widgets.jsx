import React from 'react';

export function StatsWidget({ stats }) {
  const rate = stats.total > 0 ? Math.round((stats.watched / stats.total) * 100) : 0;
  return (
    <div className="ry-stats">
      <div className="ry-stat-cards">
        <Card value={stats.total} label="登録動画" />
        <Card value={stats.thisWeek} label="今週完了" variant="accent" />
        <Card value={stats.watched} label="視聴済み" variant="success" />
        <Card value={stats.streak > 0 ? stats.streak : '-'} label={stats.streak > 0 ? '日連続' : 'ストリーク'} variant="streak" />
      </div>
      <div className="ry-stat-prog">
        <div className="ry-stat-bar"><div className="ry-stat-fill" style={{ width: `${rate}%` }} /></div>
        <span>{rate}% 完了（{stats.watched}/{stats.total}本）</span>
      </div>
    </div>
  );
}

function Card({ value, label, variant }) {
  return (
    <div className={`ry-stat-card${variant ? ' ry-stat-card--' + variant : ''}`}>
      <span className="ry-stat-value">{value}</span>
      <span className="ry-stat-label">{label}</span>
    </div>
  );
}

export function Filters({ query, setQuery, status, setStatus }) {
  return (
    <div className="ry-filters">
      <input placeholder="ライブラリを検索..." value={query} onChange={e => setQuery(e.target.value)} />
      <select value={status} onChange={e => setStatus(e.target.value)}>
        <option value="all">すべて</option>
        <option value="unwatched">未視聴</option>
        <option value="watching">視聴中</option>
        <option value="watched">視聴済</option>
      </select>
    </div>
  );
}

export function Toast({ toasts, onDismiss }) {
  if (!toasts.length) return null;
  const icon = { success: '✓', error: '✕', info: 'ⓘ' };
  return (
    <div className="ry-toast-container">
      {toasts.map(t => (
        <div key={t.id} className={`ry-toast ry-toast-${t.type}`} onClick={() => onDismiss(t.id)}>
          <span className="ry-toast-icon">{icon[t.type]}</span>
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  );
}
