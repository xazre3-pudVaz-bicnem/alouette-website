/**
 * 検査・季節・題材の選び方の試験（Claude は呼ばない）。  npm run column:selftest
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validateArticle, BANNED } from '../../src/lib/column/generate/validate';
import { pickTopic, topicPool, seasonDeferredTopics, topicInSeason, type ColumnTopic } from '../../src/lib/column/generate/topics';
import { freshTopicCount, TITLE_DUP_THRESHOLD } from '../../src/lib/column/generate/auto-topics';
import { titleSimilarity } from '../../src/lib/column/text';
import { PAGE_TITLES } from '../../src/lib/column/generate/keywords';
import { castNames, facts, factsById } from '../../src/lib/column/generate/facts';
import { seasonOf } from '../../src/lib/column/generate/season-guard';
import { siteConfig } from '../../src/config/site';
import { blogConfig } from '../../src/lib/column/generate/config';
import type { Article } from '../../src/lib/column/generate/schema';

const good = JSON.parse(fs.readFileSync(new URL('./fixtures/good-article.json', import.meta.url), 'utf8')) as Article;
const topic = (over: Partial<ColumnTopic> = {}): ColumnTopic => ({
  id: 'auto-t', title: '初めてのコンカフェの流れ', category: 'first-visit', intent: 'howto', angle: '初めての来店', keywords: ['k'], facts: [], source: 'auto',
  createdAt: '2026-12-01T00:00:00Z', searchIntent: 'x', factsUsed: [], model: 'm', ...over,
});
const check = (mut: (a: Article) => void) => {
  const a = JSON.parse(JSON.stringify(good)) as Article;
  mut(a);
  return validateArticle(a, { topic: topic(), existing: [] });
};
const has = (r: { problems: string[] }, re: RegExp) => r.problems.some((p) => re.test(p));
let n = 0;
const ok = (s: string) => console.log(`ok  ${++n}. ${s}`);

assert.equal(validateArticle(good, { topic: topic(), existing: [] }).ok, true);
ok('見本の記事は通る');

assert.ok(has(check((a) => (a.sections[0].paragraphs[0] += '料金は4,500円です。')), /事実に無い数字/));
assert.ok(has(check((a) => (a.sections[0].paragraphs[0] += '電話は03-1234-5678です。')), /電話番号|数字/));
assert.ok(has(check((a) => (a.sections[0].paragraphs[0] += '営業は20:30までです。')), /事実に無い数字/));
ok('数字・時刻・電話番号は事実シートに無ければ落ちる');

for (const w of ['当店は相模原で最高のお店です。', '必ず楽しめます。', '人気ナンバーワンです。', 'キャバクラのように楽しめます。', 'ガールズバーです。', 'お客様の口コミでも評判です。', '弊社の取り組みです。', 'https://example.com を見てください。', 'AIとしてお答えします。', '期間限定のイベントを開催します。', '一夜で稼げる仕事です。', 'ご指名の延長で割引があります。']) {
  assert.ok(!check((a) => (a.sections[0].paragraphs[0] += w)).ok, `禁止のはず：${w}`);
}
ok('禁止の表現（最上級・断定・キャバクラ・ガールズバー・口コミ・弊社・URL・AI・イベント・収入）');

const cn = castNames[0];
if (cn) assert.ok(has(check((a) => (a.sections[0].paragraphs[0] += `${cn}ちゃんが接客します。`)), /キャスト個人/));
ok(`キャスト個人の名前は落ちる（${castNames.length} 名を照合）`);

assert.ok(has(check((a) => (a.sections[0].paragraphs[0] += 'クレジットカードが使えます。')), /問い合わせ|確認|未確認|カード/));
ok('未確認の事柄（支払い方法など）の断定は落ちる');

assert.ok(has(check((a) => (a.title = '短い')), /題名の長さ/));
assert.ok(has(check((a) => (a.slug = 'Bad Slug')), /slug/));
assert.ok(has(check((a) => (a.usedFactIds = ['nope'])), /事実シートに無い id/));
ok('題名の長さ・slug の形・事実 id の検査');

const dup = validateArticle(good, { topic: topic(), existing: [{ slug: 'old', title: good.title, text: JSON.stringify(good) }] });
assert.ok(has(dup, /似ている|重なっている/));
ok('既存の記事と題名・本文が重なれば落ちる');

assert.ok(facts.length >= 35 && facts.every((f) => !/unverified|未確認/.test(f.id)));
assert.ok(!facts.some((f) => /ちゃん|イベント/.test(f.text)), '事実にキャスト・イベントを含めない');
ok(`事実シート ${facts.length} 件（未確認・キャスト・イベントを含まない）`);

// 季節（BRIEF4）：選ぶ・数える・題材の検査・書く前の4か所
const dec = new Date('2026-12-08T03:00:00Z');
const summer = topic({ id: 'auto-summer', title: '夏の夜にひんやり楽しむドリンクの選び方', keywords: ['夏 ドリンク'], createdAt: '2026-11-01T00:00:00Z' });
const plain = topic({ id: 'auto-plain', title: '初めてのコンカフェの流れ', createdAt: '2026-11-02T00:00:00Z' });
assert.equal(topicInSeason(summer, dec), false);
assert.equal(topicInSeason(plain, dec), true);
assert.deepEqual(topicPool([summer, plain], new Set(), dec).map((t) => t.id), ['auto-plain'], '季節外れは選ばない');
assert.equal(pickTopic([summer], new Set(), dec)?.id, undefined, '季節外れだけなら選ばない（待つ）');
assert.deepEqual(seasonDeferredTopics([summer, plain], new Set(), dec).map((d) => d.id), ['auto-summer']);
assert.equal(freshTopicCount(new Set(), dec, new Map(), [summer, plain]), 1, '数えるときも季節外れを外す');
const jul = new Date('2026-07-10T03:00:00Z');
assert.equal(topicInSeason(summer, jul), true);
ok('季節の見張り：選ぶ・数える・待つ（12月に夏の題材は選ばず、7月は選ぶ）');

// 事実・固定ページの全文に季節語が無いこと（誤検知の点検）
const hits = facts.filter((f) => seasonOf(f.text).months.length).map((f) => `${f.id}:${seasonOf(f.text).words.join('/')}`);
console.log(`    季節語を含む事実：${hits.length ? hits.join(', ') : 'なし'}`);

// 題名の似かよりのしきい値（既存の固定ページの題名どうしの最大値）
let max = 0;
for (let i = 0; i < PAGE_TITLES.length; i++) for (let j = i + 1; j < PAGE_TITLES.length; j++) max = Math.max(max, titleSimilarity(PAGE_TITLES[i], PAGE_TITLES[j]));
const want = Math.min(Math.round((max + 0.05) * 100) / 100, 0.5);
console.log(`    固定ページの題名どうしの似かより最大 ${max.toFixed(2)} → しきい値 min(${max.toFixed(2)}+0.05, 0.5) = ${want}（設定 ${TITLE_DUP_THRESHOLD}）`);
assert.ok(Math.abs(TITLE_DUP_THRESHOLD - want) < 0.001, 'しきい値は 最大+0.05（上限0.5）にそろえる');
ok(`題名の似かより しきい値 ${TITLE_DUP_THRESHOLD}`);
assert.equal(siteConfig.url, 'https://www.alouette0405.com', 'canonical の元の host は www（apex は 308 で www へ）');
assert.equal(blogConfig.publicOrigin, siteConfig.url, '公開の確認の host も同じ');
ok('canonical・sitemap・公開の確認の host は www.alouette0405.com');
void BANNED; void factsById;
console.log(`\n${n} 項目 すべて通りました`);
