'use strict';
// Decides which actions stop and ask the user first. Returns a reason, or null.
// This runs in the app, not in the AI, so text on a page cannot talk it round.

const RISKY_NAME = /\b(send|submit|post|publish|share|reply|delete|remove|erase|discard|empty|format|reset|uninstall|install|buy|purchase|pay|order|checkout|subscribe|transfer|withdraw|donate|confirm|agree|accept|allow|authorize|grant|sign out|log out|shut down|restart|merge|deploy|don'?t save)\b/i;
const TERMINALS = /^(cmd|powershell|pwsh|powershell_ise|windowsterminal|openconsole|conhost|wsl|bash|mintty|alacritty|wezterm-gui)$/i;
const MESSENGERS = /^(whatsapp.*|telegram|slack|discord|ms-teams|teams|signal|messenger|outlook|olk|hxoutlook|thunderbird|skype)$/i;
const RISKY_KEYS = new Set(['delete', 'del', 'shift+delete', 'shift+del', 'ctrl+delete', 'alt+f4', 'ctrl+w', 'ctrl+f4', 'win+r', 'win+x', 'win+l']);
const ENTER = /(^|\+)(enter|return)$/;

function assess(action, { process = '', target = '', askAlways = false } = {}) {
  const where = process || 'this app';
  switch (action.do) {
    case 'click':
    case 'clickAt':
      if (TERMINALS.test(process)) return `Click in ${where}`;
      if (RISKY_NAME.test(target)) return `Click "${target}" in ${where}`;
      if (action.do === 'clickAt' && !target) return `Click an unlabelled spot in ${where}`;
      break;
    case 'type':
      if (TERMINALS.test(process)) return `Type into ${where}: ${action.text}`;
      if (/[\r\n]/.test(action.text) && MESSENGERS.test(process)) return `Type and send in ${where}: ${action.text}`;
      break;
    case 'key': {
      const keys = action.keys.toLowerCase().replace(/\s/g, '');
      if (RISKY_KEYS.has(keys)) return `Press ${keys} in ${where}`;
      if ((ENTER.test(keys) || keys === 'space') && (TERMINALS.test(process) || MESSENGERS.test(process) || RISKY_NAME.test(target))) return `Press ${keys} in ${where}`;
      if (/^(ctrl|control)\+(enter|return)$/.test(keys)) return `Press ${keys} in ${where}, which often sends`;
      break;
    }
  }
  return askAlways ? `${action.do} in ${where}` : null;
}

module.exports = { assess };
