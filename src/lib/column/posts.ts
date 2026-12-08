import { unstable_cache } from 'next/cache';
import { cache } from 'react';
import type { ColumnCategory } from '@/data/column';
import type { ColumnPost, ColumnSummary } from './types';
import { BLOB_TAG, POSTS_PREFIX, isBlobConfigured, readBlobPosts, vercelBlobOps, type BlobEntry } from './blob';
import { markdownToText } from './text';

/**
 * コラムの読み出し口（一覧・分類・記事・sitemap はここだけを使う）。
 * 記事は Vercel Blob（自動投稿）だけ。お知らせ（/news・src/content/news）には混ぜない。
 *
 * Vercel Blob は Next.js のキャッシュで包む：
 * - 一覧（list）はタグ BLOB_TAG・1時間。Cron が公開したら revalidateTag(BLOB_TAG) ですぐ捨てる（app/api/cron/daily-post）
 * - 本文は pathname と ETag を鍵に持ちつづける（記事は上書きしない。変われば ETag が変わる＝別の鍵）
 */
const cachedBlobList = unstable_cache(async (): Promise<BlobEntry[]> => vercelBlobOps().list(POSTS_PREFIX), ['alouette-column-list-v1'], {
  tags: [BLOB_TAG],
  revalidate: 3600,
});
const cachedBlobText = unstable_cache(async (pathname: string, etag: string): Promise<string | null> => {
  void etag; // 鍵にだけ使う
  return vercelBlobOps().read(pathname);
}, ['alouette-column-text-v1']);

async function blobPosts(): Promise<ColumnPost[]> {
  if (!isBlobConfigured()) return [];
  try {
    return await readBlobPosts(await cachedBlobList(), (e) => cachedBlobText(e.pathname, e.etag));
  } catch (e) {
    // Next.js の外（tsx の試験・スクリプト）では unstable_cache が使えない → そのまま読む
    if (String(e).includes('incrementalCache missing')) {
      const ops = vercelBlobOps();
      return readBlobPosts(await ops.list(POSTS_PREFIX), (x) => ops.read(x.pathname));
    }
    // 読めないときは投げる：実行時は ISR が前のページを出しつづけ、ビルド時は公開が止まる（前の本番がそのまま）。
    // 「記事が消えた一覧」を作って配らないため
    console.error('[column] Vercel Blob の記事を読めませんでした', e);
    throw e;
  }
}

/** 全記事（新しい順）。1回の描画の中では1回だけ読む（react の cache） */
export const getAllColumns = cache(async (): Promise<ColumnPost[]> => {
  const posts = await blobPosts();
  return [...posts].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.slug.localeCompare(b.slug));
});

export function plainText(p: ColumnPost): string {
  return markdownToText(p.body);
}

export async function getColumnSummaries(): Promise<ColumnSummary[]> {
  const all = await getAllColumns();
  return all.map((p) => {
    const { body, ...rest } = p;
    void body;
    return { ...rest, plain: plainText(p) };
  });
}

export async function getColumn(slug: string): Promise<ColumnPost | null> {
  return (await getAllColumns()).find((p) => p.slug === slug) ?? null;
}

export async function getColumnsByCategory(cat: ColumnCategory): Promise<ColumnSummary[]> {
  return (await getColumnSummaries()).filter((p) => p.category === cat);
}

/** 1ページに出す本数 */
export const COLUMN_PAGE_SIZE = 12;

export const pageCount = (total: number) => Math.max(1, Math.ceil(total / COLUMN_PAGE_SIZE));
