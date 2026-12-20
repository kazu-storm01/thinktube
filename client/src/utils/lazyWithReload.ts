import { lazy } from 'react';
import type { ComponentType } from 'react';

const RELOADED_AT_KEY = 'chunk_reload_at';
const RELOAD_COOLDOWN_MS = 60_000;

/**
 * React.lazy のラッパー。デプロイ直後は古いチャンクURLがサーバーから消えるため、
 * 開きっぱなしの画面から再生等を押すと動的 import が失敗し、素の lazy では
 * 画面全体が真っ白になる（実際に発生した）。失敗時は一度だけページを
 * 再読み込みして新しい index とチャンクを取り直す。直近に再読み込み済みなら
 * 無限ループを避けて throw し、ErrorBoundary に表示を任せる。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithReload<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
) {
  return lazy(() =>
    importer().catch((error: unknown) => {
      const lastReload = Number(sessionStorage.getItem(RELOADED_AT_KEY) ?? 0);
      if (Date.now() - lastReload > RELOAD_COOLDOWN_MS) {
        try { sessionStorage.setItem(RELOADED_AT_KEY, String(Date.now())); } catch { /* private mode */ }
        window.location.reload();
        // リロードが始まるまで何も描画しない（未解決のまま保留）
        return new Promise<never>(() => {});
      }
      throw error;
    }),
  );
}
