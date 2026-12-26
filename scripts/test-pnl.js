// Tests for public/pnl.js (FHPnl). Synthetic always; the saved management
// accounts (data/entries/fin_statements.json) too when present locally.
// Run: node scripts/test-pnl.js
const fs = require('fs');
const path = require('path');
const P = require('../public/pnl.js');
const B = require('../public/fin-workbooks.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const near = (a, b, m, tol = 0.01) => ok(Math.abs(a - b) <= tol, `${m}: ${a} vs ${b}`);

// Dashboard build-up: EBITDA = net − goods − platform total − every expense
// (acctFigures' Operating Profit), whatever the category.
const d = { net: 10000, orders: 400, food: 2500, packaging: 500, platformTotal: 2600, card: 100, byCat: { 'Salaries & Staff': 2000, Rent: 1000, Utilities: 200, Marketing: 150, 'Repairs & Maintenance': 50, 'Licences & Fees': 80, 'Petty Cash': 20, Other: 30, 'New category': 10 } };
const s = P.fromDashboard(d);
const opProfit = d.net - d.food - d.packaging - d.platformTotal - Object.values(d.byCat).reduce((a, b) => a + b, 0);
near(s.lines.ebitda, opProfit, 'dashboard EBITDA equals Operating Profit');
near(s.lines.gp, 7000, 'gross profit');
near(s.lines.platform, 2500, 'platform excludes card');
near(s.lines.card, 100, 'card line');
near(s.lines.contribution, 4400, 'contribution');
near(s.lines.labour, 2000, 'labour');
near(s.lines.occupancy, 1200, 'occupancy = rent + utilities');
near(s.lines.ga, 190, 'G&A takes repairs, licences, petty cash, other and unknown categories');
near(s.ratios.primePct, 0.5, 'prime cost % = (food + packaging + labour) ÷ net');
near(s.ratios.cmPct, 0.44, 'contribution margin');
near(s.ratios.perOrder.contribution, 11, 'contribution per order');
near(s.ratios.breakEven, (2000 + 1200 + 150 + 190) / 0.44, 'break-even = fixed ÷ CM');
ok(s.lines.netResult === null && s.lines.depreciation === null, 'no depreciation known → no net result');
ok(P.rows(s).every(r => r.kind === 'sub' || r.kind === 'total' || r.value == null || r.source), 'every known base line has a source');

// No contribution: break-even not reachable.
ok(P.fromDashboard({ net: 100, food: 80, packaging: 10, platformTotal: 30, byCat: { Rent: 5 } }).ratios.breakEven === null, 'negative contribution → no break-even');

// Statements: every opex line mapped, EBITDA and net agree with the book.
const m = { months: ['2026-11'], orders: 120, revenue: { total: 1500 }, cogs: { food: 500, packaging: 100, total: 600 }, grossProfit: 900, opex: { payroll: 300, visa: 20, aggregator: 150, rent: 200, utilities: 30, repairs: 5, uniforms: 1, software: 4, professional: 6, marketing: 9, govFees: 7, bank: 3, other: 2, total: 737 }, ebitda: 163, depreciation: 20, net: 143 };
const t = P.fromStatements(m);
near(t.lines.ebitda, 163, 'statements EBITDA');
near(t.lines.netResult, 143, 'statements net result');
near(t.check.gap, 0, 'no unmapped statement line');
near(t.lines.labour, 320, 'payroll + visa = labour');
near(t.lines.platform, 150, 'aggregator charges = platform');
ok(Object.keys(B.OPEX_LABEL).every(k => P.STATEMENT_LINE[k]), 'every statement opex line has a P&L line');

// add(): tax is the sum of each month's tax, not one tax on the summed profit.
const big = P.fromStatements(Object.assign({}, m, { revenue: { total: 1000000 }, cogs: { food: 100000, packaging: 0, total: 100000 }, grossProfit: 900000, opex: { payroll: 300000, total: 300000 }, ebitda: 600000, depreciation: 0, net: 600000 }));
near(P.add([big, big]).lines.tax, 2 * big.lines.tax, 'two months: tax is the sum of each month tax');
ok(big.lines.tax > 0, 'a profitable month carries tax');
// add(): months sum, depreciation only when every part knows it.
const a = P.add([t, t]);
near(a.lines.ebitda, 326, 'two months add');
ok(P.add([t, s]).lines.netResult === null, 'mixed depreciation → no net result');

// Real management accounts, when saved locally.
const f = path.join(__dirname, '..', 'data', 'entries', 'fin_statements.json');
if (fs.existsSync(f)) {
  const doc = JSON.parse(fs.readFileSync(f, 'utf8'));
  const stm = doc.data || doc;
  Object.keys(stm.months || {}).forEach(mo => {
    const x = P.fromStatements(B.monthsSum(stm, [mo]));
    near(x.check.gap, 0, `${mo}: every statement line mapped`, 0.05);
    near(x.lines.netResult, stm.months[mo].net, `${mo}: net result`, 0.05);
  });
  if (stm.months['2026-11']) near(P.fromStatements(B.monthsSum(stm, ['2026-11'])).lines.ebitda, -141159.09, 'Nov 2026 EBITDA', 0.05);
}
// UAE corporate tax: 9% above AED 375,000 a year, pro-rated to the period.
near(P.corporateTax(475000, 365), 9000, 'tax on a year above the threshold');
near(P.corporateTax(375000, 365), 0, 'tax exactly at the threshold');
near(P.corporateTax(-5000, 365), 0, 'a loss pays no tax (no carry-forward modelled)');
{ // A flash month to date: allowance for its 8 elapsed days, as the P&L Report's taxOf (audit, 26 Dec 2026).
  const m = { revenue: { total: 100000 }, cogs: { total: 0 }, opex: {}, ebitda: 20000, depreciation: 0, months: ['2026-12'], monthly: [{ m: '2026-12', ebitda: 20000, depreciation: 0, elapsed: 8 }] };
  near(P.fromStatements(m).lines.tax, P.corporateTax(20000, 8), 'flash month to date: tax on elapsed days');
  near(P.fromStatements(m).lines.tax, 1060.27, 'flash month to date: 9% of 20,000 above 8 days of allowance');
}
near(P.corporateTax(10000, 31), 0, 'a month under its share of the threshold');
near(P.corporateTax(100000, 31), (100000 - 375000 * 31 / 365) * 0.09, 'a month over its share', 0.01);
const taxed = P.fromDashboard({ net: 1000000, food: 300000, packaging: 0, platformTotal: 100000, card: 0, byCat: {}, depreciation: 0 }, { days: 365 });
near(taxed.lines.ebitda, 600000, 'profitable build-up: EBITDA');
near(taxed.lines.tax, 20250, 'profitable build-up: tax 9% above 375,000');
near(taxed.lines.netResult, 579750, 'profitable build-up: net result after tax');
ok(P.LINES.some(l => l.k === 'tax' && l.kind === 'cost'), 'tax is a cost line');
// A flash month's card fees (known from the dashboard) move out of bank charges
// into the card line, so the statement and the dashboard show the same card figure.
{
  const fl = P.fromStatements({ revenue: { total: 1000 }, cogs: { total: 300, packaging: 50 }, opex: { bank: 40, payroll: 200 }, orders: 10, depreciation: 5, cardFee: 25 });
  near(fl.lines.card, 25, 'flash card fee on the card line');
  near(fl.lines.ga, 15, 'card fee leaves bank charges in G&A');
  near(fl.lines.netResult, fl.lines.ebitda - 5, 'card move keeps net result');
}
console.log(`${pass} passed${fail ? `, ${fail} failed` : ''}`);
process.exit(fail ? 1 : 0);
