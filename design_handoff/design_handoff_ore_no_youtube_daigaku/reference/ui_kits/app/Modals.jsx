import React, { useState } from 'react';

export function LoginPage({ onLogin }) {
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const toggle = () => setMode(m => m === 'login' ? 'register' : 'login');
  return (
    <div className="ry-login-overlay">
      <div className="ry-login-card">
        <h1 className="ry-login-title">俺のYouTube大学</h1>
        <h2 className="ry-login-subtitle">{mode === 'login' ? 'ログイン' : '新規登録'}</h2>
        <form className="ry-login-form" onSubmit={e => { e.preventDefault(); onLogin(username || 'kazu'); }}>
          <div className="ry-fg">
            <label>ユーザー名</label>
            <input value={username} onChange={e => setUsername(e.target.value)} placeholder="ユーザー名を入力" autoFocus />
          </div>
          <div className="ry-fg">
            <label>パスワード</label>
            <input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder={mode === 'register' ? '6文字以上' : 'パスワードを入力'} />
          </div>
          <button type="submit" className="ry-btn-primary ry-login-btn">
            {mode === 'login' ? 'ログイン' : '登録する'}
          </button>
        </form>
        <div className="ry-login-divider"><span>または</span></div>
        <button type="button" className="ry-google-btn" onClick={() => onLogin('kazu')}>
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="18" height="18">
            <path fill="#EA4335" d="M24 9.5c3.14 0 5.95 1.08 8.17 2.84l6.09-6.09C34.46 3.07 29.5 1 24 1 14.82 1 7.07 6.48 3.64 14.22l7.1 5.52C12.5 13.72 17.8 9.5 24 9.5z"/>
            <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
            <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.1-5.52C1.29 17.22 0 20.47 0 24c0 3.53 1.29 6.78 3.43 9.11l7.1-5.52z"/>
            <path fill="#34A853" d="M24 47c5.94 0 10.9-1.97 14.56-5.33l-7.73-6c-2.02 1.37-4.58 2.18-6.83 2.18-6.19 0-11.49-4.22-13.36-9.91l-7.1 5.52C7.07 41.52 14.82 47 24 47z"/>
          </svg>
          Googleでログイン
        </button>
        <div className="ry-login-toggle">
          {mode === 'login' ? 'アカウントがない場合は ' : 'すでにアカウントをお持ちの場合は '}
          <button type="button" className="ry-link-btn" onClick={toggle}>
            {mode === 'login' ? '新規登録' : 'ログイン'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function PlayerModal({ video, onClose }) {
  if (!video) return null;
  return (
    <div className="ry-player-overlay" onClick={onClose}>
      <div className="ry-player" onClick={e => e.stopPropagation()}>
        <div className="ry-player-session-bar">
          <span className="ry-session-kind">プレイリスト</span>
          <span className="ry-session-name">React 完全攻略</span>
          <span className="ry-session-progress">3 / 12</span>
        </div>
        <div className="ry-player-body">
          <div className="ry-player-main">
            <div className="ry-player-header">
              <h3 className="ry-player-title">{video.title}</h3>
              <div className="ry-player-header-actions">
                <button className="ry-player-float-btn" title="ミニ化">▭</button>
                <button className="ry-player-float-btn" title="AI">✦ AI</button>
                <button className="ry-player-close" onClick={onClose}>×</button>
              </div>
            </div>
            <div className="ry-player-frame">
              <img src={video.thumbnail} alt="" />
              <div className="ry-player-center">▶</div>
            </div>
            <div className="ry-playlist-controls">
              <button className="ry-ctrl-btn">◂ 前へ</button>
              <span className="ry-ctrl-progress">3 / 12</span>
              <button className="ry-ctrl-btn">次へ ▸</button>
            </div>
          </div>
          <aside className="ry-player-sidebar">
            <div className="ry-sidebar-tabs">
              <button className="ry-sidebar-tab active">再生リスト</button>
              <button className="ry-sidebar-tab">メモ</button>
            </div>
            <div className="ry-playlist-items">
              {[1,2,3,4,5,6].map(i => (
                <div key={i} className={`ry-pl-item${i === 3 ? ' active' : ''}`}>
                  <span className="ry-pl-num">{i}</span>
                  <div className="ry-pl-thumb" />
                  <span className="ry-pl-title">useEffect の依存配列を完全に理解する（{i}）</span>
                </div>
              ))}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

export function AddVideoModal({ onClose, onAdd }) {
  const [q, setQ] = useState('');
  const results = MOCK_SEARCH.filter(r => !q || r.title.includes(q));
  return (
    <div className="ry-modal-overlay" onClick={onClose}>
      <div className="ry-modal ry-add-modal" onClick={e => e.stopPropagation()}>
        <div className="ry-add-header">
          <h2>動画を追加</h2>
          <button className="ry-player-close" onClick={onClose}>×</button>
        </div>
        <input className="ry-add-search" placeholder="YouTubeを検索 / URLを貼り付け"
          value={q} onChange={e => setQ(e.target.value)} autoFocus />
        <div className="ry-add-results">
          {results.map(r => (
            <div key={r.id} className="ry-add-item">
              <img src={r.thumbnail} alt="" className="ry-add-thumb" />
              <div className="ry-add-info">
                <div className="ry-add-title">{r.title}</div>
                <div className="ry-add-channel">{r.channel}</div>
              </div>
              <button className="ry-add-btn" onClick={() => onAdd(r)}>＋</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const MOCK_SEARCH = [
  { id: 's1', title: '【React解説】useEffect完全攻略', channel: 'プログラミングチャンネル', thumbnail: 'https://img.youtube.com/vi/dGcsHMXbSOA/mqdefault.jpg' },
  { id: 's2', title: 'TypeScript 型レベルプログラミング入門', channel: 'Dev Academy', thumbnail: 'https://img.youtube.com/vi/ahCwqrYpIuM/mqdefault.jpg' },
  { id: 's3', title: 'Transformer Architecture を絵で理解する', channel: 'AI Study', thumbnail: 'https://img.youtube.com/vi/zxQyTK8quyY/mqdefault.jpg' },
];
