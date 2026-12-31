'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const calls = ['state', 'run', 'stop', 'answer', 'signIn', 'cancelSignIn', 'signOut', 'models', 'settings', 'resize', 'hide', 'quiet', 'dictate'];
const events = ['state', 'status', 'approval', 'shown', 'hidden'];
contextBridge.exposeInMainWorld('codemef', {
  ...Object.fromEntries(calls.map((c) => [c, (arg) => ipcRenderer.invoke(c, arg)])),
  on: (name, fn) => { if (events.includes(name)) ipcRenderer.on(name, (_e, data) => fn(data)); },
});
