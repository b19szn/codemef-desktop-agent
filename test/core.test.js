'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parse, siteOf, searchUrl } = require('../src/core/instant');
const { findWindows } = require('../src/core/close');
const { assess } = require('../src/core/safety');
const { Agent, Stopped } = require('../src/core/agent');
const { Codemef } = require('../src/core/codemef');
const { createMock, KEY } = require('../scripts/mock-server');

const apps = [{ name: 'Notepad', appId: 'np' }, { name: 'Notepad++', appId: 'npp' }, { name: 'Google Chrome', appId: 'gc' }, { name: 'WhatsApp', appId: 'wa' }];

test('instant: plain commands need no AI', () => {
  assert.deepEqual(parse('open notepad', apps), [{ do: 'app', appId: 'np', name: 'Notepad' }]);
  assert.equal(parse('Open Notepad++', apps)[0].appId, 'npp');
  assert.equal(parse('please open chrome.', apps)[0].appId, 'gc');
  assert.deepEqual(parse('open downloads', apps), [{ do: 'folder', folder: 'downloads' }]);
  assert.equal(parse('go to github.com/codemef', apps)[0].url, 'https://github.com/codemef');
  assert.deepEqual(parse('search for cats & dogs', apps), [{ do: 'search', query: 'cats & dogs' }]);
  assert.equal(searchUrl('google', 'cats & dogs'), 'https://www.google.com/search?q=cats%20%26%20dogs');
  for (const s of ['search in Google where is Dhaka', 'search on google for where is Dhaka', 'search where is Dhaka in Google', 'Google where is Dhaka?'])
    assert.deepEqual(parse(s, apps), [{ do: 'search', query: 'where is Dhaka', site: 'google' }], s);
  assert.deepEqual(parse('search on YouTube for cats', apps), [{ do: 'search', query: 'cats', site: 'youtube' }]);
  assert.equal(parse('search in my documents for the lease', apps), null);
  assert.deepEqual(parse('press ctrl + s', apps), [{ do: 'key', keys: 'ctrl+s' }]);
});

test('instant: chains, and "and" inside typed text', () => {
  assert.deepEqual(parse('open notepad and type salt and pepper', apps), [{ do: 'app', appId: 'np', name: 'Notepad' }, { do: 'type', text: 'salt and pepper' }]);
  assert.equal(parse('open whatsapp then scroll down', apps).length, 2);
});

test('instant: anything unclear goes to the AI', () => {
  for (const s of ['open the second email', 'write an email to Sam', 'open notepad and find my notes', 'book a flight', '', 'open file.exe and run it']) assert.equal(parse(s, apps), null, s);
});

test('instant: a named browser is used, and is not searched for', () => {
  for (const s of ['search where is Bangladesh in Chrome', 'search in Google Chrome where is Bangladesh', 'search on chrome for where is Bangladesh', 'search where is Bangladesh using the chrome browser'])
    assert.deepEqual(parse(s, apps), [{ do: 'search', query: 'where is Bangladesh', browser: 'chrome' }], s);
  assert.deepEqual(parse('open github.com in edge', apps), [{ do: 'url', url: 'https://github.com', browser: 'edge' }]);
  assert.deepEqual(parse('search where is Bangladesh', apps), [{ do: 'search', query: 'where is Bangladesh' }]);
  assert.equal(parse('search how to knit in winter', apps)[0].browser, undefined);
  assert.equal(parse('open chrome and search where is Bangladesh', apps).length, 2);
});

// A browser window that is in front, on the given page.
function browserDesktop(title, process = 'chrome') {
  const win = { hwnd: 9, title, process };
  let bar = 0;
  const d = fakeDesktop({
    windows: () => [win], active: () => win, browserWindow: ({ hwnd }) => (/chrome|msedge/.test(win.process) ? { ...win, asked: hwnd } : null),
    focused: () => ({ editable: true, role: 'edit', length: bar, pid: 1 }), type: ({ text }) => { bar += text.length; return true; },
    key: ({ keys }) => { if (keys === 'ctrl+t') bar = 0; if (keys === 'enter') win.title = 'Loaded - Google Chrome'; return true; },
    openUrl: () => '',
  });
  d.typed = () => d.did('type').map((x) => x.text).join('');
  return d;
}
const recent = (title, process) => ({ window: { hwnd: 9, title, process }, at: Date.now(), history: [{ request: 'open it', result: 'Done.', window: title }] });

test('context: a search goes to the window the last request opened, in a new tab', async () => {
  const d = browserDesktop('Google - Google Chrome');
  const r = await new Agent({ desktop: d, ai: {}, context: recent('Google - Google Chrome', 'chrome') }).run('search dhaka');
  assert.equal(r.instant, true);
  assert.equal(d.typed(), 'https://www.google.com/search?q=dhaka');
  assert.equal(d.did('browserWindow')[0].hwnd, 9);
  assert.ok(d.did('type').every((x) => x.hwnd === 9));
  assert.deepEqual(d.did('key').map((k) => k.keys), ['ctrl+t', 'delete', 'enter']);
  assert.equal(d.did('openUrl').length, 0);
});

test('context: with only the profile picker open, it asks instead of using another browser', async () => {
  const d = browserDesktop('Google Chrome');
  const call = d.call;
  d.call = (cmd, a) => (cmd === 'browserWindow' ? Promise.resolve(null) : call(cmd, a));
  await assert.rejects(new Agent({ desktop: d, ai: {}, openUrl: () => assert.fail(), context: recent('Google Chrome', 'chrome') }).run('search dhaka'), /which profile/);
  assert.equal(d.did('openUrl').length, 0);
});

test('context: opening a browser that is already open goes to its window', async () => {
  const d = browserDesktop('News - Google Chrome');
  await new Agent({ desktop: d, ai: {} }).run('open chrome');
  assert.equal(d.did('launch').length, 0);
  assert.equal(d.did('focus')[0].hwnd, 9);
});

test('context: on YouTube, search means YouTube, unless another place is named', async () => {
  const go = async (say) => { const d = browserDesktop('Home - YouTube - Google Chrome'); await new Agent({ desktop: d, ai: {}, context: {} }).run(say); return d.typed(); };
  assert.match(await go('search dhaka'), /^https:\/\/www\.youtube\.com\/results\?search_query=dhaka$/);
  assert.match(await go('google dhaka'), /^https:\/\/www\.google\.com/);
  assert.equal(siteOf('youtube - Google Search - Google Chrome'), 'google');
  assert.equal(siteOf('YouTube - Google Chrome'), 'youtube');
});

test('context: a search after opening another app goes to the AI, with what happened before', async () => {
  const d = browserDesktop('Spotify Premium', 'Spotify');
  const ai = script('Searched in Spotify.');
  const context = recent('Spotify Premium', 'Spotify');
  const r = await new Agent({ desktop: d, ai, context }).run('search arijit singh');
  assert.equal(r.text, 'Searched in Spotify.');
  assert.match(ai.seen[0][1].content, /<earlier>[\s\S]*Spotify Premium[\s\S]*New request: search arijit singh/);
  assert.equal(context.history.at(-1).request, 'search arijit singh');
});

test('context: old or closed windows are forgotten, and the default browser is the last resort', async () => {
  const used = [];
  const old = { ...recent('Spotify', 'Spotify'), at: Date.now() - 3600e3 };
  await new Agent({ desktop: browserDesktop('Spotify', 'Spotify'), ai: {}, openUrl: (u) => used.push(u), context: old }).run('search dhaka');
  assert.deepEqual(used, ['https://www.google.com/search?q=dhaka']);
});

const pad = (hwnd, title, process = 'Notepad', minimized = false) => ({ hwnd, title, process, minimized });
function windowsDesktop(list, stuck = false) {
  let open = [...list];
  const d = fakeDesktop({ windows: () => open, active: () => open[0], window: ({ hwnd, action }) => { if (action === 'close' && !stuck) open = open.filter((w) => w.hwnd !== hwnd); return true; } });
  d.apps = apps;
  return d;
}

test('windows: "close notepad" closes only Notepad, the last used one, with no question', async () => {
  const list = [pad(1, 'notepad tips - Google Chrome', 'chrome'), pad(2, 'a.txt - Notepad'), pad(3, 'b.txt - Notepad'), pad(4, 'x - Notepad++', 'notepad++')];
  const go = async (say, context = {}) => {
    const d = windowsDesktop(list);
    const r = await new Agent({ desktop: d, ai: {}, approve: () => assert.fail('asked'), context }).run(say);
    assert.equal(r.instant, true);
    return d.did('window').map((w) => `${w.action} ${w.hwnd}`);
  };
  assert.deepEqual(await go('Close Notepad.'), ['close 2']);
  assert.deepEqual(await go('close the notepad', { window: list[2], at: Date.now() }), ['close 3']);
  assert.deepEqual(await go('close all notepad windows'), ['close 2', 'close 3']);
  assert.deepEqual(await go('quit google chrome'), ['close 1']);
  assert.deepEqual(await go('minimize notepad++'), ['minimize 4']);
});

test('windows: not open, unsaved work, and names that are not apps', async () => {
  const chrome = pad(1, 'News - Google Chrome', 'chrome');
  await assert.rejects(new Agent({ desktop: windowsDesktop([chrome]), ai: {} }).run('close notepad'), /Notepad is not open/);
  const r = await new Agent({ desktop: windowsDesktop([pad(2, 'a - Notepad')], true), ai: {} }).run('close notepad');
  assert.match(r.text, /did not close/);
  assert.equal(r.note, true);
  const ai = await new Agent({ desktop: windowsDesktop([chrome]), ai: script('Closed it.') }).run('close the popup about cookies');
  assert.equal(ai.text, 'Closed it.');
});

test('windows: the ways people say it', () => {
  for (const s of ['close the notepad', 'Close this notepad.', 'close notepad please', 'okay, now close the notepad', 'can you please close that notepad window', 'close down notepad', 'quit notepad', 'close the notepad file'])
    assert.deepEqual(parse(s, apps), [{ do: 'window', action: 'close', name: 'notepad', all: false }], s);
  for (const s of ['close it', 'close this', 'close the app', 'close this window', 'close the current window', 'close']) assert.equal(parse(s, apps)[0].name, '', s);
  assert.equal(parse('close notepad without saving', apps)[0].discard, true);
  assert.equal(parse("close notepad and don't save", apps)[0].discard, true);
  assert.deepEqual(parse('close the chrome tab', apps), [{ do: 'window', action: 'closeTab', name: 'chrome', all: false }]);
  assert.equal(parse('close all windows', apps), null);
});

test('windows: names find the right program, even misheard', () => {
  const all = [pad(1, 'Report - Word', 'WINWORD'), pad(2, 'D: - File Explorer', 'explorer'), pad(3, 'News - Microsoft\u200b Edge', 'msedge'), pad(4, 'x - Notepad'), pad(5, 'Calculator', 'ApplicationFrameHost'), pad(6, 'word games - Google Chrome', 'chrome'), pad(7, 'Spotify Premium', 'Spotify')];
  const is = (name, ...want) => assert.deepEqual(findWindows(all, name).map((w) => w.hwnd), want, name);
  is('word', 1); is('microsoft word', 1); is('file explorer', 2); is('edge', 3); is('microsoft edge', 3); is('note pad', 4); is('not pad', 4);
  is('calculater', 5); is('the browser'.slice(4), 3, 6); is('chrome', 6); is('spotify', 7); is('photoshop'); is('cookies');
});

// Notepad with unsaved text: closing it raises a question with three buttons.
function unsavedDesktop(list) {
  let open = [...list], asking = null;
  const button = (id, name) => ({ id, role: 'button', name });
  const d = fakeDesktop({
    windows: () => open, active: () => open.find((w) => w === asking) || open[0],
    window: ({ hwnd }) => { const w = open.find((x) => x.hwnd === hwnd); if (w.title.startsWith('*')) asking = w; else open = open.filter((x) => x !== w); return true; },
    snapshot: () => ({ title: '', process: 'Notepad', elements: asking ? [{ id: 1, role: 'text', name: `Save changes to ${asking.hwnd}?` }, button(2, 'Save'), button(3, 'Don\u2019t save'), button(4, 'Cancel')] : [button(9, 'Save')] }),
    click: ({ element }) => { if (element !== 4) open = open.filter((w) => w !== asking); asking = null; return true; },
  });
  d.apps = apps;
  d.open = () => open.map((w) => w.hwnd);
  return d;
}

test('windows: unsaved work is asked about, and the answer is carried out', async () => {
  for (const [say, left, clicked] of [["don't save", [], 3], ['Save it.', [], 2], ['cancel', [2], 4], ['Don\u2019t save', [], 3]]) {
    const d = unsavedDesktop([pad(2, '*a - Notepad')]);
    const context = {};
    const run = (x) => new Agent({ desktop: d, ai: {}, approve: () => assert.fail('asked twice'), context }).run(x);
    const r = await run('close the notepad');
    assert.equal(r.text, 'Save changes to 2?');
    assert.equal(r.choices.length, 3);
    assert.deepEqual(d.open(), [2]);
    const after = await run(say);
    assert.deepEqual(d.open(), left, say);
    assert.equal(d.did('click')[0].element, clicked);
    assert.deepEqual(after.choices, []);
    assert.equal(context.asking, null);
  }
});

test('windows: nothing is discarded unless the user said so, and a list carries on after each answer', async () => {
  const list = [pad(2, '*a - Notepad'), pad(3, 'b - Notepad'), pad(4, '*c - Notepad')];
  let d = unsavedDesktop(list);
  const context = {};
  const run = (x) => new Agent({ desktop: d, ai: script('ok'), context }).run(x);
  await run('close all notepad windows');
  assert.deepEqual(d.open(), [2, 3, 4]);
  assert.equal((await run("don't save")).text, 'Save changes to 4?');
  assert.deepEqual(d.open(), [4]);
  await run('what time is it');
  assert.equal(context.asking, null);
  assert.deepEqual(d.open(), [4]);

  d = unsavedDesktop(list);
  await run('close all notepad windows without saving');
  assert.deepEqual(d.open(), []);
});

test('windows: the AI may close a window unasked only if the user said so', async () => {
  const go = async (say) => {
    let asked = 0;
    const d = windowsDesktop([pad(2, 'a - Notepad')]);
    const ai = script([{ id: '1', function: { name: 'close_window', arguments: '{"title":"Notepad"}' } }], 'ok');
    await new Agent({ desktop: d, ai, approve: async () => { asked++; return false; } }).run(say);
    return [asked, d.did('window').length];
  };
  assert.deepEqual(await go('please now close that text thing'), [0, 1]);
  assert.deepEqual(await go('tidy up my screen'), [1, 0]);
});

test('typing: says what was typed, and when the app shows something else', async () => {
  const go = async (holds) => (await new Agent({ desktop: fakeDesktop({ holds: () => holds }), ai: {} }).run('type my name is Shejar')).text;
  assert.equal(await go(true), 'Typed: my name is Shejar');
  assert.match(await go(false), /something different/);
});

test('safety: risky actions are held, ordinary ones are not', () => {
  assert.ok(assess({ do: 'click' }, { target: 'Send now' }));
  assert.ok(assess({ do: 'click' }, { target: "Don't save" }));
  assert.ok(assess({ do: 'clickAt' }, { target: '' }));
  assert.ok(assess({ do: 'type', text: 'dir' }, { process: 'WindowsTerminal' }));
  assert.ok(assess({ do: 'key', keys: 'Enter' }, { process: 'WhatsApp.Root' }));
  assert.ok(assess({ do: 'key', keys: 'enter' }, { process: 'chrome', target: 'Pay' }));
  assert.ok(assess({ do: 'type', text: 'hi\n' }, { process: 'slack' }));
  assert.equal(assess({ do: 'click' }, { target: 'Sender name' }), null);
  assert.equal(assess({ do: 'type', text: 'hi' }, { process: 'notepad' }), null);
  assert.ok(assess({ do: 'type', text: 'hi' }, { process: 'notepad', askAlways: true }));
});

function fakeDesktop(over = {}) {
  const log = [];
  let length = over.length || 0;
  let opened = false;
  return {
    apps, log,
    async call(cmd, args = {}) {
      log.push([cmd, args]);
      if (typeof over[cmd] === 'function') return over[cmd](args);
      switch (cmd) {
        case 'launch': opened = true; return true;
        case 'windows': return opened ? [{ hwnd: 7, title: 'Untitled - Notepad', process: 'notepad' }] : [];
        case 'active': return { hwnd: 7, title: 'Untitled - Notepad', process: 'notepad' };
        case 'info': return { name: args.element === 2 ? 'Delete all' : 'File' };
        case 'focused': return { name: '', editable: true, pid: 1, length };
        case 'type': length += args.text.length; return true;
        case 'key': if (args.keys === 'ctrl+n') length = 0; return true;
        case 'screenshot': return { data: 'AAAA', width: 1280, height: 720, originX: -2560, originY: 0, screenWidth: 2560, screenHeight: 1440 };
        case 'snapshot': return { title: 'Untitled - Notepad', process: 'notepad', elements: [{ id: 1, role: 'button', name: 'File' }] };
      }
      return true;
    },
    did: (cmd) => log.filter((l) => l[0] === cmd).map((l) => l[1]),
  };
}
const call = (name, args, id = name) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const script = (...turns) => { const seen = []; return { seen, chat: async ({ messages }) => { seen.push(structuredClone(messages)); const t = turns.shift(); return typeof t === 'string' ? { role: 'assistant', content: t } : { role: 'assistant', content: null, tool_calls: t }; } }; };

test('agent: instant request never calls the AI and types only once the app is in front', async () => {
  const desktop = fakeDesktop();
  const agent = new Agent({ desktop, ai: { chat: () => assert.fail('AI was called') }, approve: () => assert.fail() });
  assert.equal((await agent.run('open notepad and type hello')).instant, true);
  const order = desktop.log.map((l) => l[0]);
  assert.ok(order.indexOf('focus') < order.indexOf('type'));
  assert.deepEqual(desktop.did('type'), [{ hwnd: 7, text: 'hello' }]);
});

test('agent: opening an app never types into a document that already has text', async () => {
  const desktop = fakeDesktop({ length: 200 });
  await new Agent({ desktop, ai: {}, approve: () => assert.fail() }).run('open notepad and type hello');
  const order = desktop.log.map((l) => l[0]);
  assert.equal(desktop.did('key')[0].keys, 'ctrl+n');
  assert.ok(order.indexOf('key') < order.indexOf('type'));
});

test('agent: says so when text did not arrive', async () => {
  const desktop = fakeDesktop({ type: () => true });
  await assert.rejects(new Agent({ desktop, ai: {}, approve: () => assert.fail() }).run('open notepad and type hello'), /did not arrive/);
});

test('agent: a declined action is not performed and later calls are skipped', async () => {
  const desktop = fakeDesktop();
  const ai = script([call('click', { element: 2 }, 'a'), call('type_text', { text: 'x' }, 'b')], 'Stopped as you asked.');
  const asked = [];
  const r = await new Agent({ desktop, ai, approve: async (q) => { asked.push(q); return false; } }).run('clear my list');
  assert.deepEqual(asked, ['Click "Delete all" in notepad']);
  assert.equal(desktop.did('click').length + desktop.did('type').length, 0);
  const tools = ai.seen[1].filter((m) => m.role === 'tool');
  assert.deepEqual(tools.map((t) => t.tool_call_id), ['a', 'b']);
  assert.match(tools[0].content, /declined/);
  assert.equal(r.text, 'Stopped as you asked.');
});

test('agent: screenshot points map onto a scaled second monitor', async () => {
  const desktop = fakeDesktop({ at: () => ({ name: 'Play' }) });
  const ai = script([call('look', {})], [call('click_at', { x: 640, y: 360 })], 'ok');
  await new Agent({ desktop, ai, approve: async () => true }).run('play the video');
  assert.deepEqual([desktop.did('clickAt')[0].x, desktop.did('clickAt')[0].y], [-1279, 721]);
});

test('agent: stop ends the run', async () => {
  const stop = new AbortController();
  const desktop = fakeDesktop();
  const ai = script([call('wait', { seconds: 10 })]);
  setTimeout(() => stop.abort(), 50);
  await assert.rejects(new Agent({ desktop, ai, approve: async () => true }).run('wait around', stop.signal), Stopped);
});

test('agent: refuses addresses that are not web pages', async () => {
  const ai = script([call('open_url', { url: 'file:///C:/Windows/System32/calc.exe' })], 'ok');
  await new Agent({ desktop: fakeDesktop(), ai, openUrl: () => assert.fail(), approve: async () => true }).run('do the thing');
  assert.match(ai.seen[1].at(-1).content, /Only http/);
});

async function mock(t, options) {
  const server = createMock(options);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { server, client: new Codemef({ baseUrl: `http://127.0.0.1:${server.address().port}` }) };
}

test('codemef: nothing works without an account', async (t) => {
  const { client, server } = await mock(t);
  await assert.rejects(client.chat({ messages: [] }), { status: 401 });
  client.token = 'codemef_revoked_or_made_up_key';
  await assert.rejects(client.chat({ messages: [{ role: 'user', content: 'hi' }] }), { status: 401 });
  await assert.rejects(client.models(), { status: 401 });
  assert.equal(server.seen.length, 0);
});

test('codemef: sign in through the browser, then sign out', async (t) => {
  const { client } = await mock(t);
  let landed;
  const user = await client.signIn({ open: (url) => { landed = fetch(url); } });
  const page = await landed;
  assert.equal(new URL(page.url).pathname + new URL(page.url).search, '/done');
  assert.deepEqual(user, { name: 'Test User', email: 'test@example.com' });
  assert.equal(client.token, KEY);
  assert.equal((await client.models())[0].id, 'mock-model');
  client.signOut();
  await assert.rejects(client.models(), { status: 401 });
});

test('codemef: sign-in ignores replies with the wrong state, and can be cancelled', async (t) => {
  const { client } = await mock(t);
  const stop = new AbortController();
  await assert.rejects(client.signIn({
    signal: stop.signal,
    open: async (url) => {
      const port = new URL(url).searchParams.get('port');
      const res = await fetch(`http://127.0.0.1:${port}/callback?state=wrong&key=${KEY}`);
      assert.equal(res.status, 400);
      stop.abort();
    },
  }), /cancelled/);
  assert.equal(client.token, null);
});

test('codemef: a full AI task, with tools and a screenshot, over the real wire format', async (t) => {
  const { client, server } = await mock(t, { reply: (_body, n) => [
    [{ type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 'a', name: 'look', input: {} }, { type: 'tool_use', id: 'b', name: 'type_text', input: { text: 'hi' } }],
    [{ type: 'text', text: 'All done.' }],
  ][n - 1] });
  client.token = KEY;
  const desktop = fakeDesktop();
  const r = await new Agent({ desktop, ai: client, approve: async () => true }).run('say hi in my note');
  assert.equal(r.text, 'All done.');
  assert.equal(desktop.did('type')[0].text, 'hi');
  const [first, second] = server.seen;
  assert.equal(first.model, 'auto');
  assert.ok(first.system && first.tools.every((x) => x.name && x.input_schema));
  assert.deepEqual(second.messages.map((m) => m.role), ['user', 'assistant', 'user']);
  assert.deepEqual(second.messages[2].content.map((b) => b.type), ['tool_result', 'tool_result', 'text', 'image']);
});

test('codemef: plan messages are shown, and a cut-off reply is retried but never acted on', async (t) => {
  const limit = await mock(t, { reply: () => ({ status: 403, body: { error: { message: 'Free plan limit reached.' } } }) });
  limit.client.token = KEY;
  await assert.rejects(limit.client.chat({ messages: [{ role: 'user', content: 'x' }] }), /Free plan limit reached/);
  assert.equal(limit.server.seen.length, 1);
  const cut = await mock(t, { reply: () => [{ type: 'tool_use', id: 'a', name: 'click', input: { element: 1 } }, { type: 'cut' }] });
  cut.client.token = KEY;
  await assert.rejects(cut.client.chat({ messages: [{ role: 'user', content: 'x' }] }), /dropped/);
  assert.equal(cut.server.seen.length, 2);
});
