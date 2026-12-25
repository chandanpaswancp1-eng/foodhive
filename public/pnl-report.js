/* FoodHive · monthly P&L report in the user's own P&L format (P&L .xlsx,
 * 8 Dec 2026; first built on an operator's JLT June 2024 P&L).
 * Sections: Sales, Cost of Sales, Gross Margin, Payroll, Controllable
 * Expenses (Direct Operating, Marketing, Online Commissions, Utilities, G&A,
 * Repairs subtotals), Occupancy, Income before Int. & Dep., Interest,
 * Depreciation, Net Income. Lines FoodHive does not use stay at "-".
 * Figures: the management accounts month objects (FHBooks statements shape,
 * or a flash estimate in the same shape). Gross Sales and Offers & Discounts
 * are the dashboard's orders (receipts and discounts ÷ 1.05); the difference
 * to the accounts' net revenue is its own line, so the lines add up to the
 * accounts' Net Sales.
 * Pure: no DOM, no fetch. Shared by the browser and the tests. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHPnlReport = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const r2 = v => Math.round((v || 0) * 100) / 100;
  const L = (label, get, note) => ({ label, kind: 'l', get, note });
  const Z = label => ({ label, kind: 'l', get: null });
  // kind: h section head, l line, S subtotal of the lines since the last
  // subtotal, T total of the section's lines, TS total of the section's
  // subtotals, F formula of other totals (calc: ids, '-' subtracts).
  // The user's own P&L format (P&L .xlsx, 8 Dec 2026: "use this as the P&L
  // format"): its section order and line names, kept as written. Its
  // "Online Commissions, Logistic & Distribution Cost" formula summed from
  // the payroll rows down (=SUM(B23:B48)); here it is the three lines above it.
  const LAYOUT = [
    { label: 'SALES', kind: 'h' },
    { label: 'Gross Sales', kind: 'l', id: 'gross', get: (x, o) => (o ? o.gross : x.revenue.total), note: "The dashboard's orders: receipts before discounts ÷ 1.05 (ex-VAT, cancelled orders left out)" },
    { label: 'Offers & Discounts(Branch Level Offer and Discount)', kind: 'l', id: 'disc', get: (x, o) => (o ? -o.disc : 0), note: "The dashboard's orders: discounts ÷ 1.05 (negative)" },
    { label: 'Difference to accounts (to confirm)', kind: 'l', id: 'salesadj', get: (x, o) => r2(x.revenue.total - (o ? o.gross - o.disc : x.revenue.total)), note: "Accounts' net revenue less the dashboard's orders net. Shown so the lines add up to the accounts' Net Sales; the accountant should explain it." },
    Z('Delivery charges/Porter'),
    { label: 'TOTAL NET SALES', kind: 'T', id: 'net' },
    { kind: 'gap' }, { label: 'COST OF SALES', kind: 'h' },
    L('Raw Materials', x => x.cogs.food, 'Food & beverage cost of sales'), L('Packaging', x => x.cogs.packaging), Z('Condiments'),
    L('Stock variance + / -', x => x.cogs.inventory, 'Inventory movement booked in the accounts'),
    { label: 'TOTAL COST OF SALES', kind: 'T', id: 'cos' },
    { kind: 'gap' }, { label: 'GROSS MARGIN', kind: 'F', id: 'gm', calc: ['net', '-cos'] },
    { kind: 'gap' }, { label: 'PAYROLL', kind: 'h' },
    L('Fixed Salaries', x => x.opex.payroll), Z('Variable salaries(Overtime)'), Z('Recruitment cost (D)'), L('Provision end of service indemnity (D)', x => x.opex.provision || 0, 'Gratuity earned in the month (HR estimate, not in the management accounts)'),
    Z('Bonus'), Z('Friday/Holiday Wages(PH)'), Z('Staff Meal'),
    L('Employee Benefits', x => (x.opex.visa || 0) + (x.opex.leave || 0), 'Visa, labour card and work permit costs, and annual leave earned (HR estimate, not in the management accounts)'),
    { label: 'TOTAL PAYROLL', kind: 'T', id: 'pay' },
    { kind: 'gap' }, { label: 'CONTROLLABLE EXPENSES', kind: 'h' },
    Z('Waste'), Z('Consumables(Cleaning utensils, brushes, mops, and maxi rolls.)'), Z('Kitchen Ustensils'), L('Uniforms', x => x.opex.uniforms), Z('Cleaning Supplies'),
    Z('Laboratory cost(Calibration and product testing.)'),
    { label: 'Direct Operating Expenses', kind: 'S' },
    L('Marketing Activities', x => x.opex.marketing), Z('Maintenance - Repairs (D)'), Z('Menu Printing'), Z('Research'), Z('Influncer Marketing.'), Z('Mystery Shopper'),
    { label: 'Marketing', kind: 'S' },
    Z('Car Cost (Fuel, Insurance . . .) (D)'), Z('Delivery Charges (D)'),
    L('Online Commissions and Other Related Costs (D)', x => x.opex.aggregator, "Aggregators' commission and charges as booked"),
    { label: 'Online Commissions, Logistic & Distribution Cost', kind: 'S' },
    Z('Fuel'), Z('Gas'), Z('Telecommunication (PTT& Mobile)'),
    L('Electricity', x => x.opex.utilities, 'Utilities: electricity, water and gas are one account in the books (not split)'), Z('Water'),
    { label: 'Utilities', kind: 'S' },
    Z('Training'), Z('Staff  Entertainment Cost'), Z('Stationary'), L('Bank Charges', x => x.opex.bank),
    L('Computer & Internet', x => x.opex.software, 'Software and IT subscriptions'), Z('Tasting cost'),
    L('Legal and Audit fees', x => x.opex.professional, 'Professional, legal and audit fees'),
    L('Other MISC Cost', x => (x.opex.govFees || 0) + (x.opex.other || 0), 'Government fees and licences, and other costs'),
    { label: 'General & Administrative Expenses', kind: 'S' },
    L('Maintenance - Contracts', x => x.opex.repairs, 'Repairs and maintenance as booked (contracts and repairs together)'),
    { label: 'Repairs & Maintenance', kind: 'S' },
    { label: 'TOTAL CONTROLLABLE EXPENSES', kind: 'TS', id: 'ctl' },
    { kind: 'gap' }, { label: 'OCCUPANCY COSTS', kind: 'h' },
    L('Rent', x => x.opex.rent), Z('Rent Related Charges'), Z('Insurance'),
    { label: 'TOTAL OCCUPANCY COSTS', kind: 'T', id: 'occ' },
    { kind: 'gap' }, { label: 'INCOME BEFORE INT.& DEP', kind: 'F', id: 'ebitda', calc: ['gm', '-pay', '-ctl', '-occ'] },
    { label: 'Interest', kind: 'l', id: 'int', get: null },
    { label: 'Depreciation', kind: 'l', id: 'dep', get: x => x.depreciation },
    { label: 'Corporate income tax (est.)', kind: 'l', id: 'tax', get: (x, o, m) => (x.tax != null ? x.tax : taxOf(x, m)), note: 'Estimate: 9% of profit above AED 375,000 a year, pro-rated to the month (the rule on the P&L statement)' },
    { kind: 'gap' }, { label: 'NET INCOME', kind: 'F', id: 'netinc', calc: ['ebitda', '-int', '-dep', '-tax'] }
  ];
  // Every opex key the accounts carry must land on a line, or the totals
  // would not tie; build() checks it.
  const OPEX_KEYS = ['payroll', 'visa', 'provision', 'leave', 'aggregator', 'rent', 'utilities', 'repairs', 'uniforms', 'software', 'professional', 'marketing', 'govFees', 'bank', 'other'];


  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monLabel = m => `${MON[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
  const monDash = m => `${MON[+m.slice(5, 7) - 1]}-${m.slice(0, 4)}`;
  const priorMonth = m => `${+m.slice(0, 4) - 1}${m.slice(4)}`;
  const PRIOR_TYPES = ['pamt', 'ppct', 'pvar', 'pvarp'];

  // ---------- Stable keys and groups ----------
  // Every row except gaps has a key from its original label, so edits saved
  // against it survive renames. Lines belong to a group: the run of lines
  // ending at the subtotal / total after them (its key), or, for a run that
  // no subtotal sums (Interest, Depreciation), 'g-' + the run's first key.
  const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  (function assignKeys() {
    const seen = {};
    LAYOUT.forEach(r => {
      if (r.kind === 'gap') return;
      let k = slug(r.label) + (r.kind === 'S' ? '-subtotal' : r.kind === 'h' ? '-section' : '');
      while (seen[k]) k += '-2';
      seen[k] = true;
      r.key = k;
    });
    let run = [];
    LAYOUT.forEach(r => {
      if (r.kind === 'l') { run.push(r); return; }
      if (run.length) {
        const sums = r.kind === 'S' || r.kind === 'T';
        const g = sums ? r.key : 'g-' + run[0].key;
        run.forEach(x => { x.group = g; x.addable = sums; });
        run = [];
      }
    });
  })();
  const BASE = Object.fromEntries(LAYOUT.filter(r => r.key).map(r => [r.key, r]));

  // Edits are kept per scope: the whole company ('YYYY-MM') or one branch
  // ('YYYY-MM@Motor City'), so a figure typed on a branch view stays there.
  const BRANCHES = ['Motor City', 'Jaddaf', 'Head office'];
  const bookKey = (month, branch) => (branch && branch !== 'All' ? `${month}@${branch}` : month);
  const emptyDoc = () => ({ layout: { renames: {}, hidden: [], added: [], order: {} }, values: {}, budget: {}, remarks: {}, log: [], updatedAt: 0 });
  function normDoc(d) {
    const e = emptyDoc();
    if (!d || typeof d !== 'object') return e;
    const L = d.layout || {};
    return {
      layout: { renames: Object.assign({}, L.renames), hidden: Array.isArray(L.hidden) ? L.hidden.slice() : [], added: Array.isArray(L.added) ? L.added.map(a => Object.assign({}, a)) : [], order: Object.assign({}, L.order) },
      values: d.values || {}, budget: d.budget || {}, remarks: d.remarks || {}, log: Array.isArray(d.log) ? d.log : [], updatedAt: d.updatedAt || 0
    };
  }

  // The layout with the user's renames, added lines, order and hidden flags.
  // Returns fresh row objects (never the shared LAYOUT ones).
  function resolveLayout(edits) {
    const L = normDoc(edits).layout;
    const hidden = new Set(L.hidden);
    const out = [];
    let run = [];
    const flush = () => {
      if (!run.length) return;
      const g = run[0].group;
      let lines = run.map(r => Object.assign({}, r));
      if (run[0].addable) L.added.filter(a => a.group === g).forEach(a => lines.push({ label: a.label, kind: 'l', key: a.key, group: g, addable: true, added: true, get: null, note: 'Line added on the dashboard' }));
      const ord = L.order[g];
      if (Array.isArray(ord) && ord.length) {
        const pos = k => { const i = ord.indexOf(k); return i < 0 ? 1e6 : i; };
        lines = lines.map((r, i) => ({ r, i })).sort((a, b) => pos(a.r.key) - pos(b.r.key) || a.i - b.i).map(x => x.r);
      }
      lines.forEach(r => out.push(r));
      run = [];
    };
    LAYOUT.forEach(r => {
      if (r.kind === 'l') { run.push(r); return; }
      flush();
      out.push(Object.assign({}, r));
    });
    flush();
    out.forEach(r => {
      if (!r.key) return;
      r.baseLabel = r.label;
      if (L.renames[r.key]) r.label = L.renames[r.key];
      r.renamed = !!L.renames[r.key];
      r.hidden = r.kind === 'l' && hidden.has(r.key);
    });
    return out;
  }
  // Keys of the lines in a group, in the order shown.
  const groupKeys = (rows, g) => rows.filter(r => r.kind === 'l' && r.group === g).map(r => r.key);

  // ---------- The report ----------
  // cols: [{ month: 'YYYY-MM', data: <statements month>, est?: bool, note?: string }]
  // orders: { 'YYYY-MM': { gross, disc, net } } the dashboard's orders, ex-VAT (absent: gross = net, no discounts)
  // prev: optional { month, data } for the comparison column when only one
  // month is shown (the month before it in the accounts).
  // edits: the saved document (typed amounts, budget, remarks, layout).
  function build(cols, orders, prev, edits, opts) {
    const E = normDoc(edits);
    const scope = (opts && opts.branch) || 'All';
    const bk = m => bookKey(m, scope);
    const all = prev ? [prev].concat(cols) : cols.slice();
    const n = all.length;
    const L = resolveLayout(E);
    const val = [], acc = [], bud = [], typed = [];
    const byId = {};
    let group = [], section = [];
    const problems = [];
    all.forEach(c => {
      const extra = Object.keys((c.data && c.data.opex) || {}).filter(k => k !== 'total' && !OPEX_KEYS.includes(k) && Math.abs(c.data.opex[k]) >= 0.005);
      if (extra.length) problems.push(`${c.month}: cost lines not in the report (${extra.join(', ')})`);
    });
    const sumOf = (arr, js) => all.map((_, k) => js.reduce((a, j) => a + arr[j][k], 0));
    // Budget: null where nothing is typed. A subtotal has a budget when any of
    // its rows has one; a formula row only once the month has a sales budget.
    const budSum = js => all.map((_, k) => { const xs = js.map(j => bud[j][k]).filter(v => v != null); return xs.length ? xs.reduce((a, v) => a + v, 0) : null; });
    L.forEach((r, i) => {
      if (r.kind === 'l') {
        acc[i] = all.map(c => (r.get ? r2(r.get(c.data, (orders && orders[c.month]) || null, c.month)) : 0));
        typed[i] = all.map(c => { const v = E.values[bk(c.month)] && E.values[bk(c.month)][r.key]; return v == null ? null : +v; });
        val[i] = all.map((_, k) => (typed[i][k] == null ? acc[i][k] : typed[i][k]));
        bud[i] = all.map(c => { const v = E.budget[bk(c.month)] && E.budget[bk(c.month)][r.key]; return v == null ? null : +v; });
        group.push(i); section.push(i);
      } else if (r.kind === 'S' || r.kind === 'T') {
        r.of = group.slice(); [val, acc].forEach(a => { a[i] = sumOf(a, r.of); }); bud[i] = budSum(r.of); group = [];
        if (r.kind === 'S') section.push(i);
      } else if (r.kind === 'h') { group = []; section = []; }
      else if (r.kind === 'TS') { r.of = section.filter(j => L[j].kind === 'S'); [val, acc].forEach(a => { a[i] = sumOf(a, r.of); }); bud[i] = budSum(r.of); group = []; }
      else if (r.kind === 'F') {
        [val, acc].forEach(a => { a[i] = all.map((_, k) => r.calc.reduce((s, c) => s + (c[0] === '-' ? -1 : 1) * a[byId[c.replace('-', '')]][k], 0)); });
        bud[i] = all.map((_, k) => (bud[byId.net][k] == null ? null : r.calc.reduce((s, c) => s + (c[0] === '-' ? -1 : 1) * (bud[byId[c.replace('-', '')]][k] || 0), 0)));
      }
      if (r.id) byId[r.id] = i;
    });
    // The accounts' own figures must tie (edits are reported apart, below).
    // For a branch the month objects are allocations whose totals were
    // recomputed from the split lines, so the same identities hold.
    all.forEach((c, k) => {
      const d = c.data;
      const gap = (a, b, what) => { if (b != null && Math.abs(a - b) > 0.1) problems.push(`${c.month}: ${what} ${a.toFixed(2)} vs accounts ${(+b).toFixed(2)}`); };
      gap(acc[byId.net][k], d.revenue && d.revenue.total, 'net sales');
      gap(acc[byId.ebitda][k], d.ebitda, 'EBITDA');
      // Sales: the accounts are kept, and a gap over 2% of them is a Check.
      const o = orders && orders[c.month];
      const sales = acc[byId.net][k];
      if (o && scope === 'All' && sales && Math.abs(sales - o.net) > 0.02 * Math.abs(sales)) {
        const f = v => Math.round(v).toLocaleString('en-US');
        problems.push(`${c.month}: the accounts book net sales of ${f(sales)} against ${f(o.net)} in the dashboard's orders (${Math.round((o.net - sales) / sales * 100)}%); the accounts' figure is used and the difference is its own line`);
      }
      // The accounts' net result has no tax; the report's Net Income does.
      gap(acc[byId.netinc][k] + (byId.tax != null ? acc[byId.tax][k] || 0 : 0), d.net, 'net income');
    });
    // What typed amounts change against the management accounts.
    const off = prev ? 1 : 0;
    const adjustments = [];
    cols.forEach((c, kk) => {
      const k = kk + off;
      const lines = L.map((r, i) => (r.kind === 'l' && typed[i][k] != null && Math.abs(typed[i][k] - acc[i][k]) >= 0.005 ? { label: r.label, d: typed[i][k] - acc[i][k] } : null)).filter(Boolean);
      if (!lines.length) return;
      const dn = val[byId.netinc][k] - acc[byId.netinc][k], ds = val[byId.net][k] - acc[byId.net][k];
      adjustments.push({ month: c.month, netIncome: r2(dn), netSales: r2(ds), lines: lines.map(x => ({ label: x.label, d: r2(x.d) })),
        text: `${monLabel(c.month)}: typed amounts change Net Income by ${sgn(dn)} vs the management accounts${Math.abs(ds) >= 0.5 ? ` (Net Sales ${sgn(ds)})` : ''}: ${lines.map(x => `${x.label} ${sgn(x.d)}`).join(', ')}.` });
    });
    const shown = cols.length;
    const rows = L.map((r, i) => {
      if (r.kind === 'gap') return { kind: 'gap' };
      const base = { label: r.label, baseLabel: r.baseLabel, key: r.key, kind: r.kind, renamed: r.renamed };
      if (r.kind === 'h') return base;
      const v = val[i].slice(off);
      const total = v.reduce((a, x) => a + x, 0);
      const b = bud[i].slice(off).map(x => (x == null ? null : r2(x)));
      // Total budget only when every month shown has one, so the variance compares like with like.
      const bAll = b.every(x => x != null);
      const last = val[i][n - 1], before = n >= 2 ? val[i][n - 2] : null;
      const amount = v.some(x => Math.abs(x) >= 0.005) || (r.kind === 'l' && acc[i].some(x => Math.abs(x) >= 0.005));
      const rem = r.kind === 'h' ? [] : cols.map(c => ({ month: c.month, text: (E.remarks[bk(c.month)] || {})[r.key] })).filter(x => x.text);
      return Object.assign(base, {
        note: r.note || '', id: r.id, group: r.group, addable: !!r.addable, added: !!r.added,
        hidden: !!r.hidden, hiddenHasAmount: !!r.hidden && amount, skip: !!r.hidden && !amount,
        values: v, accounts: r.kind === 'l' ? acc[i].slice(off) : null,
        edited: r.kind === 'l' ? typed[i].slice(off).map(x => x != null) : v.map(() => false),
        total: r2(total), budget: b, budgetTotal: bAll ? r2(b.reduce((a, x) => a + x, 0)) : null, budgetPartial: !bAll && b.some(x => x != null),
        change: before == null ? null : r2(last - before), changePct: before ? (last - before) / Math.abs(before) : null,
        remarks: rem
      });
    });
    // Last line of each group that takes added lines ("+ Add line" goes after it).
    rows.forEach((r, i) => { if (r.kind === 'l' && r.addable && !(rows[i + 1] && rows[i + 1].kind === 'l' && rows[i + 1].group === r.group)) r.lastInGroup = true; });
    const netRow = rows[byId.net];
    const reportRemarks = cols.map(c => ({ month: c.month, text: (E.remarks[bk(c.month)] || {})._report })).filter(x => x.text);
    return {
      cols: cols.map(c => ({ month: c.month, label: monLabel(c.month), est: !!c.est, note: c.note || '' })),
      compare: n >= 2 ? { from: monLabel(all[n - 2].month), to: monLabel(all[n - 1].month) } : null,
      rows, layout: L, net: netRow.values, netTotal: netRow.total, budgetNet: netRow.budget, budgetNetTotal: netRow.budgetTotal,
      ids: byId, problems, adjustments, reportRemarks, branch: scope,
      budgetPartial: rows.some(r => r.budgetPartial),
      hasRemarks: rows.some(r => r.remarks && r.remarks.length),
      title: `FoodHive — Profit & Loss Statement, ${shown === 1 ? monLabel(cols[0].month) : `${MON[+cols[0].month.slice(5, 7) - 1]}${cols[0].month.slice(0, 4) !== cols[shown - 1].month.slice(0, 4) ? ' ' + cols[0].month.slice(0, 4) : ''}–${monLabel(cols[shown - 1].month)}`}`
    };
  }

  const fmt = v => (v == null ? '' : Math.abs(v) < 0.5 ? '-' : v < 0 ? '(' + Math.round(-v).toLocaleString('en-US') + ')' : Math.round(v).toLocaleString('en-US'));
  const sgn = v => (v < 0 ? '−' : '+') + Math.abs(Math.round(v)).toLocaleString('en-US');
  const pct = (a, b) => (a == null ? '' : !b ? '-' : a / b < 0 ? '(' + (-a / b * 100).toFixed(1) + '%)' : (a / b * 100).toFixed(1) + '%');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const multi = rep => rep.cols.length > 1;

  // ---------- Columns ----------
  // One plan drives the headers, the HTML and the sheet.
  // t: amt (actual), pct (% of net sales), bud, bpct (% of budget net sales),
  // var (actual − budget), varp (÷ |budget|), chg / chgp (last vs previous), rem.
  function plan(rep, opts) {
    const o = opts || {};
    const p = [];
    const block = (k, label) => {
      p.push({ t: 'amt', k, h: label }, { t: 'pct', k, h: '% Sales' });
      if (o.budget) p.push({ t: 'bud', k, h: `Budget ${label.replace(/^(Actual|Estimate) /, '')}` }, { t: 'bpct', k, h: '% Sales' }, { t: 'var', k, h: 'Var A vs B' }, { t: 'varp', k, h: 'Var %' });
    };
    rep.cols.forEach((c, k) => block(k, `${c.est ? 'Estimate' : 'Actual'} ${monDash(c.month)}${c.est ? ` (${(c.note || 'est.').replace(/^est\. /, '')})` : ''}`));
    // Same month a year earlier (the file's "2024 vs 2023" block). Its figures
    // come from rep row priorValues when a prior year is loaded; until then "-".
    if (o.prior) rep.cols.forEach((c, k) => {
      const pm = priorMonth(c.month);
      p.push({ t: 'pamt', k, h: `Actual ${monDash(pm)}` }, { t: 'ppct', k, h: '% Sales' }, { t: 'pvar', k, h: `${monDash(c.month)} vs ${monDash(pm)}` }, { t: 'pvarp', k, h: 'Var %' });
    });
    if (multi(rep)) block('T', `Total ${rep.cols[0].label.slice(0, 3)}–${rep.cols[rep.cols.length - 1].label.slice(0, 3)}`);
    const lastCol = rep.cols[rep.cols.length - 1];
    if (rep.compare) p.push({ t: 'chg', h: `${rep.compare.to.slice(0, 3)}${lastCol.note && /to /.test(lastCol.note) ? ' to date' : ''} vs ${rep.compare.from.slice(0, 3)}` }, { t: 'chgp', h: 'Var %' });
    if (o.remarks) p.push({ t: 'rem', h: 'Remarks' });
    return p;
  }
  function headers(rep, opts) { return [''].concat(plan(rep, opts).map(c => c.h)); }

  // A row's figures for one column of the plan.
  function cellValue(rep, r, c) {
    const A = c.k === 'T' ? r.total : r.values[c.k];
    const B = c.k === 'T' ? r.budgetTotal : r.budget[c.k];
    const NA = c.k === 'T' ? rep.netTotal : rep.net[c.k];
    const NB = c.k === 'T' ? rep.budgetNetTotal : rep.budgetNet[c.k];
    switch (c.t) {
      case 'amt': return A;
      case 'pct': return NA ? A / NA : null;
      case 'bud': return B;
      case 'bpct': return B == null || !NB ? null : B / NB;
      case 'var': return B == null ? null : A - B;
      case 'varp': return B == null || !B ? null : (A - B) / Math.abs(B);
      case 'pamt': return r.prior ? r.prior[c.k] : null;
      case 'ppct': { const P = r.prior ? r.prior[c.k] : null; const NP = rep.priorNet ? rep.priorNet[c.k] : null; return P == null || !NP ? null : P / NP; }
      case 'pvar': { const P = r.prior ? r.prior[c.k] : null; return P == null ? null : A - P; }
      case 'pvarp': { const P = r.prior ? r.prior[c.k] : null; return P == null || !P ? null : (A - P) / Math.abs(P); }
      case 'chg': return r.change;
      case 'chgp': return r.changePct;
      default: return null;
    }
  }
  const remarkText = (rep, r) => (r.remarks || []).map(x => (rep.cols.length > 1 ? `${monLabel(x.month).slice(0, 3)}: ` : '') + x.text).join(' · ');

  // HTML table (page and print). opts: { budget, remarks, edit, cellTitle(row, k) }.
  function html(rep, opts) {
    const o = opts || {};
    const P = plan(rep, o);
    const span = P.length + 1;
    let out = `<table class="pr-table${o.edit ? ' pr-editing' : ''}"><thead><tr><th class="pr-l"></th>${P.map(c => `<th class="pr-c-${c.t}">${esc(c.h)}</th>`).join('')}</tr></thead><tbody>`;
    const lastMonth = rep.cols[rep.cols.length - 1].month;
    rep.rows.forEach((r, i) => {
      if (r.kind === 'gap') { out += `<tr class="pr-gap"><td colspan="${span}"></td></tr>`; return; }
      if (r.skip && !o.edit) return;
      const lbl = esc(r.label) + (r.renamed && o.edit ? ` <span class="pr-was" title="Name in the format">(${esc(r.baseLabel)})</span>` : '');
      const lblCell = o.edit ? `<span class="pr-lbl" data-f="label" data-k="${esc(r.key)}" title="Click to rename">${lbl}</span>` : lbl;
      if (r.kind === 'h') { out += `<tr class="pr-h"><td colspan="${span}">${lblCell}</td></tr>`; return; }
      if (r.skip) { out += `<tr class="pr-l pr-hid"><td class="pr-l" colspan="${span}">${esc(r.label)} <span class="muted">hidden</span> <button type="button" class="pr-tool" data-act="show" data-k="${esc(r.key)}">Show</button></td></tr>`; return; }
      const cls = r.kind === 'TS' ? 'T' : r.kind;
      const neg = v => (v != null && v < -0.5 && r.kind === 'F' ? ' pr-neg' : '');
      const tools = o.edit && r.kind === 'l' ? `<span class="pr-tools"><button type="button" class="pr-tool" data-act="up" data-k="${esc(r.key)}" title="Move up">↑</button><button type="button" class="pr-tool" data-act="down" data-k="${esc(r.key)}" title="Move down">↓</button>${r.added ? `<button type="button" class="pr-tool" data-act="remove" data-k="${esc(r.key)}" title="Remove this added line">✕</button>` : `<button type="button" class="pr-tool" data-act="hide" data-k="${esc(r.key)}" title="Hide this line">Hide</button>`}</span>` : '';
      const flag = r.hiddenHasAmount ? ' <span class="pr-flag" title="This line is hidden but has an amount, so it is shown">hidden · has amount</span>' : '';
      out += `<tr class="pr-${cls}${r.added ? ' pr-added' : ''}"${r.note ? ` title="${esc(r.note)}"` : ''}><td class="pr-l">${lblCell}${flag}${tools}</td>`;
      P.forEach(c => {
        if (c.t === 'rem') {
          const t = remarkText(rep, r);
          out += `<td class="pr-rem"${o.edit ? ` data-f="remark" data-k="${esc(r.key)}" data-m="${lastMonth}"` : ''}>${esc(t)}</td>`;
          return;
        }
        const v = cellValue(rep, r, c);
        const isPct = c.t === 'pct' || c.t === 'bpct' || c.t === 'varp' || c.t === 'chgp' || c.t === 'ppct' || c.t === 'pvarp';
        const txt = v == null ? (c.t === 'pct' || PRIOR_TYPES.includes(c.t) ? '-' : '') : isPct ? pct(v, 1) : fmt(v);
        const editable = o.edit && r.kind === 'l' && c.k !== 'T' && (c.t === 'amt' || c.t === 'bud');
        const ed = c.t === 'amt' && c.k !== 'T' && r.edited[c.k];
        const title = ed && o.cellTitle ? o.cellTitle(r, c.k) : ed ? `Accounts: ${fmt(r.accounts[c.k])}` : '';
        out += `<td class="${isPct ? 'pr-p' : 'pr-n'}${neg(v)}${ed ? ' pr-ed' : ''}${editable ? ' pr-cell' : ''}"${editable ? ` data-f="${c.t === 'amt' ? 'value' : 'budget'}" data-k="${esc(r.key)}" data-m="${rep.cols[c.k].month}"` : ''}${title ? ` title="${esc(title)}"` : ''}>${txt}</td>`;
      });
      out += '</tr>';
      if (o.edit && r.lastInGroup) out += `<tr class="pr-addrow"><td colspan="${span}"><button type="button" class="pr-tool" data-act="add" data-g="${esc(r.group)}">+ Add line</button></td></tr>`;
    });
    return out + '</tbody></table>';
  }

  // Worksheet with live formulas (subtotals, totals, % of net sales, budget,
  // variances, comparison) and cached values, for xlsx-js-style / SheetJS.
  // xlsx-js-style drops a formula cell with no value, so every one has `v`.
  function sheet(rep, notes, opts) {
    const o = opts || {};
    const C = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
    const ws = {};
    const NUM = '#,##0;(#,##0);"-"', PCT = '0.0%;(0.0%);"0.0%"';
    const head = { font: { bold: true, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '1D1D1D' } }, alignment: { horizontal: 'center', vertical: 'center', wrapText: true } };
    ws.A1 = { t: 's', v: rep.title, s: { font: { bold: true, sz: 14 } } };
    ws.A2 = { t: 's', v: o.subtitle || 'Profit & Loss, AED', s: { font: { italic: true, color: { rgb: '555555' } } } };
    const P = plan(rep, o);
    ws.A3 = { t: 's', v: '', s: head };
    P.forEach((c, j) => { ws[C(j + 1) + 3] = { t: 's', v: c.h, s: head }; });
    // Sheet row of each displayed report row (hidden empty lines are left out).
    const R0 = 4;
    const rowNo = {};
    let rn = R0;
    rep.rows.forEach((r, i) => { if (r.skip) return; rowNo[i] = rn++; });
    const colOf = (t, k) => { const j = P.findIndex(c => c.t === t && c.k === k); return j < 0 ? null : C(j + 1); };
    const netI = rep.ids.net;
    const layout = rep.layout;
    rep.rows.forEach((r, i) => {
      if (r.skip || r.kind === 'gap') return;
      const rr = rowNo[i];
      const lay = layout[i];
      const strong = ['T', 'TS', 'F', 'h'].includes(r.kind), sub = r.kind === 'S';
      const fill = r.kind === 'F' ? { fill: { fgColor: { rgb: 'FDCB3C' } } } : r.kind === 'T' || r.kind === 'TS' ? { fill: { fgColor: { rgb: 'F2F4F5' } } } : {};
      const st = { font: { bold: strong || sub, italic: sub, color: { rgb: r.kind === 'h' ? '1B2A9B' : '1D1D1D' } }, ...fill };
      const grey = { ...st, font: { ...st.font, color: { rgb: '666666' } } };
      const edFill = { ...st, fill: { fgColor: { rgb: 'DCEBFA' } } };
      ws['A' + rr] = { t: 's', v: (r.kind === 'l' ? '   ' : '') + r.label, s: st };
      if (r.kind === 'h') return;
      // Formula of a total row over one column letter.
      const f = col => {
        if (r.kind === 'l') return null;
        if (r.kind === 'S' || r.kind === 'T' || r.kind === 'TS') { const js = lay.of.filter(j => rowNo[j] != null); return js.length ? js.map(j => col + rowNo[j]).join('+') : '0'; }
        return lay.calc.map((c, n) => (c[0] === '-' ? '-' : n ? '+' : '') + col + rowNo[rep.ids[c.replace('-', '')]]).join('');
      };
      const net = col => `${col}$${rowNo[netI]}`;
      P.forEach((c, j) => {
        const col = C(j + 1), addr = col + rr;
        const v = c.t === 'rem' ? null : cellValue(rep, r, c);
        const numCell = (fx, val, style, fmtz) => (fx ? { t: 'n', f: fx, v: val == null ? 0 : val, z: fmtz, s: { ...style, numFmt: fmtz } } : { t: 'n', v: val == null ? 0 : val, z: fmtz, s: { ...style, numFmt: fmtz } });
        const blank = () => { ws[addr] = { t: 's', v: '', s: st }; };
        if (c.t === 'rem') { ws[addr] = { t: 's', v: remarkText(rep, r), s: { ...st, font: { ...st.font, bold: false, italic: true }, alignment: { wrapText: true } } }; return; }
        if (c.t === 'amt' || c.t === 'bud') {
          const months = rep.cols.map((_, k) => colOf(c.t, k));
          if (c.t === 'bud' && v == null && c.k !== 'T') return blank();
          if (c.t === 'bud' && c.k === 'T' && r.budgetTotal == null) return blank();
          const fx = c.k === 'T' ? months.filter((m, k) => c.t === 'amt' || r.budget[k] != null).map(m => m + rr).join('+') || null : f(col);
          const style = c.t === 'amt' && c.k !== 'T' && r.edited[c.k] ? edFill : st;
          ws[addr] = numCell(fx, v, style, NUM);
          return;
        }
        if (c.t === 'pct' || c.t === 'bpct') {
          if (v == null) { ws[addr] = { t: 's', v: c.t === 'pct' ? '-' : '', s: { ...grey, alignment: { horizontal: 'right' } } }; return; }
          const a = colOf(c.t === 'pct' ? 'amt' : 'bud', c.k);
          ws[addr] = numCell(`IF(${net(a)}=0,0,${a}${rr}/${net(a)})`, v, grey, PCT);
          return;
        }
        if (PRIOR_TYPES.includes(c.t)) { if (v == null) { ws[addr] = { t: 's', v: '-', s: { ...grey, alignment: { horizontal: 'right' } } }; return; } ws[addr] = numCell(null, v, st, c.t === 'ppct' || c.t === 'pvarp' ? PCT : NUM); return; }
        if (c.t === 'var') { if (v == null) return blank(); const a = colOf('amt', c.k), b = colOf('bud', c.k); ws[addr] = numCell(`${a}${rr}-${b}${rr}`, v, st, NUM); return; }
        if (c.t === 'varp') { if (v == null) return blank(); const a = colOf('amt', c.k), b = colOf('bud', c.k); ws[addr] = numCell(`IF(${b}${rr}=0,"",(${a}${rr}-${b}${rr})/ABS(${b}${rr}))`, v, st, PCT); return; }
        if (c.t === 'chg' || c.t === 'chgp') {
          // With one month shown the earlier month is not on the sheet: values only.
          const n = rep.cols.length;
          const a = n >= 2 ? colOf('amt', n - 1) : null, b = n >= 2 ? colOf('amt', n - 2) : null;
          if (c.t === 'chg') { ws[addr] = numCell(a ? `${a}${rr}-${b}${rr}` : null, v || 0, st, NUM); return; }
          if (v == null) return blank();
          ws[addr] = numCell(a ? `IF(${b}${rr}=0,"",(${a}${rr}-${b}${rr})/ABS(${b}${rr}))` : null, v, st, PCT);
        }
      });
    });
    const last = rn + 1;
    (notes || []).forEach((n, k) => { ws['A' + (last + k)] = { t: 's', v: n, s: { font: { italic: true, sz: 9, color: { rgb: '555555' } } } }; });
    ws['!ref'] = `A1:${C(P.length)}${last + Math.max((notes || []).length, 1)}`;
    ws['!cols'] = [{ wch: 50 }].concat(P.map(c => ({ wch: c.t === 'rem' ? 40 : /pct|varp|chgp/.test(c.t) ? 8 : 14 })));
    ws['!views'] = [{ state: 'frozen', xSplit: 1, ySplit: 3 }];
    ws['!rows'] = [{ hpt: 22 }, {}, { hpt: 30 }];
    return ws;
  }

  // ---------- Branch split ----------
  // Which dashboard P&L line (FHPnl) decides the split of each statements field.
  const SPLIT_LINE = {
    revenue: 'net', 'cogs.food': 'food', 'cogs.inventory': 'food', 'cogs.packaging': 'packaging',
    'opex.payroll': 'labour', 'opex.visa': 'labour', 'opex.provision': 'labour', 'opex.leave': 'labour', 'opex.aggregator': 'platform', 'opex.rent': 'occupancy', 'opex.utilities': 'occupancy',
    'opex.marketing': 'marketing', depreciation: 'net'
  };
  const splitLineOf = f => SPLIT_LINE[f] || (f.startsWith('opex.') ? 'ga' : 'net');
  // shares: { line: { 'Motor City': s, Jaddaf: s, 'Head office': s } } adding to 1
  // ('unallocated' would go wholly to Head office; depreciation follows Net Sales). Returns the statements month
  // for one branch, totals recomputed so the identities hold and the three
  // branches add up to the group to the fils (Head office takes the rounding).
  // The HR estimate of gratuity and leave earned added to a month: the shared
  // helper in fin-workbooks.js (FHBooks.withProvision), so the statements, the
  // flash and this report agree.
  // Corporate income tax estimate for a month: the P&L statement's rule
  // (FHPnl.corporateTax) on profit before tax, pro-rated to the month's days.
  function taxOf(x, month) {
    const P = typeof FHPnl !== 'undefined' ? FHPnl : require('./pnl.js');
    const [y, mo] = String(month || '').slice(0, 7).split('-').map(Number);
    // A flash month to date gets the allowance for the days it covers.
    const days = x.partial && x.elapsed ? x.elapsed : y && mo ? new Date(Date.UTC(y, mo, 0)).getUTCDate() : 30;
    return P.corporateTax((x.ebitda || 0) - (x.depreciation || 0), days) || 0;
  }
  function withProvision(d, pv) {
    const B = typeof FHBooks !== 'undefined' ? FHBooks : require('./fin-workbooks.js');
    return B.withProvision(d, pv);
  }
  // month: tax is worked out once on the group month and split by Net Sales,
  // so the branches add up to the group (tax is not linear per branch).
  function splitMonth(x, shares, branch, month) {
    const share = line => (line === 'unallocated' ? (branch === 'Head office' ? 1 : 0) : ((shares[line] || {})[branch] || 0));
    const part = (v, line) => {
      if (!v) return 0;
      if (branch !== 'Head office') return r2(v * share(line));
      return r2(v - BRANCHES.filter(b => b !== 'Head office').reduce((a, b) => a + r2(v * ((shares[line] || {})[b] || 0)) * (line === 'unallocated' ? 0 : 1), 0));
    };
    const rv = {};
    Object.keys(x.revenue || {}).forEach(k => { if (k !== 'total') rv[k] = part(x.revenue[k], 'net'); });
    rv.total = Object.keys(rv).length ? r2(Object.values(rv).reduce((a, v) => a + v, 0)) : part((x.revenue || {}).total, 'net');
    const cg = {};
    ['food', 'packaging', 'inventory'].forEach(k => { cg[k] = part((x.cogs || {})[k], splitLineOf('cogs.' + k)); });
    cg.total = r2(cg.food + cg.packaging + cg.inventory);
    const ox = {};
    Object.keys(x.opex || {}).forEach(k => { if (k !== 'total') ox[k] = part(x.opex[k], splitLineOf('opex.' + k)); });
    ox.total = r2(Object.values(ox).reduce((a, v) => a + v, 0));
    const dep = part(x.depreciation, splitLineOf('depreciation'));
    const ebitda = r2(rv.total - cg.total - ox.total);
    const tax = month ? part(taxOf(x, month), 'net') : null;
    return { revenue: rv, cogs: cg, opex: ox, grossProfit: r2(rv.total - cg.total), ebitda, depreciation: dep, net: r2(ebitda - dep), branch, tax, partial: x.partial, elapsed: x.elapsed };
  }
  // Shares from per-branch amounts of each line: { line: { branch: amount } }.
  // Negative or missing amounts count as 0; a line with nothing falls back
  // to the Net Sales split (kitchens only).
  function sharesFrom(amounts) {
    const out = {};
    const norm = (o, kitchensOnly) => { const v = BRANCHES.map(b => (kitchensOnly && b === 'Head office' ? 0 : Math.max(0, +((o || {})[b]) || 0))); const t = v.reduce((a, x) => a + x, 0); return t > 0 ? Object.fromEntries(BRANCHES.map((b, i) => [b, v[i] / t])) : null; };
    const fallback = norm(amounts.net, true) || { 'Motor City': 1, Jaddaf: 0, 'Head office': 0 };
    Object.keys(amounts).forEach(l => { out[l] = norm(amounts[l]) || fallback; });
    ['net', 'food', 'packaging', 'platform', 'labour', 'occupancy', 'marketing', 'ga'].forEach(l => { if (!out[l]) out[l] = fallback; });
    return out;
  }

  // ---------- Edits (shared by the API and the tests) ----------
  const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
  const MAX_MONTHS = 240, MAX_ADDED = 40, MAX_LOG = 500, MAX_TEXT = 300, MAX_LABEL = 80;
  // Text that looks like an ID or bank number is refused (12+ digits in a
  // run, an IBAN, an Emirates ID).
  const LEAK = [/\d(?:[\s-]?\d){11,}/, /\bAE\d{2}[\s\d]{10,}/i, /\b784[-\s]?\d{4}[-\s]?\d{7}[-\s]?\d\b/];
  const cleanText = s => String(s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  const leaks = s => LEAK.some(re => re.test(s));
  const OPS = ['value', 'budget', 'remark', 'rename', 'add', 'remove', 'hide', 'move', 'resetMonth', 'undo'];

  // null when op can be applied to doc, else the reason.
  function validateEdit(doc, op) {
    const D = normDoc(doc);
    if (!op || typeof op !== 'object' || !OPS.includes(op.op)) return 'op must be one of ' + OPS.join(', ');
    const rows = resolveLayout(D);
    const row = op.key != null ? rows.find(r => r.key === op.key) : null;
    const monthOk = m => MONTH_RE.test(String(m || ''));
    if (op.branch != null && op.branch !== 'All' && !BRANCHES.includes(op.branch)) return 'branch must be All, ' + BRANCHES.join(', ');
    const mk = op.month != null ? bookKey(op.month, op.branch) : null;
    const newMonth = (book) => !D[book][mk] && Object.keys(D[book]).length >= MAX_MONTHS;
    const text = (t, max, what) => {
      if (t == null) return null;
      if (typeof t !== 'string') return what + ' must be text';
      const c = cleanText(t);
      if (!c) return what + ' is empty';
      if (c.length > max) return `${what} is longer than ${max} characters`;
      if (leaks(c)) return what + ' looks like an ID or bank number; leave numbers like that out';
      return null;
    };
    switch (op.op) {
      case 'value': case 'budget': {
        if (!monthOk(op.month)) return 'month must be YYYY-MM';
        if (!row || row.kind !== 'l') return 'key must be a line of the report';
        if (op.value != null && (typeof op.value !== 'number' || !isFinite(op.value) || Math.abs(op.value) >= 1e9)) return 'value must be a number under 1,000,000,000';
        const book = op.op === 'value' ? 'values' : 'budget';
        if (op.value != null && newMonth(book)) return `at most ${MAX_MONTHS} months can hold ${book}`;
        return null;
      }
      case 'remark': {
        if (!monthOk(op.month)) return 'month must be YYYY-MM';
        if (op.key !== '_report' && (!row || row.kind === 'gap')) return 'key must be a row of the report or _report';
        if (op.text != null && newMonth('remarks')) return `at most ${MAX_MONTHS} months can hold remarks`;
        return text(op.text, MAX_TEXT, 'Remark');
      }
      case 'rename':
        if (!row) return 'key must be a row of the report';
        return text(op.label, MAX_LABEL, 'Name');
      case 'add': {
        const g = rows.find(r => r.kind === 'l' && r.group === op.group && r.addable);
        if (!g) return 'lines can be added only inside a group that a subtotal or total adds up';
        if (D.layout.added.length >= MAX_ADDED) return `at most ${MAX_ADDED} lines can be added`;
        if (op.label == null) return 'Name is empty';
        return text(op.label, MAX_LABEL, 'Name');
      }
      case 'remove': {
        if (!row || !row.added) return 'only a line added on the dashboard can be removed';
        const used = ['values', 'budget'].some(b => Object.values(D[b]).some(m => m && m[op.key] != null));
        return used ? 'clear its amounts and budget first' : null;
      }
      case 'hide':
        if (!row || row.kind !== 'l') return 'key must be a line of the report';
        if (op.hidden && Object.values(D.values).some(m => m && m[op.key] != null && Math.abs(m[op.key]) >= 0.005)) return 'this line has typed amounts; clear them before hiding it';
        return null;
      case 'move': {
        if (!row || row.kind !== 'l') return 'key must be a line of the report';
        if (op.dir !== 1 && op.dir !== -1) return 'dir must be 1 or -1';
        const ks = groupKeys(rows, row.group), i = ks.indexOf(op.key);
        if (i + op.dir < 0 || i + op.dir >= ks.length) return 'a line moves only within its group';
        return null;
      }
      case 'resetMonth':
        if (!monthOk(op.month)) return 'month must be YYYY-MM';
        return D.values[mk] && Object.keys(D.values[mk]).length ? null : 'no typed amounts in that month';
      case 'undo': {
        const e = D.log.find(x => x.id === op.id);
        if (!e) return 'that change is not in the log';
        if (e.undone) return 'already undone';
        if (!['value', 'budget', 'remark', 'rename', 'hide', 'move', 'resetMonth'].includes(e.op)) return 'that change cannot be undone';
        const now = current(D, e);
        if (e.op !== 'move' && JSON.stringify(now) !== JSON.stringify(e.after)) return 'changed again since; undo the later change first';
        return null;
      }
    }
    return 'unknown op';
  }
  // The current state a log entry touched (for undo checks).
  function current(D, e) {
    if (e.op === 'value' || e.op === 'budget' || e.op === 'remark') { const b = { value: 'values', budget: 'budget', remark: 'remarks' }[e.op]; const v = D[b][e.month] && D[b][e.month][e.key]; return v == null ? null : v; }
    if (e.op === 'rename') return D.layout.renames[e.key] || null;
    if (e.op === 'hide') return D.layout.hidden.includes(e.key);
    if (e.op === 'resetMonth') return D.values[e.month] && Object.keys(D.values[e.month]).length ? D.values[e.month] : null;
    return null;
  }
  const setIn = (book, m, k, v) => { if (v == null) { if (book[m]) { delete book[m][k]; if (!Object.keys(book[m]).length) delete book[m]; } } else { (book[m] = book[m] || {})[k] = v; } };

  // Applies a valid op. meta: { now, device, id }. Returns { doc } or { error, status }.
  function applyEdit(doc, op, meta) {
    const err = validateEdit(doc, op);
    if (err) return { error: err, status: op && op.op === 'undo' && /changed again|already/.test(err) ? 409 : 400 };
    const D = structuredClone(normDoc(doc));
    const m = meta || {};
    const rows = resolveLayout(D);
    const row = rows.find(r => r.key === op.key);
    const mk = op.month != null ? bookKey(op.month, op.branch) : null;
    const entry = { id: m.id || (Date.now().toString(36) + Math.random().toString(36).slice(2, 6)), at: m.now || Date.now(), device: m.device || '', op: op.op, month: mk, key: op.key || op.group || null, label: row ? row.label : op.key === '_report' ? 'Report remark' : '' };
    const put = (b, v) => { entry.before = current(D, { op: op.op, month: mk, key: op.key }); setIn(D[b], mk, op.key, v); entry.after = v == null ? null : v; };
    switch (op.op) {
      case 'value': put('values', op.value == null ? null : r2(op.value)); break;
      case 'budget': put('budget', op.value == null ? null : r2(op.value)); break;
      case 'remark': put('remarks', op.text == null ? null : cleanText(op.text)); break;
      case 'rename': {
        entry.before = D.layout.renames[op.key] || null;
        const l = op.label == null ? null : cleanText(op.label);
        if (l == null || l === (BASE[op.key] || {}).label) delete D.layout.renames[op.key]; else D.layout.renames[op.key] = l;
        entry.after = D.layout.renames[op.key] || null;
        break;
      }
      case 'add': {
        let n = D.layout.added.length + 1, key;
        do { key = 'x-' + n++; } while (rows.some(r => r.key === key) || D.layout.added.some(a => a.key === key));
        D.layout.added.push({ key, label: cleanText(op.label), group: op.group });
        entry.key = key; entry.label = cleanText(op.label); entry.after = op.group;
        break;
      }
      case 'remove': {
        const a = D.layout.added.find(x => x.key === op.key);
        D.layout.added = D.layout.added.filter(x => x.key !== op.key);
        Object.keys(D.layout.order).forEach(g => { D.layout.order[g] = D.layout.order[g].filter(k => k !== op.key); });
        Object.values(D.remarks).forEach(mm => { delete mm[op.key]; });
        delete D.layout.renames[op.key];
        entry.before = a; entry.after = null;
        break;
      }
      case 'hide':
        entry.before = D.layout.hidden.includes(op.key);
        D.layout.hidden = D.layout.hidden.filter(k => k !== op.key);
        if (op.hidden) D.layout.hidden.push(op.key);
        entry.after = !!op.hidden;
        break;
      case 'move': {
        const ks = groupKeys(rows, row.group), i = ks.indexOf(op.key);
        [ks[i], ks[i + op.dir]] = [ks[i + op.dir], ks[i]];
        D.layout.order[row.group] = ks;
        entry.before = i; entry.after = i + op.dir; entry.dir = op.dir;
        break;
      }
      case 'resetMonth':
        entry.before = D.values[mk]; entry.after = null;
        delete D.values[mk];
        break;
      case 'undo': {
        const e = D.log.find(x => x.id === op.id);
        const back = { op: e.op, month: e.month, key: e.key };
        if (e.op === 'value' || e.op === 'budget') setIn(D[e.op === 'value' ? 'values' : 'budget'], e.month, e.key, e.before);
        else if (e.op === 'remark') setIn(D.remarks, e.month, e.key, e.before);
        else if (e.op === 'rename') { if (e.before) D.layout.renames[e.key] = e.before; else delete D.layout.renames[e.key]; }
        else if (e.op === 'hide') { D.layout.hidden = D.layout.hidden.filter(k => k !== e.key); if (e.before) D.layout.hidden.push(e.key); }
        else if (e.op === 'resetMonth') D.values[e.month] = e.before;
        else if (e.op === 'move') {
          const r2w = resolveLayout(D), rr = r2w.find(r => r.key === e.key);
          if (rr) { const ks = groupKeys(r2w, rr.group), i = ks.indexOf(e.key), j = i - e.dir; if (j >= 0 && j < ks.length) { [ks[i], ks[j]] = [ks[j], ks[i]]; D.layout.order[rr.group] = ks; } }
        }
        e.undone = true;
        Object.assign(entry, back, { label: e.label, before: e.after, after: e.before, undoOf: e.id });
        break;
      }
    }
    D.log.push(entry);
    if (D.log.length > MAX_LOG) D.log = D.log.slice(-MAX_LOG);
    D.updatedAt = entry.at;
    return { doc: D, entry };
  }
  // The document as the API sends it: the newest 50 log entries.
  const publicDoc = d => { const D = normDoc(d); return Object.assign({}, D, { log: D.log.slice(-50) }); };

  return { BRANCHES, bookKey, withProvision, splitMonth, taxOf, sharesFrom, LAYOUT, OPEX_KEYS, monDash, monLabel, build, html, sheet, headers, plan, cellValue, fmt, pct, resolveLayout, emptyDoc, normDoc, validateEdit, applyEdit, publicDoc, DOC_KEY: 'pnl_report.json' };
});
