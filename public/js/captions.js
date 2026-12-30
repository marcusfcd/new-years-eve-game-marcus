// The presenter talks in captions: the line types on word by word, then the question does the same on the big card.
export class Captions {
  constructor(cb) { Object.assign(this, cb); this.q = []; this.gen = 0; this.busy = false; this.speed = 1; }
  say(m) { if (m.flush) this.stop(true); this.q.push(m); this.next(); }
  stop(silent) { this.gen++; this.q = []; this.busy = false; this.onMouth(0); if (!silent) this.onLine(null); }
  async next() {
    if (this.busy || !this.q.length) return; const m = this.q.shift(), g = ++this.gen; this.busy = true; if (m.read) this.onRead(0); this.onLine(m);
    await this.type(m.text.length * 34, k => this.onType(k), g); await this.wait(m.read ? 450 + (m.hold || 0) : m.focus ? 2300 : 950 + m.text.length * 13 + (m.hold || 0), g);
    if (m.read) { await this.type(m.read.length * 58, k => this.onRead(k), g); await this.wait(500, g); }
    if (g !== this.gen) return; this.onMouth(0); this.busy = false; this.onEnd(m); if (!this.q.length) setTimeout(() => { if (g === this.gen && !this.busy) this.onLine(null); }, 2600); this.next();
  }
  type(ms, f, g) { ms /= this.speed; return new Promise(r => { const t0 = performance.now(); const iv = setInterval(() => { if (g !== this.gen) { clearInterval(iv); return r(); } const k = Math.min(1, (performance.now() - t0) / ms); f(k); this.onMouth(k < 1 ? .15 + Math.random() * .8 : 0); if (k >= 1) { clearInterval(iv); r(); } }, 85); }); }
  wait(ms, g) { return new Promise(r => { const e = performance.now() + ms / this.speed; const iv = setInterval(() => { if (g !== this.gen || performance.now() > e) { clearInterval(iv); r(); } }, 50); }); }
}
