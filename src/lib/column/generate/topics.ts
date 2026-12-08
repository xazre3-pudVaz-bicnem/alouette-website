import type { ColumnCategory } from '@/data/column';
import { inSeason, seasonOf, type SeasonInfo } from './season-guard';

/**
 * 題材（Claude が作り、機械の検査に通ったものだけが Vercel Blob の blog/state/topics-auto.json に入る。auto-topics.ts）。
 * 手で書いた題材の台帳は無い（依頼者「手で入れずに題材も自動にして」）。
 *
 * 選び方：
 * 1. まだ記事になっていない題材（記事の前付けの topicId で数える）
 * 2. 季節の言葉（題名＋検索語）が今の時期に合わない題材は、選ばない・数えない（season guard）。消さず・落ちた扱いにもしない。季節が近づいたら（14日前から）また選ばれる
 * 3. 最近（30日）検査・読み直しに通らなかった題材は、落ちた回数の少ない順に後へ回す（recentDrafts）。その日に落ちた題材・同じ回で試した題材は選ばない（exclude）
 * 4. 作った順（古い順）。落ちた回数が同じなら、この順のまま（Array.prototype.sort は安定）
 */
export type ColumnTopic = {
  id: string;
  title: string;
  category: ColumnCategory;
  intent: 'know' | 'compare' | 'howto';
  angle: string;
  keywords: string[];
  /** 根拠にする事実の id（事実シート） */
  facts: string[];
  source: 'auto';
  /** 作った時刻（ISO）。古い順に使う */
  createdAt: string;
  searchIntent: string;
  factsUsed: string[];
  model: string;
};

/** alouette 独自の季節の言葉・地名。通年営業で季節の営業・商品は無い。季節の字を含む地名・店名も無い（事実シートと固定ページの全文字を確認した） */
export const SITE_SEASON_EXTRA: ReadonlyArray<readonly [string, readonly number[]]> = [];
export const SITE_NEUTRAL: readonly string[] = [];

/** 季節を読む文：題名＋検索語（長い切り口は入れない） */
export const seasonText = (t: Pick<ColumnTopic, 'title' | 'keywords'>) => [t.title, ...t.keywords].join(' ');
export const topicSeason = (t: Pick<ColumnTopic, 'title' | 'keywords'>): SeasonInfo =>
  seasonOf(seasonText(t), { extra: SITE_SEASON_EXTRA, extraNeutral: SITE_NEUTRAL });

const jstOf = (now: Date) => new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);

/** 今日の記事にしてよい季節か */
export const topicInSeason = (t: Pick<ColumnTopic, 'title' | 'keywords'>, now: Date): boolean => inSeason(topicSeason(t).months, jstOf(now), 14);

export type PoolOptions = {
  /** 選ばない題材（その日に落ちた題材・同じ回の中で試した題材） */
  exclude?: ReadonlySet<string>;
};

/** 今日選べる題材（選ぶ順）。usedTopicIds は、すでに記事になった題材 */
export function topicPool(auto: readonly ColumnTopic[], usedTopicIds: ReadonlySet<string>, now: Date, recentDrafts?: ReadonlyMap<string, number>, opts: PoolOptions = {}): ColumnTopic[] {
  const skip = (t: ColumnTopic) => usedTopicIds.has(t.id) || Boolean(opts.exclude?.has(t.id));
  const drafts = (t: ColumnTopic) => recentDrafts?.get(t.id) ?? 0;
  return auto
    .filter((t) => !skip(t) && topicInSeason(t, now))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .sort((a, b) => drafts(a) - drafts(b));
}

export function pickTopic(
  auto: readonly ColumnTopic[],
  usedTopicIds: ReadonlySet<string>,
  now: Date,
  forceId?: string,
  recentDrafts?: ReadonlyMap<string, number>,
  opts: PoolOptions = {},
): ColumnTopic | null {
  if (forceId) return auto.find((t) => t.id === forceId) ?? null;
  return topicPool(auto, usedTopicIds, now, recentDrafts, opts)[0] ?? null;
}

/** 季節が合わず、今日は選ばなかった題材（未使用）。実行の記録の seasonDeferred 用 */
export function seasonDeferredTopics(auto: readonly ColumnTopic[], usedTopicIds: ReadonlySet<string>, now: Date): { id: string; title: string; words: string[]; months: number[] }[] {
  return auto
    .filter((t) => !usedTopicIds.has(t.id) && !topicInSeason(t, now))
    .map((t) => ({ id: t.id, title: t.title, ...(({ words, months }) => ({ words, months }))(topicSeason(t)) }));
}
