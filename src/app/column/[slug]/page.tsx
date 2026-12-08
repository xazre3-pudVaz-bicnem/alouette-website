import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';

import Breadcrumbs from '@/components/layout/Breadcrumbs';
import ContactCta from '@/components/common/ContactCta';
import JsonLd from '@/components/ui/JsonLd';
import Reveal from '@/components/ui/Reveal';
import { columnCategories } from '@/data/column';
import { focusOf } from '@/data/visuals';
import { getAllColumns, getColumn } from '@/lib/column/posts';
import { markdownToHtml } from '@/lib/column/markdown';
import { formatDateDot, formatDateLong } from '@/lib/date';
import { columnPostJsonLd } from '@/lib/jsonld';
import { absoluteUrl, buildMetadata } from '@/lib/seo';

type Params = { params: Promise<{ slug: string }> };

export const revalidate = 3600;
/** 記事は公開のあとで増える（Vercel Blob）。ビルド時に知らない slug も描く。無い slug は 404 */
export const dynamicParams = true;

export async function generateStaticParams() {
  return [];
}

/** 一覧と同じ、分類ごとのイメージイラスト（16:9。実店舗の写真とは説明しない） */
const IMAGE_SIZE = { width: 1672, height: 941 } as const;

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const post = await getColumn(slug);
  if (!post) {
    return buildMetadata({ title: '記事が見つかりません', description: '', path: '/column/', noindex: true });
  }
  const cat = columnCategories[post.category];
  return buildMetadata({
    title: `${post.title}｜相模原のコンカフェ alouette`,
    description: post.description,
    path: `/column/${post.slug}/`,
    image: cat.image,
    imageSize: IMAGE_SIZE,
    type: 'article',
    publishedTime: post.publishedAt,
    modifiedTime: post.updatedAt,
  });
}

export default async function ColumnPostPage({ params }: Params) {
  const { slug } = await params;
  const post = await getColumn(slug);
  if (!post) notFound();

  const cat = columnCategories[post.category];
  const html = await markdownToHtml(post.body);
  const more = (await getAllColumns()).filter((p) => p.slug !== post.slug && p.category === post.category).slice(0, 3);
  const date = post.publishedAt.slice(0, 10);
  const modified = post.updatedAt.slice(0, 10);
  const url = absoluteUrl(`/column/${post.slug}/`);

  return (
    <>
      <JsonLd
        data={columnPostJsonLd({
          headline: post.title,
          description: post.description,
          datePublished: post.publishedAt,
          dateModified: post.updatedAt,
          url,
          image: absoluteUrl(cat.image),
        })}
      />

      <Breadcrumbs
        items={[
          { name: 'コラム', path: '/column/' },
          { name: cat.label, path: `/column/category/${post.category}/` },
          { name: post.title, path: `/column/${post.slug}/` },
        ]}
      />

      <article className="bg-ivory pb-16">
        <header className="container-page max-w-3xl">
          <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
            <time dateTime={date} className="font-latin text-[0.82rem] tracking-[0.14em] text-rose">
              {formatDateDot(date)}
            </time>
            <Link
              href={`/column/category/${post.category}/`}
              className="inline-block py-1.5 text-[0.78rem] tracking-[0.06em] text-ink-soft underline underline-offset-[6px] hover:text-rose"
            >
              {cat.label}
            </Link>
          </div>

          <h1 className="mt-4 font-display text-[1.6rem] leading-[1.6] text-balance text-bordeaux sm:text-[2.05rem]">
            {post.title}
          </h1>

          {modified !== date ? (
            <p className="mt-3 text-[0.75rem] text-ink-soft/70">最終更新：{formatDateLong(modified)}</p>
          ) : null}
        </header>

        <div className="container-page mt-8 max-w-3xl">
          <div className="relative aspect-video overflow-hidden rounded-lg bg-shell">
            <Image
              src={cat.image}
              alt=""
              fill
              preload
              fetchPriority="high"
              sizes="(min-width: 768px) 720px, 100vw"
              style={{ objectPosition: focusOf(cat.image) }}
              className="object-cover"
            />
          </div>
        </div>

        <div
          className="prose-alouette container-page mt-10 max-w-3xl text-[0.94rem] leading-[2.05] text-ink-soft"
          // 本文は自動投稿が文字をエスケープして組んだ Markdown から作っています（generate/render.ts）
          dangerouslySetInnerHTML={{ __html: html }}
        />

        <aside className="container-page mt-14 max-w-3xl border-t border-rose/15 pt-8">
          <h2 className="eyebrow text-rose">Related</h2>
          <ul className="mt-4 flex flex-wrap gap-x-7 gap-y-1">
            {cat.related.map((l) => (
              <li key={l.href}>
                <Link href={l.href} className="inline-block py-2 text-[0.9rem] text-bordeaux underline underline-offset-[6px] hover:text-rose">
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        </aside>

        <div className="container-page mt-8 max-w-3xl">
          <Link href="/column/" className="inline-block py-1.5 text-[0.85rem] text-rose underline underline-offset-[6px]">
            ← コラムの一覧へ
          </Link>
        </div>
      </article>

      {more.length > 0 ? (
        <section className="border-t border-rose/12 bg-shell py-14">
          <div className="container-page max-w-3xl">
            <h2 className="eyebrow text-rose">More in {cat.label}</h2>
            <ul className="mt-6 space-y-px">
              {more.map((p) => (
                <Reveal as="li" key={p.slug}>
                  <Link href={`/column/${p.slug}/`} className="group flex items-baseline gap-5 border-t border-rose/15 py-4">
                    <time dateTime={p.publishedAt.slice(0, 10)} className="shrink-0 font-latin text-[0.75rem] tracking-[0.14em] text-rose">
                      {formatDateDot(p.publishedAt.slice(0, 10))}
                    </time>
                    <span className="font-display text-[1rem] leading-snug text-bordeaux group-hover:text-rose">{p.title}</span>
                  </Link>
                </Reveal>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      <ContactCta />
    </>
  );
}
