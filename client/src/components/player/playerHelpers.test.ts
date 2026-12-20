import { describe, expect, it } from 'vitest';
import type { Video } from '../../types';
import { findNextTodayIndex, findNextUnwatchedIndex, getInitialIndex } from './playerHelpers';

function video(id: number, status: Video['status']): Video {
  return {
    id,
    youtube_id: `video${String(id).padStart(6, '0')}`,
    title: `Video ${id}`,
    thumbnail: '',
    category: '',
    tags: '',
    status,
    memo: '',
    channel_name: '',
    play_count: 0,
    today_date: '',
    last_position_seconds: 0,
    created_at: '',
    updated_at: '',
  };
}

describe('today queue helpers', () => {
  it('starts from the first unwatched video', () => {
    const videos = [video(1, 'watched'), video(2, 'watching'), video(3, 'unwatched')];
    expect(getInitialIndex({ type: 'today', videos }, videos)).toBe(1);
  });

  it('starts from the beginning when replaying a completed queue', () => {
    const videos = [video(1, 'watched'), video(2, 'watched')];
    expect(getInitialIndex({ type: 'today', videos, replayWatched: true }, videos)).toBe(0);
  });

  it('skips watched and locally completed videos', () => {
    const videos = [video(1, 'unwatched'), video(2, 'unwatched'), video(3, 'unwatched')];
    expect(findNextUnwatchedIndex(videos, 0, new Set([2]))).toBe(2);
  });

  it('returns -1 after the queue is complete', () => {
    const videos = [video(1, 'watched'), video(2, 'watched')];
    expect(findNextUnwatchedIndex(videos, 0, new Set())).toBe(-1);
  });

  it('replays watched videos in order when replay mode is enabled', () => {
    const videos = [video(1, 'watched'), video(2, 'watched')];
    expect(findNextTodayIndex(videos, 0, new Set(), true)).toBe(1);
    expect(findNextTodayIndex(videos, 1, new Set(), true)).toBe(-1);
  });
});
