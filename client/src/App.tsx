import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { KeyboardEvent } from 'react';
import { getVideo, createLinkNonce, extractYoutubeId, getErrorMessage, getSubscriptions } from './api';
import { AuthProvider, useAuth } from './context/AuthContext';
import { lazyWithReload } from './utils/lazyWithReload';
import { useTheme } from './hooks/useTheme';
import { useAvatarPrefs } from './hooks/useAvatarPrefs';
import { useModal } from './hooks/useModal';
import LoginPage from './components/LoginPage';
import VideoList from './components/VideoList';
import NotesView from './components/NotesView';
import SubscriptionsView from './components/SubscriptionsView';
import FloatingPlayer from './components/FloatingPlayer';
import WelcomeGuide from './components/WelcomeGuide';
import PwaInstallBanner from './components/PwaInstallBanner';
import ModalLoadingFallback from './components/ModalLoadingFallback';
import AddVideoModal from './components/AddVideoModal';
import UserAvatar from './components/UserAvatar';
import UserSettingsModal from './components/UserSettingsModal';
import { ToastProvider, useToast } from './components/Toast';
import { BookmarkMark, PlusMark } from './components/IconMarks';
import type { FloatingVideoState, PlayerSession } from './playerTypes';
import { shouldShowWelcome } from './utils/welcomeState';
import './App.css';

const UnifiedPlayer = lazyWithReload(() => import('./components/player/UnifiedPlayer'));

type Tab = 'study' | 'channels' | 'notes';
type AppModalState =
  | { type: 'closed' }
  | { type: 'add'; initialQuery?: string };

const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '';
const PLAYER_HISTORY_KEY = 'myPowerAppPlayer';

function makeOAuthStateKey(): string {
  if (crypto.randomUUID) {
    return `google_oauth_${crypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `google_oauth_${Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')}`;
}

function getGoogleLinkErrorMessage(error: string): string {
  if (error === 'google_already_linked') {
    return 'このGoogleアカウントは既に別のユーザーに連携されています';
  }
  return 'Googleと連携できませんでした';
}

function AppContent() {
  const { user, token, logout, setDisplayName } = useAuth();
  const toast = useToast();
  const { mode: themeMode, setMode: setThemeMode } = useTheme(user?.username);
  const {
    style: avatarStyle,
    color: avatarColor,
    setStyle: setAvatarStyle,
    setColor: setAvatarColor,
  } = useAvatarPrefs(user?.username);
  const [linkMsg, setLinkMsg] = useState<string | null>(null);

  const [tab, setTab] = useState<Tab>('study');

  // タブ切替をクロスフェードさせる（View Transitions 対応ブラウザのみ。
  // 非対応・reduced-motion は即時切替のまま）
  const changeTab = useCallback((next: Tab) => {
    const doc = document as Document & { startViewTransition?: (cb: () => void) => void };
    if (!doc.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setTab(next);
      return;
    }
    doc.startViewTransition(() => {
      flushSync(() => setTab(next));
    });
  }, []);

  const [activeModal, setActiveModal] = useState<AppModalState>({ type: 'closed' });
  const [refresh, setRefresh] = useState(0);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [floatingVideo, setFloatingVideo] = useState<FloatingVideoState | null>(null);
  const [playerSession, setPlayerSession] = useState<PlayerSession | null>(null);
  // 登録チャンネルのアバター（チャンネル名→画像）。「次に見る動画」など
  // VideoList 外から再生したときも起動演出にチャンネルアイコンを出すため App でも保持する
  const [channelAvatars, setChannelAvatars] = useState<Record<string, string>>({});
  const [playerCloseRequest, setPlayerCloseRequest] = useState(0);
  const [autoPlayToday, setAutoPlayToday] = useState(false);
  const [showWelcome, setShowWelcome] = useState(() => user ? shouldShowWelcome(user.username) : false);
  const userMenuButtonRef = useRef<HTMLButtonElement>(null);
  const addModalTriggerRef = useRef<HTMLButtonElement | null>(null);
  const playerSessionRef = useRef<PlayerSession | null>(null);
  const playerHistoryActiveRef = useRef(false);
  const playerHistoryClosePendingRef = useRef(false);
  const playerHistoryCloseTimerRef = useRef<number | undefined>(undefined);
  const playerClosePendingRef = useRef(false);

  useEffect(() => {
    if (user) setShowWelcome(shouldShowWelcome(user.username));
  }, [user]);

  useEffect(() => {
    getSubscriptions()
      .then(subs => {
        const map: Record<string, string> = {};
        subs.forEach(s => { if (s.thumbnail) map[s.title] = s.thumbnail; });
        setChannelAvatars(map);
      })
      .catch(() => { /* non-critical: アイコンは頭文字フォールバック */ });
  }, []);

  const closeUserMenu = useCallback(() => setShowUserMenu(false), []);
  const userMenuRef = useModal(closeUserMenu, {
    enabled: showUserMenu,
    lockScroll: false,
    history: true,
  });

  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
    window.setTimeout(() => userMenuButtonRef.current?.focus(), 0);
  }, []);

  const finishClosingPlayer = useCallback(async () => {
    window.clearTimeout(playerHistoryCloseTimerRef.current);
    playerHistoryCloseTimerRef.current = undefined;
    if (playerClosePendingRef.current) return;
    playerClosePendingRef.current = true;
    const session = playerSessionRef.current;
    playerSessionRef.current = null;
    setPlayerSession(null);
    try {
      await session?.onClose?.();
    } finally {
      playerClosePendingRef.current = false;
    }
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      if (!playerSessionRef.current) return;
      if (window.history.state?.[PLAYER_HISTORY_KEY] === true) return;
      playerHistoryActiveRef.current = false;
      if (playerHistoryClosePendingRef.current) {
        playerHistoryClosePendingRef.current = false;
        window.clearTimeout(playerHistoryCloseTimerRef.current);
        playerHistoryCloseTimerRef.current = undefined;
        void finishClosingPlayer();
        return;
      }
      setPlayerCloseRequest(request => request + 1);
    };
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.clearTimeout(playerHistoryCloseTimerRef.current);
    };
  }, [finishClosingPlayer]);

  // PWAの共有ターゲット / アプリショートカットからの起動クエリを処理
  useEffect(() => {
    if (!user) return;
    const params = new URLSearchParams(window.location.search);
    const shared = params.get('shared_url') || params.get('shared_text') || params.get('shared_title');
    const action = params.get('action');
    if (!shared && !action) return;
    window.history.replaceState(null, '', window.location.pathname);
    if (shared) {
      // 共有テキストは「タイトル + URL」の形式もあるため、URL部分を抜き出して正規化する
      const urlInText = shared.match(/https?:\/\/\S+/)?.[0] ?? shared.trim();
      const id = extractYoutubeId(urlInText);
      setActiveModal({ type: 'add', initialQuery: id ? `https://www.youtube.com/watch?v=${id}` : urlInText });
    } else if (action === 'add') {
      setActiveModal({ type: 'add' });
    } else if (action === 'play-today') {
      setTab('study');
      setAutoPlayToday(true);
    }
  }, [user]);

  // ログインしていない場合はログインページを表示
  if (!user) {
    return <LoginPage />;
  }

  const canLinkGoogle =
    GOOGLE_CLIENT_ID &&
    (
      window.location.protocol === 'https:' ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1'
    );

  const handleLinkGoogle = async () => {
    if (!token || !GOOGLE_CLIENT_ID) return;

    let nonce: string;
    try {
      nonce = await createLinkNonce();
    } catch {
      setLinkMsg('連携コードを取得できませんでした');
      return;
    }

    const stateKey = makeOAuthStateKey();
    localStorage.setItem('google_oauth_pending', stateKey);

    const oauthState = `link:${stateKey}:${nonce}`;
    const backendBase = (import.meta.env.VITE_API_URL ?? 'http://localhost:3003/api').replace(/\/api$/, '');
    const params = new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID,
      redirect_uri: `${backendBase}/api/auth/google/callback`,
      response_type: 'code',
      scope: 'email profile openid',
      prompt: 'select_account',
      state: oauthState,
    });

    const w = 500, h = 600;
    const popup = window.open(
      `https://accounts.google.com/o/oauth2/v2/auth?${params}`,
      'google-link',
      `width=${w},height=${h},left=${Math.round((screen.width - w) / 2)},top=${Math.round((screen.height - h) / 2)}`,
    );
    if (!popup) {
      localStorage.removeItem('google_oauth_pending');
      return;
    }

    let finished = false;
    let bc: BroadcastChannel | null = null;
    const handleResult = (stored: string) => {
      if (finished) return;
      finished = true;
      clearInterval(poll);
      window.clearTimeout(timeoutId);
      bc?.close();
      window.removeEventListener('storage', onStorage);
      localStorage.removeItem(stateKey);
      localStorage.removeItem('google_oauth_pending');
      if (!stored) { setLinkMsg('連携がキャンセルされました'); return; }
      try {
        const data = JSON.parse(stored) as { linked?: boolean; username?: string; error?: string };
        if (data.error) setLinkMsg(getGoogleLinkErrorMessage(data.error));
        else if (data.linked) setLinkMsg('Googleアカウントを連携しました！次回からGoogleでもログインできます');
        else setLinkMsg('連携できませんでした');
      } catch { setLinkMsg('連携できませんでした'); }
    };

    const onStorage = (ev: StorageEvent) => {
      if (ev.key === stateKey && ev.newValue !== null) handleResult(ev.newValue);
    };
    window.addEventListener('storage', onStorage);

    if ('BroadcastChannel' in window) {
      bc = new BroadcastChannel('google_oauth_channel');
      bc.onmessage = (ev: MessageEvent<{ stateKey: string; stored: string }>) => {
        if (ev.data?.stateKey === stateKey) handleResult(ev.data.stored);
      };
    }
    const poll = setInterval(() => {
      const stored = localStorage.getItem(stateKey);
      if (stored !== null) { handleResult(stored); return; }
      const pending = localStorage.getItem('google_oauth_pending');
      if (!pending && popup.closed && !finished) {
        finished = true; clearInterval(poll); bc?.close();
        window.clearTimeout(timeoutId);
        window.removeEventListener('storage', onStorage);
        localStorage.removeItem(stateKey);
        localStorage.removeItem('google_oauth_pending');
        setLinkMsg('連携がキャンセルされました');
      }
    }, 300);
    const timeoutId = window.setTimeout(() => {
      if (finished) return;
      finished = true;
      clearInterval(poll);
      bc?.close();
      window.removeEventListener('storage', onStorage);
      localStorage.removeItem(stateKey);
      localStorage.removeItem('google_oauth_pending');
      setLinkMsg('Google連携がタイムアウトしました');
    }, 5 * 60 * 1000);
  };

  const openPlayer = (session: PlayerSession) => {
    setFloatingVideo(null);
    if (!playerSessionRef.current) {
      window.history.pushState(
        { ...(window.history.state ?? {}), [PLAYER_HISTORY_KEY]: true },
        '',
        window.location.href,
      );
      playerHistoryActiveRef.current = true;
      playerHistoryClosePendingRef.current = false;
    }
    playerSessionRef.current = session;
    setPlayerSession(session);
  };

  const closePlayer = () => {
    if (
      playerHistoryActiveRef.current &&
      window.history.state?.[PLAYER_HISTORY_KEY] === true
    ) {
      playerHistoryActiveRef.current = false;
      playerHistoryClosePendingRef.current = true;
      window.history.back();
      window.clearTimeout(playerHistoryCloseTimerRef.current);
      playerHistoryCloseTimerRef.current = window.setTimeout(() => {
        if (!playerHistoryClosePendingRef.current) return;
        playerHistoryClosePendingRef.current = false;
        void finishClosingPlayer();
      }, 500);
      return;
    }
    playerHistoryActiveRef.current = false;
    playerHistoryClosePendingRef.current = false;
    void finishClosingPlayer();
  };

  const handleFloat = (youtubeId: string, title: string, currentTime?: number, videoId?: number) => {
    setFloatingVideo({ youtubeId, title, videoId, startTime: currentTime ? Math.floor(currentTime) : undefined });
  };

  const handleExpand = async (currentTime: number) => {
    if (!floatingVideo?.videoId) return;
    try {
      const video = await getVideo(floatingVideo.videoId);
      setFloatingVideo(null);
      openPlayer({
        mode: { type: 'single', video, initialTime: currentTime },
        launchVisual: {
          youtubeId: video.youtube_id,
          title: video.title,
          channelName: video.channel_name,
          thumbnail: video.thumbnail,
        },
      });
    } catch (e) {
      // 取得失敗時はミニプレーヤーを維持しつつ、無反応に見えないよう通知
      toast.error(getErrorMessage(e, '動画を読み込めませんでした'));
    }
  };

  const handleExpandWithAi = async (currentTime: number) => {
    if (!floatingVideo?.videoId) return;
    try {
      const video = await getVideo(floatingVideo.videoId);
      setFloatingVideo(null);
      openPlayer({
        mode: { type: 'single', video, initialTime: currentTime },
        openAiOnMount: true,
        launchVisual: {
          youtubeId: video.youtube_id,
          title: video.title,
          channelName: video.channel_name,
          thumbnail: video.thumbnail,
        },
      });
    } catch (e) {
      // 取得失敗時はミニプレーヤーを維持しつつ、無反応に見えないよう通知
      toast.error(getErrorMessage(e, '動画を読み込めませんでした'));
    }
  };

  const closeAddModal = () => {
    setActiveModal({ type: 'closed' });
    requestAnimationFrame(() => addModalTriggerRef.current?.focus());
  };

  const handleAdded = () => {
    closeAddModal();
    setRefresh(r => r + 1);
  };

  const handleWelcomeComplete = () => {
    setShowWelcome(false);
    setActiveModal(current => current.type === 'add' ? current : { type: 'add' });
  };

  const handleMainTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const tabs: Tab[] = ['study', 'channels', 'notes'];
    const currentIndex = tabs.indexOf(tab);
    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabs.length - 1;
    else return;

    event.preventDefault();
    changeTab(tabs[nextIndex]);
    const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    buttons?.[nextIndex]?.focus();
  };

  return (
    <div className="app">
      <header className="header">
        <div className="header-left">
          <h1><img loading="lazy" src="/icon.svg" alt="" className="header-logo" />ThinkTube</h1>
          <nav className="tab-nav" role="tablist" aria-label="メインナビゲーション">
            <button className={tab === 'study' ? 'tab active' : 'tab'} onClick={() => changeTab('study')} onKeyDown={handleMainTabKeyDown} role="tab" id="tab-study" aria-selected={tab === 'study'} aria-controls="panel-study" tabIndex={tab === 'study' ? 0 : -1}>学習</button>
            <button className={tab === 'channels' ? 'tab active' : 'tab'} onClick={() => changeTab('channels')} onKeyDown={handleMainTabKeyDown} role="tab" id="tab-channels" aria-selected={tab === 'channels'} aria-controls="panel-channels" tabIndex={tab === 'channels' ? 0 : -1}>チャンネル</button>
            <button className={tab === 'notes' ? 'tab active' : 'tab'} onClick={() => changeTab('notes')} onKeyDown={handleMainTabKeyDown} role="tab" id="tab-notes" aria-selected={tab === 'notes'} aria-controls="panel-notes" tabIndex={tab === 'notes' ? 0 : -1}>栞</button>
          </nav>
        </div>
        <div className="header-right">
          <button
            className="btn-primary btn-compact"
            onClick={event => {
              addModalTriggerRef.current = event.currentTarget;
              setActiveModal({ type: 'add' });
            }}
            aria-label="動画を追加"
          >
            動画を追加
          </button>

          <div className="header-dropdown-wrap">
            <button
              ref={userMenuButtonRef}
              className="btn-user"
              onClick={() => setShowUserMenu(v => !v)}
              aria-label="ユーザーメニュー"
              aria-expanded={showUserMenu}
              aria-haspopup="dialog"
            >
              <UserAvatar name={user.displayName} seed={user.username} size="sm" variant={avatarStyle} color={avatarColor} />
              <span className="btn-user-name">{user.displayName}</span>
            </button>
            {showUserMenu && (
              <div className="header-dropdown-layer">
                <div className="header-dropdown-backdrop" onClick={() => setShowUserMenu(false)} />
                <div
                  ref={userMenuRef}
                  className="header-dropdown header-dropdown-right"
                  role="dialog"
                  aria-label="ユーザー設定"
                >
                  <div className="header-user-summary">
                    <UserAvatar name={user.displayName} seed={user.username} size="md" variant={avatarStyle} color={avatarColor} />
                    <div>
                      <strong>{user.displayName}</strong>
                      <span>@{user.username}</span>
                    </div>
                  </div>
                  <button onClick={() => { setShowUserMenu(false); setSettingsOpen(true); }}>
                    設定
                  </button>
                  {canLinkGoogle && (
                    <button onClick={() => { setShowUserMenu(false); handleLinkGoogle(); }}>
                      Google連携
                    </button>
                  )}
                  <button onClick={() => { setShowUserMenu(false); setShowWelcome(true); }}>
                    使い方を見る
                  </button>
                  <button onClick={() => { setShowUserMenu(false); logout(); }}>
                    ログアウト
                  </button>
                </div>
              </div>
            )}
          </div>

          {linkMsg && (
            <div className="link-msg" onClick={() => setLinkMsg(null)}>{linkMsg}</div>
          )}
        </div>
      </header>
      <main>
        <section id="panel-study" role="tabpanel" aria-labelledby="tab-study" hidden={tab !== 'study'}>
          {tab === 'study' && (
            <>
              <VideoList
                key={refresh}
                onOpenPlayer={openPlayer}
                autoPlayToday={autoPlayToday}
                onAutoPlayConsumed={() => setAutoPlayToday(false)}
                onAddVideo={() => setActiveModal({ type: 'add' })}
              />
            </>
          )}
        </section>
        <section id="panel-channels" role="tabpanel" aria-labelledby="tab-channels" hidden={tab !== 'channels'}>
          {tab === 'channels' && <SubscriptionsView />}
        </section>
        <section id="panel-notes" role="tabpanel" aria-labelledby="tab-notes" hidden={tab !== 'notes'}>
          {tab === 'notes' && <NotesView onOpenPlayer={openPlayer} onOpenLibrary={() => changeTab('study')} />}
        </section>
      </main>

      {/* モバイル用ボトムナビゲーション */}
      <nav className="bottom-nav" aria-label="モバイルナビゲーション">
        <button className={tab === 'study' ? 'bottom-nav-item active' : 'bottom-nav-item'} onClick={() => changeTab('study')} aria-current={tab === 'study' ? 'page' : undefined}>
          <svg viewBox="0 0 24 24" width="20" height="20"><path d="M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-8 12.5v-9l6 4.5-6 4.5z" fill="currentColor"/></svg>
          <span>学習</span>
        </button>
        <button className={tab === 'channels' ? 'bottom-nav-item active' : 'bottom-nav-item'} onClick={() => changeTab('channels')} aria-current={tab === 'channels' ? 'page' : undefined}>
          <svg viewBox="0 0 24 24" width="20" height="20"><path d="M10 16.5l6-4.5-6-4.5v9zM12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z" fill="currentColor"/></svg>
          <span>チャンネル</span>
        </button>
        <button className={tab === 'notes' ? 'bottom-nav-item active' : 'bottom-nav-item'} onClick={() => changeTab('notes')} aria-current={tab === 'notes' ? 'page' : undefined}>
          <BookmarkMark size={20} filled={tab === 'notes'} />
          <span>栞</span>
        </button>
        <button
          type="button"
          className="bottom-nav-item bottom-nav-add"
          onClick={event => {
            addModalTriggerRef.current = event.currentTarget;
            setActiveModal({ type: 'add' });
          }}
          aria-label="動画を追加"
        >
          <span className="bottom-nav-add-icon" aria-hidden="true"><PlusMark size={18} /></span>
          <span>追加</span>
        </button>
      </nav>
      {!showWelcome && <PwaInstallBanner />}
      {showWelcome && (
        <WelcomeGuide
          username={user.username}
          onComplete={handleWelcomeComplete}
          onDismiss={() => setShowWelcome(false)}
        />
      )}
      {!showWelcome && activeModal.type === 'add' && (
        <AddVideoModal
          initialQuery={activeModal.initialQuery}
          onClose={closeAddModal}
          onAdded={handleAdded}
        />
      )}
      {settingsOpen && (
        <UserSettingsModal
          username={user.username}
          displayName={user.displayName}
          themeMode={themeMode}
          avatarStyle={avatarStyle}
          avatarColor={avatarColor}
          onThemeChange={setThemeMode}
          onAvatarStyleChange={setAvatarStyle}
          onAvatarColorChange={setAvatarColor}
          onDisplayNameChange={setDisplayName}
          onSaved={() => toast.success('設定を保存しました')}
          onClose={closeSettings}
        />
      )}
      {playerSession && (
        <Suspense fallback={<ModalLoadingFallback onClose={closePlayer} />}>
          <UnifiedPlayer
            key={playerSession.mode.type === 'single' ? `single-${playerSession.mode.video.id}` : 'player'}
            mode={playerSession.mode}
            onClose={() => { void closePlayer(); }}
            onFloat={handleFloat}
            onWatched={playerSession.onWatched ? () => Promise.resolve(playerSession.onWatched?.()) : undefined}
            onPlayVideo={video => openPlayer({
              mode: { type: 'single', video },
              onWatched: () => setRefresh(r => r + 1),
              launchVisual: {
                youtubeId: video.youtube_id,
                title: video.title,
                channelName: video.channel_name,
                channelAvatar: channelAvatars[video.channel_name],
                thumbnail: video.thumbnail,
              },
            })}
            openAiOnMount={playerSession.openAiOnMount}
            initialRadioMode={playerSession.initialRadioMode}
            launchVisual={playerSession.launchVisual}
            closeRequestKey={playerCloseRequest}
          />
        </Suspense>
      )}
      {floatingVideo && (
        <FloatingPlayer
          youtubeId={floatingVideo.youtubeId}
          title={floatingVideo.title}
          videoId={floatingVideo.videoId}
          startTime={floatingVideo.startTime}
          onClose={() => setFloatingVideo(null)}
          onExpand={floatingVideo.videoId ? handleExpand : undefined}
          onExpandWithAi={floatingVideo.videoId ? handleExpandWithAi : undefined}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <AppContent />
      </ToastProvider>
    </AuthProvider>
  );
}
