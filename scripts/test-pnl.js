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
console.log(`${pass} passed${fail ? `, ${fail} failed` : ''}`);
process.exit(fail ? 1 : 0);
