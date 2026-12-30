'use strict';
const path = require('path'), fs = require('fs'), os = require('os'), http = require('http'), crypto = require('crypto'), zlib = require('zlib');
const express = require('express'), compression = require('compression'), QRCode = require('qrcode'); const { Server } = require('socket.io');
const { Room, GameError, ROSTER, clean, uid } = require('./engine'); const { parseImport } = require('./importer');
const ROOT = path.join(__dirname, '..'), PORT = Number(process.env.PORT) || 3000, DATA = process.env.DATA_DIR || path.join(ROOT, 'data-live');
const MIDNIGHT = Date.parse('2027-01-01T00:00:00-05:00'); // America/Toronto
fs.mkdirSync(path.join(DATA, 'rooms'), { recursive: true }); fs.mkdirSync(path.join(DATA, 'versions'), { recursive: true });

/* ----- private content: questions, answers and portraits ----- */
function loadPack() {
  const enc = path.join(ROOT, 'content', 'pack.enc'), key = process.env.PACK_KEY;
  if (key && fs.existsSync(enc)) { const b = fs.readFileSync(enc); const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(key, 'hex'), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); const j = JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString()); return { bank: j.bank, portraits: Object.fromEntries(Object.entries(j.portraits).map(([k, v]) => [k, Buffer.from(v, 'base64')])) }; }
  const p = path.join(ROOT, 'private'); if (!fs.existsSync(p)) { console.error('Set PACK_KEY to unlock content/pack.enc'); process.exit(1); }
  return { bank: JSON.parse(fs.readFileSync(path.join(p, 'bank.json'))), portraits: Object.fromEntries(ROSTER.map(n => [n, fs.readFileSync(path.join(p, 'portraits', n + '.webp'))])) };
}
const pack = loadPack();
const SECRET = crypto.createHash('sha256').update('nye|' + (process.env.PACK_KEY || process.env.SESSION_SECRET || persistentSecret())).digest();
function persistentSecret() { const f = path.join(DATA, 'secret'); if (!fs.existsSync(f)) fs.writeFileSync(f, uid(32), { mode: 0o600 }); return fs.readFileSync(f, 'utf8'); }
const PIN = process.env.HOST_PIN || (() => { const p = String(crypto.randomInt(100000, 999999)); console.log('No HOST_PIN set. Organizer PIN for this run: ' + p); return p; })();
const mac = s => crypto.createHmac('sha256', SECRET).update(s).digest('hex'); const same = (a, b) => { a = Buffer.from(String(a)); b = Buffer.from(String(b)); return a.length === b.length && crypto.timingSafeEqual(a, b); };
const mkSession = () => { const e = String(Date.now() + 4 * 864e5); return e + '.' + mac('org|' + e); }; const okSession = t => { const [e, m] = String(t || '').split('.'); return !!m && Number(e) > Date.now() && same(m, mac('org|' + e)); };
const writeSafe = (f, d) => { fs.writeFileSync(f + '.tmp', d); fs.renameSync(f + '.tmp', f); };
let bank = pack.bank; const BANKF = path.join(DATA, 'bank.json'); try { bank = JSON.parse(fs.readFileSync(BANKF)); } catch {}

const app = express(); app.disable('x-powered-by'); app.set('trust proxy', 1); app.use(compression());
app.use((q, r, n) => { r.set({ 'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' }); n(); });
app.get('/healthz', (_, r) => r.json({ ok: true, rooms: rooms.size, now: Date.now() }));
app.get('/robots.txt', (_, r) => r.type('text').send('User-agent: *\nDisallow: /'));
app.get('/portraits/:n.webp', (q, r) => { const b = pack.portraits[q.params.n]; if (!b) return r.sendStatus(404); r.set('Cache-Control', 'public, max-age=86400').type('image/webp').send(b); });
app.use('/vendor/three', express.static(path.join(ROOT, 'node_modules/three'), { maxAge: '1d' }));
app.use('/fonts/limelight', express.static(path.join(ROOT, 'node_modules/@fontsource/limelight/files'), { maxAge: '7d' }));
app.use('/fonts/josefin', express.static(path.join(ROOT, 'node_modules/@fontsource/josefin-sans/files'), { maxAge: '7d' }));
app.use(express.static(path.join(ROOT, 'public'), { extensions: ['html'], maxAge: 0 }));
app.get('/lobby', (q, r) => r.redirect('/display' + (q.query.room ? '?room=' + encodeURIComponent(q.query.room) : '')));
app.get('/characters', (_, r) => r.redirect('/?view=contestants'));
app.use('/api', express.json({ limit: '30mb' }));

function baseUrl(q) {
  if (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL) return (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL).replace(/\/$/, '');
  let h = q.get('host') || 'localhost'; if (/^(localhost|127\.)/.test(h)) { const ip = Object.values(os.networkInterfaces()).flat().find(i => i.family === 'IPv4' && !i.internal); if (ip) h = ip.address + ':' + PORT; } return `${q.protocol}://${h}`;
}
app.get('/api/info', (q, r) => r.json({ now: Date.now(), midnight: MIDNIGHT, roster: ROSTER, base: baseUrl(q), neural: !!process.env.OPENAI_API_KEY }));
app.get('/api/qr/:code.svg', async (q, r) => { const c = clean(q.params.code, 6).toUpperCase(); r.type('image/svg+xml').send(await QRCode.toString(`${baseUrl(q)}/join?room=${c}`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#08080C', light: '#F8F6F0' } })); });
const fails = new Map();
app.post('/api/organizer', (q, r) => { const f = fails.get(q.ip) || { n: 0, t: Date.now() }; if (Date.now() - f.t > 6e5) { f.n = 0; f.t = Date.now(); } if (f.n >= 12) return r.status(429).json({ error: 'Too many tries. Wait ten minutes.' }); if (!same(String((q.body || {}).pin || '').trim(), PIN)) { f.n++; fails.set(q.ip, f); return r.status(401).json({ error: 'That PIN is not right.' }); } r.json({ session: mkSession() }); });
const org = (q, r, n) => okSession(q.get('x-organizer')) ? n() : r.status(401).json({ error: 'Enter the organizer PIN again.' });
app.post('/api/rooms', org, (q, r) => { const room = new Room(newCode(), bank, hooks); rooms.set(room.s.code, room); if (q.body && q.body.local) room.host({ type: 'addAll' }); room.changed(); r.json({ code: room.s.code, hostToken: room.s.hostToken }); });
app.get('/api/rooms/:c', (q, r) => { const x = rooms.get(q.params.c.toUpperCase()); if (!x) return r.status(404).json({ error: 'No game with that code.' }); r.json({ code: x.s.code, phase: x.s.phase }); });
// Put a game back after the server restarted: the organizer's browser holds a signed backup.
app.post('/api/restore', (q, r) => { try { const { blob, sig } = q.body; if (!same(sig, mac(blob))) return r.status(400).json({ error: 'That backup is not valid.' }); const s = JSON.parse(zlib.gunzipSync(Buffer.from(blob, 'base64'))); if (!rooms.has(s.code)) { const x = Room.load(s, hooks); rooms.set(s.code, x); x.changed(); } r.json({ code: s.code, hostToken: s.hostToken }); } catch { r.status(400).json({ error: 'Could not read the backup.' }); } });

/* ----- Question Studio ----- */
const cleanQ = x => ({ id: /^[\w-]{1,24}$/.test(x.id || '') ? x.id : 'n' + uid(5), cat: clean(x.cat, 60) || 'Uncategorized', diff: ['Easy', 'Medium', 'Hard'].includes(x.diff) ? x.diff : 'Medium', q: clean(x.q, 400), a: clean(x.a, 200), alts: (x.alts || []).slice(0, 10).map(s => clean(s, 100)).filter(Boolean), explain: clean(x.explain, 400), hint: clean(x.hint, 200), slot: Math.min(5, Math.max(0, Number(x.slot) || 0)), timer: x.timer ? Math.min(120, Math.max(5, Number(x.timer) || 0)) : 0, type: ['standard', 'choice', 'truefalse', 'image', 'audio', 'video'].includes(x.type) ? x.type : 'standard', options: (x.options || []).slice(0, 6).map(s => clean(s, 100)).filter(Boolean), image: media(x.image), audio: media(x.audio), video: media(x.video), reveal: ['blur', 'pixel', 'mosaic', 'zoom'].includes(x.reveal) ? x.reveal : '', selected: !!x.selected, src: /^https?:/.test(x.src || '') ? String(x.src).slice(0, 400) : '' });
const media = u => typeof u === 'string' && (/^https:\/\/[^\s"'<>]+$/.test(u) || /^data:(image|audio|video)\/[\w.+-]+;base64,[\w+/=]+$/.test(u)) ? u : '';
function cleanBank(b) { const qs = (b.questions || []).slice(0, 3000).map(cleanQ); const seen = new Set(); qs.forEach(x => { if (seen.has(x.id)) x.id = 'n' + uid(5); seen.add(x.id); }); const cats = [...new Set([...(b.categories || []).map(c => clean(c, 60)).filter(Boolean), ...qs.map(x => x.cat)])]; return { rev: Date.now(), name: clean(b.name, 60) || 'NYE 2026', categories: cats, questions: qs }; }
const signBank = () => { const blob = zlib.gzipSync(JSON.stringify(bank)).toString('base64'); return { blob, sig: mac(blob) }; };
app.get('/api/bank', org, (_, r) => r.json(bank));
app.put('/api/bank', org, (q, r) => { bank = cleanBank(q.body); writeSafe(BANKF, JSON.stringify(bank)); let applied = 0; for (const x of rooms.values()) if (x.s.phase === 'lobby') { const { buildPlan } = require('./engine'); x.s.bank = JSON.parse(JSON.stringify(bank)); if (x.s.settings.preset !== 'custom') x.s.plan = buildPlan(x.s.bank, x.s.settings.preset); else x.s.plan.forEach(p => { if (p.cats) p.cats = p.cats.filter(c => bank.categories.includes(c)); }); x.changed(); applied++; } r.json({ rev: bank.rev, bank, applied }); });
app.post('/api/bank/reset', org, (_, r) => { bank = JSON.parse(JSON.stringify(pack.bank)); try { fs.unlinkSync(BANKF); } catch {} r.json(bank); });
app.post('/api/import', org, async (q, r) => { try { const items = await parseImport(q.body || {}); r.json({ items: items.slice(0, 3000).map(cleanQ) }); } catch (e) { r.status(400).json({ error: 'Could not read that file. ' + (e.message || '') }); } });
app.get('/api/versions', org, (_, r) => r.json(fs.readdirSync(path.join(DATA, 'versions')).filter(f => f.endsWith('.json')).map(f => ({ id: f.slice(0, -5), t: fs.statSync(path.join(DATA, 'versions', f)).mtimeMs })).sort((a, b) => b.t - a.t)));
app.post('/api/versions', org, (q, r) => { const n = clean(q.body.name, 40).replace(/[^\w \-]/g, '') || 'Version'; writeSafe(path.join(DATA, 'versions', n + '.json'), JSON.stringify(bank)); r.json({ ok: true }); });
app.get('/api/versions/:id', org, (q, r) => { const f = path.join(DATA, 'versions', path.basename(q.params.id) + '.json'); if (!fs.existsSync(f)) return r.sendStatus(404); r.type('json').send(fs.readFileSync(f)); });

/* ----- Solo practice: only questions that are not on tonight's boards or reserved for the final ----- */
const soloPool = () => { const f = new Set([...rooms.values()].flatMap(x => x.s.plan.map(p => p.qid)).concat([...rooms.values()].flatMap(x => x.s.usedQ))); return bank.questions.filter(x => !x.selected && !/award/i.test(x.cat) && !f.has(x.id)); };
app.get('/api/solo', (q, r) => { let p = soloPool(); if (q.query.cat && q.query.cat !== 'all') p = p.filter(x => x.cat === q.query.cat); if (['Easy', 'Medium', 'Hard'].includes(q.query.diff)) p = p.filter(x => x.diff === q.query.diff); p = p.map(x => [Math.random(), x]).sort((a, b) => a[0] - b[0]).slice(0, Math.min(30, Number(q.query.n) || 10)).map(x => ({ id: x[1].id, cat: x[1].cat, diff: x[1].diff, q: x[1].q })); r.json({ questions: p, cats: [...new Set(soloPool().map(x => x.cat))] }); });
const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\b(the|a|an)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const lev = (a, b) => { const d = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] !== b[j - 1])); p = t; } } return d[b.length]; };
const match = (t, q) => { const g = norm(t); if (!g) return false; return [q.a, ...(q.alts || [])].some(x => { const n = norm(x); return n === g || (g.length > 3 && /\d/.test(n + g) === false && (lev(g, n) <= Math.floor(n.length / 6) || (n.split(' ').length > 1 && n.split(' ').includes(g) && g.length > 4))); }); };
app.post('/api/solo', (q, r) => { const x = soloPool().find(k => k.id === (q.body || {}).id); if (!x) return r.status(404).json({ error: 'Question not available.' }); r.json({ a: x.a, explain: x.explain || '', ok: match(q.body.text || '', x) }); });

/* ----- Optional neural narrator (OpenAI text-to-speech). Without a key the TV uses its built-in voice. ----- */
const tts = new Map();
app.get('/api/tts/:code/:id', async (q, r) => { const x = rooms.get(q.params.code), m = x && (x.recent || []).find(k => k.id === q.params.id); if (!process.env.OPENAI_API_KEY || !m) return r.sendStatus(404); try { if (!tts.has(m.text)) { const k = await fetch('https://api.openai.com/v1/audio/speech', { method: 'POST', signal: AbortSignal.timeout(9000), headers: { Authorization: 'Bearer ' + process.env.OPENAI_API_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: process.env.TTS_MODEL || 'gpt-4o-mini-tts', voice: process.env.TTS_VOICE || 'coral', input: m.text, instructions: 'Upbeat, glamorous television game show host.' }) }); if (!k.ok) throw new Error('tts ' + k.status); tts.set(m.text, Buffer.from(await k.arrayBuffer())); if (tts.size > 200) tts.delete(tts.keys().next().value); } r.type('audio/mpeg').send(tts.get(m.text)); } catch (e) { console.error(e.message); r.sendStatus(502); } });

/* ----- rooms ----- */
const rooms = new Map(); const server = http.createServer(app); const io = new Server(server, { pingInterval: 8000, pingTimeout: 12000, maxHttpBufferSize: 2e5 });
const newCode = () => { const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let c; do { c = Array.from({ length: 6 }, () => A[crypto.randomInt(A.length)]).join(''); } while (rooms.has(c)); return c; };
const socks = code => [...(io.sockets.adapter.rooms.get(code) || [])].map(i => io.sockets.sockets.get(i)).filter(Boolean);
const hooks = {
  midnight: MIDNIGHT,
  hasDisplay: x => socks(x.s.code).some(s => s.data.role === 'display' && s.data.ready),
  change(x) { if (x.q) return; x.q = true; setImmediate(() => { x.q = false; push(x); }); clearTimeout(x.sv); x.sv = setTimeout(() => save(x), 400); },
  say(x, m) { (x.recent = x.recent || []).push(m); if (x.recent.length > 40) x.recent.shift(); for (const s of socks(x.s.code)) if (s.data.role !== 'player') s.emit('say', m); },
  fx(x, e) { io.to(x.s.code).emit('fx', e); },
  kick(x, pid) { for (const s of socks(x.s.code)) if (s.data.pid === pid) { s.data.pid = null; s.emit('released'); } },
};
function sendTo(s, x) { const d = s.data; if (d.role === 'host') s.emit('state', x.hostView()); else if (d.role === 'player' && d.pid) s.emit('state', x.playerView(d.pid)); else s.emit('state', x.pub()); }
function push(x) { let pub; for (const s of socks(x.s.code)) { if (s.data.role === 'host' || s.data.pid) sendTo(s, x); else s.emit('state', pub || (pub = x.pub())); } }
function save(x) { try { const j = JSON.stringify(x.s); writeSafe(path.join(DATA, 'rooms', x.s.code + '.json'), j); const now = Date.now(); clearTimeout(x.bk); x.bk = setTimeout(() => { x.lastBk = Date.now(); const blob = zlib.gzipSync(JSON.stringify(x.s)).toString('base64'); const m = { code: x.s.code, blob, sig: mac(blob) }; for (const s of socks(x.s.code)) if (s.data.role === 'host') s.emit('backup', m); }, Math.max(0, (x.lastBk || 0) + 3000 - now)); } catch (e) { console.error('save', e.message); } }
for (const f of fs.readdirSync(path.join(DATA, 'rooms'))) if (f.endsWith('.json')) try { const s = JSON.parse(fs.readFileSync(path.join(DATA, 'rooms', f))); if (Date.now() - s.touched < 3 * 864e5) rooms.set(s.code, Room.load(s, hooks)); else fs.unlinkSync(path.join(DATA, 'rooms', f)); } catch (e) { console.error('load', f, e.message); }

io.on('connection', s => {
  const d = s.data; let tokens = 40, last = Date.now();
  const on = (ev, fn) => s.on(ev, (a, cb) => { if (typeof a === 'function') { cb = a; a = {}; } const n = Date.now(); tokens = Math.min(40, tokens + (n - last) / 40); last = n; const rep = typeof cb === 'function' ? cb : () => {}; if (tokens < 1) return rep({ error: 'Slow down.' }); tokens--; try { rep({ ok: true, ...(fn(a || {}) || {}) }); } catch (e) { if (!(e instanceof GameError)) console.error(ev, e); rep({ error: e instanceof GameError ? e.message : 'Something went wrong.' }); } });
  const room = () => { const x = rooms.get(d.code); if (!x) throw new GameError('This game is no longer running.'); return x; };
  const leave = () => { if (!d.code) return; const pid = d.pid, code = d.code; s.leave(code); d.code = null; d.pid = null; const x = rooms.get(code); if (x && pid && !socks(code).some(o => o.data.pid === pid)) x.setConnected(pid, false); };
  on('hello', a => {
    leave(); const code = clean(a.room, 6).toUpperCase(), x = rooms.get(code); if (!x) throw new GameError('No game with that code.');
    if (a.role === 'host') { if (!same(a.token || '', x.s.hostToken)) throw new GameError('This is not your game to host.'); d.role = 'host'; }
    else if (a.role === 'display') { d.role = 'display'; d.keyed = same(a.key || '', x.s.displayKey); d.ready = !!a.ready; }
    else { d.role = 'player'; const p = a.token && x.s.players.find(k => k.token === a.token); if (p) { d.pid = p.id; x.setConnected(p.id, true); } }
    d.code = code; s.join(code); sendTo(s, x); if (d.role === 'host') save(x); return { joined: !!d.pid };
  });
  on('join', a => { const x = room(); if (d.role !== 'player') throw new GameError('Open the join page first.'); const cur = d.pid && x.P(d.pid); const p = x.join({ token: cur ? cur.token : null, char: a.char, guestName: a.name }); d.pid = p.id; sendTo(s, x); return { token: p.token, id: p.id }; });
  on('do', a => { const x = room(); if (d.role === 'player') { if (!d.pid) throw new GameError('Pick your character first.'); return x.player(d.pid, a); } if (d.role === 'host') return x.host(a); throw new GameError('This screen cannot do that.'); });
  on('ready', () => { d.ready = true; });
  on('narrated', a => { const x = room(); if (d.role !== 'display') return; if (!d.keyed && socks(d.code).some(o => o.data.role === 'display' && o.data.keyed && o.data.ready)) return; x.narrationDone(a.id); });
  s.on('disconnect', leave); s.on('disconnecting', leave);
});
setInterval(() => { const n = Date.now(); if (n > MIDNIGHT - 75000 && n < MIDNIGHT) for (const x of rooms.values()) if (x.s.settings.autoCountdown && !x.autoNY) { x.autoNY = true; if (!x.s.celebrate) x.host({ type: 'celebrate', on: true }); } }, 1000).unref();
app.use((_, r) => r.status(404).sendFile(path.join(ROOT, 'public', '404.html')));
app.use((e, q, r, n) => { console.error(e.message); r.status(e.status || 500).json({ error: 'Bad request.' }); });
server.listen(PORT, '0.0.0.0', () => console.log('The Final Countdown is live on port ' + PORT));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { for (const x of rooms.values()) try { writeSafe(path.join(DATA, 'rooms', x.s.code + '.json'), JSON.stringify(x.s)); } catch {} process.exit(0); });
