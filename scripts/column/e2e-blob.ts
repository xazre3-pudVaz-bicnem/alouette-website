/**
 * コラムの自動投稿（Vercel Cron ＋ Vercel Blob）の端から端までの試験（外部に何も送らない）。
 *   npm run column:e2e
 * 偽の Claude API（scripts/column/mock-servers.mjs）と、メモリーの中の Blob（memoryBlobOps）で、本物の流れを動かす。
 *  1. 認証：CRON_SECRET が無い・違う → 401
 *  2. 題材の補充：空 → 補充 → 保存 → 使われる／重複・知らない事実・分類・禁止の表現は落ちる／30件以上なら API を呼ばない／読めない応答は callErrors に残し鍵を消す
 *  3. 記事：検査に通れば Blob の記事になる・鍵は残らない・依頼の形（model・effort・stream・サンプリングの指定なし・max_tokens）
 *  4. 同じ日の2回目・同時の2つ・古い鍵／新しい鍵
 *  5. 検査に落ちる → 次の題材（最大3回）・何も置かない・鍵を消す／時間の決まり／API の失敗
 *  6. 落ちた題材は同じ日に使わない（予備の回は、公開が無いときだけ別の題材で書く）
 *  7. 題材が尽きたら、その回の中で1回だけ補充して書く
 *  8. サイトが Blob の記事を読む（壊れた記事は外す）
 */
import assert from 'node:assert/strict';

type Mocks = {
  state: { mode: string; reviewVerdict: string; topicsMode: string; topicCandidates: unknown[] | null; topicCandidatesQueue?: unknown[][]; calls: { kind: string; model: string; effort?: string }[]; bodies: Record<string, unknown>[]; delayMs: number; slugSuffix?: string };
  anthropicUrl: string;
  close: () => Promise<unknown>;
};

async function main() {
  const { startMocks } = (await import('./mock-servers.mjs')) as { startMocks: () => Promise<Mocks> };
  const { candidates } = (await import('./fixtures/candidates.mjs')) as { candidates: (n?: number, p?: string) => Record<string, unknown>[] };
  const m = await startMocks();
  process.env.ANTHROPIC_BASE_URL = m.anthropicUrl;
  process.env.ANTHROPIC_API_KEY = 'test-key';
  delete process.env.ALERT_WEBHOOK_URL;
  delete process.env.BLOB_READ_WRITE_TOKEN;
  process.env.COLUMN_PUBLIC_ORIGIN = 'http://127.0.0.1:9';

  const { runDailyPost } = await import('../../src/lib/column/generate/pipeline');
  const { BlobStore, LOCK_STALE_MS } = await import('../../src/lib/column/generate/store');
  const { memoryBlobOps, readBlobPosts, POSTS_PREFIX, LOCKS_PREFIX, lockPath, runPath, parseRunPath } = await import('../../src/lib/column/blob');
  const { replenishTopics, readAutoTopics, TOPICS_STATE_PATH, TOPICS_LOCK_PATH } = await import('../../src/lib/column/generate/auto-topics');
  const { blogConfig, jstDate } = await import('../../src/lib/column/generate/config');

  const ops = memoryBlobOps();
  const store = () => new BlobStore(ops);
  const results: string[] = [];
  const ok = (name: string) => results.push(`ok  ${name}`);
  const today = jstDate();
  const posts = () => [...ops.files.keys()].filter((p) => p.startsWith(`${POSTS_PREFIX}${today}/`));
  const locks = () => [...ops.files.keys()].filter((p) => p.startsWith(LOCKS_PREFIX));
  const clearToday = () => {
    for (const p of posts()) ops.files.delete(p);
  };
  const clearRuns = () => {
    for (const p of [...ops.files.keys()].filter((x) => x.startsWith('blog/runs/'))) ops.files.delete(p);
  };
  const callsOf = (kind: string, from = 0) => m.state.calls.slice(from).filter((c) => c.kind === kind).length;
  const replenish = (over: Record<string, unknown> = {}) => replenishTopics({ ops, trigger: 'cron', existingPosts: [], recentDrafts: new Map(), maxCalls: 2, ...over } as never);

  try {
    // 1. 認証
    {
      const { GET } = await import('../../src/app/api/cron/daily-post/route');
      delete process.env.CRON_SECRET;
      assert.equal((await GET(new Request('http://x/api/cron/daily-post/'))).status, 401, 'CRON_SECRET が無ければ 401');
      process.env.CRON_SECRET = 'secret-for-test';
      assert.equal((await GET(new Request('http://x/api/cron/daily-post/'))).status, 401, '認証なしは 401');
      assert.equal((await GET(new Request('http://x/api/cron/daily-post/', { headers: { authorization: 'Bearer wrong' } }))).status, 401, '違う鍵は 401');
      assert.equal(m.state.calls.length, 0, 'Claude を呼んでいない');
      ok('認証：なし／違う鍵／CRON_SECRET 未設定はすべて 401（Claude を呼ばない）');
    }

    // 2. 題材の補充
    m.state.topicCandidatesQueue = [candidates(14), candidates(14)]; // 2回目は同じ題名＝重複で全部落ちる
    const t1 = await replenish();
    assert.equal(t1.record.status, 'added', JSON.stringify(t1.record.rejected).slice(0, 400));
    assert.equal(t1.record.accepted.length, 14);
    assert.equal(t1.record.calls, 2, '30件に届かないので2回呼ぶ');
    assert.ok(t1.record.rejected.length >= 14 && t1.record.rejected.every((r) => r.reasons.some((x) => /似ている|同じ/.test(x))), '2回目の同じ候補は重複で落ちる');
    assert.equal((await readAutoTopics(ops)).length, 14, 'Blob の一覧に保存');
    assert.ok(!ops.files.has(TOPICS_LOCK_PATH), '鍵は消えている');
    assert.deepEqual([...new Set(m.state.calls.filter((c) => c.kind === 'topics').map((c) => c.effort))], ['medium'], '題材は effort medium');
    ok('題材の補充：空の一覧に14件を保存・重複は落ちる・鍵を消す');

    // 検査：落ちる候補
    {
      const c = candidates(14, 'x').slice(0, 5);
      const bad = [
        { ...c[0], id: 'dup-title', title: candidates(1)[0].title as string, keywords: ['別の語 ひとつ'] }, // 題名が既存と同じ
        { ...c[1], id: 'unknown-fact', factsUsed: ['no-such-fact-id'] },
        { ...c[3], id: 'banned-word', title: '相模原で一番人気のコンカフェの選び方ガイド', keywords: ['人気 ガイド 相模原'] },
        { ...c[4], id: 'owned-kw', keywords: ['コンカフェ 初めて'] },
        { ...c[0], id: 'price-number', title: '料金は5,000円から遊べるおすすめの過ごし方', keywords: ['五千円 過ごし方'] },
      ];
      m.state.topicCandidatesQueue = [bad];
      const before = (await readAutoTopics(ops)).length;
      const t = await replenish({ maxCalls: 1, threshold: 99 });
      assert.equal(t.record.status, 'failed', t.record.reason);
      assert.equal((await readAutoTopics(ops)).length, before, '落ちた候補は保存しない');
      const why = (id: string) => (t.record.rejected.find((r) => r.id === `auto-${id}`)?.reasons ?? []).join('/');
      assert.match(why('dup-title'), /似ている/);
      assert.match(why('unknown-fact'), /事実の一覧に無い/);
      // 分類が決まった値でない候補は、応答の形の検査（zod）で、その回の応答ごと読めない扱い（callErrors）になる
      m.state.topicCandidatesQueue = [[{ ...c[2], id: 'bad-category', category: 'nightlife' }]];
      const tb = await replenish({ maxCalls: 1, threshold: 99 });
      assert.equal(tb.record.status, 'failed');
      assert.equal(tb.record.callErrors?.length, 1);
      assert.equal((await readAutoTopics(ops)).length, before);
      assert.match(why('banned-word'), /禁止|人気/);
      assert.match(why('owned-kw'), /固定ページが持つ検索語/);
      assert.match(why('price-number'), /数字|禁止/);
      ok(`題材の検査：題名の重複・知らない事実・分類・禁止の表現・固定ページの検索語・数字を落とす（${t.record.rejected.length}件）`);
    }

    // 30件以上なら呼ばない
    {
      const now = new Date().toISOString();
      const seed = Array.from({ length: 30 }, (_, i) => ({ id: `seed-${i}`, title: `試験の題材 ${i}`, category: 'enjoy', intent: 'know', angle: 'あ', keywords: [`k${i}`], facts: ['shop-first'], source: 'auto', createdAt: now, searchIntent: 'x', factsUsed: [], model: 'm' }));
      const ops2 = memoryBlobOps();
      await ops2.create(TOPICS_STATE_PATH, JSON.stringify({ version: 1, topics: seed }), 'application/json');
      const c0 = m.state.calls.length;
      const t = await replenishTopics({ ops: ops2, trigger: 'cron', existingPosts: [], recentDrafts: new Map() });
      assert.equal(t.record.status, 'skipped');
      assert.equal(m.state.calls.length, c0, '30件以上なら Claude を呼ばない');
      ok('使える題材が30件以上なら Claude を呼ばない（skipped）');
    }

    // callErrors：読めない応答
    {
      const ops3 = memoryBlobOps();
      m.state.topicsMode = 'badjson';
      const t = await replenishTopics({ ops: ops3, trigger: 'cron', existingPosts: [], recentDrafts: new Map(), maxCalls: 2 });
      assert.equal(t.record.status, 'failed');
      assert.equal(t.record.callErrors?.length, 2, '読めなかった回を記録して次へ進む');
      assert.ok(!ops3.files.has(TOPICS_LOCK_PATH));
      m.state.topicsMode = 'error';
      const t2 = await replenishTopics({ ops: ops3, trigger: 'cron', existingPosts: [], recentDrafts: new Map(), maxCalls: 2 });
      assert.equal(t2.record.status, 'failed');
      assert.ok(!ops3.files.has(TOPICS_LOCK_PATH), 'API の失敗でも鍵を消す');
      m.state.topicsMode = 'good';
      ok('読めない応答は callErrors に残して続ける・API の失敗でも鍵を消す');
    }

    // 3. 記事
    m.state.mode = 'good';
    const c3 = m.state.calls.length;
    const r1 = await runDailyPost({ store: store() });
    assert.equal(r1.status, 'published', JSON.stringify({ ...r1, article: undefined, calls: undefined }).slice(0, 800));
    assert.deepEqual(posts(), [`${POSTS_PREFIX}${today}/${r1.slug}.md`]);
    assert.deepEqual(locks(), []);
    const md = ops.files.get(posts()[0])!.body;
    assert.match(md, /^auto: true$/m);
    assert.match(md, new RegExp(`^publishedAt: "?${today}"?$`, 'm'));
    assert.ok(!/^draft:/m.test(md) && !/<script/i.test(md));
    assert.ok(!/生成画像/.test(md));
    const reqs = m.state.bodies.slice(c3);
    assert.ok(reqs.length >= 2, '書く＋読み直し');
    for (const b of reqs) {
      assert.equal(b.model, 'claude-haiku-5-5');
      assert.equal(b.stream, true, 'streaming');
      assert.equal(b.max_tokens, 64000);
      assert.deepEqual(b.thinking, { type: 'adaptive' });
      for (const k of ['temperature', 'top_p', 'top_k']) assert.ok(!(k in b), `${k} を送らない`);
      assert.ok(!JSON.stringify(b.thinking).includes('budget_tokens'));
      assert.equal((b.output_config as { effort: string }).effort, 'high');
      assert.equal((b.output_config as { format: { type: string } }).format.type, 'json_schema');
    }
    assert.ok(JSON.stringify(reqs[0].system).includes('cache_control'), 'system にキャッシュの印');
    assert.ok(r1.costUsd > 0 && r1.costUsd < 0.2);
    ok(`記事：検査・読み直しに通り Blob の記事になる（${r1.slug}・$${r1.costUsd.toFixed(4)}）・鍵は残らない・依頼の形（model/effort/stream/thinking/max_tokens）`);

    // 4a. 同じ日の2回目
    const c4 = m.state.calls.length;
    const r2 = await runDailyPost({ store: store() });
    assert.equal(r2.status, 'skipped');
    assert.equal(m.state.calls.length, c4);
    assert.equal((await store().todaysPost(today))?.slug, r1.slug);
    ok('同じ日の2回目は何もしない（Claude を呼ばない）・その日の記事を見つけられる');

    // 4b. 同時に2つ
    clearToday();
    const [a, b] = await Promise.all([runDailyPost({ store: store() }), runDailyPost({ store: store() })]);
    assert.deepEqual([a.status, b.status].sort(), ['published', 'skipped'], `${a.status}/${b.status}`);
    assert.equal(posts().length, 1);
    assert.deepEqual(locks(), []);
    ok('同じ時刻に2つ動いても公開は1本');

    // 4c. 鍵
    clearToday();
    await ops.create(lockPath(today), JSON.stringify({ runId: 'other', startedAt: new Date().toISOString() }), 'application/json');
    const c4c = m.state.calls.length;
    const r4a = await runDailyPost({ store: store() });
    assert.equal(r4a.status, 'skipped');
    assert.match(r4a.reason ?? '', /実行中/);
    assert.equal(m.state.calls.length, c4c);
    ops.age(lockPath(today), LOCK_STALE_MS + 60_000);
    const r4b = await runDailyPost({ store: store() });
    assert.equal(r4b.status, 'published', JSON.stringify(r4b.problems));
    assert.deepEqual(locks(), []);
    ok('実行中の新しい鍵があれば何もしない／15分より古い鍵は引き継いで公開する');

    // 5. 落ちる → 次の題材（最大3回）
    clearToday();
    clearRuns();
    m.state.mode = 'bad';
    const c5 = m.state.calls.length;
    const r5 = await runDailyPost({ store: store() });
    assert.equal(r5.status, 'draft', JSON.stringify(r5.problems));
    assert.equal(r5.attempts, 3, '題材は最大3つ');
    assert.equal(r5.failedAttempts?.length, 3);
    assert.equal(new Set(r5.failedAttempts?.map((f) => f.topicId)).size, 3, '別々の題材');
    assert.equal(posts().length, 0, '何も置かない');
    assert.deepEqual(locks(), [], '鍵を消す');
    assert.ok(callsOf('write', c5) >= 3);
    ok(`検査に落ちる → 3題材まで試して何も置かない・鍵を消す（理由：${(r5.problems ?? [])[0]?.slice(0, 30)}）`);

    // 6. 落ちた題材は同じ日に使わない／予備の回
    const failedToday = new Set(r5.failedAttempts!.map((f) => f.topicId));
    m.state.mode = 'good';
    const r6 = await runDailyPost({ store: store(), failedToday });
    assert.equal(r6.status, 'published', JSON.stringify(r6.problems));
    assert.ok(!failedToday.has(r6.topicId!), '落ちた題材を選ばない');
    const r6b = await runDailyPost({ store: store(), failedToday });
    assert.equal(r6b.status, 'skipped', '公開済みなら予備の回は何もしない');
    ok('落ちた題材は避けて別の題材で公開・公開済みなら予備の回は何もしない');

    // 5b. 時間の決まり
    clearToday();
    m.state.mode = 'bad';
    const r5t = await runDailyPost({ store: store(), budgetMs: 50_000 });
    assert.equal(r5t.status, 'draft');
    assert.equal(r5t.attempts, 1, '残り時間が足りなければ2つ目の題材を始めない');
    assert.deepEqual(locks(), []);
    const { canStartAttempt } = await import('../../src/lib/column/generate/config');
    assert.equal(canStartAttempt(100_000, 400_000, 560_000), false);
    assert.equal(canStartAttempt(100_000, 100_000, 560_000), true);
    ok('時間の決まり：経過＋1.3×最長＋60秒 が仕事の時間を超えるなら次の題材を始めない');

    // 5c. API の失敗・上限・拒否
    for (const mode of ['error', 'max_tokens', 'refusal']) {
      clearToday();
      m.state.mode = mode;
      const r = await runDailyPost({ store: store(), maxAttempts: 1 });
      assert.ok(r.status === 'failed' || r.status === 'draft', `${mode}：${r.status}`);
      assert.equal(posts().length, 0);
      assert.deepEqual(locks(), [], `${mode} でも鍵を消す`);
    }
    ok('API の失敗・max_tokens・拒否は失敗の扱い（何も置かず鍵を消す）');

    // 7. 題材が尽きたら、その回の中で補充
    clearToday();
    clearRuns();
    m.state.mode = 'good';
    ops.files.delete(TOPICS_STATE_PATH);
    m.state.topicCandidatesQueue = [candidates(14)];
    const c7 = m.state.calls.length;
    const r7 = await runDailyPost({ store: store() });
    assert.equal(r7.status, 'published', JSON.stringify(r7.problems ?? r7.reason));
    assert.equal(callsOf('topics', c7), 1, '補充は1回だけ');
    assert.equal(r7.topics?.status, 'added');
    ok('題材が1つも無ければ、その回の中で1回だけ補充して書く');

    // 8. 読み出し
    const all = await readBlobPosts(await ops.list(POSTS_PREFIX), (e) => ops.read(e.pathname));
    const p = all.find((x) => x.slug === r7.slug);
    assert.ok(p, 'サイトが読める');
    await ops.create(`${POSTS_PREFIX}2026-01-01/broken.md`, '---\ntitle: 壊れた記事\n---\n本文\n', 'text/markdown');
    const after = await readBlobPosts(await ops.list(POSTS_PREFIX), (e) => ops.read(e.pathname));
    assert.equal(after.length, all.length, '壊れた記事は外す');
    assert.equal(after.find((x) => x.slug === 'no-such-slug'), undefined, '無い slug は見つからない（ページは notFound）');
    ok(`サイトが Blob の記事を読める（${p.category}）・壊れた記事は外す・無い slug は見つからない`);

    // 実行の記録の名前
    assert.deepEqual(parseRunPath(runPath(today, '074700', 'main', 'draft', 'auto-abc')), { date: today, time: '074700', slot: 'main', status: 'draft', topicId: 'auto-abc' });
    ok('実行の記録の名前の読み書き');
  } finally {
    await m.close();
  }
  console.log(results.join('\n'));
  console.log(`\n${results.length} 項目 すべて通りました`);
  void blogConfig;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
