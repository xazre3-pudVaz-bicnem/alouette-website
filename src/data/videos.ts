/**
 * 店舗から提供された動画。
 *
 * ▼ 追加のしかた
 *   public/videos/ に mp4（H.264 / AAC）を置き、下の配列に1件追加してください。
 *   ファイル名は差し替え時に備えて年月を入れます（例: shop-movie-01-202611.mp4）。
 *
 * ⚠️ 自動再生はしません（通信量と、音が鳴る事故を避けるため）。
 *    width / height は動画の実寸。枠の縦横比に使うので必ず入れてください。
 *    長い動画は読み込みが重くなるため、30秒程度までを目安にしてください。
 */

export type ShopVideo = {
  src: string;
  /** 見出し（キャストの実名は本人の同意があるものだけ） */
  title: string;
  /** 補足説明。不要なら空文字 */
  caption: string;
  width: number;
  height: number;
};

export const shopVideos: ShopVideo[] = [
  {
    src: '/videos/shop-movie-01-202611.mp4',
    title: '店内からのごあいさつ',
    caption: 'メイドたちが店内でごあいさつ（約20秒・音が出ます）',
    width: 720,
    height: 1280,
  },
  {
    src: '/videos/shop-movie-02-202611.mp4',
    title: '店頭からのごあいさつ',
    caption: 'メイドがお店の入口でお出迎え（約18秒・音が出ます）',
    width: 720,
    height: 1280,
  },
];
