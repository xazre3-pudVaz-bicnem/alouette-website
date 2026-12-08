import { timingSafeEqual } from 'node:crypto';
import { revalidatePath, revalidateTag } from 'next/cache';
import { runDailyPost, type RunResult } from '@/lib/column/generate/pipeline';
import { BlobStore } from '@/lib/column/generate/store';
import { replenishTopics } from '@/lib/column/generate/auto-topics';
import { writeRunRecords } from '@/lib/column/generate/records';
import { blogConfig, jstDate } from '@/lib/column/generate/config';
import { notify } from '@/lib/column/generate/notify';
import { verifyPublishedPage, type PageCheck } from '@/lib/column/generate/verify';
import { BLOB_TAG, isBlobConfigured, vercelBlobOps } from '@/lib/column/blob';

/**
 * 毎日1本のコラムの自動投稿（Vercel Cron：vercel.json の crons）。
 *
 *   毎朝 10:21（日本時間）GET /api/cron/daily-post/             … 書く → 検査・読み直し → 通れば Vercel Blob に保存 → サイトを描き直す（ISR）
 *   予備 15:21           GET /api/cron/daily-post/?slot=backup … その日の記事が無ければ書く。あれば本番のページで公開を確かめる
 *                                                                 （ずれていれば描き直しをもう一度指示する）
 *   補充 4:43            GET /api/cron/daily-post/?slot=topics … 題材の補充。使える題材が30未満なら Claude に作らせて検査し、
 *                                                                 通った題材を Blob の blog/state/topics-auto.json に足す（最大2回）。30以上なら何もしない
 *   1回の実行で題材を3つまで試す（1つめが検査・読み直しに落ちたら、同じ回の中で別の題材。落ちた原稿は記録にだけ残し、公開も下書きもしない）
 *   ?dry=1 … 書いて検査するだけ（保存しない）／?topic=<id> … 題材を指定／?force=1 … その日の記事があっても、もう1本書く
 *
 * 認証：Authorization: Bearer CRON_SECRET（Vercel Cron が自動で付ける）。手で動かすとき：`vercel crons run /api/cron/daily-post/`
 * Cron は転送を追わない（trailingSlash: true なので、vercel.json の path は末尾のスラッシュまで書く）。失敗しても Vercel は再試行しない → 予備の回。
 * 関数の上限：チームは Pro（Fluid compute）＝ 800 秒。仕事は blogConfig.budgetMs（560 秒）で切り上げる。
 * 毎回の結果は、Vercel のログに1行の JSON（evt: blog.daily / blog.topics）と、Vercel Blob の blog/runs/<日付>/… に残す。
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 800;

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const got = Buffer.from(req.headers.get('authorization') ?? '');
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

/**
 * 公開のサイトの URL（公開の確認に使う）。
 * Vercel Cron はデプロイの URL（xxx-….vercel.app）を呼ぶ。そこはチームの保護でログインの画面に転送されるので、
 * 本番のドメイン（既定 https://www.alouette0405.com。apex は www へ 308 で転送される）で確かめる
 */
const publicOrigin = () => blogConfig.publicOrigin;

/**
 * サイトを描き直す（応答を返したあとに効く）。記事の一覧のキャッシュ（BLOB_TAG）と、全ページ。
 * 「/」の layout のタグは全ページに付くので、トップ・コラムの一覧・記事・分類・sitemap.xml がまとめて描き直される
 */
function refreshSite() {
  revalidateTag(BLOB_TAG, { expire: 0 });
  revalidatePath('/', 'layout');
}

/** 題材の補充（?slot=topics）。記録は auto-topics.ts が blog/runs/<日付>/<時刻>-topics-<結果>.json に残す */
async function topicsSlot() {
  if (!isBlobConfigured()) return Response.json({ ok: false, slot: 'topics', error: 'BLOB_READ_WRITE_TOKEN が未設定です' }, { status: 500 });
  const blob = new BlobStore();
  let existing: Awaited<ReturnType<BlobStore['listExisting']>>;
  let recentDrafts: Map<string, number>;
  try {
    [existing, recentDrafts] = await Promise.all([blob.listExisting(), blob.recentDraftTopics(jstDate()).catch(() => new Map<string, number>())]);
  } catch (e) {
    // 既存の記事が読めないと、重複を調べられない → 補充しない（次の日の補充か、投稿の回の中の補充に任せる）
    console.error(JSON.stringify({ evt: 'blog.topics', slot: 'topics', model: blogConfig.model, status: 'failed', reason: `既存の記事を読めませんでした：${String(e).slice(0, 300)}` }));
    return Response.json({ ok: false, slot: 'topics', status: 'failed', error: '既存の記事を読めませんでした' }, { status: 500 });
  }
  const { record } = await replenishTopics({ ops: blob.ops, trigger: 'cron', existingPosts: existing, recentDrafts, maxCalls: 2 });
  const { callRecords, accepted, rejected, ...rest } = record;
  return Response.json(
    { ok: record.status !== 'failed', ...rest, accepted: accepted.map((a) => a.title), rejected: rejected.length, calls: callRecords.map((c) => ({ role: c.role, in: c.in, out: c.out, stop: c.stop })) },
    { status: record.status === 'failed' ? 500 : 200 },
  );
}

/** 1回の実行を、1行の JSON でログに残す（vercel logs --query cron で読む） */
function logRun(slot: string, result: RunResult, check?: PageCheck) {
  console.log(
    JSON.stringify({
      evt: 'blog.daily',
      slot,
      model: blogConfig.model,
      status: result.status,
      title: result.title,
      slug: result.slug,
      url: result.status === 'published' && result.slug ? `${publicOrigin()}/column/${result.slug}/` : undefined,
      reason: result.reason,
      attempts: result.attempts,
      failedTopics: result.failedAttempts?.map((a) => a.topicId),
      problems: result.problems?.slice(0, 8),
      seasonDeferred: result.seasonDeferred?.count,
      check: check ? { ok: check.ok, detail: check.detail } : undefined,
      costUsd: result.costUsd,
      ms: result.durationMs,
      calls: result.calls.map((c) => ({ role: c.role, model: c.model, in: c.in, out: c.out, stop: c.stop })),
    }),
  );
}

export async function GET(req: Request) {
  if (!authorized(req)) return Response.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  const url = new URL(req.url);
  const slotParam = url.searchParams.get('slot');
  if (slotParam === 'topics') return topicsSlot();
  const slot = slotParam === 'backup' ? 'backup' : 'main';
  const dryRun = url.searchParams.get('dry') === '1';
  // 最近、読み直しに通らなかった題材は後に回す。その日に落ちた題材は、同じ日にもう一度試さない（読めなければ空のまま。投稿は止めない）
  const blob = isBlobConfigured() ? new BlobStore() : null;
  const [recentDrafts, failedToday] = blob
    ? await Promise.all([blob.recentDraftTopics(jstDate()).catch(() => new Map<string, number>()), blob.failedTopicsToday(jstDate()).catch(() => new Set<string>())])
    : [new Map<string, number>(), new Set<string>()];
  const result = await runDailyPost({
    dryRun,
    topicId: url.searchParams.get('topic') ?? undefined,
    force: url.searchParams.get('force') === '1',
    store: blob ?? undefined,
    recentDrafts,
    failedToday,
  });

  let check: PageCheck | undefined;
  if (result.status === 'published') {
    refreshSite();
  } else if (result.status === 'skipped' && !dryRun && isBlobConfigured()) {
    // その日の記事がある回：本番のページで公開を確かめる。出ていなければ、描き直しをもう一度指示して知らせる
    const today = await new BlobStore().todaysPost(jstDate()).catch(() => null);
    if (today?.title) {
      check = await verifyPublishedPage(publicOrigin(), today.slug, today.title);
      if (!check.ok) {
        refreshSite();
        console.error(JSON.stringify({ evt: 'blog.verify', ...check }));
        await notify(`【alouette コラム】公開した記事がページに出ていません（描き直しを指示しました）：${check.url}（${check.detail}）`);
      }
    }
  }
  if (isBlobConfigured()) await writeRunRecords(vercelBlobOps(), { slot, recentDrafts, failedToday, result, check });
  logRun(slot, result, check);

  // 原稿と読み直しは、書いて検査するだけの回（dry）だけ応答に出す（ほかの回は Blob の記録に残す）
  const { article, review, failedAttempts, topics, calls, ...rest } = result;
  return Response.json(
    {
      ok: result.status !== 'failed' && (check?.ok ?? true),
      slot,
      ...rest,
      check,
      calls: calls.map((c) => ({ role: c.role, in: c.in, out: c.out, stop: c.stop })),
      ...(failedAttempts?.length ? { failedTopics: failedAttempts.map((a) => ({ topicId: a.topicId, title: a.title, problems: a.problems.length })) } : {}),
      ...(topics ? { topics: { status: topics.status, accepted: topics.accepted.length, rejected: topics.rejected.length } } : {}),
      ...(result.status === 'dry-run' ? { article, review } : {}),
    },
    { status: result.status === 'failed' ? 500 : 200 },
  );
}
