// ---------- Purchase Orders and Supplier Invoices: two separate reports ----------
// Purchase orders (Zoho POs) and supplier invoices (Zoho bills) are different
// records (the user, 7 Dec 2026: "make the Invoice and Po separate"), so each
// has its own report: tiles, table, line-item detail and CSV. POs are as of
// today (open, not draft); invoices are those dated in the selected range,
// with outstanding and overdue as of today across all dates. Both follow the
// Branch filter.
function feCsvDownload(name, labels, rows) {
  const csv = [labels].concat(rows).map(r => r.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v)).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
  a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function feDocTiles(tiles) {
  return `<div class="fe-consolidated-kpis">${tiles.map(t => `
    <div class="fe-consolidated-kpi">
      <div class="ck-label">${t.k}</div>
      <div class="ck-value">${t.v}</div>
      <div class="ck-sub">${t.sub || ''}</div>
      ${t.badge ? `<div class="ck-badge ${t.tone || 'neutral'}">${t.badge}</div>` : ''}
    </div>`).join('')}</div>`;
}
function feDocSection(o) {
  return `<div class="fe-consolidated-wrap" id="${o.id}">
    <div class="fe-consolidated-head">
      <div class="fe-consolidated-head-left">
        <h2 class="fe-consolidated-title">${o.title}</h2>
        <p class="fe-consolidated-sub">${o.sub}</p>
      </div>
      <div class="fe-consolidated-head-act"><button type="button" class="btn-yellow" data-csv="${o.id}">⤓ Export CSV</button></div>
    </div>
    ${o.tiles}
    <div class="fe-consolidated-panel">
      <div class="fe-consolidated-panel-head"><div class="fe-consolidated-panel-title">${o.panel}</div><div class="fe-consolidated-panel-actions"></div></div>
      <div class="fe-consolidated-panel-body">${o.table}</div>
    </div>
  </div>`;
}
function feRenderProcConsolidated() {
  const el = $('#fe-consolidated-placeholder');
  if (!el) return;
  feLoadPos();
  const ks = feKitchens();
  const today = dkey(Date.now());
  const [from, to] = feRange();
  const plural = (n, w) => `${cnt(n)} ${w}${n === 1 ? '' : 's'}`;
  // Net Sales of the kitchens in view for the same dates (ex-VAT, after discounts).
  // PO and invoice values are VAT-inclusive, so they are divided by 1.05 before the ratio.
  const soldNet = FHEntries.salesByBranch(S.orders, o => dkey(o.receivedAt), from, to, FHEntries.BRANCHES);
  const netSel = sum(ks, k => (soldNet.byBranch[k] ? soldNet.byBranch[k].net : 0));
  const ofNet = v => (netSel > 0 ? pc(v / 1.05 / netSel, 1) : '–');
  // Open POs are not tied to dates (they are commitments from any day), so they are
  // set against the last 30 days of Net Sales, not the range above.
  const from30 = new Date(Date.parse(today + 'T00:00:00Z') - 29 * 864e5).toISOString().slice(0, 10);
  const net30 = FHEntries.salesByBranch(S.orders, o => dkey(o.receivedAt), from30, today, FHEntries.BRANCHES);
  const net30Sel = sum(ks, k => (net30.byBranch[k] ? net30.byBranch[k].net : 0));
  const poOfNet30 = () => (net30Sel > 0 ? pc(poTotal / 1.05 / net30Sel, 1) : '–');

  // ---- Purchase orders (today) ----
  const pos = feOpenPos().filter(p => !p.draft).map(p => ({
    id: `po-${p.id}`, ref: p.number, supplier: p.vendor, date: p.date, due: p.deliveryDate, branch: p.branch,
    total: +p.total || 0, unbilled: +p.unbilled || 0, status: (p.status || 'open').replace(/_/g, ' '),
    late: !!(p.deliveryDate && p.deliveryDate < today && p.unbilled > 0),
    lines: (p.lines || []).map(l => ({ name: l.item, qty: l.qty, unit: l.unit, rate: l.rate, total: l.total, received: l.received, billed: l.billed }))
  })).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  const drafts = feOpenPos().filter(p => p.draft);
  const poTotal = sum(pos, p => p.total), poUnbilled = sum(pos, p => p.unbilled);
  const poLate = pos.filter(p => p.late), poLateAmt = sum(poLate, p => p.unbilled);
  const poErr = FE.zoho.pos && FE.zoho.pos.error;

  // ---- Supplier invoices (Zoho bills) ----
  const linesOf = b => { const d = FE.zoho.proc[String(b.date || '').slice(0, 7)]; const x = d && d.bills && d.bills[String(b.bill_id)]; return x ? x.lines || [] : null; };
  const allInv = feBillsK().filter(b => FHEntries.liveBill(b) && ks.includes(FHEntries.billBranch(b))).map(b => ({
    id: `inv-${b.bill_id}`, bill: b, ref: b.bill_number || '', supplier: b.vendor_name || '', date: b.date, due: b.due_date || b.date,
    branch: FHEntries.billBranch(b), total: +b.total || 0, balance: +b.balance || 0,
    status: b.status || 'open', late: FHEntries.billLate(b, today)
  }));
  const invs = allInv.filter(i => i.date >= from && i.date <= to).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  const open = allInv.filter(i => i.balance > 0), overdue = open.filter(i => i.late);
  const invTotal = sum(invs, i => i.total), invBal = sum(invs, i => i.balance);

  const status = (late, s) => late ? '<span class="fe-cons-status overdue">Overdue</span>'
    : /paid|closed|billed/i.test(s) ? `<span class="fe-cons-status closed">${esc(s)}</span>` : `<span class="fe-cons-status open">${esc(s)}</span>`;

  const poTable = poErr === 'not-authorised' ? '<div class="fe-cons-empty"><p>Zoho has not authorised reading purchase orders (scope <code>ZohoBooks.purchaseorders.READ</code>).</p></div>'
    : pos.length ? `<div class="tbl-wrap"><table class="fe-cons-table">
      <thead><tr><th scope="col">PO Number</th><th scope="col">Supplier</th><th scope="col">PO Date</th><th scope="col">Expected Delivery</th><th scope="col">Branch</th><th scope="col" class="num">PO Value (AED)</th><th scope="col" class="num">Not Yet Invoiced (AED)</th><th scope="col">Status</th></tr></thead>
      <tbody>${pos.map(d => `<tr class="fe-click" tabindex="0" data-id="${esc(d.id)}" title="View the PO's lines">
        <td><b>${esc(d.ref || '(no number)')}</b></td><td>${esc(d.supplier)}</td><td>${hrDate(d.date)}</td>
        <td>${d.due ? hrDate(d.due) : '–'}${d.late ? ' <span class="fe-bad">late</span>' : ''}</td><td>${esc(d.branch)}</td>
        <td class="num">${feAmt(d.total)}</td><td class="num">${d.unbilled > 0 ? feAmt(d.unbilled) : '–'}</td><td>${status(d.late, d.status)}</td></tr>`).join('')}</tbody>
      <tr class="fe-total"><td colspan="5">Total · ${plural(pos.length, 'PO')}</td><td class="num">${money(poTotal)}</td><td class="num">${money(poUnbilled)}</td><td></td></tr>
    </table></div>` : '<div class="fe-cons-empty"><p>No open purchase orders for this branch.</p></div>';

  const invTable = invs.length ? `<div class="tbl-wrap"><table class="fe-cons-table">
      <thead><tr><th scope="col">Invoice Number</th><th scope="col">Supplier</th><th scope="col">Invoice Date</th><th scope="col">Due Date</th><th scope="col">Branch</th><th scope="col" class="num">Amount (AED)</th><th scope="col" class="num">Balance Due (AED)</th><th scope="col">Status</th></tr></thead>
      <tbody>${invs.map(d => `<tr class="fe-click" tabindex="0" data-id="${esc(d.id)}" title="View the invoice's lines">
        <td><b>${esc(d.ref || '(no number)')}</b></td><td>${esc(d.supplier)}</td><td>${hrDate(d.date)}</td>
        <td>${d.due ? hrDate(d.due) : '–'}${d.late ? ' <span class="fe-bad">overdue</span>' : ''}</td><td>${esc(d.branch)}</td>
        <td class="num">${feAmt(d.total)}</td><td class="num">${d.balance > 0 ? feAmt(d.balance) : '–'}</td><td>${status(d.late, d.status)}</td></tr>`).join('')}</tbody>
      <tr class="fe-total"><td colspan="5">Total · ${plural(invs.length, 'invoice')}</td><td class="num">${money(invTotal)}</td><td class="num">${money(invBal)}</td><td></td></tr>
    </table></div>` : '<div class="fe-cons-empty"><p>No supplier invoices dated in the selected range for this branch.</p></div>';

  const inv = FE.posView === 'inv';
  const poHtml = () => feDocSection({
    id: 'fe-po-report', title: 'Purchase Orders', panel: 'Open purchase orders',
    sub: 'Orders placed with suppliers and still open in Zoho, as of today (drafts left out). A PO is a commitment, not a purchase: it counts only once its invoice arrives.',
    tiles: feDocTiles([
      { k: 'Open POs', v: cnt(pos.length), sub: `AED ${money(poTotal)} ordered` },
      { k: 'Not Yet Invoiced', v: 'AED ' + money(poUnbilled), sub: 'ordered, no invoice yet' },
      { k: 'Open POs ÷ Net Sales', v: poOfNet30(), sub: `open POs AED ${money(poTotal / 1.05)} ex-VAT on AED ${money(net30Sel)} Net Sales, last 30 days` },
      { k: 'Late Deliveries', v: cnt(poLate.length), sub: `AED ${money(poLateAmt)} past expected delivery`, badge: poLate.length ? 'Follow up' : 'On schedule', tone: poLate.length ? 'bad' : 'ok' },
      { k: 'Drafts Not Sent', v: cnt(drafts.length), sub: `AED ${money(sum(drafts, p => +p.total || 0))} in drafts` }
    ]),
    table: poTable
  });
  const invHtml = () => feDocSection({
    id: 'fe-inv-report', title: 'Supplier Invoices', panel: `Invoices dated ${shortDay(from)}${from === to ? '' : ' – ' + shortDay(to)}`,
    sub: 'Supplier bills booked in Zoho. The table and the first two figures follow the dates; Outstanding and Overdue are every unpaid invoice as of today.',
    tiles: feDocTiles([
      { k: 'Invoices in Range', v: cnt(invs.length), sub: `from ${cnt(new Set(invs.map(i => FHEntries.supplierKey(i.supplier))).size)} suppliers` },
      { k: 'Invoiced Amount', v: 'AED ' + money(invTotal), sub: `every supplier bill, incl. equipment & services · AED ${money(invBal)} still unpaid` },
      { k: 'Invoices ÷ Net Sales', v: ofNet(invTotal), sub: `of AED ${money(netSel)} Net Sales in the dates, ex-VAT` },
      { k: 'Outstanding · today', v: 'AED ' + money(sum(open, i => i.balance)), sub: plural(open.length, 'unpaid invoice') },
      { k: 'Overdue · today', v: 'AED ' + money(sum(overdue, i => i.balance)), sub: plural(overdue.length, 'invoice') + ' past due', badge: overdue.length ? 'Action needed' : 'Current', tone: overdue.length ? 'bad' : 'ok' }
    ]),
    table: invTable
  });
  el.innerHTML = inv ? invHtml() : poHtml();

  const lineTable = (lines, po) => `<div class="tbl-wrap"><table class="fe-cons-detail-table">
    <thead><tr><th scope="col">Item</th><th scope="col" class="num">Qty</th><th scope="col">Unit</th><th scope="col" class="num">Rate</th><th scope="col" class="num">Line total (AED, ex-VAT)</th>${po ? '<th scope="col" class="num">Received</th><th scope="col" class="num">Invoiced</th>' : ''}</tr></thead>
    <tbody>${lines.map(l => `<tr><td>${esc(l.name || '')}</td><td class="num">${esc(String(l.qty ?? ''))}</td><td>${esc(l.unit || '')}</td><td class="num">${fePrice(l.rate)}</td><td class="num">${feAmt(l.total)}</td>${po ? `<td class="num">${esc(String(l.received ?? ''))}</td><td class="num">${esc(String(l.billed ?? ''))}</td>` : ''}</tr>`).join('')}</tbody>
    <tr class="fe-total"><td colspan="4">Total of lines (ex-VAT; the document total includes VAT)</td><td class="num">${feAmt(sum(lines, l => +l.total || 0))}</td>${po ? '<td></td><td></td>' : ''}</tr>
  </table></div>`;
  const openPo = d => { feModal(`PO ${esc(d.ref || '(no number)')} · ${esc(d.supplier)}`, `${plural(d.lines.length, 'line')} · ordered ${hrDate(d.date)}${d.due ? ' · expected ' + hrDate(d.due) : ''} · AED ${feAmt(d.total)} · not yet invoiced AED ${feAmt(d.unbilled)}`, d.lines.length ? lineTable(d.lines, true) : '<p class="fe-muted">No lines on this PO.</p>'); $('#kpiModal').classList.add('fe-wide'); };
  const openInv = d => {
    const lines = linesOf(d.bill);
    if (lines == null) feLoadZoho([String(d.date || '').slice(0, 7)]);
    feModal(`Invoice ${esc(d.ref || '(no number)')} · ${esc(d.supplier)}`, `${hrDate(d.date)} · due ${hrDate(d.due)} · AED ${feAmt(d.total)} · balance AED ${feAmt(d.balance)}`,
      lines == null ? '<p class="fe-muted">This invoice\'s lines have not been read from Zoho yet (bill lines are read in the background); try again in a moment.</p>'
        : lines.length ? lineTable(lines, false) : '<p class="fe-muted">No lines on this invoice.</p>');
    $('#kpiModal').classList.add('fe-wide');
  };
  const wire = (secId, list, open) => {
    const sec = el.querySelector('#' + secId);
    sec.querySelectorAll('tr.fe-click').forEach(tr => {
      tr.onclick = () => { const d = list.find(x => x.id === tr.dataset.id); if (d) open(d); };
      tr.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tr.onclick(); } };
    });
    pageRows(sec.querySelector('table'), { key: secId });
  };
  const counts = { pos: poErr === 'not-authorised' ? null : pos.length, invs: invs.length };
  if (inv) {
    wire('fe-inv-report', invs, openInv);
    el.querySelector('[data-csv="fe-inv-report"]').onclick = () => feCsvDownload(`FoodHive-Supplier-Invoices-${from}-to-${to}.csv`,
      ['Invoice Number', 'Supplier', 'Invoice Date', 'Due Date', 'Branch', 'Amount (AED)', 'Balance Due (AED)', 'Status', 'Overdue'],
      invs.map(d => [d.ref || '', d.supplier, d.date || '', d.due || '', d.branch, d.total, d.balance, d.status, d.late ? 'yes' : '']));
    return counts;
  }
  wire('fe-po-report', pos, openPo);
  el.querySelector('[data-csv="fe-po-report"]').onclick = () => feCsvDownload(`FoodHive-Purchase-Orders-${today}.csv`,
    ['PO Number', 'Supplier', 'PO Date', 'Expected Delivery', 'Branch', 'PO Value (AED)', 'Not Yet Invoiced (AED)', 'Status', 'Late'],
    pos.map(d => [d.ref || '', d.supplier, d.date || '', d.due || '', d.branch, d.total, d.unbilled, d.status, d.late ? 'yes' : '']));
  return counts;
}

