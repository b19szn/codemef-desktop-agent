'use strict';
// Checks the real helper against a real window. It takes focus for a few seconds,
// so it is not part of "npm test". Run: npm run test:desktop
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const path = require('node:path');
const { WindowsDesktop } = require('../src/desktop/windows');
const build = path.join(__dirname, '..', 'build');
const target = path.join(build, 'test-target.exe');
execFileSync(path.join(process.env.WINDIR, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
  ['/nologo', '/target:winexe', `/out:${target}`, path.join(__dirname, 'target.cs')]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const child = spawn(target);
  const d = new WindowsDesktop(path.join(build, 'codemef-helper.exe'));
  const time = async (name, p) => { const t = performance.now(); const r = await p(); console.log(`${name}: ${Math.round(performance.now() - t)} ms`); return r; };
  try {
    await time('start and list apps', () => d.start());
    console.log(`${d.apps.length} apps found`);
    assert.ok(d.apps.length > 0);
    let w;
    for (let i = 0; i < 50 && !w; i++) { await sleep(100); w = (await d.call('windows')).find((x) => x.title === 'Codemef Test Target'); }
    const hwnd = w.hwnd;
    await d.call('focus', { hwnd });
    const snap = () => d.call('snapshot');
    const id = (s, name) => { const e = s.elements.find((x) => x.name === name); assert.ok(e, `no element ${name}: ${JSON.stringify(s.elements)}`); return e.id; };
    let s = await time('read screen', snap);

    await d.call('focusElement', { hwnd, element: id(s, 'Note') });
    const text = 'Hello বাংলা 😀 a+b';
    await time('type', () => d.call('type', { hwnd, text }));
    await sleep(100);
    s = await snap();
    assert.equal(s.elements.find((e) => e.name === 'Note').value, text);

    // The old-style text box in the target ignores ctrl+a, so select with other combinations.
    await d.call('key', { hwnd, keys: 'home' });
    await d.call('key', { hwnd, keys: 'shift+end' });
    await d.call('type', { hwnd, text: 'replaced' });
    await sleep(100);
    s = await snap();
    assert.equal(s.elements.find((e) => e.name === 'Note').value, 'replaced');

    assert.equal(await time('click', () => d.call('click', { hwnd, element: id(s, 'Add one') })), 'accessibility');
    await d.call('click', { hwnd, element: id(s, 'Option') });
    await sleep(100);
    s = await snap();
    id(s, 'count 1');

    assert.ok(s.elements.find((e) => e.name === 'Secret').password);
    await assert.rejects(d.call('focusElement', { hwnd, element: id(s, 'Secret') }), /password/);
    // Tab from the field above and type at once. Accessibility can lag behind, so try it many times.
    for (let i = 0; i < 40; i++) {
      await d.call('focusElement', { hwnd, element: id(s, 'Note') });
      await d.call('key', { hwnd, keys: 'tab' });
      await assert.rejects(d.call('type', { hwnd, text: 'x' }), /password/, `password check, try ${i + 1}`);
    }
    await assert.rejects(d.call('type', { hwnd: 1, text: 'x' }), /window changed/);
    await assert.rejects(d.call('click', { hwnd, element: 999999 }), /not on the latest screen/);

    const shot = await time('screenshot', () => d.call('screenshot', { maxWidth: 1280 }));
    assert.ok(shot.width <= 1280 && shot.data.length > 1000);

    await d.call('window', { hwnd, action: 'close' });
    await sleep(300);
    assert.ok(!(await d.call('windows')).some((x) => x.hwnd === hwnd));
    console.log('All desktop checks passed.');
  } catch (e) { console.error(e); process.exitCode = 1; } finally { d.stop(); child.kill(); }
})();
