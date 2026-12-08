import { BlobError, BlobNotFoundError, BlobPreconditionFailedError, del, get, head, list, put } from "@vercel/blob";
import { parsePostFile } from "./post-file";
import type { ColumnPost } from "./types";

/**
 * 自動投稿のコラムの置き場所：Vercel Blob（非公開のストア alouette-website-blog・hnd1）。
 *
 * 2026-12-08 から（依頼者の指示「手で入れずに題材も自動にして」）：Vercel の中で完結させる（Cron → 書く・検査 → ここへ保存 → ISR で表示）。
 * お知らせ（/news）は店舗の本物の告知だけ。自動投稿のコラムは /column/ に出し、/news には入れない（src/lib/column/posts.ts）。
 *
 * 置き方（pathname）
 *   blog/posts/<YYYY-MM-DD>/<slug>.md   … 公開した記事。前付けつきの Markdown。上書きしない
 *   blog/locks/<YYYY-MM-DD>.json        … その日の実行の鍵（同時に2つ動かさない。終われば消す。15分より古い鍵は止まった実行の残り）
 *   blog/runs/<YYYY-MM-DD>/<時刻>-<回>-<結果>-<題材>.json … 毎回の実行の記録（公開・見送り・失敗の理由。検査に落ちた題材は原稿も。「draft」は検査に落ちた意味で、下書きは作らない）。
 *                                        名前の題材は、読み直しに落ちた題材を後に回すのに使う（2026-12-07 の最初の3回は名前に題材が無い）。
 *                                        2026-12-07 夕から、1回の実行で題材を3つまで試す：落ちた題材ごとに …-<回>-draft-<題材>.json を1つずつ残す
 *   blog/runs/<YYYY-MM-DD>/<時刻>-topics-<added|skipped|failed>.json … 題材の補充の記録（src/lib/column/generate/auto-topics.ts）
 *   blog/state/topics-auto.json         … Claude が作り、検査に通った題材（{ version: 1, topics: [...] }。足すだけで消さない）
 *   blog/locks/topics.json              … 題材の補充の鍵（同時に2つ書かない。終われば消す。15分より古い鍵は止まった実行の残り）
 *
 * 環境変数：BLOB_READ_WRITE_TOKEN（ストアをプロジェクトにつなぐと Vercel が入れる）
 */
export const BLOB_TAG = "blob-posts";
export const POSTS_PREFIX = "blog/posts/";
export const LOCKS_PREFIX = "blog/locks/";
export const RUNS_PREFIX = "blog/runs/";
export const STATE_PREFIX = "blog/state/";

export type BlobEntry = { pathname: string; etag: string; uploadedAt: string; size: number };

/** Blob の操作（本物は vercelBlobOps、試験は memoryBlobOps） */
export interface BlobOps {
  list(prefix: string): Promise<BlobEntry[]>;
  /** 中身（無ければ null）。fresh は CDN のキャッシュを通さずに読む（上書きするもの＝鍵を読むとき） */
  read(pathname: string, opts?: { fresh?: boolean }): Promise<string | null>;
  head(pathname: string): Promise<BlobEntry | null>;
  /** 無いときだけ作る。すでにあれば "exists"（上書きしない） */
  create(pathname: string, body: string, contentType: string): Promise<"created" | "exists">;
  /** ETag が同じときだけ書き換える。ほかの実行が先に書き換えていれば "conflict" */
  replace(pathname: string, body: string, contentType: string, ifMatch: string): Promise<"replaced" | "conflict">;
  remove(pathname: string): Promise<void>;
}

export const isBlobConfigured = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim() || process.env.BLOB_STORE_ID?.trim());

export const postPath = (date: string, slug: string) => `${POSTS_PREFIX}${date}/${slug}.md`;
export const lockPath = (date: string) => `${LOCKS_PREFIX}${date}.json`;
export const slugFromPath = (p: string) => p.slice(p.lastIndexOf("/") + 1).replace(/\.md$/, "");
export const dateFromPath = (p: string) => p.slice(POSTS_PREFIX.length, POSTS_PREFIX.length + 10);

export type RunName = { date: string; time: string; slot: string; status: string; topicId?: string };
/** 実行の記録の置き場所。topicId は題材の台帳の id（英小文字・数字・ハイフン）か、提案の題材の auto-… */
export const runPath = (date: string, time: string, slot: string, status: string, topicId?: string) =>
  `${RUNS_PREFIX}${date}/${time}-${slot}-${status}${topicId && /^[a-z0-9-]+$/.test(topicId) ? `-${topicId}` : ""}.json`;
/** 実行の記録の名前を読む（形が違えば null） */
export function parseRunPath(p: string): RunName | null {
  const m = p.slice(RUNS_PREFIX.length).match(/^(\d{4}-\d{2}-\d{2})\/(\d{6})-([a-z]+)-(published|skipped|draft|failed|added)(?:-([a-z0-9-]+))?\.json$/);
  return m && p.startsWith(RUNS_PREFIX) ? { date: m[1], time: m[2], slot: m[3], status: m[4], topicId: m[5] } : null;
}

const toEntry = (b: { pathname: string; etag: string; uploadedAt: Date | string; size?: number | null }): BlobEntry => ({
  pathname: b.pathname,
  etag: b.etag,
  uploadedAt: new Date(b.uploadedAt).toISOString(),
  size: b.size ?? 0,
});

/** 本物の Vercel Blob（非公開）。記事は変えないので、キャッシュの時間は既定（1か月）のまま。鍵だけ 60 秒 */
export function vercelBlobOps(): BlobOps {
  const access = "private" as const;
  const headOf = async (pathname: string): Promise<BlobEntry | null> => {
    try {
      return toEntry(await head(pathname));
    } catch (e) {
      if (e instanceof BlobNotFoundError) return null;
      throw e;
    }
  };
  return {
    async list(prefix) {
      const out: BlobEntry[] = [];
      let cursor: string | undefined;
      do {
        const r = await list({ prefix, cursor, limit: 1000 });
        out.push(...r.blobs.map(toEntry));
        cursor = r.hasMore ? r.cursor : undefined;
      } while (cursor);
      return out;
    },
    async read(pathname, opts) {
      const r = await get(pathname, { access, useCache: !opts?.fresh });
      if (!r || r.statusCode !== 200) return null;
      return await new Response(r.stream).text();
    },
    head: headOf,
    async create(pathname, body, contentType) {
      try {
        await put(pathname, body, { access, contentType, allowOverwrite: false, ...(pathname.startsWith(LOCKS_PREFIX) ? { cacheControlMaxAge: 60 } : {}) });
        return "created";
      } catch (e) {
        // 「This blob already exists」は bad_request の BlobError で返る（2026-12-07 に本物で確かめた）。
        // 文言に頼り切らず、ほかの誤りでも、そこに物があれば「ある」と答える（送った直後に通信が切れて、SDK が再送したときなど）
        if (e instanceof BlobError && /already exists/i.test(e.message)) return "exists";
        if (await headOf(pathname).catch(() => null)) return "exists";
        throw e;
      }
    },
    async replace(pathname, body, contentType, ifMatch) {
      try {
        await put(pathname, body, { access, contentType, ifMatch, cacheControlMaxAge: 60 });
        return "replaced";
      } catch (e) {
        if (e instanceof BlobPreconditionFailedError) return "conflict";
        throw e;
      }
    },
    async remove(pathname) {
      await del(pathname);
    },
  };
}

/** 試験用（メモリーの中）。uploadedAt を書き換えて「止まった実行の古い鍵」を作れる */
export function memoryBlobOps(): BlobOps & { files: Map<string, { body: string; etag: string; uploadedAt: string }>; age(pathname: string, ms: number): void } {
  const files = new Map<string, { body: string; etag: string; uploadedAt: string }>();
  let n = 0;
  const entry = (pathname: string): BlobEntry | null => {
    const f = files.get(pathname);
    return f ? { pathname, etag: f.etag, uploadedAt: f.uploadedAt, size: Buffer.byteLength(f.body) } : null;
  };
  const write = (pathname: string, body: string) => files.set(pathname, { body, etag: `"m${++n}"`, uploadedAt: new Date().toISOString() });
  return {
    files,
    age(pathname, ms) {
      const f = files.get(pathname);
      if (f) f.uploadedAt = new Date(Date.parse(f.uploadedAt) - ms).toISOString();
    },
    async list(prefix) {
      return [...files.keys()].filter((p) => p.startsWith(prefix)).sort().map((p) => entry(p)!);
    },
    async read(pathname) {
      return files.get(pathname)?.body ?? null;
    },
    async head(pathname) {
      return entry(pathname);
    },
    async create(pathname, body) {
      if (files.has(pathname)) return "exists";
      write(pathname, body);
      return "created";
    },
    async replace(pathname, body, _type, ifMatch) {
      if (files.get(pathname)?.etag !== ifMatch) return "conflict";
      write(pathname, body);
      return "replaced";
    },
    async remove(pathname) {
      files.delete(pathname);
    },
  };
}

/** 少しずつ並べて読む（記事が数百本になっても、一度に数百の要求を出さない） */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]);
      }
    }),
  );
  return out;
}

/**
 * 記事の Markdown を記事の形にする。読めない記事（前付けの欠け）は、その1本だけ外して記録に残す（一覧全体は止めない）。
 * read は、ページからは Next.js のキャッシュで包んだもの、Cron からはそのまま（posts.ts・generate/store.ts）
 */
export async function readBlobPosts(entries: BlobEntry[], read: (e: BlobEntry) => Promise<string | null>): Promise<ColumnPost[]> {
  const files = entries.filter((e) => e.pathname.startsWith(POSTS_PREFIX) && e.pathname.endsWith(".md"));
  const texts = await mapLimit(files, 8, read);
  const posts: ColumnPost[] = [];
  files.forEach((e, k) => {
    const raw = texts[k];
    if (raw === null) return; // 一覧と読み出しの間に消された
    try {
      const { post, draft } = parsePostFile(raw, slugFromPath(e.pathname), "blob");
      if (!draft) posts.push(post);
    } catch (err) {
      console.error(`[column] Blob の記事を読めませんでした（${e.pathname}）`, err);
    }
  });
  return posts.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}
