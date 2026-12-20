// @vitest-environment jsdom
import { render, waitFor, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ConfirmDialog from './ConfirmDialog';

afterEach(() => {
  cleanup();
  // 各テスト後にモーダルが積んだ履歴エントリを掃除する
  window.history.replaceState(null, '', window.location.href);
});

describe('ConfirmDialog のモーダル履歴', () => {
  it('ブラウザの戻る（popstate）で onCancel が呼ばれ閉じる', async () => {
    const onCancel = vi.fn();
    render(
      <ConfirmDialog message="「動画」を削除しますか？" onConfirm={() => {}} onCancel={onCancel} />,
    );

    // useModal は setTimeout(0) で履歴エントリを push する。完了を待つ
    await waitFor(() => {
      const state = window.history.state as Record<string, unknown> | null;
      expect(state?.myPowerAppModal).toBeTruthy();
    });

    // 戻る = モーダル用エントリから前のエントリへ。popstate で閉じるはず
    window.history.back();

    await waitFor(() => expect(onCancel).toHaveBeenCalledTimes(1));
  });

  it('戻る操作の前は onCancel が呼ばれない', async () => {
    const onCancel = vi.fn();
    render(
      <ConfirmDialog message="確認" onConfirm={() => {}} onCancel={onCancel} />,
    );
    await waitFor(() => {
      const state = window.history.state as Record<string, unknown> | null;
      expect(state?.myPowerAppModal).toBeTruthy();
    });
    expect(onCancel).not.toHaveBeenCalled();
  });
});
