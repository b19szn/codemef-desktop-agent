'use strict';
const crypto = require('node:crypto');
const http = require('node:http');

// The Codemef account client. The endpoints are described in docs/server-api.md.

class CodemefError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}

const PAGE = (title, text) => `<!doctype html><meta charset="utf-8"><title>${title}</title>
<style>:root{color-scheme:light dark}body{font:17px/1.5 "Segoe UI",sans-serif;display:grid;place-content:center;min-height:90vh;text-align:center}</style>
<h1>${title}</h1><p>${text}</p>`;

class Codemef {
  constructor({ baseUrl, token = null, fetch: f = globalThis.fetch }) {
    this.base = new URL(baseUrl);
    this.token = token;
    this.model = null;
    this.fetch = f;
  }

  async request(method, path, { body, signal } = {}) {
    if (!this.token) throw new CodemefError('Sign in to Codemef first.', 401);
    const headers = { 'x-api-key': this.token };
    if (body) Object.assign(headers, { 'Content-Type': 'application/json', 'anthropic-version': '2023-06-01', 'x-codemef-exact-model': '1' });
    let res;
    try {
      res = await this.fetch(new URL(path, this.base), { method, headers, body: body && JSON.stringify(body), signal, redirect: 'error' });
    } catch (e) {
      if (signal && signal.aborted) throw e;
      throw new CodemefError('Could not reach Codemef. Check your internet connection.');
    }
    if (res.ok) return res;
    const data = await res.json().catch(() => null);
    const said = data && data.error && data.error.message;
    if (res.status === 401) throw new CodemefError('Please sign in to Codemef again.', 401);
    // Plan and credit messages are written for the user, so show them as they are.
    if ((res.status === 402 || res.status === 403) && typeof said === 'string') throw new CodemefError(said, res.status);
    if (res.status === 429) throw new CodemefError('Codemef is busy, or you have reached your limit. Try again in a moment.', 429);
    throw new CodemefError(`Codemef returned an error (${res.status}). Try again.`, res.status);
  }

  // Browser sign-in. Codemef's page sends the new key to a one-time address on this PC.
  // Only a reply carrying the random state value from this attempt is accepted.
  signIn({ open, signal, timeout = 10 * 60 * 1000 }) {
    const state = crypto.randomBytes(24).toString('base64url');
    return new Promise((resolve, reject) => {
      let timer;
      const finish = (error, user) => {
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', cancel);
        server.close();
        setTimeout(() => server.closeAllConnections(), 1500).unref();
        if (error) reject(error); else resolve(user);
      };
      const cancel = () => finish(new CodemefError('Sign-in cancelled.'));
      const server = http.createServer((req, res) => {
        const reply = (status, title, text) => {
          res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', Connection: 'close' });
          res.end(PAGE(title, text));
        };
        const url = new URL(req.url, 'http://127.0.0.1');
        if (url.pathname === '/done') { reply(200, 'You are signed in', 'Return to Codemef Desktop Agent. You can close this tab.'); return done && finish(null, done); }
        if (req.method !== 'GET' || url.pathname !== '/callback') return reply(404, 'Not found', '');
        const key = url.searchParams.get('key') || '';
        if (url.searchParams.get('state') !== state || !/^codemef_[\w-]{16,}$/.test(key)) return reply(400, 'Sign-in failed', 'Press Sign in again in Codemef Desktop Agent.');
        this.token = key;
        done = { name: url.searchParams.get('name') || '', email: url.searchParams.get('email') || '' };
        // Move to a clean address, so the key does not stay in the address bar.
        res.writeHead(302, { Location: '/done', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).end();
        // Do not depend on the browser following the redirect.
        clearTimeout(timer);
        timer = setTimeout(() => finish(null, done), 3000);
      });
      let done = null;
      server.on('error', () => reject(new CodemefError('Could not start sign-in on this PC.')));
      if (signal) signal.addEventListener('abort', cancel, { once: true });
      server.listen(0, '127.0.0.1', () => {
        timer = setTimeout(() => finish(new CodemefError('Sign-in timed out. Try again.')), timeout);
        const url = new URL('/desktop/connect', this.base);
        url.searchParams.set('port', server.address().port);
        url.searchParams.set('state', state);
        open(url.href);
      });
    });
  }

  async models() { return (await (await this.request('GET', '/api/v1/models')).json()).data; }

  // Forgets the key on this PC. The user can revoke it under Account, API Keys.
  signOut() { this.token = null; }

  // Takes and returns OpenAI-style messages, which is what the agent works with.
  async chat({ messages, tools, signal }) {
    const body = { ...toWire(messages, tools), model: this.model || 'auto', max_tokens: 8000, stream: true };
    for (let attempt = 0; ; attempt++) {
      try {
        return await readReply(await this.request('POST', '/api/v1/messages', { body, signal }));
      } catch (e) {
        if (signal && signal.aborted) throw e;
        // Nothing has been acted on yet, so one retry after a dropped connection is safe.
        if (attempt || !(e instanceof CodemefError) || (e.status !== 0 && e.status < 500)) throw e;
        await new Promise((r) => setTimeout(r, 800));
      }
    }
  }
}

function toWire(messages, tools = []) {
  const out = [];
  let system = '';
  const add = (role, blocks) => {
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(...blocks); else out.push({ role, content: blocks });
  };
  for (const m of messages) {
    if (m.role === 'system') system = m.content;
    else if (m.role === 'tool') add('user', [{ type: 'tool_result', tool_use_id: m.tool_call_id, content: m.content }]);
    else if (m.role === 'assistant') {
      const blocks = m.content ? [{ type: 'text', text: m.content }] : [];
      for (const c of m.tool_calls || []) blocks.push({ type: 'tool_use', id: c.id, name: c.function.name, input: parse(c.function.arguments) });
      if (blocks.length) add('assistant', blocks);
    } else {
      const parts = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content;
      add('user', parts.map((p) => {
        if (p.type === 'text') return { type: 'text', text: p.text };
        const [, media_type, data] = /^data:([^;]+);base64,(.*)$/s.exec(p.image_url.url);
        return { type: 'image', source: { type: 'base64', media_type, data } };
      }));
    }
  }
  return { system, messages: out, tools: tools.map(({ function: f }) => ({ name: f.name, description: f.description, input_schema: f.parameters })) };
}

function parse(json) {
  try { const v = JSON.parse(json || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}

// Reads the event stream to the end. Tool calls are returned only from a complete reply.
async function readReply(res) {
  const blocks = [];
  let stop = '';
  let buffer = '';
  const decoder = new TextDecoder();
  const take = (frame) => {
    const line = frame.split('\n').find((l) => l.startsWith('data:'));
    if (!line) return;
    let ev;
    try { ev = JSON.parse(line.slice(5)); } catch { return; }
    if (ev.type === 'content_block_start') blocks[ev.index] = { ...ev.content_block, text: ev.content_block.text || '', json: '' };
    else if (ev.type === 'content_block_delta' && blocks[ev.index]) {
      if (ev.delta.type === 'text_delta') blocks[ev.index].text += ev.delta.text;
      if (ev.delta.type === 'input_json_delta') blocks[ev.index].json += ev.delta.partial_json;
    } else if (ev.type === 'message_delta') stop = (ev.delta && ev.delta.stop_reason) || stop;
    else if (ev.type === 'error') throw new CodemefError('The AI could not answer. Try again, or pick another model in Settings.', 500);
  };
  try {
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop();
      frames.forEach(take);
    }
  } catch (e) {
    if (e instanceof CodemefError || e.name === 'AbortError') throw e;
    throw new CodemefError('The connection to Codemef dropped. Try again.');
  }
  if (!stop) throw new CodemefError('The connection to Codemef dropped. Try again.');
  const message = { role: 'assistant', content: blocks.filter((b) => b && b.type === 'text').map((b) => b.text).join('') || null };
  const calls = blocks.filter((b) => b && b.type === 'tool_use').map((b) => ({ id: b.id, type: 'function', function: { name: b.name, arguments: b.json || '{}' } }));
  if (calls.length) message.tool_calls = calls;
  return message;
}

module.exports = { Codemef, CodemefError };
