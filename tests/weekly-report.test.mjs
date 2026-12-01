import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const W = require('../dist/homebase-weekly-report.js');
const html = await readFile(new URL('../dist/index.html', import.meta.url), 'utf8');
const sw = await readFile(new URL('../dist/sw.js', import.meta.url), 'utf8');

// Week of Mon Nov 23 – Sun Nov 29, 2026 (America/New_York, EST = UTC-5).
const WEEK = '2026-11-23';
const trip = (id, at, earnings, miles, minutes, platform = 'Uber', extra = {}) => ({
  id, platform, date: at.slice(0, 10), startedAt: at, timePrecision: true, earnings, payType: 'gross',
  hours: minutes / 60, hoursType: 'active', miles, trips: 1, source: 'csv', ...extra
});
const shift = (i, at, {hours = 8, miles = null, gross = 0, platform = 'Uber', costs = 0} = {}) => ({
  id: 'shift:' + i, platform, date: at.slice(0, 10), startedAt: at, timePrecision: true, earnings: gross,
  hours, hoursType: 'online', shiftHours: hours, miles, trips: 0, costs, payType: 'gross'
});

test('weeks run Monday to Sunday in the driver\'s time zone', () => {
  assert.equal(W.weekStartOf('2026-11-29'), '2026-11-23');
  assert.equal(W.weekStartOf('2026-11-30'), '2026-11-30');
  // 3 AM UTC Monday is still Sunday night in Baltimore, so last full week ends Nov 22.
  assert.equal(W.lastFullWeek(Date.parse('2026-11-30T03:00:00Z')), '2026-11-16');
  assert.equal(W.lastFullWeek(Date.parse('2026-12-01T23:30:00Z')), '2026-11-23');
});

test('totals, per hour, per mile and empty miles come from saved data only', () => {
  const records = [
    trip('a', '2026-11-23T13:00:00Z', 20, 8, 20),
    trip('b', '2026-11-23T14:00:00Z', 30, 12, 30),
    trip('c', '2026-11-24T22:00:00Z', 50, 20, 40, 'Empower'),
    shift(0, '2026-11-23T12:00:00Z', {hours: 4, miles: 40}),
    // Outside the week: must not count.
    trip('z', '2026-11-30T15:00:00Z', 999, 5, 10)
  ];
  const r = W.build({records, weekStart: WEEK, carExpenses: [{date: '2026-11-24', amount: 25, type: 'Gas'}, {date: '2026-12-02', amount: 99, type: 'Gas'}]});
  assert.equal(r.totals.gross, 100);
  assert.equal(r.totals.trips, 3);
  assert.equal(r.totals.costs, 25);
  assert.equal(r.totals.net, 75);
  assert.equal(r.totals.onlineHours, 4);
  assert.equal(r.totals.perHour, 25); // online hours win over time with riders
  // Monday: 40 odometer miles, 20 with a rider -> 20 empty miles (50%).
  assert.equal(r.totals.deadMiles, 20);
  assert.equal(r.totals.deadShare, 0.5);
  // Total miles: Monday odometer 40 + Tuesday trip miles 20 (no odometer that day).
  assert.equal(r.totals.totalMiles, 60);
  assert.equal(r.totals.perMile, 1.67);
  assert.equal(r.days[0].gross, 50);
  assert.equal(r.days[1].gross, 50);
  assert.deepEqual(r.platforms.map(p => p.platform).sort(), ['Empower', 'Uber']);
  assert.ok(r.suggestions.some(s => s.kind === 'miles' && /50% of your miles had no rider/.test(s.text)));
});

test('only matching timestamps prove a duplicate', () => {
  const records = [
    trip('a', '2026-11-25T13:00:00Z', 20, 8, 20),
    trip('a-copy', '2026-11-25T13:00:00Z', 20, 8, 20),   // same app, time, amount -> once
    trip('d', '2026-11-25T13:05:00Z', 20, 8, 20)          // same amount, different time -> stays
  ];
  const r = W.build({records, weekStart: WEEK});
  assert.equal(r.totals.gross, 40);
  assert.equal(r.totals.trips, 2);
  assert.match(r.notes.join(' '), /1 duplicate row was counted once/);
});

test('a typed shift total never double counts trip-by-trip pay for the same app and day', () => {
  const records = [
    trip('a', '2026-11-26T15:00:00Z', 40, 10, 25),
    shift(0, '2026-11-26T14:00:00Z', {hours: 5, miles: 30, gross: 40}),
    // Different app the same day: its shift total still counts.
    shift(1, '2026-11-26T20:00:00Z', {hours: 2, miles: 10, gross: 35, platform: 'Lyft'})
  ];
  const r = W.build({records, weekStart: WEEK});
  assert.equal(r.totals.gross, 75);
  assert.equal(r.totals.onlineHours, 7);
  assert.equal(r.totals.odometerMiles, 40);
  assert.match(r.notes.join(' '), /typed shift total was left out of pay/);
});

test('missing data shows as a gap and a suggestion, never an estimate', () => {
  const r = W.build({records: [trip('a', '2026-11-27T15:00:00Z', 30, 9, 20)], weekStart: WEEK});
  assert.equal(r.totals.deadMiles, null);
  assert.equal(r.totals.deadShare, null);
  assert.equal(r.totals.netPerMile, null);
  assert.ok(r.suggestions.some(s => /odometer/.test(s.text)));
  assert.ok(r.suggestions.some(s => /car costs/.test(s.text)));
  const empty = W.build({records: [], weekStart: WEEK});
  assert.equal(empty.totals.gross, 0);
  assert.match(empty.suggestions[0].text, /No pay was saved/);
});

test('week over week change and best hours are reported', () => {
  const records = [
    trip('p1', '2026-11-17T14:00:00Z', 50, 10, 60), shift(0, '2026-11-17T13:00:00Z', {hours: 5}),
    trip('c1', '2026-11-24T23:00:00Z', 80, 10, 30), trip('c2', '2026-11-24T14:00:00Z', 20, 5, 20),
    shift(1, '2026-11-24T13:00:00Z', {hours: 5})
  ];
  const r = W.build({records, weekStart: WEEK});
  assert.equal(r.change.gross, 100);
  assert.equal(r.change.perHour, 100);
  assert.equal(r.bestHours[0].hour, 18); // 23:00 UTC = 6 PM EST
  assert.ok(r.suggestions.some(s => /6 PM/.test(s.text)));
  assert.ok(r.suggestions.some(s => /rose 100%/.test(s.text)));
});

test('payouts are not counted as pay twice', () => {
  const r = W.build({records: [trip('a', '2026-11-23T15:00:00Z', 30, 5, 20), {...trip('b', '2026-11-23T16:00:00Z', 300, 0, 0), payType: 'payout'}], weekStart: WEEK});
  assert.equal(r.totals.gross, 30);
});

test('the report is branded and escapes driver text', () => {
  const r = W.build({records: [trip('a', '2026-11-23T15:00:00Z', 30, 5, 20, '<img src=x onerror=1>')], weekStart: WEEK});
  const out = W.html(r);
  assert.match(out, /homebase-logo\.png/);
  assert.match(out, /Homebase weekly report/);
  assert.match(out, /Drive\. Earn\. Connect\./);
  assert.match(out, /<svg class="hb-wr-chart"/);
  assert.doesNotMatch(out, /<img src=x/);
  assert.match(out, /#079cff/);
  const doc = W.printable(r, {logo: 'https://example.test/homebase-logo.png'});
  assert.match(doc, /^<!doctype html>/);
  assert.match(doc, /print-color-adjust:exact/);
  assert.doesNotMatch(doc, /data-wr=/, 'the saved PDF has no buttons');
});

test('the app loads and precaches the weekly report', () => {
  assert.match(html, /<script src="homebase-weekly-report\.js\?v=\d+"><\/script>/);
  const order = ['homebase-planner.js', 'homebase-internal-ai.js', 'homebase-weekly-report.js'].map(f => html.indexOf('src="' + f));
  assert.ok(order.every(i => i > 0) && order[0] < order[2] && order[1] < order[2], 'loads after the Earnings screen scripts it hooks into');
  assert.match(sw, /'homebase-weekly-report\.js\?v=\d+'/);
});
