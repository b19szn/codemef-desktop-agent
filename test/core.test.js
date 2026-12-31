'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parse } = require('../src/core/instant');
const { assess } = require('../src/core/safety');
const { Agent, Stopped } = require('../src/core/agent');
const { Codemef } = require('../src/core/codemef');
const { createMock } = require('../scripts/mock-server');

const apps = [{ name: 'Notepad', appId: 'np' }, { name: 'Notepad++', appId: 'npp' }, { name: 'Google Chrome', appId: 'gc' }, { name: 'WhatsApp', appId: 'wa' }];

test('instant: plain commands need no AI', () => {
  assert.deepEqual(parse('open notepad', apps), [{ do: 'app', appId: 'np', name: 'Notepad' }]);
  assert.equal(parse('Open Notepad++', apps)[0].appId, 'npp');
  assert.equal(parse('please open chrome.', apps)[0].appId, 'gc');
  assert.deepEqual(parse('open downloads', apps), [{ do: 'folder', folder: 'downloads' }]);
  assert.equal(parse('go to github.com/codemef', apps)[0].url, 'https://github.com/codemef');
  assert.equal(parse('search for cats & dogs', apps)[0].url, 'https://www.google.com/search?q=cats%20%26%20dogs');
  assert.deepEqual(parse('press ctrl + s', apps), [{ do: 'key', keys: 'ctrl+s' }]);
});

test('instant: chains, and "and" inside typed text', () => {
  assert.deepEqual(parse('open notepad and type salt and pepper', apps), [{ do: 'app', appId: 'np', name: 'Notepad' }, { do: 'type', text: 'salt and pepper' }]);
  assert.equal(parse('open whatsapp then scroll down', apps).length, 2);
});

test('instant: anything unclear goes to the AI', () => {
  for (const s of ['open the second email', 'write an email to Sam', 'open notepad and find my notes', 'book a flight', '', 'open file.exe and run it']) assert.equal(parse(s, apps), null, s);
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
  let opened = false;
  return {
    apps, log,
    async call(cmd, args = {}) {
      log.push([cmd, args]);
      if (over[cmd]) return over[cmd](args);
      switch (cmd) {
        case 'launch': opened = true; return true;
        case 'windows': return opened ? [{ hwnd: 7, title: 'Untitled - Notepad', process: 'notepad' }] : [];
        case 'active': return { hwnd: 7, title: 'Untitled - Notepad', process: 'notepad' };
        case 'info': return { name: args.element === 2 ? 'Delete all' : 'File' };
        case 'focused': return { name: '' };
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

test('codemef: sign in, use, sign out', async (t) => {
  const server = createMock();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const c = new Codemef({ baseUrl: `http://127.0.0.1:${server.address().port}` });
  await assert.rejects(c.chat({ messages: [] }), { status: 401 });
  let shown;
  const user = await c.signIn({ onCode: (x) => { shown = x; }, wait: async () => {} });
  assert.equal(shown.code, 'MOCK-1234');
  assert.equal(user.email, 'test@example.com');
  assert.match((await c.chat({ messages: [] })).content, /mock/);
  const old = c.token;
  await c.signOut();
  c.token = old;
  await assert.rejects(c.chat({ messages: [] }), { status: 401 });
});

test('codemef: rejects a sign-in page on another site', async () => {
  const fetch = async () => new Response(JSON.stringify({ device_code: 'd', user_code: 'u', verification_url: 'https://evil.example/x' }));
  await assert.rejects(new Codemef({ baseUrl: 'https://codemef.com', fetch }).signIn({ onCode: () => assert.fail() }), /not on Codemef/);
});
