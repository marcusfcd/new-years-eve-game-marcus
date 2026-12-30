'use strict';
const ExcelJS = require('exceljs');
const HEAD = { cat: /^(category|cat|topic)$/i, diff: /difficulty|level/i, q: /^(question|clue|prompt)$/i, a: /^(answer|correct answer|response)$/i, selected: /selected|favou?rite|use/i, alts: /altern|accept/i, explain: /explan|notes?$/i, hint: /hint/i, value: /value|dollar|points/i, timer: /timer|seconds/i, type: /type/i, options: /options|choices/i, src: /source|reference|link/i, image: /image|photo/i, audio: /audio/i, video: /video/i };
function parseCSV(text) {
  const first = text.split('\n')[0]; const d = (first.match(/\t/g) || []).length ? '\t' : (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
  const rows = []; let r = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) { const ch = text[i]; if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; } else if (ch === '"' && !f) q = true; else if (ch === d) { r.push(f); f = ''; } else if (ch === '\n') { r.push(f.replace(/\r$/, '')); rows.push(r); r = []; f = ''; } else f += ch; }
  if (f || r.length) { r.push(f.replace(/\r$/, '')); rows.push(r); } return rows;
}
const cell = v => { if (v == null) return ''; if (v instanceof Date) return v.toISOString().slice(0, 10); if (typeof v === 'object') { if (v.richText) return v.richText.map(x => x.text).join(''); if (v.text != null) return cell(v.text); if (v.result != null) return cell(v.result); return ''; } return String(v).trim(); };
function rowsToItems(rows) {
  let hi = -1, map = {};
  for (let i = 0; i < Math.min(rows.length, 25); i++) { const m = {}; rows[i].forEach((c, k) => { for (const key in HEAD) if (m[key] == null && HEAD[key].test(String(c).trim())) { m[key] = k; break; } }); if (m.q != null && m.a != null) { hi = i; map = m; break; } }
  if (hi < 0) { const w = Math.max(...rows.map(r => r.filter(Boolean).length)); map = w >= 3 ? { cat: 0, q: 1, a: 2 } : { q: 0, a: 1 }; }
  const get = (r, k) => map[k] == null ? '' : cell(r[map[k]]);
  return rows.slice(hi + 1).map(r => ({ cat: get(r, 'cat') || 'Imported', diff: get(r, 'diff'), q: get(r, 'q'), a: get(r, 'a'), selected: map.selected == null ? true : /^(y|yes|true|1|x|✓|✔)/i.test(get(r, 'selected')), alts: get(r, 'alts').split(/[|;]/).map(s => s.trim()).filter(Boolean), explain: get(r, 'explain'), hint: get(r, 'hint'), slot: Number(get(r, 'value').replace(/[^\d]/g, '')) >= 100 ? Math.round(Number(get(r, 'value').replace(/[^\d]/g, '')) / 100) : 0, timer: Number(get(r, 'timer')) || 0, type: get(r, 'type'), options: get(r, 'options').split(/[|;]/).map(s => s.trim()).filter(Boolean), src: get(r, 'src'), image: get(r, 'image'), audio: get(r, 'audio'), video: get(r, 'video') })).filter(x => x.q || x.a);
}
function parsePaste(t) {
  const items = []; let cat = 'Imported', cur = null;
  for (const raw of t.split(/\r?\n/)) {
    const l = raw.trim(); let m; if (!l) { cur = null; continue; }
    if ((m = l.match(/^(?:category|cat)\s*[:\-]\s*(.+)/i)) || (m = l.match(/^#+\s*(.+)/))) { cat = m[1].trim(); cur = null; continue; }
    if ((m = l.match(/^a(?:nswer)?\s*[:.\-)]\s*(.+)/i)) && cur) { cur.a = m[1]; cur = null; continue; }
    const parts = l.split(/\s*(?:\||\t| => | — )\s*/); const strip = s => s.replace(/^(?:q(?:uestion)?\s*[:.\-)]|\d+[.)])\s*/i, '');
    if (parts.length >= 3) items.push({ cat: parts[0], q: strip(parts[1]), a: parts[2] }); else if (parts.length === 2) items.push({ cat, q: strip(parts[0]), a: parts[1] });
    else if ((m = l.match(/^(.+\?)\s+(\S.*)$/))) items.push({ cat, q: strip(m[1]), a: m[2] });
    else { cur = { cat, q: strip(l), a: '' }; items.push(cur); }
  }
  return items.map(x => ({ diff: '', selected: true, alts: [], options: [], ...x }));
}
async function parseImport({ name, data, text }) {
  if (text != null) { const t = text.trim(); if (/^[[{]/.test(t)) return fromJSON(t); const rows = parseCSV(t); if (/question/i.test(t.split('\n')[0]) && rows[0].length > 1) return rowsToItems(rows); return parsePaste(t); }
  const buf = Buffer.from(data, 'base64');
  if (/\.xlsx$/i.test(name)) { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf); const out = []; wb.eachSheet(ws => { const rows = []; ws.eachRow({ includeEmpty: false }, r => { const a = []; for (let i = 1; i <= Math.min(40, r.cellCount); i++) a.push(cell(r.getCell(i).value)); rows.push(a); }); if (rows.length) out.push(...rowsToItems(rows)); }); return out; }
  const s = buf.toString('utf8').replace(/^\ufeff/, ''); if (/\.json$/i.test(name)) return fromJSON(s); return rowsToItems(parseCSV(s));
}
function fromJSON(s) { const j = JSON.parse(s); const list = Array.isArray(j) ? j : j.questions; if (!Array.isArray(list)) throw new Error('That JSON has no question list.'); return list.map(x => ({ ...x, cat: x.cat || x.category || 'Imported', q: x.q || x.question || '', a: x.a || x.answer || '', selected: x.selected !== false, alts: x.alts || [], options: x.options || [] })); }
module.exports = { parseImport };
