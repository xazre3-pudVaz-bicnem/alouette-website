/**
 * 公開した記事が、本番のページに出ているかを確かめる。
 * /column/<slug>/ が 200 で、転送で一覧などへ移っていない（最終 URL のパスが同じ）、h1 が題名と同じ
 * （タグを外し、文字の参照を戻し、空白を落として比べる）。
 *
 * Cron の中で使うのは「その日の記事がすでにある」回（予備の回・手で動かしたとき）だけ。
 * 公開した回の中では確かめない：Next.js 16 の route handler の revalidateTag/revalidatePath は応答を返したあとに効くので、
 * 同じ実行の中で開くと古いキャッシュ（記事の無い一覧）を見てしまう。
 * 確認先は公開のオリジンだけ（Cron が呼ぶデプロイの URL は、チームの保護でログイン画面に転送される）
 */
const decode = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
export const normTitle = (s: string) => decode(s.replace(/<[^>]*>/g, '')).replace(/[\s​]+/g, '');

export type PageCheck = { ok: boolean; url: string; detail: string };

export async function verifyPublishedPage(origin: string, slug: string, title: string, tries = 2): Promise<PageCheck> {
  const url = `${origin.replace(/\/$/, '')}/column/${encodeURIComponent(slug)}/`;
  let detail = '';
  for (let i = 1; i <= tries; i++) {
    try {
      const res = await fetch(url, { redirect: 'follow', cache: 'no-store', headers: { 'user-agent': 'alouette-column-verify' }, signal: AbortSignal.timeout(20_000) });
      const html = await res.text();
      const path = new URL(res.url).pathname;
      const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '';
      if (res.status === 200 && path === new URL(url).pathname && normTitle(h1) === normTitle(title)) return { ok: true, url, detail: `確認済み（${i} 回目）` };
      detail = `HTTP ${res.status}・最終 URL ${path}・h1「${normTitle(h1).slice(0, 40)}」`;
    } catch (e) {
      detail = String(e).slice(0, 200);
    }
    if (i < tries) await new Promise((r) => setTimeout(r, 5_000));
  }
  return { ok: false, url, detail };
}
