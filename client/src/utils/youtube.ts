/**
 * YouTube IFrame API をロードする。
 * - 成功後の再呼び出しは即 resolve
 * - 読み込み失敗（回線断など）は reject し、死んだ script タグを掃除して
 *   次回呼び出しで自動的に再試行できるようにする（以前は失敗すると
 *   永遠に解決しない Promise とタグが残り、リロードまで全再生が失敗した）
 * - 読み込みが固まった場合に備えて タイムアウトでも reject する
 */
const LOAD_TIMEOUT_MS = 15000;

let ytApiPromise: Promise<void> | null = null;

export function loadYTApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');

    const cleanupAndReject = () => {
      script.remove();
      ytApiPromise = null;
      reject(new Error('YouTube プレイヤーを読み込めませんでした'));
    };
    const timerId = setTimeout(cleanupAndReject, LOAD_TIMEOUT_MS);

    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      clearTimeout(timerId);
      resolve();
    };

    // 以前の失敗で残った古いタグがあれば取り除く（残っていると読み込みが始まらない）
    document.querySelectorAll('script[src*="youtube.com/iframe_api"]').forEach(el => {
      if (el !== script) el.remove();
    });

    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => {
      clearTimeout(timerId);
      cleanupAndReject();
    };
    document.head.appendChild(script);
  });

  return ytApiPromise;
}
