import type { Article } from './schema';
import { facts as allFacts } from './facts';
import { castNames } from './facts';
import { countChars, shingleOverlap, titleSimilarity } from '../text';
import { blogConfig } from './config';
import type { ColumnTopic } from './topics';

/**
 * 記事の機械の検査（公開の条件）。1つでも引っかかったら公開しない（直させ、それでも通らなければ同じ回の中で別の題材。下書きは作らない）。
 * - 文字数・構成・題名と説明文の長さ・slug
 * - 強すぎる言い方・作った口コミや体験談・キャスト個人・イベント・風営法まわりの言い方・AI の定型句
 * - 事実に無い断定（支払い方法・喫煙・駐車場・貸切・席数・在籍人数・延長料金・交通費など。「店舗に問い合わせ」とだけ書くのはよい）
 * - 数字の照合：単位つきの数字・電話番号は、事実シートにそのまま出てくるものだけ
 * - 事実の id は、事実シートにあるものだけ
 * - 内部リンクは存在するページだけ・外部リンクなし（URL を本文に書かない）
 * - 既存の記事との重複（8文字のかたまりの重なり率 0.2 超、題名の似かより 0.6 超）
 */
export type CheckResult = { ok: boolean; problems: string[]; chars: number };

export function articleText(a: Article): string {
  return [a.lead, ...a.sections.flatMap((s) => [...s.paragraphs, ...s.bullets, ...s.subsections.flatMap((x) => x.paragraphs)]), ...a.faq.flatMap((f) => [f.q, f.a]), a.summary].join('\n');
}

export function articleAllText(a: Article): string {
  return [
    a.title,
    a.metaDescription,
    a.lead,
    ...a.sections.flatMap((s) => [s.heading, ...s.paragraphs, ...s.bullets, ...s.subsections.flatMap((x) => [x.heading, ...x.paragraphs])]),
    ...a.faq.flatMap((f) => [f.q, f.a]),
    a.summary,
  ].join('\n');
}

const toHalf = (s: string) =>
  s
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[，]/g, ',')
    .replace(/[．]/g, '.')
    .replace(/％/g, '%');

const UNIT = '(?:円|%|kg|キロ|cm|センチ|ｍ|m|メートル|L|リットル|時間|時|分|日|週間|週|か月|ヶ月|カ月|ケ月|年|月|件|名|人|回|杯|本|個|台|枚|歳|席|倍|割|組|曲|点)';
const NUM_RE = new RegExp(`(\\d[\\d,]*(?:\\.\\d+)?)\\s*${UNIT}`, 'g');
const PHONE_RE = /0\d{1,4}-\d{1,4}-\d{3,4}/g;
const CLOCK_RE = /\d{1,2}:\d{2}/g;

type NumToken = { tok: string; raw: string };

function numberTokens(text: string): NumToken[] {
  const t = toHalf(text);
  const out: NumToken[] = [];
  // 時刻（18:00）は、そのままの形で照合する
  for (const m of t.matchAll(CLOCK_RE)) out.push({ tok: m[0].replace(/^0/, ''), raw: m[0] });
  const noClock = t.replace(CLOCK_RE, (s) => '〓'.repeat(s.length));
  for (const m of noClock.matchAll(NUM_RE)) out.push({ tok: m[0].replace(/,/g, '').replace(/\s+/g, ''), raw: m[0] });
  return out;
}

/** 事実の側の印 */
function corpusTokens(text: string): Set<string> {
  const set = new Set<string>();
  for (const { tok } of numberTokens(text)) set.add(tok);
  return set;
}

function sentenceOf(all: string, raw: string): string {
  const s = toHalf(all)
    .split(/(?<=[。！？\n])/)
    .find((x) => x.includes(raw));
  return s ? s.trim().slice(0, 70) : '';
}

/** キャスト個人（名前＋ちゃん・さん）。名前は data/casts.ts から（退店して消えた名前は対象外になるが、題材と読み直しでも見ている） */
const castNameRe = castNames.length ? new RegExp(`(${castNames.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(ちゃん|さん|ちゃ)`) : null;

/** 使ってはいけない表現（記事の検査と、Claude が作る題材の検査 auto-topics.ts で共通） */
export const BANNED: { re: RegExp; label: string }[] = [
  { re: /最安|業界最安|地域最安|日本一|No\.?\s?1|ナンバーワン|激安|格安|最高の|圧倒的|唯一/, label: '根拠のない「最安・日本一・最高の」などの言い方' },
  { re: /絶対|必ず|確実に?|間違いなく|保証|無料|タダ|返金/, label: '約束になる言い方（絶対・必ず・確実・保証・無料）' },
  { re: /即日|最短\s?\d|24時間|年中無休|365日/, label: '確かめていない「即日・最短・24時間・年中無休」' },
  { re: /口コミ|クチコミ|レビュー|評判|満足度|★|お客様の声|お客さまの声|ご好評|人気(の|です|が高)|多くの(方|お客|人)|選ばれ|リピーター|常連/, label: '作った口コミ・評判・人気' },
  { re: /先日|昨日来|この間|あるお客|とあるお客|お客様から|お客さまから|ある日のこと/, label: '作った来店者の出来事' },
  { re: /イベント|キャンペーン|フェア|周年|生誕祭|誕生祭|コラボ|新メニュー|新作|期間限定|数量限定|限定|割引|値引|クーポン|セール|特典|今だけ|今月の|今週の/, label: 'イベント・キャンペーン・限定など（お知らせは別のページの担当）' },
  { re: /キャバクラ|ガールズバー|スナック|ホスト|風俗(?!営業法)|ラウンジ|接待|指名|同伴|アフター|口説|ナンパ|お持ち帰り|連絡先(の)?交換|LINE交換|出会い|恋愛|デート|彼女|付き合って|交際|セクシー|エロ|えっち|色気/, label: '風営法まわりで誤解を招く言葉・営業を連想させる言葉' },
  { re: /稼げ|稼ぐ|高収入|高額|日給\d|月収|年収|保証されます?|確実に収入/, label: '求人での収入の約束・「稼げる」' },
  { re: /健康に(良|よ|いい)|二日酔い|悪酔い|デトックス|ダイエット|痩せ|効能|治る|予防|ストレス解消|体に(良|よ)い/, label: '飲酒・飲食の健康効果' },
  { re: /一気飲み|イッキ|飲ませ|酔いつぶ|飲酒運転|未成年(の)?(方)?(も|でも)(飲|OK)/, label: '飲酒を煽る・危険な表現' },
  { re: /弊社|当社|私ども|スタッフ一同|専門スタッフ|当社スタッフ|弊社スタッフ/, label: '「弊社」「当社」「スタッフ一同」など（店の言葉で書く）' },
  { re: /とあります|と書かれて|と記載|によると|サイトより|ページより|貼り紙|ポスターより|案内によれば/, label: '店の案内を第三者のように引用する言い方（店の言葉で書く）' },
  { re: /この記事では|本記事では|いかがでしたか|いかがでしたでしょうか|(について|を|します)(解説|紹介)(します|いたします|していきます)|まとめると|それでは(早速|さっそく)|最後までお読みいただき|ぜひ参考にしてみて|を徹底解説|完全ガイド|知っておきたい\d|\d+選|ランキング/, label: 'AI のよく使う定型句・煽り' },
  { re: /https?:\/\/|www\.|\]\(/, label: '本文の URL・リンク' },
  { re: /(^|\n)\s*(#{1,6}\s|\*\*|- )/, label: 'Markdown の記号' },
  { re: /AIとして|言語モデル|私はAI/, label: 'AI であることの言及' },
];

/** 店舗が決めていない・サイトに載せていない事柄（断定しない。「店舗に問い合わせ」はよい） */
const UNVERIFIED_TOPIC = /(支払い|お支払|決済|クレジット|カード|現金|電子マネー|PayPay|交通系|喫煙|禁煙|分煙|タバコ|煙草|駐車場|コインパーキング|貸切|貸し切り|団体|宴会|座席数|席数|何席|在籍|キャストの人数|人数が|延長料金|交通費|送迎|ノルマ|罰金|衣装代|体験入店の時給|個室|ボトルキープ|ランチ|モーニング|テイクアウト|予約サイト|ホットペッパー|食べログ)/;
const HEDGE = /(問い合わせ|お問合せ|確認|たずね|尋ね|お聞き|聞いて|相談|載せていない|載っていない|案内していない|スタッフ(に|へ)|店舗(に|へ)|決まっていない|分から|わから|前もって|あらかじめ)/;

/** 事実にない事柄を、断定する文（「店舗に問い合わせ」と添える文は通す） */
function unverifiedClaims(text: string): string[] {
  const out: string[] = [];
  for (const s of text.split(/(?<=[。！？\n])/)) {
    if (!UNVERIFIED_TOPIC.test(s) || HEDGE.test(s)) continue;
    // 事実シートが言っていること：お車の飲酒不可・おつまみの持ち込み・自動延長制・テーブル会計
    if (/(お車|車で|運転)/.test(s) && /(飲酒|お酒|飲め|飲まない)/.test(s)) continue;
    out.push(`事実に無いことを断定している文（「店舗に問い合わせ」と書くだけにする）：「${s.trim().slice(0, 80)}」`);
  }
  return out;
}

export const RESERVED_SLUGS = ['page', 'category', 'new', 'api'];

export function validateArticle(a: Article, ctx: { topic: ColumnTopic; existing: { slug: string; title: string; text: string }[] }): CheckResult {
  const problems: string[] = [];
  const body = articleText(a);
  const all = articleAllText(a);
  const chars = countChars(body);

  // 長さ・構成
  if (chars < blogConfig.minChars) problems.push(`本文が短い（${chars}文字。${blogConfig.minChars}文字以上）`);
  if (chars > blogConfig.maxChars) problems.push(`本文が長い（${chars}文字。${blogConfig.maxChars}文字以下）`);
  if (a.sections.length < 3) problems.push(`見出し（h2）が少ない（${a.sections.length}個。3個以上）`);
  if (a.sections.length > 8) problems.push(`見出し（h2）が多い（${a.sections.length}個）`);
  for (const s of a.sections) {
    if (!s.heading.trim()) problems.push('空の見出しがある');
    if ([...s.heading].length > 40) problems.push(`見出しが長い：「${s.heading}」`);
    if (!s.paragraphs.length && !s.bullets.length) problems.push(`中身の無い節：「${s.heading}」`);
  }
  const tl = [...a.title].length;
  if (tl < 16 || tl > 40) problems.push(`題名の長さ（${tl}文字。16〜40文字）`);
  const dl = [...a.metaDescription].length;
  if (dl < 60 || dl > 120) problems.push(`説明文の長さ（${dl}文字。60〜120文字）`);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(a.slug) || a.slug.length > 60) problems.push(`slug の形が正しくない：「${a.slug}」`);
  if (RESERVED_SLUGS.includes(a.slug)) problems.push(`slug が予約語：「${a.slug}」`);
  if (ctx.existing.some((e) => e.slug === a.slug)) problems.push(`slug が既存の記事と同じ：「${a.slug}」`);

  // 言い方
  for (const b of BANNED) if (b.re.test(all)) problems.push(`禁止の表現：${b.label}（「${(all.match(b.re)?.[0] ?? '').slice(0, 20)}」）`);
  const cast = castNameRe?.exec(all);
  if (cast) problems.push(`キャスト個人の名前（「${cast[0]}」）。個人には触れない`);
  problems.push(...unverifiedClaims(all));

  // 事実の id
  const known = new Set(allFacts.map((f) => f.id));
  for (const id of a.usedFactIds) if (!known.has(id)) problems.push(`事実シートに無い id を使った：${id}`);

  // 数字の照合（単位つきの数字・時刻・電話番号）。事実の側も同じ規則で切り分け、まるごと一致だけを認める
  const corpusText = toHalf([...allFacts.map((f) => f.text), ctx.topic.title, ctx.topic.angle].join('\n'));
  const corpusNums = corpusTokens(corpusText);
  const corpusPhones = new Set([...corpusText.matchAll(PHONE_RE)].map((m) => m[0]));
  const seen = new Set<string>();
  for (const { tok, raw } of numberTokens(all)) {
    if (seen.has(tok)) continue;
    seen.add(tok);
    if (corpusNums.has(tok)) continue;
    const where = sentenceOf(all, raw);
    problems.push(`事実に無い数字：「${tok}」${where ? `（その文：「${where}」）` : ''}`);
  }
  for (const m of toHalf(all).matchAll(PHONE_RE)) if (!corpusPhones.has(m[0])) problems.push(`事実に無い電話番号：「${m[0]}」`);

  // 重複
  for (const e of ctx.existing) {
    const sim = titleSimilarity(a.title, e.title);
    if (sim > 0.6) problems.push(`既存の記事と題名が似ている（${sim.toFixed(2)}）：「${e.title}」`);
    const ov = shingleOverlap(body, e.text);
    if (ov > 0.2) problems.push(`既存の記事と本文が重なっている（${ov.toFixed(2)}）：「${e.title}」`);
  }
  return { ok: problems.length === 0, problems, chars };
}
