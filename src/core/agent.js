'use strict';
const { parse, findApp } = require('./instant');
const { assess } = require('./safety');
const { TOOLS, SYSTEM, screenText } = require('./tools');

const MAX_TURNS = 40;
const SETTLE_MS = 180;

class Stopped extends Error { constructor() { super('Stopped.'); } }

// desktop: see src/desktop/windows.js. ai: { chat({messages, tools, signal}) }.
// approve(reason) resolves true or false. status(text) updates the bar.
class Agent {
  constructor({ desktop, ai, approve, status = () => {}, openUrl, openFolder, askAlways = false }) {
    Object.assign(this, { desktop, ai, approve, status, openUrl, openFolder, askAlways });
  }

  async run(request, signal) {
    this.signal = signal;
    const steps = parse(request, this.desktop.apps);
    if (steps) {
      let opened = null;
      for (const step of steps) {
        if (step.do === 'type' && opened) await this.typeInNewApp(step, opened);
        else await this.instant(step);
        opened = step.do === 'app' ? step.name : null;
      }
      return { text: 'Done.', instant: true };
    }
    return { text: await this.think(request), instant: false };
  }

  check() { if (this.signal && this.signal.aborted) throw new Stopped(); }

  sleep(ms) {
    return new Promise((resolve, reject) => {
      if (this.signal && this.signal.aborted) return reject(new Stopped());
      const stop = () => { clearTimeout(timer); reject(new Stopped()); };
      const timer = setTimeout(() => { if (this.signal) this.signal.removeEventListener('abort', stop); resolve(); }, ms);
      if (this.signal) this.signal.addEventListener('abort', stop, { once: true });
    });
  }

  async instant(step) {
    this.check();
    const d = this.desktop;
    switch (step.do) {
      case 'app': this.status(`Opening ${step.name}`); return this.openApp(step);
      case 'url': return this.visit(step.url, step.browser);
      case 'folder': return this.openFolder(step.folder);
      case 'window': return d.call('window', { action: step.action });
      case 'scroll': return d.call('scroll', { direction: step.direction, amount: step.amount });
      case 'key': return step.global ? d.call('key', { keys: step.keys }) : this.act(step);
      case 'type': return this.act(step);
    }
    throw new Error('Unknown step.');
  }

  // Opens an app and waits until its window is in front, so typing cannot land elsewhere.
  async openApp({ appId, name }) {
    const d = this.desktop;
    const before = new Set((await d.call('windows')).map((w) => w.hwnd));
    await d.call('launch', { appId });
    const key = name.toLowerCase();
    const matches = (w) => w.title.toLowerCase().includes(key) || w.process.toLowerCase() === key.replace(/\s/g, '');
    for (let i = 0; i < 80; i++) {
      await this.sleep(100);
      const windows = await d.call('windows');
      const fresh = windows.filter((w) => !before.has(w.hwnd));
      // A window that was already open counts only once the app has had time to make a new one.
      const win = fresh.find(matches) || (i >= 10 && (fresh[0] || windows.find(matches)));
      if (win) return d.call('focus', { hwnd: win.hwnd });
    }
    throw new Error(`${name} did not open in time.`);
  }

  // The browser the user is already using comes first, and the Windows default only if none is open.
  async visit(url, browser) {
    if (!(await this.desktop.call('openUrl', { url, browser }))) await this.openUrl(url);
  }

  // Waits for the app to be ready for text, keeps existing documents untouched,
  // and checks that the text arrived.
  async typeInNewApp(step, name) {
    const d = this.desktop;
    this.status(`Waiting for ${name}`);
    const field = () => d.call('focused').catch(() => ({}));
    const settle = async (ok) => {
      let last = null;
      for (let i = 0; i < 40; i++) {
        const f = await field();
        // Twice the same, so a window that is still loading its content does not count as ready.
        if (f.editable && ok(f) && last && last.length === f.length && last.pid === f.pid) return f;
        last = f.editable ? f : null;
        await this.sleep(200);
      }
      return null;
    };
    let ready = await settle(() => true);
    if (!ready) throw new Error(`${name} opened, but it has no text box ready to type in.`);
    if (ready.length > 0) {
      if (/^notepad(\+\+)?$/i.test(name)) {
        await this.act({ do: 'key', keys: 'ctrl+n' });
        ready = await settle((f) => f.length === 0);
        if (!ready) throw new Error(`${name} did not open a new page, so nothing was typed.`);
      } else if (!(await this.approve(`Add to the text already in ${name}`))) return;
    }
    this.status('Typing');
    await this.act(step);
    for (let i = 0; i < 10; i++) {
      await this.sleep(100);
      const f = await field();
      if (f.length > ready.length) return;
    }
    throw new Error(`${name} opened, but the text did not arrive.`);
  }

  // Every click, keystroke and typed character goes through here.
  async act(action) {
    this.check();
    const d = this.desktop;
    const win = await d.call('active');
    let target = '';
    if (action.do === 'click') target = (await d.call('info', { element: action.element })).name;
    if (action.do === 'clickAt') target = (await d.call('at', { x: action.x, y: action.y })).name;
    if (action.do === 'key') target = (await d.call('focused').catch(() => ({ name: '' }))).name;

    const reason = assess(action, { process: win.process, target, askAlways: this.askAlways });
    if (reason) {
      this.status('Waiting for you');
      if (!(await this.approve(reason))) { const e = new Error('The user declined this action.'); e.declined = true; throw e; }
      this.check();
    }

    const hwnd = win.hwnd;
    switch (action.do) {
      case 'click': return d.call('click', { hwnd, element: action.element, button: action.button, double: action.double });
      case 'clickAt': return d.call('clickAt', { hwnd, x: action.x, y: action.y, button: action.button, double: action.double });
      case 'key': return d.call('key', { hwnd, keys: action.keys });
      case 'type':
        if (action.element != null) await d.call('focusElement', { hwnd, element: action.element });
        // Small pieces, so Stop works partway and a window change is noticed.
        for (const part of action.text.match(/[\s\S]{1,60}/gu) || []) {
          this.check();
          await d.call('type', { hwnd, text: part });
        }
    }
  }

  async tool(name, a) {
    const d = this.desktop;
    switch (name) {
      case 'read_screen': return;
      case 'look': this.shot = await d.call('screenshot', { maxWidth: 1280 }); return;
      case 'open_app': {
        const app = findApp(String(a.name), d.apps);
        if (!app) throw new Error(`No installed app matches "${a.name}".`);
        return this.openApp(app);
      }
      case 'open_url': {
        const url = new URL(String(a.url));
        if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Only http and https addresses can be opened.');
        await this.visit(url.href, a.browser);
        return this.sleep(1200);
      }
      case 'switch_window': {
        const q = String(a.title).toLowerCase();
        const win = (await d.call('windows')).find((w) => w.title.toLowerCase().includes(q) || w.process.toLowerCase().includes(q));
        if (!win) throw new Error(`No open window matches "${a.title}".`);
        return d.call('focus', { hwnd: win.hwnd });
      }
      case 'click': return this.act({ do: 'click', element: a.element, button: a.button, double: a.double });
      case 'click_at': {
        const s = this.seen;
        if (!s) throw new Error('Take a screenshot with look first.');
        if (!(a.x >= 0 && a.y >= 0 && a.x < s.width && a.y < s.height)) throw new Error('That point is outside the screenshot.');
        return this.act({
          do: 'clickAt', button: a.button, double: a.double,
          x: Math.round(s.originX + ((a.x + 0.5) * s.screenWidth) / s.width),
          y: Math.round(s.originY + ((a.y + 0.5) * s.screenHeight) / s.height),
        });
      }
      case 'type_text': return this.act({ do: 'type', text: String(a.text), element: a.element });
      case 'press_key': return this.act({ do: 'key', keys: String(a.keys) });
      case 'scroll': return d.call('scroll', { direction: a.direction, amount: a.amount });
      case 'wait': return this.sleep(Math.min(10, Math.max(0, Number(a.seconds) || 0)) * 1000);
    }
    throw new Error(`Unknown tool ${name}.`);
  }

  async think(request) {
    this.seen = null;
    const first = screenText(await this.desktop.call('snapshot'));
    const messages = [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: `${request}\n\n<screen>\n${first}\n</screen>` },
    ];
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      this.check();
      this.status('Thinking');
      const reply = await this.ai.chat({ messages, tools: TOOLS, signal: this.signal });
      messages.push(reply);
      const calls = reply.tool_calls || [];
      if (!calls.length) return reply.content || 'Done.';

      this.shot = null;
      let failed = null;
      const results = [];
      for (const call of calls) {
        let content = 'ok';
        if (failed) content = 'Skipped, because an earlier step failed.';
        else {
          try {
            this.check();
            this.status(label(call.function.name));
            await this.tool(call.function.name, JSON.parse(call.function.arguments || '{}'));
          } catch (e) {
            if (e instanceof Stopped || (this.signal && this.signal.aborted)) throw new Stopped();
            failed = e;
            content = `Error: ${e.message}`;
          }
        }
        results.push({ role: 'tool', tool_call_id: call.id, content });
      }
      await this.sleep(SETTLE_MS);
      const screen = screenText(await this.desktop.call('snapshot'));
      results[results.length - 1].content += `\n\n<screen>\n${screen}\n</screen>`;
      messages.push(...results);
      if (this.shot) {
        this.seen = this.shot;
        messages.push({ role: 'user', content: [
          { type: 'text', text: `Screenshot, ${this.shot.width} by ${this.shot.height} pixels.` },
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${this.shot.data}` } },
        ] });
      }
    }
    return 'I stopped after 40 steps without finishing. Try a smaller request.';
  }
}

function label(name) {
  return { read_screen: 'Reading the screen', look: 'Looking', open_app: 'Opening an app', open_url: 'Opening a page', click: 'Clicking', click_at: 'Clicking',
    type_text: 'Typing', press_key: 'Pressing a key', scroll: 'Scrolling', wait: 'Waiting', switch_window: 'Switching window' }[name] || 'Working';
}

module.exports = { Agent, Stopped };
