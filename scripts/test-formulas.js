// Formula audit (restructure part 4, Dec 2026): each check takes a figure's
// definition from public/metrics.js (FHMetrics), works it out by hand on
// small made-up data, and compares it with what the shared code returns.
// A definition that no longer matches its code fails here.
// Run: node scripts/test-formulas.js
const assert = require('assert');
const M = require('../public/metrics.js');
const P = require('../public/pnl.js');
const E = require('../public/finance-entries.js');
const C = require('../public/commission.js');
const G = require('../public/growth.js');
const H = require('../public/hr.js');
const O = require('../public/ops-review.js');

let pass = 0, fail = 0;
const close = (a, b, eps = 0.01) => assert.ok(a != null && Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
function check(label, fn) {
  try {
    assert.ok(M.get(label), `no definition for "${label}"`);
    fn(M.get(label).formula);
    pass++; console.log('ok  ', label);
  } catch (e) { fail++; console.log('FAIL', label, '-', e.message); }
}
const at = (d, h = 14) => Date.parse(`${d}T${String(h - 4).padStart(2, '0')}:00:00Z`); // Dubai local hour

// ---------- Profit & Loss (FHPnl) ----------
// Net 1,000; food 250; packaging 50; platform 200 (incl. card 20); labour 150;
// rent 80 + utilities 20; marketing 30; other 40; depreciation 10; 50 orders.
const st = P.fromDashboard({ net: 1000, orders: 50, food: 250, packaging: 50, platformTotal: 200, card: 20, byCat: { 'Salaries & Staff': 150, Rent: 80, Utilities: 20, Marketing: 30, Other: 40 }, depreciation: 10 });
const L = st.lines, R = st.ratios;
check('Gross Profit %', f => { assert.match(f, /packaging/); close(R.gpPct, (1000 - 250 - 50) / 1000); });
check('Contribution %', f => { assert.match(f, /card/); close(R.cmPct, (700 - 180 - 20) / 1000); });
check('Prime Cost %', f => { assert.match(f, /labour/); close(R.primePct, (250 + 50 + 150) / 1000); });
check('EBITDA', () => close(L.ebitda, 500 - 150 - 100 - 30 - 40));
check('EBITDA Margin %', () => close(R.ebitdaPct, 180 / 1000));
check('Net Result', f => { assert.match(f, /depreciation/); close(L.netResult, 170); });
check('Food Cost %', f => { assert.match(f, /no packaging/); close(R.foodPct, 0.25); });
check('COGS %', () => close(R.cogsPct, 0.3));
check('Platform Cost %', () => close(R.platformPct, 0.2));
check('Labour %', () => close(R.labourPct, 0.15));
check('Contribution / Order', () => close(R.perOrder.contribution, 500 / 50));
check('Break-even Sales', f => { assert.match(f, /contribution margin/); close(R.breakEven, (150 + 100 + 30 + 40) / 0.5); });
check('Break-even Gap', () => close(R.breakEven - L.net, 640 - 1000));
// Break-even plan. Above break-even (the statement above: EBITDA 180), then a
// loss-making one: Net 1,000, food 350 (target 25% = 250), packaging 50,
// platform 200 (card 20), fixed 500 (labour 300, rent 100, marketing 50,
// other 50), 50 orders over 10 days. Contribution 400 (40%), EBITDA −100.
{
  const up = P.breakEvenPlan(st, { days: 10, orders: 50, foodTarget: 0.25 });
  check('Safety Margin %', () => { close(up.safety, (1000 - 640) / 1000); assert.strictEqual(up.fixedCut, 0); assert.strictEqual(up.salesUpPct, 0); });
  const lo = P.fromDashboard({ net: 1000, orders: 50, food: 350, packaging: 50, platformTotal: 200, card: 20, byCat: { 'Salaries & Staff': 300, Rent: 100, Marketing: 50, Other: 50 } });
  const b = P.breakEvenPlan(lo, { days: 10, orders: 50, foodTarget: 0.25 });
  check('Break-even Sales / Day', () => { close(b.breakEven, 500 / 0.4); close(b.bePerDay, 1250 / 10); close(b.netPerDay, 100); });
  check('Sales Increase Needed %', () => close(b.salesUpPct, 250 / 1000, 1e-9));
  check('Break-even Orders / Day', () => close(b.beOrdersPerDay, 500 / (400 / 50) / 10));
  check('Extra Orders / Day', () => close(b.extraOrdersPerDay, (62.5 - 50) / 10));
  check('AOV Needed', () => { close(b.aovNeeded, 1250 / 50); close(b.aovNeeded * 50 * b.cm - b.fixed, 0); });
  check('Fixed Cost Cut Needed', () => { close(b.fixedCut, 100); close(b.fixedCutPct, 0.2, 1e-9); });
  check('Contribution Margin Needed', () => { close(b.cmNeeded, 0.5, 1e-9); close(b.cmGapPts, 0.1, 1e-9); });
  // Levers: food to 25% saves 100, which alone closes the 100 gap; platform
  // must fall to 10% alone; the mixed plan then needs no extra sales.
  assert.strictEqual(b.foodSaving, 100); assert.strictEqual(b.foodAlone, true);
  close(b.platformNeededPct, (200 - 100) / 1000, 1e-9); // platformTotal includes card
  assert.deepStrictEqual([b.mix.rest, b.mix.sales], [0, 0]);
  // Food target 30%: saves 50; the other 50 at the better margin (45%) needs 111.11 more sales.
  const m = P.breakEvenPlan(lo, { days: 10, orders: 50, foodTarget: 0.3 }).mix;
  close(m.sales, 50 / 0.45); close((400 + 50) + 0.45 * m.sales - 500, 0);
  // No margin: sales cannot reach it; no sales: nothing to compute.
  const neg = P.breakEvenPlan(P.fromDashboard({ net: 100, orders: 5, food: 80, packaging: 10, platformTotal: 30, byCat: { Rent: 50 } }), { days: 1, orders: 5 });
  assert.ok(neg.breakEven === null && neg.reach === false && neg.beOrdersPerDay === null && neg.fixedCut === 70);
  assert.strictEqual(P.breakEvenPlan(P.fromDashboard({ net: 0, byCat: { Rent: 50 } }), { days: 1 }), null);
  // No fixed costs and contribution exactly 0: at break-even (EBITDA 0), not "below" or "not reachable".
  const zero = P.breakEvenPlan(P.fromDashboard({ net: 100, orders: 5, food: 70, platformTotal: 30 }), { days: 1, orders: 5 });
  assert.ok(zero.above && zero.reach && zero.breakEven === 0 && zero.safety === 1, JSON.stringify(zero));
}
check('Operating Profit', f => { assert.match(f, /EBITDA/); close(L.ebitda, 1000 - 200 - 300 - 320); });

// ---------- Flash estimate (FHBooks) ----------
const B = require('../public/fin-workbooks.js');
{
  const m = (rev, food, rent, util) => { const opex = { payroll: 0, visa: 0, aggregator: 0, rent, utilities: util, repairs: 0, uniforms: 0, software: 0, professional: 0, marketing: 0, govFees: 0, bank: 0, other: 0 }; opex.total = rent + util; return { orders: 1, revenue: { talabat: rev, total: rev }, cogs: { food, packaging: 0, inventory: 0, total: food }, grossProfit: rev - food, opex, ebitda: rev - food - opex.total, depreciation: 300, net: rev - food - opex.total - 300 }; };
  const stm = { months: { '2026-09': m(1000, 400, 3000, 100), '2026-10': m(2000, 800, 3000, 900), '2026-11': m(3000, 1200, 3000, 200) } };
  check('Flash Estimate', f => {
    assert.match(f, /median of the last 3/); assert.match(f, /days elapsed/);
    const x = B.flashMonth(stm, '2026-12', { through: '2026-12-15', revenue: { talabat: 600 }, orders: 20 });
    close(x.cogs.food, 600 * 2400 / 6000); // no dashboard sales given: share of the statements' revenue
    assert.match(f, /dashboard Net Sales of those months/);
    const y = B.flashMonth(stm, '2026-12', { through: '2026-12-15', revenue: { talabat: 600 }, orders: 20, histNet: { '2026-09': 1000, '2026-10': 2000, '2026-11': 5000 } });
    close(y.cogs.food, 600 * 2400 / 8000); // history cost ÷ the dashboard's sales for those months
    close(x.opex.utilities, 200 * 15 / 31); // median 200 (900 is a one-off), 15 of 31 days
    close(x.depreciation, 300 * 15 / 31);
  });
  check('Projected Month-End EBITDA', f => {
    assert.match(f, /projected by weekday/);
    const x = B.flashMonth(stm, '2026-12', { through: '2026-12-15', revenue: { talabat: 600 }, orders: 20, projectedNet: 1240 }, { monthEnd: true });
    close(x.ebitda, 1240 - 1240 * 0.4 - 3000 - 200);
  });
}

// ---------- Platform costs (FHCommission) ----------
const ord = (channel, netSales, extra) => Object.assign({ channel, netSales, receiptTotal: netSales * 1.05, discount: 0, receivedAt: at('2026-11-15'), brand: 'Bagel Bloom', location: 'Motor City' }, extra);
check('Commission', f => {
  assert.match(f, /less charges/);
  close(C.commissionForOrder(ord('Talabat', 100)), 0.26 * 105);
  close(C.commissionForOrder(ord('Talabat', 100, { charges: 5 })), 0.26 * 100);
  assert.match(f, /Keeta.*ex-VAT/);
  close(C.commissionForOrder(ord('Keeta 2.0', 10)), (6 + 0.02 * 10.5) / 1.05); // AED 6 floor on the 25%, 2% on top; Keeta fees include VAT
  close(C.commissionForOrder(ord('Deliveroo', 100, { receivedAt: at('2026-11-15') })), 0.28 * 105);
  close(C.commissionForOrder(ord('Deliveroo', 100, { receivedAt: at('2026-09-01') })), 0);
});
check('Marketing on Platforms', f => { assert.match(f, /Careem Net Sales/); close(C.careemMarketing(ord('Careem', 100)), 0.04 * 100); close(C.careemMarketing(ord('Careem', 100, { receivedAt: at('2026-08-20') })), 0); });
check('Delivery Subsidies', f => {
  assert.match(f, /AED 4/);
  close(C.keetaSubsidy(ord('Keeta 2.0', 30, { receiptTotal: 30 })), 4 / 1.05); // VAT-inclusive
  close(C.keetaSubsidy(ord('Keeta 2.0', 20, { receiptTotal: 24 })), 0);
});

// ---------- Cash & receivables (FHEntries) ----------
check('Recon Variance', f => {
  assert.match(f, /Declared − system/);
  const orders = [
    { receivedAt: at('2026-11-02'), location: 'Motor City', channel: 'Take Away', payment: 'CASH', receiptTotal: 105, discount: 5 },
    { receivedAt: at('2026-11-02'), location: 'Motor City', channel: 'Take Away', payment: 'CARD', receiptTotal: 50, discount: 0 },
    { receivedAt: at('2026-11-02'), location: 'Motor City', channel: 'Take Away', payment: 'CASH', receiptTotal: 40, discount: 0, cancelled: true }
  ];
  const r = E.reconcile([{ date: '2026-11-02', location: 'Motor City', tender: 'Cash', declared: 95 }], orders, ms => new Date(ms + 4 * 3600e3).toISOString().slice(0, 10));
  close(r.variance, 95 - 100); // declared lines only; the card 50 was never declared, reported as undeclaredAmount
  close(r.undeclaredAmount, 50);
  close(r.cashVariance, -5);
  assert.strictEqual(r.daysReconciled, 1);
});
check('Days Sales Outstanding', f => { assert.match(f, /per day/); close(E.daysOutstanding(14000, 30000, 30), 14); });

// ---------- Expenses & budget ----------
check('Expenses vs Budget', f => {
  assert.match(f, /days in month/);
  const b = E.budgetVsActual({ Rent: 5000, Marketing: 1200 }, { Rent: 9000 }, [{ Marketing: 3000 }, { Marketing: 0 }, { Marketing: 1500 }], '2026-11-01', '2026-11-15');
  const rent = b.rows.find(x => x.category === 'Rent'), mk = b.rows.find(x => x.category === 'Marketing');
  close(rent.budget, 4500); assert.strictEqual(rent.basis, 'budget');
  close(mk.monthly, 1500); assert.strictEqual(mk.basis, 'baseline'); close(mk.budget, 750);
  close(b.actual / b.budget, 6200 / 5250);
});
check('Budget Variance', f => { assert.match(f, /positive = over/); const b = E.budgetVsActual({ Rent: 5000 }, { Rent: 9000 }, [], '2026-11-01', '2026-11-15'); close(b.variance, 500); assert.ok(b.rows[0].over); });

// ---------- Procurement ----------
check('Stock Turnover', () => { const s = E.stockTurns(36000, 10000, 14000, 30); close(s.turns, 3); close(s.annual, 36.5); });
check('Stock Days on Hand', () => close(E.stockTurns(36000, 10000, 14000, 30).daysOnHand, 14000 / 1200));
check('PO Match %', f => {
  assert.match(f, /30 days/); assert.match(f, /10%/);
  const r = E.poMatch([{ bill_id: 1, date: '2026-11-10', vendor_name: 'Fresh Co', total: 950, status: 'paid' }, { bill_id: 2, date: '2026-11-11', vendor_name: 'Fresh Co', total: 50, status: 'paid' }], [{ number: 'PO-1', date: '2026-11-01', vendor: 'Fresh Co LLC', total: 1000, status: 'billed' }], '2026-11-01', '2026-11-30');
  close(r.pct, 0.95);
});
check('Price Inflation (like-for-like)', () => {
  const p = (date, item, qty, unitCost) => ({ date, item, qty, unitCost, unit: 'kg' });
  const r = E.priceInflation([p('2026-10-03', 'Onion', 10, 2), p('2026-11-03', 'Onion', 30, 2.2), p('2026-10-04', 'Rice', 5, 10), p('2026-11-04', 'Rice', 5, 10)], ['2026-11-01', '2026-11-30'], ['2026-10-01', '2026-10-31']);
  close(r.pct, (2.2 * 10 + 10 * 5) / (2 * 10 + 10 * 5) - 1, 1e-6);
});
check('Purchase Price Variance', () => {
  const r = E.priceCheck([{ item: 'Onion', qty: 10, unitCost: 2.2, supplier: 'A' }, { item: 'Onion', qty: 10, unitCost: 1.9, supplier: 'B' }], { rows: [{ item: 'Onion', lowest: 2, recommended: 'B' }] });
  close(r.ppv, 2 - 1);
});
check('Paid Above Approved Price', f => { assert.match(f, /2%/); const r = E.priceCheck([{ item: 'Onion', qty: 10, unitCost: 2.03, supplier: 'A' }, { item: 'Onion', qty: 10, unitCost: 2.2, supplier: 'A' }], { rows: [{ item: 'Onion', lowest: 2 }] }); close(r.above, 2); });
check('Days Payable', f => {
  assert.match(f, /last 30 days/);
  const bills = [
    { date: '2026-11-20', total: 3000, balance: 3000, status: 'open', location_name: 'Smash & Stack' },
    { date: '2026-11-05', total: 1500, balance: 0, status: 'paid', location_name: 'Smash & Stack' },
    { date: '2026-09-01', total: 9000, balance: 1500, status: 'overdue', location_name: 'Smash & Stack' },
    { date: '2026-11-25', total: 900, balance: 900, status: 'draft', location_name: 'Smash & Stack' }
  ];
  const r = E.daysPayable(bills, '2026-11-30', null, 30);
  close(r.open, 4500); close(r.perDay, 150); close(r.days, 30);
});

// ---------- Targets (FHGrowth) ----------
// Weekly score: lower is better; 5 on a target of 5 scores 2, 5.5 (10% over) scores 1, 6 scores 0.
assert.strictEqual(O.points(5, 5), 2); assert.strictEqual(O.points(5.5, 5), 1); assert.strictEqual(O.points(6, 5), 0);
assert.strictEqual(O.points(null, 5), null);
console.log('ok   Weekly score points');
check('Achievement %', f => { assert.match(f, /whole target/); const a = G.achievement({ achieved: 40000, target: 100000, elapsedDays: 10, totalDays: 30 }); close(a.pct, 0.4); });
check('Need / Day vs Current / Day', f => {
  // Target 30,000 over 30 days; 10 complete days achieved 10,000 and today has 1,500 so far.
  // Days left = 20 (today + 19 more). Need = (30,000 − 11,500) ÷ 20 = 925, not (30,000 − 10,000) ÷ 20.
  const a = G.achievement({ achieved: 11500, target: 30000, elapsedDays: 11, totalDays: 30, partialDay: true, todaySoFar: 1500 });
  close(a.requiredDaily, 925);
  assert.match(f, /\(Target − achieved\)|Need \/ Day/);
});
// The 1st while still trading: no complete day, so the status is "early", not "No target".
assert.strictEqual(G.achievement({ achieved: 900, target: 500000, elapsedDays: 1, totalDays: 31, partialDay: true, todaySoFar: 900 }).rag, 'early');
assert.strictEqual(G.achievement({ achieved: 0, target: 0, elapsedDays: 1, totalDays: 31 }).rag, 'none');
// Channel plans close the gap at the same month-end projection the page gives
// the company (weekday projection), not a flat one: 10 days at 100 a day, target 5,000.
{
  const hist = [], rows = [];
  for (let d = 1; d <= 30; d++) hist.push({ key: '2026-11-' + String(d).padStart(2, '0'), channel: 'Talabat', netSales: 100, cancelled: false, hour: 13, discount: 0, brand: 'B' });
  for (let d = 1; d <= 10; d++) rows.push({ key: '2026-12-' + String(d).padStart(2, '0'), channel: 'Talabat', netSales: 100, cancelled: false });
  const base = { history: hist, monthRows: rows, targets: { Talabat: { sales: 5000, orders: 0 } }, commissionRates: { Talabat: 0.2 }, elapsedDays: 10, totalDays: 31, remainingDays: 21, monthKey: '2026-12', asOfDay: 10, partialDay: false, todayKey: '2026-12-11' };
  close(G.channelPlans(base).plans[0].gap, 5000 - 3100); // flat: 100 × 31
  close(G.channelPlans({ ...base, projected: { Talabat: 4000 } }).plans[0].gap, 1000);
  console.log('ok   Channel gap uses the projection given');
}
check('Gap to Target', f => { assert.match(f, /achieved to date/); close(G.achievement({ achieved: 40000, target: 100000, elapsedDays: 10, totalDays: 30 }).gap, 60000); });
check('Status', f => {
  assert.match(f, /98%/); assert.match(f, /90/);
  const rag = (achieved, elapsed) => G.achievement({ achieved, target: 30000, elapsedDays: elapsed, totalDays: 30 }).rag;
  assert.strictEqual(rag(9800, 10), 'on'); assert.strictEqual(rag(9500, 10), 'risk'); assert.strictEqual(rag(8900, 10), 'off');
  assert.strictEqual(G.projectedRag(29400, 30000), 'on'); assert.strictEqual(G.projectedRag(26000, 30000), 'off');
});

check('Target Achieved To Date', f => {
  // Target 100,000 over 30 days; 10 complete days have passed, so 33,333.33 should be reached by now.
  // Achieved 40,000 ÷ 33,333.33 = 1.20 (120%).
  assert.match(f, /pro-rated|complete days/);
  const a = G.achievement({ achieved: 40000, target: 100000, elapsedDays: 10, totalDays: 30 });
  close(a.paceRatio, 1.2, 0.0001);
  // Today's part-day sales are not counted until the day completes: 10 complete days, today 1,500 so far.
  const b = G.achievement({ achieved: 41500, target: 100000, elapsedDays: 11, totalDays: 30, partialDay: true, todaySoFar: 1500 });
  close(b.paceRatio, 40000 / (100000 * 10 / 30), 0.0001);
});
check('Stock Turnover', f => {
  // COGS 3,000 in a 30-day month; opening 1,000 and closing 2,000 → average 1,500.
  // Turns = 3,000 ÷ 1,500 = 2.00; a year = 2 × 365 ÷ 30 = 24.33; days on hand = 2,000 ÷ (3,000 ÷ 30) = 20.
  assert.match(f, /average stock/);
  const t = E.stockTurns(3000, 1000, 2000, 30);
  close(t.avg, 1500); close(t.turns, 2); close(t.annual, 24.33, 0.01); close(t.daysOnHand, 20);
  assert.strictEqual(E.stockTurns(3000, 0, 2000, 30).basis, 'closing');
});

check('Count Coverage', f => {
  // Five counted items; three have a price (valued), one has no match, one is in a count unit with no price.
  // Coverage = 3 ÷ 5 = 60%.
  assert.match(f, /counted items with a price/i);
  const s = E.inventorySummary({ rows: [
    { status: 'valued', value: 100 }, { status: 'valued', value: 50 }, { status: 'valued', value: 25 },
    { status: 'no-match' }, { status: 'unit' },
  ] });
  close(s.valued / s.items, 0.6, 0.0001);
});

// ---------- HR (FHHR) ----------
const staff = { basic: 3000, housing: 2250, travel: 1500, other: 750, total: 7500, joiningDate: '2025-12-01' };
check('Gratuity Accrued', f => { assert.match(f, /21 days/); close(H.gratuity(staff, '2026-11-30'), 3000 / 30 * 21, 0.01); /* service days count the joining day: one year to 30 Nov */
  /* After 5 years, 30 days a year; capped at 2 years' total pay. */
  const veteran = { ...staff, joiningDate: '2018-12-01' };
  const yrs = H.serviceDays(veteran, '2026-11-30') / 365;
  close(H.gratuity(veteran, '2026-11-30'), 100 * 21 * 5 + 100 * 30 * (yrs - 5), 0.01);
  close(H.gratuity({ ...staff, total: 3000, joiningDate: '1990-01-01' }, '2026-11-30'), 3000 * 24, 0.01); });
check('In Probation', f => { assert.match(f, /6 months/); assert.strictEqual(H.probationEnd({ joiningDate: '2026-07-15' }), '2027-01-15'); });

// Packaging bought: two lines and a credit, food and another kitchen's lines stay out.
check('Packaging Purchases', f => {
  assert.match(f, /part of Total Purchases/);
  const P = (location, category, qty, unitCost) => ({ date: '2026-11-10', location, category, qty, unitCost, item: 'x', unit: 'pcs', supplier: 'S' });
  const docs = { '2026-11': { stock: [], purchases: [P('Motor City', 'Packaging', 100, 2), P('Motor City', 'Packaging', 10, 5), P('Motor City', 'Packaging', -1, 30), P('Motor City', 'Dairy', 4, 25), P('Jaddaf', 'Packaging', 1, 40)] } };
  const mc = E.cogs(docs, '2026-11-01', '2026-11-30', 'Motor City'), all = E.cogs(docs, '2026-11-01', '2026-11-30', 'All');
  close(mc.byCat.Packaging, 200 + 50 - 30); close(all.byCat.Packaging, 220 + 40); close(all.total, 260 + 100);
});

console.log(`\n${pass} passed${fail ? `, ${fail} failed` : ''}`);
process.exit(fail ? 1 : 0);
