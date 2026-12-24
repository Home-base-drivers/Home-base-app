import test from 'node:test';
import assert from 'node:assert/strict';
import { isSuppressed, archivedEvents, mergeCheck, archiveFallback, fromArchive } from './calendar-archive-core.mjs';

const now = Date.parse('2026-12-08T15:00:00Z');
const market = { id: 'baltimore', timeZone: 'America/New_York' };
const source = { name: 'CFG Bank Arena', url: 'https://cfgbankarena.com/events/' };

test('isSuppressed catches postponed, canceled, TBA and unscheduled statuses', () => {
  assert.equal(isSuppressed({ eventStatus: 'EventPostponed' }), true);
  assert.equal(isSuppressed({ status: 'canceled' }), true);
  assert.equal(isSuppressed({ eventStatus: 'https://schema.org/EventCancelled' }), true);
  assert.equal(isSuppressed({ status: 'TBA' }), true);
  assert.equal(isSuppressed({ eventStatus: 'unscheduled' }), true);
  assert.equal(isSuppressed({ eventStatus: 'EventScheduled' }), false);
  assert.equal(isSuppressed({ status: 'active' }), false);
});

test('archivedEvents excludes suppressed tombstones but keeps valid scheduled events', () => {
  const entry = {
    events: [
      { id: 'wildnout', name: "Wild 'N Out", eventStart: '2026-12-09T00:00:00Z', eventStatus: 'EventPostponed' },
      { id: 'winterfest', name: 'Winterfest', eventStart: '2026-12-12T00:00:00Z', eventStatus: 'EventScheduled' },
      { id: 'ravens', name: 'Ravens vs Buccaneers', eventStart: '2026-12-13T18:00:00Z', status: 'active' },
      { id: 'meek', name: 'Meek Mill', eventStart: '2026-12-11T00:00:00Z', eventStatus: 'EventCancelled' }
    ]
  };
  const events = archivedEvents(entry, now, 7 * 24);
  assert.equal(events.length, 2);
  assert.ok(events.some(e => e.id === 'winterfest'));
  assert.ok(events.some(e => e.id === 'ravens'));
  assert.ok(!events.some(e => e.id === 'wildnout' || e.id === 'meek'));
});

test('archiveFallback does not revive older status-less occurrence when newer tombstone exists', () => {
  const archive = {
    sources: {
      [source.url]: {
        events: [
          { id: 'wildnout-old', name: "Wild 'N Out", eventStart: '2026-12-09T00:00:00Z' }, // status-less stale
          { id: 'wildnout-tomb', name: "Wild 'N Out", eventStart: '2026-12-09T00:00:00Z', eventStatus: 'EventPostponed' }
        ],
        lastSuccessAt: new Date(now - 3600_000).toISOString()
      }
    }
  };
  const live = { source: { ...source, status: 'unavailable' }, events: [] };
  const result = archiveFallback(archive, source, live, now, 7 * 24);
  assert.equal(result.events.length, 0, 'older status-less row must not revive over tombstone');
});

test('conflicting statuses prefer suppression; distinct dated replacement is preserved', () => {
  const entry = {
    events: [
      { id: 'wildnout', name: "Wild 'N Out", eventStart: '2026-12-09T00:00:00Z', eventStatus: 'EventScheduled', status: 'canceled' }, // conflict
      { id: 'wildnout-new', name: "Wild 'N Out", eventStart: '2026-12-20T00:00:00Z', eventStatus: 'EventScheduled' } // replacement
    ]
  };
  const events = archivedEvents(entry, now, 14 * 24);
  assert.equal(events.length, 1);
  assert.equal(events[0].id, 'wildnout-new');
});

test('mergeCheck retains tombstone but does not emit it for live demand', () => {
  const prev = { events: [{ id: 'stale', name: 'Old', eventStart: '2026-12-09T00:00:00Z' }] };
  const result = { source: { ...source, status: 'active' }, events: [{ id: 'tomb', name: 'Old', eventStart: '2026-12-09T00:00:00Z', eventStatus: 'EventPostponed' }] };
  const merged = mergeCheck(prev, result, { now, market, timeZone: market.timeZone });
  const liveEvents = archivedEvents(merged, now, 7 * 24);
  assert.equal(liveEvents.length, 0);
  assert.ok(merged.events.some(e => e.eventStatus === 'EventPostponed'));
});
