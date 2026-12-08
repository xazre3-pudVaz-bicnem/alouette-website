import matter from 'gray-matter';
import { isColumnCategory, type ColumnCategory } from '@/data/column';
import type { ColumnPost } from './types';

/**
 * 前付けつきの Markdown 1本を、記事の形にする（Vercel Blob の blog/posts/<日付>/<slug>.md）。
 * 題名・日付・分類が欠けていたら例外（壊れた記事を一覧に混ぜない。保存の前にも、これで読み戻して確かめる）
 */
export type Front = {
  title: string;
  description: string;
  publishedAt: string;
  updatedAt?: string;
  category: ColumnCategory;
  topicId?: string;
  tags?: string[];
  facts?: string[];
  draft?: boolean;
  auto?: boolean;
};

export function parsePostFile(raw: string, slug: string, source: ColumnPost['source']): { post: ColumnPost; draft: boolean; auto: boolean } {
  const { data, content } = matter(raw);
  const fm = data as Partial<Front>;
  if (!fm.title || !fm.publishedAt || !/^\d{4}-\d{2}-\d{2}$/.test(String(fm.publishedAt)) || !isColumnCategory(fm.category)) {
    throw new Error(`記事の前付けが足りません（${slug}：title・publishedAt・category）`);
  }
  const post: ColumnPost = {
    slug,
    title: fm.title,
    description: fm.description ?? '',
    body: content.trim(),
    publishedAt: new Date(`${fm.publishedAt}T09:00:00+09:00`).toISOString(),
    updatedAt: new Date(`${fm.updatedAt ?? fm.publishedAt}T09:00:00+09:00`).toISOString(),
    category: fm.category,
    tags: fm.tags ?? [],
    factIds: fm.facts ?? [],
    topicId: fm.topicId,
    source,
  };
  return { post, draft: Boolean(fm.draft), auto: fm.auto === true };
}
