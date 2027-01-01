'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parse } = require('../src/core/instant');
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
  assert.equal(parse('search for cats & dogs', apps)[0].url, 'https://www.google.com/search?q=cats%20%26%20dogs');
  for (const s of ['search in Google where is Dhaka', 'search on google for where is Dhaka', 'search where is Dhaka in Google', 'Google where is Dhaka?'])
    assert.equal(parse(s, apps)[0].url, 'https://www.google.com/search?q=where%20is%20Dhaka', s);
  assert.equal(parse('search on YouTube for cats', apps), null);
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
  const q = 'https://www.google.com/search?q=where%20is%20Bangladesh';
  for (const s of ['search where is Bangladesh in Chrome', 'search in Google Chrome where is Bangladesh', 'search on chrome for where is Bangladesh', 'google where is Bangladesh using the chrome browser'])
    assert.deepEqual(parse(s, apps), [{ do: 'url', url: q, browser: 'chrome' }], s);
  assert.deepEqual(parse('open github.com in edge', apps), [{ do: 'url', url: 'https://github.com', browser: 'edge' }]);
  assert.deepEqual(parse('search where is Bangladesh', apps), [{ do: 'url', url: q }]);
  assert.equal(parse('search how to knit in winter', apps)[0].browser, undefined);
  assert.equal(parse('open chrome and search where is Bangladesh', apps).length, 2);
});

test('agent: pages go to the browser in use, or the default if none is open', async () => {
  const used = [];
  const go = (desktop) => new Agent({ desktop, ai: {}, openUrl: (u) => used.push(u) }).run('search cats');
  const open = fakeDesktop({ openUrl: () => 'chrome' });
  await go(open);
  assert.equal(open.did('openUrl').length, 1);
  assert.equal(used.length, 0);
  await go(fakeDesktop({ openUrl: () => '' }));
  assert.equal(used.length, 1);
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
