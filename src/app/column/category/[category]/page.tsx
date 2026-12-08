import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import ColumnIndexView from '@/components/column/ColumnIndexView';
import { columnCategories, columnCategorySlugs, isColumnCategory } from '@/data/column';
import { getColumnsByCategory } from '@/lib/column/posts';
import { buildMetadata } from '@/lib/seo';

type Params = { params: Promise<{ category: string }> };

export const revalidate = 3600;
export const dynamicParams = false;

export function generateStaticParams() {
  return columnCategorySlugs.map((category) => ({ category }));
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { category } = await params;
  if (!isColumnCategory(category)) return {};
  const c = columnCategories[category];
  return buildMetadata({
    title: `${c.label}のコラム｜相模原のコンカフェ alouette`,
    description: `相模原のコンカフェ alouette（あるえっと）のコラム「${c.label}」。${c.description}`,
    path: `/column/category/${category}/`,
  });
}

export default async function ColumnCategoryPage({ params }: Params) {
  const { category } = await params;
  if (!isColumnCategory(category)) notFound();
  const c = columnCategories[category];
  const posts = await getColumnsByCategory(category);
  return (
    <ColumnIndexView
      title={`${c.label}のコラム`}
      lead={c.description}
      crumbs={[
        { name: 'コラム', path: '/column/' },
        { name: c.label, path: `/column/category/${category}/` },
      ]}
      posts={posts}
      category={category}
    />
  );
}
