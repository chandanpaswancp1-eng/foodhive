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

// A profitable month: the estimated tax is not a gap against the accounts' net result.
{
  const big = month(900000, 200000, 20000, { payroll: 100000, rent: 20000 }, 10000);
  const rep = R.build([{ month: '2026-12', data: big }], {}, null, null, {});
  ok(!rep.problems.some(p => /net income/.test(p)), 'tax does not raise a net income check: ' + rep.problems.join('; '));
  ok(rowOf(rep, 'Corporate income tax (est.)').values[0] > 0, 'the month carries a tax estimate');
}

// Two months.
{
  const rep = R.build([{ month: '2026-10', data: oct }, { month: '2026-11', data: nov }],
    { '2026-10': { gross: oct.revenue.total + 300, disc: 300, net: oct.revenue.total }, '2026-11': { gross: nov.revenue.total + 1200, disc: 1200, net: nov.revenue.total } });
  ok(rep.problems.length === 0, 'ties: ' + rep.problems.join('; '));
  near(rowOf(rep, 'TOTAL NET SALES').values[1], 1200, 'net sales');
  near(rowOf(rep, 'Gross Sales').values[1], 2400, 'gross = the orders gross');
  near(rowOf(rep, 'Offers & Discounts*').values[1], -1200, 'discounts from the orders, negative');
  near(rowOf(rep, 'Difference to accounts (to confirm)').values[1], 0, 'no difference when the orders agree');
  const short = R.build([{ month: '2026-11', data: nov }], { '2026-11': { gross: 1000, disc: 0, net: 1000 } });
  near(rowOf(short, 'Difference to accounts (to confirm)').values[0], 200, 'difference line = accounts less orders');
  near(rowOf(short, 'TOTAL NET SALES').values[0], 1200, 'net sales stays the accounts figure');
  ok(short.problems.some(p => /accounts book net sales/.test(p)), 'a gap over 2% is a Check');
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
// ---------- Edits ----------
const meta = n => ({ now: 1000 + n, device: 'Test', id: 'e' + n });
let seq = 0;
const apply = (doc, op) => { const r = R.applyEdit(doc, op, meta(++seq)); if (r.error) throw new Error(r.error); return r.doc; };
const refuse = (doc, op, re, m) => { const r = R.applyEdit(doc, op, meta(++seq)); ok(r.error && re.test(r.error), `${m}: ${r.error || 'accepted'}`); return r; };
const twoCols = [{ month: '2026-10', data: oct }, { month: '2026-11', data: nov }];
{
  const condKey = R.LAYOUT.find(r => r.label === 'Condiments').key;
  let d = R.emptyDoc();
  d = apply(d, { op: 'value', month: '2026-11', key: condKey, value: 1200 });
  let rep = R.build(twoCols, {}, null, d);
  near(rowOf(rep, 'Condiments').values[1], 1200, 'typed amount used');
  ok(rowOf(rep, 'Condiments').edited[1] && !rowOf(rep, 'Condiments').edited[0], 'edited flag');
  near(rowOf(rep, 'TOTAL COST OF SALES').values[1], 400 + 1200, 'subtotal recomputed');
  near(rowOf(rep, 'NET INCOME').values[1], nov.net - 1200, 'net income recomputed');
  ok(rep.problems.length === 0, 'accounts still tie: ' + rep.problems.join('; '));
  ok(rep.adjustments.length === 1 && rep.adjustments[0].netIncome === -1200 && /Condiments \+1,200/.test(rep.adjustments[0].text), 'adjustment stated: ' + JSON.stringify(rep.adjustments));
  const e1 = R.sheet(rep).A1 && evalSheet(R.sheet(rep, [], { budget: true }));
  ok(e1.bad === 0, 'sheet formulas with edits');
  // Undo, then undo again is refused; clearing returns to the accounts.
  const lastId = d.log[d.log.length - 1].id;
  const d2 = apply(d, { op: 'undo', id: lastId });
  rep = R.build(twoCols, {}, null, d2);
  near(rowOf(rep, 'Condiments').values[1], 0, 'undo restores the accounts figure');
  ok(rep.adjustments.length === 0, 'no adjustment after undo');
  refuse(d2, { op: 'undo', id: lastId }, /already/, 'undo twice');
  const d3 = apply(d, { op: 'value', month: '2026-11', key: condKey, value: 50 });
  const r409 = R.applyEdit(d3, { op: 'undo', id: lastId }, meta(++seq));
  ok(r409.status === 409, 'undo refused after a later change');
  // Budget columns.
  let b = apply(R.emptyDoc(), { op: 'budget', month: '2026-11', key: R.LAYOUT.find(r => r.label === 'Gross Sales').key, value: 1500 });
  b = apply(b, { op: 'budget', month: '2026-11', key: R.LAYOUT.find(r => r.label === 'Rent').key, value: 90 });
  rep = R.build(twoCols, {}, null, b);
  ok(rowOf(rep, 'TOTAL NET SALES').budget[1] === 1500 && rowOf(rep, 'TOTAL NET SALES').budget[0] === null, 'budget net sales, none in Oct');
  near(rowOf(rep, 'TOTAL OCCUPANCY COSTS').budget[1], 90, 'budget subtotal');
  near(R.cellValue(rep, rowOf(rep, 'Rent'), { t: 'var', k: 1 }), 10, 'Var A vs B = actual − budget');
  near(R.cellValue(rep, rowOf(rep, 'Rent'), { t: 'varp', k: 1 }), 10 / 90, 'Var %', 1e-9);
  ok(R.headers(rep, { budget: true }).includes('Var A vs B') && R.headers(rep, { budget: true }).includes('Budget Nov-2026'), 'budget headers');
  const eb = evalSheet(R.sheet(rep, [], { budget: true }));
  ok(eb.n > 300 && eb.bad === 0, `budget sheet formulas ${eb.n}, mismatches ${eb.bad}`);
  // Budget only where typed: no variance on unbudgeted lines, no formula-row budget without sales.
  let pb = apply(R.emptyDoc(), { op: 'budget', month: '2026-11', key: 'rent', value: 90 });
  rep = R.build(twoCols, {}, null, pb);
  ok(rowOf(rep, 'Fixed Salaries').budget[1] === null && R.cellValue(rep, rowOf(rep, 'Fixed Salaries'), { t: 'var', k: 1 }) === null, 'unbudgeted line: no variance');
  ok(rowOf(rep, 'TOTAL PAYROLL').budget[1] === null, 'unbudgeted subtotal: no budget');
  ok(rowOf(rep, 'GROSS MARGIN').budget[1] === null && rowOf(rep, 'NET INCOME').budget[1] === null, 'no formula budget without a sales budget');
  ok(rowOf(rep, 'Rent').budgetTotal === null && R.cellValue(rep, rowOf(rep, 'Rent'), { t: 'var', k: 'T' }) === null && rep.budgetPartial, 'Total variance blank when a month has no budget');
  near(R.cellValue(rep, rowOf(rep, 'Rent'), { t: 'var', k: 1 }), 10, 'Nov variance');
  pb = apply(pb, { op: 'budget', month: '2026-10', key: 'rent', value: 95 });
  pb = apply(pb, { op: 'budget', month: '2026-11', key: 'gross-sales', value: 1300 });
  rep = R.build(twoCols, {}, null, pb);
  near(R.cellValue(rep, rowOf(rep, 'Rent'), { t: 'var', k: 'T' }), 200 - 185, 'Total variance with every month budgeted');
  near(rowOf(rep, 'GROSS MARGIN').budget[1], 1300, 'gross margin budget = sales budget − (no) cost budget');
  near(rowOf(rep, 'INCOME BEFORE INT.& DEP').budget[1], 1300 - 90, 'income before budget');
  ok(rowOf(rep, 'GROSS MARGIN').budget[0] === null, 'Oct has no sales budget');
  ok(evalSheet(R.sheet(rep, [], { budget: true })).bad === 0, 'budget sheet with partial budgets');
  ok(R.pct(5, 0) === '-' && R.cellValue(rep, rowOf(rep, 'Rent'), { t: 'pct', k: 0 }) != null, '% of sales is "-" with no sales');
  // Layout: rename, add, move, hide, remove.
  const miscKey = R.LAYOUT.find(r => r.label === 'Other MISC Cost').key, gaGroup = R.LAYOUT.find(r => r.label === 'Other MISC Cost').group;
  let l = apply(R.emptyDoc(), { op: 'rename', key: miscKey, label: 'Miscellaneous' });
  l = apply(l, { op: 'value', month: '2026-11', key: miscKey, value: 7 });
  l = apply(l, { op: 'add', group: gaGroup, label: 'Pest control' });
  const added = l.layout.added[0].key;
  l = apply(l, { op: 'value', month: '2026-11', key: added, value: 30 });
  rep = R.build(twoCols, {}, null, l);
  ok(rowOf(rep, 'Miscellaneous') && rowOf(rep, 'Miscellaneous').values[1] === 7, 'rename keeps its edits');
  near(rowOf(rep, 'General & Administrative Expenses').values[1], 3 + 7 + 30, 'added line sums into its group');
  const gaRows = rep.rows.filter(r => r.group === gaGroup && r.kind === 'l').map(r => r.key);
  ok(gaRows[gaRows.length - 1] === added, 'added line at the end of its group');
  l = apply(l, { op: 'move', key: added, dir: -1 });
  rep = R.build(twoCols, {}, null, l);
  const gaRows2 = rep.rows.filter(r => r.group === gaGroup && r.kind === 'l').map(r => r.key);
  ok(gaRows2[gaRows2.length - 2] === added, 'moved up within its group');
  near(rowOf(rep, 'General & Administrative Expenses').values[1], 40, 'move keeps the subtotal');
  refuse(l, { op: 'move', key: gaRows2[0], dir: -1 }, /within its group/, 'move out of the group');
  refuse(l, { op: 'remove', key: added }, /clear/, 'remove a line with amounts');
  refuse(l, { op: 'hide', key: miscKey, hidden: true }, /typed amounts/, 'hide a line with typed amounts');
  const wasteKey = R.LAYOUT.find(r => r.label === 'Waste').key;
  let h = apply(R.emptyDoc(), { op: 'hide', key: wasteKey, hidden: true });
  rep = R.build(twoCols, {}, null, h);
  ok(rowOf(rep, 'Waste').skip, 'hidden empty line skipped');
  ok(evalSheet(R.sheet(rep)).bad === 0, 'sheet without the hidden line');
  // A hidden line whose accounts figure is not zero shows again, flagged.
  const uniKey = R.LAYOUT.find(r => r.label === 'Uniforms').key;
  h = apply(h, { op: 'hide', key: uniKey, hidden: true });
  const uni = JSON.parse(JSON.stringify(nov)); uni.opex.uniforms = 9; uni.opex.total += 9; uni.ebitda -= 9; uni.net -= 9;
  rep = R.build([{ month: '2026-11', data: uni }], {}, null, h);
  ok(rowOf(rep, 'Uniforms').hiddenHasAmount && !rowOf(rep, 'Uniforms').skip, 'hidden line with an amount is shown');
  // Refusals.
  refuse(R.emptyDoc(), { op: 'value', month: '2026-13', key: condKey, value: 1 }, /YYYY-MM/, 'bad month');
  refuse(R.emptyDoc(), { op: 'value', month: '2026-11', key: condKey, value: NaN }, /number/, 'NaN');
  refuse(R.emptyDoc(), { op: 'value', month: '2026-11', key: 'total-net-sales', value: 1 }, /line/, 'typing into a total');
  refuse(R.emptyDoc(), { op: 'remark', month: '2026-11', key: condKey, text: 'x'.repeat(301) }, /longer/, 'long remark');
  refuse(R.emptyDoc(), { op: 'remark', month: '2026-11', key: condKey, text: 'paid to AE07 0331 2345 6789 0123 456' }, /ID or bank/, 'IBAN in a remark');
  refuse(R.emptyDoc(), { op: 'add', group: 'g-interest', label: 'x' }, /subtotal/, 'add where nothing sums');
  refuse(R.emptyDoc(), { op: 'value', month: '2026-11', key: condKey, value: 1, branch: 'Dubai Mall' }, /branch/, 'unknown branch');
  // Remarks.
  let rm = apply(R.emptyDoc(), { op: 'remark', month: '2026-11', key: condKey, text: '  sauces\nfor launch ' });
  rm = apply(rm, { op: 'remark', month: '2026-11', key: '_report', text: 'Draft for review' });
  rep = R.build(twoCols, {}, null, rm);
  ok(rowOf(rep, 'Condiments').remarks[0].text === 'sauces for launch' && rep.hasRemarks && rep.reportRemarks[0].text === 'Draft for review', 'remarks cleaned and shown');
  ok(R.headers(rep, { remarks: true }).slice(-1)[0] === 'Remarks', 'remarks column');
// HR estimate of gratuity and annual leave earned: added to the month's costs,
// Net Income and EBITDA move by it, and the report still ties to the accounts
// it was built from (the accounts' own figures are kept beside it).
{
  const base = { revenue: { total: 1000 }, cogs: { food: 300, packaging: 0, inventory: 0, total: 300 },
    opex: { payroll: 100, visa: 10, aggregator: 0, rent: 0, utilities: 0, repairs: 0, uniforms: 0, software: 0, professional: 0, marketing: 0, govFees: 0, bank: 0, other: 0, total: 110 },
    ebitda: 590, depreciation: 0, net: 590 };
  const g = R.withProvision(base, { gratuity: 20, leave: 30 });
  near(g.ebitda, 540, 'EBITDA after the estimate');
  near(g.net, 540, 'net income after the estimate');
  near(g.opex.total, 160, 'operating costs include the estimate');
  near(g.accounts.net, 590, 'the accounts figure is kept');
  ok(R.withProvision(base, null) === base, 'no roster: the month is unchanged');
  const rep = R.build([{ month: '2026-11', data: g }], {}, null, {}, {});
  near(R.cellValue(rep, rowOf(rep, 'Provision end of service indemnity (D)'), { t: 'amt', k: 0 }), 20, 'gratuity on its line');
  near(R.cellValue(rep, rowOf(rep, 'Employee Benefits'), { t: 'amt', k: 0 }), 40, 'visa and leave on Employee Benefits');
  ok(!rep.problems.some(p => /net income|EBITDA/.test(p)), 'ties: no problem with the estimate ' + rep.problems.join(' / '));
}
// The shared helper (FHBooks.withProvision): applied once, and the flash
// carries the accrual pro-rated to the days elapsed.
{
  const B = require('../public/fin-workbooks.js');
  const d = { revenue: { total: 1000 }, cogs: { food: 300, packaging: 0, inventory: 0, total: 300 }, opex: { total: 110, payroll: 110 }, ebitda: 590, depreciation: 0, net: 590 };
  const once = B.withProvision(d, { gratuity: 20, leave: 30 });
  near(once.net, 540, 'overlay: net after the estimate');
  near(B.withProvision(once, { gratuity: 20, leave: 30 }).net, 540, 'overlay: applied once only');
  const stm = { months: { '2026-10': d, '2026-11': d }, lastMonth: '2026-11' };
  const fl = B.flashMonth(stm, '2026-12', { through: '2026-12-10', revenue: { talabat: 1000 }, orders: 10, food: 0, packaging: 0, platform: 0, payroll: null, provision: { gratuity: 31, leave: 62 } }, {});
  near(fl.opex.provision, 10, 'flash: gratuity pro-rated to 10 of 31 days');
  near(fl.opex.leave, 20, 'flash: leave pro-rated to 10 of 31 days');
}
// Corporate income tax estimate: Net Income is after it (the same figure as the
// Net Result tile), and zero in a loss-making month.
{
  const pf = { revenue: { total: 1000000 }, cogs: { food: 0, packaging: 0, inventory: 0, total: 0 }, opex: { total: 0 }, ebitda: 1000000, depreciation: 0, net: 1000000 };
  const rep = R.build([{ month: '2026-11', data: pf }], {});
  const tax = rowOf(rep, 'Corporate income tax (est.)').values[0];
  ok(tax > 0, 'a profitable month carries a tax estimate: ' + tax);
  near(rowOf(rep, 'NET INCOME').values[0], 1000000 - tax, 'net income is after the tax estimate');
  const loss = R.build([{ month: '2026-11', data: Object.assign({}, pf, { ebitda: -5000, net: -5000 }) }], {});
  near(rowOf(loss, 'Corporate income tax (est.)').values[0], 0, 'no tax in a loss');
}
// Prior-year block (the file's "2024 vs 2023" columns): same month last year,
// shown as "-" until a prior year is loaded.
{
  const hp = R.headers(rep, { prior: true });
  ok(hp.includes('Actual Nov-2025') && hp.includes('Nov-2026 vs Nov-2025') && hp.slice(-3).includes('Var %'), 'prior-year headers ' + hp.join('|'));
  ok(!R.headers(rep).includes('Actual Nov-2025'), 'prior-year block is off by default');
  const pr = rowOf(rep, 'Rent');
  ok(R.cellValue(rep, pr, { t: 'pamt', k: 1 }) === null && R.cellValue(rep, pr, { t: 'pvar', k: 1 }) === null, 'prior-year cells empty without data');
  const html = R.html(rep, { prior: true });
  ok(html.includes('pr-c-pamt') && html.includes('pr-c-pvarp'), 'prior-year columns rendered');
  const withPrior = Object.assign({}, rep, { rows: rep.rows.map(r => (r.kind === 'l' ? Object.assign({}, r, { prior: [100, 100] }) : r)), priorNet: [1000, 1000] });
  const pw = rowOf(withPrior, 'Rent');
  near(R.cellValue(withPrior, pw, { t: 'pvar', k: 1 }), pw.values[1] - 100, 'prior-year variance = actual − prior');
  near(R.cellValue(withPrior, pw, { t: 'ppct', k: 1 }), 0.1, 'prior-year % of sales', 1e-9);
}
  // Branch scope: a Motor City figure does not touch the group view.
  let br = apply(R.emptyDoc(), { op: 'value', month: '2026-11', key: condKey, value: 500, branch: 'Motor City' });
  ok(Object.keys(br.values)[0] === '2026-11@Motor City', 'branch book key');
  ok(R.build(twoCols, {}, null, br).adjustments.length === 0, 'group view untouched');
  near(rowOf(R.build(twoCols, {}, null, br, { branch: 'Motor City' }), 'Condiments').values[1], 500, 'branch view uses it');
  const rs = apply(br, { op: 'resetMonth', month: '2026-11', branch: 'Motor City' });
  ok(!Object.keys(rs.values).length, 'reset month for a branch');
  ok(R.publicDoc({ log: Array.from({ length: 80 }, (_, i) => ({ id: 'l' + i })) }).log.length === 50, 'public log trimmed to 50');
}
// ---------- Branch split ----------
{
  const amounts = { net: { 'Motor City': 900, Jaddaf: 300 }, food: { 'Motor City': 250, Jaddaf: 50 }, packaging: {}, platform: { 'Motor City': 120, Jaddaf: 60 }, labour: { 'Motor City': 150, Jaddaf: 50, 'Head office': 25 }, occupancy: { 'Motor City': 100, Jaddaf: 50 }, ga: { 'Head office': 10 } };
  const sh = R.sharesFrom(amounts);
  near(sh.net['Motor City'], 0.75, 'net share', 1e-9);
  near(sh.packaging.Jaddaf, 0.25, 'empty line falls back to the sales split', 1e-9);
  near(sh.ga['Head office'], 1, 'group cost to Head office', 1e-9);
  const parts = R.BRANCHES.map(b => R.splitMonth(nov, sh, b));
  ['revenue.total', 'cogs.total', 'opex.total', 'ebitda', 'depreciation', 'net'].forEach(p => {
    const g = p.split('.').reduce((o, k) => o[k], nov), s = parts.reduce((a, x) => a + p.split('.').reduce((o, k) => o[k], x), 0);
    near(s, g, 'branches add up: ' + p, 0.02);
  });
  near(parts[0].depreciation, nov.depreciation * 0.75, 'depreciation follows the Net Sales share', 0.01);
  { // Tax: worked out once on the group and split, so branches add up even when one makes a loss.
    const prof = JSON.parse(JSON.stringify(nov)); prof.revenue.total = (prof.revenue.total || 0) + 2e6; Object.keys(prof.revenue).filter(k => k !== 'total').slice(0, 1).forEach(k => { prof.revenue[k] += 2e6; }); prof.ebitda += 2e6; prof.net += 2e6;
    const groupTax = R.taxOf ? R.taxOf(prof, '2026-11') : null;
    const tp = R.BRANCHES.map(b => R.splitMonth(prof, sh, b, '2026-11'));
    const sumTax = tp.reduce((a, x) => a + x.tax, 0);
    ok(sumTax > 0, 'a profitable month carries tax');
    if (groupTax != null) near(sumTax, groupTax, 'branch tax adds up to the group tax', 0.02);
    // A flash month to date gets the allowance for its own days only.
    if (R.taxOf) { const part = Object.assign({}, prof, { partial: true, elapsed: 8 }); ok(R.taxOf(part, '2026-11') > R.taxOf(prof, '2026-11'), 'part month: smaller allowance, more tax'); }
  }
  parts.forEach(p => { const rep = R.build([{ month: '2026-11', data: p }], {}, null, null, { branch: p.branch }); ok(rep.problems.length === 0, 'branch statement ties: ' + p.branch + ' ' + rep.problems.join('; ')); });
}
// ---------- API round trip ----------
(async () => {
  const { handle } = require('../api/entries.js');
  const docs = {};
  const io = { readDoc: async k => (docs[k] ? JSON.parse(docs[k]) : null), writeDoc: async (k, d) => { docs[k] = JSON.stringify(d); }, withLock: (n, fn) => fn() };
  const condKey = R.LAYOUT.find(r => r.label === 'Condiments').key;
  const post = op => handle({ method: 'POST', query: {}, body: { pnl: op }, meta: { ip: '1.2.3.4', ua: 'Mozilla/5.0 (Macintosh) Chrome/120' } }, io);
  const a = await post({ op: 'value', month: '2026-11', key: condKey, value: 75 });
  ok(a.status === 200 && a.json.doc.values['2026-11'][condKey] === 75, 'POST saves');
  ok(/Chrome/.test(a.json.doc.log[0].device) && !JSON.stringify(a.json.doc).includes('1.2.3.4'), 'device label kept, address not');
  const bad = await post({ op: 'value', month: 'x', key: condKey, value: 1 });
  ok(bad.status === 400, 'POST refuses a bad op');
  const g = await handle({ method: 'GET', query: { pnl: '1' } }, io);
  ok(g.status === 200 && g.json.values['2026-11'][condKey] === 75, 'GET returns it');
  ok(docs['ref_index.json'] && JSON.parse(docs['ref_index.json']).pnl_report > 0, 'save time in ref_index');
  finish();
})().catch(e => { ok(false, 'API: ' + e.message); finish(); });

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
function finish() {
  console.log(`pnl-report: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
