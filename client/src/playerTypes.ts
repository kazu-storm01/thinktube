import type { YouTubePlaylistVideo } from './api';
import type { PlaylistDetail, Video } from './types';

export interface PlayerLaunchVisual {
  youtubeId: string;
  title: string;
  channelName?: string;
  channelAvatar?: string;
  thumbnail?: string;
}

export type PlayerMode =
  | { type: 'single'; video: Video; initialTime?: number }
  | { type: 'playlist'; playlist: PlaylistDetail; reversed?: boolean }
  | { type: 'today'; videos: Video[]; replayWatched?: boolean; onVideoWatched?: (videoId: number) => void }
  | { type: 'youtube'; videos: YouTubePlaylistVideo[]; playlistTitle: string };

export interface PlayerSession {
  mode: PlayerMode;
  onClose?: () => void | Promise<void>;
  onWatched?: () => void | Promise<void>;
  openAiOnMount?: boolean;
  initialRadioMode?: boolean;
  launchVisual?: PlayerLaunchVisual;
}

export interface FloatingVideoState {
  youtubeId: string;
  title: string;
  videoId?: number;
  startTime?: number;
}
