'use strict';
// Which window a spoken name means, and how to answer the question an app asks before it closes.

const BROWSER = /^(chrome|msedge|firefox|brave|opera|vivaldi|avastbrowser)$/i;
const ALIASES = {
  explorer: ['explorer'], fileexplorer: ['explorer'], filemanager: ['explorer'], files: ['explorer'], word: ['winword'], msword: ['winword'],
  excel: ['excel'], powerpoint: ['powerpnt'], outlook: ['outlook', 'olk'], vscode: ['code'], visualstudiocode: ['code'], code: ['code'], edge: ['msedge'],
  terminal: ['windowsterminal', 'cmd', 'powershell', 'pwsh'], commandprompt: ['cmd'], teams: ['msteams', 'teams'], obs: ['obs64', 'obs32'], vlc: ['vlc'],
};

const squash = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, '');
const noMaker = (s) => s.replace(/^(?:google|microsoft|mozilla)(?=.)/, '');
// The app's own name usually ends the title: "notes.txt - Notepad".
const ending = (w) => noMaker(squash(w.title.split(/ [-\u2013\u2014] /).pop()));

function distance(a, b) {
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

// The windows a name means, in the order given. Exact names first, and a misheard name only if nothing is exact.
// guess: false turns off the second part.
function findWindows(windows, name, { guess = true } = {}) {
  const want = noMaker(squash(name));
  if (!want) return [];
  if (want === 'browser' || want === 'webbrowser') return windows.filter((w) => BROWSER.test(w.process));
  const exact = windows.filter((w) => squash(w.process) === want || ending(w) === want || (ALIASES[want] || []).includes(squash(w.process)));
  if (exact.length || !guess || want.length < 4) return exact;
  const starts = windows.filter((w) => ending(w).startsWith(want) || squash(w.process).startsWith(want));
  if (starts.length) return starts;
  const slack = want.length >= 8 ? 2 : want.length >= 5 ? 1 : 0;
  return slack ? windows.filter((w) => Math.min(distance(want, squash(w.process)), distance(want, ending(w))) <= slack) : [];
}

// "close the notepad please" -> { do, action, name, all, discard }, or null.
// name '' means the window in front.
function parseWindow(text) {
  let t = text.toLowerCase().replace(/[\u2018\u2019]/g, "'").trim();
  const plain = t;
  t = t.replace(/,? (?:without saving(?: it| anything)?|and (?:don't|do not) save(?: it| anything)?)$/, '');
  const discard = t !== plain;
  const m = /^(minimi[sz]e|maximi[sz]e|restore|close|quit|exit)(?: down| out of| out)?( all)?(?: of)?(?: (.+))?$/.exec(t);
  if (!m) return null;
  const action = /^(quit|exit)$/.test(m[1]) ? 'close' : m[1].replace('ise', 'ize');
  let name = (m[3] || '').replace(/^(?:the|my|this|that|these|those|current|open|it)(?= |$) ?/, '').replace(/^(?:current|open)(?= |$) ?/, '');
  const tab = action === 'close' && /^(?:(.+) )?tab$/.exec(name);
  if (tab) return m[2] ? null : { do: 'window', action: 'closeTab', name: tab[1] || '', all: false };
  name = name.replace(/(?:^| )(?:apps?|windows?|programs?|applications?|files?|software)$/, '').trim();
  if (m[2] && !name) return null;
  const step = { do: 'window', action, name, all: !!m[2] };
  if (discard) { if (action !== 'close') return null; step.discard = true; }
  return step;
}

// The answers an app can offer before it closes, by meaning.
const KINDS = [
  ['no', /^(don't save|do not save|discard( changes| all)?|no|close without saving|stay)$/],
  ['cancel', /^cancel$/],
  ['yes', /^(save|save all|yes|ok|close all|close tabs|close all tabs|close anyway|leave|quit)$/],
];
const label = (s) => s.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/&/g, '').trim();
const kindOf = (name) => { const k = KINDS.find(([, re]) => re.test(label(name))); return k && k[0]; };

// Reads the question off the screen: { text, options: [{ kind, name, element }] }, or null.
// A lone Save button is a toolbar, not a question.
function findQuestion(snapshot) {
  const options = [];
  for (const e of snapshot.elements) {
    if (e.role !== 'button' || e.disabled) continue;
    const kind = kindOf(e.name);
    if (kind && !options.some((o) => o.kind === kind)) options.push({ kind, name: e.name.replace(/&/g, ''), element: e.id });
  }
  if (options.length < 2 || !options.some((o) => o.kind !== 'yes')) return null;
  const ask = snapshot.elements.find((e) => e.role !== 'button' && e.role !== 'document' && e.role !== 'edit' && /\?\s*$/.test(e.name) && e.name.length < 300);
  return { text: ask ? ask.name.trim() : '', options };
}

// The option the user's words pick, or null when they are about something else.
function pickOption(text, options) {
  const t = label(text).replace(/[.!,?]+/g, '').replace(/ please$/, '').trim();
  const exact = options.find((o) => label(o.name) === t);
  if (exact) return exact;
  const kind = /^(no|no don't|no don't save( it)?|don't|don't save( it| anything| changes)?|do not save( it)?|dont save( it)?|discard( it)?|without saving|close without saving)$/.test(t) ? 'no'
    : /^(yes|yes save( it)?|save( it| changes)?|ok|okay|sure)$/.test(t) ? 'yes'
      : /^(cancel|never ?mind|go back|keep it open|don't close( it)?|stop)$/.test(t) ? 'cancel' : null;
  return (kind && options.find((o) => o.kind === kind)) || null;
}

module.exports = { findWindows, parseWindow, findQuestion, pickOption, BROWSER };
