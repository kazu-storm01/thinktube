// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Video } from '../types';
import { ToastProvider } from './Toast';
import AiStudyModal from './AiStudyModal';

const apiMocks = vi.hoisted(() => ({
  addVideoNote: vi.fn(),
  fetchAiAskDailyUsage: vi.fn(),
  fetchCachedSummary: vi.fn(),
  fetchCachedQuiz: vi.fn(),
  fetchCachedFlashcards: vi.fn(),
  fetchCachedActions: vi.fn(),
  generateSummary: vi.fn(),
  generateQuiz: vi.fn(),
  generateFlashcards: vi.fn(),
  generateActions: vi.fn(),
  recordRecall: vi.fn(),
  getVideoActions: vi.fn(),
  saveVideoActions: vi.fn(),
  updateActionStatus: vi.fn(),
}));

vi.mock('../api', () => ({
  ...apiMocks,
  getErrorMessage: (error: unknown, fallback: string) =>
    error instanceof Error ? error.message : fallback,
}));

vi.mock('./AiChat', () => ({
  default: () => <div>AI質問</div>,
}));

const video: Video = {
  id: 1,
  youtube_id: 'test-video',
  title: 'テスト動画',
  thumbnail: '',
  category: '',
  tags: '',
  status: 'unwatched',
  memo: '',
  channel_name: 'テストチャンネル',
  play_count: 0,
  last_position_seconds: 0,
  today_date: '',
  created_at: '2026-06-21 00:00:00',
  updated_at: '2026-06-21 00:00:00',
};

function renderModal(props: Partial<Parameters<typeof AiStudyModal>[0]> = {}) {
  return render(
    <ToastProvider>
      <AiStudyModal video={video} onClose={() => {}} {...props} />
    </ToastProvider>,
  );
}

beforeEach(() => {
  Object.values(apiMocks).forEach(mock => mock.mockReset());
  apiMocks.fetchAiAskDailyUsage.mockResolvedValue({
    askRemaining: 10,
    askLimit: 10,
  });
  apiMocks.fetchCachedSummary.mockResolvedValue(null);
  apiMocks.fetchCachedQuiz.mockResolvedValue(null);
  apiMocks.fetchCachedFlashcards.mockResolvedValue(null);
  apiMocks.fetchCachedActions.mockResolvedValue(null);
  apiMocks.generateQuiz.mockResolvedValue({ items: [] });
  apiMocks.generateFlashcards.mockResolvedValue({ cards: [] });
  apiMocks.getVideoActions.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.history.replaceState(null, '', window.location.href);
});

describe('AiStudyModal のフラッシュカード', () => {
  it('生成したカードを栞に保存できる', async () => {
    const onNoteSaved = vi.fn();
    apiMocks.generateFlashcards.mockResolvedValue({
      cards: [
        { front: '重要な問い', back: '重要な答え' },
        { front: '次の問い', back: '次の答え' },
      ],
    });
    apiMocks.addVideoNote.mockResolvedValue({});
    renderModal({ onNoteSaved });

    fireEvent.click(screen.getByRole('tab', { name: '試す' }));
    fireEvent.click(screen.getByRole('button', { name: 'カードでめくる' }));
    fireEvent.click(screen.getByRole('button', { name: 'カードを生成' }));

    await screen.findByText('重要な問い');
    fireEvent.click(screen.getByRole('button', { name: '栞に保存' }));

    await waitFor(() => {
      expect(apiMocks.addVideoNote).toHaveBeenCalledWith(1, {
        timestamp_seconds: 0,
        content: expect.stringContaining('# フラッシュカード'),
      });
    });
    expect(apiMocks.addVideoNote.mock.calls[0][1].content).toContain('## 1. 重要な問い');
    expect(apiMocks.addVideoNote.mock.calls[0][1].content).toContain('重要な答え');
    expect(onNoteSaved).toHaveBeenCalledTimes(1);
  });
});

describe('AiStudyModal の品質切替', () => {
  it('生成中は品質を切り替えられない', async () => {
    let resolveSummary: ((value: null) => void) | undefined;
    apiMocks.generateSummary.mockReturnValue(
      new Promise<null>(resolve => {
        resolveSummary = resolve;
      }),
    );
    renderModal();

    const qualityButton = screen.getByRole('button', { name: '高速' });
    fireEvent.click(qualityButton);
    expect((screen.getByRole('button', { name: '高品質' }) as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: '要約を生成' }));

    await waitFor(() => {
      expect((screen.getByRole('button', { name: '高品質' }) as HTMLButtonElement).disabled).toBe(true);
    });
    expect(apiMocks.generateSummary).toHaveBeenCalledWith(
      expect.objectContaining({ quality: 'high' }),
      expect.any(Function),
      expect.any(AbortSignal),
    );

    resolveSummary?.(null);
    await waitFor(() => {
      expect((screen.getByRole('button', { name: '高品質' }) as HTMLButtonElement).disabled).toBe(false);
    });
  });

  it('高品質の失敗後に高速で再試行できる', async () => {
    apiMocks.generateSummary
      .mockRejectedValueOnce(new Error('生成に失敗しました'))
      .mockResolvedValueOnce({
        summary: '高速モデルの要約',
        generatedAt: '2026-06-21T00:00:00.000Z',
        length: 'medium',
        cached: false,
      });
    renderModal();

    fireEvent.click(screen.getByRole('button', { name: '高速' }));
    fireEvent.click(screen.getByRole('button', { name: '要約を生成' }));

    const retryButton = await screen.findByRole('button', { name: '高速で再試行' });
    fireEvent.click(retryButton);

    await waitFor(() => expect(screen.getByText('高速モデルの要約')).toBeTruthy());
    expect(apiMocks.generateSummary).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ quality: 'high' }),
      expect.any(Function),
      expect.any(AbortSignal),
    );
    expect(apiMocks.generateSummary).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ quality: 'fast' }),
      expect.any(Function),
      expect.any(AbortSignal),
    );
    // 再試行の解決後に loading が解除されるまで待つ（同期評価だと CI の遅い環境でフレーキー）
    await waitFor(() =>
      expect((screen.getByRole('button', { name: '高速' }) as HTMLButtonElement).disabled).toBe(false),
    );
  });
});
