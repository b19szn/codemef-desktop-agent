'use strict';
// The Codemef account client. Endpoints are described in docs/server-api.md.

class CodemefError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

class Codemef {
  constructor({ baseUrl, token = null, fetch: f = globalThis.fetch }) {
    this.base = new URL('/api/desktop/', baseUrl);
    this.token = token;
    this.model = null;
    this.fetch = f;
  }

  async request(method, path, { body, signal } = {}) {
    const headers = { Accept: 'application/json' };
    if (body) headers['Content-Type'] = 'application/json';
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    let res;
    try {
      res = await this.fetch(new URL(path, this.base), { method, headers, body: body && JSON.stringify(body), signal, redirect: 'error' });
    } catch (e) {
      if (signal && signal.aborted) throw e;
      throw new CodemefError('Could not reach Codemef. Check your internet connection.', 0);
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const code = data && typeof data.error === 'string' ? data.error : '';
      const text = {
        401: 'Please sign in to Codemef again.',
        402: 'Your Codemef credits have run out. Top up at codemef.com/pricing.',
        403: 'Your Codemef plan does not include this.',
        404: 'Codemef has not switched on desktop access yet.',
        429: 'Codemef is busy. Try again in a moment.',
      }[res.status] || `Codemef returned an error (${res.status}).`;
      const err = new CodemefError(text, res.status);
      err.code = code;
      throw err;
    }
    if (!data) throw new CodemefError('Codemef sent a reply this app could not read.', res.status);
    return data;
  }

  // Browser sign-in. onCode({ code, url }) shows the code and opens the page.
  async signIn({ onCode, signal, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
    const d = await this.request('POST', 'device', { body: { client: 'codemef-desktop-agent' }, signal });
    const url = new URL(d.verification_url, this.base);
    if (url.origin !== this.base.origin) throw new CodemefError('The sign-in page was not on Codemef.', 0);
    onCode({ code: d.user_code, url: url.href });
    let interval = Math.max(1, d.interval || 3);
    const end = Date.now() + (d.expires_in || 600) * 1000;
    while (Date.now() < end) {
      await wait(interval * 1000);
      if (signal && signal.aborted) throw new CodemefError('Sign-in cancelled.', 0);
      try {
        const t = await this.request('POST', 'token', { body: { device_code: d.device_code }, signal });
        this.token = t.access_token;
        return t.user;
      } catch (e) {
        if (e.code === 'authorization_pending') continue;
        if (e.code === 'slow_down') { interval += 2; continue; }
        if (e.code === 'access_denied') throw new CodemefError('Sign-in was declined.', 0);
        if (e.code === 'expired_token') break;
        throw e;
      }
    }
    throw new CodemefError('The sign-in code expired. Try again.', 0);
  }

  me() { return this.request('GET', 'me'); }
  async models() { return (await this.request('GET', 'v1/models')).data; }

  async signOut() {
    try { await this.request('POST', 'logout'); } finally { this.token = null; }
  }

  async chat({ messages, tools, signal }) {
    if (!this.token) throw new CodemefError('Sign in to Codemef first.', 401);
    const body = { messages, tools };
    if (this.model) body.model = this.model;
    const data = await this.request('POST', 'v1/chat/completions', { body, signal });
    const message = data.choices && data.choices[0] && data.choices[0].message;
    if (!message) throw new CodemefError('Codemef sent an empty reply.', 0);
    return message;
  }
}

module.exports = { Codemef, CodemefError };
