'use strict';
const $ = (id) => document.getElementById(id);
const api = window.codemef;
let signedIn = false;
let working = false;

function draw() {
  $('signin').hidden = signedIn;
  $('ask').hidden = !signedIn || working;
  $('working').hidden = !signedIn || !working;
  if (!signedIn || working) closeSettings();
}

function closeSettings() { $('settings').hidden = true; $('gear').setAttribute('aria-expanded', 'false'); }

function say(text, error = false) {
  $('message').textContent = text || '';
  $('message').hidden = !text;
  $('message').classList.toggle('error', error);
  offer([]);
}

// Buttons for a question an app is asking. Saying the words does the same.
let choices = [];
function offer(names) {
  choices = names;
  $('choices').hidden = !names.length;
  $('choices').replaceChildren(...names.map((name, i) => {
    const b = document.createElement('button');
    b.textContent = name;
    if (i) b.className = 'quiet';
    b.onclick = () => { $('text').value = name; $('ask').requestSubmit(); };
    return b;
  }));
}

function apply(s) {
  signedIn = s.signedIn;
  $('askAlways').checked = s.askAlways;
  $('autoListen').checked = s.autoListen;
  $('account').textContent = s.user ? `Signed in as ${s.user.email || s.user.name}` : 'Signed in';
  $('model').dataset.want = s.model || '';
  $('signInButton').textContent = 'Sign in';
  $('signinText').textContent = 'Sign in with your Codemef account to start.';
  draw();
}

let signingIn = false;
$('signInButton').onclick = async () => {
  if (signingIn) return api.cancelSignIn();
  signingIn = true;
  say('');
  $('signInButton').textContent = 'Cancel';
  $('signinText').textContent = 'Press Connect on the Codemef page in your browser.';
  const r = await api.signIn();
  signingIn = false;
  if (r.error) { say(r.error, true); apply(await api.state()); }
};

$('ask').onsubmit = async (e) => {
  e.preventDefault();
  const spoken = !!listening;
  stopListening();
  const text = $('text').value.trim();
  if (!text) { $('text').focus(); return; }
  if (spoken && !choices.length && DONE.test(text)) { $('text').value = ''; return api.hide(); }
  say('');
  working = true;
  $('status').textContent = 'Working';
  draw();
  const r = await api.run(text);
  working = false;
  if (r.error) say(r.error, true);
  else { say(r.instant && !r.note ? '' : r.text); $('text').value = ''; offer(r.choices || []); }
  draw();
  if (spoken && $('autoListen').checked && r.text !== 'Stopped.') listen({ again: true });
};

$('stop').onclick = () => api.stop();
$('allow').onclick = () => api.answer(true);
$('deny').onclick = () => api.answer(false);

// Windows voice typing writes into the box. When the words stop coming, run them.
const PAUSE = 1800;
// "write a paragraph about" is not finished, so give the speaker longer.
const UNFINISHED = /(^|\s)(a|an|the|my|your|about|and|or|to|for|in|on|of|with|from|is|are|that|type|write|search|open|close|go|visit|find)[,.\u2026]*$/i;
let silence = 60000;
const HINT = $('text').placeholder;
const DONE = /^(stop( listening)?|cancel|never ?mind|that'?s all|(no )?thank(s| you))[.!]?$/i;
let listening = null; // { end, check } timers while the microphone is on
function stopListening() {
  if (!listening) return;
  clearTimeout(listening.end);
  clearInterval(listening.check);
  listening = null;
  $('mic').textContent = 'Speak';
  $('text').placeholder = HINT;
  api.unlisten();
}
function rest() {
  stopListening();
  $('text').placeholder = 'Press Ctrl+Shift+Space to talk';
  api.rest();
}
// again: listening for a follow-up. After a minute of silence the microphone stops, but the
// bar stays open. Only the user closes it.
async function listen({ again = false } = {}) {
  if (listening || working || !signedIn) return;
  if (!again) say('');
  closeSettings();
  $('text').value = '';
  $('text').placeholder = 'Starting the microphone';
  $('text').focus();
  $('mic').textContent = 'Stop mic';
  const mine = (listening = { end: setTimeout(rest, silence), check: null });
  const on = await api.listen(true).catch(() => false);
  if (listening !== mine) return;
  if (on === null) return rest();
  if (!on) { stopListening(); return say('The microphone did not start. Press Speak to try again, or type instead.', true); }
  $('text').placeholder = choices.length ? 'Say or press your answer' : again ? 'What next?' : 'Speak now. It runs when you stop.';
  // Windows can switch voice typing off by itself. Turn it back on while the bar says it is listening.
  // Another window can also take the focus, and the words with it.
  let busy = false;
  mine.check = setInterval(async () => {
    if (busy) return;
    busy = true;
    const ok = await api.listen(false).catch(() => false);
    busy = false;
    if (ok) $('text').focus();
    else if (listening === mine) rest();
  }, 500);
}
$('mic').onclick = () => { if (listening) { stopListening(); $('text').value = ''; $('text').focus(); } else listen(); };
$('text').oninput = () => {
  if (!listening) return;
  clearTimeout(listening.end);
  listening.end = setTimeout(() => $('ask').requestSubmit(), UNFINISHED.test($('text').value.trim()) ? 5000 : PAUSE);
};
// Typing or editing by hand means the user wants to press Run themselves.
// Keys that voice typing sends have no physical key code.
$('text').onkeydown = (e) => {
  if (e.code && (e.key.length === 1 || ['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight'].includes(e.key)) && !e.ctrlKey) stopListening();
};
$('signOut').onclick = () => api.signOut();
$('askAlways').onchange = (e) => api.settings({ askAlways: e.target.checked });
$('autoListen').onchange = (e) => api.settings({ autoListen: e.target.checked });
$('model').onchange = (e) => api.settings({ model: e.target.value });
$('gear').onclick = async () => {
  const open = $('settings').hidden;
  $('settings').hidden = !open;
  $('gear').setAttribute('aria-expanded', String(open));
  if (!open) return;
  const want = $('model').dataset.want;
  const models = await api.models();
  $('model').replaceChildren(new Option('Chosen by Codemef', ''), ...models.map((m) => new Option(m.name, m.id)));
  $('model').value = models.some((m) => m.id === want) ? want : '';
};
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !working) api.hide(); });

api.on('state', apply);
api.on('status', (s) => { $('status').textContent = s; });
api.on('approval', (reason) => { $('approval').hidden = !reason; $('reason').textContent = reason ? `${reason}?` : ''; });
api.on('shown', (voice) => {
  if (!signedIn) return;
  $('text').focus();
  $('text').select();
  if (voice) listen();
});
api.on('hidden', stopListening);
api.on('hotkey', () => { if (listening || !signedIn || !$('autoListen').checked) api.hide(); else listen(); });

new ResizeObserver(() => api.resize($('card').offsetHeight)).observe($('card'));
api.state().then((s) => { apply(s); if (s.signedIn) $('text').focus(); });
