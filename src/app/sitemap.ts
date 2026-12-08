import type { MetadataRoute } from 'next';
import { unstable_cache } from 'next/cache';
import { siteConfig } from '@/config/site';
import { detailPageCasts } from '@/data/casts';
import { columnCategorySlugs } from '@/data/column';
import { getAllNews } from '@/lib/news';
import { getAllColumns } from '@/lib/column/posts';
import { BLOB_TAG } from '@/lib/column/blob';

const url = (path: string) => new URL(path, siteConfig.url).toString();

/**
 * Vercel の本番ビルドでは、sitemap.xml が静的なファイルになり、公開のあとで増えるコラム（Vercel Blob）が載らない。
 * そのため毎回の要求で動かし（force-dynamic）、中身は Next.js のキャッシュ（タグ BLOB_TAG・1時間）で包む。
 * 自動投稿が公開したら revalidateTag(BLOB_TAG) で捨てる。鍵にデプロイ ID を入れて、新しいデプロイが古いデプロイのキャッシュを使わないようにする
 */
export const dynamic = 'force-dynamic';

/** 主要ページ（優先度・更新頻度は実運用に合わせて設定） */
const staticPages: {
  path: string;
  priority: number;
  changeFrequency: MetadataRoute.Sitemap[number]['changeFrequency'];
}[] = [
  { path: '/', priority: 1, changeFrequency: 'daily' },
  { path: '/concept/', priority: 0.7, changeFrequency: 'monthly' },
  { path: '/cast/', priority: 0.9, changeFrequency: 'weekly' },
  { path: '/menu/', priority: 0.9, changeFrequency: 'monthly' },
  { path: '/first-guide/', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/gallery/', priority: 0.6, changeFrequency: 'monthly' },
  { path: '/news/', priority: 0.7, changeFrequency: 'weekly' },
  { path: '/column/', priority: 0.7, changeFrequency: 'daily' },
  { path: '/shop/', priority: 0.9, changeFrequency: 'monthly' },
  { path: '/faq/', priority: 0.7, changeFrequency: 'monthly' },
  { path: '/recruit/', priority: 0.9, changeFrequency: 'weekly' },
  { path: '/contact/', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/privacy-policy/', priority: 0.2, changeFrequency: 'yearly' },
];

async function build(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();

  const [news, columns] = await Promise.all([getAllNews(), getAllColumns()]);

  return [
    ...staticPages.map((page) => ({
      url: url(page.path),
      lastModified: now,
      changeFrequency: page.changeFrequency,
      priority: page.priority,
    })),
    ...detailPageCasts().map((cast) => ({
      url: url(`/cast/${cast.slug}/`),
      lastModified: now,
      changeFrequency: 'weekly' as const,
      priority: 0.6,
    })),
    // サンプル記事はサイトマップに含めない
    ...news
      .filter((post) => !post.isSample)
      .map((post) => ({
        url: url(`/news/${post.slug}/`),
        lastModified: new Date(`${post.updated ?? post.date}T00:00:00+09:00`),
        changeFrequency: 'monthly' as const,
        priority: 0.5,
      })),
    // コラムの分類（記事が1本でもある分類だけ）
    ...columnCategorySlugs
      .filter((c) => columns.some((p) => p.category === c))
      .map((c) => ({
        url: url(`/column/category/${c}/`),
        lastModified: new Date(columns.find((p) => p.category === c)!.updatedAt),
        changeFrequency: 'weekly' as const,
        priority: 0.5,
      })),
    ...columns.map((post) => ({
      url: url(`/column/${post.slug}/`),
      lastModified: new Date(post.updatedAt),
      changeFrequency: 'monthly' as const,
      priority: 0.5,
    })),
  ];
}

const cachedBuild = unstable_cache(build, ['alouette-sitemap-v1', process.env.VERCEL_DEPLOYMENT_ID ?? 'local'], { tags: [BLOB_TAG], revalidate: 3600 });

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return cachedBuild();
}
