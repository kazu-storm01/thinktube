// Context ファイルはコンポーネントとフックを同時にエクスポートするのが慣例のため抑制
/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useState, useCallback, useEffect } from 'react';
import type { ReactNode } from 'react';
import { getCurrentUser, logoutUser } from '../api';

export interface AuthUser {
  username: string;
  displayName: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  login: (token: string, username: string, refreshToken?: string, displayName?: string) => void;
  setDisplayName: (displayName: string) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const TOKEN_KEY = 'auth_token';
const USER_KEY = 'auth_username';
const DISPLAY_NAME_KEY = 'auth_display_name';
const REFRESH_KEY = 'auth_refresh_token';

/** ログアウト時に AI 会話キャッシュ（sessionStorage）を消す。別ユーザーへの混入防止 */
function clearAiThreadCache() {
  try {
    const keys: string[] = [];
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith('aiChatThread:')) keys.push(k);
    }
    keys.forEach(k => sessionStorage.removeItem(k));
  } catch { /* sessionStorage 不可環境でも致命的でない */ }
}

function loadFromStorage(): { token: string | null; username: string | null; displayName: string | null } {
  return {
    token: localStorage.getItem(TOKEN_KEY),
    username: localStorage.getItem(USER_KEY),
    displayName: localStorage.getItem(DISPLAY_NAME_KEY),
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const stored = loadFromStorage();
  const [token, setToken] = useState<string | null>(stored.token);
  const [user, setUser] = useState<AuthUser | null>(
    stored.token && stored.username
      ? { username: stored.username, displayName: stored.displayName || stored.username }
      : null
  );

  const login = useCallback((newToken: string, username: string, refreshToken?: string, displayName?: string) => {
    localStorage.setItem(TOKEN_KEY, newToken);
    localStorage.setItem(USER_KEY, username);
    localStorage.setItem(DISPLAY_NAME_KEY, displayName || username);
    if (refreshToken) localStorage.setItem(REFRESH_KEY, refreshToken);
    setToken(newToken);
    setUser({ username, displayName: displayName || username });
  }, []);

  const setDisplayName = useCallback((displayName: string) => {
    localStorage.setItem(DISPLAY_NAME_KEY, displayName);
    setUser(current => current ? { ...current, displayName } : current);
  }, []);

  const logout = useCallback(() => {
    const refreshToken = localStorage.getItem(REFRESH_KEY);
    if (refreshToken) {
      void logoutUser(refreshToken).catch(() => undefined);
    }
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(DISPLAY_NAME_KEY);
    localStorage.removeItem(REFRESH_KEY);
    clearAiThreadCache();
    setToken(null);
    setUser(null);
  }, []);

  useEffect(() => {
    if (!token) return;
    let active = true;
    getCurrentUser()
      .then(current => {
        if (!active) return;
        localStorage.setItem(USER_KEY, current.username);
        localStorage.setItem(DISPLAY_NAME_KEY, current.displayName);
        setUser({ username: current.username, displayName: current.displayName });
      })
      .catch(() => { /* refresh interceptor handles expired sessions */ });
    return () => { active = false; };
  }, [token]);

  useEffect(() => {
    const handleExternalLogout = () => {
      clearAiThreadCache();
      localStorage.removeItem(DISPLAY_NAME_KEY);
      setToken(null);
      setUser(null);
    };
    window.addEventListener('auth:logout', handleExternalLogout);
    return () => window.removeEventListener('auth:logout', handleExternalLogout);
  }, []);

  return (
    <AuthContext.Provider value={{ user, token, login, setDisplayName, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
