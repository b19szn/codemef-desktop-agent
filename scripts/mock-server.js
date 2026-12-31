// A stand-in for Codemef's desktop API, for development and tests.
// Sign-in approves itself, and the "AI" always answers with one sentence.
const http = require('node:http');

function createMock({ reply } = {}) {
  const tokens = new Set();
  let polls = 0;
  const user = { name: 'Test User', email: 'test@example.com', plan: 'pro' };
  const server = http.createServer(async (req, res) => {
    const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {};
    const base = `http://${req.headers.host}`;
    const token = (req.headers.authorization || '').replace('Bearer ', '');
    switch (`${req.method} ${req.url}`) {
      case 'POST /api/desktop/device': polls = 0; return send(200, { device_code: 'dev-1', user_code: 'MOCK-1234', verification_url: `${base}/desktop?code=MOCK-1234`, interval: 1, expires_in: 600 });
      case 'POST /api/desktop/token':
        if (polls++ < 1) return send(400, { error: 'authorization_pending' });
        tokens.add('mock-token');
        return send(200, { access_token: 'mock-token', user });
      case 'GET /desktop?code=MOCK-1234': res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<h1>Mock Codemef</h1><p>Code MOCK-1234 approved. Return to the app.</p>');
    }
    if (!tokens.has(token)) return send(401, { error: 'unauthorized' });
    switch (`${req.method} ${req.url}`) {
      case 'GET /api/desktop/me': return send(200, user);
      case 'POST /api/desktop/logout': tokens.delete(token); return send(200, {});
      case 'GET /api/desktop/v1/models': return send(200, { data: [{ id: 'mock-model' }] });
      case 'POST /api/desktop/v1/chat/completions': return send(200, { choices: [{ message: reply ? reply(body) : { role: 'assistant', content: 'This is the mock server, so no AI answered.' } }] });
    }
    send(404, { error: 'not_found' });
  });
  return server;
}

module.exports = { createMock };
if (require.main === module) createMock().listen(8787, '127.0.0.1', () => console.log('Mock Codemef on http://127.0.0.1:8787'));
