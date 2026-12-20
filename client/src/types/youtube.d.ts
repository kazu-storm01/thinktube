// YouTube IFrame API type declarations
// https://developers.google.com/youtube/iframe_api_reference

interface YTPlayerOptions {
  videoId?: string;
  playerVars?: Record<string, string | number | boolean>;
  events?: {
    onReady?: () => void;
    onStateChange?: (event: { data: number }) => void;
    onError?: (event: { data: number }) => void;
  };
}

interface YTPlayer {
  /** @see https://developers.google.com/youtube/iframe_api_reference#loadVideoById */
  loadVideoById(videoId: string, startSeconds?: number): void;
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  destroy(): void;
  getPlayerState(): number;
  getVolume(): number;
  setVolume(volume: number): void;
  isMuted(): boolean;
  mute(): void;
  unMute(): void;
  setPlaybackRate(suggestedRate: number): void;
  getPlaybackRate(): number;
  getAvailablePlaybackRates(): number[];
}

interface YTPlayerConstructor {
  new (container: HTMLElement, options: YTPlayerOptions): YTPlayer;
}

interface YT {
  Player: YTPlayerConstructor;
  PlayerState: {
    UNSTARTED: number;
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

interface Window {
  YT?: YT;
  onYouTubeIframeAPIReady?: () => void;
}
