import type { ShopVideo } from '@/data/videos';

/**
 * 店舗の動画。
 * 自動再生せず、再生ボタンを押したときだけ読み込みます
 * （preload="metadata" なので、最初のコマだけが先に表示されます）。
 */
export default function VideoList({ videos }: { videos: ShopVideo[] }) {
  if (videos.length === 0) return null;

  return (
    <ul className="grid gap-8 sm:grid-cols-2 lg:gap-10">
      {videos.map((v) => (
        <li key={v.src}>
          <div className="overflow-hidden rounded-lg bg-ink">
            <video
              controls
              preload="metadata"
              playsInline
              width={v.width}
              height={v.height}
              className="mx-auto block h-auto w-full max-w-[22rem]"
            >
              <source src={v.src} type="video/mp4" />
              お使いのブラウザは動画の再生に対応していません。
            </video>
          </div>
          <p className="mt-4 font-display text-[1.02rem] text-bordeaux">
            {v.title}
          </p>
          {v.caption ? (
            <p className="mt-1 text-[0.82rem] leading-[1.9] text-ink-soft">
              {v.caption}
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
