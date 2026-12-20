// @vitest-environment jsdom

import { act, renderHook, waitFor } from '@testing-library/react';
import type { RefObject } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Video } from '../types';

const mocks = vi.hoisted(() => ({
  generateRadioScript: vi.fn(),
  speak: vi.fn(),
  cancelSpeech: vi.fn(),
}));

vi.mock('../api', () => ({
  generateRadioScript: mocks.generateRadioScript,
}));

vi.mock('../utils/speech', () => ({
  cancelSpeech: mocks.cancelSpeech,
  isSpeechSupported: () => true,
  primeSpeechVoices: () => () => {},
  speak: mocks.speak,
}));

import { useEducationRadio } from './useEducationRadio';

const videos: Video[] = [
  {
    id: 1,
    youtube_id: 'dQw4w9WgXcQ',
    title: '一本目',
    thumbnail: '',
    category: '',
    tags: '',
    status: 'unwatched',
    memo: '',
    channel_name: '',
    play_count: 0,
    last_position_seconds: 0,
    today_date: '',
    created_at: '',
    updated_at: '',
  },
  {
    id: 2,
    youtube_id: '9bZkp7q19f0',
    title: '二本目',
    thumbnail: '',
    category: '',
    tags: '',
    status: 'unwatched',
    memo: '',
    channel_name: '',
    play_count: 0,
    last_position_seconds: 0,
    today_date: '',
    created_at: '',
    updated_at: '',
  },
];

describe('useEducationRadio', () => {
  beforeEach(() => {
    mocks.generateRadioScript.mockReset();
    mocks.speak.mockReset();
    mocks.cancelSpeech.mockReset();
    mocks.generateRadioScript.mockResolvedValue({
      opening: '番組を始めます。',
      bridges: ['続いて二本目です。'],
      closing: '番組を終わります。',
    });
    mocks.speak.mockResolvedValue('ended');
  });

  it('reads the opening and bridge around natural playback transitions', async () => {
    const player = {
      pauseVideo: vi.fn(),
      playVideo: vi.fn(),
    };
    const advance = vi.fn();
    const { result } = renderHook(() => useEducationRadio({
      initialEnabled: true,
      eligible: true,
      videos,
      programName: 'テスト番組',
      playerRef: { current: player } as unknown as RefObject<YTPlayer | null>,
      onError: vi.fn(),
      onInfo: vi.fn(),
      onEnabled: vi.fn(),
    }));

    await waitFor(() => expect(mocks.generateRadioScript).toHaveBeenCalledOnce());
    await act(async () => {
      await result.current.handlePlayerReady();
    });

    expect(player.pauseVideo).toHaveBeenCalledOnce();
    expect(mocks.speak).toHaveBeenCalledWith('番組を始めます。');
    expect(player.playVideo).toHaveBeenCalledOnce();

    await act(async () => {
      result.current.runNaturalAdvance(0, 1, advance);
      await Promise.resolve();
    });

    expect(mocks.speak).toHaveBeenLastCalledWith('続いて二本目です。');
    expect(advance).toHaveBeenCalledOnce();
  });
});
