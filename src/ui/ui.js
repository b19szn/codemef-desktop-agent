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
}

function apply(s) {
  signedIn = s.signedIn;
  $('askAlways').checked = s.askAlways;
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
  stopListening();
  const text = $('text').value.trim();
  if (!text) { $('text').focus(); return; }
  say('');
  working = true;
  $('status').textContent = 'Working';
  draw();
  const r = await api.run(text);
  working = false;
  if (r.error) say(r.error, true);
  else { say(r.instant ? '' : r.text); $('text').value = ''; }
  draw();
};

$('stop').onclick = () => api.stop();
$('allow').onclick = () => api.answer(true);
$('deny').onclick = () => api.answer(false);

// Windows voice typing writes into the box. When the words stop coming, run them.
const PAUSE = 1800;
let listening = null;
function stopListening() {
  if (!listening) return;
  clearTimeout(listening);
  listening = null;
  $('mic').textContent = 'Speak';
  $('text').placeholder = HINT;
}
const HINT = $('text').placeholder;
$('mic').onclick = async () => {
  if (listening) { stopListening(); return api.dictate(); }
  say('');
  closeSettings();
  $('text').value = '';
  $('text').placeholder = 'Speak now. It runs when you stop.';
  $('text').focus();
  $('mic').textContent = 'Cancel';
  listening = setTimeout(() => { stopListening(); say('I did not hear anything. Check your microphone, or type instead.', true); }, 15000);
  try { await api.dictate(); } catch { stopListening(); say('Voice typing could not start. Type instead.', true); }
};
$('text').oninput = () => {
  if (!listening) return;
  clearTimeout(listening);
  listening = setTimeout(() => $('ask').requestSubmit(), PAUSE);
};
// Correcting the text by hand means the user wants to press Run themselves.
$('text').onkeydown = (e) => { if (['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight'].includes(e.key)) stopListening(); };
$('signOut').onclick = () => api.signOut();
$('askAlways').onchange = (e) => api.settings({ askAlways: e.target.checked });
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
api.on('shown', () => { if (signedIn) { $('text').focus(); $('text').select(); } });

new ResizeObserver(() => api.resize($('card').offsetHeight)).observe($('card'));
api.state().then((s) => { apply(s); if (s.signedIn) $('text').focus(); });
