'use strict';
const { spawn } = require('node:child_process');
const readline = require('node:readline');

// Talks to the native helper. A new operating system needs the same calls:
// see docs/architecture.md.
class WindowsDesktop {
  constructor(helperPath) {
    this.path = helperPath;
    this.apps = [];
    this.pending = new Map();
    this.next = 1;
  }

  async start() {
    this.spawn();
    this.apps = await this.call('apps');
  }

  spawn() {
    const child = spawn(this.path, [String(process.pid)], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    this.child = child;
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      const msg = JSON.parse(line);
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(msg.error)); else p.resolve(msg.result);
    });
    const fail = () => {
      if (this.child !== child) return;
      this.child = null;
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('The desktop helper stopped. Try again.')); }
      this.pending.clear();
    };
    child.on('exit', fail);
    child.on('error', fail);
    child.stdin.on('error', () => {});
  }

  call(cmd, args = {}) {
    if (!this.child) this.spawn();
    const id = this.next++;
    return new Promise((resolve, reject) => {
      // A frozen app can hang accessibility calls. Replace the helper instead of waiting forever.
      const timer = setTimeout(() => { if (this.child) this.child.kill(); }, 15000);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(JSON.stringify({ ...args, id, cmd }) + '\n');
    });
  }

  stop() { const c = this.child; this.child = null; if (c) c.kill(); }
}

module.exports = { WindowsDesktop };
