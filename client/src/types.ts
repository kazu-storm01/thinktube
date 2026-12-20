export type Status = 'unwatched' | 'watching' | 'watched';

export interface Video {
  id: number;
  youtube_id: string;
  title: string;
  thumbnail: string;
  category: string;
  tags: string;
  status: Status;
  memo: string;
  channel_name: string;
  summary?: string;
  summary_generated_at?: string;
  summary_length?: string;
  last_recalled_at?: string; // 最後に想起（再生）した日時。記憶の腐敗の計算に使う
  ghost_dismissed_at?: string; // 亡霊表示から除外した日時。動画本体は保持する
  play_count: number;
  last_position_seconds: number; // 前回中断した再生位置（秒）。視聴済みになると 0 にリセット
  today_date: string;   // 'YYYY-MM-DD'（今日の日付と一致する間だけ今日のキューに表示）
  created_at: string;
  updated_at: string;
  /** 復習一覧(reviewVideos)にだけ付く: 前回クイズの成績 */
  last_correct_count?: number | null;
  last_total_count?: number | null;
}

export interface Playlist {
  id: number;
  name: string;
  description: string;
  created_at: string;
  video_count?: number;
}

export interface PlaylistDetail extends Playlist {
  videos: (Video & { position: number })[];
}
