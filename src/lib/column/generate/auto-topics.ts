import { randomUUID } from 'node:crypto';
import { columnCategories, columnCategorySlugs, isColumnCategory } from '@/data/column';
import { titleSimilarity } from '../text';
import { LOCKS_PREFIX, STATE_PREFIX, runPath, type BlobOps } from '../blob';
import { BlogGenError, callStructured, sumCost, type CallRecord } from './claude';
import { blogConfig, canStartAttempt, jstDate } from './config';
import { facts as allFacts, factsById } from './facts';
import { PAGE_KEYWORDS, PAGE_TITLES } from './keywords';
import { businessFacts, SHOP_LINE } from './prompt';
import { TopicCandidatesSchema, type TopicCandidate } from './schema';
import { SITE_NEUTRAL, SITE_SEASON_EXTRA, topicPool, type ColumnTopic } from './topics';
import { fitsUseWindow, seasonOf, seasonPromptLine, windowMonths } from './season-guard';
import { BANNED } from './validate';

/**
 * 題材を Claude に作らせて足す（依頼者「手で入れずに題材も自動にして」）。
 * 手で書いた題材は無い。使い切る前に、Claude に題材の候補を12〜20件まとめて作らせ、機械の検査に通ったものだけを Vercel Blob に足していく。
 *
 *   いつ：毎日の補充（Vercel Cron の /api/cron/daily-post/?slot=topics）。使える題材が topicPoolTarget（30）未満なら補充（Claude 最大2回）、
 *        30 以上なら API を呼ばずに skipped。毎朝の回（pipeline.ts）でも、書ける題材が1つも無ければその場で1回だけ補充する
 *        モデルは claude-haiku-5-5・adaptive thinking・effort medium・ストリーミング・max_tokens 64000。
 *        出力が max_tokens で切れたら、候補の数を半分にしてもう一度だけ頼む。答えを読めなかった呼び出しは callErrors に残し、次の呼び出しへ
 *   使える題材：まだ記事になっていない・最近30日に検査・読み直しに落ちていない・今日の季節に合う題材
 *   材料：alouette の事実シート（facts.ts）・分類・既存の題材と記事の題名・最近落ちた題材・固定ページの検索語（keywords.ts。1つの検索意図＝1つの URL）・今日の日付と季節
 *   検査（validateCandidates。落ちた候補は理由つきで補充の記録に残す）：
 *     形（id・題名・切り口・検索語の長さ）／id が既存と重ならない／分類・意図が決まった値／使ってはいけない表現（記事の検査と同じ BANNED）／
 *     キャスト個人・事実に無い事柄／事実に無い数字／factsUsed が事実シートにある（id か、原文どおりの引用）／
 *     固定ページ・既存の題材・記事と同じ検索語／既存の題名・ほかの候補の題名と似すぎ（2文字の Dice ≥ TITLE_DUP_THRESHOLD）／季節
 *   保存：blog/state/topics-auto.json（{ version: 1, topics: [...] }）。鍵 blog/locks/topics.json を持っている間だけ書く。既存の分は消さない（足すだけ）
 *   記録：blog/runs/<日付>/<時刻>-topics-<added|skipped|failed>.json
 */

export const TOPICS_STATE_PATH = `${STATE_PREFIX}topics-auto.json`;
export const TOPICS_LOCK_PATH = `${LOCKS_PREFIX}topics.json`;
/** 鍵がこれより古ければ、止まった補充の残りとして引き継ぐ */
export const TOPIC_LOCK_STALE_MS = 15 * 60 * 1000;
/**
 * 題名が似すぎの線（2文字ずつの Dice 係数。text.ts の titleSimilarity）。
 * 既存の固定ページの題名11本（サフィックス「｜相模原のコンカフェ alouette」を除く）どうしの最大は 0.29（npm run column:selftest で測る。docs/BLOG_AUTOMATION.md）。
 * 線は min(最大＋0.05, 0.5) = 0.34（これ以上は落とす）。実際の記事が増えたら測り直す
 */
export const TITLE_DUP_THRESHOLD = 0.34;
export const MIN_CANDIDATES = 12;
export const MAX_CANDIDATES = 20;

/** 古くなる・約束になる言葉（通年の題材だけにする） */
const PERISHABLE = /キャンペーン|セール|先着|期間限定|今だけ|割引|値引|特典|最新|今年|来年|令和\d|20\d\d年|\d+月\d+日/;
/** サイトに載せていない事柄（題材にしない） */
const UNVERIFIED = /支払い|お支払|決済|クレジット|カード払|電子マネー|PayPay|喫煙|禁煙|分煙|駐車場|コインパーキング|貸切|貸し切り|団体|宴会|座席数|席数|在籍|キャストの人数|延長料金|交通費|送迎|ノルマ|罰金|衣装代|体験入店の時給|個室|ボトルキープ|ランチ|モーニング|テイクアウト|予約サイト|ホットペッパー|食べログ|キャスト(の|に)(名前|人柄|紹介|選び)|推し|出勤/;

export type ExistingPostLite = { slug: string; title: string; topicId?: string; keywords?: string[] };
export type RejectedCandidate = { id: string; title: string; reasons: string[] };

/** 検索語の比べ方：全角半角・大小をそろえ、空白で区切った語を並べ替える（「相模原 求人」と「求人 相模原」は同じ） */
export const normKeyword = (k: string) =>
  k
    .normalize('NFKC')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(' ');

/** 固定ページが持つ検索語 → 持ち主のページ */
export function ownedKeywords(): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of PAGE_KEYWORDS) for (const k of p.keywords) out.set(normKeyword(k), p.path);
  return out;
}

const isAutoTopic = (x: unknown): x is ColumnTopic => {
  const t = x as ColumnTopic;
  return (
    !!t &&
    typeof t.id === 'string' &&
    /^[a-z0-9-]+$/.test(t.id) &&
    typeof t.title === 'string' &&
    isColumnCategory(t.category) &&
    Array.isArray(t.facts) &&
    Array.isArray(t.keywords) &&
    typeof t.angle === 'string' &&
    typeof t.createdAt === 'string'
  );
};

/** 保存してある題材の一覧の中身（読めなければ例外：空とみなして上書きすると、題材が消えるため） */
async function readStateFile(ops: BlobOps): Promise<unknown[]> {
  const raw = await ops.read(TOPICS_STATE_PATH, { fresh: true });
  if (raw === null) return [];
  let j: { version?: number; topics?: unknown };
  try {
    j = JSON.parse(raw);
  } catch {
    throw new Error(`${TOPICS_STATE_PATH} が JSON として読めません（消さずに中身を直してください）`);
  }
  if (j?.version !== 1 || !Array.isArray(j.topics)) throw new Error(`${TOPICS_STATE_PATH} の形が違います（version: 1・topics の配列）`);
  return j.topics;
}

/** Claude が作った題材（形の壊れた項目は使わない。ファイルからは消さない） */
export async function readAutoTopics(ops: BlobOps): Promise<ColumnTopic[]> {
  return (await readStateFile(ops)).filter(isAutoTopic);
}

export type TopicContext = {
  now: Date;
  existingPosts: ExistingPostLite[];
  autoTopics: readonly ColumnTopic[];
  /** 最近（30日）検査・読み直しに落ちた題材の id と回数 */
  recentDrafts: ReadonlyMap<string, number>;
  /** 今日選べる未使用の題材の数（季節の窓の計算用。無ければ既定の窓） */
  selectable?: number;
  /** 作らせる件数（既定 MIN〜MAX。出力が切れたときの再依頼で半分にする） */
  range?: { min: number; max: number };
};

/** 題材が記事になりそうな日の幅：今日選べる題材の数だけ後から、さらに 45 日（1日1本） */
export const seasonWindow = (selectable?: number): { from?: number; to?: number } => (selectable === undefined ? {} : { from: selectable, to: selectable + 45 });

export function topicSystemPrompt(range = { min: MIN_CANDIDATES, max: MAX_CANDIDATES }): string {
  return `あなたは、${SHOP_LINE}このお店の公式サイトのコラム「alouette のコラム」の企画担当です。読む人は、相模原・小田急相模原の周辺で、コンカフェに行ってみたい人、初めてで不安な人、ひとりで入れるか迷っている人、このお店で働くことを考えている人です。毎日1本ずつ書く記事の題材の候補を、${range.min}〜${range.max}件まとめて作ります。

# alouette の事実（確かめた事実。これ以外の alouette の話を題材にしない）
${businessFacts()}

# 題材の決まり
1. alouette の事実に関係があり、読む人の「知りたい」「比べて決めたい」「やり方・心がけを知りたい」に答える題材にする。何年たっても古くならない題材だけ（イベント・キャンペーン・新メニュー・今年の話・ニュース・特定の日付の話は作らない）。
2. キャスト（女の子）個人・在籍・出勤・指名・推し の話を題材にしない。口コミ・体験談・ランキング・人気の話にしない。
3. サイトに載せていない事柄（支払い方法・喫煙・駐車場・貸切や団体の条件・席数・延長料金の金額・交通費・送迎・ノルマ・体験入店の時給）を題材・切り口にしない。
4. 料金・数字・日付・時刻・回数・割合を、題名・切り口・検索語に入れない。「最安」「無料」「必ず」「稼げる」「高収入」「限定」「人気」のような言い方をしない。
5. キャバクラ・ガールズバーと読める題材、接待・指名・同伴・出会い・恋愛・口説き・連絡先の交換を連想させる題材にしない。節度のある、健全な題材だけ。お酒の話は、飲みすぎない心がけなど一般的な範囲だけ（健康効果・未成年の飲酒・飲酒運転にふれない）。
6. 「頼みたい・予約したい・料金表を見たい」はサービスのページの担当。「固定ページが持つ検索語」は keywords に使わない。1〜3個の検索語は、悩み・状況をそのまま言った長めの語にする（例：「コンカフェ 初めて 服装 迷う」）。intent は know・compare・howto だけ。
7. すでにある題材・記事・最近書けなかった題材と、同じ題材・言い換えただけの題材を作らない。題名の言い回しも変える。
8. 分類（category）を偏らせない（できれば、どの分類からも1件以上）。
9. factsUsed には、題材の根拠にする「使える事実」の id を1〜4個入れる（一覧に無い事実を根拠にしない）。
10. id は英小文字・数字・ハイフンだけ（30文字くらいまで）。題名は20〜38文字。切り口は60〜140文字。検索語は1〜3個（語は空白で区切る）。`;
}

export function topicUserPrompt(ctx: TopicContext): string {
  const today = jstDate(ctx.now);
  const range = ctx.range ?? { min: MIN_CANDIDATES, max: MAX_CANDIDATES };
  const failed = [...ctx.recentDrafts.entries()].map(([id, n]) => {
    const t = ctx.autoTopics.find((x) => x.id === id);
    return `- ${t?.title ?? id}（${n} 回）`;
  });
  return `今日：${today}（日本時間）。${seasonPromptLine(today, seasonWindow(ctx.selectable))}

# 分類（category）
${columnCategorySlugs.map((k) => `- ${k}：${columnCategories[k].label} — ${columnCategories[k].description}`).join('\n')}

# 使える事実（factsUsed に入れてよい id）
${allFacts.map((f) => `- [${f.id}] ${f.text}`).join('\n')}

# 固定ページが持つ検索語（keywords に使わない。1つの検索意図には1つのページ）
${[...ownedKeywords().keys()].map((k) => `- ${k}`).join('\n')}

# すでにある題材（同じ題材・言い換えを作らない）
${ctx.autoTopics.map((t) => `- [${t.id}] ${t.title}（${t.keywords.join('、')}）`).join('\n') || '（なし）'}

# すでにある記事
${ctx.existingPosts.map((p) => `- ${p.title}（/column/${p.slug}/${p.keywords?.length ? `・${p.keywords.join('、')}` : ''}）`).join('\n') || '（なし）'}

# 最近、検査に通らず書けなかった題材（同じ切り口を避ける）
${failed.join('\n') || '（なし）'}

${range.min}〜${range.max}件の題材の候補を作ってください。`;
}

export type ValidationContext = {
  now: Date;
  /** 季節の窓（seasonWindow） */
  win?: { from?: number; to?: number };
  model: string;
  existingTitles: string[];
  usedIds: Set<string>;
  takenKeywords: Map<string, string>;
  owned: Map<string, string>;
};

export function validationContext(ctx: TopicContext, model: string = blogConfig.model): ValidationContext {
  const takenKeywords = new Map<string, string>();
  for (const t of ctx.autoTopics) for (const k of t.keywords) takenKeywords.set(normKeyword(k), `題材 ${t.id}`);
  for (const p of ctx.existingPosts) for (const k of p.keywords ?? []) takenKeywords.set(normKeyword(k), `記事 /column/${p.slug}/`);
  return {
    now: ctx.now,
    win: seasonWindow(ctx.selectable),
    model,
    existingTitles: [...ctx.autoTopics.map((t) => t.title), ...ctx.existingPosts.map((p) => p.title), ...PAGE_TITLES],
    usedIds: new Set([...ctx.autoTopics.map((t) => t.id), ...ctx.existingPosts.flatMap((p) => [p.slug, p.topicId ?? '']).filter(Boolean)]),
    takenKeywords,
    owned: ownedKeywords(),
  };
}

const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const len = (s: string) => [...s].length;

/**
 * 候補を機械で検査する。通った候補は ColumnTopic にし（id は auto-…）、落ちた候補は理由を返す。
 * 通った候補の id・題名・検索語は、同じ回のほかの候補との重複の検査にも使う
 */
export function validateCandidates(cands: TopicCandidate[], vctx: ValidationContext): { accepted: ColumnTopic[]; rejected: RejectedCandidate[] } {
  const accepted: ColumnTopic[] = [];
  const rejected: RejectedCandidate[] = [];
  const titles = [...vctx.existingTitles];
  const usedIds = new Set(vctx.usedIds);
  const taken = new Map(vctx.takenKeywords);
  const createdAt = vctx.now.toISOString();

  for (const c of cands) {
    const reasons: string[] = [];
    const rawId = String(c.id ?? '').trim().toLowerCase();
    const id = rawId.startsWith('auto-') ? rawId : `auto-${rawId}`;
    const title = String(c.title ?? '').trim();
    const angle = String(c.angle ?? '').trim();
    const searchIntent = String(c.searchIntent ?? '').trim();
    const keywords = [...new Set((c.keywords ?? []).map((k) => String(k).trim().replace(/\s+/g, ' ')).filter(Boolean))];

    // 形
    if (!ID_RE.test(rawId) || rawId.length < 3 || id.length > 45) reasons.push(`id の形が正しくない：「${rawId}」`);
    if (usedIds.has(id) || usedIds.has(rawId)) reasons.push(`id が既存と同じ：「${id}」`);
    if (len(title) < 12 || len(title) > 45) reasons.push(`題名の長さ（${len(title)}文字。12〜45文字）`);
    if (len(angle) < 20 || len(angle) > 200) reasons.push(`切り口の長さ（${len(angle)}文字。20〜200文字）`);
    if (!searchIntent) reasons.push('searchIntent が空');
    if (!isColumnCategory(c.category)) reasons.push(`分類が決まった値でない：「${c.category}」`);
    if (c.intent !== 'know' && c.intent !== 'compare' && c.intent !== 'howto') reasons.push(`意図が know・compare・howto でない：「${c.intent}」`);
    if (!keywords.length || keywords.length > 4 || keywords.some((k) => len(k) > 40)) reasons.push(`検索語の数・長さ（${keywords.length} 個）`);

    // 言葉
    const text = [title, angle, keywords.join(' '), searchIntent].join('\n');
    const core = [title, angle, keywords.join(' ')].join('\n');
    for (const b of BANNED) if (b.re.test(text)) reasons.push(`禁止の表現：${b.label}（「${(text.match(b.re)?.[0] ?? '').slice(0, 20)}」）`);
    if (UNVERIFIED.test(text)) reasons.push(`サイトに載せていない・個人に触れる事柄（「${text.match(UNVERIFIED)?.[0]}」）`);
    if (PERISHABLE.test(core)) reasons.push(`古くなる・約束になる言葉（「${core.match(PERISHABLE)?.[0]}」）`);

    // 事実（id か、事実の文の原文どおりの引用）
    const factIds = new Set<string>();
    for (const u of c.factsUsed ?? []) {
      const q = String(u).trim();
      if (factsById[q]) {
        factIds.add(q);
        continue;
      }
      const hit = len(q) >= 8 ? allFacts.find((f) => f.text.includes(q)) : undefined;
      if (hit) factIds.add(hit.id);
      else reasons.push(`事実の一覧に無い根拠：「${q.slice(0, 40)}」`);
    }
    if (!factIds.size && !reasons.some((r) => r.startsWith('事実の一覧に無い根拠'))) reasons.push('根拠にする事実（factsUsed）が1つも無い');
    const facts = [...factIds];
    // 数字は、根拠の事実の中にある数字だけ（料金・回数・日付を題材に持ち込まない）
    const factText = facts.map((f) => factsById[f].text).join('\n').normalize('NFKC');
    for (const n of text.normalize('NFKC').match(/\d+(?:[.,]\d+)?/g) ?? []) {
      if (!factText.includes(n)) {
        reasons.push(`事実に無い数字：「${n}」`);
        break;
      }
    }

    // 検索語（固定ページ・既存の題材・記事・この回のほかの候補と取り合わない）
    for (const k of keywords) {
      const nk = normKeyword(k);
      if (vctx.owned.has(nk)) reasons.push(`固定ページが持つ検索語：「${k}」（${vctx.owned.get(nk)}）`);
      else if (taken.has(nk)) reasons.push(`既存と同じ検索語：「${k}」（${taken.get(nk)}）`);
    }

    // 題名の似かより（既存の題名・ページの題名・この回で通った候補）
    for (const t of titles) {
      const s = titleSimilarity(title, t);
      if (s >= TITLE_DUP_THRESHOLD) {
        reasons.push(`題名が似ている（${s.toFixed(2)}）：「${t}」`);
        break;
      }
    }

    // 季節：記事になりそうな月に合わない題材は作らない（season guard）
    {
      const si = seasonOf(`${title} ${keywords.join(' ')}`, { extra: SITE_SEASON_EXTRA, extraNeutral: SITE_NEUTRAL });
      const today = jstDate(vctx.now);
      if (!fitsUseWindow(si.months, today, vctx.win)) {
        const w = windowMonths(today, vctx.win);
        reasons.push(`季節が合わない（${si.words.join('・')}：${si.months.join('・')}月。この題材は${w[0]}月〜${w[w.length - 1]}月ごろに記事になる）`);
      }
    }
    if (accepted.length >= MAX_CANDIDATES) reasons.push(`1回に足すのは ${MAX_CANDIDATES} 件まで`);
    if (reasons.length) {
      rejected.push({ id, title, reasons });
      continue;
    }
    accepted.push({
      id,
      title,
      category: c.category as ColumnTopic['category'],
      intent: c.intent,
      angle,
      keywords,
      facts,
      source: 'auto',
      createdAt,
      searchIntent,
      factsUsed: (c.factsUsed ?? []).map((u) => String(u).trim()),
      model: vctx.model,
    });
    usedIds.add(id);
    titles.push(title);
    for (const k of keywords) taken.set(normKeyword(k), `題材 ${id}`);
  }
  return { accepted, rejected };
}

/** 使える題材の数：まだ記事になっていない・季節が合う・最近30日に落ちていないもの */
export function freshTopicCount(used: ReadonlySet<string>, now: Date, recentDrafts: ReadonlyMap<string, number>, autoTopics: readonly ColumnTopic[]): number {
  return topicPool(autoTopics, used, now).filter((t) => !recentDrafts.has(t.id)).length;
}

export type TopicsRunRecord = {
  at: string;
  slot: 'topics';
  trigger: 'cron' | 'inline';
  status: 'added' | 'skipped' | 'failed';
  reason?: string;
  /** 答えを読めなかった呼び出し（形が合わない・上限で切れた）。その回の候補だけをあきらめ、時間があれば次の呼び出しをした */
  callErrors?: string[];
  threshold: number;
  before: { fresh: number; auto: number };
  after: { fresh: number; auto: number };
  calls: number;
  accepted: { id: string; title: string; category: string; keywords: string[]; facts: string[] }[];
  rejected: RejectedCandidate[];
  model: string;
  effort: string;
  callRecords: CallRecord[];
  costUsd: number;
  seconds: number;
};

type ReplenishArgs = {
  ops: BlobOps;
  now?: Date;
  trigger: 'cron' | 'inline';
  existingPosts: ExistingPostLite[];
  recentDrafts: ReadonlyMap<string, number>;
  /** すでに記事になった題材の id（既定は existingPosts の topicId） */
  usedTopicIds?: ReadonlySet<string>;
  /** Claude を呼ぶ回数の上限（毎日の補充 2・投稿の回の中 1） */
  maxCalls?: number;
  /** 毎日の補充：使える題材がこれ以上なら API を呼ばない */
  threshold?: number;
  /** 1回の呼び出しのタイムアウトの上限（既定 240 秒） */
  timeoutMs?: number;
  /**
   * 仕事の時間（既定 blogConfig.budgetMs＝560 秒。投稿の回の中では、その回の残り）。
   * 呼び出しのタイムアウトは「残り−30秒」の半分まで（SDK の再試行1回を入れても収まる）。60 秒に満たなければ呼ばない。
   * 2回目は canStartAttempt（経過＋1.3×1回目の時間＋60秒 < 仕事の時間）のときだけ
   */
  budgetMs?: number;
};

/** 鍵（blog/locks/topics.json）を取る。無いときだけ作る／15分より古い鍵は ETag が同じときだけ引き継ぐ */
async function takeTopicsLock(ops: BlobOps, runId: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  const body = JSON.stringify({ runId, startedAt: new Date().toISOString() });
  if ((await ops.create(TOPICS_LOCK_PATH, body, 'application/json')) === 'created') return { ok: true };
  const held = await ops.head(TOPICS_LOCK_PATH);
  if (!held) {
    if ((await ops.create(TOPICS_LOCK_PATH, body, 'application/json')) === 'created') return { ok: true };
    return { ok: false, reason: '同じ時刻に別の補充が始まったため、こちらは止めました' };
  }
  if (Date.now() - Date.parse(held.uploadedAt) < TOPIC_LOCK_STALE_MS) {
    const raw = await ops.read(TOPICS_LOCK_PATH, { fresh: true }).catch(() => null);
    if (raw?.includes(runId)) return { ok: true };
    return { ok: false, reason: '題材の補充が実行中です' };
  }
  if ((await ops.replace(TOPICS_LOCK_PATH, body, 'application/json', held.etag)) === 'replaced') return { ok: true };
  return { ok: false, reason: '同じ時刻に別の補充が始まったため、こちらは止めました' };
}

/** 鍵を持っている間に、題材を足して保存する（既存の項目は形が壊れていても消さない） */
async function appendTopics(ops: BlobOps, added: ColumnTopic[]): Promise<void> {
  const head = await ops.head(TOPICS_STATE_PATH);
  const existing = head ? await readStateFile(ops) : [];
  const ids = new Set(existing.map((e) => (e as { id?: string })?.id));
  const body = JSON.stringify({ version: 1, topics: [...existing, ...added.filter((t) => !ids.has(t.id))] }, null, 1);
  if (head) {
    if ((await ops.replace(TOPICS_STATE_PATH, body, 'application/json', head.etag)) === 'conflict') throw new Error('題材の一覧が補充の途中で書き換えられました（鍵の外の書き込み）。今回の分は保存しません');
  } else if ((await ops.create(TOPICS_STATE_PATH, body, 'application/json')) === 'exists') {
    throw new Error('題材の一覧が補充の途中で作られました（鍵の外の書き込み）。今回の分は保存しません');
  }
}

const hhmmss = (d: Date) => new Date(d.getTime() + 9 * 3600 * 1000).toISOString().slice(11, 19).replaceAll(':', '');

/**
 * 題材を補充する（毎日の補充の回と、投稿の回で題材が尽きたとき）。どの結果でも鍵を消し、実行の記録を残す。
 * 返り値の topics は、保存したあとの Claude の題材の全部（読めなかったときは、この回で通った分だけ）
 */
export async function replenishTopics(args: ReplenishArgs): Promise<{ record: TopicsRunRecord; topics: ColumnTopic[] }> {
  const started = Date.now();
  const now = args.now ?? new Date();
  const threshold = args.threshold ?? blogConfig.topicPoolTarget;
  const maxCalls = Math.max(1, args.maxCalls ?? 2);
  const used = new Set(args.usedTopicIds ?? (args.existingPosts.map((p) => p.topicId).filter(Boolean) as string[]));
  const callRecords: CallRecord[] = [];
  const acceptedAll: ColumnTopic[] = [];
  const rejectedAll: RejectedCandidate[] = [];
  const callErrors: string[] = [];
  let auto: ColumnTopic[] = [];
  let before = { fresh: 0, auto: 0 };
  let calls = 0;
  let status: TopicsRunRecord['status'] = 'skipped';
  let reason: string | undefined;
  const count = () => ({ fresh: freshTopicCount(used, now, args.recentDrafts, auto), auto: auto.length });

  const runId = randomUUID();
  const lock = await takeTopicsLock(args.ops, runId).catch((e) => ({ ok: false as const, reason: `鍵を取れませんでした：${String(e).slice(0, 200)}` }));
  if (!lock.ok) {
    reason = lock.reason;
  } else {
    try {
      auto = await readAutoTopics(args.ops);
      before = count();
      if (args.trigger === 'cron' && before.fresh >= threshold) {
        reason = `使える題材が ${before.fresh} 件（${threshold} 件以上）のため、補充しませんでした`;
      } else {
        const budgetMs = args.budgetMs ?? blogConfig.budgetMs;
        let longest = 0;
        let timeUp: string | undefined;
        let round = 0;
        let half = false;
        while (round < maxCalls) {
          const elapsed = Date.now() - started;
          if (calls > 0 && !canStartAttempt(elapsed, longest, budgetMs)) {
            timeUp = `時間の決まりで ${calls + 1} 回目は呼びませんでした`;
            break;
          }
          const timeoutMs = Math.min(args.timeoutMs ?? 240_000, Math.floor((budgetMs - elapsed - 30_000) / 2));
          if (timeoutMs < 60_000) {
            timeUp = `残りの時間が足りないため、${calls + 1} 回目は呼びませんでした`;
            break;
          }
          calls++;
          const t0 = Date.now();
          const range = half ? { min: Math.ceil(MIN_CANDIDATES / 2), max: Math.ceil(MAX_CANDIDATES / 2) } : { min: MIN_CANDIDATES, max: MAX_CANDIDATES };
          const ctx: TopicContext = { now, existingPosts: args.existingPosts, autoTopics: auto, recentDrafts: args.recentDrafts, selectable: freshTopicCount(used, now, args.recentDrafts, auto), range };
          const got = await callStructured({
            role: 'topics',
            model: blogConfig.model,
            system: topicSystemPrompt(range),
            user: topicUserPrompt(ctx),
            schema: TopicCandidatesSchema,
            effort: blogConfig.topicsEffort,
            timeoutMs,
          }).then(
            (r) => ({ ok: true as const, ...r }),
            (e: unknown) => ({ ok: false as const, e }),
          );
          longest = Math.max(longest, Date.now() - t0);
          if (!got.ok) {
            if (got.e instanceof BlogGenError && got.e.record) callRecords.push(got.e.record);
            // 答えを読めなかった回（形が合わない・上限で切れた・時間切れ）は、その回の候補だけをあきらめ、時間が残っていれば次の呼び出しをする。
            // 上限で切れたときは、候補の数を半分にして、もう一度だけ頼む（その呼び出しは回数に数えない）
            if (got.e instanceof BlogGenError && (got.e.kind === 'parse' || got.e.kind === 'max_tokens' || got.e.kind === 'timeout')) {
              callErrors.push(`${calls} 回目：${got.e.message.slice(0, 300)}`);
              console.warn(`[column] 題材の候補を読めませんでした（${calls} 回目。次の呼び出しへ）：${got.e.message.slice(0, 200)}`);
              if (got.e.kind === 'max_tokens' && !half) {
                half = true;
                continue; // round は進めない：半分の件数でもう一度だけ
              }
              round++;
              continue;
            }
            throw got.e;
          }
          round++;
          callRecords.push(got.record);
          const { accepted, rejected } = validateCandidates(got.data.candidates, validationContext(ctx));
          rejectedAll.push(...rejected);
          if (accepted.length) {
            await appendTopics(args.ops, accepted);
            acceptedAll.push(...accepted);
            auto = [...auto, ...accepted];
          }
          if (count().fresh >= threshold) break;
        }
        status = acceptedAll.length ? 'added' : 'failed';
        if (!calls) reason = timeUp ?? 'Claude を呼びませんでした';
        else if (!acceptedAll.length && callErrors.length === calls) reason = `答えを読めませんでした：${callErrors.join(' ／ ').slice(0, 600)}`;
        else if (!acceptedAll.length) reason = `検査に通った題材が0件でした（候補 ${rejectedAll.length} 件はすべて落ちました${callErrors.length ? `。答えを読めなかった呼び出し ${callErrors.length} 回` : ''}）`;
        else if (timeUp) reason = timeUp;
      }
    } catch (e) {
      status = 'failed';
      reason = e instanceof Error ? e.message : String(e);
    } finally {
      await args.ops.remove(TOPICS_LOCK_PATH).catch((e) => console.warn('[column] 題材の補充の鍵を消せませんでした（15分たつと、次の補充が引き継ぎます）', e));
    }
  }

  const record: TopicsRunRecord = {
    at: new Date().toISOString(),
    slot: 'topics',
    trigger: args.trigger,
    status,
    ...(reason ? { reason } : {}),
    ...(callErrors.length ? { callErrors } : {}),
    threshold,
    before,
    after: lock.ok ? count() : before,
    calls,
    accepted: acceptedAll.map((t) => ({ id: t.id, title: t.title, category: t.category, keywords: t.keywords, facts: t.facts })),
    rejected: rejectedAll,
    model: blogConfig.model,
    effort: blogConfig.topicsEffort,
    callRecords,
    costUsd: sumCost(callRecords),
    seconds: Math.round((Date.now() - started) / 100) / 10,
  };
  console.log(
    JSON.stringify({
      evt: 'blog.topics',
      slot: 'topics',
      model: blogConfig.model,
      status,
      trigger: args.trigger,
      reason,
      before,
      after: record.after,
      accepted: acceptedAll.length,
      rejected: rejectedAll.length,
      calls: callRecords.map((c) => ({ role: c.role, model: c.model, in: c.in, out: c.out, stop: c.stop })),
      ...(callErrors.length ? { callErrors: callErrors.length } : {}),
      costUsd: record.costUsd,
      seconds: record.seconds,
    }),
  );
  const end = new Date();
  await args.ops
    .create(runPath(jstDate(end), hhmmss(end), 'topics', status), JSON.stringify(record, null, 2), 'application/json')
    .catch((e) => console.warn('[column] 題材の補充の記録を残せませんでした', e));
  return { record, topics: auto };
}
