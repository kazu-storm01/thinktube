// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** モジュール内のシングルトン Promise をテストごとにリセットするため動的 import する */
async function freshLoadYTApi() {
  vi.resetModules();
  const mod = await import('./youtube');
  return mod.loadYTApi;
}

function scriptTags(): HTMLScriptElement[] {
  return Array.from(document.querySelectorAll<HTMLScriptElement>('script[src*="youtube.com/iframe_api"]'));
}

beforeEach(() => {
  scriptTags().forEach(el => el.remove());
});

afterEach(() => {
  scriptTags().forEach(el => el.remove());
  delete window.YT;
  delete window.onYouTubeIframeAPIReady;
});

describe('loadYTApi', () => {
  it('読み込み失敗で reject し、死んだタグを残さない', async () => {
    const loadYTApi = await freshLoadYTApi();
    const promise = loadYTApi();
    const tags = scriptTags();
    expect(tags).toHaveLength(1);

    tags[0].onerror?.(new Event('error'));

    await expect(promise).rejects.toThrow('YouTube プレイヤーを読み込めませんでした');
    // 失敗したタグが掃除されていること（残ると次回以降の再生が全滅する）
    expect(scriptTags()).toHaveLength(0);
  });

  it('失敗後の再呼び出しで新しいタグを追加して再試行できる', async () => {
    const loadYTApi = await freshLoadYTApi();
    const first = loadYTApi();
    scriptTags()[0].onerror?.(new Event('error'));
    await expect(first).rejects.toThrow();

    const second = loadYTApi();
    const tags = scriptTags();
    expect(tags).toHaveLength(1);

    // API 準備完了をシミュレート
    window.YT = { Player: class {} } as unknown as typeof window.YT;
    window.onYouTubeIframeAPIReady?.();
    await expect(second).resolves.toBeUndefined();
  });

  it('API がロード済みなら即 resolve しタグを追加しない', async () => {
    const loadYTApi = await freshLoadYTApi();
    window.YT = { Player: class {} } as unknown as typeof window.YT;
    await expect(loadYTApi()).resolves.toBeUndefined();
    expect(scriptTags()).toHaveLength(0);
  });

  it('同時に複数回呼ばれても script タグは1つだけ', async () => {
    const loadYTApi = await freshLoadYTApi();
    const first = loadYTApi().catch(() => { /* このテストでは reject して破棄 */ });
    const second = loadYTApi().catch(() => { /* 同上 */ });
    expect(scriptTags()).toHaveLength(1);
    // 後始末: reject させてシングルトンをリセット
    scriptTags()[0].onerror?.(new Event('error'));
    await Promise.all([first, second]);
  });
});
