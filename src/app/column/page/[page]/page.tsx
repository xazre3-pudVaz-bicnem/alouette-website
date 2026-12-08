import { notFound, permanentRedirect } from 'next/navigation';
import type { Metadata } from 'next';
import ColumnIndexView from '@/components/column/ColumnIndexView';
import { COLUMN_PAGE_SIZE, getColumnSummaries, pageCount } from '@/lib/column/posts';
import { buildMetadata } from '@/lib/seo';

type Params = { params: Promise<{ page: string }> };

export const revalidate = 3600;

/** 2ページ目以降は、記事が増えたとき（Blob の記事が12本を超えたとき）に初めて描かれる */
export async function generateStaticParams() {
  return [];
}

const parsePage = (raw: string): number | null => (/^\d{1,4}$/.test(raw) ? Number(raw) : null);

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const n = parsePage((await params).page);
  return buildMetadata({
    title: `コラム ${n ?? ''}ページ目｜相模原のコンカフェ alouette`,
    description: '相模原のコンカフェ alouette（あるえっと）のコラムの一覧です。',
    path: `/column/page/${n ?? 1}/`,
    // 2ページ目以降は一覧どうしの重複を避けるため noindex（記事そのものは sitemap と一覧から辿れる）
    noindex: true,
  });
}

export default async function ColumnPageN({ params }: Params) {
  const n = parsePage((await params).page);
  if (n === null || n < 1) notFound();
  if (n === 1) permanentRedirect('/column/');
  const all = await getColumnSummaries();
  const total = pageCount(all.length);
  if (n > total) notFound();
  return (
    <ColumnIndexView
      title={`alouette のコラム（${n}ページ目）`}
      lead="これまでのコラムの一覧です。"
      crumbs={[
        { name: 'コラム', path: '/column/' },
        { name: `${n}ページ目`, path: `/column/page/${n}/` },
      ]}
      posts={all.slice((n - 1) * COLUMN_PAGE_SIZE, n * COLUMN_PAGE_SIZE)}
      page={{ current: n, total }}
    />
  );
}
