#!/usr/bin/env node
/* Tests for public/pnl-report.js (P&L report in the JLT layout). No network. */
const fs = require('fs');
const path = require('path');
const R = require('../public/pnl-report.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('✗ ' + m); } };
const near = (a, b, m, tol = 0.011) => ok(Math.abs(a - b) <= tol, `${m}: ${a} vs ${b}`);

function month(rev, food, pack, opex, dep) {
  const o = Object.assign({ payroll: 0, visa: 0, aggregator: 0, rent: 0, utilities: 0, repairs: 0, uniforms: 0, software: 0, professional: 0, marketing: 0, govFees: 0, bank: 0, other: 0 }, opex);
  o.total = Object.values(o).reduce((a, x) => a + x, 0);
  const cogs = { food, packaging: pack, inventory: 0, total: food + pack };
  const ebitda = rev - cogs.total - o.total;
  return { revenue: { total: rev }, cogs, grossProfit: rev - cogs.total, opex: o, ebitda, depreciation: dep, net: ebitda - dep };
}
const oct = month(1000, 300, 50, { payroll: 200, aggregator: 150, rent: 100, utilities: 40, software: 10 }, 20);
const nov = month(1200, 360, 40, { payroll: 220, visa: 5, aggregator: 180, rent: 100, utilities: 50, repairs: 7, bank: 3 }, 25);

// Evaluates the sheet's formulas (+ − / ABS IF) and compares with cached values.
function evalSheet(ws) {
  const memo = {};
  const ev = a => {
    if (a in memo) return memo[a];
    const c = ws[a];
    if (!c) return 0;
    if (!c.f) return (memo[a] = typeof c.v === 'number' ? c.v : 0);
    const f = c.f.replace(/\$/g, '');
    const m = f.match(/^IF\((\w+)=0,(0|""),(.+)\)$/);
    if (m) return (memo[a] = ev(m[1]) === 0 ? 0 : calc(m[3]));
    return (memo[a] = calc(f));
  };
  const calc = f => Function('g', 'return ' + f.replace(/ABS\(([A-Z]+\d+)\)/g, (_, r) => 'Math.abs(' + r + ')').replace(/[A-Z]+\d+/g, r => (r.startsWith('Math') ? r : 'g("' + r + '")')))(ev);
  let n = 0, bad = 0;
  Object.keys(ws).forEach(k => { if (!/^[A-Z]+\d+$/.test(k) || !ws[k].f) return; n++; if (typeof ws[k].v === 'number' && Math.abs(ev(k) - ws[k].v) > 0.005) bad++; });
  return { n, bad, ev };
}
const rowOf = (rep, label) => rep.rows.find(r => r.label === label || (label.endsWith('*') && r.label.startsWith(label.slice(0, -1))));

// Two months.
{
  const rep = R.build([{ month: '2026-10', data: oct }, { month: '2026-11', data: nov }], { '2026-10': 1.5, '2026-11': 2 });
  ok(rep.problems.length === 0, 'ties: ' + rep.problems.join('; '));
  near(rowOf(rep, 'TOTAL NET SALES').values[1], 1200, 'net sales');
  near(rowOf(rep, 'Gross Sales').values[1], 2400, 'gross = net × ratio');
  near(rowOf(rep, 'Offers & Discounts*').values[1], -1200, 'discounts negative');
  near(rowOf(rep, 'INCOME BEFORE INT.& DEP').values[1], nov.ebitda, 'EBITDA');
  near(rowOf(rep, 'NET INCOME').total, oct.net + nov.net, 'net income total');
  near(rowOf(rep, 'TOTAL PAYROLL').values[1], 225, 'payroll incl. visa');
  near(rowOf(rep, 'TOTAL CONTROLLABLE EXPENSES').values[0], 150 + 40 + 10, 'controllable = subtotals');
  near(rowOf(rep, 'Rent').change, 0, 'comparison');
  ok(rep.compare && rep.compare.to === 'Nov 2026', 'compare label');
  ok(R.headers(rep).length === 1 + 4 + 2 + 2, 'headers: months, total, comparison');
  ok(rep.title === 'FoodHive — Profit & Loss Statement, Oct–Nov 2026', 'title ' + rep.title);
  ok(R.headers(rep)[1] === 'Actual Oct-2026' && R.headers(rep)[2] === '% Sales' && R.headers(rep)[8] === 'Var %', 'headers ' + R.headers(rep).join('|'));
  near(rowOf(rep, 'Online Commissions, Logistic & Distribution Cost').values[1], 180, 'online commissions subtotal = its three lines');
  near(rowOf(rep, 'Other MISC Cost').values[1], 0, 'misc');
  const ws = R.sheet(rep, ['note']);
  const e = evalSheet(ws);
  ok(e.n > 200 && e.bad === 0, `sheet formulas ${e.n}, mismatches ${e.bad}`);
  ok(/pr-F/.test(R.html(rep)) && /\(1,200\)/.test(R.html(rep)), 'html');
}
// One month with the month before as comparison only.
{
  const rep = R.build([{ month: '2026-11', data: nov }], {}, { month: '2026-10', data: oct });
  ok(rep.cols.length === 1 && rep.rows.find(r => r.id === 'net').values.length === 1, 'one month shown');
  near(rowOf(rep, 'TOTAL NET SALES').change, 200, 'change vs previous month');
  ok(R.headers(rep).length === 1 + 2 + 2, 'no total column for one month');
  near(rowOf(rep, 'Gross Sales').values[0], 1200, 'no ratio → gross = net');
  const e = evalSheet(R.sheet(rep));
  ok(e.bad === 0, 'one-month sheet formulas');
}
// A cost line the report has no row for is reported.
{
  const odd = JSON.parse(JSON.stringify(nov)); odd.opex.newThing = 10; odd.ebitda -= 10; odd.net -= 10;
  const rep = R.build([{ month: '2026-11', data: odd }], {});
  ok(rep.problems.some(p => /newThing/.test(p)), 'unknown opex key flagged');
}
// The real management accounts, when saved locally.
{
  const f = path.join(__dirname, '..', 'data', 'entries', 'fin_statements.json');
  if (fs.existsSync(f)) {
    const st = JSON.parse(fs.readFileSync(f, 'utf8')).data;
    const ms = Object.keys(st.months).sort();
    const rep = R.build(ms.map(m => ({ month: m, data: st.months[m] })), {});
    ok(rep.problems.length === 0, 'real statements tie: ' + rep.problems.join('; '));
    if (st.months['2026-11']) near(rowOf(rep, 'NET INCOME').values[ms.indexOf('2026-11')], -156110.82, 'Nov 2026 net income', 0.05);
    ok(evalSheet(R.sheet(rep)).bad === 0, 'real sheet formulas');
  }
}
console.log(`pnl-report: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
