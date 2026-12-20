import {
  createVideo,
  getPlaylistVideos,
  getRegisteredYoutubeIds,
  type ChannelSubscription,
  type YouTubePlaylistVideo,
} from '../api';

/**
 * お気に入りチャンネルの新着を自動でライブラリへ取り込む。
 * - 1日1回だけ実行（localStorage のスタンプで抑止、ユーザーごとに分離）
 * - 1日の取り込みは最大 DAILY_LIMIT 本（ライブラリを勝手に太らせない）
 * - 今日のキューには入れない（キューは人が選ぶ場所）
 * 取り込んだ本数を返す。0 = 実行済み・新着なし・お気に入りなし。
 */
const STAMP_KEY = 'favorite_autoimport_date_v1';
const DAILY_LIMIT = 3;

export async function importFavoriteUploads(
  subs: ChannelSubscription[],
  username: string,
): Promise<number> {
  const favorites = subs.filter(s => s.favorite);
  if (favorites.length === 0) return 0;

  const stampKey = `${STAMP_KEY}:${username}`;
  const today = new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD
  try {
    if (localStorage.getItem(stampKey) === today) return 0;
    // 先にスタンプして多重実行を防ぐ（途中失敗の取りこぼしは翌日拾う）
    localStorage.setItem(stampKey, today);
  } catch {
    return 0; // プライベートモード等では自動取込しない（毎回走るのを避ける）
  }

  const registered = new Set(await getRegisteredYoutubeIds());
  const candidates: YouTubePlaylistVideo[] = [];
  for (const fav of favorites) {
    const { videos } = await getPlaylistVideos(fav.uploads_playlist_id);
    for (const v of videos) {
      if (!registered.has(v.youtube_id)) candidates.push(v);
    }
  }

  // 新しい順に最大 DAILY_LIMIT 本
  candidates.sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : -1));
  let imported = 0;
  for (const v of candidates.slice(0, DAILY_LIMIT)) {
    try {
      await createVideo({
        youtube_id: v.youtube_id,
        title: v.title,
        thumbnail: v.thumbnail,
        category: '',
        tags: '',
        status: 'unwatched',
        memo: '',
        channel_name: v.channel,
      });
      imported++;
    } catch {
      // 重複などの個別失敗はスキップ（残りの取り込みを続ける）
    }
  }
  return imported;
}
