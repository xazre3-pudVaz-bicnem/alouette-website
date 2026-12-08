import { columnLinkTargets } from '@/data/column';
import type { Article } from './schema';

/**
 * 記事（JSON）を Markdown の本文にする。
 * - 文字は Markdown の記号を外してから組む（モデルの出力に、リンク・強調・表・HTML を混ぜさせない）
 * - 内部リンク：サイトのページ名（料金・メニュー／初めての方へ／アクセス・店舗情報／よくある質問／求人情報／予約・お問い合わせ）が
 *   本文に最初に出た所を、そのページへのリンクにする（全部で3つまで）。見出しにはリンクを付けない
 */
type LinkTarget = { word: string; href: string };
const TARGETS: LinkTarget[] = [...columnLinkTargets].sort((a, b) => b.word.length - a.word.length);

function mdEscape(s: string): string {
  return s
    .replace(/[\`*_[\]<>|~]/g, (c) => `\${c}`)
    .replace(/^(\s*)(#{1,6}\s|[-+]\s|\d+[.)]\s)/, (_m, sp: string, mark: string) => `${sp}\${mark}`);
}

function linkifyMd(text: string, used: Set<string>, budget: { n: number }): string {
  let md = mdEscape(text);
  for (const t of TARGETS) {
    if (budget.n <= 0) break;
    if (used.has(t.href)) continue;
    const w = mdEscape(t.word);
    const i = md.indexOf(w);
    if (i < 0) continue;
    const before = md.slice(0, i);
    if (before.lastIndexOf('[') > before.lastIndexOf(']')) continue;
    md = `${md.slice(0, i)}[${w}](${t.href})${md.slice(i + w.length)}`;
    used.add(t.href);
    budget.n--;
  }
  return md;
}

/** 段落の中の改行は、別の段落にする（モデルが段落を改行1つで区切ることがある） */
const splitParagraphs = (text: string) =>
  text
    .split(/\n+/)
    .map((x) => x.trim())
    .filter(Boolean);

export function renderArticleMarkdown(a: Article): string {
  const used = new Set<string>();
  const budget = { n: 3 };
  const paras = (t: string) => splitParagraphs(t).map((x) => linkifyMd(x, used, budget));
  const out: string[] = [];
  out.push(...paras(a.lead).flatMap((x) => [x, '']));
  for (const s of a.sections) {
    out.push(`## ${mdEscape(s.heading)}`, '');
    for (const p of s.paragraphs) out.push(...paras(p).flatMap((x) => [x, '']));
    if (s.bullets.length) out.push(...s.bullets.map((b) => `- ${mdEscape(b.replace(/\n+/g, ' '))}`), '');
    for (const sub of s.subsections) {
      out.push(`### ${mdEscape(sub.heading)}`, '');
      for (const p of sub.paragraphs) out.push(...paras(p).flatMap((x) => [x, '']));
    }
  }
  if (a.faq.length) {
    out.push('## よくある質問', '');
    for (const f of a.faq) out.push(`**${mdEscape(f.q.replace(/\n+/g, ' '))}**`, '', ...splitParagraphs(f.a).flatMap((x) => [mdEscape(x), '']));
  }
  out.push('## まとめ', '', ...paras(a.summary).flatMap((x) => [x, '']));
  return out.join('\n').trimEnd();
}
