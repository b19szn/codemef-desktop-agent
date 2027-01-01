'use strict';
const { parse, findApp, siteOf, searchUrl } = require('./instant');
const { findWindows, findQuestion, pickOption, BROWSER } = require('./close');
const { assess } = require('./safety');
const { TOOLS, SYSTEM, screenText } = require('./tools');

const MAX_TURNS = 40;
const SETTLE_MS = 180;

const BROWSER_APP = /\b(chrome|edge|firefox|brave|opera|vivaldi|avast)\b/i;
const picker = (w) => !!w && BROWSER.test(w.process) && !/^firefox$/i.test(w.process) && !w.title.includes(' - ');
const PICK = 'The browser is asking which profile to use. Choose one first.';
const RECENT_MS = 10 * 60 * 1000;
const appName = (w) => w.title.split(/ [-\u2013\u2014] /).pop().trim() || w.process;

class Stopped extends Error { constructor() { super('Stopped.'); } }

// desktop: see src/desktop/windows.js. ai: { chat({messages, tools, signal}) }.
// context is kept by the caller between requests, so each one can build on the last.
// approve(reason) resolves true or false. status(text) updates the bar.
class Agent {
  constructor({ desktop, ai, approve, status = () => {}, openUrl, openFolder, askAlways = false, context = {} }) {
    Object.assign(this, { context, desktop, ai, approve, status, openUrl, openFolder, askAlways });
  }

  async run(request, signal) {
    this.signal = signal;
    this.request = request;
    this.note = '';
    // An app was asking something, such as whether to save. Is this the answer?
    const { asking } = this.context;
    if (asking) {
      const option = Date.now() - asking.at < RECENT_MS && pickOption(request, asking.options);
      if (option) { await this.answer(option); return this.finish(request); }
      this.context.asking = null;
    }
    const steps = parse(request, this.desktop.apps);
    if (steps) {
      let opened = null;
      for (const step of steps) {
        // "search Dhaka" right after opening, say, Spotify is about Spotify. The AI can work that out.
        if (step.do === 'search' && !(await this.searchOnWeb(step))) return { text: await this.remember(request, this.think(request)), instant: false };
        if (step.do === 'window' && !(await this.namedWindow(step))) return { text: await this.remember(request, this.think(request)), instant: false };
        if (step.do === 'type' && opened) await this.typeInNewApp(step, opened);
        else if (step.do !== 'search' && step.do !== 'window') await this.instant(step);
        opened = step.do === 'app' ? step.name : null;
        if (step.do === 'app') { this.context.window = await this.desktop.call('active'); this.context.at = Date.now(); }
      }
      return this.finish(request);
    }
    return { text: await this.remember(request, this.think(request)), instant: false };
  }

  async finish(request) {
    const noProfile = picker(await this.desktop.call('active'));
    const text = await this.remember(request, noProfile ? PICK : this.note || 'Done.');
    const { asking } = this.context;
    return { text, instant: !noProfile, note: !!this.note, choices: asking ? asking.options.map((o) => o.name) : [] };
  }

  // Records what was asked, how it ended and which window it ended in.
  async remember(request, result) {
    const text = await result;
    const win = await this.desktop.call('active').catch(() => null);
    const c = this.context;
    c.history = [...(c.history || []), { request, result: text, window: win ? win.title : '' }].slice(-6);
    if (win) c.window = win;
    c.at = Date.now();
    return text;
  }

  // The window the last request ended in, if that was recent and it is still open.
  async previous() {
    const c = this.context;
    if (!c.window || Date.now() - c.at > RECENT_MS) return null;
    return (await this.desktop.call('windows')).find((w) => w.hwnd === c.window.hwnd) || null;
  }

  // Does the search unless it belongs to an app the last request opened. Returns false in that case.
  async searchOnWeb({ query, site, browser }) {
    const last = await this.previous();
    if (last && !BROWSER.test(last.process) && !site && !browser) return false;
    const win = await this.desktop.call('browserWindow', { browser, hwnd: last ? last.hwnd : 0 });
    // Already on YouTube, for example: search there.
    await this.visit(searchUrl(site || (win && siteOf(win.title)) || 'google', query), browser);
    return true;
  }

  // Closes, minimizes or maximizes an app by name, or the window in front when no name is given.
  // Of several windows, the one used last comes first. Returns false when the name fits nothing.
  async namedWindow({ action, name, all, discard }) {
    const d = this.desktop;
    const windows = await d.call('windows');
    const tab = action === 'closeTab';
    let found;
    if (name) {
      found = findWindows(windows, name, { guess: false });
      if (!found.length) {
        const app = findApp(name, d.apps);
        if (app && findWindows([{ title: app.name, process: '' }], name, { guess: false }).length) throw new Error(`${app.name} is not open.`);
        found = findWindows(windows, name);
      }
    } else {
      const active = await d.call('active');
      found = windows.filter((w) => w.hwnd === active.hwnd);
      if (!found.length) throw new Error('No window is open.');
    }
    if (!found.length) return false;
    const last = await this.previous();
    const one = found.find((w) => last && w.hwnd === last.hwnd) || found.find((w) => !w.minimized) || found[0];
    if (tab) {
      // Only apps known to have tabs. Elsewhere this shortcut can close more than a tab.
      if (!BROWSER.test(one.process) && !/^notepad$/i.test(one.process)) return false;
      await d.call('focus', { hwnd: one.hwnd });
      await d.call('key', { hwnd: one.hwnd, keys: 'ctrl+w' });
      await this.sleep(500);
      await this.askedBeforeClosing(one, []);
      return true;
    }
    if (action === 'close') await this.closeAll(all ? found : [one], discard);
    else for (const w of all ? found : [one]) { this.check(); await d.call('window', { hwnd: w.hwnd, action }); }
    return true;
  }

  // Closing is the same as pressing the window's X, so an app with unsaved work still asks.
  // Its question goes to the user, and the rest of the windows wait for the answer.
  async closeAll(list, discard) {
    const d = this.desktop;
    for (let n = 0; n < list.length; n++) {
      this.check();
      this.status('Closing');
      await d.call('window', { hwnd: list[n].hwnd, action: 'close' });
      if (await this.waitClosed(list[n], list.slice(n + 1), discard)) continue;
      if (!discard || !this.context.asking) return;
      const answer = this.context.asking.options.find((o) => o.kind === 'no');
      if (!answer) return;
      if (!(await this.answer(answer, false))) return;
    }
  }

  // True once the window is gone. Otherwise leaves the app's question, or a note, for the user.
  async waitClosed(win, rest, discard) {
    const d = this.desktop;
    const open = async () => (await d.call('windows')).some((w) => w.hwnd === win.hwnd);
    for (let i = 0; i < 25; i++) {
      await this.sleep(100);
      if (!(await open())) return true;
      if (i >= 3 && i % 3 === 0 && (await this.askedBeforeClosing(win, rest, discard))) return false;
    }
    this.note = `${appName(win)} did not close. It may be busy or waiting for something in its window.`;
    return false;
  }

  // Is the app asking something? Puts the question in the bar and remembers how to answer it.
  async askedBeforeClosing(win, rest, discard) {
    const d = this.desktop;
    await d.call('focus', { hwnd: win.hwnd }).catch(() => {}); // refused while its own dialog is in front
    const front = await d.call('active');
    if (front.hwnd !== win.hwnd && front.process !== win.process) return false;
    const question = findQuestion(await d.call('snapshot'));
    if (!question) return false;
    this.context.asking = { win, rest, discard, front: front.hwnd, at: Date.now(), options: question.options };
    this.note = question.text || (/^save as/i.test(front.title)
      ? `${appName(win)} needs a name and a place for the file. Set them in its window, then save.`
      : `${appName(win)} is asking before it closes.`);
    return true;
  }

  // Presses the button the user chose. Returns true once the window is gone.
  async answer(option, more = true) {
    const d = this.desktop;
    const { win, rest, front, discard } = this.context.asking;
    this.context.asking = null;
    this.note = '';
    await d.call('focus', { hwnd: front });
    // Ids change with every look, so find the button again.
    const now = findQuestion(await d.call('snapshot'));
    const button = now && now.options.find((o) => o.name === option.name);
    if (!button) throw new Error('That question is no longer on the screen.');
    await d.call('click', { hwnd: front, element: button.element });
    if (option.kind === 'cancel' || /^(no|stay)$/i.test(option.name)) { await this.sleep(300); return !(await d.call('windows')).some((w) => w.hwnd === win.hwnd); }
    const closed = await this.waitClosed(win, rest, discard);
    if (closed && more && rest.length) await this.closeAll(rest, discard);
    return closed;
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
      case 'scroll': return d.call('scroll', { direction: step.direction, amount: step.amount });
      case 'key': return step.global ? d.call('key', { keys: step.keys }) : this.act(step);
      case 'type': await this.act(step); return this.confirmTyped(step.text);
    }
    throw new Error('Unknown step.');
  }

  // Shows what was typed, so a misheard word is easy to spot.
  async confirmTyped(text) {
    await this.sleep(150);
    const exact = await this.desktop.call('holds', { text }).catch(() => null);
    this.note = exact === false ? 'Typed, but the app shows something different. Please check the text.' : `Typed: ${text}`;
  }

  // Opens an app and waits until its window is in front, so typing cannot land elsewhere.
  async openApp({ appId, name }) {
    const d = this.desktop;
    // Starting a browser again can bring up its profile picker, so go to the window already open.
    const browser = BROWSER_APP.exec(name);
    const open = browser && (await d.call('browserWindow', { browser: browser[1].toLowerCase() }));
    if (open) return d.call('focus', { hwnd: open.hwnd });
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

  // Uses the browser window from the last request, or else the one used most recently.
  // The Windows default is only for when no browser is open.
  async visit(url, browser) {
    const d = this.desktop;
    const last = await this.previous();
    const win = await d.call('browserWindow', { browser, hwnd: last ? last.hwnd : 0 });
    if (win && (await this.visitIn(win, url))) return;
    if (!win && !browser && picker(last)) throw new Error(PICK);
    if (!(await d.call('openUrl', { url, browser }))) await this.openUrl(url);
    await this.sleep(800);
  }

  // Opens the page in a new tab of exactly this window. With several profiles or windows,
  // starting the browser with an address could pick a different one.
  async visitIn(win, url) {
    const d = this.desktop;
    const { hwnd } = win;
    await d.call('focus', { hwnd });
    const blank = /^new tab\b/i.test(win.title);
    await d.call('key', { hwnd, keys: blank ? 'ctrl+l' : 'ctrl+t' });
    let ready = false;
    for (let i = 0; i < 15 && !ready; i++) {
      await this.sleep(80);
      const f = await d.call('focused').catch(() => ({}));
      ready = f.editable && f.role === 'edit' && (blank || f.length === 0);
    }
    if (!ready) return false; // such as the profile picker, which has no address bar
    for (const part of url.match(/[\s\S]{1,60}/gu)) { this.check(); await d.call('type', { hwnd, text: part, fast: true }); }
    // Remove anything the address bar completed by itself, then go.
    await d.call('key', { hwnd, keys: 'delete' });
    const before = (await d.call('active')).title;
    await d.call('key', { hwnd, keys: 'enter' });
    for (let i = 0; i < 25; i++) {
      await this.sleep(120);
      const now = await d.call('active');
      if (now.hwnd === hwnd && now.title !== before && !/^(new tab|untitled)\b/i.test(now.title)) break;
    }
    return true;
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
      if (f.length > ready.length) return this.confirmTyped(step.text);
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
      case 'close_window': {
        const q = String(a.title);
        const open = await d.call('windows');
        const win = open.find((w) => w.title === q) || findWindows(open, q)[0] || open.find((w) => w.title.toLowerCase().includes(q.toLowerCase()));
        if (!win) throw new Error(`No open window matches "${q}".`);
        // No question when the user's own words asked for it.
        if (this.askAlways || !/\b(close|quit|exit)\b/i.test(this.request)) {
          this.status('Waiting for you');
          if (!(await this.approve(`Close "${win.title}"`))) { const e = new Error('The user declined this action.'); e.declined = true; throw e; }
        }
        await this.closeAll([win]);
        this.context.asking = null; // the AI sees the question on the screen itself
        if (this.note) { const e = new Error(this.note); this.note = ''; throw e; }
        return;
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

  earlier() {
    const { history = [], at = 0 } = this.context;
    if (!history.length || Date.now() - at > RECENT_MS) return '';
    const lines = history.map((h) => `- "${h.request}" ended in window "${h.window}": ${h.result}`);
    return `<earlier>\nOldest first:\n${lines.join('\n')}\n</earlier>\n\nNew request: `;
  }

  async think(request) {
    this.seen = null;
    const first = screenText(await this.desktop.call('snapshot'));
    const messages = [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: `${this.earlier()}${request}\n\n<screen>\n${first}\n</screen>` },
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
  return { read_screen: 'Reading the screen', look: 'Looking', open_app: 'Opening an app', open_url: 'Opening a page', close_window: 'Closing a window', click: 'Clicking', click_at: 'Clicking',
    type_text: 'Typing', press_key: 'Pressing a key', scroll: 'Scrolling', wait: 'Waiting', switch_window: 'Switching window' }[name] || 'Working';
}

module.exports = { Agent, Stopped };
