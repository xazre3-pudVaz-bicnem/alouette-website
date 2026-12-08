/**
 * コラム自動投稿の設定（環境変数）。
 *
 *   ANTHROPIC_API_KEY        … Claude API のキー（必須。チーム共有のキーがプロジェクトに紐づいている）
 *   ANTHROPIC_MODEL          … 記事を書く・題材を作るモデル。既定 claude-haiku-5-5（費用を抑えるため Haiku 系）
 *   ANTHROPIC_REVIEW_MODEL   … 読み直しのモデル。既定は ANTHROPIC_MODEL と同じ
 *   ANTHROPIC_EFFORT         … 書く・直すときの考える量。low | medium | high | xhigh | max（既定 high）
 *   ANTHROPIC_REVIEW_EFFORT  … 読み直しの考える量（既定 high）
 *   ANTHROPIC_TOPICS_EFFORT  … 題材を作るときの考える量（既定 medium）
 *   BLOG_MAX_REVISIONS       … 読み直しの指摘を直す回数の上限（既定 4）
 *   BLOG_BUDGET_MS           … 仕事を切り上げるまでの時間（ミリ秒）。既定 560000（関数の上限 800 秒の中に、最後の呼び出しと保存が収まるように）
 *   CRON_SECRET              … Vercel Cron が送る Authorization: Bearer の値（必須）
 *   BLOB_READ_WRITE_TOKEN    … 記事の保存先 Vercel Blob（ストア alouette-website-blog をつなぐと Vercel が入れる）
 *   COLUMN_PUBLIC_ORIGIN     … 公開の確認に使う本番のオリジン（既定 https://www.alouette0405.com）
 *   ALERT_WEBHOOK_URL        … 失敗の知らせを送る先（Slack・Discord などの Incoming Webhook。任意）
 */
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];
function effortOf(v: string | undefined, fallback: Effort): Effort {
  return EFFORTS.includes(v?.trim() as Effort) ? (v!.trim() as Effort) : fallback;
}

export const blogConfig = {
  model: process.env.ANTHROPIC_MODEL?.trim() || 'claude-haiku-5-5',
  reviewModel: process.env.ANTHROPIC_REVIEW_MODEL?.trim() || process.env.ANTHROPIC_MODEL?.trim() || 'claude-haiku-5-5',
  effort: effortOf(process.env.ANTHROPIC_EFFORT, 'high'),
  reviewEffort: effortOf(process.env.ANTHROPIC_REVIEW_EFFORT, 'high'),
  topicsEffort: effortOf(process.env.ANTHROPIC_TOPICS_EFFORT, 'medium'),
  maxRevisions:
    Number(process.env.BLOG_MAX_REVISIONS) >= 0 && process.env.BLOG_MAX_REVISIONS?.trim() ? Math.min(6, Math.floor(Number(process.env.BLOG_MAX_REVISIONS))) : 4,
  /** 1回の実行で試す題材の数の上限。次の題材は canStartAttempt（時間の決まり）のときだけ始める */
  maxAttempts: 3,
  /** 使える題材（まだ記事になっていない・最近30日に落ちていない・今日の季節に合う）がこれより少なければ、毎日の補充で Claude に題材を作らせる */
  topicPoolTarget: 30,
  alertWebhook: process.env.ALERT_WEBHOOK_URL?.trim() || '',
  publicOrigin: (process.env.COLUMN_PUBLIC_ORIGIN?.trim() || 'https://www.alouette0405.com').replace(/\/+$/, ''),
  /** 仕事を切り上げる時間（Vercel の関数の上限 800 秒＝Pro。app/api/cron/daily-post の maxDuration） */
  budgetMs: Number(process.env.BLOG_BUDGET_MS) > 0 ? Number(process.env.BLOG_BUDGET_MS) : 560_000,
  /** 関数の上限（800 秒）から、保存などの余白を引いた「これ以上は呼ばない」時間 */
  hardLimitMs: 760_000,
  /** 本文の文字数（見出しを除く） */
  minChars: 1500,
  maxChars: 3200,
} as const;

/** 日本時間の日付（YYYY-MM-DD） */
export function jstDate(d = new Date()): string {
  return new Date(d.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * 次の仕事（次の題材・題材の補充の2回目の呼び出し）を始めてよいか：経過＋1.3×（いちばん長かった1回の時間）＋60秒 が、仕事の時間より短いときだけ。
 */
export function canStartAttempt(elapsedMs: number, longestAttemptMs: number, budgetMs: number): boolean {
  return elapsedMs + 1.3 * longestAttemptMs + 60_000 < budgetMs;
}

/** Haiku 5.5 の単価（100万トークンあたりのドル。入力 0.10・出力 0.50・キャッシュ読み 0.01・キャッシュ書き 0.125） */
export const PRICE = { in: 0.1, out: 0.5, cacheRead: 0.01, cacheWrite: 0.125 } as const;
