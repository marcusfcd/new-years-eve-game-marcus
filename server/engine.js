'use strict';
// Server-authoritative game engine. All rules, scoring, timers and buzzer arbitration live here.
const crypto = require('crypto');
const ROSTER = ['Julia', 'Samantha', 'Joseph', 'Serena', 'Vanessa', 'Marcus', 'Nick', 'Corinna'];
const MAX_PLAYERS = 12;
const DIFF = { Easy: 0, Medium: 1, Hard: 2 };
const TEAM_COLORS = ['#D4AF37', '#C0C6D4', '#2FBF8A', '#D9486B', '#7C8CFF', '#E08A3C'];
const SKITS = ['zoomies', 'rocket', 'dj', 'treats', 'hero', 'giant']; // Nico's one-tap TV animations (public/js/skits.js)
const TEN_LEAD = 11200, TEN_SHOW = 27000; // button countdown: run-up to zero, then Nico's dance
const TEAM_NAMES = ['Gold Rush', 'Silver Sparklers', 'Emerald City', 'Ruby Slippers', 'Midnight Blues', 'Copper Pops'];
const uid = (n = 8) => crypto.randomBytes(n).toString('hex');
const pick = a => a[Math.floor(Math.random() * a.length)];
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const money = n => (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US');
const sayMoney = money;
const REACT = ['👏', '🔥', '😂', '😱', '🎉', '🦴'];
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const clean = (s, n = 40) => String(s == null ? '' : s).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
class GameError extends Error {}
const need = (c, m) => { if (!c) throw new GameError(m); };

const DEFAULTS = {
  mode: 'individual', maxPlayers: 12, allowGuests: true, teamPick: true,
  negative: true, partial: true, questionForm: false, autoAdvance: true, publicRoom: true,
  buzzSeconds: 15, answerSeconds: 12, finalSeconds: 45, wagerSeconds: 60,
  midnightBonus: true, doubleStakes: true, mystery: true, finalFloor: 0, tiebreak: true,
  commentary: 'normal', captionSpeed: 1, sfxVolume: .8, musicVolume: .35, masterVolume: 1, mute: false,
  welcomePlayers: true, graphics: 'high', animation: 'full', nicoParty: true, autoCountdown: false, preset: 'extended',
};
const LIMITS = { maxPlayers: [2, 12], buzzSeconds: [5, 90], answerSeconds: [5, 90], finalSeconds: [30, 60], wagerSeconds: [15, 180], finalFloor: [0, 5000], captionSpeed: [.6, 1.6], sfxVolume: [0, 1], musicVolume: [0, 1], masterVolume: [0, 1] };
const ENUMS = { mode: ['individual', 'teams'], commentary: ['off', 'low', 'normal', 'high'], graphics: ['high', 'low'], animation: ['full', 'reduced'], preset: ['quick', 'standard', 'extended', 'all', 'custom'] };

function eligibleCats(bank) {
  return bank.categories.filter(c => bank.questions.some(q => q.cat === c && q.selected));
}
const PERSONAL = /wrapped|personal|our year|this room|who said/i;
function buildPlan(bank, preset) {
  if (preset === 'all') return [{ name: 'The Whole Year', kind: 'board', mult: 1, cats: eligibleCats(bank) }]; // every category on one board, nothing else
  const cats = eligibleCats(bank);
  const personal = cats.filter(c => PERSONAL.test(c));
  const main = cats.filter(c => !personal.includes(c));
  const n = { quick: [4, 0], standard: [5, 3], extended: [5, 5] }[preset] || [5, 5];
  const rounds = [];
  if (main.length) rounds.push({ name: 'Looking Back at 2026', kind: 'board', mult: 1, cats: main.slice(0, n[0]) });
  if (n[1] && main.length > n[0]) rounds.push({ name: 'The Glitter Round', kind: 'board', mult: 2, cats: main.slice(n[0], n[0] + n[1]) });
  if (personal.length) rounds.push({ name: 'The Personal Round', kind: 'board', mult: 2, cats: personal });
  const f = finalPool(bank);
  const fav = f.find(q => /How many Oscars did One Battle/i.test(q.q)) || f[0];
  if (fav) rounds.push({ name: 'The Final Countdown', kind: 'final', qid: fav.id });
  return rounds;
}
// "Number of rounds" control: n counts every round, the final wager included (a single round has no final).
const BOARD_NAMES = ['Looking Back at 2026', 'The Glitter Round', 'The Sparkle Round', 'The Confetti Round', 'Champagne Round', 'Almost Midnight'];
const maxRounds = bank => Math.min(7, eligibleCats(bank).length + 1);
function planOf(bank, n, qid) {
  const all = eligibleCats(bank), own = all.filter(c => PERSONAL.test(c)), main = all.filter(c => !PERSONAL.test(c)), base = buildPlan(bank, 'extended');
  const fin = n > 1 && base.find(r => r.kind === 'final'); if (fin && bank.questions.some(q => q.id === qid)) fin.qid = qid;
  let b = fin ? n - 1 : n; const solo = b >= 3 && own.length && main.length >= b - 1; if (solo) b--;
  const pool = solo ? main : b > 1 ? [...main.slice(0, Math.max(0, b * 5 - own.length)), ...own] : [...main, ...own], use = pool.slice(0, b * 5), out = [];
  for (let i = 0, at = 0; i < b; i++) { const k = Math.ceil((use.length - at) / (b - i)); out.push({ name: BOARD_NAMES[i], kind: 'board', mult: i ? 2 : 1, cats: use.slice(at, at + k) }); at += k; }
  if (solo) out.push({ name: 'The Personal Round', kind: 'board', mult: 2, cats: own.slice(0, 5) }); if (fin) out.push(fin); return out;
}
// Final and tiebreaker questions come from bank questions that are NOT on tonight's boards.
function finalPool(bank) {
  const un = bank.questions.filter(q => !q.selected);
  const aw = un.filter(q => /award/i.test(q.cat));
  const r = (aw.length ? aw : un).slice().sort((a, b) => (DIFF[b.diff] || 0) - (DIFF[a.diff] || 0));
  return r;
}

class Room {
  constructor(code, bank, hooks) {
    this.h = hooks || {};
    this.s = {
      code, hostToken: uid(16), displayKey: uid(6), created: Date.now(), touched: Date.now(), v: 1,
      settings: { ...DEFAULTS }, phase: 'lobby', paused: false, players: [], teams: [], scores: {}, stats: {},
      bank: JSON.parse(JSON.stringify(bank)), plan: buildPlan(bank, 'extended'), roundIdx: -1, board: null, cur: null, final: null,
      controller: null, timer: null, showLb: false, celebrate: null, log: [], say: null, result: null, usedQ: [], undo: [], tieIds: null, tieWinner: null,
    };
    this._t = null;
  }
  static load(state, hooks) {
    const r = Object.create(Room.prototype); r.h = hooks || {}; r.s = state; r._t = null;
    if (r.s.celebrate && r.s.celebrate.ten) { r.s.celebrate = null; r.s.recovered = r.s.paused; } // a restart cut the button countdown short
    r.s.settings = { ...DEFAULTS, ...r.s.settings };
    r.s.players.forEach(p => { p.connected = false; });
    if (r.s.timer && !r.s.paused) { r.s.timer.left = Math.max(3000, r.s.timer.end - Date.now()); r.s.paused = true; r.s.recovered = true; }
    return r;
  }
  destroy() { clearTimeout(this._t); clearTimeout(this._ten); }
  changed() { this.s.v++; this.s.touched = Date.now(); this.h.change && this.h.change(this); }

  /* ---------- lookup ---------- */
  P(id) { return this.s.players.find(p => p.id === id); }
  T(id) { return this.s.teams.find(t => t.id === id); }
  get teamMode() { return this.s.settings.mode === 'teams'; }
  ent(pid) { const p = this.P(pid); return this.teamMode ? (p && p.team) : pid; }
  entities() { return this.teamMode ? this.s.teams.filter(t => this.s.players.some(p => p.team === t.id)).map(t => t.id) : this.s.players.map(p => p.id); }
  ename(e) { const t = this.T(e); if (t) return t.name; const p = this.P(e); return p ? p.name : '—'; }
  score(e) { return this.s.scores[e] || 0; }
  Q(id) { return this.s.bank.questions.find(q => q.id === id); }
  ranked() {
    const es = this.entities();
    return es.slice().sort((a, b) => this.score(b) - this.score(a) || (this.s.tieWinner === b) - (this.s.tieWinner === a) || es.indexOf(a) - es.indexOf(b));
  }
  rankOf(e) { const w = this.s.tieWinner; const sc = this.score(e); return 1 + this.entities().filter(x => this.score(x) > sc || (this.score(x) === sc && w && x === w && e !== w)).length; }
  round() { return this.s.plan[this.s.roundIdx]; }
  st(pid) { return this.s.stats[pid] || (this.s.stats[pid] = { correct: 0, wrong: 0, buzzes: 0, ms: [], won: 0, bestWager: 0, deficit: 0, streak: 0, bestStreak: 0 }); }

  /* ---------- timers ---------- */
  setTimer(kind, ms, hidden) {
    clearTimeout(this._t); this.s.timer = { kind, end: Date.now() + ms, total: ms, hidden: !!hidden };
    this._t = setTimeout(() => this.fire(kind), ms);
  }
  clearTimer() { clearTimeout(this._t); this._t = null; this.s.timer = null; }
  fire(kind) {
    if (!this.s.timer || this.s.timer.kind !== kind || this.s.paused) return;
    this.s.timer = null;
    try { this.onTimer(kind); } catch (e) { if (!(e instanceof GameError)) console.error('timer', kind, e); }
    this.changed();
  }
  onTimer(kind) {
    const c = this.s.cur;
    if (kind === 'gate') return this.gateDone();
    if (kind === 'start') return this.intro();
    if (kind === 'roulette') return this.enterRound(this.s.roundIdx + 1);
    if (kind === 'buzz') return this.reveal(null);
    if (kind === 'answer') { c.timeUp = true; this.fx('timeup'); }
    if (kind === 'stake') { c.stake = c.stake == null ? Math.min(c.value, this.stakeMax()) : c.stake; return this.askQuestion(); }
    if (kind === 'party') return this.partyEnd();
    if (kind === 'back') return this.backToBoard();
    if (kind === 'wager') return this.lockWagers();
    if (kind === 'final') return this.lockFinal();
    if (kind === 'ceremony') return this.ceremonyNext();
  }
  pause() { if (this.s.paused) return; this.s.paused = true; if (this.s.timer) { this.s.timer.left = Math.max(500, this.s.timer.end - Date.now()); clearTimeout(this._t); } }
  resume() {
    if (!this.s.paused) return; this.s.paused = false; this.s.recovered = false;
    const g = this.s.gate; if (g && this.s.say && this.s.say.id === g.id && this.s.phase !== 'intro') return this.gate(this.s.say.text, g.next, { read: this.s.say.read, hold: this.s.say.hold }); // show the interrupted line again
    const t = this.s.timer; if (t) { const total = t.total; this.setTimer(t.kind, t.left || 3000, t.hidden); this.s.timer.total = total; }
  }

  /* ---------- presenter ---------- */
  say(text, o = {}) {
    const S = this.s.settings, level = { off: 0, low: 1, normal: 2, high: 3 }[S.commentary];
    if ((o.lvl || 0) > level) return null;
    const m = { id: uid(4), text, flush: !!o.flush, gate: !!o.gate, focus: o.focus || null, read: o.read || null, hold: o.hold || 0, at: Date.now() };
    this.s.say = m; this.h.say && this.h.say(this, m); return m;
  }
  fx(name, data) { this.h.fx && this.h.fx(this, { name, ...(data || {}) }); }
  // Speak, then move on when the TV reports the line has finished (or a safe fallback time passes).
  gate(text, next, o = {}) {
    const m = this.say(text, { flush: true, ...o, gate: true });
    this.s.gate = { id: m.id, next, at: Date.now(), min: Math.min(2200, (text + (o.read || '')).length * 16) };
    const talking = this.h.hasDisplay && this.h.hasDisplay(this), len = (text + (o.read || '')).length;
    this.setTimer('gate', o.ms || (talking ? 6000 + (o.hold || 0) + len * 100 / this.s.settings.captionSpeed : 1800 + len * 55), true);
  }
  narrationDone(id) {
    const g = this.s.gate; if (!g || g.id !== id || this.s.paused) return false;
    const wait = g.at + g.min - Date.now();
    if (wait > 0) { this.setTimer('gate', wait, true); return true; }
    this.gateDone(); this.changed(); return true;
  }
  gateDone() {
    const g = this.s.gate; if (!g) return; this.s.gate = null; this.clearTimer();
    ({
      roulette: () => this.startRoulette(), board: () => this.openBoard(), buzz: () => this.openBuzzers(), solo: () => this.soloAnswer(),
      wager: () => { this.setTimer('wager', this.s.settings.wagerSeconds * 1000); this.s.final.open = true; },
      final: () => { this.s.final.open = true; this.setTimer('final', this.s.settings.finalSeconds * 1000); this.fx('thinking'); },
      back: () => this.scheduleBack(), none: () => {},
    }[g.next] || (() => {}))();
  }
  log(text, delta, e) { this.s.log.unshift({ t: Date.now(), text, delta: delta || 0, e: e || null }); this.s.log.length = Math.min(this.s.log.length, 80); }

  /* ---------- lobby ---------- */
  join({ token, char, guestName }) {
    let p = token && this.s.players.find(x => x.token === token);
    if (p && !char) { p.connected = true; this.changed(); return p; }
    const S = this.s.settings;
    const isGuest = char === 'guest';
    need(isGuest || ROSTER.includes(char), 'Pick a character from the list.');
    const taken = this.s.players.find(x => x.char === char && !isGuest);
    if (taken && taken !== p) {
      need(!taken.token, `${char} is already taken. Pick someone else.`); // seat is free only if the host released it or added it without a phone
      need(!p, 'You already have a character.');
      taken.token = uid(16); taken.connected = true; taken.noPhone = false; this.announceJoin(taken); this.changed(); return taken;
    }
    const name = isGuest ? clean(guestName, 14) : char;
    if (isGuest) { need(S.allowGuests, 'Guest seats are turned off.'); need(name.length > 1, 'Type your name first.'); need(!this.s.players.some(x => x !== p && x.name.toLowerCase() === name.toLowerCase()) && !ROSTER.some(r => r.toLowerCase() === name.toLowerCase()), 'That name is taken.'); }
    if (p) { need(this.s.phase === 'lobby', 'You can only switch characters in the lobby.'); p.char = isGuest ? 'guest' : char; p.name = name; p.ready = false; this.changed(); return p; }
    p = this.addPlayer(isGuest ? 'guest' : char, name, uid(16)); p.connected = true; this.announceJoin(p); this.changed(); return p;
  }
  addPlayer(char, name, token) {
    need(this.s.players.length < Math.min(MAX_PLAYERS, this.s.settings.maxPlayers), 'The room is full.');
    const p = { id: uid(4), token: token || null, char, name, connected: false, noPhone: !token, ready: !token, team: null, joined: Date.now() };
    this.s.players.push(p);
    this.s.players.sort((a, b) => (ROSTER.indexOf(a.char) + 1 || 99) - (ROSTER.indexOf(b.char) + 1 || 99) || a.joined - b.joined);
    if (this.teamMode && this.s.teams.length) { const cnt = t => this.s.players.filter(x => x.team === t.id).length; p.team = this.s.teams.slice().sort((a, b) => cnt(a) - cnt(b))[0].id; }
    return p;
  }
  announceJoin(p) {
    this.fx('join', { id: p.id });
    if (this.s.settings.welcomePlayers && this.s.phase === 'lobby') this.say(pick([`${p.name} is here! Tail officially wagging.`, `Welcome, ${p.name}! Did you bring snacks?`, `It's ${p.name}! Best smell in the room.`, `Sit, ${p.name}. Good human.`]), { lvl: 1, focus: p.id });
  }
  setConnected(pid, on) { const p = this.P(pid); if (p && p.connected !== on) { p.connected = on; this.changed(); } }

  makeTeams(n) {
    n = clamp(n | 0, 2, 6); const old = this.s.teams;
    this.s.teams = Array.from({ length: n }, (_, i) => old[i] || { id: 't' + uid(3), name: TEAM_NAMES[i], color: TEAM_COLORS[i], captain: null });
    this.s.players.forEach(p => { if (!this.T(p.team)) p.team = null; });
  }
  randomTeams(sizes) {
    const ps = shuffle(this.s.players); let i = 0;
    if (sizes && sizes.length) sizes.forEach((n, t) => { for (let k = 0; k < n && i < ps.length; k++) ps[i++].team = this.s.teams[t].id; });
    while (i < ps.length) { const cnt = t => this.s.players.filter(x => x.team === t.id && ps.indexOf(x) < i).length; ps[i].team = this.s.teams.slice().sort((a, b) => cnt(a) - cnt(b))[0].id; i++; }
    this.fixCaptains(); this.fx('teams');
  }
  fixCaptains() { this.s.teams.forEach(t => { const m = this.s.players.filter(p => p.team === t.id); if (!m.some(p => p.id === t.captain)) t.captain = m[0] ? m[0].id : null; }); }

  /* ---------- start / rounds ---------- */
  start() {
    need(this.s.phase === 'lobby', 'The game has already started.');
    need(this.s.players.length >= 2, 'You need at least two contestants.');
    const filled = r => r.kind !== 'board' || r.cats.some(c => this.s.bank.questions.some(q => q.cat === c && q.selected));
    need(this.s.plan.length, 'Add at least one round.'); need(this.s.plan.some(r => r.kind === 'board' && filled(r)), 'Put at least one category in a round first.'); this.s.plan = this.s.plan.filter(filled); // empty rounds are skipped
    this.s.plan.forEach(r => { if (r.kind === 'board') need(r.cats.length && r.cats.some(c => this.s.bank.questions.some(q => q.cat === c && q.selected)), `“${r.name}” has no questions.`); else need(this.Q(r.qid), 'Choose a Final Countdown question.'); });
    if (this.teamMode) {
      need(this.s.teams.length >= 2, 'Create at least two teams.');
      need(this.s.players.every(p => p.team), 'Everyone needs a team first.'); this.fixCaptains();
      need(this.entities().length >= 2, 'At least two teams need players.');
    }
    this.s.scores = {}; this.s.stats = {}; this.s.usedQ = []; this.s.log = []; this.s.undo = []; this.s.roundIdx = -1; this.s.tieWinner = null; this.s.tieIds = null; this.s.result = null;
    this.entities().forEach(e => { this.s.scores[e] = 0; }); this.s.players.forEach(p => this.st(p.id));
    this.s.phase = 'countdown'; this.s.startedAt = Date.now(); this.s.partied = false; this.s.halfAt = Math.ceil(this.s.plan.filter(r => r.kind === 'board').reduce((a, r) => a + r.cats.reduce((x, c) => x + Math.min(5, this.s.bank.questions.filter(q => q.cat === c && q.selected).length), 0), 0) / 2); this.fx('countdown'); this.setTimer('start', 5600);
  }
  intro() {
    this.clearTimer(); this.s.phase = 'intro'; const n = this.s.players.length;
    this.say(`Happy New Year's Eve! I'm Nico, I'm a very good boy, and I'm your host tonight.`, { flush: true });
    this.say(`${n} contestants. Zero treats for second place. Only one ${this.teamMode ? 'winning team' : 'champion'}. Let's meet them!`);
    if (this.teamMode) this.s.teams.filter(t => this.entities().includes(t.id)).forEach(t => { this.say(`Playing for ${t.name}!`); this.s.players.filter(p => p.team === t.id).forEach(p => this.say(`${p.name}!`, { focus: p.id })); });
    else this.s.players.forEach(p => this.say(`${p.name}!`, { focus: p.id }));
    this.say(`Pick a tile. Read the question. Buzz when your phone turns gold. First one in gets to answer.${this.s.settings.negative ? ' Get it right, the money is yours. Get it wrong, and it costs you.' : ' Get it right, and the money is yours.'}`);
    this.gate(`Paws on buzzers! Let's see who goes first.`, 'roulette', { flush: false, ms: 42000 + n * 3500 });
  }
  startRoulette() {
    const who = pick(this.s.players); this.s.controller = who.id; this.s.phase = 'roulette'; this.fx('roulette', { id: who.id });
    this.setTimer('roulette', 7000, true); this.log(`${who.name} picks first`);
  }
  enterRound(i) {
    this.clearTimer(); this.s.gate = null; this.s.cur = null; this.s.showLb = false; this.s.undo = [];
    if (i >= this.s.plan.length) return this.checkTie();
    this.s.roundIdx = i; const r = this.round();
    if (r.kind === 'final') return this.enterFinal();
    const S = this.s.settings;
    const cats = r.cats.map(c => ({ name: c, tiles: this.s.bank.questions.filter(q => q.cat === c && q.selected && !this.s.usedQ.includes(q.id)).sort((a, b) => (a.slot || 9) - (b.slot || 9) || (DIFF[a.diff] || 0) - (DIFF[b.diff] || 0)).slice(0, 5).map((q, k) => ({ id: uid(3), qid: q.id, value: (k + 1) * 100 * r.mult, special: null, used: false, by: null })) })).filter(c => c.tiles.length);
    const all = cats.flatMap(c => c.tiles);
    const pool = shuffle(all.filter(t => t.value >= 200 * r.mult));
    if (all.length > 5) { if (S.midnightBonus && pool.length) pool.pop().special = 'midnight'; if (S.doubleStakes && pool.length) pool.pop().special = 'stakes'; if (S.mystery && pool.length) pool.pop().special = 'mystery'; }
    this.s.board = { cats }; this.s.phase = 'roundIntro'; this.s.roundStats = { correct: 0, wrong: 0 };
    const ctl = this.P(this.s.controller);
    const intro = i === 0 ? `Round one! ${r.name}.` : `It's time for round ${i + 1}. ${r.name}!`;
    this.fx('round');
    this.gate(`${intro}${r.mult > 1 ? ` The money is worth ${r.mult === 2 ? 'double' : r.mult + ' times as much'}.` : ''} ${ctl ? `${ctl.name}, you're in control of the board. Where are we going first?` : ''}`, 'board', { hold: 1200 + cats.length * 450 });
  }
  openBoard() {
    this.clearTimer(); this.s.gate = null; this.s.cur = null; this.s.showLb = false;
    if (!this.s.board || this.s.board.cats.every(c => c.tiles.every(t => t.used))) return this.endRound();
    this.s.phase = 'board';
  }
  endRound() {
    this.clearTimer(); this.s.gate = null; this.s.cur = null; this.s.phase = 'roundEnd'; const [a, b] = this.ranked(), rs = this.s.roundStats || { correct: 0, wrong: 0 };
    this.fx('round'); const next = this.s.plan[this.s.roundIdx + 1];
    this.say(`That's the end of ${this.round().name}! ${rs.correct} correct answers and ${rs.wrong} misses. ${a ? (b && this.score(a) === this.score(b) ? `It's a tie at the top, at ${sayMoney(this.score(a))}!` : `${this.ename(a)} ${this.T(a) ? 'lead' : 'leads'} with ${sayMoney(this.score(a))}.`) : ''}${next ? ` Coming up next, ${next.name}.` : ''}`, { flush: true });
  }

  /* ---------- question flow ---------- */
  tile(id) { for (const c of this.s.board.cats) { const t = c.tiles.find(x => x.id === id); if (t) return { c, t }; } }
  selectTile(id, pid) {
    need(this.s.phase === 'board', 'The board is not open right now.'); need(!this.s.paused, 'The game is paused.');
    const f = this.s.board && this.tile(id); need(f, 'That tile does not exist.'); need(!f.t.used, 'That question has been played.');
    if (pid) need(this.canPick(pid), 'It is not your turn to pick.');
    this.snapshot('pick'); f.t.used = true; this.s.usedQ.push(f.t.qid); this.s.showLb = false;
    const q = this.Q(f.t.qid);
    this.s.cur = { tile: id, qid: q.id, cat: f.c.name, base: f.t.value, value: f.t.value, special: f.t.special, twist: null, locked: [], buzz: null, order: [], stake: null, solo: null, media: null, clue: 0, noRisk: false };
    const c = this.s.cur; this.fx('select', { tile: id });
    if (c.special === 'mystery') { c.twist = pick(['triple', 'safe', 'solo']); if (c.twist === 'triple') c.value *= 3; if (c.twist === 'safe') c.noRisk = true; if (c.twist === 'solo') { c.value *= 2; c.solo = this.ent(this.s.controller); } }
    if (c.special === 'midnight') c.value *= 2;
    if (c.special === 'stakes') {
      c.solo = this.ent(this.s.controller); this.s.phase = 'stake'; this.fx('special', { kind: 'stakes' });
      this.say(`Double Stakes! ${this.ename(c.solo)}, lock in a secret wager on your phone.`, { flush: true });
      this.setTimer('stake', this.s.settings.wagerSeconds * 1000); return;
    }
    if (c.special) this.fx('special', { kind: c.special });
    this.askQuestion();
  }
  stakeMax() { const top = 500 * ((this.round() || {}).mult || 1); return Math.max(top, this.score(this.s.cur.solo)); }
  setStake(pid, amt) {
    const c = this.s.cur; need(this.s.phase === 'stake' && c, 'No wager needed right now.');
    if (pid) need(this.ent(pid) === c.solo, 'Only the contestant who picked can wager.');
    amt = Math.round(Number(amt)); need(Number.isFinite(amt) && amt >= 5 && amt <= this.stakeMax(), `Wager between $5 and ${money(this.stakeMax())}.`);
    c.stake = amt; this.clearTimer(); this.askQuestion();
  }
  askQuestion() {
    const c = this.s.cur, q = this.Q(c.qid); this.s.phase = 'reveal'; this.clearTimer(); c.buzz = null;
    const pre = c.special === 'stakes' ? 'The wager is locked in.' : c.special === 'midnight' ? `${c.cat}. And that's the Midnight Bonus! Double the money, for ${sayMoney(c.value)}.`
      : c.special === 'mystery' ? `${c.cat}. You found the Mystery Box! ${c.twist === 'triple' ? `Triple value, for ${sayMoney(c.value)}.` : c.twist === 'safe' ? `No risk. A wrong answer costs nothing.` : `Solo shot. Only ${this.ename(c.solo)} can answer, for ${sayMoney(c.value)}.`}` : `${c.cat}, for ${sayMoney(c.value)}.`;
    this.gate(pre, c.solo ? 'solo' : 'buzz', { read: q.q, hold: c.special === 'midnight' || c.special === 'mystery' ? 3300 : 0 });
  }
  openBuzzers() {
    const c = this.s.cur; need(c && ['reveal', 'answering', 'open', 'closed'].includes(this.s.phase), 'There is no question to buzz on.');
    this.s.gate = null; this.s.phase = 'open'; c.buzz = null; c.timeUp = false; c.openAt = Date.now(); c.round = (c.round || 0) + 1; this.fx('buzzopen');
    const q = this.Q(c.qid); this.setTimer('buzz', (q.timer || this.s.settings.buzzSeconds) * 1000);
  }
  soloAnswer() { const c = this.s.cur; const pid = this.teamMode ? (this.ent(this.s.controller) === c.solo ? this.s.controller : (this.T(c.solo) || {}).captain) : c.solo; this.s.phase = 'answering'; c.buzz = { pid, ms: 0, id: uid(4), solo: true }; this.setTimer('answer', Math.max(20, this.s.settings.answerSeconds) * 1000); }
  canPick(pid) { const p = this.P(pid), k = this.P(this.s.controller); if (!p) return false; if (!k) return true; return p.id === k.id || (this.teamMode && p.team && p.team === k.team); }
  canBuzz(pid) { const c = this.s.cur; return !!(this.s.phase === 'open' && !this.s.paused && c && !c.buzz && this.P(pid) && this.ent(pid) && !c.locked.includes(this.ent(pid)) && (!this.s.tieIds || this.s.tieIds.includes(this.ent(pid)))); }
  // Node runs this synchronously on one thread, so check-and-set is atomic: exactly one winner, decided by arrival at the server.
  buzz(pid, byHost) {
    const c = this.s.cur; const now = Date.now();
    if (this.s.phase === 'answering' && c && c.buzz && !c.buzz.solo && !byHost && now - c.buzz.at < 3000 && !c.order.some(o => o.pid === pid && o.round === c.round) && !c.locked.includes(this.ent(pid))) { c.order.push({ pid, ms: now - c.openAt, round: c.round }); this.changed(); }
    need(this.canBuzz(pid), this.s.phase === 'answering' ? 'Someone beat you to it.' : 'Buzzers are locked.');
    const ms = now - c.openAt; c.buzz = { pid, ms, id: uid(4), at: now }; c.order.push({ pid, ms, round: c.round });
    if (!byHost) { const st = this.st(pid); st.buzzes++; st.ms.push(ms); }
    this.s.phase = 'answering'; this.setTimer('answer', this.s.settings.answerSeconds * 1000);
    const n = this.P(pid).name; this.fx('buzz', { id: pid, ms: byHost ? 0 : ms });
    this.say(pick([`${n} was fastest!`, `${n}! Speak!`, `${n} is in!`, `Good reflexes, ${n}. Go!`]), { flush: true, lvl: 1 }); this.changed(); return ms;
  }
  snapshot(label) {
    const { undo, bank, say, players, ...rest } = this.s;
    undo.push(JSON.stringify({ label, rest: { ...rest, timer: null, gate: null }, ready: null })); if (undo.length > 25) undo.shift();
  }
  undo() {
    const u = this.s.undo.pop(); need(u, 'Nothing to undo.'); const { rest } = JSON.parse(u); this.clearTimer();
    const keep = ['hostToken', 'displayKey', 'settings', 'celebrate', 'teams', 'code', 'v', 'touched'];
    for (const k in rest) if (!keep.includes(k)) this.s[k] = rest[k];
    this.s.timer = null; this.s.gate = null; this.s.paused = false; this.fx('undo'); this.log('Undo');
    this.say('Rewind! Pretend that never happened.', { flush: true, lvl: 2 });
    this.rearm();
  }
  // Undo clears every timer. Phases that move on by themselves need theirs back, or the show would sit still.
  rearm() {
    const c = this.s.cur, gone = x => x && !this.entities().includes(x); if (!this.P(this.s.controller)) this.s.controller = (this.s.players[0] || {}).id || null;
    if (c && !c.revealed && (gone(c.solo) || (c.solo && c.buzz && !this.P(c.buzz.pid)))) return this.reveal(null, 'They have left the game, so we move on.'); // the undone step belonged to someone who was removed since
    if (c && c.buzz && !this.P(c.buzz.pid)) { c.buzz = null; if (this.s.phase === 'answering') this.s.phase = 'closed'; }
    const p = this.s.phase, f = this.s.final;
    if (p === 'countdown') this.setTimer('start', 1500); else if (p === 'intro') this.gate(`Paws on buzzers! Let's see who goes first.`, 'roulette', { flush: false }); else if (p === 'roulette') this.setTimer('roulette', 1500, true);
    else if (p === 'roundIntro') this.gate(`${this.round().name}. Here we go!`, 'board'); else if (p === 'party') this.partyEnd(); else if (p === 'results' && this.s.result.step < 5) this.setTimer('ceremony', 3000, true); else if (p === 'answer') this.scheduleBack();
    else if (p === 'stake') this.setTimer('stake', this.s.settings.wagerSeconds * 1000); else if (p === 'finalWager') { f.open = true; this.setTimer('wager', this.s.settings.wagerSeconds * 1000); } else if (p === 'finalQuestion') { f.open = true; this.setTimer('final', this.s.settings.finalSeconds * 1000); }
  }
  addScore(e, d, why) {
    const before = this.ranked()[0], bs = this.score(before); this.s.scores[e] = this.score(e) + d; this.log(why, d, e);
    const top = Math.max(...this.entities().map(x => this.score(x)));
    this.s.players.forEach(p => { const x = this.ent(p.id); if (x) { const s = this.st(p.id); s.deficit = Math.max(s.deficit, top - this.score(x)); } });
    this.fx('score', { e, d }); const now = this.ranked()[0];
    return { newLead: d > 0 && now === e && before !== e && this.score(e) > bs };
  }
  judge(ok, bid) {
    const c = this.s.cur; need(this.s.phase === 'answering' && c && c.buzz, 'Nobody is answering right now.');
    need(!bid || bid === c.buzz.id, 'That answer was already judged.');
    this.snapshot('judge'); this.clearTimer(); this.s.gate = null;
    const pid = c.buzz.pid, p = this.P(pid), e = this.ent(pid), st = this.st(pid); let v = c.special === 'stakes' ? c.stake : c.value;
    if (ok === 'partial') v = Math.round(v / 2);
    if (this.s.tieIds) { if (ok) { this.s.tieWinner = e; st.correct++; this.fx('correct', { id: pid, d: 0 }); this.log(`${p.name} wins the tiebreaker`, 0, e); this.s.tieIds = null; return this.reveal(pid, `${p.name}, that is correct! And that wins the tiebreaker!`); } }
    if (ok) {
      st.correct++; st.streak = (st.streak || 0) + 1; st.bestStreak = Math.max(st.bestStreak || 0, st.streak); st.won += v; if (this.s.roundStats) this.s.roundStats.correct++; if (c.special === 'stakes') st.bestWager = Math.max(st.bestWager, v); const { newLead } = this.addScore(e, v, `${p.name} — ${c.cat}`);
      this.markTile(pid); this.s.controller = pid; this.fx('correct', { id: pid, d: v, lead: newLead, streak: st.streak });
      let line = ok === 'partial' ? `${p.name}, we'll give you half! ${sayMoney(v)}.` : pick([`Good human! ${sayMoney(v)} for ${p.name}!`, `Yes! ${p.name} fetches ${sayMoney(v)}!`, `Correct! Treat for ${p.name}: ${sayMoney(v)}!`, `${p.name} nailed it! ${sayMoney(v)}!`]);
      const lvl = { off: 0, low: 1, normal: 2, high: 3 }[this.s.settings.commentary];
      if (newLead && lvl >= 2) line += ` ${this.ename(e)} ${this.T(e) ? 'take' : 'takes'} the lead!`;
      else if (lvl >= 3) { const top = this.ranked()[0], gap = this.score(top) - this.score(e); if (gap > 0) line += ` Only ${sayMoney(gap)} away from the lead.`; }
      return this.reveal(pid, line);
    }
    st.wrong++; st.streak = 0; if (this.s.roundStats) this.s.roundStats.wrong++; const lose = !this.s.tieIds && !c.noRisk && (this.s.settings.negative || c.special === 'stakes');
    if (lose) this.addScore(e, -v, `${p.name} — ${c.cat}`); else this.log(`${p.name} missed — ${c.cat}`, 0, e);
    c.locked.push(e); this.fx('wrong', { id: pid, d: lose ? -v : 0 });
    const left = this.entities().filter(x => !c.locked.includes(x) && (!this.s.tieIds || this.s.tieIds.includes(x)));
    if (c.solo || !left.length) return this.reveal(null, `${pick(['Ruff one', 'Wrong tree', 'Not quite'])}, ${p.name}.`);
    c.buzz = null; this.openBuzzers();
    this.say(`${pick([`Ruff one, ${p.name}.`, `Wrong tree, ${p.name}.`, `Not it, ${p.name}.`])} ${left.length === 1 ? `${this.ename(left[0])}, it's your chance to steal!` : 'Anyone else?'}`, { flush: true, lvl: 1 });
  }
  markTile(pid) { const f = this.s.board && this.s.cur && this.s.cur.tile && this.tile(this.s.cur.tile); if (f) f.t.by = pid; }
  reveal(pid, line) {
    const c = this.s.cur; need(c, 'There is no question on screen.'); const q = this.Q(c.qid);
    this.clearTimer(); this.s.gate = null; this.s.phase = 'answer'; c.revealed = true; c.winner = pid || null; if (!pid) { c.buzz = null; this.fx('reveal'); }
    this.gate(line || pick(['Nobody? I knew that one.', 'That one ran away from us.', 'No takers? More treats for me.']), 'back', { hold: 1500 + (q.explain || '').length * 45, ms: 9000 + (line || '').length * 80 + (q.explain || '').length * 60 });
  }
  scheduleBack() { if (this.s.settings.autoAdvance) this.setTimer('back', 3500, true); }
  backToBoard() {
    const tie = this.s.cur && this.s.cur.tie; this.clearTimer(); this.s.gate = null;
    if (tie) { this.s.cur = null; return this.s.tieWinner ? this.finish() : this.tiebreaker(); }
    this.openBoard();
    if (this.s.phase === 'board' && this.s.settings.nicoParty && !this.s.partied && this.s.usedQ.length >= this.s.halfAt) return this.party();
    if (this.s.phase === 'board') { const p = this.P(this.s.controller); const left = this.s.board.cats.flatMap(c => c.tiles).filter(t => !t.used).length; if (p) this.say(left === 1 ? `Last tile of the round. ${p.name}, it's yours.` : pick([`${p.name}, you have the leash. Pick a tile.`, `Your pick, ${p.name}.`, `Fetch us a question, ${p.name}.`]), { lvl: 2 }); }
  }

  // Nico's New Year party: once per game the show stops, he celebrates, and play picks up where it was.
  party() { this.s.partyBack = this.s.phase; this.s.partied = true; this.s.phase = 'party'; this.s.showLb = false; this.fx('party'); this.setTimer('party', 36000, true); }
  // The organizer's countdown button: works at any moment, freezes the game, then hands it back exactly as it was.
  tenStart() {
    const S = this.s; need(!S.celebrate, 'A countdown is already running.'); if (S.phase === 'party') this.partyEnd();
    const held = S.paused; this.pause(); if (!['lobby', 'results'].includes(S.phase)) S.partied = true;
    S.celebrate = { ten: true, held, target: Date.now() + TEN_LEAD }; this.fx('hush');
    clearTimeout(this._ten); this._ten = setTimeout(() => { this.celebrateEnd(); this.changed(); }, TEN_LEAD + TEN_SHOW);
  }
  celebrateEnd() { clearTimeout(this._ten); const c = this.s.celebrate; this.s.celebrate = null; if (!c || !c.held) this.resume(); }
  partyEnd() { this.clearTimer(); this.fx('partyend'); const b = this.s.partyBack; this.s.partyBack = null; this.s.phase = b || 'board'; }

  /* ---------- final wager ---------- */
  enterFinal() {
    const q = this.Q(this.round().qid); need(q, 'The final question is missing.'); const floor = this.s.settings.finalFloor;
    this.s.board = null; this.s.cur = null; const es = this.entities().filter(e => Math.max(this.score(e), floor) > 0);
    if (!es.length) { this.say(`Nobody has any money left to wager, so we're going straight to the results!`, { flush: true }); return this.checkTie(); }
    this.s.final = { qid: q.id, cat: q.cat, ents: es, pre: Object.fromEntries(es.map(e => [e, this.score(e)])), wagers: {}, answers: {}, drafts: {}, order: es.slice().sort((a, b) => this.score(a) - this.score(b)), idx: -1, shown: false, judged: {}, open: false };
    this.s.usedQ.push(q.id); this.s.phase = 'finalWager'; this.fx('final');
    this.gate(`One question left. Check the category, then wager on your phone.`, 'wager');
  }
  finalMax(e) { return Math.max(0, this.score(e), this.s.settings.finalFloor); }
  finalActor(pid) { const e = this.ent(pid), f = this.s.final; need(f && f.ents.includes(e), 'You are sitting this one out.'); if (this.teamMode) { const cap = this.P(this.T(e).captain); need(!cap || cap.id === pid || !cap.connected, `Only your captain, ${cap && cap.name}, can submit.`); } return e; }
  setWager(e, amt) {
    const f = this.s.final; need(this.s.phase === 'finalWager' && f, 'Wagers are closed.'); need(f.ents.includes(e), 'You are sitting this one out.'); need(f.wagers[e] == null, 'Your wager is already locked in.');
    amt = Math.round(Number(amt)); need(Number.isFinite(amt) && amt >= 0 && amt <= this.finalMax(e), `Wager between $0 and ${money(this.finalMax(e))}.`);
    f.wagers[e] = amt; this.fx('locked'); if (f.ents.every(x => f.wagers[x] != null)) this.lockWagers();
  }
  lockWagers() {
    const f = this.s.final; need(this.s.phase === 'finalWager', 'Not taking wagers.'); f.ents.forEach(e => { if (f.wagers[e] == null) f.wagers[e] = 0; });
    this.clearTimer(); this.s.gate = null; f.open = false; this.s.phase = 'finalQuestion'; this.fx('reveal'); const q = this.Q(f.qid);
    this.gate(`Wagers locked! Last question. You get ${this.s.settings.finalSeconds} seconds. Good luck.`, 'final', { read: q.q });
  }
  setFinalAnswer(e, text, draft) {
    const f = this.s.final; need(this.s.phase === 'finalQuestion' && f && f.open, 'Answers are closed.'); need(f.ents.includes(e), 'You are sitting this one out.'); need(f.answers[e] == null, 'Your answer is locked in.');
    text = clean(text, 120); if (draft) { f.drafts[e] = text; return false; }
    need(text, 'Type an answer first.'); f.answers[e] = text; this.fx('locked'); if (f.ents.every(x => f.answers[x] != null)) this.lockFinal(); return true;
  }
  lockFinal() {
    const f = this.s.final; need(this.s.phase === 'finalQuestion', 'Not taking answers.'); f.ents.forEach(e => { if (f.answers[e] == null) f.answers[e] = f.drafts[e] || ''; });
    this.clearTimer(); this.s.gate = null; f.open = false; this.s.phase = 'finalReveal'; f.idx = -1; this.fx('timeup'); this.say(`Time's up! Pens down. Let's see how everybody did.`, { flush: true }); this.finalNext();
  }
  finalNext() {
    const f = this.s.final; need(this.s.phase === 'finalReveal', 'Not in the final reveal.');
    if (f.idx >= 0 && f.idx < f.order.length) need(f.judged[f.order[f.idx]] != null, 'Judge this answer first.');
    f.idx++;
    if (f.idx >= f.order.length) { if (!f.shown) { f.shown = true; this.fx('reveal'); this.say(`And the correct answer is: ${this.Q(f.qid).a}!`, { flush: true }); return; } return this.checkTie(); }
    const e = f.order[f.idx], a = f.answers[e]; this.fx('final'); this.say(`${this.ename(e)}, with ${sayMoney(f.pre[e])}. ${a ? `Your answer was: ${a}.` : 'No answer.'}`, { focus: this.teamMode ? null : e });
  }
  judgeFinal(ok) {
    const f = this.s.final; need(this.s.phase === 'finalReveal' && f && f.idx >= 0 && f.idx < f.order.length, 'Nothing to judge.'); const e = f.order[f.idx]; need(f.judged[e] == null, 'Already judged.');
    this.snapshot('final'); f.judged[e] = !!ok; const w = f.wagers[e], n = this.ename(e); const { newLead } = this.addScore(e, ok ? w : -w, `${n} — Final Countdown`);
    const who = this.teamMode ? this.T(e).captain : e; if (who) { const s = this.st(who); ok ? s.correct++ : s.wrong++; if (ok) s.bestWager = Math.max(s.bestWager, w); }
    this.fx(ok ? 'correct' : 'wrong', { id: who, d: ok ? w : -w });
    this.say(ok ? `That's right! A wager of ${sayMoney(w)} takes ${n} to ${sayMoney(this.score(e))}!${newLead ? ` ${n} moves into first place!` : ''}` : `That's not it. ${n} wagered ${sayMoney(w)}${w > f.pre[e] / 2 && w ? '. That was a risky one' : ''}, and finishes with ${sayMoney(this.score(e))}.`, { flush: true });
  }
  checkTie() {
    const r = this.ranked(), top = this.score(r[0]); const tied = r.filter(e => this.score(e) === top);
    if (this.s.settings.tiebreak && tied.length > 1 && !this.s.tieWinner) { this.s.tieIds = tied; return this.tiebreaker(true); } this.finish();
  }
  tiebreaker(first) {
    const fresh = x => !this.s.usedQ.includes(x.id), q = finalPool(this.s.bank).find(fresh) || shuffle(this.s.bank.questions.filter(x => !x.selected && fresh(x)))[0]; if (!q || !this.s.tieIds) return this.finish(); this.s.usedQ.push(q.id);
    this.s.cur = { tile: null, tie: true, qid: q.id, cat: q.cat, base: 0, value: 0, special: null, locked: [], buzz: null, order: [], stake: null, solo: null }; this.s.phase = 'reveal'; this.fx('special', { kind: 'tie' });
    this.gate(`${first ? `We have a tie! ${this.s.tieIds.map(e => this.ename(e)).join(' and ')}, this is sudden death. First correct answer wins it all.` : 'Still tied! Here comes another one.'}`, 'buzz', { read: q.q });
  }

  /* ---------- results ---------- */
  awards() {
    const ps = this.s.players.map(p => { const s = this.st(p.id), n = s.correct + s.wrong; return { p, s, n, acc: n ? s.correct / n : 0, avg: s.ms.length ? s.ms.reduce((a, b) => a + b, 0) / s.ms.length : null }; });
    const best = (f, ok, title, fmt) => { const c = ps.filter(ok); if (!c.length) return null; const m = Math.max(...c.map(f)); return { title, ids: c.filter(x => f(x) === m).map(x => x.p.id), text: fmt(m, c.find(x => f(x) === m)) }; };
    const win = this.ranked()[0]; const out = [{ title: this.teamMode ? 'Winning Team' : 'Overall Champion', ids: this.teamMode ? this.s.players.filter(p => p.team === win).map(p => p.id) : [win], text: `${this.teamMode ? this.ename(win) + ' · ' : ''}${money(this.score(win))}` }];
    const top = this.score(win);
    out.push(best(x => -x.avg, x => x.avg != null, 'Fastest Buzzer', m => `${(-m / 1000).toFixed(2)}s average`), best(x => x.s.won, x => x.s.won > 0, 'Most Knowledgeable', m => `${money(m)} earned on the board`), best(x => x.s.correct, x => x.s.correct > 0, 'Most Correct Answers', m => `${m} correct`), best(x => x.acc + x.n / 1e4, x => x.n >= 3 && x.s.correct, 'Most Accurate', (m, x) => `${Math.round(x.acc * 100)}% of ${x.n}`), best(x => x.s.bestStreak || 0, x => (x.s.bestStreak || 0) > 1, 'Hottest Streak', m => `${m} right in a row`), best(x => x.s.bestWager, x => x.s.bestWager > 0, 'Highest Winning Wager', m => money(m)), best(x => x.s.deficit - (top - this.score(this.ent(x.p.id))), x => x.s.deficit - (top - this.score(this.ent(x.p.id))) > 0, 'Biggest Comeback', m => `closed a ${money(m)} gap`));
    return out.filter(Boolean);
  }
  finish() {
    this.clearTimer(); this.s.gate = null; this.s.cur = null; this.s.showLb = false; this.s.phase = 'results'; const r = this.ranked();
    this.s.result = { step: 0, order: r, awards: this.awards(), at: Date.now() }; this.fx('ceremony'); this.say(`Everyone, sit. Stay. It's time to crown our ${this.teamMode ? 'champions' : 'champion'}.`, { flush: true }); this.setTimer('ceremony', 6500, true);
  }
  ceremonyNext() {
    const R = this.s.result; need(this.s.phase === 'results' && R, 'Not at the results.'); if (R.step >= 5) return; R.step++;
    if (R.step === 5) { this.fx('encore'); return; }
    if (R.step === 1 && R.order.length < 3) R.step = 2; const e = R.order[3 - R.step]; const n = e && this.ename(e);
    if (R.step === 1) { this.fx('final'); this.say(`In third place, with ${sayMoney(this.score(e))}: ${n}!`, { flush: true }); }
    if (R.step === 2) { this.fx('final'); this.say(`In second place, with ${sayMoney(this.score(e))}: ${n}!`, { flush: true }); }
    if (R.step === 3) { this.fx('victory'); this.say(`And your Final Countdown 2026 ${this.teamMode ? 'champions, with' : 'champion, with'} ${sayMoney(this.score(e))}: ${n}! Congratulations!`, { flush: true }); }
    if (R.step < 4) this.setTimer('ceremony', R.step === 3 ? 30000 : 6500, true);
    else { this.setTimer('ceremony', 18000, true); const f = R.awards.find(a => a.title === 'Fastest Buzzer'); this.say(`And a few more honours tonight.${f ? ` Fastest buzzer: ${f.ids.map(i => this.P(i).name).join(' and ')}.` : ''} Thank you all for playing, and happy New Year!`, { lvl: 1 }); }
  }

  /* ---------- actions ---------- */
  player(pid, a) {
    const p = this.P(pid); need(p, 'Join the game first.');
    if (a.type === 'buzz') return { ms: this.buzz(pid) };
    const S = this.s;
    if (a.type === 'cheer' || a.type === 'bow') { need(S.phase === 'results' && S.result.step >= 3, 'Save it for the champion.'); const n = Date.now(), k = a.type + pid, gap = a.type === 'bow' ? 4500 : 110; if (a.type === 'bow') need(this.ent(pid) === S.result.order[0], 'Only the champion can take a bow.'); this.rx = this.rx || {}; if (n - (this.rx[k] || 0) < gap) return {}; this.rx[k] = n; this.fx(a.type, { id: pid }); return {}; }
    if (a.type === 'react') { const n = Date.now(); need(REACT.includes(a.e), 'Unknown reaction.'); this.rx = this.rx || {}; if (n - (this.rx[pid] || 0) < 280) return {}; this.rx[pid] = n; this.fx('react', { id: pid, r: a.e }); return {}; }
    switch (a.type) {
      case 'ready': need(S.phase === 'lobby', 'The game has started.'); p.ready = !!a.on; if (p.ready) this.fx('ready', { id: pid }); break;
      case 'team': need(S.phase === 'lobby' && this.teamMode && S.settings.teamPick, 'The organizer is choosing teams.'); need(this.T(a.team), 'No such team.'); p.team = a.team; this.fixCaptains(); break;
      case 'teamName': { need(S.phase === 'lobby', 'Too late to rename.'); const t = this.T(p.team); need(t && t.captain === pid, 'Only the captain can rename the team.'); t.name = clean(a.name, 20) || t.name; break; }
      case 'leave': need(S.phase === 'lobby', 'The game has started.'); S.players = S.players.filter(x => x !== p); this.fixCaptains(); break;
      case 'pick': this.selectTile(a.tile, pid); break;
      case 'stake': this.setStake(pid, a.amount); break;
      case 'wager': need(!S.paused, 'The game is paused.'); this.setWager(this.finalActor(pid), a.amount); break;
      case 'answer': need(!S.paused, 'The game is paused.'); if (!this.setFinalAnswer(this.finalActor(pid), a.text, a.draft)) return {}; break;
      default: throw new GameError('Unknown action.');
    }
    this.changed(); return {};
  }
  host(a) {
    const S = this.s, lobby = () => need(S.phase === 'lobby', 'You can only do that in the lobby.');
    need(!(S.celebrate && S.celebrate.ten) || ['celebrate', 'resume', 'settings'].includes(a.type), 'Nico is still celebrating. Press “Back to the game” first.');
    switch (a.type) {
      case 'settings': for (const k in a.set) { if (!(k in DEFAULTS)) continue; let v = a.set[k]; if (k === 'mode') lobby(); if (ENUMS[k]) { if (!ENUMS[k].includes(v)) continue; } else if (LIMITS[k]) { v = Number(v); if (!Number.isFinite(v)) continue; v = clamp(v, ...LIMITS[k]); } else v = !!v; S.settings[k] = v; if (k === 'preset') { lobby(); if (v !== 'custom') S.plan = buildPlan(S.bank, v); if (v === 'all') S.settings.midnightBonus = S.settings.doubleStakes = S.settings.mystery = false; } if (k === 'mode' && v === 'teams' && !S.teams.length) { this.makeTeams(2); this.randomTeams(); } } break;
      case 'rounds': { lobby(); const old = S.plan.find(r => r.kind === 'final'); const bs = S.plan.filter(r => r.kind === 'board'), flat = bs.length > 1 && bs.every(r => r.mult === 1); S.plan = planOf(S.bank, clamp(Math.round(Number(a.n)) || 1, 1, maxRounds(S.bank)), old && old.qid); if (flat) S.plan.forEach(r => { if (r.mult) r.mult = 1; }); S.settings.preset = 'custom'; break; }
      case 'plan': lobby(); S.plan = (a.plan || []).slice(0, 8).map(r => r.kind === 'final' ? { name: clean(r.name, 40) || 'The Final Countdown', kind: 'final', qid: String(r.qid) } : { name: clean(r.name, 40) || 'Round', kind: 'board', mult: clamp(Number(r.mult) || 1, 1, 5), cats: (r.cats || []).filter(c => S.bank.categories.includes(c)) }); S.settings.preset = 'custom'; break;
      case 'addPlayer': need(a.char === 'guest' || ROSTER.includes(a.char), 'Unknown character.'); need(a.char === 'guest' || !S.players.some(p => p.char === a.char), 'Already playing.'); { const nm = a.char === 'guest' ? clean(a.name, 14) : a.char; need(nm, 'Type a name.'); const p = this.addPlayer(a.char, nm, null); if (S.phase !== 'lobby') { this.st(p.id); const e = this.ent(p.id); if (S.scores[e] == null) S.scores[e] = 0; } this.announceJoin(p); } break;
      case 'addAll': lobby(); ROSTER.forEach(c => { if (!S.players.some(p => p.char === c) && S.players.length < S.settings.maxPlayers) this.addPlayer(c, c, null); }); break;
      case 'remove': { const p = this.P(a.id); need(p, 'Not found.'); need(!(S.cur && S.cur.buzz && S.cur.buzz.pid === p.id), 'Judge their answer first.'); need(!(S.cur && !S.cur.revealed && S.cur.solo && S.cur.solo === this.ent(p.id)), 'This question is theirs alone. Finish or skip it first.'); need(S.phase === 'lobby' || S.players.length > 2, 'You need at least two contestants.'); need(!(S.final && ['finalWager', 'finalQuestion', 'finalReveal'].includes(S.phase)), 'You cannot remove someone during the final.'); need(S.phase !== 'results' && !S.tieIds, 'The game is finishing. You can remove people before the next one.'); this.h.kick && this.h.kick(this, p.id); S.players = S.players.filter(x => x !== p); if (!this.teamMode) delete S.scores[p.id]; this.fixCaptains(); if (S.controller === p.id) S.controller = (S.players[0] || {}).id || null; break; }
      case 'release': { const p = this.P(a.id); need(p, 'Not found.'); this.h.kick && this.h.kick(this, p.id); p.token = null; p.connected = false; p.noPhone = true; break; }
      case 'changeChar': { lobby(); const p = this.P(a.id); need(p && ROSTER.includes(a.char), 'Unknown character.'); const o = S.players.find(x => x.char === a.char); if (o && o !== p) { need(p.char !== 'guest', 'That character is taken.'); o.char = p.char; o.name = p.name; } p.char = a.char; p.name = a.char; S.players.sort((x, y) => (ROSTER.indexOf(x.char) + 1 || 99) - (ROSTER.indexOf(y.char) + 1 || 99)); break; }
      case 'teams': lobby(); this.makeTeams(a.n); if (a.random) this.randomTeams(a.sizes); else this.fixCaptains(); break;
      case 'randomTeams': lobby(); need(S.teams.length, 'Turn on team mode first.'); this.randomTeams(); break;
      case 'assign': { lobby(); const p = this.P(a.id); need(p && this.T(a.team), 'Not found.'); p.team = a.team; this.fixCaptains(); break; }
      case 'teamEdit': { const t = this.T(a.id); need(t, 'No such team.'); if (a.name) t.name = clean(a.name, 20) || t.name; if (/^#[0-9a-f]{6}$/i.test(a.color || '')) t.color = a.color; if (a.captain && this.P(a.captain) && this.P(a.captain).team === t.id) t.captain = a.captain; break; }
      case 'start': this.start(); break;
      case 'skipIntro': if (S.phase === 'countdown') this.intro(); else if (S.phase === 'intro') { this.fx('hush'); if (S.gate) this.gateDone(); else this.startRoulette(); } else if (S.phase === 'roulette') { this.clearTimer(); this.enterRound(S.roundIdx + 1); } else if (S.phase === 'roundIntro') { this.fx('hush'); this.openBoard(); } break;
      case 'pick': this.selectTile(a.tile); break;
      case 'stake': this.setStake(null, a.amount); break;
      case 'open': need(S.cur && !S.cur.revealed, 'No live question.'); need(S.phase !== 'stake', 'Waiting for the wager.'); this.fx('hush'); if (S.cur.solo) { need(S.phase === 'reveal', 'Already answering.'); S.gate = null; this.soloAnswer(); } else { if (a.all) S.cur.locked = []; this.openBuzzers(); } break;
      case 'close': need(S.phase === 'open', 'Buzzers are not open.'); this.clearTimer(); S.phase = 'closed'; break;
      case 'buzzFor': { need(S.cur && !S.cur.revealed && ['reveal', 'open', 'closed', 'answering'].includes(S.phase), 'No live question.'); const p = this.P(a.id); need(p, 'Not found.'); need(!S.cur.solo, 'This one belongs to the contestant who picked it.'); if (S.phase !== 'open') this.openBuzzers(); this.buzz(p.id, true); return {}; }
      case 'judge': this.judge(a.ok, a.bid); break;
      case 'reveal': need(S.cur && !S.cur.revealed && S.phase !== 'stake', 'Nothing to reveal.'); this.snapshot('reveal'); this.reveal(null); break;
      case 'skip': need(S.cur, 'No question to skip.'); this.fx('hush'); this.log(`Skipped — ${S.cur.cat}`); this.backToBoard(); break;
      case 'board': if (S.phase === 'roundIntro') { this.openBoard(); break; } need(S.cur, 'Already on the board.'); need(S.cur.revealed, 'Reveal or skip the question first.'); this.fx('hush'); this.backToBoard(); break;
      case 'adjust': { need(S.phase !== 'lobby', 'Start the game first.'); const d = Math.round(Number(a.d)); need(Number.isFinite(d) && d && Math.abs(d) <= 100000 && this.entities().includes(a.e), 'Enter an amount.'); this.snapshot('adjust'); this.addScore(a.e, d, `${this.ename(a.e)} — organizer adjustment`); this.say(d > 0 ? `${sayMoney(d)} awarded to ${this.ename(a.e)}.` : `${sayMoney(-d)} taken from ${this.ename(a.e)}.`, { lvl: 2 }); break; }
      case 'controller': need(this.P(a.id), 'Not found.'); S.controller = a.id; if (S.phase === 'board') this.say(`${this.P(a.id).name}, you have the board.`, { flush: true, lvl: 1 }); break;
      case 'undo': this.fx('hush'); this.undo(); break;
      case 'dance': need(['lobby', 'board', 'roundEnd', 'results'].includes(S.phase) && !S.paused, 'Save the dance break for between questions.'); this.fx('dance'); return {};
      case 'party': need(['board', 'roundEnd'].includes(S.phase) && !S.paused, 'Start the party between questions.'); this.party(); break;
      case 'partyEnd': need(S.phase === 'party', 'No party right now.'); this.partyEnd(); break;
      case 'skit': need(SKITS.includes(a.kind), 'Nico does not know that one.'); need(['lobby', 'board', 'answer', 'roundEnd', 'results'].includes(S.phase) && !S.celebrate, 'Save Nico’s animations for between questions.'); this.fx('skit', { kind: a.kind }); return {};
      case 'lights': need(['lobby', 'board', 'roundEnd', 'results'].includes(S.phase) && !S.paused, 'Save the light show for between questions.'); this.fx('lights'); return {};
      case 'pause': this.pause(); this.fx('hush'); break;
      case 'resume': if (S.celebrate) { S.celebrate.held = false; this.celebrateEnd(); } else this.resume(); break;
      case 'leaderboard': S.showLb = !S.showLb; break;
      case 'skipNarration': this.fx('hush'); if (S.gate) this.gateDone(); break;
      case 'repeat': { const q = S.cur ? this.Q(S.cur.qid) : (S.final && ['finalQuestion', 'finalReveal'].includes(S.phase) ? this.Q(S.final.qid) : null); need(q, 'No question to repeat.'); if (S.phase === 'reveal') this.gate('Once more.', S.cur.solo ? 'solo' : 'buzz', { read: q.q }); else this.say('Take another look at the question.', { flush: true }); break; }
      case 'media': need(S.cur, 'No question on screen.'); S.cur.media = { cmd: ['play', 'pause', 'stop'].includes(a.cmd) ? a.cmd : 'stop', n: uid(2) }; break;
      case 'clue': need(S.cur, 'No question on screen.'); S.cur.clue = clamp((S.cur.clue || 0) + 1, 0, 6); break;
      case 'hint': need(S.cur && this.Q(S.cur.qid).hint, 'This question has no hint.'); S.cur.hint = true; break;
      case 'nextRound': need(!['lobby', 'results', 'finalWager', 'finalQuestion', 'finalReveal', 'countdown', 'intro', 'roulette', 'party'].includes(S.phase), 'You cannot advance from here.'); need(!(S.cur && S.cur.tie), 'Finish the tiebreaker first, or press End game.'); if (S.phase === 'roundEnd') this.enterRound(S.roundIdx + 1); else this.endRound(); break;
      case 'finalLock': if (S.phase === 'finalWager') this.lockWagers(); else this.lockFinal(); break;
      case 'finalWager': this.setWager(a.e, a.amount); break;
      case 'finalAnswer': this.setFinalAnswer(a.e, a.text); break;
      case 'finalJudge': this.judgeFinal(a.ok); break;
      case 'finalNext': this.finalNext(); break;
      case 'ceremony': this.clearTimer(); this.ceremonyNext(); break;
      case 'winner': need(S.phase === 'results' && S.result.step >= 3, 'Crown the champion first.'); this.clearTimer(); S.result.step = 5; this.fx('encore'); break;
      case 'end': need(!['lobby', 'results'].includes(S.phase), 'No game is running.'); if (S.paused) { S.paused = false; S.recovered = false; } if (S.phase !== 'party' && !S.tieIds && this.score(this.ranked()[0]) > 0) this.checkTie(); else this.finish(); break; // a tie at the top still gets its sudden death; ending again skips it
      case 'again': need(S.phase === 'results', 'Finish the game first.'); this.clearTimer(); S.phase = 'lobby'; S.scores = {}; S.stats = {}; S.board = null; S.cur = null; S.final = null; S.result = null; S.roundIdx = -1; S.undo = []; S.usedQ = []; S.players.forEach(p => { p.ready = p.noPhone; }); break;
      case 'celebrate': if (a.on && a.ten) this.tenStart(); else if (a.on) { this.pause(); S.celebrate = { rehearsal: !!a.rehearsal, target: a.rehearsal ? Date.now() + 14000 : this.h.midnight }; this.fx('hush'); } else this.celebrateEnd(); break;
      default: throw new GameError('Unknown action.');
    }
    this.changed(); return {};
  }

  /* ---------- views (what each device is allowed to see) ---------- */
  pub() {
    const S = this.s, c = S.cur, r = this.round(), q = c && this.Q(c.qid), f = S.final, fq = f && this.Q(f.qid), showQ = c && !['stake'].includes(S.phase);
    const mediaOf = x => ({ options: x.options || null, image: x.image || null, reveal: x.reveal || null, audio: x.audio || null, video: x.video || null, qtype: x.type || 'standard' });
    const finalPhase = ['finalWager', 'finalQuestion', 'finalReveal'].includes(S.phase);
    return {
      code: S.code, v: S.v, now: Date.now(), midnight: this.h.midnight, phase: S.phase, paused: S.paused, recovered: !!S.recovered, settings: S.settings, teamMode: this.teamMode,
      players: S.players.map(p => { const s = S.stats[p.id] || { correct: 0, wrong: 0, buzzes: 0, ms: [] }; return { id: p.id, char: p.char, name: p.name, connected: p.connected, noPhone: p.noPhone, free: !p.token, ready: p.ready, team: p.team, correct: s.correct, wrong: s.wrong, buzzes: s.buzzes, streak: s.streak || 0, best: s.bestStreak || 0, avg: s.ms.length ? Math.round(s.ms.reduce((a, b) => a + b, 0) / s.ms.length) : null }; }),
      teams: S.teams, scores: S.scores, order: this.ranked(), ranks: Object.fromEntries(this.entities().map(e => [e, this.rankOf(e)])), controller: S.controller,
      roundIdx: S.roundIdx, roundCount: S.plan.length, round: r ? { name: r.name, kind: r.kind, mult: r.mult } : null, planNames: S.plan.map(x => ({ name: x.name, kind: x.kind, cats: x.cats || [] })), roundStats: S.roundStats || null,
      board: S.board && { cats: S.board.cats.map(k => ({ name: k.name, tiles: k.tiles.map(t => ({ id: t.id, value: t.value, used: t.used })) })) },
      cur: c && { tile: c.tile, cat: c.cat, value: c.value, base: c.base, special: c.special, twist: c.twist, tie: !!c.tie, solo: c.solo, locked: c.locked, buzz: c.buzz && { pid: c.buzz.pid, ms: c.buzz.ms, solo: !!c.buzz.solo }, timeUp: !!c.timeUp, media: c.media, clue: c.clue || 0, q: showQ ? q.q : null, hint: c.hint ? q.hint : null, ...(showQ ? mediaOf(q) : {}), answer: c.revealed ? q.a : null, explain: c.revealed ? q.explain || null : null, winner: c.winner || null },
      timer: S.timer && !S.timer.hidden ? S.timer : null, log: S.log.slice(0, 6), showLb: S.showLb, celebrate: S.celebrate, tieIds: S.tieIds,
      final: f && (finalPhase) ? { cat: f.cat, ents: f.ents, open: f.open, locked: S.phase === 'finalWager' ? f.ents.filter(e => f.wagers[e] != null) : f.ents.filter(e => f.answers[e] != null), q: S.phase === 'finalWager' ? null : fq.q, idx: f.idx, order: f.order, answer: f.shown ? fq.a : null, pre: f.pre, rows: S.phase === 'finalReveal' ? f.order.slice(0, f.idx + 1).map(e => ({ e, a: f.answers[e], ok: f.judged[e] == null ? null : f.judged[e], w: f.judged[e] == null ? null : f.wagers[e] })) : [] } : null,
      result: S.result,
    };
  }
  playerView(pid) {
    const v = this.pub(), p = this.P(pid), c = this.s.cur, f = this.s.final; if (!p) return v; const e = this.ent(pid);
    v.me = { id: pid, e, score: this.score(e), rank: v.ranks[e] || null, canPick: this.s.phase === 'board' && this.canPick(pid), canBuzz: this.canBuzz(pid), out: !!(c && (c.locked.includes(e) || (this.s.tieIds && !this.s.tieIds.includes(e)))), stake: this.s.phase === 'stake' && c.solo === e ? { max: this.stakeMax() } : null };
    if (v.final) v.me.final = { in: f.ents.includes(e), max: f.ents.includes(e) ? this.finalMax(e) : 0, wager: f.wagers[e] ?? null, answer: f.answers[e] ?? null, captain: !this.teamMode || (() => { const k = this.P((this.T(e) || {}).captain); return !k || k.id === pid || !k.connected; })() };
    return v;
  }
  hostView() {
    const v = this.pub(), S = this.s, c = S.cur, q = c ? this.Q(c.qid) : (S.final && v.final ? this.Q(S.final.qid) : null);
    v.host = {
      displayKey: S.displayKey, secret: q && { q: S.phase === 'stake' ? null : q.q, a: q.a, alts: q.alts || [], explain: q.explain || '', hint: q.hint || '', src: q.src || '', diff: q.diff }, bid: c && c.buzz ? c.buzz.id : null, stake: c ? c.stake : null,
      order: c ? c.order : [], log: S.log, undo: S.undo.length, plan: S.plan, cats: S.bank.categories.map(k => ({ name: k, n: S.bank.questions.filter(x => x.cat === k && x.selected).length })), remaining: S.board ? S.board.cats.reduce((a, k) => a + k.tiles.filter(t => !t.used).length, 0) : 0,
      final: S.final && v.final ? { wagers: S.final.wagers, answers: S.final.answers } : null, narrating: !!S.gate, startedAt: S.startedAt || null,
      finals: S.phase === 'lobby' ? finalPool(S.bank).slice(0, 80).map(x => ({ id: x.id, cat: x.cat, diff: x.diff, q: x.q })) : null,
    };
    return v;
  }
}
module.exports = { Room, GameError, ROSTER, DEFAULTS, buildPlan, finalPool, clean, uid, money };
