import { blogConfig, canStartAttempt, jstDate } from './config';
import { callStructured, BlogGenError, sumCost, type CallRecord, type CallRole } from './claude';
import { ArticleSchema, ReviewSchema, type Article, type Review } from './schema';
import { reviewSystemPrompt, reviewUserPrompt, reviseUserPrompt, systemPrompt, userPrompt } from './prompt';
import { validateArticle, type CheckResult } from './validate';
import { renderArticleMarkdown } from './render';
import { pickTopic, seasonDeferredTopics, type ColumnTopic } from './topics';
import { readAutoTopics, replenishTopics, type TopicsRunRecord } from './auto-topics';
import { BlobStore, type ExistingPost } from './store';
import { notify } from './notify';
import { isBlobConfigured, memoryBlobOps, type BlobOps } from '../blob';

/**
 * 毎日1本の自動投稿の流れ（Vercel Cron → app/api/cron/daily-post/route.ts → ここ → Vercel Blob）。
 *
 *  1. 鍵を取る（その日に公開済み・実行中 なら、何もしない＝二重投稿を防ぐ）
 *  2. 既存の記事を読む（重複の検査と、使った題材を知るため）
 *  3. 題材を選ぶ（Claude が作った題材を古い順。季節の合わない題材は飛ばす。書ける題材が無ければ、その場で1回だけ補充：auto-topics.ts）
 *  4. Claude で記事を書く（構造化出力）→ 機械の検査
 *  5. Claude で読み直す（別の呼び出し）→ 指摘か検査の不合格があれば直す（最大 MAX_REVISIONS 回。前の回の指摘も渡す）→ そのたびに検査と読み直し
 *  6. 検査と読み直しの両方に通れば、そのまま公開（下書きは作らない）。
 *     通らなければ、その題材は公開も下書きもせず、同じ回の中で別の題材を試す（最大 MAX_ATTEMPTS 題材。canStartAttempt の時間の決まり）。
 *     落ちた原稿と理由は、実行の記録（blog/runs/）にだけ残す（records.ts）。落ちた題材は同じ日に試さず、次から後ろへ回す
 *  7. 保存（blog/posts/<日付>/<slug>.md）
 *  失敗したら：鍵を消し、知らせを送る
 */

export const MAX_REVISIONS = blogConfig.maxRevisions;
export const MAX_ATTEMPTS = blogConfig.maxAttempts;
export { canStartAttempt };

export type RunOptions = {
  now?: Date;
  dryRun?: boolean;
  topicId?: string;
  force?: boolean;
  store?: BlobStore;
  /** その日に落ちた回数・最近落ちた題材・その日に落ちた題材（route.ts が記録から数える） */
  recentDrafts?: ReadonlyMap<string, number>;
  failedToday?: ReadonlySet<string>;
  /** Claude が作った題材の置き場所（既定：BlobStore なら同じ Blob。ほかはメモリー＝その回だけ） */
  topicOps?: BlobOps;
  /** 試験用：仕事の時間（既定 blogConfig.budgetMs）・試す題材の数（既定 MAX_ATTEMPTS） */
  budgetMs?: number;
  maxAttempts?: number;
};

/** 検査・読み直しに落ちた1題材（公開も下書きもしない。実行の記録にだけ残す） */
export type FailedAttempt = {
  attempt: number;
  topicId: string;
  title: string;
  slug: string;
  problems: string[];
  review?: Review;
  article?: Article;
  calls: CallRecord[];
  durationMs: number;
  endedAt: string;
};

export type RunResult = {
  status: 'published' | 'draft' | 'skipped' | 'failed' | 'dry-run';
  reason?: string;
  topicId?: string;
  title?: string;
  slug?: string;
  problems?: string[];
  review?: Review;
  article?: Article;
  /** 使った Claude の呼び出し（失敗した呼び出しも）と、その費用（ドル） */
  calls: CallRecord[];
  costUsd: number;
  /** 試した題材の数（公開した題材を含む） */
  attempts?: number;
  /** 検査・読み直しに落ちた題材（試した順。draft のときは最後の1つが topicId・article と同じ） */
  failedAttempts?: FailedAttempt[];
  /** この回の中で題材を補充したときの記録（auto-topics.ts が blog/runs/ にも残す） */
  topics?: TopicsRunRecord;
  /** 季節が合わず今日は選ばなかった題材（最大5題名。消さず・落ちた扱いにもしない） */
  seasonDeferred?: { count: number; titles: string[] };
  durationMs: number;
};

export function getStore(): BlobStore | null {
  return isBlobConfigured() ? new BlobStore() : null;
}

type Written = { article: Article; check: CheckResult; review?: Review; passed: boolean; problems: string[] };

/** 試した題材が、記事を書けずに終わった（拒否・上限・読めない出力・時間切れ）。その題材は落ちた扱いで、別の題材へ */
class AttemptFailed extends Error {
  constructor(
    message: string,
    readonly article?: Article,
    readonly review?: Review,
  ) {
    super(message);
  }
}

type Ctx = {
  existing: ExistingPost[];
  today: string;
  left: () => number;
  /** 1回の呼び出しの打ち切り時間（関数の上限 800 秒の中に収める） */
  timeout: () => number;
  calls: CallRecord[];
};

async function ask<T>(ctx: Ctx, role: CallRole, run: (timeoutMs: number) => Promise<{ data: T; record: CallRecord }>): Promise<T> {
  const timeoutMs = ctx.timeout();
  if (timeoutMs < 30_000) throw new AttemptFailed('関数の時間の上限が近いため、呼び出しを始めませんでした');
  try {
    const r = await run(timeoutMs);
    ctx.calls.push(r.record);
    return r.data;
  } catch (e) {
    if (e instanceof BlogGenError) {
      if (e.record) ctx.calls.push(e.record);
      // 拒否・上限（max_tokens）・読めない出力・時間切れは、その題材の失敗。API の失敗・設定の誤りは、回全体の失敗
      if (e.kind === 'refusal' || e.kind === 'max_tokens' || e.kind === 'parse' || e.kind === 'timeout') throw new AttemptFailed(`${role}：${e.message}`);
    }
    throw e;
  }
}

/** 1つの題材で、書く → 検査・読み直し → 直す（最大 MAX_REVISIONS 回）。公開の判断は呼び出し側 */
async function writeAndCheck(topic: ColumnTopic, ctx: Ctx): Promise<Written> {
  const vctx = { topic, existing: ctx.existing };
  const write = (system: string, user: string, role: CallRole) =>
    ask<Article>(ctx, role, (timeoutMs) => callStructured({ role, model: blogConfig.model, system, user, schema: ArticleSchema, effort: blogConfig.effort, timeoutMs }));
  const read = (article: Article) =>
    ask<Review>(ctx, 'reviewer', (timeoutMs) =>
      callStructured({ role: 'reviewer', model: blogConfig.reviewModel, system: reviewSystemPrompt(), user: reviewUserPrompt({ article }), schema: ReviewSchema, effort: blogConfig.reviewEffort, timeoutMs }),
    );

  // 書く
  let article: Article = await write(systemPrompt(), userPrompt({ topic, today: ctx.today, existingTitles: ctx.existing.map((e) => e.title) }), 'writer');
  let check: CheckResult = validateArticle(article, vctx);

  // 読み直し → 直す（最大 MAX_REVISIONS 回）→ そのたびに検査と読み直し
  let review: Review | undefined;
  try {
    if (ctx.left() > 60_000) review = await read(article);
    // 前の回までの指摘。直したあとに同じ誤りへ戻さないように、次の直しにも渡す
    const earlier: string[] = [];
    for (let round = 1; round <= MAX_REVISIONS; round++) {
      const needsFix = !check.ok || (review !== undefined && review.verdict === 'revise' && review.issues.length > 0);
      if (!needsFix || ctx.left() <= 90_000) break;
      const problems = [...check.problems, ...(review?.issues ?? []).map((i) => `${i.kind}：「${i.quote}」→ ${i.fix}`)];
      article = await write(systemPrompt(), reviseUserPrompt({ article, problems, earlier }), 'reviser');
      earlier.push(...problems);
      check = validateArticle(article, vctx);
      review = undefined;
      if (ctx.left() > 45_000) review = await read(article);
    }
  } catch (e) {
    // 読み直し・直しの呼び出しが失敗した：それまでの原稿を持ったまま、その題材の失敗にする
    if (e instanceof AttemptFailed) throw new AttemptFailed(e.message, article, review);
    throw e;
  }

  const reviewOk = review !== undefined && (review.verdict === 'pass' || review.issues.length === 0);
  const problems = [
    ...check.problems,
    ...(review && !reviewOk ? review.issues.map((i) => `読み直し（${i.kind}）：${i.quote} → ${i.fix}`) : []),
    ...(review ? [] : ['読み直しが時間内に終わらなかった']),
  ];
  return { article, check, review, passed: check.ok && reviewOk, problems };
}

export async function runDailyPost(opts: RunOptions = {}): Promise<RunResult> {
  const started = Date.now();
  const now = opts.now ?? new Date();
  const today = jstDate(now);
  const budgetMs = opts.budgetMs ?? blogConfig.budgetMs;
  const left = () => budgetMs - (Date.now() - started);
  const calls: CallRecord[] = [];
  const failedAttempts: FailedAttempt[] = [];
  let attempts = 0;
  let topicsRecord: TopicsRunRecord | undefined;
  let seasonDeferred: RunResult['seasonDeferred'];
  const done = (r: Omit<RunResult, 'durationMs' | 'calls' | 'costUsd' | 'attempts' | 'failedAttempts' | 'topics' | 'seasonDeferred'>): RunResult => ({
    ...r,
    calls,
    costUsd: sumCost(calls),
    attempts,
    ...(failedAttempts.length ? { failedAttempts } : {}),
    ...(topicsRecord ? { topics: topicsRecord } : {}),
    ...(seasonDeferred ? { seasonDeferred } : {}),
    durationMs: Date.now() - started,
  });

  const store = opts.store ?? getStore();
  if (!store && !opts.dryRun) {
    await notify('【alouette コラム】保存先の Vercel Blob（BLOB_READ_WRITE_TOKEN）が未設定のため、実行しませんでした。');
    return done({ status: 'failed', reason: '保存先の Vercel Blob（BLOB_READ_WRITE_TOKEN）が未設定です' });
  }

  // 1. 鍵
  let ref: string | null = null;
  if (!opts.dryRun && store) {
    const lock = await store.acquireLock(today, opts.force);
    if (!lock.ok) return done({ status: 'skipped', reason: lock.reason });
    ref = lock.ref;
  }

  let current: ColumnTopic | null = null;
  try {
    // 2. 既存の記事
    const existing = store ? await store.listExisting() : [];
    const usedTopics = new Set(existing.map((e) => e.topicId).filter(Boolean) as string[]);

    // 3. 題材の候補：Claude が作った題材（読めなければ、その回は題材なしで失敗にする＝壊れた一覧を上書きしない）
    const topicOps = opts.topicOps ?? store?.ops ?? memoryBlobOps();
    let auto = await readAutoTopics(topicOps);
    {
      const d = seasonDeferredTopics(auto, usedTopics, now);
      seasonDeferred = { count: d.length, titles: d.slice(0, 5).map((x) => x.title) };
    }
    const exclude = new Set(opts.failedToday ?? []);
    const maxAttempts = opts.topicId || opts.dryRun ? 1 : Math.max(1, opts.maxAttempts ?? MAX_ATTEMPTS);
    let longest = 0;
    let replenished = false;
    const ctx: Ctx = {
      existing,
      today,
      left,
      timeout: () => Math.min(180_000, Math.floor((blogConfig.hardLimitMs - (Date.now() - started)) / 2)),
      calls,
    };

    for (let n = 1; n <= maxAttempts; n++) {
      if (n > 1 && !canStartAttempt(Date.now() - started, longest, budgetMs)) break;
      const pick = () => pickTopic(auto, usedTopics, now, opts.topicId, opts.recentDrafts, { exclude });
      let topic = pick();
      if (!topic && !opts.topicId && !replenished && left() > 300_000) {
        // 書ける題材が1つも無い → その場で1回だけ補充して続ける
        replenished = true;
        const r = await replenishTopics({
          ops: topicOps,
          now,
          trigger: 'inline',
          existingPosts: existing,
          recentDrafts: opts.recentDrafts ?? new Map(),
          usedTopicIds: usedTopics,
          maxCalls: 1,
          timeoutMs: 180_000,
          // 書く・読み直す時間（240 秒）を残す
          budgetMs: left() - 240_000,
        });
        topicsRecord = r.record;
        calls.push(...r.record.callRecords);
        auto = r.topics;
        topic = pick();
      }
      if (!topic) {
        if (n === 1) {
          throw new BlogGenError(
            'config',
            opts.topicId
              ? `題材「${opts.topicId}」が、Claude が作った題材にありません`
              : `書ける題材がありません（題材の補充も${topicsRecord ? `「${topicsRecord.status}」でした：${topicsRecord.reason ?? ''}` : 'できませんでした'}）`,
          );
        }
        break;
      }
      current = topic;
      attempts = n;
      const t0 = Date.now();
      const callsBefore = calls.length;
      let w: Written;
      try {
        w = await writeAndCheck(topic, ctx);
      } catch (e) {
        if (!(e instanceof AttemptFailed)) throw e;
        // 書けなかった題材：公開も下書きもしない。別の題材へ
        const ms = Date.now() - t0;
        longest = Math.max(longest, ms);
        failedAttempts.push({
          attempt: n,
          topicId: topic.id,
          title: e.article?.title ?? topic.title,
          slug: e.article?.slug ?? '',
          problems: [e.message],
          review: e.review,
          article: e.article,
          calls: calls.slice(callsBefore),
          durationMs: ms,
          endedAt: new Date().toISOString(),
        });
        exclude.add(topic.id);
        current = null;
        if (opts.dryRun) return done({ status: 'dry-run', topicId: topic.id, title: e.article?.title, problems: [e.message], review: e.review, article: e.article });
        continue;
      }
      const ms = Date.now() - t0;
      longest = Math.max(longest, ms);

      if (opts.dryRun || !store || ref === null) {
        return done({ status: 'dry-run', topicId: topic.id, title: w.article.title, slug: w.article.slug, problems: w.problems, review: w.review, article: w.article });
      }

      if (w.passed) {
        // 公開（検査と読み直しの両方に通った記事だけ。下書きは作らない）
        const saved = await store.save(ref, {
          title: w.article.title,
          slug: w.article.slug,
          excerpt: w.article.metaDescription,
          markdown: renderArticleMarkdown(w.article),
          category: topic.category,
          topicId: topic.id,
          keywords: topic.keywords,
          factIds: [...new Set(w.article.usedFactIds)],
        });
        return done({ status: 'published', topicId: topic.id, title: w.article.title, slug: saved.slug });
      }

      // 落ちた題材：公開も下書きもしない。原稿と理由は実行の記録へ（records.ts）。同じ回の中で別の題材を試す
      failedAttempts.push({
        attempt: n,
        topicId: topic.id,
        title: w.article.title,
        slug: w.article.slug,
        problems: w.problems,
        review: w.review,
        article: w.article,
        calls: calls.slice(callsBefore),
        durationMs: ms,
        endedAt: new Date().toISOString(),
      });
      exclude.add(topic.id);
      current = null;
    }

    // どの題材も通らなかった：何も置かない（下書きも作らない）。鍵を消す → 予備の回が別の題材でもう一度書く
    if (!store || ref === null) throw new BlogGenError('config', '保存先がありません'); // 書いて検査するだけの回は、上で返している
    const last = failedAttempts.at(-1);
    const reason = `試した ${failedAttempts.length} 題材（${failedAttempts.map((a) => a.topicId).join('・')}）が、検査・読み直しに通りませんでした。公開も下書きもしていません`;
    await store.fail(ref);
    await notify(`【alouette コラム】${reason}（同じ日の予備の実行で、別の題材でもう一度書きます）\n${(last?.problems ?? []).slice(0, 8).map((p) => `・${p}`).join('\n')}`);
    return done({ status: 'draft', reason, topicId: last?.topicId, title: last?.title, slug: last?.slug, problems: last?.problems, review: last?.review, article: last?.article });
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    if (store && ref !== null) await store.fail(ref);
    await notify(`【alouette コラム】失敗しました：${reason}`);
    return done({ status: 'failed', reason, ...(current ? { topicId: current.id } : {}) });
  }
}
