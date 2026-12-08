import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { z } from 'zod/v4';
import { PRICE, blogConfig, type Effort } from './config';

/**
 * Claude API の呼び出し（ストリーミングで受け取り、構造化出力の JSON を zod で確かめる）。
 * - モデルは環境変数で切り替える（既定 claude-haiku-5-5）
 * - temperature・top_p・top_k・budget_tokens・prefill・fallbacks は送らない（Haiku 5.5 では 400 になる）。考える量は adaptive thinking ＋ output_config.effort
 * - 答えは content の text ブロックを type で選んで読む（先頭が thinking ブロックのことがある）
 * - 拒否（stop_reason: "refusal"）・上限（max_tokens）・JSON や形の違いは例外にする（呼び出し側で失敗に回す。公開も下書きもしない）。
 *   例外にも使ったトークン数を持たせる（失敗した呼び出しの費用も記録に残す）
 * - ANTHROPIC_BASE_URL を入れると、その URL に送る（手元の試験で、にせの API に向ける）
 */
export type CallRole = 'writer' | 'reviewer' | 'reviser' | 'topics';
export type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };
/** 1回の呼び出しの記録（実行の記録・ログに残す） */
export type CallRecord = { role: CallRole; model: string; in: number; out: number; cacheRead: number; stop: string | null; ms: number };

export class BlogGenError extends Error {
  constructor(
    public kind: 'refusal' | 'max_tokens' | 'parse' | 'api' | 'config' | 'timeout',
    message: string,
    /** 応答が返ってきたときの呼び出しの記録（読めなかったときも費用を残す） */
    public record?: CallRecord,
  ) {
    super(message);
  }
}

let client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_BASE_URL) throw new BlogGenError('config', 'ANTHROPIC_API_KEY が未設定です');
  client ??= new Anthropic({ maxRetries: 1 });
  return client;
}

/** 使ったトークンのドル（Haiku 5.5） */
export const costUsd = (u: Usage) => (u.input * PRICE.in + u.output * PRICE.out + u.cacheRead * PRICE.cacheRead + u.cacheWrite * PRICE.cacheWrite) / 1_000_000;

const usageOf = (u: Anthropic.Usage): Usage => ({
  input: u.input_tokens,
  output: u.output_tokens,
  cacheRead: u.cache_read_input_tokens ?? 0,
  cacheWrite: u.cache_creation_input_tokens ?? 0,
});

export const MAX_TOKENS = 64000;

export async function callStructured<S extends z.ZodType>(args: {
  role: CallRole;
  model: string;
  system: string;
  user: string;
  schema: S;
  effort: Effort;
  maxTokens?: number;
  /** この呼び出しを打ち切るまでの時間（ミリ秒）。呼び出し側が、関数の上限に収まる値にする */
  timeoutMs: number;
}): Promise<{ data: z.infer<S>; usage: Usage; record: CallRecord }> {
  const c = getClient();
  const format = zodOutputFormat(args.schema);
  const t0 = Date.now();
  const stream = c.messages.stream(
    {
      model: args.model,
      max_tokens: args.maxTokens ?? MAX_TOKENS,
      thinking: { type: 'adaptive' },
      system: [{ type: 'text', text: args.system, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: args.user }],
      output_config: { format: { type: 'json_schema', schema: format.schema }, effort: args.effort },
    },
    { maxRetries: 1, timeout: args.timeoutMs },
  );
  const timer = setTimeout(() => stream.abort(), args.timeoutMs);
  let msg: Anthropic.Message;
  try {
    msg = await stream.finalMessage();
  } catch (e) {
    if (e instanceof Anthropic.APIUserAbortError) throw new BlogGenError('timeout', `${Math.round(args.timeoutMs / 1000)} 秒で打ち切りました`);
    if (e instanceof Anthropic.APIError) throw new BlogGenError('api', `Claude API ${e.status ?? ''}: ${e.message.slice(0, 300)}`);
    throw new BlogGenError('api', `Claude API の呼び出しに失敗：${String(e).slice(0, 300)}`);
  } finally {
    clearTimeout(timer);
  }
  const usage = usageOf(msg.usage);
  const record: CallRecord = { role: args.role, model: args.model, in: usage.input, out: usage.output, cacheRead: usage.cacheRead, stop: msg.stop_reason, ms: Date.now() - t0 };
  if (msg.stop_reason === 'refusal') throw new BlogGenError('refusal', 'モデルが応答を拒否しました', record);
  if (msg.stop_reason === 'max_tokens') throw new BlogGenError('max_tokens', `出力が max_tokens（${args.maxTokens ?? MAX_TOKENS}。考える分を含む）に達して途中で終わりました`, record);
  const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new BlogGenError('parse', '出力を JSON として読めませんでした', record);
  }
  const r = args.schema.safeParse(json);
  if (!r.success) {
    const issues = r.error.issues
      .slice(0, 3)
      .map((i) => `${i.path.join('.')} ${i.message}`)
      .join(' / ');
    throw new BlogGenError('parse', `出力の形が違います（${issues}）`, record);
  }
  return { data: r.data as z.infer<S>, usage, record };
}

/** 費用を足し合わせる */
export const sumCost = (calls: { in: number; out: number; cacheRead: number }[]) =>
  Math.round(calls.reduce((a, c) => a + costUsd({ input: c.in, output: c.out, cacheRead: c.cacheRead, cacheWrite: 0 }), 0) * 10000) / 10000;

export { blogConfig };
