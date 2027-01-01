#!/usr/bin/env node
/* FHQuery.run: each grouping and figure worked out by hand. Run: node scripts/test-orders-query.js */
const assert = require('assert');
const Q = require('../public/orders-query.js');
const dkey = ms => new Date(ms + 4 * 3600e3).toISOString().slice(0, 10);
const hour = ms => new Date(ms + 4 * 3600e3).getUTCHours();
const at = (day, h) => Date.parse(`${day}T${String(h).padStart(2, '0')}:00:00+04:00`);
const O = [
  { receivedAt: at('2026-12-01', 12), receiptTotal: 105, discount: 0, channel: 'Talabat', brand: 'A', location: 'Motor City', payment: 'ONLINE' },
  { receivedAt: at('2026-12-01', 13), receiptTotal: 210, discount: 105, channel: 'Keeta 2.0', brand: 'B', location: 'Jaddaf', payment: 'ONLINE' },
  { receivedAt: at('2026-12-08', 12), receiptTotal: 52.5, discount: 0, channel: 'Talabat', brand: 'A', location: 'Motor City', payment: 'CASH' },
  { receivedAt: at('2026-12-08', 1), receiptTotal: 500, discount: 0, channel: 'Talabat', brand: 'A', location: 'Motor City', payment: 'CASH', cancelled: true },
  { receivedAt: at('2027-01-02', 12), receiptTotal: 1000, discount: 0, channel: 'Talabat', brand: 'A', location: 'Motor City', payment: 'CASH' },
];
const run = o => Q.run(O, Object.assign({ from: '2026-12-01', to: '2026-12-31', group_by: 'none' }, o), { dkey, hour });
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok   ' + name); };

t('totals: gross, discount, net ex-VAT, AOV; cancelled apart; other months out', () => {
  const r = run({}).total;
  assert.deepStrictEqual([r.orders, r.gross, r.discount, r.net, r.aov, r.cancelled, r.cancelledAmount], [3, 367.5, 105, 250, 83.33, 1, 500]);
});
t('by channel, largest net first', () => {
  const r = run({ group_by: 'channel' }).rows;
  assert.deepStrictEqual(r.map(x => [x.group, x.net]), [['Talabat', 150], ['Keeta 2.0', 100]]);
});
t('by kitchen, brand and payment', () => {
  assert.deepStrictEqual(run({ group_by: 'kitchen' }).rows.map(x => [x.group, x.orders]), [['Motor City', 2], ['Jaddaf', 1]]);
  assert.deepStrictEqual(run({ group_by: 'brand' }).rows.map(x => x.group), ['A', 'B']);
  assert.deepStrictEqual(run({ group_by: 'payment' }).rows.map(x => [x.group, x.orders]), [['ONLINE', 2], ['CASH', 1]]);
});
t('by day, week (Monday) and month, in date order', () => {
  assert.deepStrictEqual(run({ group_by: 'day' }).rows.map(x => x.group), ['2026-12-01', '2026-12-08']);
  assert.deepStrictEqual(run({ group_by: 'week' }).rows.map(x => x.group), ['2026-11-30', '2026-12-07']);
  assert.deepStrictEqual(run({ from: '2026-12-01', to: '2027-01-31', group_by: 'month' }).rows.map(x => [x.group, x.net]), [['2026-12', 250], ['2027-01', 952.38]]);
});
t('by hour is the Dubai hour', () => {
  assert.deepStrictEqual(run({ group_by: 'hour' }).rows.map(x => [x.group, x.orders, x.cancelled]), [['01:00', 0, 1], ['12:00', 2, 0], ['13:00', 1, 0]]);
});
t('filters: channel (any case), brand, branch', () => {
  assert.strictEqual(run({ channel: 'talabat' }).total.orders, 2);
  assert.strictEqual(run({ brand: 'B' }).total.net, 100);
  assert.strictEqual(run({ branch: 'Jaddaf' }).total.orders, 1);
  assert.strictEqual(run({ branch: 'All' }).total.orders, 3);
});
t('bad dates or grouping are refused', () => {
  assert.ok(run({ from: '01/12/2026' }).error);
  assert.ok(run({ from: '2026-12-31', to: '2026-12-01' }).error);
  assert.ok(run({ group_by: 'customer' }).error);
});
console.log(`\n${n} passed`);
