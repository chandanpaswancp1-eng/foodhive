// ---------- open purchase orders (Zoho, read-only) ----------
const FE_PO_SCOPES = 'ZohoBooks.bills.READ,ZohoBooks.invoices.READ,ZohoBooks.reports.READ,ZohoBooks.banking.READ,ZohoBooks.purchaseorders.READ';
FE.poOpen = null;
function feRenderPos() {
  const el = $('#fe-sec-proc-pos');
  if (!el) return;
  feLoadPos();
  const d = FE.zoho.pos;
  if (!d) { el.innerHTML = '<p class="muted small">Loading open purchase orders…</p>'; return; }
  if (d.error === 'not-authorised' || !d.checkedAt) {
    el.innerHTML = `<div class="fe-empty-box"><p><b>${d.error === 'not-authorised' ? 'Zoho Books has not allowed the dashboard to read purchase orders yet.' : 'Open purchase orders appear after the next Zoho sync.'}</b></p>${d.error === 'not-authorised' ? `<p class="small">The dashboard's Zoho connection was set up for bills, invoices, reports and bank accounts only. To add purchase orders (read-only):</p>
      <ol class="small"><li>Open <b>api-console.zoho.com</b> → your Self Client → <b>Generate Code</b>.</li>
      <li>Scope: <code>${FE_PO_SCOPES}</code>, time 10 minutes, then <b>Create</b> and copy the code.</li>
      <li>Exchange it for a refresh token (POST to <code>accounts.zoho.com/oauth/v2/token</code> with grant_type=authorization_code, your client id and secret, and the code).</li>
      <li>Put the new refresh token in Vercel → Project → Settings → Environment Variables as <b>ZOHO_REFRESH_TOKEN</b> and redeploy. POs appear after the next Zoho sync (within an hour).</li></ol>
      <p class="muted small">Last tried ${new Date(d.checkedAt).toLocaleString('en-GB', { timeZone: 'Asia/Dubai' })}.</p>` : ''}</div>`;
    return;
  }
  const all = feOpenPos(), ks = feKitchens(), today = dkey(Date.now());
  const pos = all.filter(p => !p.draft), drafts = all.filter(p => p.draft);
  const late = p => !p.draft && p.deliveryDate && p.deliveryDate < today && p.undelivered > 0;
  const amt = L => L.reduce((a, p) => a + p.unbilled, 0);
  const byK = Object.fromEntries(ks.map(k => [k, pos.filter(p => p.branch === k)]));
  const oldest = pos.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)))[0];
  const lateN = pos.filter(late);
  const tile = (label, val, sub) => `<div class="fe-po-tile"><span>${label}</span><b>${val}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  const head = `<div class="fe-po-tiles">${ks.map(k => tile(`Open POs · ${esc(k)}`, `${cnt(byK[k].length)} · AED ${feAmt(amt(byK[k]))}`, 'not yet invoiced')).join('')}${tile('Oldest open PO', oldest ? hrDate(oldest.date) : '–', oldest ? `${esc(oldest.vendor)} · ${esc(oldest.number)}` : '')}${tile('Past expected delivery', cnt(lateN.length), lateN.length ? 'AED ' + feAmt(lateN.reduce((a, p) => a + p.undelivered, 0)) + ' not received or billed' : '')}${tile('Draft POs', cnt(drafts.length), drafts.length ? 'AED ' + feAmt(drafts.reduce((a, p) => a + p.total, 0)) + ' · not sent' : '')}</div>`;
  const st = p => `${esc(p.draft ? 'Draft · not sent' : p.status.replace(/_/g, ' '))}${p.received ? ` <span class="muted small">· ${esc(p.received.replace(/_/g, ' '))}</span>` : ''}`;
  const rowsOf = list => list.map(p => `<tr class="fe-click" data-po="${esc(p.id)}"><td><b>${esc(p.vendor)}</b></td><td>${esc(p.number)}</td><td>${hrDate(p.date)}</td><td class="${late(p) ? 'fe-bad' : ''}">${p.deliveryDate ? hrDate(p.deliveryDate) : '–'}${late(p) ? ' · late' : ''}</td><td>${st(p)}</td><td class="num">${feAmt(p.total)}</td><td class="num">${p.draft ? '–' : feAmt(p.unbilled)}</td></tr>${FE.poOpen === p.id ? `<tr class="fe-sup-items"><td colspan="7">${p.lines ? `<table class="fe-table"><thead><tr><th scope="col">Item</th><th scope="col" class="num">Qty</th><th scope="col">Unit</th><th scope="col" class="num">Rate</th><th scope="col" class="num">Total</th><th scope="col" class="num">Received</th><th scope="col" class="num">Invoiced</th></tr></thead><tbody>${p.lines.map(l => `<tr><td>${esc(l.item)}</td><td class="num">${esc(String(l.qty))}</td><td>${esc(l.unit)}</td><td class="num">${fePrice(l.rate)}</td><td class="num">${feAmt(l.total)}</td><td class="num">${l.received == null ? '' : esc(String(l.received))}</td><td class="num">${l.billed == null ? '' : esc(String(l.billed))}</td></tr>`).join('')}</tbody></table>` : '<p class="muted small">Lines are read on the next Zoho sync.</p>'}</td></tr>` : ''}`).join('');
  const thead = '<thead><tr><th scope="col">Supplier</th><th scope="col">PO</th><th scope="col">Date</th><th scope="col">Expected</th><th scope="col">Status</th><th scope="col" class="num">PO value</th><th scope="col" class="num">Not yet invoiced</th></tr></thead>';
  const sort = L => L.slice().sort((a, b) => a.vendor.localeCompare(b.vendor) || String(a.date).localeCompare(String(b.date)));
  const table = ks.map(k => {
    const list = sort(byK[k]);
    if (!list.length) return `<div class="hr-h">${esc(k)}</div><p class="muted small">No open purchase orders.</p>`;
    return `<div class="hr-h">${esc(k)} · ${cnt(list.length)} open · AED ${feAmt(list.reduce((a, p) => a + p.total, 0))} ordered · AED ${feAmt(amt(list))} not yet invoiced</div><div class="tbl-wrap"><table class="fe-table fe-pos">${thead}<tbody>${rowsOf(list)}</tbody></table></div>`;
  }).join('') + (drafts.length ? `<div class="hr-h">Draft POs · ${cnt(drafts.length)} · not sent to the supplier, not counted above</div><div class="tbl-wrap"><table class="fe-table fe-pos">${thead}<tbody>${rowsOf(sort(drafts))}</tbody></table></div>` : '');
  el.innerHTML = `<p class="muted small">Every purchase order still open in Zoho Books (not billed, closed or cancelled), whatever the date filter; the Branch filter applies. Read-only, refreshed hourly (last ${new Date(d.checkedAt).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}).${d.error ? ` <span class="fe-bad">Last read failed: ${esc(d.error)}</span>` : ''}</p><p class="muted small"><b>Purchase orders are commitments; invoices (Zoho bills) are what count as purchases.</b> POs never add to Total Purchases, food cost or payables. "Not yet invoiced" leaves out the part of a PO already billed, so nothing is counted twice.</p>${head}${all.length || ks.length ? table : ''}`;
  $$('[data-po]', el).forEach(tr => { tr.onclick = () => { FE.poOpen = FE.poOpen === tr.dataset.po ? null : tr.dataset.po; feRenderPos(); }; });
  $$('table', el).forEach((t, i) => pageRows(t, { key: 'fe-openpo-' + i }));
}

// ---------- items bought: one item across suppliers, all time ----------
// Rules in FHEntries.itemCatalog: strict name matching, units never mixed,
// price changes per supplier and unit. "All time" needs every month from the
// first Zoho bill, loaded only on this page and never read twice.
function feAllProcMonths() {
  const st = FE.zoho.state || {};
  const known = [st.firstMonth].concat(Object.keys(st.monthStamps || {}), Object.keys((FE.index && FE.index.proc && FE.index.proc.months) || {}));
  const first = known.filter(m => FHEntries.isMonth(m) && m <= feMonthNow()).sort()[0] || feMonthNow();
  return FHEntries.monthsBetween(first, feMonthNow());
}
// ---------- supplier terms, payables and the approved price list ----------
// Two sheets from the procurement team, uploaded here (FHEntries
// parseSupplierTerms / parsePriceList): supplier terms and credit limits set
// against Zoho's open bills (Payables & Terms tab, "Payables · today"
// tiles), and the approved price list set against what was paid (Items
// Bought, item detail, "Price list" tiles). Loaded once; feRefresh drops a
// copy when its save time (settings refsAt) moves.
FE.ref = { terms: null, prices: null, items: null };
const feRefReq = {};
function feLoadRef(kind) {
  if (FE.ref[kind] || feRefReq[kind]) return;
  feRefReq[kind] = pinFetch(`/api/entries?ref=${kind}`, { cache: 'no-store' }).then(r => r.json())
    .then(j => { FE.ref[kind] = j && Array.isArray(j.rows) ? j : { rows: [], savedAt: 0 }; })
    .catch(e => { FE.ref[kind] = { rows: [], savedAt: 0, error: e.message }; })
    .finally(() => { feRefReq[kind] = null; FE.priceIx = null; FE.ver++; if (PROC_PAGES.includes(S.page)) render(); });
}
// Open Zoho bills per supplier (Branch filter applies), or null until Zoho loads.
function fePayables(locs, range) {
  feLoadRef('terms');
  if (!S.zoho || !Array.isArray(S.zoho.bills)) return null;
  feLoadCredits();
  return FHEntries.payables(feBillsK(), FE.ref.terms, feToday(), locs || feKitchens(), range, FE.zoho.credits && FE.zoho.credits.credits);
}
function fePriceIx() {
  feLoadRef('prices');
  const pl = FE.ref.prices;
  if (!pl || !pl.rows.length) return null;
  if (!FE.priceIx) FE.priceIx = FHEntries.priceIndex(pl);
  return FE.priceIx;
}
// Purchases in the dates against the approved list (null without a list).
let fePcKey = '', fePc = null;
// sel: a Purchasing selection (day, category, supplier, item), so the
// price-list tiles narrow with the tiles around them.
function fePriceCheck(locs, sel) {
  const ix = fePriceIx();
  if (!ix) return null;
  let [a, b] = feRange();
  const ks = locs || feKitchens(), s = sel || {};
  if (s.day) a = b = s.day;
  const key = [FE.ver, a, b, ks.join(','), JSON.stringify(s), Object.keys(FE.docs.proc).length, Object.keys(FE.zoho.proc).length].join('|');
  if (!locs && key === fePcKey) return fePc;
  const rows = feRows('proc', 'purchases', { from: a, to: b }).filter(p => ks.includes(p.location) &&
    (!s.category || p.category === s.category) && (!s.supplier || feSameSup(p.supplier, s.supplier)) && (!s.item || p.item === s.item));
  const out = FHEntries.priceCheck(rows, ix);
  if (!locs) { fePcKey = key; fePc = out; }
  return out;
}
const feTermsText = t => (t ? [t.terms || (t.creditDays ? t.creditDays + ' days' : ''), t.pdc ? 'PDC' : ''].filter(Boolean).join(' · ') : '');
function feOpenPayables() { feOpenTab('payables')(); }
function feRenderPayables() {
  const el = $('#fe-sec-proc-payables');
  if (!el) return;
  const range = FE.payDates, pay = fePayables(null, range), terms = FE.ref.terms, prices = FE.ref.prices;
  const saved = d => (d && d.savedAt ? `${esc(d.fileName || 'sheet')}, saved ${hrDate(dkey(d.savedAt))}` : 'none uploaded');
  const head = `<div class="fe-sec-head"><p class="muted small">${range ? `Open Zoho bills dated ${esc(range.from || 'the first bill')} to ${esc(range.to || 'today')}, balances as of today` : 'Open Zoho bills per supplier as of today'} (drafts and void left out; Branch filter applies), with each supplier's terms and credit limit from the procurement team's terms sheet. <b>Overdue</b> = past Zoho's due date. <b>Credit used</b> = open balance ÷ credit limit (amber from 80%, red over 100%). Click a supplier for its open bills.<br>Terms sheet: ${saved(terms)}${terms && terms.rows ? ` (${cnt(terms.rows.length)} suppliers)` : ''}. Approved price list: ${saved(prices)}${prices && prices.rows ? ` (${cnt(prices.rows.length)} items, ${cnt(prices.rows.filter(r => r.lowest > 0).length)} with a price)` : ''}.</p>
    <span class="fe-tools"><label class="small">Bill date from <input type="date" id="fePayFrom" value="${esc(range && range.from || '')}"></label> <label class="small">to <input type="date" id="fePayTo" value="${esc(range && range.to || '')}"></label>${range ? ' <button class="fe-btn ghost" id="fePayAll" type="button">All dates</button>' : ''}</span>
    <span class="fe-tools"><label class="fe-btn ghost" title="The Supplier Payment Tracker .xlsx: its Supplier Terms Master sheet">⤒ Terms sheet<input type="file" accept=".xlsx,.xls" hidden data-ref="terms"></label><label class="fe-btn ghost" title="The Master Price List .xlsx: its Price List sheet">⤒ Price list<input type="file" accept=".xlsx,.xls" hidden data-ref="prices"></label></span></div><p class="small" id="fe-ref-msg"></p>`;
  if (!pay) { el.innerHTML = head + '<p class="muted">Loading Zoho bills…</p>'; feWireRefUpload(el); return; }
  const used = r => (r.creditUsed == null ? '<span class="muted">–</span>' : `<span class="${r.creditUsed > 1 ? 'fe-bad' : r.creditUsed >= 0.8 ? 'fe-warn' : ''}">${pc(r.creditUsed, 0)}</span>`);
  const body = pay.rows.map((r, i) => `<tr class="fe-click" data-i="${i}" title="Open bills from ${esc(r.name)}"><td><b>${esc(r.name)}</b>${r.term && r.term.supplier !== r.name ? `<div class="small muted">Terms sheet: ${esc(r.term.supplier)}</div>` : ''}</td><td>${r.term ? esc(feTermsText(r.term)) : '<span class="muted">not on the sheet</span>'}</td><td class="num">${r.term && r.term.creditLimit ? feAmt(r.term.creditLimit) : '–'}</td><td class="num"><b>${feAmt(r.open)}</b><div class="small muted">${cnt(r.bills.length)} bill${r.bills.length === 1 ? '' : 's'}</div>${r.credit ? `<div class="small" title="Unapplied Zoho vendor credit, netted off for credit used">less credit ${feAmt(r.credit)}</div>` : ''}</td><td class="num${r.overdue ? ' fe-bad' : ''}">${r.overdue ? feAmt(r.overdue) : '–'}</td><td class="num">${r.dueSoon ? feAmt(r.dueSoon) : '–'}</td><td class="num">${used(r)}</td><td>${r.oldestDue ? hrDate(r.oldestDue) : ''}</td><td class="num">${r.term && r.term.security ? feAmt(r.term.security) : ''}</td></tr>`).join('');
  const tot = `<tr class="fe-total"><td>Total · ${cnt(pay.rows.length)} supplier${pay.rows.length === 1 ? '' : 's'}</td><td></td><td></td><td class="num">${feAmt(pay.open)}${pay.credits ? `<div class="small">less credits ${feAmt(pay.credits)}</div>` : ''}</td><td class="num">${feAmt(pay.overdue)}</td><td class="num">${feAmt(pay.dueSoon)}</td><td></td><td></td><td></td></tr>`;
  const unused = pay.unused.length ? `<p class="muted small">On the terms sheet with nothing open: ${pay.unused.map(t => `${esc(t.supplier)}${t.creditLimit ? ` (limit ${feAmt(t.creditLimit)})` : ''}`).join(' · ')}.</p>` : '';
  el.innerHTML = head + `<div class="tbl-wrap"><table class="fe-table fe-pay" id="fePayT"><thead><tr><th scope="col">Supplier</th><th scope="col">Terms</th><th scope="col" class="num">Credit limit</th><th scope="col" class="num">Open balance</th><th scope="col" class="num">Overdue</th><th scope="col" class="num">Due ≤ 7 days</th><th scope="col" class="num">Credit used</th><th scope="col">Oldest due</th><th scope="col" class="num">Security cheque</th></tr></thead><tbody>${pay.rows.length ? body + tot : '<tr><td colspan="9" class="fe-empty">No open bills in Zoho for this Branch.</td></tr>'}</tbody></table></div>${unused}`;
  $$('#fePayT tr.fe-click').forEach(tr => { tr.onclick = () => feDrillSupplierBills(pay.rows[+tr.dataset.i]); });
  const setRange = () => { const f = $('#fePayFrom').value, t = $('#fePayTo').value; FE.payDates = f || t ? { from: f, to: t } : null; render(); };
  $('#fePayFrom').onchange = setRange; $('#fePayTo').onchange = setRange;
  const allDates = $('#fePayAll'); if (allDates) allDates.onclick = () => { FE.payDates = null; render(); };
  feWireRefUpload(el);
}
function feDrillSupplierBills(r) {
  const t = r.term;
  feModal(`${r.name} · open bills`, `${cnt(r.bills.length)} open · AED ${feAmt(r.open)}${r.overdue ? ` · ${feAmt(r.overdue)} overdue` : ''}${t ? ` · Terms: ${feTermsText(t)}${t.creditLimit ? `, limit ${feAmt(t.creditLimit)} (${pc(r.creditUsed, 0)} used)` : ''}` : ''}`,
    feTable([
      { label: 'Bill', val: b => b.number },
      { label: 'Date', val: b => hrDate(b.date) },
      { label: 'Due', val: b => hrDate(b.due) },
      { label: 'Branch', val: b => b.branch },
      { label: 'Total', num: true, val: b => feAmt(b.total) },
      { label: 'Balance', num: true, val: b => feAmt(b.balance) },
      { label: 'Days late', num: true, html: b => (b.late ? `<span class="fe-bad">${b.daysLate}</span>` : '<span class="muted">–</span>') }
    ], r.bills));
}
function feWireRefUpload(el) {
  $$('input[data-ref]', el).forEach(inp => { inp.onchange = () => { const f = inp.files && inp.files[0]; inp.value = ''; if (f) feUploadRef(inp.dataset.ref, f); }; });
}
// Reads the workbook here and sends only the parsed rows (no cheque numbers).
async function feUploadRef(kind, file) {
  const msg = t => { if (kind === 'items' || kind === 'recipes') { feInvMsg(t); return; } const m = $('#fe-ref-msg'); if (m) m.innerHTML = t; };
  try {
    if (typeof XLSX === 'undefined') throw new Error('The spreadsheet reader has not loaded; reload the page');
    msg(`Reading ${esc(file.name)}…`);
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
    let best = null, lastErr = '';
    // The terms sheet is named "Supplier Terms Master"; otherwise the sheet
    // with the most rows. The inventory master is read from any sheet with an
    // Item, SKU and Count unit header row.
    const names = wb.SheetNames.slice().sort((a, b) => (kind === 'terms' ? (/terms master/i.test(b) - /terms master/i.test(a)) : 0));
    for (const n of names) {
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, blankrows: false, defval: '' });
      let r;
      if (kind === 'terms') r = FHEntries.parseSupplierTerms(rows);
      else if (kind === 'items') r = FHEntries.parseInventoryMaster(rows);
      else if (kind === 'recipes') r = FHErp.parseRecipes(rows);
      else r = FHEntries.parsePriceList(rows);
      if (r.error) { lastErr = r.error; continue; }
      if (kind === 'terms' && /terms master/i.test(n)) { best = r; break; }
      if (!best || r.rows.length > best.rows.length) best = r;
    }
    if (!best) throw new Error(lastErr || 'No usable sheet');
    const res = await pinFetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ref: kind, rows: best.rows, fileName: file.name }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || 'HTTP ' + res.status);
    FE.ref[kind] = null;
    FE.priceIx = null;
    feLoadRef(kind);
    msg(`<span class="fe-ok">✓ Saved ${cnt(j.rows)} ${kind === 'terms' ? 'suppliers' : kind === 'items' ? 'inventory items' : kind === 'recipes' ? 'recipe rows' : 'items'} from ${esc(file.name)}.</span>`);
  } catch (e) {
    msg(`<span class="fe-bad">${esc(e.message)}</span>`);
  }
}
// Purchase lines behind a price-list tile: paid above the approved price, or
// bought from someone other than the recommended supplier.
function feDrillPriceCheck(kind) {
  const pcx = fePriceCheck();
  if (!pcx) return;
  const [a, b] = feRange();
  const lines = (kind === 'above' ? pcx.aboveLines.slice().sort((x, y) => y.extra - x.extra) : pcx.offLines.slice().sort((x, y) => y.spend - x.spend));
  const title = kind === 'above' ? 'Paid above the approved price' : 'Bought from a supplier other than the recommended one';
  const sub = `${shortDay(a)} – ${shortDay(b)} · ${cnt(lines.length)} bill lines · ${kind === 'above' ? `AED ${feAmt(pcx.above)} more than the approved price` : `AED ${feAmt(pcx.offList)} spent`} · ${cnt(pcx.lines.length)} of the range's lines matched to the price list (AED ${feAmt(pcx.checked)}). Prices ex-VAT per unit; a price under half or over twice the approved one is a different pack size and is left out.`;
  const head = [
    { label: 'Date', val: l => hrDate(l.p.date) },
    { label: 'Supplier', val: l => l.p.supplier },
    { label: 'Item on bill', html: l => `<a href="#" class="fe-ilink" data-item="${esc(l.p.item)}">${esc(l.p.item)}</a>` },
    { label: 'Price list item', val: l => l.approved.item + (l.approved.pack ? ` (${l.approved.pack})` : '') },
    { label: 'Qty', num: true, val: l => feQty(l.p.qty) },
    { label: 'Paid', num: true, val: l => fePrice(l.p.unitCost) },
    { label: 'Approved', num: true, html: l => fePrice(l.ref != null ? l.ref : l.approved.lowest) + (l.refFrom === 'supplier' ? ' <span class="muted small">its quote</span>' : '') },
    { label: 'Recommended', val: l => l.approved.recommended },
    { label: kind === 'above' ? 'Extra' : 'Spend', num: true, html: l => (kind === 'above' ? `<span class="fe-bad">${feAmt(l.extra)}</span>` : feAmt(l.spend)) }
  ];
  const total = kind === 'above' ? sum(lines, l => l.extra) : sum(lines, l => l.spend);
  const totalRow = `<tr class="fe-total"><td colspan="${head.length - 1}">Total, ${cnt(lines.length)} lines</td><td class="num">${kind === 'above' ? `<span class="fe-bad">${feAmt(total)}</span>` : feAmt(total)}</td></tr>`;
  feModal(title, sub, feTable(head, lines.slice(0, 500)).replace('</tbody></table>', totalRow + '</tbody></table>'));
  $('#kpiModal').classList.add('fe-wide');
  $$('#kpiModalBody .fe-ilink').forEach(x => { x.onclick = e => { e.preventDefault(); feDrillItem(x.dataset.item); }; });
}
// The approved price for an item of Items Bought (any of its names).
function feApprovedOf(it, ix) {
  if (!ix) return null;
  return FHEntries.approvedFor(it.name, ix) || it.names.map(n => FHEntries.approvedFor(n.name, ix)).find(Boolean) || null;
}
// "+12%" against the approved price, or "check pack size" outside 0.5–2×.
function feVsApproved(price, a) {
  if (!a || !(price > 0)) return '';
  const r = price / a.lowest;
  if (r < 0.5 || r > 2) return '<span class="fe-warn small" title="Under half or over twice the approved price: probably a different pack size">check pack size</span>';
  const d = r - 1;
  return Math.abs(d) <= FHEntries.ABOVE_TOL ? '<span class="fe-ok small">at list</span>' : `<span class="${d > 0 ? 'fe-bad' : 'fe-ok'} small">${d > 0 ? '+' : ''}${pc(d, 0)}</span>`;
}
