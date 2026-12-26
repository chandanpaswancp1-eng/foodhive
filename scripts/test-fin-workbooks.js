// Tests for public/fin-workbooks.js (FHBooks). Synthetic sheets always run;
// the three real workbooks are checked too when they are in ~/Downloads
// (read-only parse, nothing written). Run: node scripts/test-fin-workbooks.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const B = require('../public/fin-workbooks.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const near = (a, b, m, tol = 0.01) => ok(Math.abs(a - b) <= tol, `${m}: ${a} vs ${b}`);
const S = n => 46000 + n; // Excel serial days

// ---- synthetic statements ----
function plSheet(netOverride) {
  return [
    ['Food Hive'], [null, 'Pre-Q3', 'Oct-26', 'Nov-26'],
    ['Net orders (number)', 0, 100, 120],
    ['REVENUE'], ['   Revenue - Talabat', 0, 1000, 1200], ['   Revenue - Direct (take-away)', 0, 200, 300], [null, 0, 1200, 1500],
    ['COST OF SALES'], ['   Food & beverage purchases', 0, -400, -500], ['   Kitchen consumables, packaging', 0, -100, -100], [null, 0, -500, -600],
    ['GROSS PROFIT', 0, 700, 900],
    ['OPERATING EXPENSES'], ['   Salaries & Benefits', -50, -300, -300], ['   Rent & lease costs', 0, -200, -200], [null, -50, -500, -500],
    ['EBITDA', -50, 200, 400], ['   Depreciation', 0, -20, -20],
    ['NET RESULT FOR THE PERIOD', -50, 180, netOverride == null ? 380 : netOverride]
  ];
}
const bsSheet = [['Balance'], [null, S(300), S(331)], ['ASSETS'], ['Cash', 100, 150], ['TOTAL ASSETS', 100, 150], ['LIABILITIES'], ['Payables', 40, 60], ['EQUITY'], ['Capital', 60, 90], ['TOTAL LIABILITIES AND EQUITY', 100, 150]];
let r = B.parse({ 'P&L': plSheet(), 'Balance Sheet': bsSheet });
ok(r.kind === 'statements' && r.ok, 'synthetic statements parse and pass checks');
near(r.data.months['2026-11'].net, 380, 'Nov net');
near(r.data.months['2026-11'].revenue.talabat, 1200, 'Nov Talabat revenue');
near(r.data.months['2026-11'].opex.rent, 200, 'Nov rent (positive cost)');
ok(r.data.balance.dates.length === 2, 'two balance dates');
r = B.parse({ 'P&L': plSheet(999), 'Balance Sheet': bsSheet });
ok(r.ok === false && r.checks.some(c => !c.ok && /net result/.test(c.label)), 'a net result that does not add up is refused');
const badBs = bsSheet.map(x => x.slice()); badBs[9][2] = 149;
r = B.parse({ 'P&L': plSheet(), 'Balance Sheet': badBs });
ok(r.ok === false, 'an unbalanced balance sheet is refused');

// ---- synthetic settlements ----
const H = ['Settlement (period)', 'From', 'To', 'EIB credit date', 'Orders', 'Gross before discounts', 'Discounts', 'Sales after discounts', 'Commission', 'Fees', 'Expected net payout', 'Received in EIB'];
const plat = (rec, total) => [['x'], H,
  ['1-7 Nov', S(327), S(333), S(335), 10, 500, 0, 400, 0, 0, 300, rec],
  ['Registration fees deducted', null, null, null, null, null, null, null, null, null, -100, null],
  ['8-14 Nov', S(334), S(340), S(342), 10, 500, 0, 600, 0, 0, 400, 420],
  ['Accrued, not yet paid', S(341), S(345), S(350), 5, 200, 0, 200, 0, 0, 150, null],
  ['Total settled periods', null, null, null, 20, 1000, 0, 1000, 0, 0, 700, total]];
const contracts = [['Platform', 'Contract (LOA number)', 'Signing date', 'Commencement date', 'Initial term', 'Expiry date'],
  ['Talabat', 'Bagel Bloom (OQ-0010978599)', S(270), S(270), '1 year', S(635)], [null, 'Simply Burger', 'No LOA on file', null, null, null]];
const st = { 'Contract Dates': contracts };
B.PLATFORMS.forEach(p => { st[p] = plat(280, 700); });
r = B.parse(st);
ok(r.kind === 'settlements' && r.ok, 'synthetic settlements parse and pass checks');
ok(r.data.platforms.Talabat.rows.length === 2, 'two runs, accrued row kept apart');
ok(r.data.platforms.Talabat.adjustments[0].amount === 100, 'registration fee deduction read as a one-off');
ok(r.data.platforms.Talabat.accrued && r.data.platforms.Talabat.accrued.sales === 200, 'accrued period read');
ok(r.data.contracts.length === 2 && r.data.contracts[0].ref === 'OQ-0010978599' && !r.data.contracts[1].onFile, 'contracts: number split off, "no LOA" kept as not on file');
ok(B.talabatBrands(r.data).length === 1, 'only contracts on file pay a subscription');
st.Careem = plat(280, 999);
ok(B.parse(st).ok === false, 'settlements that do not add up to the sheet total are refused');
st.Careem = plat(280, 700);
// cost rates: Talabat no VAT on fees, Careem 5%.
const cd = B.clean('settlements', r.data);
const rt = { rows: [{ name: 'Careem', vatOnFees: 0.05 }, { name: 'Talabat', vatOnFees: 0 }, { name: 'Card acquiring (Network International)', payFee: 0.0162 }] };
let c = B.costRate(cd, rt, 'Talabat', '2026-11-03');
ok(c.actual && Math.abs(c.rate - 0.3 / 1.05) < 1e-9, 'settled day: (sales − received) / sales, VAT on fees out (Talabat 5%, its tax invoices, whatever the Rates sheet says)');
c = B.costRate(cd, rt, 'Careem', '2026-11-03');
ok(Math.abs(c.rate - 0.3 / 1.05) < 1e-9, 'VAT on fees taken out for Careem');
c = B.costRate(cd, rt, 'Talabat', '2026-11-20');
ok(!c.actual && Math.abs(c.rate - (1000 - 700) / 1000 / 1.05) < 1e-9, 'unpaid day: last runs');
ok(B.costRate(cd, rt, 'Talabat', '2026-10-01') === null, 'before the first run: no rate (contract model)');
ok(B.cardFee(rt) === 0.0162, 'card fee');
ok(B.coveredTo(cd).Talabat === '2026-11-14', 'covered to');

// ---- payouts ----
const pr = B.payoutRows(cd);
ok(pr.length === 10 && pr.every(r => !r.fifo && r.location === 'Motor City'), 'settlement payout rows with their own periods');
const zr = [{ channel: 'Talabat', location: 'Motor City', receivedOn: '2026-11-10', periodTo: '2026-11-10' }, { channel: 'Talabat', location: 'Motor City', receivedOn: '2026-12-20', periodTo: '2026-12-20' }];
const mp = B.mergePayouts(zr, cd);
ok(mp.length === 11 && mp.some(r => r.receivedOn === '2026-12-20' && !r.source), 'Zoho transfers up to the last settlement credit are replaced, later ones kept');
ok(B.mergePayouts(zr, null).length === 2, 'no settlements: Zoho payouts unchanged');
const ord = { channel: 'Talabat', location: 'Motor City', receivedAt: Date.parse('2026-11-03T10:00:00+04:00'), receiptTotal: 110, discount: 10 };
near(B.bankCost(ord, cd, rt).cost, 30 / 1.05, 'bank cost of a settled Motor City order');
ok(B.bankCost(Object.assign({}, ord, { location: 'Jaddaf' }), cd, rt) === null, 'Jaddaf stays on the contract model');
ok(B.bankCost(Object.assign({}, ord, { channel: 'Take Away' }), cd, rt) === null, 'own channels have no bank cost');
near(B.cardFeeFor({ channel: 'Take Away', payment: 'CARD', receiptTotal: 100, discount: 0 }, rt), 1.62, 'card fee on own-channel card sales');
ok(B.cardFeeFor({ channel: 'Take Away', payment: 'CASH', receiptTotal: 100, discount: 0 }, rt) === 0, 'no card fee on cash');
const adj = B.adjustmentsIn(cd, rt, '2026-11-01', '2026-11-30');
ok(adj.length === 5 && adj.every(a => a.amount === 100 || Math.abs(a.amount - 100 / 1.05) < 1e-9), 'one-off deductions dated, VAT on fees out');
ok(B.feeCountsFrom(cd, 'Talabat') === '2026-11-14' && B.feeCountsFrom(null, 'Talabat') === null, 'fees count only after the last settlement');
{
  const C = require('../public/commission.js');
  const fee = [{ channel: 'Talabat', label: 'x', location: 'Motor City', perMonth: 300, from: '2026-11-01' }];
  const cov = () => ({ from: '2026-11-11', to: '2026-11-20' });
  near(C.fixedFees('2026-11-01', '2026-11-30', null, null, fee, cov).total, 300 * 10 / 30, 'a fee before the first settlement counts on those days only');
  near(C.fixedFees('2026-11-01', '2026-11-30', null, null, fee, () => '2026-11-20').total, 0, 'a plain last day: inside the bank cost');
  const late = [{ channel: 'Talabat', label: 'x', location: 'Motor City', perMonth: 300, from: '2026-11-25' }];
  near(C.fixedFees('2026-11-01', '2026-11-30', null, null, late, cov).total, 300 * 6 / 30, 'a fee after the last settlement counts from its start');
  const fc = B.feeCoverage(cd, 'Talabat'); ok(fc && fc.to === '2026-11-14' && fc.from <= fc.to, 'feeCoverage gives first and last covered day');
}
const fl = B.feeList([{ channel: 'Deliveroo', perMonth: 4300, from: '2026-12-01', location: 'Motor City' }, { channel: 'Talabat', perMonth: 250, from: '2026-10-21', location: 'Motor City' }], r.data);
ok(fl.length === 2 && fl.filter(f => f.channel === 'Talabat').length === 1, 'one Talabat subscription per brand LOA on file');

// ---- privacy ----
ok(B.validate({ fin: 'settlements', data: Object.assign({}, cd, { note: 'AE070331234567890123456' }) }) !== null, 'an IBAN-shaped value is refused');
const dirty = JSON.parse(JSON.stringify(r.data)); dirty.platforms.Talabat.rows[0].owner = 'someone'; dirty.secret = 'x';
const cl = B.clean('settlements', dirty);
ok(!('owner' in cl.platforms.Talabat.rows[0]) && !('secret' in cl), 'clean() keeps whitelisted fields only');
ok(B.parse({ Sheet1: [[1]] }).error, 'an unrelated workbook is refused');

// ---- management accounts ----
{
  const stm = B.parse({ 'P&L': plSheet(), 'Balance Sheet': bsSheet }).data;
  const m = B.monthsSum(stm, ['2026-10', '2026-11']);
  near(m.net, 560, 'two months summed'); near(m.revenue.total, 2700, 'revenue summed');
  ok(B.monthsSum(stm, ['2026-11', '2026-12']) === null, 'a month not in the statements: no official figure');
  const n = B.monthsSum(stm, ['2026-11']);
  const dash = { net: 1500, food: 450, packaging: 100, platform: 0, byCat: { 'Salaries & Staff': 300, Rent: 200 } };
  const rc = B.reconcileLines(dash, n);
  near(rc.dashProfit, 450, 'dashboard build-up profit'); near(rc.stmtProfit, 400, 'statements profit from the same lines');
  near(rc.ebitda, 400, 'statements EBITDA'); near(rc.unexplained, 0, 'every statement line mapped');
  near(rc.lines.find(l => l.k === 'Food & beverage').diff, -50, 'a higher cost in the statements lowers profit');
  const cs = B.costStructure(n);
  near(cs.variable, 600, 'variable = cost of sales + platform'); near(cs.fixed, 500, 'fixed = other expenses');
  near(cs.breakEven, 500 / 0.6, 'break-even = fixed ÷ contribution margin');
  const cs2 = B.costStructure(Object.assign({}, n, { cardFee: 100 }));
  near(cs2.variable, 700, 'card fees are variable'); near(cs2.fixed, 400, 'card fees leave the fixed costs');
  near(cs2.breakEven, 400 / (800 / 1500), 'break-even uses the variable card fees');
}

// ---- contracts register ----
{
  const reg = B.contractsRegister({ contracts: [
    { platform: 'Careem', name: 'A', onFile: true, start: '2026-07-21', expiry: '2027-07-20' },
    { platform: 'Talabat', name: 'B', onFile: true, start: '2026-01-10', expiry: '2027-01-20' },
    { platform: 'Talabat', name: 'C', onFile: false },
    { platform: 'Noon', name: 'D', onFile: true }
  ] }, '2026-12-07');
  ok(reg.next.name === 'B', 'next expiry first');
  ok(reg.rows[0].notice === '2026-12-21' && /Notice due in 14 days/.test(reg.rows[0].status), 'notice 30 days before expiry, flagged within 60 days');
  ok(reg.rows.find(r => r.name === 'A').status === 'Active', 'far expiry: active');
  ok(reg.missing.length === 1 && reg.rows.find(r => r.name === 'D').status === 'Dates not on file', 'no contract / no dates');
}

// ---- flash estimate (a month the statements do not cover yet) ----
{
  const P = require('../public/pnl.js');
  const mo = (rev, food, pack, opex, dep) => {
    const revenue = { careem: 0, deliveroo: 0, noon: 0, talabat: rev, keeta: 0, direct: 0, total: rev };
    const cogs = { food, packaging: pack, inventory: 0, total: food + pack };
    const o = Object.assign({ payroll: 0, visa: 0, aggregator: 0, rent: 0, utilities: 0, repairs: 0, uniforms: 0, software: 0, professional: 0, marketing: 0, govFees: 0, bank: 0, other: 0 }, opex);
    o.total = Object.values(o).reduce((a, b) => a + b, 0);
    const gp = rev - cogs.total, eb = gp - o.total;
    return { orders: 100, revenue, cogs, grossProfit: gp, opex: o, ebitda: eb, depreciation: dep, net: eb - dep };
  };
  const stm = { months: {
    '2026-08': mo(0, 0, 0, { rent: 9999 }, 0), // no revenue: not history
    '2026-09': mo(10000, 4000, 1000, { payroll: 50000, rent: 31000, utilities: 9000, aggregator: 3000 }, 3100),
    '2026-10': mo(20000, 9000, 2000, { payroll: 60000, rent: 31000, utilities: 40000, aggregator: 6000 }, 3100), // utilities one-off
    '2026-11': mo(30000, 12000, 3000, { payroll: 62000, rent: 31000, utilities: 12000, aggregator: 9000 }, 3100)
  } };
  ok(B.flashHistory(stm, '2026-12').join() === '2026-09,2026-10,2026-11', 'history = last 3 months with revenue');
  const dash = { through: '2026-12-10', revenue: { talabat: 8000, keeta: 2000 }, orders: 300, food: 1000, packaging: 1500, platform: 2500, projectedNet: 31000, projectedOrders: 930 };
  const f = B.flashMonth(stm, '2026-12', dash);
  ok(f && f.estimate && f.partial && f.elapsed === 10 && f.dim === 31, 'to date: 10 of 31 days');
  near(f.revenue.total, 10000, 'revenue = order Net Sales');
  near(f.cogs.food, 10000 * 25000 / 60000, 'food at the history share of revenue');
  near(f.cogs.packaging, 1500, 'packaging: bills & counts when above the usual share');
  ok(/bills & counts/.test(f.basis.packaging) && /%/.test(f.basis.food), 'cost bases named');
  near(f.opex.aggregator, 2500, 'platform from the dashboard');
  near(f.opex.payroll, 62000 * 10 / 31, 'salaries: latest month, prorated');
  near(f.opex.utilities, 12000 * 10 / 31, 'utilities: median ignores the one-off');
  near(f.opex.rent, 31000 * 10 / 31, 'rent: median, prorated');
  near(f.depreciation, 3100 * 10 / 31, 'depreciation prorated');
  near(f.grossProfit, f.revenue.total - f.cogs.total, 'flash: revenue − cost of sales = gross profit');
  near(f.ebitda, f.grossProfit - f.opex.total, 'flash: gross profit − expenses = EBITDA');
  near(f.net, f.ebitda - f.depreciation, 'flash: EBITDA − depreciation = net');
  near(P.fromStatements(f).check.gap, 0, 'FHPnl reads the flash with no gap');
  { // Food on dashboard sales (26 Dec 2026): Nov accounts with part of the month's revenue.
    const withNet = B.flashMonth(stm, '2026-12', Object.assign({}, dash, { histNet: { '2026-09': 10000, '2026-10': 20000, '2026-11': 40000 } }));
    near(withNet.cogs.food, 10000 * 25000 / 70000, 'food: history cost ÷ dashboard sales of those months');
    ok(/dashboard sales/.test(withNet.basis.food), 'basis names dashboard sales');
    const partial = B.flashMonth(stm, '2026-12', Object.assign({}, dash, { histNet: { '2026-10': 20000, '2026-11': 40000 } }));
    near(partial.cogs.food, 10000 * 25000 / 60000, 'a history month without sales: statements revenue as before');
    const t = B.revenueTieOut(245378, 323325, '2026-11');
    ok(t && !t.ok && Math.round(t.gap) === 77947, 'Nov 2026 accounts flagged 77.9K below the orders');
    ok(B.revenueTieOut(237443, 236819, '2026-10').ok, 'Oct 2026 ties');
  }
  const hr = B.flashMonth(stm, '2026-12', Object.assign({}, dash, { payroll: 70000 }));
  near(hr.opex.payroll, 70000 * 10 / 31, 'salaries: HR sheet first');
  const me = B.flashMonth(stm, '2026-12', dash, { monthEnd: true });
  ok(me.monthEnd && !me.partial, 'month-end is the whole month');
  near(me.revenue.total, 31000, 'month-end revenue = projection');
  near(me.revenue.talabat, 8000 * 3.1, 'projection split in the to-date mix');
  near(me.opex.rent, 31000, 'month-end rent: full month');
  near(me.opex.aggregator, 2500 * 3.1, 'month-end platform scaled');
  ok(me.orders === 930, 'month-end orders projected');
  ok(B.flashMonth(stm, '2026-11', dash) === null, 'no flash for a month the statements cover');
  const sum = B.monthsSum(B.withFlash(stm, f), ['2026-11', '2026-12']);
  near(sum.ebitda, stm.months['2026-11'].ebitda + f.ebitda, 'official month + flash sum');
  ok(!B.monthsSum(stm, ['2026-12']), 'original statements unchanged');
}

// ---- mailbox payouts and tax invoices ----
{
  const mail = B.cleanMail({ asOf: '2026-12-07', mailbox: 'x', payouts: [
    { channel: 'Talabat', periodFrom: '2026-11-21', periodTo: '2026-11-23', paidOn: '2026-11-26', paid: 100, note: 'till 23rd Nov' },
    { channel: 'Talabat', periodFrom: null, periodTo: '2026-11-30', paidOn: '2026-12-07', paid: 200, note: 'till 30th Nov' },
    { channel: 'Talabat', periodFrom: '2026-12-01', periodTo: '2026-12-04', paidOn: '2026-12-07', paid: 50, iban: 'AE070331234567890123456' },
    { channel: 'Nobody', periodTo: '2026-12-04', paidOn: '2026-12-07', paid: 1 }
  ], charges: [
    { channel: 'Talabat', month: '2026-11', charge: 'Commissions', net: 1000, vat: 50, total: 1050 },
    { channel: 'Talabat', month: '2026-11', charge: 'CreditCardCharges', net: 100, vat: 5, total: 105 },
    { channel: 'Talabat', month: '2026-11', charge: 'PremiumPlacementOrganicList', net: 400, vat: 20, total: 420 },
    { channel: 'Talabat', month: '2026-11', charge: 'Loyalty-ProDeliveryFee', net: 30, vat: 1.5, total: 31.5 },
    { channel: 'Talabat', month: '2026-11', charge: 'Customer Compensation', net: 15, vat: 0, total: 15 }
  ] });
  ok(mail.payouts.length === 3 && !('iban' in mail.payouts[2]), 'cleanMail keeps known channels and whitelisted fields only');
  ok(B.validate({ fin: 'mail', data: { payouts: [{ channel: 'Talabat', periodTo: '2026-11-30', paidOn: '2026-12-07', paid: 1, note: '123456789012345' }] } }) !== null, 'validate refuses long digit runs in the mailbox extract');
  const st = { platforms: { Talabat: { rows: [{ label: 'r', from: '2026-11-10', to: '2026-11-26', credit: '2026-11-30', sales: 1000, received: 600 }] } } };
  const rows = B.mailPayoutRows(mail, st);
  ok(rows.length === 2 && rows.every(r => r.source === 'email' && r.location === B.SETTLED_LOCATION && r.fifo === false), 'mailbox payouts after the last bank settlement only, same kitchen as the bank series');
  ok(rows.find(r => r.periodTo === '2026-11-30').periodFrom === '2026-11-27', 'a "till" notice starts the day after the last bank settlement');
  const merged = B.mergePayouts([{ channel: 'Talabat', location: B.SETTLED_LOCATION, receivedOn: '2026-12-05', received: 9 }, { channel: 'Talabat', location: B.SETTLED_LOCATION, receivedOn: '2026-12-09', received: 9 }], st, mail);
  ok(merged.filter(r => !r.source).length === 1 && merged.filter(r => r.source === 'bank').length === 1 && merged.filter(r => r.source === 'email').length === 2, 'precedence: bank, then email, then Zoho after both');
  // Partner-portal payouts: after the bank, ahead of the emails.
  const portal = B.clean('portal', { asOf: '2026-12-08', portals: 'test', payouts: [
    { channel: 'Talabat', periodFrom: '2026-11-10', periodTo: '2026-11-26', paidOn: '2026-11-30', paid: 600, ref: 'x' },
    { channel: 'Talabat', periodFrom: '2026-11-27', periodTo: '2026-11-30', paidOn: '2026-12-06', paid: 77, ref: 'inv-9', iban: 'AE070331234567890123456' },
    { channel: 'Nobody', periodTo: '2026-12-04', paidOn: '2026-12-07', paid: 1 }
  ], open: [{ channel: 'Talabat', periodFrom: '2026-12-01', periodTo: '2026-12-04', amount: 50, dueOn: '2026-12-09' }] });
  ok(portal.payouts.length === 2 && !('iban' in portal.payouts[1]) && portal.open.length === 1, 'cleanPortal keeps known channels and whitelisted fields only');
  ok(B.validate({ fin: 'portal', data: { payouts: [{ channel: 'Talabat', periodTo: '2026-11-30', paidOn: '2026-12-07', paid: 1, ref: 'bt_2634102060291000' }] } }) !== null, 'validate refuses long digit runs (bank references) in the portal extract');
  const pRows = B.portalPayoutRows(portal, st);
  ok(pRows.length === 1 && pRows[0].source === 'portal' && pRows[0].periodFrom === '2026-11-27' && pRows[0].received === 77, 'portal payouts only after the last bank settlement');
  const merged2 = B.mergePayouts([], st, mail, portal);
  ok(merged2.filter(r => r.source === 'portal').length === 1 && merged2.filter(r => r.source === 'email').length === 1 && merged2.find(r => r.source === 'email').periodFrom === '2026-12-01', 'precedence: bank, then portal, then email after both');
  // The same Talabat transfer in the portal (period 4–6 Dec) and the mailbox
  // (period 5–7 Dec), paid 10 Dec for 8,285.83: counted once, the portal's row.
  const dupPortal = B.clean('portal', { payouts: [{ channel: 'Talabat', periodFrom: '2026-12-04', periodTo: '2026-12-06', paidOn: '2026-12-10', paid: 8285.83, ref: 'talabat-run-2026-12-10', note: 'run' }] });
  const dupMail = B.clean('mail', { payouts: [{ channel: 'Talabat', periodFrom: '2026-12-05', periodTo: '2026-12-07', paidOn: '2026-12-10', paid: 8285.83, transfers: 21, note: 'till 07th Dec-2026' }], charges: [] });
  const dupMerged = B.mergePayouts([], null, dupMail, dupPortal);
  ok(dupMerged.filter(r => Math.abs(r.received - 8285.83) < 0.01).length === 1 && dupMerged.find(r => Math.abs(r.received - 8285.83) < 0.01).source === 'portal', 'a payment email for a transfer the portal holds (same amount and day) is not counted again');
  const notDup = B.clean('mail', { payouts: [{ channel: 'Talabat', periodFrom: '2026-12-05', periodTo: '2026-12-07', paidOn: '2026-12-11', paid: 8285.83, transfers: 21, note: 'x' }], charges: [] });
  ok(B.mergePayouts([], null, notDup, dupPortal).filter(r => r.source === 'email').length === 1, 'an email paid on another day is kept');
  // Money in the bank wins (Talabat 10–11 Dec 2026): the portal's 4–6 Dec run
  // of 8,285.83 overlaps the bank credit 5–7 Dec of 7,974.07 paid 11 Dec. The
  // bank has no 8,285.83 credit, so the portal run is dropped and the bank kept.
  const bankCredit = B.clean('mail', { payouts: [{ channel: 'Talabat', periodFrom: '2026-12-05', periodTo: '2026-12-07', paidOn: '2026-12-11', paid: 7974.07, transfers: 21, note: 'Bank credit advices', bank: true }], charges: [] });
  const bankWins = B.mergePayouts([], null, bankCredit, dupPortal).filter(r => r.channel === 'Talabat');
  ok(bankWins.length === 1 && bankWins[0].source === 'email' && Math.abs(bankWins[0].received - 7974.07) < 0.01, 'an overlapping portal run is dropped for a bank credit of the same channel');
  ok(B.clean('mail', { payouts: [{ channel: 'Talabat', periodTo: '2026-12-07', paidOn: '2026-12-11', paid: 1, bank: true }], charges: [] }).payouts[0].bank === true, 'cleanMail keeps the bank-credit flag');
  // Deliveroo statements (not bank credits) do not replace a portal run.
  const statement = B.clean('mail', { payouts: [{ channel: 'Deliveroo', periodFrom: '2026-12-01', periodTo: '2026-12-06', paidOn: '2026-12-08', paid: 500, transfers: 1, note: 'Weekly statement', bank: false }], charges: [] });
  const portalDel = B.clean('portal', { payouts: [{ channel: 'Deliveroo', periodFrom: '2026-12-01', periodTo: '2026-12-06', paidOn: '2026-12-08', paid: 480, ref: 'del-1' }] });
  ok(B.mergePayouts([], null, statement, portalDel).filter(r => r.channel === 'Deliveroo').every(r => r.source === 'portal'), 'a Deliveroo statement does not outrank the portal run');
  // Two bank credits inside one portal run keep both bank rows and the same total.
  const twoBank = B.clean('mail', { payouts: [
    { channel: 'Talabat', periodFrom: '2026-11-27', periodTo: '2026-11-30', paidOn: '2026-12-07', paid: 15595.73, transfers: 40, note: 'Bank credit advices', bank: true },
    { channel: 'Talabat', periodFrom: '2026-12-01', periodTo: '2026-12-04', paidOn: '2026-12-07', paid: 11502.49, transfers: 30, note: 'Bank credit advices', bank: true }], charges: [] });
  const oneRun = B.clean('portal', { payouts: [{ channel: 'Talabat', periodFrom: '2026-11-27', periodTo: '2026-12-03', paidOn: '2026-12-07', paid: 27098.22, ref: 'run' }] });
  const tb = B.mergePayouts([], null, twoBank, oneRun).filter(r => r.channel === 'Talabat');
  ok(tb.length === 2 && tb.every(r => r.source === 'email') && Math.abs(tb.reduce((a, r) => a + r.received, 0) - 27098.22) < 0.01, 'two bank runs inside one portal run keep the bank rows, total unchanged');
  ok(merged2.filter(r => r.source === 'bank' || r.source === 'portal' || r.source === 'email').every(r => r.companyWide), 'bank, portal and email rows are company-wide (split per kitchen by FHEntries.splitPayouts)');
  const portal3 = B.clean('portal', { payouts: [{ channel: 'Talabat', periodFrom: '2026-11-10', periodTo: '2026-11-26', paidOn: '2026-11-29', paid: 600, split: { 'Motor City': 590, Jaddaf: 10, Elsewhere: 5 } }] });
  ok(JSON.stringify(portal3.payouts[0].split) === '{"Motor City":590,"Jaddaf":10}', 'cleanPortal keeps the kitchen split, kitchens only');
  const bankSplit = B.mergePayouts([], st, null, portal3).find(r => r.source === 'bank');
  ok(bankSplit.split && bankSplit.split.Jaddaf === 10, 'a bank credit the portal itemises (same amount, within 4 days) takes its kitchen split');
  const st2 = { platforms: { Talabat: { rows: [{ label: 'a', from: '2026-11-01', to: '2026-11-09', credit: '2026-11-12', sales: 1, received: 300 }, { label: 'b', from: '2026-11-10', to: '2026-11-26', credit: '2026-11-30', sales: 1, received: 1000 }] } } };
  const itemised = { payouts: [], itemised: [
    { channel: 'Talabat', paidOn: '2026-11-12', split: { 'Motor City': 300, Jaddaf: 0 } },
    { channel: 'Talabat', paidOn: '2026-11-19', split: { 'Motor City': 500, Jaddaf: 0 } },
    { channel: 'Talabat', paidOn: '2026-11-26', split: { 'Motor City': 400, Jaddaf: 100 } }] };
  const m3 = B.mergePayouts([], st2, null, B.clean('portal', itemised));
  const c2 = m3.find(r => r.receivedOn === '2026-11-30');
  ok(c2.split && c2.split['Motor City'] === 900 && c2.split.Jaddaf === 100, 'a credit takes the sum of the outlet payments since the previous credit');
  ok(m3.find(r => r.receivedOn === '2026-11-12').split.Jaddaf === 0, 'each credit sums only its own window');
  const m4 = B.mergePayouts([], st2, null, B.clean('portal', { payouts: [], itemised: itemised.itemised.slice(0, 2) }));
  ok(!m4.find(r => r.receivedOn === '2026-11-30').split, 'no split when the outlet payments do not add up to the credit');
  // Portal payouts are stored per month of payment (open amounts by periodTo).
  const pm = B.clean('portal', { asOf: '2026-12-10', portals: 'test', payouts: [
    { channel: 'Deliveroo', periodFrom: '2026-10-26', periodTo: '2026-11-01', paidOn: '2026-11-04', paid: 100, ref: 'a' },
    { channel: 'Deliveroo', periodFrom: '2026-11-02', periodTo: '2026-11-08', paidOn: '2026-12-02', paid: 200, ref: 'b' },
    { channel: 'Talabat', periodFrom: '2026-11-27', periodTo: '2026-12-03', paidOn: '2026-12-07', paid: 300, ref: 'c' }
  ], itemised: [{ channel: 'Talabat', paidOn: '2026-12-07', split: { 'Motor City': 300 } }], open: [{ channel: 'Noon', periodFrom: '2026-12-01', periodTo: '2026-12-07', amount: 50 }] });
  const sp = B.splitPortal(pm);
  ok(Object.keys(sp).sort().join() === '2026-11,2026-12', 'split keys: payment months');
  ok(sp['2026-11'].payouts.length === 1 && sp['2026-12'].payouts.length === 2 && sp['2026-12'].itemised.length === 1 && sp['2026-12'].open.length === 1, 'payouts and itemised by paidOn, open by periodTo');
  const pj = B.joinPortal(sp, pm);
  const srt = a => JSON.stringify(a.slice().sort((x, y) => (JSON.stringify(x) < JSON.stringify(y) ? -1 : 1)));
  ok(['payouts', 'itemised', 'open'].every(f => srt(pj[f]) === srt(pm[f])), 'split then join returns the same payouts, itemised and open');
  ok(pj.asOf === '2026-12-10' && pj.portals === 'test', 'join keeps asOf and portals');
  ok(B.joinPortal({}, null).payouts.length === 0, 'join of no months is empty');
  const ch = B.mailCharges(mail)['Talabat|2026-11'];
  near(ch.net, 1545, 'invoice month net');
  near(ch.parts.commission, 1000, 'commission part'); near(ch.parts.payment, 100, 'payment part'); near(ch.parts.marketing, 400, 'marketing part'); near(ch.parts.delivery, 30, 'delivery part'); near(ch.parts.compensation, 15, 'compensation part');
  near(B.vatOnFees(null, 'Talabat'), 0.05, 'Talabat fees carry 5% VAT (its tax invoices)');
}

// ---- the real workbooks (when present) ----
const dl = path.join(os.homedir(), 'Downloads');
const file = re => { try { const f = fs.readdirSync(dl).find(n => re.test(n)); return f && path.join(dl, f); } catch (_) { return null; } };
let XLSX = null; try { XLSX = require('xlsx-js-style'); } catch (_) {}
const real = XLSX && { st: file(/^FoodHive_Financial_Statements.*\.xlsx$/), se: file(/^FoodHive_Aggregator_Contract_Terms.*\.xlsx$/), ra: file(/^FoodHive_Aggregator_Rates_Verified.*\.xlsx$/) };
if (real && real.st && real.se && real.ra) {
  const read = f => B.parse(B.sheetsFrom(XLSX, XLSX.readFile(f)));
  const a = read(real.st), b = read(real.se), d = read(real.ra);
  ok(a.ok && b.ok && d.ok, 'real workbooks pass their own checks');
  const n = a.data.months['2026-11'];
  near(n.revenue.total, 245377.95, 'Nov revenue');
  near(n.ebitda, -141159.09, 'Nov EBITDA');
  near(n.net, -156110.82, 'Nov net result');
  ok(a.data.balance.dates.length === 6, 'six balance sheet dates');
  const want = { Careem: 42666.69, Deliveroo: 79807.21, Noon: 7876.22, Talabat: 94412.23, Keeta: 72193.95 };
  Object.entries(want).forEach(([p, v]) => near(b.data.platforms[p].totals.received, v, `${p} received`));
  near(Object.values(b.data.platforms).reduce((s, x) => s + x.totals.received, 0), 296956.30, 'all received');
  ok(B.talabatBrands(b.data).length === 10, '10 Talabat LOAs on file');
  near(B.cardFee(d.data), 0.0162, 'card fee 1.62%', 1e-9);
  ok(B.validate({ fin: 'settlements', data: B.clean('settlements', b.data) }) === null, 'real settlements validate after clean');
  ok(B.validate({ fin: 'statements', data: B.clean('statements', a.data) }) === null, 'real statements validate after clean');
  const nov = B.monthsSum(B.clean('statements', a.data), ['2026-11']);
  near(B.reconcileLines({ net: 0, food: 0, packaging: 0, platform: 0, byCat: {} }, nov).unexplained, 0, 'every November statement line is mapped', 0.05);
  const dec = B.flashMonth(B.clean('statements', a.data), '2026-12', { through: '2026-12-31', revenue: { talabat: 100000 }, orders: 3000, platform: 40000 });
  near(dec.opex.rent, 27222.22, 'Dec flash rent = Sep–Nov median', 1);
  near(dec.opex.utilities, 19778.99, 'Dec flash utilities = Sep–Nov median', 1);
} else console.log('(real workbooks not in ~/Downloads: skipped)');

// Revenue tie-out: September and October tie; November (statement ends early) does not.
{
  const sep = B.revenueTieOut(64505, 62939, '2026-09');
  ok(sep && sep.ok, 'Sep 2026 statement revenue (+2.5%) is within the 3% tolerance');
  const nov = B.revenueTieOut(245377.95, 323324.72, '2026-11');
  ok(nov && !nov.ok && Math.abs(nov.pct - 0.2412) < 0.001, 'Nov 2026 gap of 24% is flagged');
  ok(B.revenueTieOut(100, 0, '2026-11') === null, 'no orders means no tie-out');
}
// Payouts received vs Zoho transfers
{
  const pay = [
    { channel: 'Talabat', received: 1000, receivedOn: '2026-10-02' },
    { channel: 'Talabat', received: 500, receivedOn: '2026-10-09' },
    { channel: 'Talabat', received: 500, receivedOn: '2026-10-16' },
    { channel: 'Noon', received: 300, receivedOn: '2026-11-03' },
    { channel: 'Keeta 2.0', received: 200, receivedOn: '2026-11-05' }
  ];
  const tx = [
    { channel: 'Talabat', amount: 1000, date: '2026-10-02', account: 'Talabat' },
    { channel: 'Talabat', amount: 500.5, date: '2026-10-12' },
    { channel: 'Noon', amount: 300, date: '2026-11-20' },
    { channel: 'Careem', amount: 90, date: '2026-10-01' },
    { channel: 'Keeta 2.0', amount: 250, date: '2026-11-05' }
  ];
  const m = B.matchZohoPayouts(pay, tx);
  const st = m.rows.map(r => r.status).join(',');
  ok(st === 'zoho,zoho,missing,missing,missing', 'matching: exact, AED 0.50 & 3 days, transfer used once, too late, wrong amount: ' + st);
  ok(m.rows[1].zoho.date === '2026-10-12', 'nearest transfer is used');
  ok(m.zohoOnly.length === 3 && m.zohoOnly.some(t => t.channel === 'Careem'), 'unmatched transfers are Zoho-only');
  const oct = m.months.find(x => x.month === '2026-10' && x.channel === 'Talabat');
  near(oct.received, 2000, 'Oct Talabat received'); near(oct.inZoho, 1500, 'Oct Talabat in Zoho'); near(oct.missing, 500, 'Oct Talabat not in Zoho');
  ok(B.matchZohoPayouts([], null).rows.length === 0, 'no payouts');
  const g = B.matchZohoPayouts([{ channel: 'Noon', received: 100, receivedOn: '2026-10-07' }], [{ channel: 'Noon', amount: 60, date: '2026-10-07' }, { channel: 'Noon', amount: 40, date: '2026-10-07' }, { channel: 'Noon', amount: 5, date: '2026-10-08' }]);
  ok(g.rows[0].status === 'zoho' && g.rows[0].zoho.parts === 2 && g.zohoOnly.length === 1, 'one credit booked as same-day transfers matches their sum');
}
console.log(`fin-workbooks: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
