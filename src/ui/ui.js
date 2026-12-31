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
  $('signinText').textContent = 'Opening Codemef in your browser';
  const r = await api.signIn();
  signingIn = false;
  if (r.error) { say(r.error, true); apply(await api.state()); }
};

$('ask').onsubmit = async (e) => {
  e.preventDefault();
  const text = $('text').value.trim();
  if (!text) return;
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
$('mic').onclick = () => { $('text').focus(); api.dictate(); };
$('signOut').onclick = () => api.signOut();
$('askAlways').onchange = (e) => api.settings({ askAlways: e.target.checked });
$('model').onchange = (e) => api.settings({ model: e.target.value });
$('gear').onclick = async () => {
  const open = $('settings').hidden;
  $('settings').hidden = !open;
  $('gear').setAttribute('aria-expanded', String(open));
  if (!open) return;
  const want = $('model').dataset.want;
  const ids = await api.models();
  $('model').replaceChildren(new Option('Chosen by Codemef', ''), ...ids.map((id) => new Option(id, id)));
  $('model').value = ids.includes(want) ? want : '';
};
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !working) api.hide(); });

api.on('state', apply);
api.on('status', (s) => { $('status').textContent = s; });
api.on('code', (c) => { $('signinText').textContent = `Check that your browser shows this code: ${c}`; });
api.on('approval', (reason) => { $('approval').hidden = !reason; $('reason').textContent = reason ? `${reason}?` : ''; });
api.on('shown', () => { if (signedIn) { $('text').focus(); $('text').select(); } });

new ResizeObserver(() => api.resize($('card').offsetHeight)).observe($('card'));
api.state().then((s) => { apply(s); if (s.signedIn) $('text').focus(); });
