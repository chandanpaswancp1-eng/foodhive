#!/usr/bin/env node
/* Tests for public/portal-payouts.js (FHPortal): the noon payments response and
 * the per-channel replace. Synthetic numbers and references only.
 * Run: node scripts/test-portal-payouts.js */
const assert = require('assert');
const FHPortal = require('../public/portal-payouts.js');

let n = 0;
function test(name, fn) { fn(); n++; console.log('ok', name); }

const wallet = (lines) => ({ status: 'success', data: { lines, totalPaidAmount: 0, outstanding: 0, currency: 'AED' } });
const pay = { entryType: 'payment', date: '2026-12-07', amount: -1000, periodStart: '2026-11-23', periodEnd: '2026-12-07', referenceNr: 'bt_0000000000000000' };
const stmt = { entryType: 'statement', date: '2026-12-15', amount: 899.16, periodStart: '2026-12-08', periodEnd: '2026-12-15', referenceNr: 'NOON_X_AED_1' };

test('payment lines become payouts, statements are ignored', () => {
  const r = FHPortal.noonPayouts(wallet([pay, stmt]));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.payouts.length, 1);
  assert.deepStrictEqual(r.payouts[0], { channel: 'Noon', periodFrom: '2026-11-23', periodTo: '2026-12-07', paidOn: '2026-12-07', paid: 1000, ref: null, note: 'noon Payments', split: null });
});

test('bank reference never comes back', () => {
  const r = FHPortal.noonPayouts(wallet([pay]));
  assert.ok(!JSON.stringify(r).includes('bt_'), 'reference leaked');
});

test('amounts are rounded to the fils', () => {
  const r = FHPortal.noonPayouts(wallet([Object.assign({}, pay, { amount: -323.3549 })]));
  assert.strictEqual(r.payouts[0].paid, 323.35);
});

test('wrong shape is refused', () => {
  assert.strictEqual(FHPortal.noonPayouts({ status: 'error' }).ok, false);
  assert.strictEqual(FHPortal.noonPayouts(wallet([stmt])).ok, false, 'no payment lines');
  assert.strictEqual(FHPortal.noonPayouts(null).ok, false);
});

test('an unreadable payment line fails the whole paste', () => {
  assert.strictEqual(FHPortal.noonPayouts(wallet([pay, Object.assign({}, pay, { date: 'Dec 7' })])).ok, false);
  assert.strictEqual(FHPortal.noonPayouts(wallet([Object.assign({}, pay, { amount: 0 })])).ok, false, 'zero amount');
});

test('replaceChannel keeps other channels and other months', () => {
  const existing = [
    { channel: 'Noon', paidOn: '2026-12-07', paid: 1, periodFrom: '2026-11-23', periodTo: '2026-12-07' },
    { channel: 'Noon', paidOn: '2026-11-22', paid: 2, periodFrom: '2026-11-08', periodTo: '2026-11-22' },
    { channel: 'Talabat', paidOn: '2026-12-07', paid: 3, periodFrom: '2026-11-30', periodTo: '2026-12-06' },
  ];
  const fresh = [{ channel: 'Noon', paidOn: '2026-12-09', paid: 9, periodFrom: '2026-12-01', periodTo: '2026-12-08' }];
  const out = FHPortal.replaceChannel(existing, 'Noon', fresh);
  const paid = out.map(r => r.channel + ' ' + r.paidOn + ' ' + r.paid);
  // Noon's December row is in a month the paste covers, so it is replaced; November stays; Talabat stays.
  assert.deepStrictEqual(paid, ['Noon 2026-11-22 2', 'Noon 2026-12-09 9', 'Talabat 2026-12-07 3']);
});

test('replaceChannel with no existing rows just returns the new rows', () => {
  const fresh = [{ channel: 'Noon', paidOn: '2026-12-09', paid: 9 }];
  assert.deepStrictEqual(FHPortal.replaceChannel(undefined, 'Noon', fresh), fresh);
});

console.log(`\n${n} tests passed`);
