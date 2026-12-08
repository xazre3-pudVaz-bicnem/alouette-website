import { runPath, type BlobOps } from '../blob';
import { blogConfig, jstDate } from './config';
import { sumCost } from './claude';
import type { RunResult } from './pipeline';
import type { PageCheck } from './verify';

/**
 * 投稿の回の実行の記録を Blob に残す（route.ts。失敗しても本体は止めない）。
 *   blog/runs/<日付>/<時刻>-<回>-<結果>[-<題材>].json
 * 1回の実行で題材を3つまで試すので、検査・読み直しに落ちた題材ごとに draft の記録を1つずつ残す（原稿と理由つき。「draft」は落ちた意味で、下書きは作らない）。
 * 落ちた題材を後に回す・同じ日にもう一度試さない（store.ts の recentDraftTopics・failedTopicsToday）は、この記録の名前の題材で数える。
 * 全部落ちた回は、最後に落ちた題材の記録が、その回の記録を兼ねる（同じ題材を二重に数えない）
 */
const hhmmss = (d: Date) => new Date(d.getTime() + 9 * 3600 * 1000).toISOString().slice(11, 19).replaceAll(':', '');

export async function writeRunRecords(
  ops: BlobOps,
  args: { slot: string; recentDrafts: ReadonlyMap<string, number>; failedToday?: ReadonlySet<string>; result: RunResult; check?: PageCheck; now?: Date },
): Promise<string[]> {
  const { result } = args;
  if (result.status === 'dry-run') return [];
  const written: string[] = [];
  const put = async (path: string, body: unknown) => {
    try {
      if ((await ops.create(path, JSON.stringify(body, null, 2), 'application/json')) === 'created') written.push(path);
    } catch (e) {
      console.warn('[column] 実行の記録を残せませんでした', path, e);
    }
  };
  const base = {
    slot: args.slot,
    recentDrafts: Object.fromEntries(args.recentDrafts),
    ...(args.failedToday?.size ? { failedToday: [...args.failedToday] } : {}),
    model: blogConfig.model,
    reviewModel: blogConfig.reviewModel,
    effort: blogConfig.effort,
    reviewEffort: blogConfig.reviewEffort,
  };
  const failed = result.failedAttempts ?? [];
  // 全部落ちた回は、最後の題材の記録がその回の記録（下の main）を兼ねる
  const separate = result.status === 'draft' && failed.length ? failed.slice(0, -1) : failed;
  for (const a of separate) {
    const at = new Date(a.endedAt);
    await put(runPath(jstDate(at), hhmmss(at), args.slot, 'draft', a.topicId), {
      at: a.endedAt,
      ...base,
      status: 'draft',
      runStatus: result.status,
      attempt: a.attempt,
      topicId: a.topicId,
      title: a.title,
      slug: a.slug,
      problems: a.problems,
      durationMs: a.durationMs,
      calls: a.calls,
      costUsd: sumCost(a.calls),
      article: a.article,
      review: a.review,
    });
  }
  const now = args.now ?? new Date();
  const { article, review, failedAttempts, topics, ...rest } = result;
  void failedAttempts;
  void topics; // 題材の補充の記録は auto-topics.ts が …-topics-….json に残す
  const last = failed.at(-1);
  await put(runPath(jstDate(now), hhmmss(now), args.slot, result.status, result.topicId), {
    at: now.toISOString(),
    ...base,
    ...rest,
    check: args.check,
    ...(failed.length ? { failedTopics: failed.map((a) => ({ attempt: a.attempt, topicId: a.topicId, title: a.title, problems: a.problems.slice(0, 10) })) } : {}),
    ...(result.status === 'draft' ? { attempt: last?.attempt, article, review } : {}),
  });
  return written;
}
