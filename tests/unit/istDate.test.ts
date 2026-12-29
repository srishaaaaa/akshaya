// Bill dates follow India time, not UTC (the bill date showed "yesterday" between 00:00 and 05:30 IST).
// Run: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { todayIST, timeIST, billTimestampIST, addDaysIsoDate } from '../../lib/istDate.ts';

test('just after midnight in India is already the next day', () => {
  // 19 Dec 2026 04:10 IST = 18 Dec 2026 22:40 UTC
  const now = new Date('2026-12-18T22:40:00Z');
  assert.equal(now.toISOString().slice(0, 10), '2026-12-18'); // the old, wrong way
  assert.equal(todayIST(now), '2026-12-19');
  assert.equal(timeIST(now), '04:10:00');
});

test('late evening in India stays on the same day', () => {
  assert.equal(todayIST(new Date('2026-12-19T18:00:00Z')), '2026-12-19'); // 23:30 IST
  assert.equal(todayIST(new Date('2026-12-19T18:30:00Z')), '2026-12-20'); // 00:00 IST
});

test('year is never stuck: it comes from the clock', () => {
  assert.equal(todayIST(new Date('2021-03-01T00:00:00Z')), '2021-03-01');
  assert.equal(todayIST(new Date('2027-01-01T00:00:00Z')), '2027-01-01');
});

test('a bill date keeps its Indian day when saved as UTC', () => {
  const now = new Date('2026-12-18T22:40:00Z'); // 04:10 IST on the 19th
  const iso = billTimestampIST('2026-12-19', now);
  assert.equal(iso, '2026-12-18T22:40:00.000Z');
  assert.equal(todayIST(new Date(iso)), '2026-12-19');
  // a past date picked by the admin keeps that date
  assert.equal(todayIST(new Date(billTimestampIST('2026-12-10', now))), '2026-12-10');
  assert.equal(billTimestampIST('', now), now.toISOString());
});

test('adding days crosses months and years', () => {
  assert.equal(addDaysIsoDate('2026-12-19', 30), '2027-01-18');
  assert.equal(addDaysIsoDate('2024-02-28', 1), '2024-02-29');
});
