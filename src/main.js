'use strict';
const { app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, nativeImage, safeStorage, screen, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { Agent, Stopped } = require('./core/agent');
const { Codemef } = require('./core/codemef');
const { WindowsDesktop } = require('./desktop/windows');

const HOTKEY = 'Control+Shift+Space';
const WIDTH = 620;
// A development build may point at a local server. A packaged app always uses Codemef.
const BASE = (!app.isPackaged && process.env.CODEMEF_URL) || 'https://codemef.com';

let win, tray, desktop, codemef, running, signingIn, answer;
let wantVoice = false;
let settling = 0; // until this time, apps that were just opened may grab focus
let context = {}; // what the last requests did, kept only in memory
let settings = { user: null, model: null, askAlways: false, autoListen: true };

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

async function load() {
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch { /* first run */ }
  const { token: sealed, ...rest } = saved;
  settings = { ...settings, ...rest };
  let token = null;
  // The token is encrypted for this Windows user, and tied to the server that issued it.
  try { if (sealed && saved.server === BASE) token = (await safeStorage.decryptStringAsync(Buffer.from(sealed, 'base64'))).result; } catch { /* sign in again */ }
  codemef = new Codemef({ baseUrl: BASE, token });
  codemef.model = settings.model;
}

async function save() {
  const out = { ...settings, server: BASE };
  if (codemef.token) out.token = (await safeStorage.encryptStringAsync(codemef.token)).toString('base64');
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(out, null, 2));
}

const send = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data); };
const state = () => ({ signedIn: !!codemef.token, user: settings.user, model: settings.model, askAlways: settings.askAlways, autoListen: settings.autoListen });

function place(height = 72) {
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  win.setBounds({ x: Math.round(area.x + (area.width - WIDTH) / 2), y: area.y + area.height - height - 24, width: WIDTH, height });
}

function show({ listen = false } = {}) {
  win.setFocusable(true);
  place(win.getBounds().height);
  win.show();
  win.focus();
  send('shown', listen && settings.autoListen);
}

function toggle() {
  if (running) return stop();
  // In front already: the bar decides whether to start listening or close.
  if (win.isVisible() && win.isFocused()) send('hotkey'); else show({ listen: true });
}

function stop() {
  if (running) running.abort();
  if (answer) answer(false);
}

async function signOut() {
  codemef.signOut();
  context = {};
  settings.user = null;
  await save();
  send('state', state());
}

async function voiceOff() {
  if (!wantVoice) return;
  wantVoice = false;
  await desktop.call('voice', { on: false }).catch(() => {});
}

async function run(text) {
  if (running) return { error: 'Already working on something.' };
  if (!codemef.token) return { error: 'Sign in to Codemef first.' };
  const mine = (running = new AbortController());
  // Microphone off first, so nothing said now is typed into the user's window.
  await voiceOff();
  // Give focus back to the user's window. The bar stays visible but cannot take focus,
  // so approving an action does not disturb the app being controlled.
  win.hide();
  win.setFocusable(false);
  win.showInactive();
  try {
    const agent = new Agent({
      desktop,
      ai: codemef,
      askAlways: settings.askAlways,
      context,
      status: (s) => send('status', s),
      openUrl: (url) => shell.openExternal(url),
      openFolder: async (name) => { const e = await shell.openPath(app.getPath(name)); if (e) throw new Error(e); },
      approve: (reason) => new Promise((resolve) => {
        answer = (yes) => { answer = null; send('approval', null); resolve(yes); };
        send('approval', reason);
      }),
    });
    return await agent.run(text, mine.signal);
  } catch (e) {
    if (e instanceof Stopped || mine.signal.aborted) return { text: 'Stopped.' };
    if (e.status === 401) await signOut();
    return { error: e.message };
  } finally {
    running = null;
    settling = Date.now() + 8000;
    win.setFocusable(true);
  }
}

async function signIn() {
  if (signingIn) signingIn.abort();
  const mine = (signingIn = new AbortController());
  try {
    settings.user = await codemef.signIn({
      signal: mine.signal,
      open: (url) => shell.openExternal(url),
    });
    await save();
    send('state', state());
    show();
    return {};
  } catch (e) {
    return { error: mine.signal.aborted ? 'Sign-in cancelled.' : e.message };
  } finally {
    if (signingIn === mine) signingIn = null;
  }
}

function handle(channel, fn) {
  ipcMain.handle(channel, (event, arg) => {
    if (event.sender !== win.webContents) throw new Error('Unexpected sender');
    return fn(arg);
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: WIDTH, height: 72, frame: false, transparent: true, resizable: false, show: false, skipTaskbar: true, alwaysOnTop: true,
    icon: path.join(__dirname, 'ui', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('close', (e) => { if (!app.isQuitting) { e.preventDefault(); win.hide(); } });
  win.on('hide', () => { voiceOff(); send('hidden'); });
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  win.once('ready-to-show', show);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => win && !running && show({ listen: true }));
  app.whenReady().then(async () => {
    await load();
    const helper = app.isPackaged ? path.join(process.resourcesPath, 'codemef-helper.exe') : path.join(__dirname, '..', 'build', 'codemef-helper.exe');
    desktop = new WindowsDesktop(helper);
    const ready = desktop.start().catch((e) => ({ error: `The desktop helper could not start: ${e.message}` }));

    handle('state', state);
    handle('run', async (text) => (await ready) || run(String(text)));
    handle('stop', stop);
    handle('answer', (yes) => { if (answer) answer(yes === true); });
    handle('signIn', signIn);
    handle('cancelSignIn', () => { if (signingIn) signingIn.abort(); });
    handle('signOut', signOut);
    handle('models', () => codemef.models().then((m) => m.map((x) => ({ id: x.id, name: x.display_name || x.id })), () => []));
    handle('settings', async (s) => {
      if ('model' in s) codemef.model = settings.model = s.model || null;
      if ('askAlways' in s) settings.askAlways = !!s.askAlways;
      if ('autoListen' in s) settings.autoListen = !!s.autoListen;
      await save();
    });
    handle('resize', (h) => { win.setFocusable(!running); place(Math.min(520, Math.max(72, Math.ceil(h)))); });
    handle('hide', () => win.hide());
    // Voice typing ends when its window loses focus. That is more certain than its on and off key.
    // Windows' own voice typing writes into the bar, so no audio goes through this app.
    // start: open the bar and listen. Otherwise this is a regular check that the microphone is still on.
    // Returns false when listening has to stop, because the user went to another window.
    const barHandle = () => Number(win.getNativeWindowHandle().readBigUInt64LE());
    const takeVoice = async () => {
      const hwnd = barHandle();
      // An app that is still opening can take the focus at any point, so try a few times.
      for (let i = 0; i < 4 && wantVoice && !running; i++) {
        if (i && (await desktop.call('front', { hwnd })).moved) return null; // the user went elsewhere, which is not a fault
        // Voice typing stays tied to the window it started in, so always start it fresh in the bar.
        await desktop.call('voice', { on: false });
        if (!win.isVisible()) win.show();
        try { await desktop.call('focus', { hwnd }); } catch { continue; }
        win.webContents.focus();
        if (!wantVoice) return false;
        if (await desktop.call('voice', { on: true, hwnd })) return true;
      }
      return false;
    };
    handle('listen', async (start) => {
      const failed = await ready;
      if (failed) throw new Error(failed.error);
      if (running) return false;
      if (start) wantVoice = true;
      if (!wantVoice) return false;
      const { front, moved, recording } = await desktop.call('front', { hwnd: barHandle() });
      if (!start) {
        if (front && recording) return true;
        if (!front && (moved || Date.now() > settling)) return false;
        if (!app.isPackaged) console.log(front ? 'microphone back on' : 'took focus back');
      }
      return takeVoice();
    });
    handle('unlisten', () => voiceOff());
    // Hands focus back to the user's app and keeps the bar on screen.
    handle('rest', async () => { await voiceOff(); if (win.isFocused()) { win.hide(); win.showInactive(); } });

    createWindow();
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'ui', 'icon.png')).resize({ width: 16, height: 16 }));
    tray.setToolTip('Codemef Desktop Agent');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open (Ctrl+Shift+Space)', click: () => show({ listen: true }) },
      { label: 'Stop', click: stop },
      { type: 'separator' },
      { label: 'Quit', click: () => { app.isQuitting = true; app.quit(); } },
    ]));
    tray.on('click', () => show({ listen: true }));
    if (!globalShortcut.register(HOTKEY, toggle)) send('status', 'Ctrl+Shift+Space is used by another app. Open Codemef from the tray.');

    // A key revoked on codemef.com, or a closed account, signs this PC out.
    if (codemef.token) codemef.models().catch((e) => (e.status === 401 ? signOut() : null));
  });
  app.on('before-quit', () => { app.isQuitting = true; });
  app.on('will-quit', () => { globalShortcut.unregisterAll(); if (desktop) desktop.stop(); });
}
