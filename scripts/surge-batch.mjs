#!/usr/bin/env node
// Turns a batch of surge readings (typed from screenshots) into the shared surge file
// the app reads while it is open, so a new batch reaches the map without a release.
//
//   node scripts/surge-batch.mjs batch.txt --shared surge-readings.json   add to the shared file
//   node scripts/surge-batch.mjs batch.txt --bundle                       print rows for the app's built-in history
//
// One line per screenshot, New York time ("~" = the time is inferred, not read off a stamp):
//   U 1204 1713 Towson 11; Bel Air North 7.25        Uber map, dollars per trip
//   H 1204 1702 BWI 4.5                              Uber zone, dollars per active hour
//   E 1204 0641 Mondawmin 5; ~0737 Rosemont 7        Empower alerts, each with its own time
//   C 1204 0920                                      map checked, no dollar zones
// The year comes from a "# year 2026" line or --year. A reading keeps only the app, place,
// time and amount: never a rider, an address, a trip or earnings.
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

export const norm = v => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const pad = n => String(n).padStart(2, '0');
const KIND = { U: 'trip', H: 'hour', E: 'alert', C: 'calm' };

export function parseBatch(text, year = 2026) {
  const out = [];
  String(text).split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim(), y = /^#\s*year\s+(\d{4})/i.exec(line);
    if (y) { year = Number(y[1]); return; }
    if (!line || line.startsWith('#')) return;
    const m = /^([UEHC])\s+(\d{2})(\d{2})\s*(.*)$/.exec(line);
    if (!m) throw Error(`line ${i + 1}: not a reading: ${line.slice(0, 60)}`);
    const kind = KIND[m[1]], day = `${year}-${m[2]}-${m[3]}`;
    const clock = t => { const c = /^(~?)(\d{2})(\d{2})$/.exec(t); if (!c || +c[2] > 23 || +c[3] > 59) throw Error(`line ${i + 1}: bad time ${t}`); return { at: `${day}T${c[2]}:${c[3]}`, approx: !!c[1] }; };
    if (kind === 'calm') { out.push({ app: 'uber', kind, ...clock(m[4].trim()), line: i + 1 }); return; }
    let rest = m[4], shared = null;
    if (kind !== 'alert') { const c = /^(~?\d{4})\s+(.*)$/.exec(rest); if (!c) throw Error(`line ${i + 1}: no time`); shared = clock(c[1]); rest = c[2]; }
    for (const part of rest.split(';').map(s => s.trim()).filter(Boolean)) {
      const p = kind === 'alert' ? /^(~?\d{4})\s+(.+?)\s+(\d+(?:\.\d+)?)$/.exec(part) : /^()(.+?)\s+(\d+(?:\.\d+)?)$/.exec(part);
      if (!p) throw Error(`line ${i + 1}: cannot read "${part}"`);
      const usd = Number(p[3]); if (!(usd > 0 && usd <= 100)) throw Error(`line ${i + 1}: amount ${usd}`);
      out.push({ app: kind === 'alert' ? 'empower' : 'uber', kind, ...(shared || clock(p[1])), place: p[2], usd, line: i + 1 });
    }
  });
  return out;
}

// Known place names and where the map already draws them, plus config/surge-places.json.
export function placeIndex(rows, extra = {}) {
  const seen = new Map();
  for (const row of rows) for (const a of row.area_observations || []) if (Number.isFinite(a.lat) && Number.isFinite(a.lon)) {
    const k = norm(a.area); if (!k) continue; if (!seen.has(k)) seen.set(k, []); seen.get(k).push([a.lat, a.lon]);
  }
  const mid = list => { const s = [...list].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
  const index = new Map([...seen].map(([k, pts]) => [k, [+mid(pts.map(p => p[0])).toFixed(4), +mid(pts.map(p => p[1])).toFixed(4)]]));
  for (const [name, point] of Object.entries(extra)) if (Array.isArray(point)) index.set(norm(name), point);
  return index;
}
const km = (a, b) => { const r = Math.PI / 180, x = (b[1] - a[1]) * r * Math.cos((a[0] + b[0]) * r / 2), y = (b[0] - a[0]) * r; return Math.sqrt(x * x + y * y) * 6371; };

// A reading the map already holds: same app, same amount, same minute (within `slack`
// minutes when either time is inferred) and the same spot. Matching time is what proves it.
export function duplicateFinder(rows, { toMs, exactMin = 1, slackMin = 20 }) {
  const held = [];
  for (const row of rows) {
    const app = row.record_type === 'empower_reference' ? 'empower' : row.record_type === 'uber_reference' ? 'uber' : null; if (!app) continue;
    const notes = row.notifications || [], items = row.area_observations || [];
    items.forEach((a, i) => {
      if (!(a.shown_usd > 0) || !Number.isFinite(a.lat)) return;
      const own = notes.filter(n => n.area && norm(n.area) === norm(a.area)).map(n => n.at), list = own.length ? own : notes.length === items.length ? [notes[i].at] : notes.length ? notes.map(n => n.at) : [row.captured_at];
      for (const at of list) { const t = Date.parse(at); if (Number.isFinite(t)) held.push({ app, t, usd: Number(a.shown_usd), p: [a.lat, a.lon], loose: row.timestamp_confidence === 'low' || /approx|inferred|estimated/i.test(String(row.timestamp_method || '') + String(row.time_precision || '')) }); }
    });
  }
  return (reading, point) => { const t = toMs(reading.at); return held.some(h => h.app === reading.app && Math.abs(h.usd - reading.usd) < .01 && Math.abs(h.t - t) <= (reading.approx || h.loose ? slackMin : exactMin) * 60000 && km(h.p, point) <= 3); };
}

export const compact = (r, point) => [r.app === 'uber' ? 'U' : 'E', r.kind[0], r.at, r.usd ?? 0, r.place || '', point ? point[0] : 0, point ? point[1] : 0, r.approx ? 1 : 0];
export const rowKey = r => r[0] + r[1] + '|' + r[2] + '|' + norm(r[4]);

export function mergeShared(current, rows, now = new Date()) {
  const readings = Array.isArray(current?.readings) ? [...current.readings] : [], have = new Set(readings.map(rowKey)); let added = 0;
  for (const r of rows) { const k = rowKey(r); if (have.has(k)) continue; have.add(k); readings.push(r); added++; }
  readings.sort((a, b) => a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0);
  return { file: { version: 1, timeZone: 'America/New_York', updatedAt: now.toISOString(), readings }, added };
}

export function buildBatch(text, { year, rows, extra, toMs }) {
  const places = placeIndex(rows, extra), held = duplicateFinder(rows, { toMs }), unknown = new Set(), out = [], keys = new Set();
  let duplicates = 0;
  for (const r of parseBatch(text, year)) {
    const point = r.kind === 'calm' ? null : places.get(norm(r.place));
    if (r.kind !== 'calm' && !point) { unknown.add(r.place); continue; }
    if (r.kind !== 'calm' && held(r, point)) { duplicates++; continue; }
    const row = compact(r, point), k = rowKey(row);
    if (keys.has(k)) { duplicates++; continue; } keys.add(k); out.push(row);
  }
  return { rows: out, duplicates, unknown: [...unknown] };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const args = process.argv.slice(2), opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
  const files = args.filter((a, i) => !a.startsWith('--') && !['--shared', '--year'].includes(args[i - 1]));
  const H = require('../dist/homebase-demand-history.js'), rows = require('../tests/fixtures/load-history.cjs')();
  const extra = JSON.parse(fs.readFileSync(new URL('../config/surge-places.json', import.meta.url), 'utf8')).places;
  const all = [], unknown = new Set(); let duplicates = 0;
  for (const f of files) { const r = buildBatch(fs.readFileSync(f, 'utf8'), { year: Number(opt('--year')) || 2026, rows, extra, toMs: H.localToTime }); all.push(...r.rows); duplicates += r.duplicates; r.unknown.forEach(u => unknown.add(u)); }
  if (unknown.size) { console.error('Places not on the map yet (add them to config/surge-places.json):\n  ' + [...unknown].join('\n  ')); process.exit(1); }
  const shared = opt('--shared');
  if (shared) {
    const current = fs.existsSync(shared) ? JSON.parse(fs.readFileSync(shared, 'utf8')) : null, { file, added } = mergeShared(current, all);
    fs.writeFileSync(shared, '{"version":1,"timeZone":"America/New_York","updatedAt":' + JSON.stringify(file.updatedAt) + ',"readings":[\n' + file.readings.map(r => JSON.stringify(r)).join(',\n') + '\n]}\n');
    console.error(`added ${added}, already held ${duplicates + all.length - added}`);
  } else { console.log(all.map(r => JSON.stringify(r)).join(',\n')); console.error(`rows ${all.length}, already held ${duplicates}`); }
}
