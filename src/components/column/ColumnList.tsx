import Link from 'next/link';
import Reveal from '@/components/ui/Reveal';
import { columnCategories } from '@/data/column';
import { formatDateDot } from '@/lib/date';
import type { ColumnSummary } from '@/lib/column/types';

/**
 * コラムの記事の一覧。写真のカードは並べず、日付・分類・題名・要約の「行」で読ませる
 * （お知らせ /news のカード一覧と見た目を分ける。罫線で区切り、行の高さで読みやすさを出す）。
 */
export default function ColumnList({ posts }: { posts: ColumnSummary[] }) {
  return (
    <ol className="border-b border-rose/15">
      {posts.map((post, i) => (
        <Reveal as="li" key={post.slug} delay={(i % 4) * 40} className="border-t border-rose/15">
          <Link
            href={`/column/${post.slug}/`}
            className="group grid gap-x-10 gap-y-2 py-7 sm:grid-cols-[9.5rem_minmax(0,1fr)] md:py-9"
          >
            <div className="flex items-baseline gap-3 sm:block">
              <time
                dateTime={post.publishedAt.slice(0, 10)}
                className="block font-latin text-[0.82rem] tracking-[0.14em] text-rose"
              >
                {formatDateDot(post.publishedAt.slice(0, 10))}
              </time>
              <span className="text-[0.72rem] tracking-[0.06em] text-ink-soft/80 sm:mt-1.5 sm:block">
                {columnCategories[post.category].label}
              </span>
            </div>
            <div>
              <h2 className="font-display text-[1.15rem] leading-[1.6] text-balance text-bordeaux transition-colors group-hover:text-rose md:text-[1.3rem]">
                {post.title}
              </h2>
              {post.description ? (
                <p className="mt-2.5 line-clamp-2 text-[0.86rem] leading-[1.95] text-ink-soft">
                  {post.description}
                </p>
              ) : null}
            </div>
          </Link>
        </Reveal>
      ))}
    </ol>
  );
}
