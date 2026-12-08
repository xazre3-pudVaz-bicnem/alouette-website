import type { Metadata } from 'next';
import ColumnIndexView from '@/components/column/ColumnIndexView';
import { COLUMN_PAGE_SIZE, getColumnSummaries, pageCount } from '@/lib/column/posts';
import { buildMetadata } from '@/lib/seo';

export const metadata: Metadata = buildMetadata({
  title: 'コラム｜相模原のコンカフェ alouette',
  description:
    '相模原のコンカフェ alouette（あるえっと）のコラム。初めての方の疑問、料金とシステムの基本、ひとりでの過ごし方、お酒との付き合い方、お仕事の前に知りたいことをお届けします。小田急相模原駅から徒歩4分。',
  path: '/column/',
});

export const revalidate = 3600;

export default async function ColumnIndexPage() {
  const all = await getColumnSummaries();
  return (
    <ColumnIndexView
      title="alouette のコラム"
      lead="初めての方の疑問や、ひとりでの過ごし方、お酒との付き合い方、お仕事の前に知りたいことを、お店の言葉でお届けします。"
      crumbs={[{ name: 'コラム', path: '/column/' }]}
      posts={all.slice(0, COLUMN_PAGE_SIZE)}
      page={{ current: 1, total: pageCount(all.length) }}
    />
  );
}
