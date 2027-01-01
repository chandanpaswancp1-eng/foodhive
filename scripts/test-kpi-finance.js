// KPI audit, Phase 2 (platform costs, cash & receivables, expenses & budget,
// finance overview): each figure worked out by hand on made-up data and
// compared with the shared code. Run: node scripts/test-kpi-finance.js
const C = require('../public/commission.js');
const PF = require('../public/pnl-figures.js');
const E = require('../public/finance-entries.js');
const P = require('../public/pnl.js');
let pass = 0, fail = 0;
const near = (a, b, m, tol = 0.005) => {
  if (a == null && b == null) { pass++; return; }
  if (a == null || b == null || !(Math.abs(a - b) <= tol)) { fail++; console.log('FAIL', m, a, 'expected', b); }
  else pass++;
};
const dkey = ms => new Date(ms + 4 * 3600 * 1000).toISOString().slice(0, 10);
const at = day => Date.parse(day + 'T10:00:00Z'); // 14:00 Dubai on that day
const order = (o) => Object.assign({ channel: 'Talabat', location: 'Motor City', brand: 'Test', receiptTotal: 105, discount: 0, netSales: 100, payment: 'CARD', cancelled: false, receivedAt: at('2026-10-05') }, o);

// ---------- Platform costs: contract model (FHCommission) ----------
// Base = netSales × 1.05 (menu value incl. VAT after discounts) = 105.
near(C.platformCostForOrder(order({ channel: 'Talabat' })), 27.30, 'Talabat: (24% + 2% fee) × base 105 = 27.30');
near(C.platformParts(order({ channel: 'Keeta 2.0', receivedAt: at('2026-10-05') })).commission, 27.00, 'Keeta commission: (25% + 2%) × 105 = 28.35, ex-VAT ÷ 1.05 = 27.00');
near(C.platformParts(order({ channel: 'Keeta 2.0', netSales: 10, receiptTotal: 10.5, receivedAt: at('2026-10-05') })).commission, (6 + 0.21) / 1.05, 'Keeta: AED 6 minimum on the 25% commission, fee on top, ex-VAT');
near(C.platformCostForOrder(order({ channel: 'Noon' })), 0.21 * 105, 'Noon: (19% + 2%) × 105 = 22.05');
near(C.platformCostForOrder(order({ channel: 'Deliveroo', receivedAt: at('2026-10-05') })), 10.5, 'Deliveroo Motor City, Oct: 10% × 105 = 10.50');
near(C.platformCostForOrder(order({ channel: 'Deliveroo', receivedAt: at('2026-11-05') })), 29.4, 'Deliveroo Motor City, Nov: 28% × 105 = 29.40');
near(C.platformCostForOrder(order({ channel: 'Deliveroo', receivedAt: at('2026-09-01') })), 0, 'Deliveroo before 23 Sep: 0%');
// Careem marketing: 4% of Net Sales ex-VAT from September 2026 (Schedule 1).
near(C.platformCostForOrder(order({ channel: 'Careem', receivedAt: at('2026-09-10') })), 0.23 * 105 + 0.02 * 105 + 4, 'Careem Sep: 25% × 105 + 4% of Net Sales 100');
near(C.platformCostForOrder(order({ channel: 'Careem', receivedAt: at('2026-08-10') })), 0.25 * 105, 'Careem August: no marketing yet (commission only)');
// Keeta subsidy: AED 4 incl. VAT (3.81 ex-VAT) on orders ≥ AED 25 pre-voucher, first 12 months.
near(C.platformParts(order({ channel: 'Keeta 2.0', receivedAt: at('2026-10-01') })).subsidy, 4 / 1.05, 'Keeta subsidy: AED 4 incl. VAT = 3.81 ex-VAT');
near(C.platformParts(order({ channel: 'Keeta 2.0', receivedAt: at('2026-10-01'), receiptTotal: 20, netSales: 19.05 })).subsidy, 0, 'Keeta subsidy: no subsidy under AED 25');
// Noon cancellation fee: 2% of base on a cancelled order after acceptance.
near(C.cancelFee(order({ channel: 'Noon', cancelled: true, postCancelled: true })), 2.10, 'Noon cancellation fee: 2% × 105');
near(C.cancelFee(order({ channel: 'Noon', cancelled: true, postCancelled: false })), 0, 'Noon: no fee when cancelled before acceptance');

// ---------- Platform costs: the statement (FHPnlFigures.platformCosts) ----------
const ctx = { settlements: null, rates: null, mail: { charges: {}, base: {} }, dkey, filters: {}, today: '2026-11-30' };
const orders = [
  order({ channel: 'Talabat', receivedAt: at('2026-10-05') }),
  order({ channel: 'Keeta 2.0', receivedAt: at('2026-10-06') }),
  order({ channel: 'Noon', cancelled: true, postCancelled: true, receivedAt: at('2026-10-07') }),
];
const pc = PF.platformCosts(orders, '2026-10-01', '2026-10-31', {}, ctx);
near(pc.commission, 27.30 + 27.00 + 0, 'statement commission = Talabat 27.30 + Keeta 27.00 (cancelled Noon has no commission)');
near(pc.cancel, 2.10, 'statement cancel = Noon cancellation fee on the cancelled order');
near(pc.perOrder, pc.commission + pc.subsidy + pc.marketing + pc.cancel + pc.above + pc.aboveEst + pc.card, 'identity: perOrder = its parts');
near(pc.total, pc.perOrder + pc.adjust + pc.fixed.total, 'identity: total = perOrder + one-offs + fixed fees');
// Fixed fee: Talabat AED 250 a month from 21 Oct 2026, prorated by day (11 of 31 days in October).
const pcFee = PF.platformCosts([], '2026-10-01', '2026-10-31', {}, ctx);
near(pcFee.fixed.total, 250 * 11 / 31, 'Talabat subscription: AED 250 × 11 days ÷ 31 (from 21 Oct)', 0.01);
const pcDeliveroo = PF.platformCosts([], '2026-12-01', '2026-12-31', {}, Object.assign({}, ctx, { today: '2026-12-31' })); // fees count up to today
near(pcDeliveroo.fixed.total, 50 * 86 + 250, 'December: Deliveroo AED 50 × 86 sites + Talabat AED 250');

// Portal rate: company-wide payouts set against every order (ctx.orders), so
// one kitchen's costs plus the other's equal the group's.
{
  const st = { platforms: {} };
  const FB = require('../public/fin-workbooks.js');
  const orig = FB.feeCoverage;
  FB.feeCoverage = () => ({ from: '2026-11-01', to: '2026-11-30' });
  const all = [order({ location: 'Motor City', receivedAt: at('2026-12-03') }), order({ location: 'Jaddaf', receivedAt: at('2026-12-04') })];
  const portal = { payouts: [{ channel: 'Talabat', periodFrom: '2026-12-01', periodTo: '2026-12-07', paid: 150 }] };
  const c2 = Object.assign({}, ctx, { settlements: st, portal, orders: all, today: '2026-12-10' });
  const r = PF.portalRatesFor(c2).Talabat;
  near(r && r.rate, (210 - 150) / 1.05 / 210, 'portal rate over both kitchens: (paid 210 − payouts 150) ÷ 1.05 ÷ 210');
  const one = PF.portalRatesFor(Object.assign({}, c2, { portal: Object.assign({}, portal) }), [all[0]]).Talabat;
  near(one && one.rate, r.rate, 'a Motor City-only call still uses every order, so the rate is the same');
  near(PF.estimateFor(all[1], c2, null, PF.portalRatesFor(c2)).cost, r.rate * 105, 'Jaddaf (no bank settlement) takes the portal rate inside its period');
  // The mailbox's bank credits continue the series: a later run joins the rate,
  // and a portal run the bank already credited for the same days counts once.
  const third = order({ receivedAt: at('2026-12-09') });
  const mailDoc = { payouts: [
    { channel: 'Talabat', bank: true, periodFrom: '2026-12-01', periodTo: '2026-12-07', paid: 150, paidOn: '2026-12-10' },
    { channel: 'Talabat', bank: true, periodFrom: '2026-12-08', periodTo: '2026-12-14', paid: 30, paidOn: '2026-12-17' }] };
  const c4 = Object.assign({}, c2, { portal: Object.assign({}, portal), orders: all.concat(third), mailDoc });
  const r4 = PF.portalRatesFor(c4).Talabat;
  near(r4 && r4.rate, (315 - 180) / 1.05 / 315, 'bank credits from the mailbox join the rate; the portal copy of the first run is not counted twice');
  near(r4 && r4.rate > 0.4 ? 1 : 0, 1, 'a rate above 50% is kept (Talabat, Dec 2026: 56%)');
  const c5 = Object.assign({}, c4, { portal: { payouts: [] }, mailDoc: { payouts: [Object.assign({}, mailDoc.payouts[1], { paid: 20 })] }, orders: [third] });
  near(PF.portalRatesFor(c5).Talabat == null ? 1 : 0, 1, 'a rate above 70% (payouts missing) is not used');
  // Each paid run costs what that run kept, so its expected payout is what was paid.
  near(r4.runs.length, 2, 'one rate per run');
  near(r4.runs[0].rate, (210 - 150) / 1.05 / 210, 'first run: 210 sold, 150 paid');
  near(r4.runs[1].rate, (105 - 30) / 1.05 / 105, 'second run: 105 sold, 30 paid');
  const exp = o => 105 - PF.orderCost(o, c4) * 1.05;
  near(exp(all[0]) + exp(all[1]), 150, 'run 1 expected payout = the 150 paid');
  near(exp(third), 30, 'run 2 expected payout = the 30 paid');
  const rv = E.receivables(c4.orders, [
    { channel: 'Talabat', location: 'Motor City', source: 'email', fifo: false, periodFrom: '2026-12-01', periodTo: '2026-12-07', received: 75, receivedOn: '2026-12-10' },
    { channel: 'Talabat', location: 'Motor City', source: 'email', fifo: false, periodFrom: '2026-12-08', periodTo: '2026-12-14', received: 30, receivedOn: '2026-12-17' }].concat(
    [{ channel: 'Talabat', location: 'Jaddaf', source: 'email', fifo: false, periodFrom: '2026-12-01', periodTo: '2026-12-07', received: 75, receivedOn: '2026-12-10' }]),
    dkey, o => PF.orderCost(o, c4), '2026-12-01', '2026-12-31', '2026-12-31');
  near(rv.short, 0, 'a paid run leaves nothing short-paid');
  near(rv.received, 180, 'every run is received in full');
  near(rv.extra || 0, 0, 'and no run pays above its expected payout');
  // A run that paid more than its sales hold keeps the platform's average.
  const c6 = Object.assign({}, c4, { portal: Object.assign({}, portal), mailDoc: { payouts: [mailDoc.payouts[0], Object.assign({}, mailDoc.payouts[1], { paid: 120 })] } });
  const r6 = PF.portalRatesFor(c6).Talabat;
  near(r6.runs[1].rate, r6.rate, 'run outside 0–90% takes the average');
  FB.feeCoverage = orig;
}
// The month after the last invoiced month: that month's invoiced rate for orders no bank or portal covers.
{
  const doc = { charges: [{ channel: 'Talabat', month: '2026-11', charge: 'Commission', net: 50, vat: 2.5 }] };
  const novO = [order({ receivedAt: at('2026-11-05') }), order({ receivedAt: at('2026-11-06') })];
  const mail = PF.mailIndex(doc, novO, dkey);
  near(mail.next.Talabat && mail.next.Talabat.rate, 50 / 210, 'invoiced rate = charges 50 ÷ customer-paid 210');
  const c3 = Object.assign({}, ctx, { mail });
  near(PF.orderCost(order({ location: 'Jaddaf', receivedAt: at('2026-12-05') }), c3), 50 / 210 * 105, 'December Jaddaf order: invoiced rate × 105');
  near(PF.orderCost(order({ location: 'Jaddaf', receivedAt: at('2027-01-05') }), c3), 27.30, 'two months on: back to the contract');
}

// ---------- Cash & receivables (FHEntries) ----------
// Expected payout = customer paid − platform cost × (1 + VAT on fees): 105 − 27.30 × 1.05.
const eo = order({ channel: 'Talabat' });
near(E.expectedPayout ? E.expectedPayout(eo, o => C.platformCostForOrder(o)) : null, 105 - 27.30 * 1.05, 'expected payout = 105 − 27.30 × 1.05 (VAT on Talabat fees)', 0.01);
// Receivable summary: still to receive = tracked − received, never below zero.
const rs = E.receivableSummary({ expected: 100, expectedAll: 120, received: 80, untracked: 20, nextDue: '2026-12-01' });
near(rs.expected, 120, 'Expected Amount = expectedAll');
near(rs.stillToReceive, 20, 'Still to receive = tracked 100 − received 80');
near(rs.notTracked, 20, 'Not tracked = untracked 20');
near(E.receivableSummary({ expected: 50, received: 80 }).stillToReceive, 0, 'Still to receive never negative');
// Days outstanding: balance ÷ (flow ÷ window days): 300 ÷ (3000 ÷ 30) = 3 days.
near(E.daysOutstanding(300, 3000, 30), 3, 'Days Sales Outstanding = balance ÷ daily flow (300 ÷ 100)');
near(E.daysOutstanding(300, 0, 30), null, 'Days Sales Outstanding: no flow, no figure');

// ---------- Expenses & budget (FHEntries) ----------
near(E.budgetFor(3100, '2026-10-01', '2026-10-10'), 1000, 'budget: 3,100 × 10 of 31 days = 1,000');
near(E.budgetFor(3100, '2026-10-25', '2026-11-05'), 3100 * 7 / 31 + 3100 * 5 / 30, 'budget across months: October 7 days + November 5 days');
near(E.budgetFor(null, '2026-10-01', '2026-10-10'), 0, 'budget: no monthly figure, no budget');
const bva = E.budgetVsActual({ Rent: 1200, Marketing: 300 }, { Rent: 3100 }, [], '2026-10-01', '2026-10-10');
const rent = bva.rows.find(r => r.category === 'Rent');
near(rent.budget, 1000, 'Rent budget for 10 days');
near(rent.variance, 200, 'Rent variance = actual 1,200 − budget 1,000 (positive = over)');
near(rent.variancePct, 0.2, 'Rent variance % = 200 ÷ 1,000');
const base = E.budgetVsActual({ Rent: 1000 }, {}, [{ Rent: 900 }, { Rent: 1000 }, { Rent: 1100 }], '2026-10-01', '2026-10-31');
near(base.rows.find(r => r.category === 'Rent').monthly, 1000, 'baseline = median of the last 3 months (900, 1,000, 1,100)');
near(base.rows.find(r => r.category === 'Rent').variance, 0, 'Rent variance 0 when actual equals the baseline for the whole month');

// ---------- Finance overview: break-even and labour (FHPnl) ----------
const s = P.fromDashboard({ net: 1000, orders: 50, food: 250, packaging: 50, platformTotal: 200, card: 20, depreciation: 10,
  byCat: { 'Salaries & Staff': 150, Rent: 100, Marketing: 30, Other: 40 } });
near(s.ratios.breakEven - s.lines.net, 640 - 1000, 'Break-even gap = break-even sales − Net Sales (negative = above break-even)');

console.log(`${pass} passed${fail ? `, ${fail} failed` : ''}`);
process.exit(fail ? 1 : 0);
