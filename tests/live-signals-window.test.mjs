import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const P = require('../dist/homebase-public-data.js');
const HOUR = 3600_000;
const wf = fs.readFileSync(new URL('../.github/workflows/live-signals.yml', import.meta.url), 'utf8');
const windowMinutes = Number(wf.match(/active_minutes=(\d+)/)?.[1]);
const MILE_KM = 1.609344;
const BALTIMORE = [39.2904, -76.6122];

// A scheduled run refreshes a market only if a driver pinged it within the window.
const refreshedBy = (runs, pings, minutes) => runs.filter(run => pings.some(p => p <= run && run - p <= minutes * 60_000));
const km = (a, b) => { const r = n => n * Math.PI / 180, h = Math.sin(r(b[0] - a[0]) / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(r(b[1] - a[1]) / 2) ** 2; return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)); };
const ev = (id, name, venue, lat, lon, eventStart) => ({ id, name, venue, lat, lon, eventStart });

test('scheduled refresh keeps a market active for a week, read from the public table, not the 24 h RPC', () => {
  assert.equal(windowMinutes, 7 * 24 * 60, 'workflow counts a market active for 7 days');
  assert.match(wf, /\$SUPABASE_URL\/rest\/v1\/market_activity"/, 'reads market_activity directly');
  assert.doesNotMatch(wf, /rpc\/active_markets/, 'active_markets caps its window at 1440 minutes');
  assert.match(wf, /last_seen_at=gt\.\$since/);
  assert.match(wf, /market_id=neq\._any/, 'the on-demand claim row is never treated as a market');
});

test('Nov 16-19 2026: the old 2 h window skipped Baltimore on every run; the week window refreshes it', () => {
  // Real times (UTC) from the live-signals run log and the market_activity pings.
  const runs = ['2026-11-16T08:00:43Z', '2026-11-16T18:22:20Z', '2026-11-17T01:55:58Z', '2026-11-17T10:31:52Z',
    '2026-11-17T19:20:59Z', '2026-11-18T01:43:51Z', '2026-11-18T09:15:12Z', '2026-11-18T18:14:23Z',
    '2026-11-19T00:33:23Z', '2026-11-19T07:53:37Z', '2026-11-19T17:04:30Z', '2026-11-19T23:35:06Z'].map(Date.parse);
  const pings = ['2026-11-16T01:15:00Z', '2026-11-19T05:28:51Z'].map(Date.parse);
  assert.equal(refreshedBy(runs, pings, 120).length, 0);
  assert.equal(refreshedBy(runs, pings, windowMinutes).length, runs.length, 'every run refreshes Baltimore');
});

test('Dec 9-10 2026: the 24 h window skipped Baltimore after one day away; the week window keeps it fresh', () => {
  // Real scheduled runs. The 02:05 run on Dec 9 still saw Baltimore active and the 14:52 run did
  // not, so the app was last opened before Dec 8 14:52; it was next opened Dec 10 16:01 and the
  // newest calendar was from Dec 9 02:06 (38 h old), so the app showed no events.
  const runs = ['2026-12-09T02:05:58Z', '2026-12-09T14:52:20Z', '2026-12-10T05:26:56Z'].map(Date.parse);
  const pings = [Date.parse('2026-12-08T14:00:00Z')];
  assert.deepEqual(refreshedBy(runs, pings, 1440), [runs[0]]);
  const fresh = refreshedBy(runs, pings, windowMinutes);
  assert.deepEqual(fresh, runs);
  const opened = Date.parse('2026-12-10T16:01:52Z');
  assert.ok(opened - Math.max(...fresh) < 36 * HOUR, 'the newest calendar is usable when the driver opens the app');
});

test('a calendar stays usable for its 36 h window, then is hidden', () => {
  const generatedAt = '2026-12-09T02:06:08Z';
  const payload = { generatedAt, markets: [{ id: 'baltimore', center: { lat: BALTIMORE[0], lon: BALTIMORE[1] }, radiusKm: 58,
    ticketmaster: { status: 'active', fetchedAt: generatedAt, events: [ev('cfg-1', 'Concert', 'CFG Bank Arena', 39.2885, -76.6189, '2026-12-09T23:00:00Z')] } }] };
  assert.equal(P.eventsForLocation(payload, ...BALTIMORE, Date.parse('2026-12-09T22:00:00Z')).length, 1, '20 h old: shown');
  assert.equal(P.eventsForLocation(payload, ...BALTIMORE, Date.parse(generatedAt) + 37 * HOUR).length, 0, '37 h old: hidden');
});

test('events are limited to 30 miles from the driver (Dec 10 2026 snapshot venues)', () => {
  const now = Date.parse('2026-12-10T21:00:00Z'), at = '2026-12-11T00:00:00Z', fetchedAt = '2026-12-10T16:04:29Z';
  const balt = [ev('a', 'Show', 'Ottobar', 39.3184, -76.6185, at), ev('b', 'Dinner theatre', "Toby's Dinner Theatre Columbia", 39.2101, -76.8583, at),
    ev('c', 'Concert', 'The Fillmore Silver Spring', 38.9970, -77.0270, at)];
  const dc = [ev('d', 'Wizards v Pacers', 'Capital One Arena', 38.8981, -77.0209, at), ev('e', 'Stars', 'George Mason Center for the Arts', 38.8304, -77.3081, at)];
  const payload = { generatedAt: fetchedAt, markets: [
    { id: 'baltimore', center: { lat: BALTIMORE[0], lon: BALTIMORE[1] }, radiusKm: 58, ticketmaster: { status: 'active', fetchedAt, events: balt } },
    { id: 'washington-dc', center: { lat: 38.9072, lon: -77.0369 }, radiusKm: 40, ticketmaster: { status: 'active', fetchedAt, events: dc } }] };
  const rows = P.eventsForLocation(payload, ...BALTIMORE, now);
  for (const r of rows) assert.ok(km(BALTIMORE, [r.lat, r.lon]) <= 30 * MILE_KM, `${r.venue} is within 30 miles`);
  assert.deepEqual(rows.map(r => r.venue).sort(), ['Ottobar', "Toby's Dinner Theatre Columbia"]);
  // The circle follows the driver: working Silver Spring, the Fillmore, downtown DC, Fairfax and
  // Columbia are all inside 30 miles, and Ottobar in Baltimore is not.
  const silverSpring = [38.9907, -77.0261];
  const near = P.eventsForLocation(payload, ...silverSpring, now);
  for (const r of near) assert.ok(km(silverSpring, [r.lat, r.lon]) <= 30 * MILE_KM, `${r.venue} is within 30 miles`);
  assert.deepEqual(near.map(r => r.venue).sort(), ['Capital One Arena', 'George Mason Center for the Arts', 'The Fillmore Silver Spring', "Toby's Dinner Theatre Columbia"]);
});
