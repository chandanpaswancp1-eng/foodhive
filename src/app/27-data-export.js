// ================= PAGE 9: DATA EXPORT =================
// Raw-record export, deliberately separate from base()'s page-specific
// business rules (cancelled-exclusion, modifier-exclusion, revenue
// proration): this page exports the underlying records as they are, not a
// dashboard metric, so analysts can filter/dedupe themselves downstream.
function fmtDubaiTs(ms) {
  if (ms == null) return '';
  const d = dubaiDate(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}
function csvCell(v) {
  if (v == null) return '';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  let s = String(v);
  // Typed text such as =HYPERLINK(...) would run as a formula in Excel: prefix it. Negative numbers stay.
  if (typeof v === 'string' && /^[=+\-@]/.test(s) && !/^-?\d/.test(s)) s = "'" + s;
  return /["\n\r,]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function toCSV(headers, rows) {
  const lines = [headers.map(csvCell).join(',')];
  rows.forEach(r => lines.push(headers.map(h => csvCell(r[h])).join(',')));
  return lines.join('\r\n');
}
function downloadBlob(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function downloadCSV(filename, headers, rows) {
  downloadBlob(filename, '﻿' + toCSV(headers, rows), 'text/csv;charset=utf-8;');
}
// Styled via xlsx-js-style (a drop-in SheetJS fork -- same XLSX.* API the
// CSV/XLSX import path already uses -- that additionally writes the `s`
// cell-style property: SheetJS Community Edition silently drops it).
const XLS_HEADER_STYLE = { font: { bold: true, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '1D1D1D' } }, alignment: { horizontal: 'center', vertical: 'center', wrapText: true }, border: { bottom: { style: 'thin', color: { rgb: '000000' } } } };
const XLS_TOTAL_STYLE = { font: { bold: true }, fill: { fgColor: { rgb: 'FDCB3C' } }, border: { top: { style: 'thin', color: { rgb: '000000' } } } };
const XLS_SUBTOTAL_STYLE = { font: { bold: true }, fill: { fgColor: { rgb: 'F7F3E4' } } };
const XLS_MONEY_FMT = '#,##0.00';
const XLS_PCT_FMT = '0.0%';
function xlsCell(r, c, cell) { return { addr: XLSX.utils.encode_cell({ r, c }), cell }; }

// Builds a header row + one row per record + a bottom TOTAL row with live
// SUM() formulas over the numeric/money columns -- "full of formula" per the
// brief, applied as a real spreadsheet total rather than a pre-computed
// static number, so it recalculates if a cell is edited.
function downloadXLSX(filename, sheetName, headers, rows, moneyHeaders) {
  const wb = XLSX.utils.book_new();
  const ws = {};
  const moneySet = new Set(moneyHeaders || []);
  headers.forEach((h, c) => { const { addr, cell } = xlsCell(0, c, { t: 's', v: h, s: XLS_HEADER_STYLE }); ws[addr] = cell; });
  rows.forEach((row, ri) => {
    const r = ri + 1;
    headers.forEach((h, c) => {
      const v = row[h];
      let cell;
      if (typeof v === 'number') cell = { t: 'n', v, ...(moneySet.has(h) ? { z: XLS_MONEY_FMT } : {}) };
      else if (typeof v === 'boolean') cell = { t: 'b', v };
      else cell = { t: 's', v: v == null ? '' : String(v) };
      ws[XLSX.utils.encode_cell({ r, c })] = cell;
    });
  });
  const totalR = rows.length + 1;
  headers.forEach((h, c) => {
    const addr = XLSX.utils.encode_cell({ r: totalR, c });
    if (c === 0) { ws[addr] = { t: 's', v: `TOTAL (${rows.length})`, s: XLS_TOTAL_STYLE }; return; }
    // Only amounts and quantities add up (a rating or prep-time total means
    // nothing); any row with a number counts, not just the first. A formula
    // cell needs its value too, or xlsx-js-style drops it.
    const summable = (moneySet.has(h) || /quantity|qty/i.test(h)) && rows.some(x => typeof x[h] === 'number');
    if (!summable) { ws[addr] = { t: 's', v: '', s: XLS_TOTAL_STYLE }; return; }
    const col = XLSX.utils.encode_col(c);
    const total = round2(rows.reduce((a, x) => a + (typeof x[h] === 'number' ? x[h] : 0), 0));
    ws[addr] = { t: 'n', v: total, f: `SUM(${col}2:${col}${rows.length + 1})`, s: XLS_TOTAL_STYLE, ...(moneySet.has(h) ? { z: XLS_MONEY_FMT } : {}) };
  });
  ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: totalR, c: headers.length - 1 } });
  ws['!cols'] = headers.map(h => ({ wch: Math.max(h.length + 2, 12) }));
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  XLSX.writeFile(wb, filename);
}

// Dedicated P&L workbook: unlike the raw-data exports above, this is NOT a
// record dump -- it's a financial statement, so the waterfall subtotals
// (Net Sales, Gross Profit, Controllable Profit, EBITDA) are written as
// live formulas referencing the input lines, and the % column is a formula
// against the Net Sales cell, not a pre-computed static value. Editing an
// input cell (e.g. COGS) recalculates every subtotal and percentage below it,
// same as a real accounting template.
function downloadPlXlsx(filename, pl) {
  const wb = XLSX.utils.book_new();
  const ws = {};
  const set = (r, c, cell) => { ws[XLSX.utils.encode_cell({ r, c })] = cell; };
  set(0, 0, { t: 's', v: `FoodHive P&L Report — ${pl.from} to ${pl.to}`, s: { font: { bold: true, sz: 13 }, fill: { fgColor: { rgb: 'FDCB3C' } }, alignment: { horizontal: 'center' } } });
  ['Line', 'Amount (AED)', '% of Net Sales'].forEach((h, c) => set(1, c, { t: 's', v: h, s: XLS_HEADER_STYLE }));

  // r = 0-indexed sheet row; NET_R is the Net Sales row, referenced by every % formula.
  // The statement on screen (lastPL.rows from FHPnl), values as shown and %
  // of Net Sales as formulas.
  const money = v => ({ t: 'n', v: round2(v), z: XLS_MONEY_FMT });
  const NET_R = 2 + pl.rows.findIndex(r => r.k === 'net');
  const netAmt = (pl.rows.find(x => x.k === 'net') || {}).amount || 0;
  const pct = (r, amt) => ({ t: 'n', v: netAmt ? (amt || 0) / netAmt : 0, f: `B${r + 1}/$B$${NET_R + 1}`, z: XLS_PCT_FMT });
  pl.rows.forEach((x, i) => {
    const r = 2 + i;
    const st = x.kind === 'total' ? XLS_TOTAL_STYLE : x.kind === 'sub' || x.k === 'net' ? XLS_SUBTOTAL_STYLE : undefined;
    set(r, 0, { t: 's', v: x.label, s: st });
    set(r, 1, st ? { ...money(x.amount), s: st } : money(x.amount));
    set(r, 2, st ? { ...pct(r, x.amount), s: st } : pct(r, x.amount));
  });
  const last = 2 + pl.rows.length + 1;
  set(last, 0, { t: 's', v: 'Prime cost (food, packaging and labour)' }); set(last, 1, money(pl.primeCost)); set(last, 2, pct(last, pl.primeCost));
  const offEb = pl.official && pl.official.lines ? pl.official.lines.ebitda : null;
  set(last + 2, 0, { t: 's', v: 'Basis: dashboard build-up (orders, bills, entries)' });
  if (offEb != null) { set(last + 3, 0, { t: 's', v: 'Management accounts EBITDA (official for these months)' }); set(last + 3, 1, money(offEb)); }
  ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: last + 3, c: 2 } });
  ws['!cols'] = [{ wch: 34 }, { wch: 16 }, { wch: 14 }];
  ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 2 } }];
  XLSX.utils.book_append_sheet(wb, ws, 'P&L');
  XLSX.writeFile(wb, filename);
}

const ORDER_COLUMNS = ['Order ID', 'Received At', 'Accepted At', 'Started At', 'Prepared At', 'Sent to Dispatcher At', 'Dispatched At', 'Delivered At', 'Brand', 'Cuisine', 'Location', 'Channel', 'Payment Method', 'Delivery Partner', 'Net Sales (AED)', 'Receipt Total (AED)', 'Discount (AED)', 'Charges (AED)', 'Delivery Charges (AED)', 'Cancelled', 'Cancelled After Accept', 'Cancellation Reason', 'Rating', 'Estimated Prep Time (min)'];
const round2 = n => Math.round((n || 0) * 100) / 100;
function mapOrderRow(o) {
  return {
    'Order ID': o.id, 'Received At': fmtDubaiTs(o.receivedAt), 'Accepted At': fmtDubaiTs(o.acceptedAt),
    'Started At': fmtDubaiTs(o.startedAt), 'Prepared At': fmtDubaiTs(o.preparedAt), 'Sent to Dispatcher At': fmtDubaiTs(o.stdAt),
    'Dispatched At': fmtDubaiTs(o.dispatchedAt), 'Delivered At': fmtDubaiTs(o.deliveredAt),
    Brand: o.brand, Cuisine: o.cuisine, Location: o.location, Channel: o.channel, 'Payment Method': o.payment, 'Delivery Partner': o.partner,
    'Net Sales (AED)': round2(o.netSales), 'Receipt Total (AED)': round2(o.receiptTotal), 'Discount (AED)': round2(o.discount),
    'Charges (AED)': o.charges == null ? '' : round2(o.charges),
    'Delivery Charges (AED)': o.deliveryCharges == null ? '' : round2(o.deliveryCharges),
    Cancelled: o.cancelled, 'Cancelled After Accept': o.postCancelled, 'Cancellation Reason': o.reason,
    Rating: o.rating == null ? '' : o.rating, 'Estimated Prep Time (min)': o.estPrep == null ? '' : o.estPrep
  };
}

const LINE_ITEM_COLUMNS = ['Order ID', 'Item', 'Item ID', 'Modifier', 'Modifier ID', 'Line Type', 'Quantity', 'Unit Price (AED)', 'Line Total (AED)', 'Item Discount (AED)', 'Brand', 'Location', 'Channel', 'Order Date/Time'];
function mapLineItemRow(x) {
  return {
    'Order ID': x.orderId, Item: x.item, 'Item ID': x.itemId, Modifier: x.modifier, 'Modifier ID': x.modifierId, 'Line Type': x.type,
    Quantity: x.qty, 'Unit Price (AED)': round2(x.unitPrice), 'Line Total (AED)': round2(x.lineTotal), 'Item Discount (AED)': round2(x.discount),
    Brand: x.brand, Location: x.location, Channel: x.channel, 'Order Date/Time': fmtDubaiTs(x.at)
  };
}

const EVENT_COLUMNS = ['Item', 'Brand', 'Cuisine', 'Location', 'Type', 'Source', 'Event Date/Time'];
function mapEventRow(x) {
  return { Item: x.item, Brand: x.brand, Cuisine: x.cuisine, Location: x.location, Type: x.type, Source: x.source, 'Event Date/Time': fmtDubaiTs(x.at) };
}

const PL_COLUMNS = ['Line', 'Amount (AED)', '% of Net Sales'];
function mapPlRow(r, net) {
  return { Line: r.label, 'Amount (AED)': round2(r.amount), '% of Net Sales': net ? pc(r.amount / net, 1) : '–' };
}

const INVOICE_COLUMNS = ['Invoice Number', 'Customer', 'Invoice Date', 'Due Date', 'Status', 'Total', 'Balance Due', 'Currency'];
function mapInvoiceRow(x) {
  return {
    'Invoice Number': x.invoice_number, Customer: x.customer_name, 'Invoice Date': x.date, 'Due Date': x.due_date,
    Status: x.status, Total: round2(x.total), 'Balance Due': round2(x.balance), Currency: x.currency_code
  };
}
const INVOICE_MONEY_COLS = ['Total', 'Balance Due'];

const BILL_COLUMNS = ['Bill Number', 'Vendor', 'Bill Date', 'Due Date', 'Status', 'Total', 'Balance Due', 'Currency'];
function mapBillRow(x) {
  return {
    'Bill Number': x.bill_number, Vendor: x.vendor_name, 'Bill Date': x.date, 'Due Date': x.due_date,
    Status: x.status, Total: round2(x.total), 'Balance Due': round2(x.balance), Currency: x.currency_code
  };
}
const BILL_MONEY_COLS = ['Total', 'Balance Due'];

// Unlike Orders/Items/Events, Zoho invoices/bills are NOT scoped to this
// page's from/to filter -- that filter defaults to "Today" and is driven by
// GrubCENTER order-received dates, a completely separate domain from Zoho's
// own bill/invoice dates, so filtering by it made this always show "0" by
// default even with real data present. Always export the full list instead.
function exportInvoicesInRange() {
  return (S.zoho && S.zoho.invoices) || [];
}
function exportBillsInRange() {
  return (S.zoho && S.zoho.bills) || [];
}

function exportOrdersInRange() {
  return S.orders.filter(o => dateOk(o.receivedAt) && eq(o.brand, S.f.brand) && eq(o.location, S.f.location));
}
function exportLineItemsInRange() {
  return S.lineItems.filter(x => dateOk(x.at) && eq(x.brand, S.f.brand) && eq(x.location, S.f.location));
}
function exportEventsInRange() {
  return S.items.filter(x => dateOk(x.at) && eq(x.brand, S.f.brand) && eq(x.location, S.f.location));
}
// renderEbitda() computes the P&L through base('ebitda'), which also filters
// on channel/payment/partner/day/slot/hour -- global S.f fields that persist
// from whatever page the user was last on and aren't shown on this page's
// filter bar. Neutralizing them here guarantees the exported P&L is governed
// by only the 3 filters visible on screen, not a hidden leftover filter.
function computeExportPL() {
  // Brand too: under a brand filter Profit & Loss switches to the typed cost
  // panel, and the export is meant to be the full build-up for dates and branch.
  const neutral = ['brand', 'cuisine', 'channel', 'payment', 'partner', 'day', 'slot', 'hour'];
  const saved = {};
  neutral.forEach(k => { saved[k] = S.f[k]; S.f[k] = 'All'; });
  try { renderEbitda(); return lastPL; }
  finally { neutral.forEach(k => { S.f[k] = saved[k]; }); }
}

function renderExport() {
  const orders = exportOrdersInRange();
  const lines = exportLineItemsInRange();
  const events = exportEventsInRange();
  $('#expOrdersCount').textContent = `${cnt(orders.length)} orders in range`;
  $('#expItemsCount').textContent = `${cnt(lines.length)} item-sale lines in range`;
  $('#expEventsCount').textContent = `${cnt(events.length)} 86/out-of-stock events in range`;
  if ($('#expInvoicesCount')) $('#expInvoicesCount').textContent = `${cnt(exportInvoicesInRange().length)} invoices total`;
  if ($('#expBillsCount')) $('#expBillsCount').textContent = `${cnt(exportBillsInRange().length)} bills total`;
  // The export is the dashboard build-up; where the management accounts cover the
  // dates their EBITDA is the official figure, so it is named beside it.
  const plReady = feEnsure(['acct', 'proc']);
  const pl = computeExportPL();
  const offEb = pl && pl.official && pl.official.lines ? pl.official.lines.ebitda : null;
  $('#expPLSummary').textContent = !plReady ? 'Loading the finance months…' : pl ? `Net Sales ${money(pl.net)} · EBITDA ${money(pl.eb)} (dashboard build-up)${offEb == null ? '' : ` · management accounts EBITDA ${money(offEb)} (official)`}` : 'No data for range';
}

const ORDER_MONEY_COLS = ['Net Sales (AED)', 'Receipt Total (AED)', 'Discount (AED)', 'Charges (AED)', 'Delivery Charges (AED)'];
const LINE_ITEM_MONEY_COLS = ['Unit Price (AED)', 'Line Total (AED)', 'Item Discount (AED)'];

function wireExportButtons() {
  const fname = (name, ext) => `FoodHive_${name}_${S.f.from || 'all'}_to_${S.f.to || 'all'}.${ext}`;
  $('#expOrdersCsv').onclick = () => downloadCSV(fname('Orders', 'csv'), ORDER_COLUMNS, exportOrdersInRange().map(mapOrderRow));
  $('#expOrdersXlsx').onclick = () => downloadXLSX(fname('Orders', 'xlsx'), 'Orders', ORDER_COLUMNS, exportOrdersInRange().map(mapOrderRow), ORDER_MONEY_COLS);
  $('#expItemsCsv').onclick = () => downloadCSV(fname('ItemSales', 'csv'), LINE_ITEM_COLUMNS, exportLineItemsInRange().map(mapLineItemRow));
  $('#expItemsXlsx').onclick = () => downloadXLSX(fname('ItemSales', 'xlsx'), 'Item Sales', LINE_ITEM_COLUMNS, exportLineItemsInRange().map(mapLineItemRow), LINE_ITEM_MONEY_COLS);
  $('#expEventsCsv').onclick = () => downloadCSV(fname('86Events', 'csv'), EVENT_COLUMNS, exportEventsInRange().map(mapEventRow));
  $('#expEventsXlsx').onclick = () => downloadXLSX(fname('86Events', 'xlsx'), '86 Events', EVENT_COLUMNS, exportEventsInRange().map(mapEventRow), []);
  // Not date-scoped (see exportInvoicesInRange/exportBillsInRange), so the
  // filename shouldn't imply a from/to range the way the other exports do.
  const zfname = (name, ext) => `FoodHive_${name}_${dkey(Date.now())}.${ext}`;
  if ($('#expInvoicesCsv')) $('#expInvoicesCsv').onclick = () => downloadCSV(zfname('ZohoInvoices', 'csv'), INVOICE_COLUMNS, exportInvoicesInRange().map(mapInvoiceRow));
  if ($('#expInvoicesXlsx')) $('#expInvoicesXlsx').onclick = () => downloadXLSX(zfname('ZohoInvoices', 'xlsx'), 'Invoices', INVOICE_COLUMNS, exportInvoicesInRange().map(mapInvoiceRow), INVOICE_MONEY_COLS);
  if ($('#expBillsCsv')) $('#expBillsCsv').onclick = () => downloadCSV(zfname('ZohoBills', 'csv'), BILL_COLUMNS, exportBillsInRange().map(mapBillRow));
  if ($('#expBillsXlsx')) $('#expBillsXlsx').onclick = () => downloadXLSX(zfname('ZohoBills', 'xlsx'), 'Bills', BILL_COLUMNS, exportBillsInRange().map(mapBillRow), BILL_MONEY_COLS);
  $('#expPlCsv').onclick = () => {
    const pl = computeExportPL(); if (!pl) return;
    downloadCSV(fname('PL', 'csv'), PL_COLUMNS, pl.rows.map(r => mapPlRow(r, pl.net)));
  };
  $('#expPlXlsx').onclick = () => {
    const pl = computeExportPL(); if (!pl) return;
    downloadPlXlsx(fname('PL', 'xlsx'), pl);
  };
  $('#expPlPdf').onclick = () => {
    const pl = computeExportPL(); if (!pl) return;
    downloadPLPdf();
  };
}

// CSV / XLSX import
function parseCSV(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"' && cur === '') q = true; // a quote inside an unquoted cell (12" Pizza) is text
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.length > 1 || row[0] !== '') rows.push(row); row = []; }
    else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  const h = rows.shift().map(x => x.trim());
  return rows.map(r => Object.fromEntries(h.map((k, i) => [k, r[i]])));
}
async function readFile(file) {
  if (/\.csv$/i.test(file.name)) return parseCSV(await file.text());
  const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true });
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
}
$('#mFile').onchange = async e => {
  let orders = null, items = null;
  for (const f of e.target.files) {
    try {
      const rows = await readFile(f);
      if (NZ.isItemDataset(rows)) { items = NZ.normalizeItems(rows); log(`${f.name}: ${items.length} item-availability events`); }
      else { const o = NZ.normalizeOrders(rows); orders = (orders || []).concat(o); log(`${f.name}: ${o.length} orders`); }
    } catch (err) { log(`✗ ${f.name}: ${err.message} (password-protected workbooks can't be read – save a copy without a password)`); }
  }
  if (orders || items) { setData(orders, items, null, 'import', `Imported file data (${(orders || S.orders).length})`); setDates(...fullRange()); render(); }
  e.target.value = '';
};
$('#mLive').onclick = async () => { const ok = await loadLive(); if (ok) $('#modal').hidden = true; };
if ($('#mCached')) $('#mCached').onclick = async () => { await loadCached(); };
$('#btnData').onclick = () => { $('#modal').hidden = false; $('#mStatus').textContent = $('#srcBadge').textContent; };

let syncPolling = false;
async function syncNow(full = false) {
  if (syncPolling) return;
  const btn = $('#btnSync'), msg = $('#syncMsg');
  if (!btn) return;
  btn.disabled = true; btn.textContent = full ? '⏳ Full re-sync…' : '⏳ Syncing…';
  if (msg) { msg.textContent = ''; msg.className = 'sync-msg'; }
  syncPolling = true;
  let ticker = null;
  const done = (text, cls) => {
    if (ticker) { clearInterval(ticker); ticker = null; }
    if (msg) { msg.textContent = text; msg.className = 'sync-msg' + (cls ? ' ' + cls : ''); }
    btn.disabled = false; btn.textContent = '🔄 Sync Now';
    syncPolling = false;
    // Finance pages pick up whatever the sync changed.
    feRefresh().catch(() => {});
  };
  try {
    const before = await dataFetch('/api/status').then(r => r.json()).then(j => j.lastSync || 0).catch(() => 0);

    // The server caps an on-demand pull at 3 days (today only when no range
    // is given). Send the visible range only when it is that short; wider
    // views (Week/Month/All) fall back to the server's "today" default
    // instead of asking for a minutes-long history re-pull.
    let range = '';
    if (!full && S.f.from && S.f.to) {
      const spanDays = Math.round((new Date(S.f.to + 'T00:00:00Z') - new Date(S.f.from + 'T00:00:00Z')) / 864e5) + 1;
      if (spanDays > 0 && spanDays <= 3) range = `?from=${S.f.from}&to=${S.f.to}`;
    }
    const qs = full ? '?full=1' : range;
    if (msg) msg.textContent = 'Syncing Motor City (Grubtech) and Jaddaf (UrbanPiper)…';
    // Sync Now needs no sign-in (server and browser agree since PR #225 / #239), so no pinFetch here.
    const res = await dataFetch('/api/refresh' + qs).then(r => r.json());
    // Jaddaf's result is final when /api/refresh answers; Motor City's
    // GrubCENTER pull keeps running and is polled below.
    const jd0 = atlasSyncText(res.atlas);
    // Jaddaf and the bank report both finish inside this answer, so both go on the status line.
    const jd = { ok: jd0.ok && mailSyncText(res.mail).ok !== false, text: [jd0.text, mailSyncText(res.mail).text].filter(Boolean).join(' · ') };
    if (res.atlas && res.atlas.ok) { try { await fetchOrdersAndRender({ force: true }); } catch (_) {} }
    refreshSources();
    if (res.configured === false) { done(`Motor City: ${res.message || 'GrubCENTER not configured on this server'} · ${jd.text}`, 'err'); return; }

    const startedAt = Date.now();
    const label = (res.busy ? 'Waiting for the Motor City sync already in progress' : 'Fetching latest Motor City orders from GrubCENTER') + ` · ${jd.text}`;
    const paint = () => { if (msg) msg.textContent = `${label}… ${Math.round((Date.now() - startedAt) / 1000)}s`; };
    paint();
    ticker = setInterval(paint, 1000);

    // The sync runs after the HTTP response is sent, so the only reliable
    // completion signal is lastSync advancing past the value recorded before
    // triggering. A 3-day pull finishes in ~20-60s; the old 120s deadline
    // was shorter than the 14-day pull it used to trigger, which is why the
    // button reported "still running" even when it was working.
    const ok = await pollForSync(before, { timeoutMs: 5 * 60 * 1000, intervalMs: 3000, allowHidden: true });
    if (ok) { done(`✓ Motor City: ${syncedSummary(res)} · ${jd.text}`, jd.ok ? 'ok' : 'err'); return; }

    const st = await dataFetch('/api/status').then(r => r.json()).catch(() => null);
    if (st && st.lastSync > before) {
      await fetchOrdersAndRender({ force: true });
      done(`✓ Motor City: ${syncedSummary(res)} · ${jd.text}`, jd.ok ? 'ok' : 'err');
    } else {
      done(`Motor City sync is still running in the background — the dashboard will update automatically · ${jd.text}`, jd.ok ? '' : 'err');
    }
  } catch (e) {
    done('✗ ' + e.message, 'err');
  }
}

// Jaddaf's part of the Sync Now message, from /api/refresh's `atlas`.
// The bank & aggregator report read by Sync Now (api/refresh.js `mail`).
function mailSyncText(m) {
  if (!m) return { ok: true, text: '' };
  if (m.skipped) return { ok: true, text: 'Bank report: not connected (Gmail not set up)' };
  const d = talabatMailText(m.direct);
  const join = (ok, text) => ({ ok: ok && d.ok, text: [text, d.text].filter(Boolean).join(' · ') });
  if (m.error) return join(false, `Bank report: ${m.error}`);
  if (m.unchanged) return join(true, '✓ Bank report: already up to date');
  return join(true, `✓ Bank report: ${m.rows || 0} rows, saved`);
}
// Talabat's payment mails read straight from the mailbox (api/refresh.js `mail.direct`).
function talabatMailText(d) {
  if (!d) return { ok: true, text: '' };
  if (d.error) return { ok: false, text: `Talabat mails: ${d.error}` };
  const wait = d.waiting ? `${cnt(d.waiting)} notice${d.waiting === 1 ? '' : 's'} waiting for the bank credit` : '';
  if (!d.runs) return { ok: true, text: wait ? `Talabat mails: ${wait}` : '' };
  return { ok: true, text: `✓ Talabat mails: ${cnt(d.transfers)} bank credit${d.transfers === 1 ? '' : 's'} since the report, AED ${money(d.amount)}${wait ? ', ' + wait : ''}` };
}
function atlasSyncText(a) {
  if (!a) return { ok: false, text: 'Jaddaf: no answer from the UrbanPiper sync' };
  if (a.ok && a.via === 'webhook') {
    const at = a.lastWebhookAt ? new Date(a.lastWebhookAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dubai' }) : null;
    return { ok: true, text: `✓ Jaddaf: live via UrbanPiper webhook${at ? ` (last order event ${at})` : ''}` };
  }
  if (a.ok) {
    const parts = [`${a.saved} order${a.saved === 1 ? '' : 's'} checked`];
    if (a.added) parts.push(`${a.added} new`);
    if (a.removed) parts.push(`${a.removed} removed`);
    return { ok: true, text: `✓ Jaddaf: ${parts.join(', ')} (${a.from === a.to ? a.to : a.from + ' → ' + a.to})` };
  }
  if (a.needsConnect) return { ok: false, text: '✗ Jaddaf not synced: ' + (a.error || 'connect Atlas') + ' (Data Sources → Update from Atlas)' };
  return { ok: false, text: '✗ Jaddaf not synced, nothing changed: ' + (a.error || 'unknown error') };
}

// "Synced — 195 orders (2026-10-26)" for the window the server actually
// pulled, instead of the size of the whole cache (which used to read like
// all 6,700 orders had just arrived today).
function syncedSummary(res) {
  const from = (res && res.from) || S.f.from;
  const to = (res && res.to) || S.f.to;
  let n;
  if (from || to) {
    n = S.orders.filter(o => {
      if (!o.receivedAt) return false;
      const d = dkey(o.receivedAt);
      return (!from || d >= from) && (!to || d <= to);
    }).length;
  } else {
    n = S.orders.length;
  }
  const when = from && to ? (from === to ? from : `${from} → ${to}`) : '';
  return `Synced — ${n} order${n === 1 ? '' : 's'}${when ? ` (${when})` : ''}`;
}
// Default sync button (range-limited). Full re-sync is available via the
// console: window.FoodHive.S or by calling syncNow(true).
if ($('#btnSync')) $('#btnSync').onclick = () => syncNow(false);

let acctSyncPolling = false;
async function syncAccountingNow(btnId = 'btnAcctSync', msgId = 'acctSyncMsg') {
  if (acctSyncPolling) return;
  const btn = $('#' + btnId), msg = $('#' + msgId);
  if (!btn) return;
  btn.disabled = true; btn.textContent = '⏳ Syncing…';
  if (msg) { msg.textContent = ''; msg.className = 'sync-msg'; }
  const done = (text, cls) => {
    if (msg) { msg.textContent = text; msg.className = 'sync-msg' + (cls ? ' ' + cls : ''); }
    btn.disabled = false; btn.textContent = '🔄 Sync Now';
    acctSyncPolling = false;
  };
  try {
    const before = (S.zoho && S.zoho.lastSync) || 0;
    const res = await pinFetch('/api/accounting/refresh', { method: 'POST' }).then(r => r.json());
    if (res.configured === false) { done(res.message || 'Zoho Books not configured on this server', 'err'); return; }
    acctSyncPolling = true;
    const deadline = Date.now() + 90000;
    (async function poll() {
      if (Date.now() > deadline) { done('Still syncing in the background — check back shortly'); return; }
      const z = await pinFetch('/api/accounting').then(r => r.json()).catch(() => null);
      if (z && z.lastSync > before) {
        S.zoho = z; FE.ver++;
        if (S.page === 'finance' || S.page === 'acctsales' || S.page === 'zoholive') render();
        done('✓ Synced', 'ok');
        return;
      }
      setTimeout(poll, 2500);
    })();
  } catch (e) {
    done('✗ ' + e.message, 'err');
  }
}
if ($('#btnAcctSync')) $('#btnAcctSync').onclick = () => syncAccountingNow();
if ($('#btnZlSync')) $('#btnZlSync').onclick = () => syncAccountingNow('btnZlSync', 'zlSyncMsg');
$('#mClose').onclick = () => { $('#modal').hidden = true; };
if ($('#kpiModalClose')) $('#kpiModalClose').onclick = () => { $('#kpiModal').hidden = true; };
if ($('#kpiModal')) {
  $('#kpiModal').onclick = e => {
    if (e.target === $('#kpiModal')) $('#kpiModal').hidden = true;
  };
}
if ($('#expOrdersCsv')) wireExportButtons();

async function loadCached() {
  log('Loading FoodHive decrypted exports…');
  try {
    const r = await pinFetch('/api/cached-exports');
    const j = await r.json();
    if (!j.orders || !j.orders.length) throw new Error('No export orders found.');
    log(`Loaded ${j.orders.length} orders & ${(j.items || []).length} 86-items.`);
    setData(j.orders, j.items || [], j.orderItems || [], 'exports', `● FoodHive Exports (${j.orders.length})`);
    setDates(...getDefaultPeriod());
    render();
    $('#modal').hidden = true;
    return true;
  } catch (e) {
    log('✗ ' + e.message);
    return false;
  }
}


