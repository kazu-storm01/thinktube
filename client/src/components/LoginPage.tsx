import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import { exchangeOAuthCode, loginUser, registerUser } from '../api';

type Mode = 'login' | 'register';

const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '';
const SESSION_EXPIRED_KEY = 'auth_session_expired';
const canUseGoogleOAuth =
  Boolean(GOOGLE_CLIENT_ID) &&
  (
    window.location.protocol === 'https:' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1'
  );

function makeOAuthStateKey(): string {
  if (crypto.randomUUID) {
    return `google_oauth_${crypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `google_oauth_${Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')}`;
}

export default function LoginPage() {
  const { login } = useAuth();
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<Mode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(() => {
    if (sessionStorage.getItem(SESSION_EXPIRED_KEY)) {
      sessionStorage.removeItem(SESSION_EXPIRED_KEY);
      return 'セッションが切れました。もう一度ログインしてください';
    }
    return '';
  });
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!username.trim()) {
      setError('ユーザー名とパスワードを入力してください');
      usernameRef.current?.focus();
      return;
    }
    if (!password) {
      setError('ユーザー名とパスワードを入力してください');
      passwordRef.current?.focus();
      return;
    }
    if (new TextEncoder().encode(password).length > 72) {
      setError('パスワードはUTF-8で72バイト以内にしてください');
      passwordRef.current?.focus();
      return;
    }
    setLoading(true);
    try {
      const fn = mode === 'login' ? loginUser : registerUser;
      const res = await fn(username.trim(), password) as {
        token: string;
        username: string;
        displayName?: string;
        refreshToken?: string;
      };
      login(res.token, res.username, res.refreshToken, res.displayName);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'エラーが発生しました');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLogin = () => {
    if (!GOOGLE_CLIENT_ID) {
      setError('Google Client IDが設定されていません');
      return;
    }

    const stateKey = makeOAuthStateKey();
    localStorage.setItem('google_oauth_pending', stateKey);

    // サーバー経由のコールバック（authorization code flow）
    const backendBase = (import.meta.env.VITE_API_URL ?? 'http://localhost:3003/api').replace(/\/api$/, '');
    const params = new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID,
      redirect_uri: `${backendBase}/api/auth/google/callback`,
      response_type: 'code',
      scope: 'email profile openid',
      prompt: 'select_account',
      state: stateKey,
    });

    const w = 500, h = 600;
    const popup = window.open(
      `https://accounts.google.com/o/oauth2/v2/auth?${params}`,
      'google-oauth',
      `width=${w},height=${h},left=${Math.round((screen.width - w) / 2)},top=${Math.round((screen.height - h) / 2)}`,
    );

    if (!popup) {
      localStorage.removeItem('google_oauth_pending');
      setError('ポップアップがブロックされました。ブラウザのポップアップ許可設定を確認してください');
      return;
    }

    setLoading(true);
    setError('');

    let finished = false;
    let bc: BroadcastChannel | null = null;

    const handleResult = async (stored: string) => {
      if (finished) return;
      finished = true;
      clearInterval(poll);
      bc?.close();
      localStorage.removeItem(stateKey);
      localStorage.removeItem('google_oauth_pending');
      if (!stored) {
        setError('Googleログインがキャンセルされました');
        setLoading(false);
        return;
      }
      try {
        const data = JSON.parse(stored) as { code?: string; token?: string; username: string; refreshToken?: string; error?: string };
        if (data.error) {
          setError('Googleでログインできませんでした');
          setLoading(false);
          return;
        }
        if (data.code) {
          const exchanged = await exchangeOAuthCode(data.code);
          login(exchanged.token, exchanged.username, exchanged.refreshToken, exchanged.displayName);
          return;
        }
        if (!data.token) {
          setError('Googleでログインできませんでした');
          setLoading(false);
          return;
        }
        login(data.token, data.username, data.refreshToken);
      } catch (e: unknown) {
        setError(e instanceof Error ? e.message : 'Googleでログインできませんでした');
        setLoading(false);
      }
    };

    // BroadcastChannel で即時通知を受信（COOP対策）
    if ('BroadcastChannel' in window) {
      bc = new BroadcastChannel('google_oauth_channel');
      bc.onmessage = (ev: MessageEvent<{ stateKey: string; stored: string }>) => {
        if (ev.data?.stateKey === stateKey) {
          handleResult(ev.data.stored);
        }
      };
    }

    // localStorage ポーリング（フォールバック）
    const poll = setInterval(() => {
      const stored = localStorage.getItem(stateKey);
      if (stored !== null) {
        handleResult(stored);
        return;
      }
      // COOP により popup.closed が誤って true になることがあるため
      // google_oauth_pending が残っている間はキャンセル扱いにしない
      const pending = localStorage.getItem('google_oauth_pending');
      if (!pending && popup.closed) {
        if (!finished) {
          finished = true;
          clearInterval(poll);
          bc?.close();
          localStorage.removeItem(stateKey);
          setLoading(false);
        }
      }
    }, 300);

    // タイムアウト（5分）
    setTimeout(() => {
      if (!finished) {
        finished = true;
        clearInterval(poll);
        bc?.close();
        localStorage.removeItem(stateKey);
        localStorage.removeItem('google_oauth_pending');
        setError('ログインがタイムアウトしました');
        setLoading(false);
      }
    }, 5 * 60 * 1000);
  };

  const toggleMode = () => {
    setMode(m => (m === 'login' ? 'register' : 'login'));
    setError('');
  };

  return (
    <div className="login-overlay">
      <div className="login-card">
        <h1 className="login-title">
          <img src="/icon.svg" alt="" className="login-logo" />
          ThinkTube
        </h1>
        <p className="login-value-proposition">
          気になる動画を整理し、栞とメモですぐ振り返れます。
        </p>
        <h2 className="login-subtitle">
          {mode === 'login' ? 'ログイン' : '新規登録'}
        </h2>

        <form onSubmit={handleSubmit} className="login-form">
          <div className="form-group">
            <label htmlFor="login-username">ユーザー名</label>
            <input
              ref={usernameRef}
              id="login-username"
              type="text"
              value={username}
              onChange={e => setUsername(e.target.value)}
              placeholder="ユーザー名を入力"
              autoFocus
              autoComplete="username"
              disabled={loading}
            />
          </div>

          <div className="form-group">
            <label htmlFor="login-password">パスワード</label>
            <div className="password-input-wrap">
              <input
                ref={passwordRef}
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={e => setPassword(e.target.value)}
                onKeyUp={e => setCapsLockOn(e.getModifierState('CapsLock'))}
                onBlur={() => setCapsLockOn(false)}
                placeholder={mode === 'register' ? '6文字以上' : 'パスワードを入力'}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                disabled={loading}
              />
              <button
                type="button"
                className="password-toggle-btn"
                onClick={() => setShowPassword(v => !v)}
                disabled={loading}
                aria-label={showPassword ? 'パスワードを隠す' : 'パスワードを表示'}
              >
                {showPassword ? '隠す' : '表示'}
              </button>
            </div>
            {capsLockOn && <p className="login-hint">CapsLockがオンです</p>}
            {mode === 'register' && <p className="login-hint">6文字以上で入力してください</p>}
          </div>

          {error && <p className="login-error" role="alert">{error}</p>}

          <button
            type="submit"
            className="btn-primary login-btn"
            disabled={loading}
            aria-busy={loading}
          >
            {loading
              ? mode === 'login' ? 'ログイン中...' : '登録中...'
              : mode === 'login' ? 'ログイン' : '登録する'}
          </button>
        </form>

        {canUseGoogleOAuth ? (
          <>
            <div className="login-divider">
              <span>または</span>
            </div>

            <div className="google-login-wrapper">
              <button
                type="button"
                className="google-btn"
                onClick={handleGoogleLogin}
                disabled={loading}
              >
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="20" height="20">
              <path fill="#EA4335" d="M24 9.5c3.14 0 5.95 1.08 8.17 2.84l6.09-6.09C34.46 3.07 29.5 1 24 1 14.82 1 7.07 6.48 3.64 14.22l7.1 5.52C12.5 13.72 17.8 9.5 24 9.5z"/>
              <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
              <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.1-5.52C1.29 17.22 0 20.47 0 24c0 3.53 1.29 6.78 3.43 9.11l7.1-5.52z"/>
              <path fill="#34A853" d="M24 47c5.94 0 10.9-1.97 14.56-5.33l-7.73-6c-2.02 1.37-4.58 2.18-6.83 2.18-6.19 0-11.49-4.22-13.36-9.91l-7.1 5.52C7.07 41.52 14.82 47 24 47z"/>
              <path fill="none" d="M0 0h48v48H0z"/>
            </svg>
            Googleでログイン
              </button>
            </div>
          </>
        ) : null}

        <div className="login-toggle">
          {mode === 'login' ? (
            <>
              アカウントがない場合は{' '}
              <button type="button" className="link-btn" onClick={toggleMode}>
                新規登録
              </button>
            </>
          ) : (
            <>
              すでにアカウントをお持ちの場合は{' '}
              <button type="button" className="link-btn" onClick={toggleMode}>
                ログイン
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
