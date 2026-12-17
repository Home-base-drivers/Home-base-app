import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const E=createRequire(import.meta.url)('../dist/homebase-earnings.js');

test('fuel economy is fill to fill from the odometer, and personal fills stay out of driving gas', () => {
  const r = E.fuelSummary([
    {date:'2026-01-03', totalCost:40, gallons:10, odometer:1300},
    {date:'2026-01-01', totalCost:30, gallons:9, odometer:1000},
    {date:'2026-01-05', totalCost:20, gallons:5, odometer:1400, personal:true},
  ]);
  assert.equal(r.fills, 3);
  assert.equal(r.driving, 70);
  assert.equal(r.personal, 20);
  assert.equal(r.miles, 400);
  assert.equal(r.mpg, 400 / 15);
  assert.equal(r.costPerMile, 60 / 400);
  assert.deepEqual(r.segments.map(s => s.mpg), [30, 20]);
});

test('a partial fill or a missing odometer does not make up a fuel economy', () => {
  const r = E.fuelSummary([
    {date:'2026-01-01', totalCost:30, gallons:9, odometer:1000},
    {date:'2026-01-02', totalCost:10, gallons:3, odometer:1100, fullTank:false},
    {date:'2026-01-03', totalCost:12, gallons:4},
  ]);
  assert.equal(r.mpg, null);
  assert.equal(r.driving, 52);
});

test('fills without an odometer between two full fills count toward that span', () => {
  const r = E.fuelSummary([
    {date:'2026-02-01', totalCost:40, gallons:10, odometer:2000},
    {date:'2026-02-02', totalCost:30, gallons:8},
    {date:'2026-02-03', totalCost:20, gallons:6, personal:true},
    {date:'2026-02-04', totalCost:44, gallons:11, odometer:2750},
  ]);
  assert.equal(r.segments.length, 1);
  assert.equal(r.miles, 750);
  assert.equal(r.mpg, 750 / 25);
  assert.equal(r.costPerMile, 94 / 750);
  assert.equal(r.personal, 20);
});

test('a partial fill with an odometer adds its gallons to the next full fill', () => {
  const r = E.fuelSummary([
    {date:'2026-03-01', totalCost:40, gallons:10, odometer:1000},
    {date:'2026-03-02', totalCost:12, gallons:4, odometer:1100, fullTank:false},
    {date:'2026-03-03', totalCost:28, gallons:8, odometer:1360},
  ]);
  assert.deepEqual(r.segments.map(s => [s.miles, s.gallons]), [[360, 12]]);
  assert.equal(r.mpg, 30);
});
