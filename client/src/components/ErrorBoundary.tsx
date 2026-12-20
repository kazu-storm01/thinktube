import { Component } from 'react';
import type { ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

/**
 * 描画中の例外でアプリ全体が真っ白になるのを防ぐ最後の受け皿。
 * チャンク読み込み失敗は lazyWithReload が先に自動リロードで回復を試み、
 * それでもだめな場合にここへ落ちてくる。
 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="app-error-fallback" role="alert">
          <h1>画面を表示できませんでした</h1>
          <p>再読み込みすると直ることがほとんどです。</p>
          <button type="button" className="btn-primary" onClick={() => window.location.reload()}>
            再読み込み
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
