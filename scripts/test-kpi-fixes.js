// Tests for the KPI calculation fixes that live in shared modules (the page
// tiles in public/app.js are covered by the browser check, not here).
// Run: node scripts/test-kpi-fixes.js
const assert = require('assert');
const E = require('../public/finance-entries.js');
const P = require('../public/pnl.js');
const O = require('../public/ops-review.js');
const H = require('../public/hr.js');
const F = require('../public/erp.js');
const K = require('../public/kpi-figures.js');

let pass = 0;
const t = (name, fn) => { fn(); pass++; console.log('ok  ', name); };
const close = (a, b, m, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${m}: ${a} vs ${b}`);

// Expenses vs Budget: a category with no budget and no history is left out of
// both totals (so budget and actual cover the same categories) and counted apart.
t('budget totals leave out categories with no budget or history', () => {
  const r = E.budgetVsActual({ Rent: 20000, Other: 500 }, { Rent: 16000 }, [], '2026-11-01', '2026-11-30');
  assert.strictEqual(r.budget, 16000);
  assert.strictEqual(r.actual, 20000);
  assert.deepStrictEqual(r.unbudgeted, { count: 1, actual: 500 });
});

// Days Sales Outstanding: balance ÷ expected per day over the window, the date filter not involved.
t('daysOutstanding: balance over a 30-day flow', () => {
  close(E.daysOutstanding(3000, 9000, 30), 10, 'balance 3000 on 9000 over 30 days');
  assert.strictEqual(E.daysOutstanding(100, 0, 30), null);
});

// Corporate tax: worked out per calendar month and summed, not once on the total.
t('corporate tax on a multi-month range is the sum of the monthly taxes', () => {
  // Revenue equals the two months' EBITDA (no costs), so the statement and the monthly figures agree.
  const m = { revenue: { total: 200000 }, cogs: { total: 0, packaging: 0 }, opex: {}, ebitda: 200000, depreciation: 0, net: 200000, orders: 0,
    months: ['2026-10', '2026-11'], monthly: [{ m: '2026-10', ebitda: 120000, depreciation: 0 }, { m: '2026-11', ebitda: 80000, depreciation: 0 }] };
  const s = P.fromStatements(m);
  close(s.lines.tax, P.corporateTax(120000, 31) + P.corporateTax(80000, 30), 'monthly tax');
  close(s.lines.netResult, 200000 - s.lines.tax, 'net result after the summed tax');
});

// Weekly Ops: a target of 0 is refused (it would make the ratio infinite).
t('weekly ops refuses a zero target', () => {
  assert.match(O.validate({ targets: { delayed: 0 } }), /must be a number/);
  assert.strictEqual(O.validate({ targets: { delayed: 0.1 } }), null);
});

// HR: a blank visa status is not Done, so it is pending.
t('HR visa pending counts a blank status', () => {
  const doc = { staff: [
    { id: 'a', firstName: 'A', lastName: 'A', joiningDate: '2025-01-01', visaStatus: '', paid: {} },
    { id: 'b', firstName: 'B', lastName: 'B', joiningDate: '2025-01-01', visaStatus: 'Done', paid: {} }
  ], months: ['2026-09'] };
  const s = H.summary(H.cleanRoster(doc), '2026-09');
  assert.strictEqual(s.visaPending, 1);
});

// ERP: comped units (no revenue) are not costed in ingredient cost either.
t('ingredient cost skips comped units', () => {
  const recipes = [{ item: 'Wrap', ingredient: 'Chicken', qty: 0.25, unit: 'kg' }];
  const priceOf = (ing, dim) => (ing === 'chicken' && dim === 'mass' ? 20 : null);
  const r = F.ingredientCosts([
    { item: 'Wrap', location: 'Motor City', qty: 2, revenue: 30 },
    { item: 'Wrap', location: 'Motor City', qty: 1, revenue: 0 }
  ], recipes, priceOf);
  const row = r.rows.find(x => x.ingredient === 'Chicken');
  close(row.qtyUsed, 0.5, 'only the 2 paid wraps');
});

// Whole days: today's part-day is left out of Avg Orders / Day while another day
// is in range; a lone today still counts (so the tile is not blank).
t('avg orders per day leaves today out while it is open', () => {
  const day = o => o.d;
  const orders = [{ d: '2026-12-14' }, { d: '2026-12-14' }, { d: '2026-12-15' }, { d: '2026-12-16' }];
  const keys = new Set(orders.map(day));
  const r = K.avgBasis(orders, keys, day, '2026-12-16');
  assert.strictEqual(r.partial, true);
  assert.strictEqual(r.days, 2);
  assert.strictEqual(r.n, 3);
  // 3 orders over 2 whole days = 1.5 a day
  close(r.n / r.days, 1.5, 'whole-day average');
});
t('avg orders per day counts a lone today', () => {
  const day = o => o.d;
  const orders = [{ d: '2026-12-16' }, { d: '2026-12-16' }];
  const r = K.avgBasis(orders, new Set(orders.map(day)), day, '2026-12-16');
  assert.strictEqual(r.partial, false);
  assert.strictEqual(r.days, 1);
  assert.strictEqual(r.n, 2);
});
t('avg orders per day: today alone uses the recent complete days, not today', () => {
  const day = o => o.d;
  const today = [{ d: '2026-12-21' }, { d: '2026-12-21' }, { d: '2026-12-21' }];
  const recentOrders = [{ d: '2026-12-19' }, { d: '2026-12-20' }, { d: '2026-12-20' }, { d: '2026-12-20' }];
  const recent = () => ({ orders: recentOrders, keys: new Set(recentOrders.map(day)) });
  const r = K.avgBasis(today, new Set(today.map(day)), day, '2026-12-21', recent);
  assert.deepStrictEqual([r.recent, r.n, r.days], [true, 4, 2]);
  // no history: falls back to today alone, as before
  const none = K.avgBasis(today, new Set(today.map(day)), day, '2026-12-21', () => ({ orders: [], keys: new Set() }));
  assert.deepStrictEqual([!!none.recent, none.n, none.days], [false, 3, 1]);
  // a range with whole days ignores recent
  const two = [{ d: '2026-12-20' }, { d: '2026-12-21' }];
  assert.strictEqual(K.avgBasis(two, new Set(two.map(day)), day, '2026-12-21', recent).recent, undefined);
});
// Refunds: the amount the customer was charged (receipt less discount).
t('paid amount is receipt less discount', () => {
  assert.strictEqual(K.paidOf({ receiptTotal: 100, discount: 25 }), 75);
  assert.strictEqual(K.paidOf({ receiptTotal: 40 }), 40);
});

console.log(`\n${pass} passed`);
