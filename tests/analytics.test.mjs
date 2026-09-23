import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aggregatePeriods, companyEvents, confirmationBuckets, deliveryFilter, duePeriods, inPeriod, relativeSizes, trendPeriods, validDate } from '../lib/security/analytics.ts';

const event = (id, extra = {}) => ({ id, supplier_id: 'ours', buyer_id: 'buyer', amount: '0.0001', reason_code: 'initial', previous_id: null, delivered_on: '2026-09-23', due_on: '2026-10-23', ...extra });

test('analytics scopes ownership before resolving corrections and excludes cancellations', () => {
  const events = [event('old'), event('new', { previous_id: 'old', reason_code: 'correction' }), event('voided'), event('cancel', { previous_id: 'voided', reason_code: 'cancellation', amount: '0' }), event('foreign', { supplier_id: 'other', previous_id: 'new' })];
  assert.deepEqual(companyEvents(events, 'ours', 'supplier').map(e => e.id), ['new']);
  assert.deepEqual(companyEvents(events, 'ours', 'buyer'), []);
  assert.equal(companyEvents(events, 'outsider').length, 0);
  assert.deepEqual(companyEvents([events[1]], 'ours').map(e => e.id), ['new'], 'Truncated history still counts current correction once');
});

test('confirmation status ignores superseded decisions and includes every current record once', () => {
  const events = [event('a'), event('b'), event('c')];
  const buckets = confirmationBuckets(events, new Map([['old', { decision: 'confirmed' }], ['b', { decision: 'confirmed' }], ['c', { decision: 'disputed' }]]));
  assert.deepEqual(buckets.map(b => b.count), [1, 1, 1]);
  assert.deepEqual(buckets.map(b => b.amount), ['0.0001', '0.0001', '0.0001']);
  assert.ok(confirmationBuckets([], new Map()).every(b => b.count === 0 && b.amount === '0.0000'));
});

test('weekly and monthly buckets cross years and leap months without overlap or future claims', () => {
  const weeks = trendPeriods('2027-01-01', 'week');
  assert.equal(weeks.length, 8);
  assert.deepEqual(weeks.at(-1), { key: '2026-12-28', label: '12.28', from: '2026-12-28', to: '2027-01-01' });
  const months = trendPeriods('2024-03-01', 'month');
  assert.equal(months.at(-2).to, '2024-02-29');
  const buckets = aggregatePeriods([event('a', { delivered_on: '2024-02-29' }), event('b', { delivered_on: '2024-03-01' }), event('future', { delivered_on: '2024-03-02' })], months, 'delivered_on');
  assert.equal(buckets.reduce((n, b) => n + b.count, 0), 2);
  assert.equal(buckets.at(-1).count, 1);
});

test('due windows include each boundary exactly once without representing receipt status', () => {
  const periods = duePeriods('2026-12-31');
  const days = ['2026-12-30', '2026-12-31', '2027-01-07', '2027-01-08', '2027-01-30', '2027-01-31'];
  for (const day of days) assert.equal(periods.filter(p => inPeriod(day, p)).length, 1);
  assert.deepEqual(aggregatePeriods(days.map((day, i) => event(String(i), { due_on: day })), periods, 'due_on').map(b => b.count), [1, 2, 2, 1]);
});

test('aggregation remains exact beyond Number precision and ratios accept aggregate totals', () => {
  const amounts = [event('large', { amount: '99999999999999999999.9999' }), event('tiny')];
  const buckets = aggregatePeriods(amounts, [{ key: 'all', label: 'all' }], 'delivered_on');
  assert.equal(buckets[0].amount, '100000000000000000000.0000');
  assert.deepEqual(relativeSizes(['0', '50000000000000000000', buckets[0].amount]), [0, 50, 100]);
  assert.deepEqual(relativeSizes(['0.0000', '0']), [0, 0]);
  assert.throws(() => relativeSizes(['NaN']));
});

test('URL filters whitelist statuses and real dates, ignore reversed and malicious input', () => {
  assert.equal(validDate('2026-02-30'), false);
  assert.equal(validDate('2024-02-29'), true);
  for (const query of ['confirmation=__proto__&from=2026-02-30', 'from=2026-10-01&to=2026-09-01', 'from=%3Cscript%3E']) {
    assert.deepEqual(deliveryFilter(new URLSearchParams(query)), { confirmation: undefined });
  }
  assert.deepEqual(deliveryFilter(new URLSearchParams('confirmation=confirmed&from=2026-09-01&to=2026-09-30')), { confirmation: 'confirmed', from: '2026-09-01', to: '2026-09-30' });
});
