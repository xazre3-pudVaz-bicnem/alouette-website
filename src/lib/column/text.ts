/**
 * 記事の文字の扱い（WordPress の HTML・Markdown を、目次・本文の文字数・重複の検査に使う形にする）。
 * ここはサーバーでも検査スクリプトでも使うので、Node の標準だけで書く。
 */

/** HTML の文字だけを取り出す（目次・文字数・重複検査用） */
export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|li|h[1-6]|tr|div|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&#8217;|&rsquo;/g, "'")
    .replace(/&#8211;|&ndash;/g, "–")
    .replace(/&#8212;|&mdash;/g, "—")
    .replace(/&#8230;|&hellip;/g, "…")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Markdown の記号を外した文字（見出しの行も含む） */
export function markdownToText(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, "")
    .replace(/^>\s?/gm, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/\|/g, " ")
    .replace(/^\s*-{3,}\s*$/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .trim();
}

/** 見出し（h2・h3）を取り出す。id は h-1, h-2…（日本語の見出しから英字の id を作らない） */
export type TocItem = { id: string; text: string; level: 2 | 3 };

export function tocFromMarkdown(md: string): TocItem[] {
  const out: TocItem[] = [];
  let n = 0;
  for (const line of md.split(/\r?\n/)) {
    const m = line.match(/^(##|###)\s+(.+?)\s*$/);
    if (m) out.push({ id: `h-${++n}`, text: m[2].replace(/\*\*/g, ""), level: m[1] === "##" ? 2 : 3 });
  }
  return out;
}

/** WordPress の HTML の h2・h3 に id を付け、目次を返す */
export function addHeadingIds(html: string): { html: string; toc: TocItem[] } {
  const toc: TocItem[] = [];
  let n = 0;
  const out = html.replace(/<h([23])(\s[^>]*)?>([\s\S]*?)<\/h\1>/gi, (_all, lv: string, attrs: string | undefined, inner: string) => {
    const id = `h-${++n}`;
    toc.push({ id, text: htmlToText(inner), level: lv === "2" ? 2 : 3 });
    const cleaned = (attrs ?? "").replace(/\sid="[^"]*"/i, "");
    return `<h${lv}${cleaned} id="${id}">${inner}</h${lv}>`;
  });
  return { html: out, toc };
}

/**
 * WordPress の本文を、サイトに出してよい形にする（管理画面の入力は施主か自動投稿だけだが、念のため）。
 * - script・style・iframe・object・embed・form を外す
 * - on* 属性・javascript: の URL を外す
 * - 外部へのリンクには rel="noopener" と target="_blank"
 */
export function sanitizeHtml(html: string): string {
  return html
    .replace(/<(script|style|iframe|object|embed|form)[\s\S]*?<\/\1>/gi, "")
    .replace(/<(script|style|iframe|object|embed|form|input|button|link|meta)[^>]*\/?>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src)\s*=\s*("|')\s*javascript:[^"']*\2/gi, '$1="#"')
    .replace(/<a\s([^>]*href="https?:\/\/[^"]+"[^>]*)>/gi, (m, attrs: string) => (/target=/.test(attrs) ? m : `<a ${attrs} target="_blank" rel="noopener">`));
}

/** 本文の文字数（空白・改行を除く） */
export function countChars(text: string): number {
  return text.replace(/\s+/g, "").length;
}

/** 日本語の重複の目安：8文字のかたまり（シングル）の重なり率（memory: 8文字・0.2） */
export function shingleOverlap(a: string, b: string, size = 8): number {
  const norm = (s: string) => s.replace(/\s+/g, "").replace(/[、。・「」（）()！？!?,.]/g, "");
  const A = new Set<string>();
  const B = new Set<string>();
  const x = norm(a);
  const y = norm(b);
  for (let i = 0; i + size <= x.length; i++) A.add(x.slice(i, i + size));
  for (let i = 0; i + size <= y.length; i++) B.add(y.slice(i, i + size));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const s of A) if (B.has(s)) inter++;
  return inter / Math.min(A.size, B.size);
}

/** 題名の似かより（2文字ずつの Dice 係数） */
export function titleSimilarity(a: string, b: string): number {
  const grams = (s: string) => {
    const t = s.replace(/[\s｜|、。・「」（）()！？!?]/g, "");
    const g = new Map<string, number>();
    for (let i = 0; i + 2 <= t.length; i++) g.set(t.slice(i, i + 2), (g.get(t.slice(i, i + 2)) ?? 0) + 1);
    return g;
  };
  const A = grams(a);
  const B = grams(b);
  let inter = 0;
  let total = 0;
  for (const [k, v] of A) {
    inter += Math.min(v, B.get(k) ?? 0);
    total += v;
  }
  for (const v of B.values()) total += v;
  return total ? (2 * inter) / total : 0;
}
