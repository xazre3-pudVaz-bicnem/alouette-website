import { randomUUID } from 'node:crypto';
import type { ColumnCategory } from '@/data/column';
import { parsePostFile } from '../post-file';
import { plainText } from '../posts';
import { LOCKS_PREFIX, POSTS_PREFIX, RUNS_PREFIX, lockPath, parseRunPath, postPath, readBlobPosts, slugFromPath, vercelBlobOps, type BlobOps } from '../blob';
import { jstDate } from './config';

/**
 * 記事の保存先：Vercel Blob（Vercel Cron → app/api/cron/daily-post/route.ts → pipeline → ここ）。置き方は src/lib/column/blob.ts。
 * 二重投稿の防止（Vercel Cron は「同じ回を2回呼ぶことがある」「失敗しても再試行しない」と公式の説明にある）：
 *   1. その日（日本時間）の記事が Blob にあれば、何もしない（force を除く）
 *   2. その日の鍵（blog/locks/<日付>.json）を「無いときだけ作る」。あれば、15分以内は実行中として何もしない。
 *      15分より古い鍵（関数の上限で止まった実行の残り）は、ETag が同じときだけ書き換えて引き継ぐ（2つが同時に引き継がない）
 *   3. 鍵を取ったあとと、保存の直前に、もう一度その日の記事を探す。記事は「無いときだけ作る」（上書きしない）
 * 検査に通らなかった記事は置かない（下書きは作らない。原稿は実行の記録に残す：records.ts）。
 * 終わったら（公開・見送り・失敗のどれでも）鍵を消す → 予備の回がすぐやり直せる。
 */
/** keywords：前付けの tags（自動投稿では題材の狙う語）。題材を作るとき、同じ検索語の題材を作らないように使う */
export type ExistingPost = { slug: string; title: string; text: string; topicId?: string; keywords?: string[] };
export type SaveInput = {
  title: string;
  slug: string;
  excerpt: string;
  markdown: string;
  category: ColumnCategory;
  topicId: string;
  keywords: string[];
  factIds: string[];
};
export type LockResult = { ok: true; ref: string; reused: boolean } | { ok: false; reason: string };

/** 公開する記事の Markdown（前付けつき） */
export function buildPostFile(input: SaveInput, today: string): string {
  const fm = [
    '---',
    `title: ${JSON.stringify(input.title)}`,
    `description: ${JSON.stringify(input.excerpt)}`,
    `publishedAt: "${today}"`,
    `updatedAt: "${today}"`,
    `category: ${input.category}`,
    `topicId: ${input.topicId}`,
    `tags: [${input.keywords.map((k) => JSON.stringify(k)).join(', ')}]`,
    `facts: [${input.factIds.join(', ')}]`,
    'auto: true',
    '---',
    '',
  ].join('\n');
  return fm + input.markdown + '\n';
}

/** 鍵がこれより古ければ、止まった実行の残りとみなす（関数の上限 maxDuration 800 秒より長く） */
export const LOCK_STALE_MS = 15 * 60 * 1000;

export class BlobStore {
  private force = false;
  private readonly runId = randomUUID();
  /** ops は試験用（既定は本物の Vercel Blob）。Claude が作った題材の置き場所にも使う（auto-topics.ts） */
  constructor(readonly ops: BlobOps = vercelBlobOps()) {}

  /** その日の記事（あれば slug と題名）。公開の確認と二重投稿の防止に使う */
  async todaysPost(today: string): Promise<{ slug: string; title: string } | null> {
    const entries = (await this.ops.list(`${POSTS_PREFIX}${today}/`)).filter((e) => e.pathname.endsWith('.md'));
    for (const e of entries) {
      const raw = await this.ops.read(e.pathname);
      let title = '';
      try {
        if (raw) title = parsePostFile(raw, slugFromPath(e.pathname), 'blob').post.title;
      } catch {
        // 読めない記事でも「その日の記事がある」には数える（二重投稿にしない）
      }
      return { slug: slugFromPath(e.pathname), title };
    }
    return null;
  }

  /** その日に公開できなかった回数（実行の記録の draft・failed。題材の補充は数えない） */
  async failedRunsToday(today: string): Promise<number> {
    return (await this.ops.list(`${RUNS_PREFIX}${today}/`)).filter((e) => {
      const run = parseRunPath(e.pathname);
      return run !== null && run.slot !== 'topics' && /^(draft|failed)$/.test(run.status);
    }).length;
  }

  /** 実行の記録の題材（名前に無い古い形は中を読む） */
  private async topicOfRun(pathname: string, named?: string): Promise<string | undefined> {
    if (named) return named;
    const body = await this.ops.read(pathname).catch(() => null);
    try {
      return body ? (JSON.parse(body) as { topicId?: string }).topicId : undefined;
    } catch {
      return undefined;
    }
  }

  /** その日に検査・読み直しに落ちた題材（同じ日に同じ題材をもう一度試さない） */
  async failedTopicsToday(today: string): Promise<Set<string>> {
    const out = new Set<string>();
    for (const e of await this.ops.list(`${RUNS_PREFIX}${today}/`)) {
      const run = parseRunPath(e.pathname);
      if (!run || run.status !== 'draft' || run.slot === 'topics') continue;
      const topicId = await this.topicOfRun(e.pathname, run.topicId);
      if (topicId) out.add(topicId);
    }
    return out;
  }

  /**
   * 最近（today を含む days 日）に、検査・読み直しに通らなかった題材と、その回数（題材を選ぶときに後に回す）。
   * API の失敗（failed）は題材のせいではないので数えない
   */
  async recentDraftTopics(today: string, days = 30): Promise<Map<string, number>> {
    const from = new Date(new Date(`${today}T00:00:00Z`).getTime() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
    const counts = new Map<string, number>();
    for (const e of await this.ops.list(RUNS_PREFIX)) {
      const run = parseRunPath(e.pathname);
      if (!run || run.status !== 'draft' || run.date < from || run.date > today) continue;
      const topicId = await this.topicOfRun(e.pathname, run.topicId);
      if (topicId) counts.set(topicId, (counts.get(topicId) ?? 0) + 1);
    }
    return counts;
  }

  async acquireLock(today: string, force = false): Promise<LockResult> {
    this.force = force;
    if (!force) {
      const done = await this.todaysPost(today);
      if (done) return { ok: false, reason: `今日の自動投稿は公開済みです（${done.slug}）` };
    }
    const lock = await this.takeLock(today, force);
    if (!lock.ok || force) return lock;
    // 鍵を取る間に、ほかの実行が公開を終えて鍵を消していた場合
    const done = await this.todaysPost(today);
    if (done) {
      await this.release(lock.ref);
      return { ok: false, reason: `今日の自動投稿は公開済みです（${done.slug}）` };
    }
    return lock;
  }

  private async takeLock(today: string, force: boolean): Promise<LockResult> {
    const p = lockPath(today);
    const body = JSON.stringify({ runId: this.runId, startedAt: new Date().toISOString() });
    if ((await this.ops.create(p, body, 'application/json')) === 'created') return { ok: true, ref: p, reused: false };
    const held = await this.ops.head(p);
    if (!held) {
      // ちょうど前の実行が終わって消した
      if ((await this.ops.create(p, body, 'application/json')) === 'created') return { ok: true, ref: p, reused: false };
      return { ok: false, reason: '同じ時刻に別の実行が始まったため、こちらは止めました' };
    }
    if (Date.now() - Date.parse(held.uploadedAt) < LOCK_STALE_MS && !force) {
      // 自分が置いた鍵が、送り直しで「すでにある」と返った場合は、自分の鍵
      const raw = await this.ops.read(p, { fresh: true }).catch(() => null);
      if (raw?.includes(this.runId)) return { ok: true, ref: p, reused: false };
      return { ok: false, reason: '今日の自動投稿が実行中です' };
    }
    if ((await this.ops.replace(p, body, 'application/json', held.etag)) === 'replaced') return { ok: true, ref: p, reused: true };
    return { ok: false, reason: '同じ時刻に別の実行が始まったため、こちらは止めました' };
  }

  async listExisting(): Promise<ExistingPost[]> {
    const posts = await readBlobPosts(await this.ops.list(POSTS_PREFIX), (e) => this.ops.read(e.pathname));
    return posts.map((p) => ({ slug: p.slug, title: p.title, text: plainText(p), topicId: p.topicId, keywords: p.tags }));
  }

  async save(ref: string, input: SaveInput): Promise<{ slug: string }> {
    try {
      const today = jstDate();
      if (!this.force) {
        const done = await this.todaysPost(today);
        if (done) throw new Error(`保存の直前に、同じ日の記事が見つかりました（${done.slug}）。ほかの実行が先に公開したため、こちらは保存しません`);
      }
      const taken = new Set((await this.listExisting()).map((p) => p.slug));
      const slug = taken.has(input.slug) ? `${input.slug}-${today.replaceAll('-', '')}` : input.slug;
      const file = buildPostFile(input, today);
      parsePostFile(file, slug, 'blob'); // サイトと同じ読み方で読み戻せることを確かめてから置く
      if ((await this.ops.create(postPath(today, slug), file, 'text/markdown; charset=utf-8')) === 'exists') {
        throw new Error(`同じ名前の記事がすでにあります（${postPath(today, slug)}）`);
      }
      return { slug };
    } finally {
      await this.release(ref);
    }
  }

  async fail(ref: string) {
    await this.release(ref);
  }

  private async release(ref: string) {
    if (!ref.startsWith(LOCKS_PREFIX)) return;
    await this.ops.remove(ref).catch((e) => console.warn('[column] 鍵を消せませんでした（15分たつと、次の実行が古い鍵として引き継ぎます）', e));
  }
}
