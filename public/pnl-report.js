/* FoodHive · monthly P&L report in the operator's "JLT" layout (the user
 * asked, 8 Dec 2026: "using the format create the PNL report for foodhive",
 * then "add this P&L report to the dashboard").
 * Sections in the JLT order: Sales, Cost of Sales, Gross Margin, Payroll,
 * Controllable Expenses (Direct Operating, Marketing, Online Commissions,
 * Utilities, G&A, Repairs subtotals), Occupancy, Income before interest &
 * depreciation (EBITDA), other gains and losses, Depreciation, Net Income.
 * Lines FoodHive does not use stay in, at 0, so the format is identical.
 * Figures: the management accounts month objects (FHBooks statements shape,
 * or a flash estimate in the same shape). Gross Sales / Offers & Discounts
 * split the accounts' net revenue by each month's gross ÷ net ratio of the
 * dashboard's orders (the accounts book net revenue only).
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
  const LAYOUT = [
    { label: 'SALES', kind: 'h' },
    { label: 'Gross Sales', kind: 'l', get: (x, g) => x.revenue.total * g, note: "Net revenue × the month's gross ÷ net ratio of the dashboard's orders (ex-VAT)" },
    { label: 'Offers & Discounts', kind: 'l', get: (x, g) => x.revenue.total - x.revenue.total * g, note: 'Gross Sales − net revenue (negative)' },
    Z('Delivery charges'),
    { label: 'TOTAL NET SALES', kind: 'T', id: 'net' },
    { kind: 'gap' }, { label: 'COST OF SALES', kind: 'h' },
    L('Raw Materials', x => x.cogs.food, 'Food & beverage cost of sales'), L('Packaging', x => x.cogs.packaging), Z('Gas'), Z('Condiments'),
    L('Stock variance + / -', x => x.cogs.inventory, 'Inventory movement booked in the accounts'),
    { label: 'TOTAL COST OF SALES', kind: 'T', id: 'cos' },
    { kind: 'gap' }, { label: 'GROSS MARGIN', kind: 'F', id: 'gm', calc: ['net', '-cos'] },
    { kind: 'gap' }, { label: 'PAYROLL', kind: 'h' },
    L('Fixed Salaries', x => x.opex.payroll), Z('Variable salaries'), Z('Bonus'), Z('Friday/Holiday Wages'), Z('Staff Meal'),
    L('Employee Benefits (visa, labour card)', x => x.opex.visa),
    { label: 'TOTAL PAYROLL', kind: 'T', id: 'pay' },
    { kind: 'gap' }, { label: 'CONTROLLABLE EXPENSES', kind: 'h' },
    Z('Waste'), Z('Consumables'), Z('Kitchen Utensils'), Z('Breakage refund'), L('Uniforms', x => x.opex.uniforms), Z('Cleaning Supplies'), Z('Laboratory cost'),
    { label: 'Direct Operating Expenses', kind: 'S' },
    L('Marketing Activities', x => x.opex.marketing), Z('Menu Printing'), Z('Research'), Z('Influencer Commission'), Z('Mystery Shopper'),
    { label: 'Marketing', kind: 'S' },
    Z('Delivery Charges (D)'), L('Online Commissions and Other Related Costs (D)', x => x.opex.aggregator, "Aggregators' commission and charges as booked"),
    { label: 'Online Commissions, Logistic & Distribution Cost', kind: 'S' },
    Z('Fuel'), Z('Gaz'), L('Electricity, water & gas', x => x.opex.utilities, 'One account in the books (not split)'),
    { label: 'Utilities', kind: 'S' },
    Z('Training'), Z('Entertainment Cost'), Z('Stationary'), Z('Travel'), Z('Recruitment cost'), Z('Telecommunication (PTT & Mobile)'), L('Bank Charges', x => x.opex.bank),
    L('Computer & Internet (software)', x => x.opex.software), Z('Invitations'), Z('Tasting cost'), Z('Car Cost (Fuel, Insurance . . .)'), L('Legal and Audit fees', x => x.opex.professional),
    Z('Parking refund'), Z('Provision end of service indemnity'), Z('Delivery Charges'), L('Other Operating Taxes (government fees)', x => x.opex.govFees), L('Other Cost', x => x.opex.other),
    { label: 'General & Administrative Expenses', kind: 'S' },
    Z('Maintenance - Contracts'), L('Maintenance - Repairs', x => x.opex.repairs),
    { label: 'Repairs & Maintenance', kind: 'S' },
    { label: 'TOTAL CONTROLLABLE EXPENSES', kind: 'TS', id: 'ctl' },
    { kind: 'gap' }, { label: 'OCCUPANCY COSTS', kind: 'h' },
    L('Rent', x => x.opex.rent), Z('Rent Related Charges'), Z('Insurance'), Z('Other related taxes'),
    { label: 'TOTAL OCCUPANCY COSTS', kind: 'T', id: 'occ' },
    { kind: 'gap' }, { label: 'INCOME BEFORE INT. & DEP. (EBITDA)', kind: 'F', id: 'ebitda', calc: ['gm', '-pay', '-ctl', '-occ'] },
    { kind: 'gap' },
    Z('Profit (Loss) Rendered Services'), Z('Profit (Loss) on Exchange'), Z('Profit (Loss) Exceptional Charges'), Z('Profit (Loss) Disposal of Assets'), Z('Interest'),
    { label: 'Depreciation', kind: 'l', id: 'dep', get: x => x.depreciation },
    { kind: 'gap' }, { label: 'NET INCOME', kind: 'F', id: 'netinc', calc: ['ebitda', '-dep'] }
  ];
  // Every opex key the accounts carry must land on a line, or the totals
  // would not tie; build() checks it.
  const OPEX_KEYS = ['payroll', 'visa', 'aggregator', 'rent', 'utilities', 'repairs', 'uniforms', 'software', 'professional', 'marketing', 'govFees', 'bank', 'other'];

  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monLabel = m => `${MON[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;

  // cols: [{ month: 'YYYY-MM', data: <statements month>, est?: bool, note?: string }]
  // ratio: { 'YYYY-MM': gross ÷ net of the orders } (1 when unknown)
  // prev: optional { month, data } for the comparison column when only one
  // month is shown (the month before it in the accounts).
  function build(cols, ratio, prev) {
    const all = prev ? [prev].concat(cols) : cols.slice();
    const n = all.length;
    const val = [];
    const byId = {};
    let group = [], section = [];
    const problems = [];
    all.forEach(c => {
      const extra = Object.keys((c.data && c.data.opex) || {}).filter(k => k !== 'total' && !OPEX_KEYS.includes(k) && Math.abs(c.data.opex[k]) >= 0.005);
      if (extra.length) problems.push(`${c.month}: cost lines not in the report (${extra.join(', ')})`);
    });
    LAYOUT.forEach((r, i) => {
      const sumOf = js => all.map((_, k) => js.reduce((a, j) => a + val[j][k], 0));
      if (r.kind === 'l') { val[i] = all.map(c => (r.get ? r2(r.get(c.data, ratio && ratio[c.month] > 0 ? ratio[c.month] : 1)) : 0)); group.push(i); section.push(i); }
      else if (r.kind === 'S') { r.of = group.slice(); val[i] = sumOf(r.of); group = []; section.push(i); }
      else if (r.kind === 'h') { group = []; section = []; }
      else if (r.kind === 'T') { r.of = group.slice(); val[i] = sumOf(r.of); group = []; }
      else if (r.kind === 'TS') { r.of = section.filter(j => LAYOUT[j].kind === 'S'); val[i] = sumOf(r.of); group = []; }
      else if (r.kind === 'F') val[i] = all.map((_, k) => r.calc.reduce((a, c) => a + (c[0] === '-' ? -1 : 1) * val[byId[c.replace('-', '')]][k], 0));
      if (r.id) byId[r.id] = i;
    });
    // Ties to the accounts: net revenue, EBITDA and net result, month by month.
    all.forEach((c, k) => {
      const d = c.data;
      const gap = (a, b, what) => { if (b != null && Math.abs(a - b) > 0.1) problems.push(`${c.month}: ${what} ${a.toFixed(2)} vs accounts ${(+b).toFixed(2)}`); };
      gap(val[byId.net][k], d.revenue && d.revenue.total, 'net sales');
      gap(val[byId.ebitda][k], d.ebitda, 'EBITDA');
      gap(val[byId.netinc][k], d.net, 'net income');
    });
    const off = prev ? 1 : 0;
    const shown = cols.length;
    const rows = LAYOUT.map((r, i) => {
      if (r.kind === 'gap' || r.kind === 'h') return { label: r.label || '', kind: r.kind };
      const v = val[i].slice(off);
      const total = v.reduce((a, x) => a + x, 0);
      const last = val[i][n - 1], before = n >= 2 ? val[i][n - 2] : null;
      return { label: r.label, kind: r.kind, note: r.note || '', id: r.id, values: v, total: r2(total), change: before == null ? null : r2(last - before), changePct: before ? (last - before) / Math.abs(before) : null };
    });
    const netRow = rows[byId.net];
    return {
      cols: cols.map(c => ({ month: c.month, label: monLabel(c.month), est: !!c.est, note: c.note || '' })),
      compare: n >= 2 ? { from: monLabel(all[n - 2].month), to: monLabel(all[n - 1].month) } : null,
      rows, net: netRow.values, netTotal: netRow.total, ids: byId, problems,
      title: `FOODHIVE  ${shown === 1 ? all[n - 1].month.slice(5) + ' / ' + all[n - 1].month.slice(0, 4) : cols[0].month.slice(5) + '–' + cols[shown - 1].month.slice(5) + ' / ' + cols[shown - 1].month.slice(0, 4)}`
    };
  }

  const fmt = v => (Math.abs(v) < 0.5 ? '-' : v < 0 ? '(' + Math.round(-v).toLocaleString('en-US') + ')' : Math.round(v).toLocaleString('en-US'));
  const pct = (a, b) => (!b ? '0.0%' : a / b < 0 ? '(' + (-a / b * 100).toFixed(1) + '%)' : (a / b * 100).toFixed(1) + '%');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const multi = rep => rep.cols.length > 1;

  function headers(rep) {
    const h = [''];
    rep.cols.forEach(c => { h.push(`A ${c.label}${c.est ? ` (${c.note || 'est.'})` : ''}`, '%'); });
    if (multi(rep)) h.push(`Total ${rep.cols[0].label.slice(0, 3)}–${rep.cols[rep.cols.length - 1].label.slice(0, 3)}`, '%');
    const lastCol = rep.cols[rep.cols.length - 1];
    if (rep.compare) h.push(`${rep.compare.to.slice(0, 3)}${lastCol.note && /to /.test(lastCol.note) ? ' to date' : ''} v/s ${rep.compare.from.slice(0, 3)}`, 'Δ%');
    return h;
  }

  // HTML table (page and print).
  function html(rep) {
    const span = headers(rep).length;
    let out = `<table class="pr-table"><thead><tr>${headers(rep).map((h, i) => `<th${i ? '' : ' class="pr-l"'}>${esc(h)}</th>`).join('')}</tr></thead><tbody>`;
    rep.rows.forEach(r => {
      if (r.kind === 'gap') { out += `<tr class="pr-gap"><td colspan="${span}"></td></tr>`; return; }
      if (r.kind === 'h') { out += `<tr class="pr-h"><td colspan="${span}">${esc(r.label)}</td></tr>`; return; }
      const cls = r.kind === 'TS' ? 'T' : r.kind;
      const neg = v => (v < -0.5 && (r.kind === 'F') ? ' pr-neg' : '');
      out += `<tr class="pr-${cls}"${r.note ? ` title="${esc(r.note)}"` : ''}><td class="pr-l">${esc(r.label)}</td>`;
      r.values.forEach((v, k) => { out += `<td class="pr-n${neg(v)}">${fmt(v)}</td><td class="pr-p">${pct(v, rep.net[k])}</td>`; });
      if (multi(rep)) out += `<td class="pr-n${neg(r.total)}">${fmt(r.total)}</td><td class="pr-p">${pct(r.total, rep.netTotal)}</td>`;
      if (rep.compare) out += `<td class="pr-n">${r.change == null ? '' : fmt(r.change)}</td><td class="pr-p">${r.changePct == null ? '' : pct(r.changePct, 1)}</td>`;
      out += '</tr>';
    });
    return out + '</tbody></table>';
  }

  // Worksheet with live formulas (subtotals, totals, % of net sales,
  // comparison) and cached values, for xlsx-js-style / SheetJS.
  function sheet(rep, notes, opts) {
    const o = opts || {};
    const C = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
    const ws = {};
    const NUM = '#,##0;(#,##0);"-"', PCT = '0.0%;(0.0%);"0.0%"';
    const head = { font: { bold: true, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '1D1D1D' } }, alignment: { horizontal: 'center', vertical: 'center', wrapText: true } };
    ws.A1 = { t: 's', v: rep.title, s: { font: { bold: true, sz: 14 } } };
    ws.A2 = { t: 's', v: o.subtitle || 'Profit & Loss, AED', s: { font: { italic: true, color: { rgb: '555555' } } } };
    const H = headers(rep);
    H.forEach((h, j) => { ws[C(j) + 3] = { t: 's', v: h, s: head }; });
    const R0 = 4;
    const rowOf = i => R0 + i;
    const mCols = rep.cols.map((_, k) => 1 + 2 * k);          // amount columns
    const totCol = multi(rep) ? 1 + 2 * rep.cols.length : -1;
    const cmpCol = rep.compare ? (multi(rep) ? totCol + 2 : 1 + 2 * rep.cols.length) : -1;
    const netRow = rowOf(rep.ids.net);
    rep.rows.forEach((r, i) => {
      if (r.kind === 'gap') return;
      const rr = rowOf(i);
      const lay = LAYOUT[i];
      const strong = ['T', 'TS', 'F', 'h'].includes(r.kind), sub = r.kind === 'S';
      const fill = r.kind === 'F' ? { fill: { fgColor: { rgb: 'FDCB3C' } } } : r.kind === 'T' || r.kind === 'TS' ? { fill: { fgColor: { rgb: 'F2F4F5' } } } : {};
      const st = { font: { bold: strong || sub, italic: sub, color: { rgb: r.kind === 'h' ? '1B2A9B' : '1D1D1D' } }, ...fill };
      const grey = { ...st, font: { ...st.font, color: { rgb: '666666' } } };
      ws['A' + rr] = { t: 's', v: r.label, s: st };
      if (r.kind === 'h') return;
      const f = col => {
        if (r.kind === 'l') return null;
        if (r.kind === 'S' || r.kind === 'T' || r.kind === 'TS') return lay.of.length ? lay.of.map(j => col + rowOf(j)).join('+') : '0';
        return lay.calc.map((c, n) => (c[0] === '-' ? '-' : n ? '+' : '') + col + rowOf(rep.ids[c.replace('-', '')])).join('');
      };
      mCols.forEach((ci, k) => {
        const col = C(ci), pc = C(ci + 1), v = r.values[k], fx = f(col);
        ws[col + rr] = fx ? { t: 'n', f: fx, v, z: NUM, s: { ...st, numFmt: NUM } } : { t: 'n', v, z: NUM, s: { ...st, numFmt: NUM } };
        ws[pc + rr] = { t: 'n', f: `IF(${col}$${netRow}=0,0,${col}${rr}/${col}$${netRow})`, v: rep.net[k] ? v / rep.net[k] : 0, z: PCT, s: { ...grey, numFmt: PCT } };
      });
      if (totCol >= 0) {
        const col = C(totCol);
        ws[col + rr] = { t: 'n', f: mCols.map(ci => C(ci) + rr).join('+'), v: r.total, z: NUM, s: { ...st, numFmt: NUM } };
        ws[C(totCol + 1) + rr] = { t: 'n', f: `IF(${col}$${netRow}=0,0,${col}${rr}/${col}$${netRow})`, v: rep.netTotal ? r.total / rep.netTotal : 0, z: PCT, s: { ...grey, numFmt: PCT } };
      }
      if (cmpCol >= 0) {
        // With one month shown the earlier month is not on the sheet: values only.
        const a = mCols.length >= 2 ? C(mCols[mCols.length - 1]) : null, b = mCols.length >= 2 ? C(mCols[mCols.length - 2]) : null;
        ws[C(cmpCol) + rr] = a ? { t: 'n', f: `${a}${rr}-${b}${rr}`, v: r.change || 0, z: NUM, s: { ...st, numFmt: NUM } } : { t: 'n', v: r.change || 0, z: NUM, s: { ...st, numFmt: NUM } };
        ws[C(cmpCol + 1) + rr] = r.changePct == null ? { t: 's', v: '', s: st } : (a ? { t: 'n', f: `IF(${b}${rr}=0,"",(${a}${rr}-${b}${rr})/ABS(${b}${rr}))`, v: r.changePct, z: PCT, s: { ...st, numFmt: PCT } } : { t: 'n', v: r.changePct, z: PCT, s: { ...st, numFmt: PCT } });
      }
    });
    const last = R0 + rep.rows.length + 1;
    (notes || []).forEach((n, k) => { ws['A' + (last + k)] = { t: 's', v: n, s: { font: { italic: true, sz: 9, color: { rgb: '555555' } } } }; });
    ws['!ref'] = `A1:${C(H.length - 1)}${last + Math.max((notes || []).length, 1)}`;
    ws['!cols'] = [{ wch: 50 }].concat(H.slice(1).map((h, j) => ({ wch: j % 2 ? 8 : 14 })));
    ws['!views'] = [{ state: 'frozen', xSplit: 1, ySplit: 3 }];
    ws['!rows'] = [{ hpt: 22 }, {}, { hpt: 30 }];
    return ws;
  }

  return { LAYOUT, OPEX_KEYS, build, html, sheet, headers, monLabel, fmt, pct };
});
