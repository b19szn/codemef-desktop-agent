'use strict';
// The instant lane: plain commands that run on this PC with no AI request.
// parse() returns a list of steps, or null when the request needs the AI.

const FOLDERS = { downloads: 'downloads', documents: 'documents', desktop: 'desktop', pictures: 'pictures', music: 'music', videos: 'videos', home: 'home' };
const MEDIA = {
  'volume up': 'volumeup', 'turn up the volume': 'volumeup', 'volume down': 'volumedown', 'turn down the volume': 'volumedown',
  mute: 'volumemute', unmute: 'volumemute', play: 'playpause', pause: 'playpause', 'next song': 'nexttrack', 'next track': 'nexttrack',
  'previous song': 'prevtrack', 'previous track': 'prevtrack',
};
const BROWSER = '(?:google )?(chrome)|(?:microsoft )?(edge)|(?:mozilla )?(firefox)|(brave)|(opera)|(vivaldi)|(avast)';
const SITE = /^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?)(\/\S*)?$/i;

function normalize(s) {
  return s.toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, ' ').trim();
}

// Takes "in Chrome" off the start or end of a phrase: { text, browser }.
function takeBrowser(text) {
  const name = `(?:in|on|using|with) (?:the )?(?:${BROWSER})(?: browser)?`;
  const m = new RegExp(`^${name} (?:for )?(?=\\S)|\\s${name}$`, 'i').exec(text);
  if (!m) return { text };
  return { text: text.replace(m[0], ' ').trim(), browser: m.slice(1).find(Boolean).toLowerCase() };
}

// Exact name, then prefix, then every word present. Shorter names win ties.
function findApp(query, apps) {
  const q = normalize(query).replace(/ app$/, '');
  if (!q) return null;
  let best = null;
  for (const app of apps) {
    const n = normalize(app.name);
    const words = n.split(' ');
    const score = n === q ? 3 : n.startsWith(q + ' ') ? 2 : q.split(' ').every((w) => words.includes(w)) ? 1 : 0;
    if (score && (!best || score > best.score || (score === best.score && n.length < best.length))) best = { app, score, length: n.length };
  }
  return best && best.app;
}

function parseOne(text, apps) {
  const t = text.trim().replace(/^(?:please|can you|could you)\s+/i, '').replace(/[.!?]+$/, '').trim();
  const low = t.toLowerCase();
  let m;

  if (MEDIA[low]) return { do: 'key', keys: MEDIA[low], global: true };
  if (low === 'show desktop' || low === 'show the desktop') return { do: 'key', keys: 'win+d', global: true };
  if ((m = /^(minimize|maximize|restore|close)(?: (?:the |this )?window| this)?$/.exec(low))) return { do: 'window', action: m[1] };
  if ((m = /^scroll (up|down|left|right)(?: (\d{1,2}))?$/.exec(low))) return { do: 'scroll', direction: m[1], amount: Number(m[2] || 5) };
  if ((m = /^press ((?:(?:ctrl|control|shift|alt|win)\s*\+\s*)*[a-z0-9]+)$/.exec(low))) return { do: 'key', keys: m[1].replace(/\s/g, '') };
  if ((m = /^(search|google|open|go to|visit) (.+)$/i.exec(t))) {
    const { text: rest, browser } = takeBrowser(m[2]);
    const step = browser && parseOne(`${m[1]} ${rest}`, apps);
    if (step && step.do === 'url') return { ...step, browser };
    if (browser) return null;
  }
  if ((m = /^(?:search|google)(?: (?:in|on) google)?(?: (?:for|the web for|about))? (.+?)(?: (?:in|on) google)?$/i.exec(t))) {
    // "search on YouTube for cats" names another site, so leave it to the AI.
    if (/^(?:in|on) /i.test(m[1])) return null;
    return { do: 'url', url: 'https://www.google.com/search?q=' + encodeURIComponent(m[1]) };
  }
  if ((m = /^(?:open|launch|start|go to|visit)(?: up)? (.+)$/i.exec(t))) {
    const what = m[1].replace(/^(?:the|my) /i, '');
    const folder = FOLDERS[what.toLowerCase().replace(/ folder$/, '')];
    if (folder) return { do: 'folder', folder };
    const app = findApp(what, apps);
    if (app) return { do: 'app', appId: app.appId, name: app.name };
    const site = SITE.exec(what);
    if (site) return { do: 'url', url: 'https://' + site[1] + (site[2] || '') };
  }
  return null;
}

function parse(text, apps = []) {
  let rest = text.trim();
  if (!rest) return null;
  const steps = [];
  while (rest) {
    // Everything after "type" is the text itself, including any "and".
    const typed = /^(?:type|write) (?:"([^"]+)"|(.+))$/is.exec(rest);
    if (typed) {
      // "write an email to Sam" is a request for the AI, not text to type.
      if (/^write /i.test(rest) && !typed[1]) return null;
      steps.push({ do: 'type', text: typed[1] || typed[2] });
      return steps;
    }
    const whole = parseOne(rest, apps);
    if (whole) return [...steps, whole];
    const cut = /^(.+?)(?:,? and then |,? then |,? and |, )(.+)$/is.exec(rest);
    const first = cut && parseOne(cut[1], apps);
    if (!first) return null;
    steps.push(first);
    rest = cut[2].trim();
  }
  return steps;
}

module.exports = { parse, findApp };
