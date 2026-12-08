import { remark } from 'remark';
import remarkGfm from 'remark-gfm';
import remarkHtml from 'remark-html';

/**
 * コラムの本文（Markdown）を HTML にする。
 * 本文は自動投稿の renderArticleMarkdown（generate/render.ts）が、文字を全部エスケープして作ったもの
 * （モデルの出力に HTML・リンク・強調を混ぜさせない）。サイト内リンクだけが入る。
 */
export async function markdownToHtml(markdown: string): Promise<string> {
  const file = await remark().use(remarkGfm).use(remarkHtml, { sanitize: false }).process(markdown);
  return String(file);
}
