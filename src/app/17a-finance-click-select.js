// ---------- click-to-select ----------
// Clicking a chart bar or slice, or a summary-table row, selects that value
// (a day, tender, category, supplier, item). The entry tables below narrow
// to it, the charts dim everything else, and a chip bar shows what is
// selected with a ✕ to clear it. Tiles keep showing the whole range, like
// the date filter says. Selections are per page and kept until cleared.
FE.sel = { acctsales: {}, procsales: {} };
const FE_SEL_LABEL = { day: 'Day', tender: 'Tender', category: 'Category', supplier: 'Supplier', item: 'Item' };
function feSelect(page, key, val) {
  const s = FE.sel[page];
  if (val == null || s[key] === val) delete s[key]; else s[key] = val;
  const tab = FE_SEL_TAB[page] && FE_SEL_TAB[page][key];
  if (tab && s[key] != null) FE.tab[page === 'acctsales' ? 'acct' : 'proc'] = tab;
  render();
}
function feChips(page) {
  const el = $('#fe-sel-' + page);
  if (!el) return;
  const s = FE.sel[page];
  const keys = Object.keys(s);
  el.hidden = !keys.length;
  el.innerHTML = keys.length ? `<span class="fe-sel-h">Showing only:</span>${keys.map(k => `<button type="button" class="fe-chip" data-k="${k}" title="Clear this selection">${esc(FE_SEL_LABEL[k] || k)}: <b>${esc(k === 'day' ? shortDay(s[k]) : s[k])}</b> <span aria-hidden="true">✕</span></button>`).join('')}<button type="button" class="fe-chip ghost" data-k="*">Clear all</button>` : '';
  $$('.fe-chip', el).forEach(b => { b.onclick = () => { if (b.dataset.k === '*') FE.sel[page] = {}; else delete FE.sel[page][b.dataset.k]; render(); }; });
}
// Make a chart select on click; keys[i] is the value of point i.
function feClickChart(id, keys, page, selKey) {
  const ch = charts[id];
  if (!ch) return;
  const cur = FE.sel[page][selKey];
  // Redraw after Chart.js has finished handling the click: render() destroys
  // this chart, and doing it inside the handler threw inside Chart.js.
  ch.options.onClick = (e, els) => { if (els.length) { const k = keys[els[0].index]; setTimeout(() => feSelect(page, selKey, k), 0); } };
  ch.options.onHover = (e, els) => { const t = e.native && e.native.target; if (t) t.style.cursor = els.length ? 'pointer' : 'default'; };
  if (cur != null) {
    ch.data.datasets.forEach(ds => {
      if (ds.type === 'line') return;
      const base = Array.isArray(ds.backgroundColor) ? ds.backgroundColor : keys.map(() => ds.backgroundColor);
      ds.backgroundColor = base.map((c, i) => (keys[i] === cur ? c : '#e3e3e3'));
    });
  }
  ch.update('none');
}
// Drill-down tables in the shared KPI modal.
function feTable(head, rows, { total, onRow } = {}) {
  const th = head.map(h => `<th${h.num ? ' class="num"' : ''}>${esc(h.label)}</th>`).join('');
  const td = (h, r) => `<td${h.num ? ' class="num"' : ''}>${h.html ? h.html(r) : esc(h.val(r) == null ? '' : h.val(r))}</td>`;
  return `<table class="fe-table fe-drill"><thead><tr>${th}</tr></thead><tbody>${
    rows.length ? rows.map((r, i) => `<tr data-i="${i}"${onRow ? ' class="fe-click"' : ''}>${head.map(h => td(h, r)).join('')}</tr>`).join('') : `<tr><td colspan="${head.length}" class="fe-empty">Nothing to show.</td></tr>`
  }${total ? `<tr class="fe-total">${head.map(h => td(h, total)).join('')}</tr>` : ''}</tbody></table>`;
}
function feModal(title, subtitle, html, onRow, rows) {
  openKpiModal(title, subtitle);
  const body = $('#kpiModalBody');
  body.innerHTML = html;
  if (onRow) $$('tr.fe-click', body).forEach(tr => { tr.onclick = () => onRow(rows[+tr.dataset.i]); });
}
const feVar = v => `<span class="${v < -0.5 ? 'fe-bad' : v > 0.5 ? 'fe-warn' : 'fe-ok'}">${(v > 0 ? '+' : '') + feAmt(v)}</span>`;

// Orders behind one system figure (day, branch, tender).
function feDrillOrders(date, location, tender) {
  const O = S.orders.filter(o => !o.cancelled && FHEntries.reconDay(o, dkey, FHEntries.tillDay) === date && o.location === location && FHEntries.tenderOf(o) === tender)
    .sort((a, b) => a.receivedAt - b.receivedAt);
  const tot = { t: 'Total', paid: sum(O, FHEntries.paidOf), receiptTotal: sum(O, o => o.receiptTotal), discount: sum(O, o => o.discount) };
  feModal(`${tender} orders · ${location} · ${shortDay(date)}`, `${O.length} orders make up the system figure (customer-paid = receipt − discount, VAT-inclusive; cancelled orders excluded).`,
    feTable([
      { label: 'Time', val: o => o.t || fmtDubaiTs(o.receivedAt).slice(11, 16) },
      { label: 'Order', val: o => o.id || '' },
      { label: 'Brand', val: o => o.brand || '' },
      { label: 'Channel', val: o => o.channel || '' },
      { label: 'Payment', val: o => o.payment || '' },
      { label: 'Receipt', num: true, val: o => feAmt(o.receiptTotal) },
      { label: 'Discount', num: true, val: o => feAmt(o.discount) },
      { label: 'Paid', num: true, val: o => feAmt(o.paid != null ? o.paid : FHEntries.paidOf(o)) }
    ], O, { total: tot }));
}
function feDrillRecon(lines, title, subtitle) {
  const rows = lines.slice().sort((a, b) => Math.abs(b.variance) - Math.abs(a.variance) || a.date.localeCompare(b.date));
  feModal(title, subtitle + ' Click a line to see its orders.', feTable([
    { label: 'Date', val: l => l.date }, { label: 'Branch', val: l => l.location }, { label: 'Tender', val: l => l.tender },
    { label: 'Declared', num: true, val: l => feAmt(l.declared) }, { label: 'System', num: true, val: l => feAmt(l.system) }, { label: 'Status', val: l => l.status || '' },
    { label: 'Variance', num: true, html: l => (l.t ? `<b>${feVar(l.variance)}</b>` : feVar(l.variance)) }, { label: 'Note', val: l => (l.notes || []).join('; ') }
  ], rows, { total: { t: 1, date: 'Total', location: '', tender: '', declared: sum(rows, l => l.declared), system: sum(rows, l => l.system), variance: sum(rows, l => l.variance) }, onRow: l => feDrillOrders(l.date, l.location, l.tender) }), null);
  $$('#kpiModalBody tr.fe-click').forEach(tr => { tr.onclick = () => { const l = rows[+tr.dataset.i]; feDrillOrders(l.date, l.location, l.tender); }; });
}
// Till counts: expected till (opening float + cash sales) against the count.
function feDrillTills(tills) {
  const rows = tills.filter(t => t.variance != null).sort((a, b) => Math.abs(b.variance) - Math.abs(a.variance) || a.date.localeCompare(b.date));
  feModal('Till count', 'Counted till against opening float + cash sales. Positive = over, negative = short.', feTable([
    { label: 'Date', val: t => t.date }, { label: 'Branch', val: t => t.location }, { label: 'Opening float', num: true, val: t => feAmt(t.opening) },
    { label: 'Cash sales', num: true, val: t => feAmt(t.cashSales) }, { label: 'Expected', num: true, val: t => feAmt(t.expected) },
    { label: 'Counted', num: true, val: t => feAmt(t.closing) }, { label: 'Variance', num: true, html: t => feVar(t.variance) }, { label: 'Status', val: t => t.status }
  ], rows, { total: { t: 1, date: 'Total', location: '', opening: '', cashSales: '', expected: '', closing: '', variance: sum(rows, t => t.variance), status: '' } }));
}
// Orders cancelled after payment (own channels): check each for a refund.
function feRenderRefunds(list, total) {
  const el = $('#fe-refunds');
  if (!el) return;
  if (!list.length) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.innerHTML = `<div class="fe-refunds-head"><b>Cancelled after payment</b> <span class="muted">${list.reduce((s, c) => s + c.n, 0)} orders, ${money(total)} paid on orders now cancelled. Check each one was refunded.</span></div>`
    + `<div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Date</th><th scope="col">Branch</th><th scope="col">Tender</th><th scope="col" class="num">Orders</th><th scope="col" class="num">Paid (AED)</th></tr></thead><tbody>`
    + list.map(c => `<tr><td>${esc(shortDay(c.date))}</td><td>${esc(c.location)}</td><td>${esc(c.tender)}</td><td class="num">${c.n}</td><td class="num">${feAmt(c.amount)}</td></tr>`).join('')
    + `</tbody></table></div>`;
}
function feDrillUnreconciled(f) {
  const done = new Set(f.recon.lines.filter(l => !l.undeclared).map(l => l.date + '|' + l.location));
  const by = new Map();
  f.orders.filter(o => !o.cancelled).forEach(o => {
    const k = dkey(o.receivedAt) + '|' + o.location;
    if (done.has(k)) return;
    const g = by.get(k) || { date: dkey(o.receivedAt), location: o.location, orders: 0, paid: 0 };
    g.orders++; g.paid += FHEntries.paidOf(o); by.set(k, g);
  });
  const rows = [...by.values()].sort((a, b) => a.date.localeCompare(b.date));
  feModal('Branch-days not reconciled', `${rows.length} branch-day${rows.length === 1 ? '' : 's'} traded with nothing declared. Click one to declare it.`, feTable([
    { label: 'Date', val: r => r.date }, { label: 'Branch', val: r => r.location }, { label: 'Orders', num: true, val: r => r.orders }, { label: 'Customer-paid', num: true, val: r => feAmt(r.paid) }
  ], rows), r => feOpenForm('acct', 'recon', null, { date: r.date, location: r.location }), rows);
}
// One row per aggregator, branch and contract payout period
// (FHCommission.payoutDue), with its status. onlyOverdue: recorded periods
// more than PAYOUT_GRACE_DAYS past their due date that no payout covers.
// Bank settlements (Finance workbooks), Motor City: each EIB credit with the
// period it paid, the workbook's expected net against what arrived, the
// accrued period still to be paid, and cancellation claims to raise. Runs
// whose period touches the date range; Branch = Jaddaf alone hides it.
function feRenderSettlements(f) {
  const panel = $('#fe-settle-panel'), el = $('#fe-settle');
  if (!panel || !el) return;
  const st = fbDoc('settlements');
  const locs = feKitchens();
  panel.hidden = !st || !locs.includes(FHBooks.SETTLED_LOCATION);
  if (panel.hidden) return;
  const sel = FE.sel.acctsales || {};
  const d = x => (x ? shortDay(x) : '–');
  const rows = [];
  FHBooks.PLATFORMS.forEach(p => {
    const ch = FHBooks.CHANNEL[p];
    if (sel.tender && sel.tender !== ch) return;
    FHBooks.runsOf(st, p).filter(r => r.to >= f.from && r.from <= f.to).forEach(r => rows.push({ p, ch, r }));
  });
  rows.sort((a, b) => a.r.from.localeCompare(b.r.from) || a.p.localeCompare(b.p));
  const flag = (exp, rec) => {
    if (!exp) return '';
    const g = (rec - exp) / exp;
    return Math.abs(g) <= 0.05 ? '<span class="fe-badge ok">within 5%</span>' : `<span class="fe-badge ${g < 0 ? 'bad' : 'blue'}">${g > 0 ? '+' : ''}${pc(g, 1)}</span>`;
  };
  const T = k => sum(rows, x => x.r[k]);
  const accr = FHBooks.PLATFORMS.filter(p => !sel.tender || sel.tender === FHBooks.CHANNEL[p]).map(p => ({ p, a: st.platforms[p] && st.platforms[p].accrued }))
    // a period due over 14 days ago is no longer "not yet paid": it is paid (payouts above) or overdue (receivables)
    .filter(x => x.a && x.a.sales && !((x.a.due || x.a.to) && addDays(x.a.due || x.a.to, 14) < feToday()));
  // One row per credit: the contract's expected figure against what the bank
  // received. A credit can pay more than one period (the workbook notes Talabat's
  // 10-26 Nov credit); it counts as the payout for its own period in the receivables.
  const dash = '–';
  const lastSettled = Object.values(FHBooks.coveredTo(st)).sort().slice(-1)[0];
  el.innerHTML = `<thead><tr><th scope="col">Platform</th><th scope="col">Period</th><th scope="col">Paid on</th><th scope="col" class="num">Orders</th><th scope="col" class="num" title="Receipt less discount, incl. VAT, for the period's orders">Sales</th><th scope="col" class="num" title="What the contract says should be paid">Expected</th><th scope="col" class="num">Received</th><th scope="col" class="num">Difference</th></tr></thead><tbody>${
    rows.length ? rows.map(({ p, r }) => `<tr><td><b>${esc(p)}</b></td><td>${esc(r.label)}</td><td>${d(r.credit)}</td><td class="num">${cnt(r.orders)}</td><td class="num">${feAmt(r.sales)}</td><td class="num">${feAmt(r.expected)}</td><td class="num">${feAmt(r.received)}</td><td class="num">${feVar(r.received - r.expected)} ${flag(r.expected, r.received)}</td></tr>`).join('')
      + `<tr class="fe-total"><td>Total</td><td></td><td></td><td class="num">${cnt(T('orders'))}</td><td class="num">${feAmt(T('sales'))}</td><td class="num">${feAmt(T('expected'))}</td><td class="num">${feAmt(T('received'))}</td><td class="num">${feVar(T('received') - T('expected'))}</td></tr>`
      : `<tr><td colspan="8" class="fe-empty">No bank settlement covers these dates. The latest is settled to ${lastSettled ? `${shortDay(lastSettled)} ${lastSettled.slice(0, 4)}` : dash}.</td></tr>`
  }</tbody>`;
  const aw = $('#fe-accrued-wrap'), at = $('#fe-accrued');
  if (aw) aw.hidden = !accr.length;
  if (at) at.innerHTML = accr.length ? `<thead><tr><th scope="col">Platform</th><th scope="col">Period</th><th scope="col" class="num">Sales</th><th scope="col" class="num">Expected</th><th scope="col">Due</th></tr></thead><tbody>${
    accr.map(x => `<tr><td><b>${esc(x.p)}</b></td><td>${d(x.a.from)} – ${d(x.a.to)}</td><td class="num">${feAmt(x.a.sales)}</td><td class="num">${feAmt(x.a.expected)}</td><td>${x.a.due ? d(x.a.due) : dash}</td></tr>`).join('')
  }</tbody>` : '';
  const sn = $('#fe-settle-note');
  if (sn) sn.hidden = !rows.length && !accr.length;
  const cl = $('#fe-claims');
  const cn = st.cancels || {};
  const claims = (cn.claims || []).filter(c => c.claim > 0 && (!sel.tender || sel.tender === FHBooks.CHANNEL[c.platform]));
  if (cl) cl.innerHTML = claims.length ? `<div class="fe-claims"><b>Claims to raise</b> <span class="muted small">(commission and fees charged on cancelled orders, listed in the workbook as owed back)</span>: ${cn.claimTotal != null && !sel.tender ? `${feAmt(cn.claimTotal)} in all; ` : ''}${feAmt(sum(claims, c => c.claim))} itemised on ${cnt(claims.length)} order${claims.length === 1 ? '' : 's'}${cn.claimTotal != null && !sel.tender && cn.claimTotal - sum(claims, c => c.claim) > 0.5 ? ', the rest on later register lines in the workbook' : ''}
    <table class="fe-table"><thead><tr><th scope="col">Platform</th><th scope="col">Brand</th><th scope="col">Order</th><th scope="col">Date</th><th scope="col">Type</th><th scope="col">Cancelled by</th><th scope="col" class="num">Order value</th><th scope="col" class="num">Claim</th><th scope="col">Status</th></tr></thead><tbody>${claims.map(c => `<tr><td>${esc(c.platform)}</td><td>${esc(c.brand)}</td><td>${esc(c.order)}</td><td>${d(c.date)}</td><td>${esc(c.type)}</td><td>${esc(c.fault)}</td><td class="num">${feAmt(c.value)}</td><td class="num">${feAmt(c.claim)}</td><td class="small">${esc(c.status)}</td></tr>`).join('')}</tbody></table></div>` : '';
}
// The channel picked in Aggregator Receivables: its payouts received (Payouts
// tab) and its orders with the payout each is expected to bring (Orders tab),
// for the page's date range and branch. Totals match the table above it.
const FE_SRC_LABEL = { bank: 'Bank settlement', portal: 'Partner portal', email: 'Email', zoho: 'Zoho', typed: 'Typed' };
function feChannelTx(f, ch, expectedFor, periods, c) {
  const host = $('#fe-chan-tx');
  if (!host) return;
  if (!ch) { host.style.display = 'none'; host.innerHTML = ''; return; }
  host.style.display = '';
  const tab = FE.chanTab === 'orders' ? 'orders' : 'payouts';
  const tabs = [['payouts', 'Payouts received'], ['orders', 'Orders & expected payouts']]
    .map(([k, l]) => `<button type="button" class="fe-subtab${tab === k ? ' on' : ''}" role="tab" aria-selected="${tab === k}" data-t="${k}">${esc(l)}</button>`).join('');
  let body, foot = '', csv = null;
  if (tab === 'payouts') {
    const P = f.pays.filter(p => p.channel === ch && p.periodTo >= f.from && p.periodTo <= f.to)
      .sort((a, b) => String(b.receivedOn || b.periodTo).localeCompare(String(a.receivedOn || a.periodTo)));
    const statusOf = p => { const q = periods.find(x => x.channel === ch && x.location === p.location && x.from === p.periodFrom && x.to === p.periodTo); return q ? q.status : ''; };
    body = feTable([
      { label: 'Paid on', val: p => shortDay(p.receivedOn || p.periodTo) },
      { label: 'Period', val: p => `${shortDay(p.periodFrom)} – ${shortDay(p.periodTo)}` },
      { label: 'Branch', val: p => p.location },
      { label: 'Source', val: p => FE_SRC_LABEL[p.source] || 'Typed' },
      { label: 'Expected for period', num: true, val: p => feAmt(expectedFor(p)) },
      { label: 'Received', num: true, val: p => feAmt(p.received || 0) },
      { label: 'Difference', num: true, html: p => feVar(expectedFor(p) - (p.received || 0)) },
      { label: 'Status', val: statusOf }
    ], P);
    const rec = sum(P, p => p.received || 0), exp = sum(P, p => expectedFor(p));
    foot = `Received ${feAmt(rec)} · expected for these periods ${feAmt(exp)} · difference ${feAmt(exp - rec)}. Payouts whose period ends in the range are listed.`;
    csv = () => feCsvDownload(`FoodHive-${ch.replace(/\W+/g, '-')}-payouts.csv`, ['Paid on', 'Period from', 'Period to', 'Branch', 'Source', 'Expected for period', 'Received', 'Status'],
      P.map(p => [p.receivedOn || p.periodTo, p.periodFrom, p.periodTo, p.location, FE_SRC_LABEL[p.source] || 'Typed', expectedFor(p).toFixed(2), (p.received || 0).toFixed(2), statusOf(p)]));
  } else {
    const ctx = fePayoutCtx(f);
    const O = feOrders().filter(o => !o.cancelled && o.channel === ch).sort((a, b) => a.receivedAt - b.receivedAt);
    const exp = o => FHEntries.expectedPayout(o, feCostFor);
    const stat = o => { const r = feOrderPayout(o, f, ctx); return r ? r.status : ''; };
    body = feTable([
      { label: 'Date', val: o => shortDay(dkey(o.receivedAt)) },
      { label: 'Time', val: o => fmtDubaiTs(o.receivedAt).slice(11, 16) },
      { label: 'Order', val: o => o.id || '' },
      { label: 'Brand', val: o => o.brand || '' },
      { label: 'Branch', val: o => o.location || '' },
      { label: 'Receipt (incl. VAT)', num: true, val: o => feAmt(o.receiptTotal) },
      { label: 'Discount', num: true, val: o => feAmt(o.discount) },
      { label: 'Platform cost', num: true, val: o => feAmt(feCostFor(o)) },
      { label: 'Expected payout', num: true, val: o => feAmt(exp(o)) },
      { label: 'Payout status', val: stat }
    ], O.slice(0, 500));
    const total = sum(O, exp);
    const gap = c && c.expectedAll != null ? total - c.expectedAll : 0;
    foot = `${O.length} orders · expected payout ${feAmt(total)}` + (O.length > 500 ? ` · first 500 shown, the CSV has all ${O.length}` : '')
      + (Math.abs(gap) > 0.5 ? ` <span class="fe-warn">Differs from the table's Expected Amount ${feAmt(c.expectedAll)} by ${feAmt(gap)}.</span>` : ' · equals the table\'s Expected Amount.');
    csv = () => feCsvDownload(`FoodHive-${ch.replace(/\W+/g, '-')}-orders.csv`, ['Date', 'Time', 'Order', 'Brand', 'Branch', 'Receipt (incl. VAT)', 'Discount', 'Platform cost', 'Expected payout', 'Payout status'],
      O.map(o => [shortDay(dkey(o.receivedAt)), fmtDubaiTs(o.receivedAt).slice(11, 16), o.id || '', o.brand || '', o.location || '', (o.receiptTotal || 0).toFixed(2), (o.discount || 0).toFixed(2), feCostFor(o).toFixed(2), exp(o).toFixed(2), stat(o)]));
  }
  host.innerHTML = `<div class="ph">${esc(ch)} transactions <span class="muted small">(${hrDate(f.from)} – ${hrDate(f.to)}, the branch and filters on this page)</span></div>`
    + `<div class="pb"><div class="fe-subtabs" role="tablist">${tabs}<button type="button" class="fe-subtab" id="fe-chan-csv">⤓ CSV</button></div>`
    + `<div class="tbl-wrap">${body}</div><div class="small muted fe-recv-note">${foot}</div></div>`;
  $$('.fe-subtab[data-t]', host).forEach(b => { b.onclick = () => { FE.chanTab = b.dataset.t; render(); }; });
  const btn = $('#fe-chan-csv', host);
  if (btn && csv) btn.onclick = csv;
}

// Payout status of one aggregator order (the rule the drill-down, the periods
// table and the channel's Orders tab all use). ctx comes from fePayoutCtx(f).
// Returns null for a channel with no payout schedule.
function fePayoutCtx(f) {
  const known = new Map();
  f.pays.forEach(p => { const k = p.channel + '|' + p.location, d = String(p.receivedOn || p.periodTo || ''); if (d > (known.get(k) || '')) known.set(k, d); });
  return { known, today: feToday() };
}
function feOrderPayout(o, f, ctx) {
  const d = dkey(o.receivedAt);
  const due = FHCommission.payoutDue(o.channel, d);
  if (!due) return null;
  const kn = ctx.known.get(o.channel + '|' + o.location) || '';
  const today = ctx.today;
  const covered = f.pays.some(p => p.channel === o.channel && p.location === o.location && d >= p.periodFrom && d <= p.periodTo);
  const paid = covered || (kn && d <= kn && f.pays.some(p => p.fifo && p.channel === o.channel && p.location === o.location && String(p.periodTo) >= d));
  let status;
  if (paid) status = 'Payout recorded';
  else if (due.contracted === false) status = 'Expected';
  else if (due.dueOn > today) status = 'Not yet due';
  else if (!kn || d > kn) status = 'Due, not recorded';
  else status = addDays(due.dueOn, FHEntries.PAYOUT_GRACE_DAYS) < (kn < today ? kn : today) ? 'Overdue' : 'Due';
  return { d, due, status };
}
function feDrillReceivables(f, onlyOverdue) {
  const ctx = fePayoutCtx(f);
  const by = new Map();
  f.orders.filter(o => !o.cancelled && FHEntries.AGGREGATORS.includes(o.channel)).forEach(o => {
    const d = dkey(o.receivedAt);
    if ((f.from && d < f.from) || (f.to && d > f.to)) return;
    const r = feOrderPayout(o, f, ctx);
    if (!r) return;
    const { due, status } = r;
    if (onlyOverdue && status !== 'Overdue') return;
    const k = [o.channel, o.location, due.periodFrom].join('|');
    const g = by.get(k) || { channel: o.channel, location: o.location, from: due.periodFrom, to: due.periodEnd, dueOn: due.dueOn, orders: 0, expected: 0, statuses: new Map() };
    const e = FHEntries.expectedPayout(o, feCostFor);
    g.orders++; g.expected += e; g.statuses.set(status, (g.statuses.get(status) || 0) + e);
    by.set(k, g);
  });
  const rows = [...by.values()].map(g => Object.assign(g, { status: [...g.statuses.entries()].sort((a, b) => b[1] - a[1])[0][0] }))
    .sort((a, b) => b.dueOn.localeCompare(a.dueOn) || a.channel.localeCompare(b.channel));
  const T = FHCommission.PAYOUT_TERMS;
  feModal(onlyOverdue ? 'Overdue payouts' : 'Aggregator payouts by contract period', (onlyOverdue ? `Recorded sales more than ${FHEntries.PAYOUT_GRACE_DAYS} days past their contract payout date with no payout entered. ` : 'Each aggregator\'s payout periods for the range, with the date the contract says they are paid. ') + 'Talabat and Keeta are weekly, assumed (their agreements do not state it). Click a row to record its payout.', feTable([
    { label: 'Aggregator', val: r => r.channel }, { label: 'Branch', val: r => r.location }, { label: 'Period', val: r => (r.from ? `${shortDay(r.from)} – ${shortDay(r.to)}` : '') },
    { label: 'Due on', val: r => (r.dueOn ? shortDay(r.dueOn) + (T[r.channel] && T[r.channel].contracted === false ? ' (expected)' : '') : '') }, { label: 'Orders', num: true, val: r => r.orders },
    { label: 'Expected payout', num: true, val: r => feAmt(r.expected) }, { label: 'Status', val: r => r.status }
  ], rows, { total: { channel: 'Total', location: '', from: '', to: '', dueOn: '', orders: sum(rows, r => r.orders), expected: sum(rows, r => r.expected), status: '' } }),
  r => feOpenForm('acct', 'payouts', null, { channel: r.channel, location: r.location, periodFrom: r.from, periodTo: r.to, receivedOn: feToday() }), rows);
}
function feDrillProfit(f) {
  const lines = [{ k: 'Net Sales (orders, ex-VAT)', v: f.net }, { k: '− Aggregator commission (contract rates)', v: -f.platform.commission }, ...(f.platform.subsidy ? [{ k: '− Keeta delivery subsidy (AED 4 / order ≥ AED 25)', v: -f.platform.subsidy }] : []), ...(f.platform.marketing ? [{ k: '− Careem marketing commitment (4%)', v: -f.platform.marketing }] : []), ...(f.platform.above ? [{ k: '− Above contract (bank settlements: platform marketing, ads, adjustments)', v: -f.platform.above }] : []), ...(f.platform.card ? [{ k: '− Card acquiring fees (own channels)', v: -f.platform.card }] : []), ...(f.platform.adjust ? [{ k: '− One-off platform deductions', v: -f.platform.adjust }] : []), ...(f.platform.fixedTotal ? [{ k: '− Fixed platform fees (Deliveroo, Talabat)', v: -f.platform.fixedTotal }] : []), ...(() => { const P = f.platform, rest = (P.total || 0) - ['commission', 'subsidy', 'marketing', 'above', 'card', 'adjust', 'fixedTotal'].reduce((x, k) => x + (P[k] || 0), 0); return Math.abs(rest) >= 0.5 ? [{ k: '− Other platform charges (cancellation fees, estimates after the last settlement)', v: -rest }] : []; })(), { k: '− Food & beverage COGS (' + f.cg.basis + ' basis)', v: -f.cg.foodCogs }, { k: '− Packaging', v: -f.cg.packaging }]
    .concat(Object.entries(f.byCat).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ k: '− ' + k + (k === 'Salaries & Staff' && f.payrollTotal ? ' (incl. monthly payroll ' + money(f.payrollTotal) + ')' : ''), v: -v, cat: k })));
  feModal('Operating Profit', 'How the figure is built for the range. Click an expense line to narrow the expense table to it.', feTable([
    { label: 'Line', val: r => r.k }, { label: 'AED', num: true, html: r => (r.t ? `<b>${feAmt(r.v)}</b>` : feAmt(r.v)) }, { label: '% of Net Sales', num: true, val: r => (f.net ? pc(r.v / f.net, 1) : '–') }
  ], lines, { total: { t: 1, k: '= Operating Profit', v: f.opProfit } }), r => { if (r.cat) { $('#kpiModal').hidden = true; FE.sel.acctsales.category = r.cat; render(); feScroll('fe-sec-acct-expenses')(); } }, lines);
}
function feDrillCogs(f) {
  const rows = f.cg.detail.filter(r => r.bought || r.counted || r.basis === 'estimate');
  const isCost = r => !FHEntries.notCogs(r.category);
  const target = pc(FE.settings.foodCostTarget, 0);
  const tot = (cats) => ({ location: 'Total', category: cats, bought: sum(rows.filter(isCost), r => r.bought), open: sum(rows.filter(isCost), r => r.open), close: sum(rows.filter(isCost), r => r.close), used: sum(rows.filter(isCost), r => r.used), basis: '' });
  feModal('Cost of goods: how it is built', 'Per branch and category. A category counted at the end of a full month and of the month before uses opening + purchases − closing; otherwise its purchases count as used. COGS is food & beverage; packaging is shown on its own; cleaning is not a cost of goods. Click a row to narrow the tables to that category.', feTable([
    { label: 'Branch', val: r => r.location }, { label: 'Category', val: r => r.category },
    { label: 'Opening stock', num: true, val: r => (r.counted ? feAmt(r.open) : '–') }, { label: '+ Purchases', num: true, val: r => (r.basis === 'estimate' ? '–' : feAmt(r.bought)) },
    { label: '− Closing stock', num: true, val: r => (r.counted ? feAmt(r.close) : '–') }, { label: '= Used', num: true, html: r => (r.basis === 'not in COGS' ? `<span class="muted">${feAmt(r.used)}</span>` : `<b>${feAmt(r.used)}</b>`) },
    { label: 'Basis', val: r => (r.basis === 'estimate' ? `estimate: ${target} of Net Sales (${uniq(r.estMonths || []).join(', ')}, no food purchases entered)` : r.basis) + (r.allocated ? '; the range\'s share of the month (by sales)' : '') }
  ], rows, { total: tot('food, beverage & packaging') }) + `<p class="muted small">COGS (food &amp; beverage) ${feAmt(f.cg.foodCogs)}${f.cg.estimated ? ` (of which ${feAmt(f.cg.estimated)} estimated)` : ''} · Packaging used ${feAmt(f.cg.packaging)} · Target food cost ${pc(FE.settings.foodCostTarget, 1)}.</p>`, r => { if (r.basis === 'estimate') return; $('#kpiModal').hidden = true; feSelect('procsales', 'category', r.category); }, rows);
}
function feDrillStock(f) {
  const m = f.cg.closingMonth;
  const prev = m ? FHEntries.addMonths(m, -1) : null;
  // Typed rows plus uploaded counts, as the Closing Stock tile reads them.
  const val = (mm, loc, cat) => { const d = FE.docs.proc[mm]; const r = feStockWithInventory(mm, (d && d.stock) || []).find(s => s.location === loc && s.category === cat); return r ? r.closingValue : null; };
  const rows = [];
  if (m) f.kitchenList.forEach(loc => FHEntries.PURCHASE_CATS.forEach(cat => { const c = val(m, loc, cat), o = val(prev, loc, cat); if (c != null || o != null) rows.push({ loc, cat, o, c, ch: c != null && o != null ? c - o : null }); }));
  feModal(m ? `Stock count · ${m}` : 'Stock count', m ? `Closing count for ${m} against ${prev}. Click a category to narrow the tables to it.` : 'No month-end count entered for the range.', feTable([
    { label: 'Branch', val: r => r.loc }, { label: 'Category', val: r => r.cat }, { label: prev ? 'Count ' + prev : 'Before', num: true, val: r => (r.o == null ? '–' : feAmt(r.o)) },
    { label: m ? 'Count ' + m : 'Count', num: true, val: r => (r.c == null ? '–' : feAmt(r.c)) }, { label: 'Change', num: true, html: r => (r.ch == null ? '–' : feVar(r.ch)) }
  ], rows), r => { $('#kpiModal').hidden = true; feSelect('procsales', 'category', r.cat); }, rows);
}
function feDrillPrices(f) {
  const rows = f.prices.filter(p => Math.abs(p.change) >= 0.005);
  feModal('Price changes', `Per supplier and item: the latest unit cost in the range against the price at its start (the last buy before the range, or the first buy in it). More than ${Math.round(FHEntries.PRICE_RISE * 100)}% up is flagged. Click an item to see its purchases.`, feTable([
    { label: 'Item', val: p => p.item + ' /' + p.unit }, { label: 'Supplier', val: p => p.supplier }, { label: 'Before', num: true, val: p => feAmt(p.prevCost) }, { label: 'On', val: p => p.prevDate },
    { label: 'Latest', num: true, val: p => feAmt(p.lastCost) }, { label: 'On', val: p => p.lastDate }, { label: 'Change', num: true, html: p => (p.pack ? `<span class="fe-warn" title="${esc((p.change > 0 ? '+' : '') + pc(p.change, 1))}">check pack size</span>` : `<span class="${p.change > FHEntries.PRICE_RISE ? 'fe-bad' : p.change < 0 ? 'fe-ok' : ''}">${(p.change > 0 ? '+' : '') + pc(p.change, 1)}</span>`) }
  ], rows), p => { $('#kpiModal').hidden = true; feSelect('procsales', 'item', p.item); feScroll('fe-sec-proc-purchases')(); }, rows);
}
function feDrillPayroll(f) {
  const rows = f.payroll.slice().sort((a, b) => a.month.localeCompare(b.month) || a.location.localeCompare(b.location));
  feModal('Payroll', 'Monthly payroll × days of the month in the range (up to today) ÷ days in the month × the kitchen\'s share of that month\'s Net Sales. A month with Salaries & Staff entries uses those instead. Change it under ⚙ Targets & payroll.', feTable([
    { label: 'Month', val: r => r.month }, { label: 'Branch', val: r => r.location }, { label: 'Monthly payroll', num: true, val: r => (r.t ? '' : feAmt(r.monthly)) }, { label: 'From', val: r => (r.t ? '' : FE.settings.payrollActual && FE.settings.payrollActual[r.month] != null ? 'HR salary sheet (paid)' : 'Targets & payroll') },
    { label: 'Days', num: true, val: r => (r.t ? '' : `${r.days} / ${r.dim}`) }, { label: 'Sales share', num: true, val: r => (r.t ? '' : pc(r.share, 1)) }, { label: 'Cost', num: true, html: r => `<b>${feAmt(r.amount)}</b>` }
  ], rows, { total: { t: 1, month: 'Total', location: '', amount: sum(rows, r => r.amount) } }));
}
// Entry tables sit in tabs, one section at a time (FE.tab per book).
FE.tab = { acct: 'recon', proc: 'purchases' };
function feTab(book, section, scroll) {
  FE.tab[book] = section;
  feShowTab(book);
  if (scroll) feScroll(`fe-entries-${book}`)();
}
// Report tabs after the entry tabs (Procurement & Sales): not entry sections.
const FE_EXTRA_TABS = { proc: { suppliers: 'Suppliers by Location' } };
// Entry sections shown on their own page rather than as a tab (Expenses & Budget).
const FE_TAB_OFF = { acct: ['expenses'], proc: ['stock'] };
// Procurement sections that live on their own page (restructure part 3).
const FE_SEC_PAGE = { stock: 'inventory', inventory: 'inventory', pos: 'procpos', payables: 'payables' };
const feTabSecs = book => Object.keys(FHEntries.SECTIONS[book]).filter(s => !(FE_TAB_OFF[book] || []).includes(s));
function feShowTab(book) {
  if ((FE_TAB_OFF[book] || []).includes(FE.tab[book])) FE.tab[book] = feTabSecs(book)[0];
  const secs = feTabSecs(book).concat(Object.keys(FE_EXTRA_TABS[book] || {}));
  secs.forEach(s => { const el = $(`#fe-sec-${book}-${s}`); if (el) el.hidden = s !== FE.tab[book]; });
  $$(`#fe-tabs-${book} .fe-tab`).forEach(b => { const on = b.dataset.s === FE.tab[book]; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
}
function feTabs(book, counts) {
  const el = $(`#fe-tabs-${book}`);
  if (!el) return;
  el.innerHTML = feTabSecs(book).map(s => `<button type="button" class="fe-tab" role="tab" data-s="${s}">${esc(FHEntries.SECTIONS[book][s].label)} <span class="fe-tab-n">${cnt(counts[s] || 0)}</span></button>`).join('')
    + Object.entries(FE_EXTRA_TABS[book] || {}).map(([s, label]) => `<button type="button" class="fe-tab fe-tab-rep" role="tab" data-s="${s}">${esc(label)}${counts[s] != null ? ` <span class="fe-tab-n">${cnt(counts[s])}</span>` : ''}</button>`).join('')
    + `<button type="button" class="fe-tab fe-settings-btn" title="Food-cost target and monthly payroll, saved for everyone">⚙ Targets &amp; payroll</button>`;
  $$('.fe-tab[data-s]', el).forEach(b => { b.onclick = () => feTab(book, b.dataset.s); });
  $('.fe-settings-btn', el).onclick = feOpenSettings;
  feShowTab(book);
}
const FE_SEL_TAB = { acctsales: { tender: 'recon' }, procsales: { category: 'purchases', supplier: 'purchases', item: 'purchases' } };

const feKitchens = () => (S.f.location === 'All' ? FHEntries.BRANCHES : FHEntries.BRANCHES.filter(k => eq(k, S.f.location)));

// Days Sales Outstanding for aggregator sales: what is still to come
// (outstanding + due, not recorded + not yet due) ÷ expected payouts per day.
const DSO_WINDOW_DAYS = 30;
function feDso(f) {
  const r = f.recvAll || f.recv || {};
  // Each sale once: outstanding holds the tracked ones, untracked every unpaid
  // sale after the last recorded payout. (Due-not-recorded + not-yet-due left out
  // Talabat, Careem and Noon sales past their expected date: no contract day.)
  const balance = (r.outstanding || 0) + (r.untracked || 0);
  const flow = (f.recvTrail || {}).expectedAll || 0;
  return { days: FHEntries.daysOutstanding(balance, flow, DSO_WINDOW_DAYS), balance, perDay: flow / DSO_WINDOW_DAYS, daysN: DSO_WINDOW_DAYS };
}

