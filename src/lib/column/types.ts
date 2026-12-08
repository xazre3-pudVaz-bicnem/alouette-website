import type { ColumnCategory } from '@/data/column';

/** コラムの記事（Vercel Blob の Markdown を、画面で使う形にしたもの） */
export type ColumnPost = {
  slug: string;
  title: string;
  description: string;
  /** 本文の Markdown（見出し h2・h3、段落、箇条書き。生データは generate/render.ts が作る） */
  body: string;
  /** 公開日・更新日（ISO。日本時間 9:00） */
  publishedAt: string;
  updatedAt: string;
  category: ColumnCategory;
  tags: string[];
  /** 出典にした事実の id（data から組んだ事実シートの id） */
  factIds: string[];
  /** 自動投稿の題材の id（同じ題材を二度選ばないため） */
  topicId?: string;
  source: 'blob';
};

export type ColumnSummary = Omit<ColumnPost, 'body'> & { plain: string };
