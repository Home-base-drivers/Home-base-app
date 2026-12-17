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
