// A stand-in for Codemef, for development and tests.
// Sign-in approves itself, and the "AI" answers with one sentence unless a test supplies replies.
const http = require('node:http');

const KEY = 'codemef_0123456789abcdef0123456789abcdef';

function createMock({ reply } = {}) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    let raw = '';
    for await (const c of req) raw += c;
    const url = new URL(req.url, 'http://mock');
    if (url.pathname === '/desktop/connect') {
      const to = new URL(`http://127.0.0.1:${Number(url.searchParams.get('port'))}/callback`);
      for (const [k, v] of Object.entries({ state: url.searchParams.get('state'), key: KEY, name: 'Test User', email: 'test@example.com' })) to.searchParams.set(k, v);
      res.writeHead(302, { Location: to.href });
      return res.end();
    }
    if (req.headers['x-api-key'] !== KEY) return send(401, { error: { message: 'Invalid or revoked API key' } });
    if (url.pathname === '/api/v1/models') return send(200, { data: [{ id: 'mock-model', display_name: 'Mock model' }] });
    if (url.pathname !== '/api/v1/messages') return send(404, {});
    const body = JSON.parse(raw);
    seen.push(body);
    const out = reply ? reply(body, seen.length) : [{ type: 'text', text: 'This is the mock server, so no AI answered.' }];
    if (!Array.isArray(out)) return send(out.status, out.body);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const event = (data) => res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
    event({ type: 'message_start', message: {} });
    event({ type: 'ping' });
    out.forEach((b, index) => {
      if (b.type === 'cut') return;
      event({ type: 'content_block_start', index, content_block: b.type === 'text' ? { type: 'text', text: '' } : { type: 'tool_use', id: b.id, name: b.name, input: {} } });
      event({ type: 'content_block_delta', index, delta: b.type === 'text' ? { type: 'text_delta', text: b.text } : { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
      event({ type: 'content_block_stop', index });
    });
    if (!out.some((b) => b.type === 'cut')) event({ type: 'message_delta', delta: { stop_reason: out.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn' } });
    res.end();
  });
  server.seen = seen;
  return server;
}

module.exports = { createMock, KEY };
if (require.main === module) createMock().listen(8787, '127.0.0.1', () => console.log('Mock Codemef on http://127.0.0.1:8787'));
