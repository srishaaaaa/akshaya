// Coupon rules: each coupon follows its own settings (no coupon is special-cased).
// Run: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { couponProblem, couponDiscountOn, couponBlocked } from '../../lib/coupons.ts';

const christmas = { code: 'CHRISTMAS', percentage: 10, is_active: true, expiry_date: '2026-12-25', usage_limit: 20, usage_count: 0, min_order_value: 600 };

test('a ₹1,310 bill meets a ₹600 minimum', () => {
  assert.equal(couponProblem(christmas, 1310, '9884850223', '2026-12-19'), null);
  assert.equal(couponDiscountOn(1310, 10), 131);
});

test('below the minimum gives the reason', () => {
  assert.match(couponProblem(christmas, 500, null, '2026-12-19') || '', /Minimum order is ₹600.00/);
});

test('valid for the whole expiry day (India time), expired the day after', () => {
  assert.equal(couponProblem(christmas, 1310, null, '2026-12-25'), null);
  assert.match(couponProblem(christmas, 1310, null, '2026-12-26') || '', /expired on 25 Dec 2026/);
});

test('usage limit: 19 of 20 ok, 20 of 20 used up', () => {
  assert.equal(couponProblem({ ...christmas, usage_count: 19 }, 1310, null, '2026-12-19'), null);
  assert.match(couponBlocked({ ...christmas, usage_count: 20 }, '2026-12-19') || '', /Used up \(20 of 20\)/);
});

test('turned off and sent-only coupons', () => {
  assert.match(couponProblem({ ...christmas, is_active: false }, 1310, null, '2026-12-19') || '', /turned off/);
  const sent = { ...christmas, sent_only: true, sent_phones: ['9884850223'] };
  assert.equal(couponProblem(sent, 1310, '+91 98848 50223', '2026-12-19'), null);
  assert.match(couponProblem(sent, 1310, '9000000000', '2026-12-19') || '', /not sent to this mobile/);
});
