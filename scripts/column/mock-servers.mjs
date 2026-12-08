// 手元の試験専用：Claude API（POST /v1/messages）のにせ物。本番では使わない。
// stream: true の依頼には SSE で返す。state.mode：good / bad（金額入り）/ error（500）/ refusal / max_tokens
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const good = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'good-article.json'), 'utf8'));

export async function startMocks() {
  const state = {
    mode: 'good',
    reviewVerdict: 'pass',
    topicsMode: 'good', // good / error / badjson
    topicCandidates: null, // 差し替え用
    calls: [],
    bodies: [],
    delayMs: 0,
  };
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', async () => {
      if (req.method !== 'POST' || !req.url.startsWith('/v1/messages')) { res.writeHead(404); return res.end('nf'); }
      const body = JSON.parse(raw);
      const system = Array.isArray(body.system) ? body.system.map((b) => b.text).join('') : String(body.system || '');
      const user = typeof body.messages?.[0]?.content === 'string' ? body.messages[0].content : JSON.stringify(body.messages?.[0]?.content);
      const kind = system.includes('校閲者') ? 'review' : system.includes('企画担当') ? 'topics' : 'write';
      state.calls.push({ kind, model: body.model, effort: body.output_config?.effort });
      state.bodies.push(body);
      if (state.delayMs) await new Promise((r) => setTimeout(r, state.delayMs));
      const usage = { input_tokens: 4000, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
      const send = (obj, stop = 'end_turn') => {
        if (body.stream) {
          const ev = [
            ['message_start', { type: 'message_start', message: { id: 'msg_mock', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage } }],
            ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
            ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: typeof obj === 'string' ? obj : JSON.stringify(obj) } }],
            ['content_block_stop', { type: 'content_block_stop', index: 0 }],
            ['message_delta', { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 3000 } }],
            ['message_stop', { type: 'message_stop' }],
          ];
          res.writeHead(200, { 'content-type': 'text/event-stream', 'request-id': 'req_mock' });
          for (const [n, d] of ev) res.write(`event: ${n}\ndata: ${JSON.stringify(d)}\n\n`);
          return res.end();
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: 'msg_mock', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj) }], stop_reason: stop, stop_sequence: null, usage: { ...usage, output_tokens: 3000 } }));
      };
      if (kind === 'topics') {
        if (state.topicsMode === 'error') { res.writeHead(500, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'boom' } })); }
        if (state.topicsMode === 'badjson') return send('これはJSONではありません');
        const q = state.topicCandidatesQueue;
        const c = q && q.length ? q.shift() : state.topicCandidates;
        return send({ candidates: c ?? [] });
      }
      if (kind === 'review') return send(state.reviewVerdict === 'pass' ? { verdict: 'pass', issues: [] } : { verdict: 'revise', issues: [{ kind: 'other', quote: '（試験）', reason: '試験', fix: '直す' }] });
      if (state.mode === 'error') { res.writeHead(500, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'boom' } })); }
      if (state.mode === 'max_tokens') return send('{"title":', 'max_tokens');
      if (state.mode === 'refusal') return send('', 'refusal');
      const a = JSON.parse(JSON.stringify(good));
      if (state.mode === 'bad') a.sections[2].paragraphs.push('料金は5,000円からです。');
      if (state.slugSuffix) a.slug += state.slugSuffix;
      return send(a);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  return { state, anthropicUrl: `http://127.0.0.1:${port}`, close: () => new Promise((r) => server.close(r)) };
}

if (process.argv[1] && process.argv[1].endsWith('mock-servers.mjs') && process.argv[2] === 'serve') {
  const m = await startMocks();
  console.log(m.anthropicUrl);
}
