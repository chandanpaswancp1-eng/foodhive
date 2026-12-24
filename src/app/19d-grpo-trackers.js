// ---------- PO & invoice trackers (GRPO workbooks; rules in public/grpo.js) ----------
// The procurement team's item-wise workbooks (user, 9 Dec 2026). Kept whole
// per month; which invoices Zoho already has is decided here against Zoho's
// bill list (FHGrpo.dedupe), so only invoices Zoho lacks become purchases
// (badge GRPO), and an invoice booked in Zoho later drops out by itself.
// Nothing is added until Zoho's bill list has loaded: without it every
// invoice would read as new and Purchasing would count them twice.
FE.grpo = { index: null, months: {}, ver: 0, loading: false, failedAt: 0, cache: null, cacheKey: '' };
function feGrpoReset() { FE.grpo.index = null; FE.grpo.months = {}; FE.grpo.ver++; FE.grpo.cacheKey = ''; feMergedKey = ''; }
function feLoadGrpo() {
  const G = FE.grpo;
  if (G.loading || G.failedAt > Date.now() - 30000) return;
  if (!G.index) {
    G.loading = true;
    pinFetch('/api/entries?grpo=index', { cache: 'no-store' }).then(r => r.json()).then(j => { G.index = j && j.months ? j : { months: {} }; })
      .catch(() => { G.failedAt = Date.now(); })
      .finally(() => { G.loading = false; G.ver++; feMergedKey = ''; if (G.index) feLoadGrpo(); if (FE_PAGES.includes(S.page)) render(); });
    return;
  }
  const need = Object.keys(G.index.months).filter(m => !G.months[m]);
  if (!need.length) return;
  G.loading = true;
  Promise.all(need.map(m => pinFetch(`/api/entries?grpo=${m}`, { cache: 'no-store' }).then(r => r.json()).then(j => { G.months[m] = j && Array.isArray(j.lines) ? j : { month: m, lines: [] }; })))
    .catch(() => { G.failedAt = Date.now(); })
    .finally(() => { G.loading = false; G.ver++; feMergedKey = ''; if (FE_PAGES.includes(S.page)) render(); });
}
// Every saved line, the invoices across all months matched to Zoho bills,
// purchase rows for the ones Zoho lacks (by month) and the bill → PO links.
function feGrpo() {
  feLoadGrpo();
  const G = FE.grpo;
  const bills = S.zoho && Array.isArray(S.zoho.bills) && S.zoho.bills.length ? S.zoho.bills : null;
  const key = [G.ver, bills ? bills.length : 0, S.zoho && S.zoho.lastSync].join('|');
  if (G.cacheKey === key && G.cache) return G.cache;
  const months = Object.keys(G.months).sort();
  const lines = [];
  months.forEach(m => (G.months[m].lines || []).forEach(l => lines.push(Object.assign({ month: m }, l))));
  const out = { lines, months, ready: !!bills, dedupe: null, purchases: {}, links: new Map(), kitchens: new Map(), newCount: 0, newNet: 0 };
  if (bills && lines.length) {
    const d = FHGrpo.dedupe(FHGrpo.invoices(lines), bills);
    out.dedupe = d;
    out.links = FHGrpo.billLinks(d);
    out.kitchens = FHGrpo.billKitchens(d);
    FHGrpo.purchases(lines, d, 'x').forEach((r, i) => { const m = String(r.date || '').slice(0, 7); r.id = `g-${i}`; (out.purchases[m] = out.purchases[m] || []).push(r); });
    out.newCount = d.notInZoho.length; out.newNet = d.notInZoho.reduce((n, x) => n + x.net, 0);
  }
  G.cacheKey = key; G.cache = out;
  return out;
}
// Zoho's bills with the kitchen the tracker gives them where it matches one
// (copies; the stored bills are not changed). Every page that counts bills by
// kitchen reads these, so purchases, payables and PO match agree.
function feBillsK() {
  const bills = S.zoho && Array.isArray(S.zoho.bills) ? S.zoho.bills : null;
  if (!bills) return [];
  const g = feGrpo();
  if (FE.billsK && FE.billsK.src === bills && FE.billsK.g === g) return FE.billsK.out;
  const out = bills.map(b => { const k = g.kitchens.get(String(b.bill_id)); return k ? Object.assign({}, b, { kitchen: k }) : b; });
  FE.billsK = { src: bills, g, out };
  return out;
}
const feGrpoIn = (date, from, to) => (date || '') >= from && (date || '') <= to;
// Upload: read the workbook in the browser, preview, then save the month.
async function feUploadGrpo(file) {
  let p;
  try {
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const sheets = {};
    wb.SheetNames.forEach(n => { sheets[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null }); });
    p = FHGrpo.parse(sheets, file.name);
  } catch (e) { p = { error: 'Could not read the file: ' + (e && e.message || e) }; }
  if (p.error) { feModal('Upload PO & invoice tracker', esc(file.name), `<p class="fe-bad">${esc(p.error)}</p>`); return; }
  const bills = S.zoho && Array.isArray(S.zoho.bills) ? S.zoho.bills : [];
  const d = FHGrpo.dedupe(FHGrpo.invoices(p.lines), bills);
  const pos = FHGrpo.purchaseOrders(p.lines, (FE.zoho.pos && FE.zoho.pos.history) || []);
  const v = FHGrpo.variance(p.lines);
  const had = FE.grpo.index && FE.grpo.index.months && p.month ? FE.grpo.index.months[p.month] : null;
  const html = `<div class="grpo-prev">
    <p><label>Month <input type="month" id="grpoMonth" value="${esc(p.month || '')}"></label> <span class="muted small">read from the ${esc(p.monthFrom || '—')}${had ? ` · <b>replaces</b> the saved ${esc(had.fileName || 'copy')} (${cnt(had.lines)} lines)` : ''}</span></p>
    <ul class="grpo-facts">
      <li><b>${cnt(p.lines.length)}</b> line${p.lines.length === 1 ? '' : 's'} from sheet ${esc(p.sheets.join(', '))}${p.skipped ? ` · ${cnt(p.skipped)} total/blank rows skipped` : ''}</li>
      <li><b>${cnt(d.invoices.length)}</b> invoice${d.invoices.length === 1 ? '' : 's'}: <b>${cnt(d.inZoho.length)}</b> already in Zoho (left out), <b>${cnt(d.notInZoho.length)}</b> not in Zoho (AED ${feAmt(d.notInZoho.reduce((n, x) => n + x.net, 0))} ex-VAT, added to purchases)${d.drafts.length ? `, ${cnt(d.drafts.length)} draft (never counted)` : ''}${bills.length ? '' : ' <span class="fe-bad">· Zoho bills are not loaded yet, so every invoice reads as new here; the page checks again once they load</span>'}</li>
      <li><b>${cnt(pos.length)}</b> purchase order${pos.length === 1 ? '' : 's'} (${cnt(pos.filter(x => x.inZoho).length)} also in Zoho's PO history)</li>
      <li>PO vs invoice: ${cnt(v.compared)} line${v.compared === 1 ? ' carries' : 's carry'} both · AED ${feAmt(v.above)} invoiced above the PO price · ${cnt(v.short)} short, ${cnt(v.over)} over</li>
      ${p.fixedDates.map(f => `<li class="fe-warn">Date corrected: ${esc(f.supplier)} ${esc(f.no || '')} ${esc(f.from)} → ${esc(f.to)} (a year off from the workbook's month)</li>`).join('')}
    </ul>
    ${d.notInZoho.length ? feTable([{ label: 'Date', val: x => hrDate(x.date) }, { label: 'Supplier', val: x => x.supplier }, { label: 'Invoice', val: x => x.invNo }, { label: 'Lines', num: true, val: x => cnt(x.lines.length) }, { label: 'Net (AED)', num: true, val: x => feAmt(x.net) }], d.notInZoho) : '<p class="muted small">Every invoice in this workbook is already a Zoho bill.</p>'}
    <p><button type="button" class="btn-yellow" id="grpoSave">Save ${esc(p.month || 'month')}</button> <span class="small muted" id="grpoMsg"></span></p>
  </div>`;
  feModal('Upload PO & invoice tracker', esc(file.name), html);
  $('#kpiModal').classList.add('fe-wide');
  $('#grpoSave').onclick = async () => {
    const month = $('#grpoMonth').value, msg = $('#grpoMsg');
    const body = { grpo: { month, fileName: file.name, lines: p.lines } };
    const err = FHGrpo.validate(body);
    if (err) { msg.textContent = err; msg.className = 'small fe-bad'; return; }
    $('#grpoSave').disabled = true; msg.textContent = 'Saving…'; msg.className = 'small muted';
    try {
      const r = await pinFetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok || !j.ok) throw new Error(j && j.error || r.status);
      msg.textContent = `Saved ${month}: ${cnt(j.summary.lines)} lines.`; msg.className = 'small fe-ok';
      feGrpoReset(); FE.ver++; render();
    } catch (e) { msg.textContent = 'Not saved: ' + (e && e.message || e); msg.className = 'small fe-bad'; $('#grpoSave').disabled = false; }
  };
}
async function feDeleteGrpo(month) {
  const r = await pinFetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ grpo: { month, delete: true } }) });
  if (r.ok) { feGrpoReset(); FE.ver++; render(); }
}
// The GRPO section on POs & Invoices: PO vs Invoice on the invoice view, PO
// history on the PO view; both follow the dates and the Branch filter.
function feRenderGrpo(inv) {
  const el = $('#grpoPanel');
  if (!el) return;
  const g = feGrpo();
  const [from, to] = feRange();
  const ks = feKitchens();
  const inK = b => ks.includes(FHGrpo.branchOf(b));
  const ix = (FE.grpo.index && FE.grpo.index.months) || {};
  const saved = Object.keys(ix).sort();
  const savedList = saved.length ? saved.map(m => `<span class="grpo-chip" title="${esc(ix[m].fileName || '')} · ${cnt(ix[m].lines)} lines · saved ${ix[m].savedAt ? new Date(ix[m].savedAt).toLocaleString() : ''}">${esc(FHPnlReport.monLabel(m))} <button type="button" class="fe-ico" data-gdel="${m}" title="Delete this month's tracker" aria-label="Delete ${esc(m)}">✕</button></span>`).join(' ') : '<span class="muted small">none saved yet</span>';
  const head = `<div class="grpo-bar"><b>PO & invoice trackers (GRPO)</b> <span class="small muted">months saved:</span> ${savedList}
    <label class="btn-yellow grpo-up" title="The procurement team's item-wise PO & invoice workbook for a month (.xlsx); uploading a month again replaces it">⤒ Upload GRPO<input type="file" accept=".xlsx,.xls" id="grpoFile" hidden></label>
    ${g.ready && g.newCount ? `<span class="small muted">· ${cnt(g.newCount)} invoices not in Zoho (AED ${feAmt(g.newNet)}) are in Purchasing with the badge GRPO</span>` : ''}</div>`;
  let body = '';
  const lines = g.lines.filter(l => inK(l.branch));
  if (!saved.length) body = '<p class="fe-empty">Upload the team\'s monthly PO & invoice workbook to compare PO and invoice prices and quantities, see every PO\'s lines, and link invoices to their POs for PO Match %.</p>';
  else if (inv) {
    const v = FHGrpo.variance(lines.filter(l => feGrpoIn(l.invDate || l.poDate, from, to)));
    const sup = v.bySupplier;
    body = feDocSection({
      id: 'fe-grpo-var', title: 'PO vs Invoice', panel: `Lines with both a PO and an invoice, invoiced ${shortDay(from)}${from === to ? '' : ' – ' + shortDay(to)}`,
      sub: 'From the team\'s PO & invoice trackers: the invoice price against the PO price, and the quantity invoiced against the quantity ordered. A price over twice or under half the PO price is taken as a different pack size and left out.',
      tiles: feDocTiles([
        { k: 'PO Lines Compared', v: cnt(v.compared), sub: v.pack ? `${cnt(v.pack)} pack-size differences left out` : 'lines with PO and invoice' },
        { k: 'Invoiced above PO Price', v: 'AED ' + money(v.above), sub: `${cnt(v.aboveLines)} lines · AED ${money(-v.below)} below on ${cnt(v.belowLines)}`, badge: v.above > 0 ? 'Recover or approve' : 'At PO price', tone: v.above > 0 ? 'bad' : 'ok' },
        { k: 'Qty Short / Over', v: `${cnt(v.short)} / ${cnt(v.over)}`, sub: `AED ${money(v.shortValue)} ordered and not invoiced`, badge: v.short ? 'Check deliveries' : '', tone: v.short ? 'warn' : 'ok' }
      ]),
      table: sup.length ? `<div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Supplier</th><th scope="col" class="num">Lines</th><th scope="col" class="num">Above PO (AED)</th><th scope="col" class="num">Below PO (AED)</th><th scope="col" class="num">Short</th><th scope="col" class="num">Over</th><th scope="col" class="num">Short value (AED)</th></tr></thead><tbody>${sup.map((r, i) => `<tr class="fe-click" data-gi="${i}" title="List this supplier's lines"><td>${esc(r.supplier)}</td><td class="num">${cnt(r.lines)}</td><td class="num ${r.above > 0 ? 'fe-bad' : ''}">${feAmt(r.above)}</td><td class="num">${feAmt(r.below)}</td><td class="num">${cnt(r.short)}</td><td class="num">${cnt(r.over)}</td><td class="num">${feAmt(r.shortValue)}</td></tr>`).join('')}</tbody><tr class="fe-total"><td>Total</td><td class="num">${cnt(v.compared)}</td><td class="num">${feAmt(v.above)}</td><td class="num">${feAmt(v.below)}</td><td class="num">${cnt(v.short)}</td><td class="num">${cnt(v.over)}</td><td class="num">${feAmt(v.shortValue)}</td></tr></table></div>`
        : '<div class="fe-cons-empty"><p>No tracker lines with both a PO and an invoice in these dates.</p></div>'
    });
    el.innerHTML = head + body;
    const rowsOf = s => v.rows.filter(r => FHEntries.sameParty(r.supplier, s.supplier) || r.supplier === s.supplier);
    $$('tr[data-gi]', el).forEach(tr => { tr.onclick = () => { const s = sup[+tr.dataset.gi]; feModal(`${esc(s.supplier)} · PO vs invoice`, `${cnt(s.lines)} lines · AED ${feAmt(s.above)} above the PO price`, feTable([
      { label: 'Invoiced', val: r => hrDate(r.date) }, { label: 'PO', val: r => r.poNo }, { label: 'Invoice', val: r => r.invNo }, { label: 'Item', val: r => r.item }, { label: 'UOM', val: r => r.uom || '' },
      { label: 'PO qty', num: true, val: r => (r.poQty == null ? '' : r.poQty) }, { label: 'Inv. qty', num: true, val: r => r.invQty }, { label: 'PO price', num: true, val: r => fePrice(r.poPrice) }, { label: 'Inv. price', num: true, val: r => fePrice(r.invPrice) },
      { label: 'Price diff (AED)', num: true, html: r => (r.pack ? '<span class="muted">pack size</span>' : feVar(r.price)) }
    ], rowsOf(s))); $('#kpiModal').classList.add('fe-wide'); }; });
    const csv = el.querySelector('[data-csv="fe-grpo-var"]');
    if (csv) csv.onclick = () => feCsvDownload(`FoodHive-PO-vs-Invoice-${from}-to-${to}.csv`, ['Invoice date', 'Supplier', 'Branch', 'PO', 'Invoice', 'Item', 'UOM', 'PO qty', 'Invoice qty', 'PO unit price', 'Invoice unit price', 'Price difference (AED)', 'Qty difference', 'Pack size difference'],
      v.rows.map(r => [r.date || '', r.supplier, r.branch, r.poNo, r.invNo, r.item, r.uom || '', r.poQty == null ? '' : r.poQty, r.invQty, r.poPrice, r.invPrice, r.price, r.qty == null ? '' : r.qty, r.pack ? 'yes' : '']));
  } else {
    const hist = ((FE.zoho.pos && FE.zoho.pos.history) || []).concat(Object.values((FE.zoho.pos && FE.zoho.pos.pos) || {}));
    const pos = FHGrpo.purchaseOrders(lines, hist).filter(p => feGrpoIn(p.date, from, to));
    const sumOf = f => pos.reduce((n, p) => n + f(p), 0);
    body = feDocSection({
      id: 'fe-grpo-pos', title: 'PO History', panel: `Purchase orders dated ${shortDay(from)}${from === to ? '' : ' – ' + shortDay(to)} in the trackers`,
      sub: 'Every PO in the team\'s PO & invoice trackers with its lines, including POs Zoho has closed or billed (Zoho\'s own list keeps only open POs and headers). Invoiced = the invoice lines written against the PO.',
      tiles: feDocTiles([
        { k: 'POs in Trackers', v: cnt(pos.length), sub: `${cnt(pos.filter(p => p.inZoho).length)} also in Zoho` },
        { k: 'PO Value', v: 'AED ' + money(sumOf(p => p.poNet)), sub: 'ex-VAT' },
        { k: 'Invoiced against POs', v: 'AED ' + money(sumOf(p => p.invNet)), sub: `AED ${money(sumOf(p => p.open))} ordered, not invoiced` }
      ]),
      table: pos.length ? `<div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">PO</th><th scope="col">Date</th><th scope="col">Supplier</th><th scope="col">Branch</th><th scope="col">Status</th><th scope="col" class="num">Lines</th><th scope="col" class="num">PO value (AED)</th><th scope="col" class="num">Invoiced (AED)</th><th scope="col" class="num">Not invoiced (AED)</th><th scope="col">Invoices</th></tr></thead><tbody>${pos.slice(0, 1000).map((p, i) => `<tr class="fe-click" data-pi="${i}" title="Show this PO's lines"><td>${esc(p.number)}${p.inZoho ? ' <span class="fe-ro fe-ro-z" title="Also in Zoho">Zoho</span>' : ''}</td><td>${p.date ? hrDate(p.date) : '–'}</td><td>${esc(p.supplier)}</td><td>${esc(p.branch)}</td><td>${esc(p.status || (p.zoho && p.zoho.status) || '')}</td><td class="num">${cnt(p.lines.length)}</td><td class="num">${feAmt(p.poNet)}</td><td class="num">${feAmt(p.invNet)}</td><td class="num">${p.open > 0.5 ? feAmt(p.open) : '–'}</td><td>${esc(p.invoices.slice(0, 3).join(', '))}${p.invoices.length > 3 ? '…' : ''}</td></tr>`).join('')}</tbody><tr class="fe-total"><td colspan="6">Total · ${cnt(pos.length)} POs</td><td class="num">${feAmt(sumOf(p => p.poNet))}</td><td class="num">${feAmt(sumOf(p => p.invNet))}</td><td class="num">${feAmt(sumOf(p => p.open))}</td><td></td></tr></table></div>`
        : '<div class="fe-cons-empty"><p>No tracker POs dated in these dates for this branch.</p></div>'
    });
    el.innerHTML = head + body;
    $$('tr[data-pi]', el).forEach(tr => { tr.onclick = () => { const p = pos[+tr.dataset.pi]; feModal(`PO ${esc(p.number)} · ${esc(p.supplier)}`, `${p.date ? hrDate(p.date) : ''} · ${esc(p.branch)} · AED ${feAmt(p.poNet)} ordered, AED ${feAmt(p.invNet)} invoiced`, feTable([
      { label: 'Item', val: l => l.item }, { label: 'UOM', val: l => l.uom || '' }, { label: 'PO qty', num: true, val: l => (l.poQty == null ? '' : l.poQty) }, { label: 'PO price', num: true, val: l => (l.poPrice == null ? '' : fePrice(l.poPrice)) }, { label: 'PO net', num: true, val: l => (l.poNet == null ? '' : feAmt(l.poNet)) },
      { label: 'Invoice', val: l => l.invNo || '' }, { label: 'Inv. qty', num: true, val: l => (l.invQty == null ? '' : l.invQty) }, { label: 'Inv. price', num: true, val: l => (l.invPrice == null ? '' : fePrice(l.invPrice)) }, { label: 'Inv. net', num: true, val: l => (l.invNet == null ? '' : feAmt(l.invNet)) }
    ], p.lines)); $('#kpiModal').classList.add('fe-wide'); }; });
    const csv = el.querySelector('[data-csv="fe-grpo-pos"]');
    if (csv) csv.onclick = () => feCsvDownload(`FoodHive-PO-History-${from}-to-${to}.csv`, ['PO', 'PO date', 'Supplier', 'Branch', 'Status', 'Item', 'UOM', 'PO qty', 'PO unit price', 'PO net (AED)', 'Invoice', 'Invoice qty', 'Invoice unit price', 'Invoice net (AED)'],
      [].concat(...pos.map(p => p.lines.map(l => [p.number, p.date || '', p.supplier, p.branch, p.status || '', l.item, l.uom || '', l.poQty == null ? '' : l.poQty, l.poPrice == null ? '' : l.poPrice, l.poNet == null ? '' : l.poNet, l.invNo || '', l.invQty == null ? '' : l.invQty, l.invPrice == null ? '' : l.invPrice, l.invNet == null ? '' : l.invNet]))));
  }
  if (!saved.length) el.innerHTML = head + body;
  const f = $('#grpoFile');
  if (f) f.onchange = () => { const x = f.files && f.files[0]; f.value = ''; if (x) feUploadGrpo(x); };
  $$('[data-gdel]', el).forEach(b => { b.onclick = e => { e.stopPropagation(); const m = b.dataset.gdel; if (b.dataset.arm) feDeleteGrpo(m); else { b.dataset.arm = '1'; b.textContent = 'Delete?'; setTimeout(() => { if (b.isConnected) { delete b.dataset.arm; b.textContent = '✕'; } }, 4000); } }; });
}

// Wire consolidated report into renderProcSales dashboard grid
// Rules in FHEntries (parseInventory, valueInventory, inventoryStock). The
// team's Excel count is read in the browser, its location and month are read
// from the file and confirmed, every item is valued at the dashboard's prices
// (last price paid up to the count date, else the approved list, else the
// sheet's own Unit cost), and the saved count becomes that month's closing
// stock per category, so Cost of Goods uses it. Uploading again replaces it.
FE.inv = { index: null, months: {}, ver: 0, loading: false, loc: null, month: null, view: 'all', open: null };
function feInvReset() { FE.inv.index = null; FE.inv.months = {}; FE.inv.ver++; feMergedKey = ''; }
function feLoadInv() {
  const I = FE.inv;
  if (I.loading || I.failedAt > Date.now() - 30000) return;
  if (!I.index) {
    I.loading = true;
    pinFetch('/api/entries?inv=index', { cache: 'no-store' }).then(r => r.json()).then(j => { I.index = j && j.months ? j : { months: {} }; })
      .catch(() => { I.failedAt = Date.now(); })
      .finally(() => { I.loading = false; I.ver++; if (I.index) feLoadInv(); if (FE_PAGES.includes(S.page)) render(); });
    return;
  }
  const need = Object.keys(I.index.months).filter(m => !I.months[m]);
  if (!need.length) return;
  I.loading = true;
  Promise.all(need.map(m => pinFetch(`/api/entries?inv=${m}`, { cache: 'no-store' }).then(r => r.json()).then(j => { I.months[m] = j && j.counts ? j : { month: m, counts: {} }; })))
    .catch(() => { I.failedAt = Date.now(); })
    .finally(() => { I.loading = false; I.ver++; if (FE_PAGES.includes(S.page)) render(); });
}
// A typed stock row for the same location and category wins over the count.
function feStockWithInventory(m, typed) {
  const inv = FHEntries.inventoryStock(FE.inv.months[m]);
  const have = new Set(typed.map(r => r.location + '|' + r.category));
  return typed.concat(inv.filter(r => !have.has(r.location + '|' + r.category)));
}
function feInvCountTab() {
  const I = FE.inv;
  if (!I.index) return null;
  return Object.values(I.index.months).reduce((a, m) => a + Object.keys(m).length, 0);
}
// Every purchase line for one location, all months (Items Bought's source).
function feInvCatalog(loc) {
  const rows = Object.values(feProcDocs()).flatMap(d => d.purchases || []).filter(r => r.location === loc);
  return FHEntries.itemCatalog(rows);
}
const feMonthEnd = m => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
// Count plan: how the branch will count in the inventory sheet this month.
// Built from the catalog (items bought) plus the last saved count (opening)
// and this month's purchases (received). Synchronous once purchases load.
function feInvCountPlan(loc, month) {
  const start = month + '-01';
  const end = feMonthEnd(month);
  // Uniforms and equipment booked to cost of goods are not stock to count.
  const items = (feInvCatalog(loc) && feInvCatalog(loc).items || []).filter(it => it.category !== FHEntries.NONFOOD_CAT && (it.history || []).some(x => x.date <= end));
  const prevM = Object.keys(FE.inv.months).filter(m => m < month && FE.inv.months[m].counts && FE.inv.months[m].counts[loc]).sort().pop();
  const prev = prevM ? FE.inv.months[prevM].counts[loc].rows : [];
  const prevBy = new Map(prev.map(r => [FHEntries.itemKey(r.matched || r.item), r]));
  const catOrder = ['Meat & Poultry','Seafood','Dairy','Vegetables & Fruit','Dry Goods','Beverages','Other Food','Packaging','Cleaning & Disposables','Non-food (booked to COGS)'];
  const byCat = {};
  let totalReceived = 0;
  items.forEach(it => {
    const u = it.mainUnit;
    const [unit] = String(u || 'unit').split(' · ');
    const received = (it.history || []).filter(h => h.location === loc && h.date >= start && h.date <= end && h.unit === u).reduce((a, h) => a + h.qty, 0);
    const p = prevBy.get(FHEntries.itemKey(it.name));
    let opening = null;
    if (p) opening = p.basis === 'sheet' || p.qtyInUnit == null ? p.qty : p.qtyInUnit;
    const cat = it.category || 'Other Food';
    if (!byCat[cat]) byCat[cat] = [];
    byCat[cat].push({ item: it.name, uom: unit, pack: FHEntries.packOf(it.name) || '', opening: opening == null ? null : Math.round(opening * 1000) / 1000, received: received ? Math.round(received * 1000) / 1000 : null });
    // In money: quantities in kg, units and boxes cannot be added up.
    totalReceived += (it.history || []).filter(h => h.location === loc && h.date >= start && h.date <= end).reduce((a, h) => a + (h.spend || 0), 0);
  });
  const categories = Object.entries(byCat).map(([cat, rows]) => ({ cat, rows }))
    .sort((a, b) => catOrder.indexOf(a.cat) - catOrder.indexOf(b.cat) || a.cat.localeCompare(b.cat));
  return { categories, totalItems: items.length, totalReceived: Math.round(totalReceived * 100) / 100 };
}
const feInvBasis = r => r.basis === 'last' ? `last paid ${r.priceDate ? shortDay(r.priceDate) : ''}${r.supplier ? ' · ' + esc(r.supplier) : ''}` : r.basis === 'approved' ? 'approved price list (lowest quote, not paid)' : r.basis === 'sheet' ? 'unit cost in the sheet' : '';
const feInvStatus = r => r.status === 'valued' ? '' : r.status === 'unit' ? `<span class="fe-warn" title="Bought as ${esc(r.unitsBought || '')}">unit differs</span>` : '<span class="fe-warn">no price</span>';
// The tab's status line survives the redraws that loading POs or counts cause.
function feInvMsg(t) { FE.inv.msg = t; const m = $('#fe-inv-msg'); if (m) m.innerHTML = t; }
// Inventory Valuation built from the dashboard's own data (FHEntries.inventoryValuation):
// every item bought, both kitchens, with the team's uploaded master on top. null until
// every month's purchases are loaded. Cached until an input changes.
let feIvKey = '', feIvVal = null;
function feInvValuation() {
  if (!feAllProcReady()) return null;
  feLoadPos(); feLoadRef('prices'); feLoadRef('items');
  const purchases = Object.values(feProcDocs()).flatMap(d => d.purchases || []).filter(r => r.location !== 'Group' && r.category !== FHEntries.NONFOOD_CAT);
  const counts = {};
  FHEntries.BRANCHES.forEach(b => {
    const m = Object.keys(FE.inv.months).filter(k => FE.inv.months[k].counts && FE.inv.months[k].counts[b]).sort().pop();
    if (m) counts[b] = { month: m, rows: FE.inv.months[m].counts[b].rows || [] };
  });
  const pos = (FE.zoho.pos && FE.zoho.pos.pos) || [];
  const key = [purchases.length, FE.ver, pos.length, FE.ref.prices && FE.ref.prices.savedAt, FE.ref.items && FE.ref.items.savedAt, FE.inv.ver, dkey(Date.now())].join('|');
  if (key === feIvKey && feIvVal) return feIvVal;
  feIvVal = FHEntries.inventoryValuation({
    purchases, poLines: pos.flatMap(p => p.lines || []), priceList: (FE.ref.prices && FE.ref.prices.rows) || [],
    counts, uploaded: (FE.ref.items && FE.ref.items.rows) || [], today: dkey(Date.now())
  });
  feIvVal.counts = counts;
  feIvKey = key;
  return feIvVal;
}
// The master the count sheet and count valuation use: the dashboard's valuation, else the upload.
const feInvMaster = () => { const v = feInvValuation(); return v ? v.rows : ((FE.ref.items && FE.ref.items.rows) || []); };
const IV = { q: '', cat: 'All', view: 'all' };
// A saved-at stamp (ms or ISO) as "7 Dec 2026".
const fbDate = t => { const d = new Date(typeof t === 'number' || /^\d+$/.test(String(t)) ? +t : t); return isNaN(d) ? '' : d.toLocaleDateString('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', year: 'numeric' }); };
function feRenderInvValuation(host) {
  if (!host) return;
  const v = feInvValuation();
  if (!v) { host.innerHTML = '<div class="hr-h">Inventory Valuation</div><p class="muted small">Loading every month\'s purchases…</p>'; return; }
  const S2 = v.summary;
  const ks = feKitchens();
  const brs = Object.keys(v.stockValue).filter(b => ks.includes(b));
  const stockSel = brs.reduce((a, b) => a + (v.stockValue[b] || 0), 0);
  const cats = [...new Set(v.rows.map(r => r.cat))];
  const q = IV.q.trim().toLowerCase();
  const list = v.rows.filter(r => (IV.cat === 'All' || r.cat === IV.cat) && (IV.view === 'all' || (IV.view === 'review' ? r.review : IV.view === 'team' ? (r.overrides.length || r.source === 'team') : r.aboveApproved)) && (!q || (r.item + ' ' + r.sku + ' ' + r.supplier).toLowerCase().includes(q)));
  const im = FE.ref.items;
  const up = im && im.rows && im.rows.length ? `item master uploaded${im.savedAt ? ' ' + fbDate(im.savedAt) : ''} (${cnt(im.rows.length)} rows): ${cnt(S2.team)} item${S2.team === 1 ? '' : 's'} corrected by the team` : 'no corrections uploaded yet';
  const cnt1 = (r, b) => (r.count && r.count[b] ? `${feQty(r.count[b].qty)} · ${feAmt(r.count[b].value)}` : '–');
  host.innerHTML = `<div class="iv-head"><div><div class="hr-h" style="margin:0">Inventory Valuation</div>
      <p class="small muted" style="margin:2px 0 0">Item master built from every bill line, both kitchens: count unit, pack and cost per count unit at the last price paid (ex-VAT). ${esc(up)}.</p></div>
      <div class="iv-act"><button type="button" class="btn-yellow" id="iv-dl" title="Download the Inventory Valuation workbook: item master, stock valuation, summary, items to review">⤓ Inventory Valuation</button></div></div>
    <div class="fe-inv-kpis">
      <div class="fe-inv-kpi"><span>Items in the valuation</span><b>${cnt(S2.items)}</b><small>${cats.length} categories</small></div>
      <div class="fe-inv-kpi"><span>Pack verified</span><b>${cnt(S2.verified)}</b><small>${pc(S2.verified / (S2.items || 1), 0)} · count unit from a real size</small></div>
      <div class="fe-inv-kpi iv-warn"><span>Needs review</span><b>${cnt(S2.review)}</b><small>pack unknown or doubtful</small></div>
      <div class="fe-inv-kpi"><span>Stock at last count</span><b>${stockSel ? 'AED ' + feAmt(stockSel) : '–'}</b><small>${brs.length ? brs.map(b => `${b === 'Motor City' ? 'MC' : 'JD'} ${feAmt(v.stockValue[b])} (${esc(feMonthName(v.counts[b].month))})`).join(' | ') : 'no count saved'}</small></div>
      <div class="fe-inv-kpi"><span>Last bought above approved</span><b>${cnt(S2.aboveApproved)}</b><small>items vs the price list</small></div>
    </div>
    <div class="fe-inv-bar">
      <label><span class="fe-inv-bar-label">Category</span><select id="iv-cat"><option>All</option>${cats.map(c => `<option${c === IV.cat ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      <label><span class="fe-inv-bar-label">Search</span><input type="search" id="iv-q" value="${esc(IV.q)}" placeholder="Item, SKU or supplier"></label>
      <div class="fe-subtabs" style="margin:0">${[['all', 'All', S2.items], ['review', 'Needs review', S2.review], ['team', 'Corrected by team', S2.team], ['above', 'Above approved', S2.aboveApproved]].map(([k, l, n]) => `<button type="button" class="fe-subtab${IV.view === k ? ' on' : ''}" data-iv="${k}">${l} <span class="fe-tab-n">${cnt(n)}</span></button>`).join('')}</div>
    </div>
    <div class="tbl-wrap iv-tbl"><table class="fe-table"><thead><tr><th scope="col">SKU</th><th scope="col">Item</th><th scope="col">Category</th><th scope="col">Bought as</th><th scope="col">Count unit</th><th scope="col" class="num">Qty / pack</th><th scope="col" class="num">Last price / pack</th><th scope="col" class="num">Cost / count unit</th><th scope="col">Last bought</th><th scope="col">Supplier</th>${brs.map(b => `<th scope="col" class="num">${esc(b)} last count</th>`).join('')}<th scope="col">Flags</th></tr></thead><tbody>${
      list.map((r, i) => `<tr class="fe-click${r.review ? ' iv-review' : ''}" data-ivi="${i}"><td class="small">${esc(r.sku)}</td><td><b>${esc(r.item)}</b></td><td class="small">${esc(r.cat)}</td><td class="small">${esc(r.purchaseUom || '')}${r.purchasePack ? ' · ' + esc(r.purchasePack) : ''}</td><td><b>${esc(r.countUnit)}</b></td><td class="num">${r.qtyPerPack != null ? feQty(r.qtyPerPack) : '–'}</td><td class="num">${r.pricePerPack != null ? fePrice(r.pricePerPack) : '–'}</td><td class="num">${r.pricePerCount != null ? fePrice(r.pricePerCount) : '–'}</td><td class="small">${r.lastPurchase ? hrDate(r.lastPurchase) : ''}</td><td class="small">${esc(r.supplier || '')}</td>${brs.map(b => `<td class="num small">${cnt1(r, b)}</td>`).join('')}<td class="small iv-flags" title="${esc(r.flags)}">${r.overrides.length ? '<span class="fe-ok">team</span> ' : ''}${esc(r.flags)}</td></tr>`).join('') || `<tr><td colspan="${11 + brs.length}" class="fe-empty-cell">No items match.</td></tr>`
    }</tbody></table></div>
    <p class="small muted">To correct a pack: download the Inventory Valuation, change Count unit / Qty per pack in the yellow cells and upload it with ⤒ Item master above. Your values win from then on; new items keep being added.</p>`;
  $('#iv-cat', host).onchange = e => { IV.cat = e.target.value; feRenderInvValuation(host); };
  const qi = $('#iv-q', host);
  qi.oninput = () => { clearTimeout(IV.t); IV.t = setTimeout(() => { IV.q = qi.value; feRenderInvValuation(host); const n = $('#iv-q', host); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); };
  $$('[data-iv]', host).forEach(b => { b.onclick = () => { IV.view = b.dataset.iv; feRenderInvValuation(host); }; });
  $$('tr[data-ivi]', host).forEach(tr => { tr.onclick = () => { const r = list[+tr.dataset.ivi]; if (r && r.source !== 'team') feDrillItem(r.key); }; });
  $('#iv-dl', host).onclick = () => feInvValSheet();
  pageRows($('.iv-tbl table', host), { key: 'fe-iv' });
}
async function feInvValSheet() {
  const msg = feInvMsg;
  try {
    msg('Loading purchase history…');
    await feInvReady();
    for (let i = 0; i < 40 && (!FE.zoho.pos || !FE.ref.prices); i++) await new Promise(r => setTimeout(r, 250));
    const v = feInvValuation();
    if (!v) throw new Error('Purchases are still loading; try again');
    const ExcelJS = await feLoadExcelJS();
    const labels = {};
    Object.entries(v.counts).forEach(([b, c]) => { labels[b] = `count of ${feMonthName(c.month)}`; });
    const wb = FHInvVal.build(ExcelJS, Object.assign({}, v, { labels }));
    const buf = await wb.xlsx.writeBuffer();
    const name = `FoodHive-Inventory-Valuation-${v.today}.xlsx`;
    if (FE.invCapture) { FE.invCapture({ buf, model: v, name }); FE.invCapture = null; }
    else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    }
    msg(`<span class="fe-ok">✓ Inventory Valuation: ${cnt(v.summary.items)} items, ${cnt(v.summary.review)} to review, stock AED ${feAmt(v.summary.stockTotal)}.</span>`);
  } catch (e) { msg(`<span class="fe-bad">${esc(e.message)}</span>`); }
}
// Live stock estimate per kitchen (FHErp): the last count, less what the sales
// since have used through the recipes; at the last count, the variance is the
// counted quantity less what the count before, plus its sales, had left.
function feLiveStockHtml() {
  const head = '<div class="panel fe-live" id="fe-live-stock" style="margin-top:14px"><div class="panel-head"><b>Live stock estimate</b> <span class="small muted">last count less what the sales since have used (recipes); variance = what the last count found against the estimate before it</span></div>';
  const rec = FE.ref.recipes;
  if (!rec || !Array.isArray(rec.rows)) return head + '<p class="muted small">Loading the recipes…</p></div>';
  if (!rec.rows.length) return head + '<p class="muted small">No recipe sheet yet. Upload one with ⤒ Recipes (menu item, ingredient, qty, unit). Until then no stock is estimated.</p></div>';
  const index = FHErp.recipeIndex(rec.rows);
  const okOrders = new Set((S.orders || []).filter(o => !o.cancelled).map(o => o.id));
  const lines = (S.lineItems || []).filter(x => x.type === 'Menu Item' && okOrders.has(x.orderId));
  const months = Object.keys(FE.inv.months || {}).sort().reverse();
  const f = n => (n == null || !isFinite(n) ? '–' : (+n).toLocaleString('en', { maximumFractionDigits: 2 }));
  let out = head;
  ['Motor City', 'Jaddaf'].forEach(loc => {
    const counts = months.map(m => FE.inv.months[m] && FE.inv.months[m].counts && FE.inv.months[m].counts[loc]).filter(c => c && c.countedOn && c.rows);
    if (!counts.length) { out += `<p class="small"><b>${esc(loc)}</b> · no count saved yet</p>`; return; }
    const last = counts[0], prev = counts[1] || null;
    const ll = lines.filter(x => x.location === loc).map(x => ({ item: x.item, qty: x.qty, location: loc, day: dkey(x.at) }));
    const { use, unmatched } = FHErp.usage(ll.filter(l => l.day > last.countedOn), index, { location: loc });
    const stock = FHErp.stockAt(last.rows.map(r => ({ location: loc, item: r.item, qty: r.qty, uom: r.uom })), use);
    // Variance at the last count: what the count before, plus the sales in between, should have left.
    const prevEst = new Map();
    if (prev) {
      const { use: u2 } = FHErp.usage(ll.filter(l => l.day > prev.countedOn && l.day <= last.countedOn), index, { location: loc });
      FHErp.stockAt(prev.rows.map(r => ({ location: loc, item: r.item, qty: r.qty, uom: r.uom })), u2).forEach(x => { if (x.status === 'ok') prevEst.set(FHErp.ingKey(x.item) + '|' + x.dim, x.estimate); });
    }
    const rows = stock.map(x => {
      const u = FHErp.unitOf(last.rows.find(r => r.item === x.item).uom);
      const cu = u ? u.f : 1;
      const pe = x.status === 'ok' && prev ? prevEst.get(FHErp.ingKey(x.item) + '|' + x.dim) : null;
      const varBase = pe != null ? x.counted_base - pe : null;
      return { item: x.item, status: x.status, counted: x.counted, used: x.status === 'ok' ? x.used / cu : null, estimate: x.status === 'ok' ? x.estimate / cu : null, variance: varBase != null ? varBase / cu : null };
    }).sort((a, b) => String(a.item).localeCompare(String(b.item)));
    const sizeless = rows.filter(r => r.status !== 'ok').length;
    const un = [...unmatched.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    out += `<p class="small" style="margin:8px 0 4px"><b>${esc(loc)}</b> · last count ${esc(hrDate(last.countedOn))}${prev ? ` · variance against the count before (${esc(hrDate(prev.countedOn))})` : ' · first count, no variance yet'}${sizeless ? ` · ${cnt(sizeless)} counted in box, pack or unknown units (not depleted)` : ''}</p>`;
    out += `<div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Item</th><th scope="col" class="num">Counted</th><th scope="col" class="num">Used since</th><th scope="col" class="num">Estimate now</th><th scope="col" class="num">Variance at last count</th></tr></thead><tbody>${rows.map(r => `<tr><td>${esc(r.item)}</td><td class="num">${f(r.counted)}</td><td class="num">${f(r.used)}</td><td class="num">${f(r.estimate)}</td><td class="num${r.variance < 0 ? ' fe-bad' : ''}">${f(r.variance)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No counted items.</td></tr>'}</tbody></table></div>`;
    if (un.length) out += `<p class="small muted">Sold with no recipe, not depleted: ${un.map(([k, q]) => `${esc(k)} (${f(q)})`).join(', ')}</p>`;
  });
  return out + '</div>';
}
function feRenderInventory() {
  const el = $('#fe-sec-proc-inventory');
  if (!el) return;
  feLoadInv();
  feLoadRef('items');
  feLoadRef('recipes');
  const I = FE.inv;
  const ks = feKitchens();
  const im = FE.ref.items;
  const savedState = im && im.rows && im.rows.length ? ` · uploaded: ${cnt(im.rows.length)} rows${im.savedAt ? ` (${esc(fbDate(im.savedAt))})` : ''}` : ` · built from the bills (no corrections uploaded)`;
  if (!I.loc || !ks.includes(I.loc)) I.loc = ks[0] || 'Motor City';
  if (!I.monthPicked) I.month = feRange()[1].slice(0, 7);
  const months = I.index ? Object.keys(I.index.months).sort().reverse() : [];
  const saved = months.flatMap(m => Object.entries(I.index.months[m]).filter(([loc]) => ks.includes(loc)).map(([loc, x]) => Object.assign({ month: m, loc }, x)));
  const cur = I.months[I.month] && I.months[I.month].counts && I.months[I.month].counts[I.loc];
  const sm = cur ? FHEntries.inventorySummary(cur) : null;
  const rows = cur ? cur.rows.filter(r => I.view === 'all' || (I.view === 'valued' ? r.status === 'valued' : r.status !== 'valued')) : [];
  const byCat = {};
  if (cur) cur.rows.forEach(r => { if (r.value > 0) byCat[r.stockCategory] = (byCat[r.stockCategory] || 0) + r.value; });
  const locOpts = FHEntries.BRANCHES.map(l => `<option${l === I.loc ? ' selected' : ''}>${esc(l)}</option>`).join('');
  const plan = feInvCountPlan(I.loc, I.month);
  const countedOn = feMonthEnd(I.month);
  const locLabel = esc(I.loc);
  const monLabel = esc(feMonthName(I.month));
  el.innerHTML = `<div class="fe-inv-wrap">
    <!-- Header: branch, month, count date -->
    <div class="fe-inv-head">
      <div class="fe-inv-head-left">
        <h2 class="fe-inv-title" style="margin:0 0 2px 0; font-size:16px;">Inventory Count · <span class="fe-inv-branch">${locLabel}</span></h2>
        <p class="fe-inv-sub" style="margin:0; color:#6b7280; font-size:12px;">Counting period <b>${monLabel}</b> · count on <b>${hrDate(countedOn)}</b> (month end) · count in the UOM shown on each row</p>
      </div>
      <div class="fe-inv-head-act">
        <button type="button" class="btn-yellow" id="fe-inv-dl" title="Download the Excel count sheet for ${locLabel} · ${monLabel}">⤓ Inventory sheet</button>
        <label class="btn-yellow fe-inv-up" title="Upload a filled count file (Excel/CSV)">⤒ Upload count<input type="file" id="fe-inv-file" accept=".xlsx,.xls,.csv" hidden></label>
        <label class="btn-yellow fe-inv-up" style="margin-left:6px" title="Upload the recipe sheet: menu item, ingredient, qty and unit (drives the live stock estimate and recipe cost)">⤒ Recipes<input type="file" id="fe-inv-recipes" accept=".xlsx,.xls,.csv" hidden></label>
        <label class="btn-yellow fe-inv-up" style="margin-left:6px" title="Upload corrections: the Inventory Valuation sheet (or the team's item master) with Count unit / Qty per pack fixed">⤒ Item master<input type="file" id="fe-inv-master" accept=".xlsx,.xls" hidden></label>
      </div>
    </div>

    <div class="fe-inv-bar">
      <label><span class="fe-inv-bar-label">Location</span><select id="fe-inv-loc">${locOpts}</select></label>
      <label><span class="fe-inv-bar-label">Month</span><input type="month" id="fe-inv-month" value="${esc(I.month)}"></label>
      <span id="fe-inv-msg" class="small">${FE.inv.msg || ''}</span>
      <span id="fe-inv-master-msg" class="small muted">Item master${savedState}</span>
    </div>

    <!-- KPI tiles: what the count looks like -->
    <div class="fe-inv-kpis">
      <div class="fe-inv-kpi"><span>Items to count</span><b>${plan.totalItems}</b><small>in ${plan.categories.length} categories</small></div>
      <div class="fe-inv-kpi"><span>Received this month</span><b>${plan.totalReceived ? 'AED ' + money(plan.totalReceived) : '–'}</b><small>bought for ${locLabel} in ${monLabel}, ex-VAT</small></div>
      <div class="fe-inv-kpi"><span>Valued items</span><b>${sm ? sm.valued : 0}</b><small>${sm ? sm.items : 0} total · with a price</small></div>
      <div class="fe-inv-kpi"><span>Needs a price</span><b>${sm ? sm.items - sm.valued : 0}</b><small>fill Unit cost on the sheet</small></div>
      ${cur ? `<div class="fe-inv-kpi"><span>Closing stock value</span><b>AED ${feAmt(sm.value)}</b><small>${cnt(sm.valued)} of ${cnt(sm.items)} valued</small></div>` : ''}
    </div>

    <!-- Count plan: how the branch will count in the inventory sheet -->
    <div class="fe-inv-plan">
      <div class="fe-inv-plan-head">
        <h3 class="fe-inv-plan-title" style="margin:0 0 2px 0; font-size:13px;">How ${locLabel} will count · ${monLabel}</h3>
        <p class="fe-inv-plan-note" style="margin:0; color:#6b7280; font-size:11px;">Preview of the count sheet: every item bought, grouped by category, with opening (last count) and received this month. Type the Physical Count in the sheet.</p>
      </div>
      <div class="tbl-wrap">
        <table class="fe-table">
          <thead>
            <tr><th scope="col">Category</th><th scope="col">Item</th><th scope="col" class="num">Opening</th><th scope="col" class="num">Received</th><th scope="col">UOM</th><th scope="col">Pack</th></tr>
          </thead>
          <tbody>
            ${plan.categories.map(cat => {
              const subtotalOpen = cat.rows.reduce((a, r) => a + (r.opening || 0), 0);
              const subtotalRec = cat.rows.reduce((a, r) => a + (r.received || 0), 0);
              return `<tr class="fe-inv-cat"><td colspan="6">${esc(cat.cat)} &nbsp;·&nbsp; <b>${cat.rows.length}</b> item${cat.rows.length === 1 ? '' : 's'}</td></tr>` +
                cat.rows.map(r => `<tr><td>${esc(cat.cat)}</td><td><b>${esc(r.item)}</b></td><td class="num">${r.opening == null ? '–' : feQty(r.opening)}</td><td class="num">${r.received == null || r.received === 0 ? '–' : feQty(r.received)}</td><td>${esc(r.uom)}</td><td class="muted small">${esc(r.pack)}</td></tr>`).join('') +
                `<tr class="fe-inv-subtotal"><td></td><td><b>Subtotal · ${esc(cat.cat)}</b></td><td class="num"><b>${subtotalOpen ? feQty(subtotalOpen) : '–'}</b></td><td class="num"><b>${subtotalRec ? feQty(subtotalRec) : '–'}</b></td><td></td><td></td></tr>`;
            }).join('') || `<tr><td colspan="6" class="fe-empty-cell">No items to count for ${locLabel} in ${monLabel}. Download the sheet once purchases exist for this branch.</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>

    <!-- Inventory Valuation (item master from the dashboard's data) -->
    <div class="iv-wrap" id="fe-iv"></div>

    <!-- Saved counts -->
    ${saved.length ? `<div class="hr-h">Saved counts</div><div class="tbl-wrap"><table class="fe-table" id="fe-inv-saved"><thead><tr><th scope="col">Month</th><th scope="col">Location</th><th scope="col">Counted on</th><th scope="col" class="num">Items</th><th scope="col" class="num">Closing value (AED)</th><th scope="col">Saved</th><th scope="col"></th></tr></thead><tbody>${saved.map((x, i) => `<tr class="fe-click${x.month === I.month && x.loc === I.loc ? ' fe-on' : ''}" data-i="${i}"><td>${esc(feMonthName(x.month))}</td><td>${esc(x.loc)}</td><td>${x.countedOn ? hrDate(x.countedOn) : ''}</td><td class="num">${cnt(x.items || 0)}</td><td class="num">${feAmt(x.value || 0)}</td><td>${x.savedAt ? new Date(x.savedAt).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}</td><td class="fe-act"><button type="button" class="fe-ico" data-del="${i}" title="Delete this count">🗑</button></td></tr>`).join('')}</tbody></table></div>` : `<div class="fe-empty-box"><p><b>No inventory count uploaded yet${I.index ? '' : ' (loading…)'}.</b> Download the inventory sheet for a location, count it, and upload it here.</p></div>`}

    <!-- Current count detail -->
    ${cur ? `<div class="hr-h">${locLabel} · ${monLabel} · counted ${hrDate(cur.countedOn)} · ${esc(cur.fileName || '')}</div>
      <div class="fe-po-tiles">
        <div class="fe-po-tile"><span>Closing stock value</span><b>AED ${feAmt(sm.value)}</b><small>${cnt(sm.valued)} of ${cnt(sm.items)} items valued</small></div>
        <div class="fe-po-tile"><span>Needs a price</span><b>${cnt(sm.noMatch + sm.unit)}</b><small>${cnt(sm.noMatch)} not bought · ${cnt(sm.unit)} another unit</small></div>
        ${Object.entries(byCat).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([c, v]) => `<div class="fe-po-tile"><span>${esc(c)}</span><b>AED ${feAmt(v)}</b></div>`).join('')}
      </div>
      <div class="fe-subtabs">${[['all', 'All', sm.items], ['valued', 'Valued', sm.valued], ['need', 'Needs a price', sm.items - sm.valued]].map(([k, l, n]) => `<button type="button" class="fe-subtab${I.view === k ? ' on' : ''}" data-v="${k}">${l} <span class="fe-tab-n">${cnt(n)}</span></button>`).join('')}</div>
      ${sm.items - sm.valued ? `<p class="muted small">To price the rest: download the inventory sheet (it carries this count), fill <b>Unit cost (AED)</b> per counted unit, and upload it again.</p>` : ''}
      <div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Item</th><th scope="col">Sheet</th><th scope="col">Stock category</th><th scope="col" class="num">Count</th><th scope="col">Unit</th><th scope="col">Matched purchase</th><th scope="col" class="num">Price</th><th scope="col">Price per</th><th scope="col">Priced from</th><th scope="col" class="num">Value (AED)</th></tr></thead><tbody>${rows.slice(0, 1500).map(r => `<tr><td><b>${esc(r.item)}</b></td><td class="muted small">${esc(r.sheet || '')}</td><td>${esc(r.stockCategory)}</td><td class="num">${feQty(r.qty)}</td><td>${esc(r.uom || '')}</td><td>${esc(r.matched || '')}</td><td class="num">${r.price != null ? fePrice(r.price) : ''}</td><td>${esc(r.priceUnit || '')}</td><td class="small">${feInvBasis(r)}${feInvStatus(r)}</td><td class="num">${r.value != null ? feAmt(r.value) : '–'}</td></tr>`).join('')}</tbody></table></div>` : (I.index ? `<p class="muted small">No count saved for ${locLabel} in ${monLabel}.</p>` : '')}
  </div>`;
  $('#fe-inv-loc', el).onchange = e => { I.loc = e.target.value; feRenderInventory(); };
  $('#fe-inv-month', el).onchange = e => { if (/^\d{4}-\d{2}$/.test(e.target.value)) { I.month = e.target.value; I.monthPicked = true; feRenderInventory(); } };
  $('#fe-inv-dl', el).onclick = () => feInvSheet(I.loc, I.month);
  $('#fe-inv-file', el).onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) feInvUpload(f); };
  $('#fe-inv-master', el).onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) feUploadRef('items', f); };
  $('#fe-inv-recipes', el).onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) feUploadRef('recipes', f); };
  el.insertAdjacentHTML('beforeend', feLiveStockHtml());
  feRenderInvValuation($('#fe-iv', el));
  $$('.fe-table', el).forEach((t, i) => { if (!t.closest('#fe-iv')) pageRows(t, { key: 'fe-inv-' + i }); });
  $$('#fe-inv-saved tr[data-i]', el).forEach(tr => { tr.onclick = e => { if (e.target.closest('[data-del]')) return; const x = saved[+tr.dataset.i]; I.month = x.month; I.monthPicked = true; I.loc = x.loc; feRenderInventory(); }; });
  $$('[data-del]', el).forEach(b => { b.onclick = () => feInvDelete(saved[+b.dataset.del], b); });
  $$('.fe-subtab[data-v]', el).forEach(b => { b.onclick = () => { I.view = b.dataset.v; feRenderInventory(); }; });
}
// Waits for every month's purchases (prices) before valuing.
function feInvReady() {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const tick = () => { if (feAllProcReady()) resolve(); else if (Date.now() - t0 > 45000) reject(new Error('Purchase history did not load; try again')); else setTimeout(tick, 400); };
    tick();
  });
}
async function feInvUpload(file) {
  const msg = feInvMsg;
  try {
    if (typeof XLSX === 'undefined') throw new Error('The spreadsheet reader has not loaded; reload the page');
    msg(`Reading ${esc(file.name)}…`);
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
    const parsed = FHEntries.parseInventory(wb.SheetNames.map(n => ({ name: n, rows: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, blankrows: false, defval: '' }) })), file.name);
    if (parsed.error) throw new Error(parsed.error);
    msg('Loading purchase prices…');
    await feInvReady();
    if (!FE.ref.prices) feLoadRef('prices');
    msg('');
    feInvPreview(parsed, file.name);
  } catch (e) { msg(`<span class="fe-bad">${esc(e.message)}</span>`); }
}
// Preview: location and month as read from the file, to confirm or change.
function feInvPreview(parsed, fileName) {
  const I = FE.inv;
  const st = { loc: parsed.location || '', month: parsed.month || I.month };
  const draw = () => {
    const countedOn = feMonthEnd(st.month);
    const valued = st.loc ? FHEntries.valueInventory(parsed.rows, feInvCatalog(st.loc).items, countedOn, FE.ref.prices, feInvMaster()) : [];
    const v = valued.filter(r => r.status === 'valued');
    const by = {}; v.forEach(r => { by[r.stockCategory] = (by[r.stockCategory] || 0) + r.value; });
    const exists = st.loc && I.index && I.index.months[st.month] && I.index.months[st.month][st.loc];
    const body = $('#kpiModalBody');
    body.innerHTML = `<div class="fe-inv-prev">
      <p class="small">Read <b>${cnt(parsed.rows.length)}</b> counted items from ${parsed.sheets.map(n => `"${esc(n)}"`).join(', ')}${parsed.skipped.length ? ` · skipped ${parsed.skipped.map(esc).join(', ')}` : ''}.</p>
      <div class="fe-inv-bar">
        <label>Location ${parsed.location ? '<span class="fe-ok small">read from the file</span>' : '<span class="fe-warn small">not in the file: pick one</span>'}<select id="fe-invp-loc"><option value="">Choose…</option>${FHEntries.BRANCHES.map(l => `<option${l === st.loc ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <label>Month ${parsed.month ? '<span class="fe-ok small">read from the file</span>' : '<span class="fe-warn small">not in the file</span>'}<input type="month" id="fe-invp-month" value="${esc(st.month)}"></label>
        <span class="small muted">Counted on ${hrDate(countedOn)} (month end)</span>
      </div>
      ${st.loc ? `<div class="fe-po-tiles"><div class="fe-po-tile"><span>Closing stock value</span><b>AED ${feAmt(v.reduce((a, r) => a + r.value, 0))}</b><small>${cnt(v.length)} of ${cnt(valued.length)} items valued</small></div>${Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([c, x]) => `<div class="fe-po-tile"><span>${esc(c)}</span><b>AED ${feAmt(x)}</b></div>`).join('')}</div>
        <p class="small muted">${cnt(valued.filter(r => r.basis === 'last').length)} at the last price paid · ${cnt(valued.filter(r => r.basis === 'approved').length)} at the approved list price · ${cnt(valued.filter(r => r.basis === 'sheet').length)} at the sheet's unit cost · ${cnt(valued.filter(r => r.status === 'unit').length)} counted in another unit than bought · ${cnt(valued.filter(r => r.status === 'no-match').length)} not bought on the dashboard (no value until priced).</p>
        <div class="tbl-wrap" style="max-height:300px"><table class="fe-table"><thead><tr><th scope="col">Item</th><th scope="col" class="num">Count</th><th scope="col">Unit</th><th scope="col">Matched purchase</th><th scope="col" class="num">Price</th><th scope="col">Price per</th><th scope="col" class="num">Value</th></tr></thead><tbody>${valued.slice().sort((a, b) => (b.value || 0) - (a.value || 0)).slice(0, 60).map(r => `<tr><td>${esc(r.item)}</td><td class="num">${feQty(r.qty)}</td><td>${esc(r.uom || '')}</td><td>${esc(r.matched || '')}${feInvStatus(r) ? ' ' + feInvStatus(r) : ''}</td><td class="num">${r.price != null ? fePrice(r.price) : ''}</td><td>${esc(r.priceUnit || '')}</td><td class="num">${r.value != null ? feAmt(r.value) : '–'}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${exists ? `<p class="fe-warn small">A count for ${esc(st.loc)} · ${esc(feMonthName(st.month))} is already saved: saving replaces it.</p>` : ''}
      <div class="fe-inv-bar"><button type="button" class="btn-yellow" id="fe-invp-save"${st.loc ? '' : ' disabled'}>Save count for ${esc(st.loc || '…')} · ${esc(feMonthName(st.month))}</button><span id="fe-invp-msg" class="small"></span></div>
    </div>`;
    $('#fe-invp-loc').onchange = e => { st.loc = e.target.value; draw(); };
    $('#fe-invp-month').onchange = e => { if (/^\d{4}-\d{2}$/.test(e.target.value)) { st.month = e.target.value; draw(); } };
    $('#fe-invp-save').onclick = async () => {
      const b = $('#fe-invp-save'); b.disabled = true; $('#fe-invp-msg').textContent = 'Saving…';
      try {
        const res = await pinFetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ inv: { month: st.month, location: st.loc, countedOn, fileName, rows: valued } }) });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(j.error || 'HTTP ' + res.status);
        I.loc = st.loc; I.month = st.month; I.monthPicked = true; I.view = 'all';
        feInvReset();
        $('#kpiModal').hidden = true;
        render();
        feInvMsg(`<span class="fe-ok">✓ Saved ${cnt(j.summary.items)} items for ${esc(st.loc)} · ${esc(feMonthName(st.month))}: AED ${feAmt(j.summary.value)}.</span>`);
      } catch (e) { b.disabled = false; $('#fe-invp-msg').innerHTML = `<span class="fe-bad">${esc(e.message)}</span>`; }
    };
  };
  openKpiModal(`Inventory count · ${fileName}`, 'Check the location and month, then save. Nothing is saved until you press Save.');
  draw();
}
async function feInvDelete(x, btn) {
  if (btn.dataset.armed !== '1') { btn.dataset.armed = '1'; btn.textContent = 'Delete?'; btn.title = 'Click again to delete this count'; setTimeout(() => { if (btn.isConnected) { btn.dataset.armed = ''; btn.textContent = '🗑'; } }, 4000); return; }
  try {
    const res = await pinFetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ inv: { month: x.month, location: x.loc, delete: true } }) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'HTTP ' + res.status);
    feInvReset(); render();
  } catch (e) { feInvMsg(`<span class="fe-bad">${esc(e.message)}</span>`); }
}
// The inventory sheet for one location and month: every item bought there
// (unit and last price paid), plus anything in its latest earlier count. The
// title names the location and month, so the upload reads them back.
// Professional count sheet (public/inventory-sheet.js): ExcelJS loads on the first click only.
function feLoadExcelJS() {
  if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
  if (!FE.excelLib) FE.excelLib = new Promise((ok, fail) => {
    const el = document.createElement('script');
    el.src = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
    el.integrity = 'sha384-Pqp51FUN2/qzfxZxBCtF0stpc9ONI6MYZpVqmo8m20SoaQCzf+arZvACkLkirlPz'; el.crossOrigin = 'anonymous';
    el.onload = () => (window.ExcelJS ? ok(window.ExcelJS) : fail(new Error('Excel library did not load')));
    el.onerror = () => { FE.excelLib = null; fail(new Error('Could not load the Excel library')); };
    document.head.appendChild(el);
  });
  return FE.excelLib;
}
async function feInvSheet(loc, month) {
  const msg = feInvMsg;
  let ExcelJS = null;
  try { ExcelJS = typeof FHInvSheet !== 'undefined' ? await feLoadExcelJS() : null; } catch (_) { ExcelJS = null; }
  if (!ExcelJS) return feInvSheetPlain(loc, month);
  try {
    msg('Loading purchase history…');
    await feInvReady();
    // One item list for both branches (the user's choice): every purchase of either kitchen.
    const items = FHEntries.itemCatalog(Object.values(feProcDocs()).flatMap(d => d.purchases || []).filter(r => r.location !== 'Group')).items;
    // Each branch's latest saved count before this month gives the opening quantities.
    const counts = {};
    FHEntries.BRANCHES.forEach(b => {
      const pm = Object.keys(FE.inv.months).filter(m => m < month && FE.inv.months[m].counts && FE.inv.months[m].counts[b]).sort().pop();
      if (pm) counts[b] = FE.inv.months[pm].counts[b].rows;
    });
    // UOM and pack sizes: purchase orders and the approved price list fill what Zoho bills leave blank.
    feLoadPos(); if (!FE.ref.prices) feLoadRef('prices'); feLoadRef('items');
    for (let i = 0; i < 40 && (!FE.zoho.pos || !FE.ref.prices); i++) await new Promise(r => setTimeout(r, 250));
    const poLines = ((FE.zoho.pos && FE.zoho.pos.pos) || []).flatMap(p => p.lines || []);
    const priceList = (FE.ref.prices && FE.ref.prices.rows) || [];
    const master = feInvMaster();
    const model = FHInvSheet.model({ items, counts, branch: loc, month, today: dkey(Date.now()), poLines, priceList, master });
    const wb = FHInvSheet.build(ExcelJS, model);
    const buf = await wb.xlsx.writeBuffer();
    if (FE.invCapture) { FE.invCapture({ buf, model }); FE.invCapture = null; }
    else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      a.download = model.fileName; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    }
    msg(`<span class="fe-ok">✓ ${cnt(model.items)} items in ${model.sections.length} categories (${cnt(model.priced)} with a last price, ${cnt(model.withUom)} with a UOM, ${cnt(model.withPack)} with a pack size).</span>`);
  } catch (e) { msg(`<span class="fe-bad">${esc(e.message)}</span>`); }
}
async function feInvSheetPlain(loc, month) {
  const msg = feInvMsg;
  try {
    if (typeof XLSX === 'undefined') throw new Error('The spreadsheet writer has not loaded; reload the page');
    msg('Loading purchase history…');
    await feInvReady();
    const end = feMonthEnd(month);
    const cat = feInvCatalog(loc).items.filter(it => (it.history || []).some(h => h.date <= end));
    // Latest count of this location up to this month.
    const prevM = Object.keys(FE.inv.months).filter(m => m <= month && FE.inv.months[m].counts && FE.inv.months[m].counts[loc]).sort().pop();
    const prev = prevM ? FE.inv.months[prevM].counts[loc].rows : [];
    // Each earlier counted row sits on the purchase it was matched to (else its own name).
    const prevBy = new Map(prev.map(r => [FHEntries.itemKey(r.matched || r.item), r]));
    const rows = cat.map(it => {
      const u = it.mainUnit;
      const last = (it.history || []).find(h => h.unit === u && h.date <= end);
      // An earlier count joins this row only when it was counted (or converted) in this unit.
      let p = prevBy.get(it.key);
      const unit = String(u || 'unit').split(' · ')[0];
      if (p && !(p.priceUnit === u || (p.basis === 'sheet' && p.priceUnit === unit))) p = null;
      if (p) prevBy.delete(it.key);
      const lastQty = p ? (p.basis === 'sheet' || p.qtyInUnit == null ? p.qty : p.qtyInUnit) : '';
      return [p && p.sku || '', it.name, FHEntries.invCategory('', it.category, it.name), unit, last ? last.price : '', u || '', last ? last.date : '', last ? last.supplier : '', lastQty, p && p.basis === 'sheet' ? p.price : (last ? last.price : ''), '', ''];
    }).sort((a, b) => String(a[2]).localeCompare(String(b[2])) || String(a[1]).localeCompare(String(b[1])));
    // Counted before but never bought on the dashboard: kept with their own unit and cost.
    prevBy.forEach(p => rows.push([p.sku || '', p.item, p.stockCategory || '', p.uom || '', '', '', '', '', p.qty, p.basis === 'sheet' ? p.price : '', '', 'Not bought on the dashboard: fill Unit cost']));
    const head = ['SKU', 'Item Name', 'Category', 'UOM', 'Last price (AED ex-VAT)', 'Price per', 'Last bought', 'Supplier', `Last count${prevM ? ' (' + feMonthName(prevM) + ')' : ''}`, 'Unit cost (AED)', 'Physical Count', 'Note'];
    const ws = {};
    const put = (r, c, cell) => { ws[XLSX.utils.encode_cell({ r, c })] = cell; };
    put(0, 0, { t: 's', v: `FoodHive | ${loc} | ${feMonthName(month)} Inventory`, s: { font: { bold: true, sz: 13 }, fill: { fgColor: { rgb: 'FDCB3C' } } } });
    put(1, 0, { t: 's', v: `Count in the UOM shown. Unit cost is per UOM (ex-VAT), prefilled with the last price paid; change it if the unit or price differs. Leave Physical Count blank for items not counted. Upload on Procurement & Sales → Inventory.`, s: { font: { italic: true, sz: 9 } } });
    head.forEach((h, c) => put(2, c, { t: 's', v: h, s: XLS_HEADER_STYLE }));
    rows.forEach((row, i) => row.forEach((v, c) => {
      if (v === '' || v == null) return;
      const num = typeof v === 'number';
      put(3 + i, c, num ? { t: 'n', v, z: c === 4 || c === 9 ? '#,##0.00##' : '#,##0.###' } : { t: 's', v: String(v) });
    }));
    ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: 2 + Math.max(rows.length, 1), c: head.length - 1 } });
    ws['!cols'] = [10, 46, 20, 8, 12, 16, 12, 28, 12, 12, 13, 30].map(w => ({ wch: w }));
    ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: head.length - 1 } }, { s: { r: 1, c: 0 }, e: { r: 1, c: head.length - 1 } }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `${loc} ${month}`.slice(0, 31));
    XLSX.writeFile(wb, `FoodHive-Inventory-${loc.replace(/\s+/g, '')}-${month}.xlsx`);
    msg(`<span class="fe-ok">✓ ${cnt(rows.length)} items in the sheet.</span>`);
  } catch (e) { msg(`<span class="fe-bad">${esc(e.message)}</span>`); }
}

function feAllProcReady() {
  feLoadIndex();
  if (!FE.zoho.state || !FE.index) return false; // both arrive with the page's first loads
  const ms = feAllProcMonths();
  feLoadZoho(ms);
  const need = ms.filter(m => !(m in FE.docs.proc) && !FE.pending.has('proc' + m));
  if (need.length && Date.now() - FE.failedAt > 30000) feFetch('proc', need).then(() => { if (PROC_PAGES.includes(S.page) || S.page === 'itemcost') render(); }, () => {});
  return ms.every(m => m in FE.docs.proc && m in FE.zoho.proc);
}
let feItemsKey = '', feItemsCat = null;
function feItemCatalog() {
  const [from, to] = feRange();
  const kitchen = S.f.location;
  const key = [FE.ver, Object.keys(FE.docs.proc).length, Object.keys(FE.zoho.proc).length, from, to, JSON.stringify(kitchen)].join('|');
  if (key === feItemsKey && feItemsCat) return feItemsCat;
  const rows = Object.values(feProcDocs()).flatMap(d => d.purchases || [])
    .filter(r => (r.location === 'Group' ? kitchen === 'All' : eq(r.location, kitchen)));
  feItemsKey = key;
  feItemsCat = FHEntries.itemCatalog(rows, from, to);
  feItemsCat.months = feAllProcMonths();
  return feItemsCat;
}
const feQty = n => (n == null ? '' : Number(n).toLocaleString(LOCALE, { maximumFractionDigits: 3 }));
// Unit prices under AED 1 (cups, lids) keep 3 decimals so small changes show.
const fePrice = n => (n == null || !isFinite(n) ? '–' : n < 1 ? n.toFixed(3) : feAmt(n));
const feQtyUnits = (units, k) => units.filter(u => u[k] > 0).map(u => `${feQty(u[k])} ${esc(u.unit)}`).join(' · ') || '–';
// A price change: up is red, down green; over +100% is usually a different
// pack size under the same name (same rule as the Price Changes table).
function feChg(c, { plain } = {}) {
  if (c == null || !isFinite(c)) return '<span class="muted">–</span>';
  if (Math.abs(c) < 0.0005) return '<span class="muted">no change</span>';
  const txt = `${c > 0 ? '▲ +' : '▼ '}${pc(c, 1)}`;
  if (plain) return txt;
  return c > 1 ? `<span class="fe-warn" title="Over +100%: probably a different pack size under the same name. Check the unit on the bill.">${txt} · check pack size</span>`
    : `<span class="${c > FHEntries.PRICE_RISE ? 'fe-bad' : c < 0 ? 'fe-ok' : ''}">${txt}</span>`;
}
FE.itemSort = { k: 'spendAll', dir: -1 };
document.addEventListener('input', e => { if (e.target && e.target.id === 'fe-item-q') feRenderItems(); });
// Bill lines in a modal: date, supplier, invoice, Zoho description, amount
// and the category each was given (with why, for Other Food and lines that
// name no item). Used by "What's in Other Food" and the no-item-name rows.
function feLinesModal(title, sub, rows) {
  const lt = p => (p.qty || 0) * (p.unitCost || 0);
  const list = rows.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)) || lt(b) - lt(a));
  const tot = list.reduce((a, p) => a + lt(p), 0);
  const how = p => (p.category === 'Other Food' ? `Other Food · ${FHEntries.otherFoodReason(p)}` : `${p.category}${p.catBy === 'supplier' ? ' (by supplier)' : ''}`);
  feModal(title, `${cnt(list.length)} lines · AED ${feAmt(tot)} ex-VAT${sub ? ' · ' + sub : ''}`, `<div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Date</th><th scope="col">Supplier</th><th scope="col">Invoice</th><th scope="col">Kitchen</th><th scope="col">Line on the bill</th><th scope="col" class="num">Amount</th><th scope="col">Counted as</th></tr></thead><tbody>${
    list.map(p => `<tr><td>${hrDate(p.date)}</td><td>${esc(p.supplier || '')}</td><td>${esc(p.invoiceNo || '')}</td><td>${esc(p.location || '')}</td><td>${esc(p.item || '')}</td><td class="num">${feAmt(lt(p))}</td><td class="small">${esc(how(p))}</td></tr>`).join('')
  }<tr class="fe-total"><td colspan="5">Total</td><td class="num">${feAmt(tot)}</td><td></td></tr></tbody></table></div>`);
  $('#kpiModal').classList.add('fe-wide');
}
// What's in Other Food (8 Dec 2026, the user asked that "Other" say what is
// in it): each line still there, by reason (FHEntries.otherFoodReason), with
// its amount, lines and biggest suppliers; a row opens its bill lines.
function feRenderOtherFood(cg) {
  const panel = $('#fe-otherfood-panel'), tb = $('#fe-otherfood');
  if (!panel || !tb) return;
  const rows = (cg.purchases || []).filter(p => p.category === 'Other Food');
  const nf = (cg.purchases || []).filter(p => p.category === FHEntries.NONFOOD_CAT);
  panel.hidden = !rows.length && !nf.length;
  if (!rows.length && !nf.length) return;
  const lt = p => (p.qty || 0) * (p.unitCost || 0);
  const all = rows.reduce((a, p) => a + lt(p), 0) || 1;
  const WHY = {
    'No item names on the bill': 'A lump sum ("COGS", "Foodstuff supply, see invoice"): the supplier has no itemised bills to take a food group from. Ask for item lines in Zoho.',
    'Freight & invoice adjustments': 'Delivery charges and rounding or adjustment lines on food bills.',
    'Not food, booked to cost of goods': 'Services, equipment or uniforms booked to a cost-of-goods account in Zoho; they belong in expenses.',
    'Item name not recognised': 'A food item whose name matches no food group yet.'
  };
  const groups = FHEntries.OTHER_FOOD_REASONS.map(r => {
    const rs = rows.filter(p => FHEntries.otherFoodReason(p) === r);
    const sup = {}; rs.forEach(p => { sup[p.supplier || '(no supplier)'] = (sup[p.supplier || '(no supplier)'] || 0) + lt(p); });
    return { r, rs, amt: rs.reduce((a, p) => a + lt(p), 0), top: Object.entries(sup).sort((a, b) => b[1] - a[1]).slice(0, 3) };
  }).filter(g => g.rs.length);
  tb.innerHTML = `<thead><tr><th scope="col">Why it is in Other Food</th><th scope="col" class="num">Amount</th><th scope="col" class="num">Share</th><th scope="col" class="num">Lines</th><th scope="col">Biggest suppliers</th><th scope="col">What it means</th></tr></thead><tbody>${
    groups.map((g, i) => `<tr data-key="${i}" class="fe-click" title="Click for its bill lines"><td>${esc(g.r)}</td><td class="num">${feAmt(g.amt)}</td><td class="num">${pc(g.amt / all, 1)}</td><td class="num">${cnt(g.rs.length)}</td><td class="small">${g.top.map(([k, v]) => `${esc(k)} ${feAmt(v)}`).join(' · ')}</td><td class="small muted">${esc(WHY[g.r] || '')}</td></tr>`).join('')
  }${rows.length ? `<tr class="fe-total"><td>Other Food</td><td class="num">${feAmt(all)}</td><td class="num">${pc(1, 0)}</td><td class="num">${cnt(rows.length)}</td><td colspan="2"></td></tr>` : ''}${nf.length ? (() => {
    const amt = nf.reduce((a, p) => a + lt(p), 0), sup = {}; nf.forEach(p => { sup[p.supplier] = (sup[p.supplier] || 0) + lt(p); });
    return `<tr data-key="nf" class="fe-click" title="Click for its bill lines"><td><b>Not in Other Food:</b> non-food booked to cost of goods</td><td class="num">${feAmt(amt)}</td><td class="num">–</td><td class="num">${cnt(nf.length)}</td><td>${Object.entries(sup).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${esc(k)} ${feAmt(v)}`).join(' · ')}</td><td class="muted small">Uniforms, equipment and services Zoho booked to a cost-of-goods account. Left out of food cost and counted as an Office &amp; Supplies expense, so profit is unchanged. Re-book them in Zoho.</td></tr>`;
  })() : ''}</tbody>`;
  tb.onclick = e => { const tr = e.target.closest('tr[data-key]'); if (!tr) return; if (tr.dataset.key === 'nf') return feLinesModal('Non-food booked to cost of goods', 'Not food: left out of food cost and counted as an Office & Supplies expense.', nf); const g = groups[+tr.dataset.key]; feLinesModal(`Other Food · ${g.r}`, WHY[g.r], g.rs); };
}
function feRenderItems() {
  const tb = $('#fe-items'), note = $('#fe-items-note');
  if (!tb) return;
  const ready = feAllProcReady();
  if (!ready) {
    note.textContent = 'Loading every purchase since the first Zoho bill…';
    tb.innerHTML = '';
    return;
  }
  const cat = feItemCatalog();
  const [from, to] = feRange();
  const q = (($('#fe-item-q') || {}).value || '').trim().toLowerCase();
  let list = cat.items;
  if (q) list = list.filter(it => it.name.toLowerCase().includes(q) || it.names.some(n => n.name.toLowerCase().includes(q)) || it.suppliers.some(s => s.supplier.toLowerCase().includes(q)) || String(it.category).toLowerCase().includes(q));
  const main = it => it.units[0];
  const sorters = {
    name: it => it.name.toLowerCase(), category: it => String(it.category), supplierCount: it => it.supplierCount,
    qtyRange: it => main(it).qtyRange, qtyAll: it => main(it).qtyAll, spendRange: it => it.spendRange, spendAll: it => it.spendAll,
    latest: it => main(it).latest.price, change: it => (main(it).change == null ? -Infinity : main(it).change)
  };
  const { k, dir } = FE.itemSort;
  const val = sorters[k] || sorters.spendAll;
  list = list.slice().sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * dir || b.spendAll - a.spendAll; });
  const m0 = cat.months[0];
  note.innerHTML = `${cnt(cat.items.length)} items bought since ${feMonthLabel(m0)}${q ? `, ${cnt(list.length)} matching` : ''}. <b>Click an item</b> for every supplier, the quantity bought and each price change. "Selected dates" is ${shortDay(from)} – ${shortDay(to)}; "all time" is every purchase since ${feMonthLabel(m0)}. The same item from different suppliers is matched by name (pack sizes, case and plurals ignored); quantities and prices are kept per unit and never mixed. Prices are per unit, ex-VAT.${cat.generic.lines ? ` ${cnt(cat.generic.lines)} bill lines with no item name ("COGS", "Foodstuff supply, see invoice"), ${money(cat.generic.spendAll)} all time, are in the totals but not listed: <button type="button" class="fe-link" id="fe-items-generic">show them for the selected dates</button>.` : ''}`;
  const gb = $('#fe-items-generic');
  if (gb) gb.onclick = () => feLinesModal('Bill lines with no item name', `${shortDay(from)} – ${shortDay(to)} · Zoho bills that give a total without listing items; each is counted under the supplier's usual food group, or Other Food when the supplier has no itemised bills`, feRows('proc', 'purchases', { from, to, loc: S.f.location }).filter(p => FHEntries.isGenericLine(p)));
  const th = (key, label, num) => `<th scope="col" class="fe-sort${num ? ' num' : ''}${k === key ? ' fe-sorted' : ''}" data-s="${key}" title="Sort">${label}${k === key ? (dir < 0 ? ' ▾' : ' ▴') : ''}</th>`;
  const shown = list;
  const pix = fePriceIx();
  tb.innerHTML = `<thead><tr>${th('name', 'Item')}${th('category', 'Category')}${th('supplierCount', 'Suppliers', 1)}${th('qtyRange', 'Qty · selected dates', 1)}${th('qtyAll', 'Qty · all time', 1)}${th('spendAll', 'Spend · all time', 1)}${th('latest', 'Latest price', 1)}${th('change', 'First → latest', 1)}<th scope="col">Cheapest now</th>${pix ? '<th scope="col" class="num" title="Lowest price on the approved price list, and its recommended supplier">Approved price</th>' : ''}</tr></thead><tbody>${
    shown.length ? shown.map(it => {
      const u = main(it);
      const multiUnit = it.units.length > 1 ? ` <span class="muted small" title="Bought in ${it.units.length} units or pack sizes, priced separately; this column shows ${esc(u.unit)}. Click for all of them.">+${it.units.length - 1} more</span>` : '';
      const cheap = u.cheapest && u.suppliersNow > 1 ? `${esc(u.cheapest.supplier)} · ${fePrice(u.cheapest.price)}` : '<span class="muted">one supplier</span>';
      return `<tr class="fe-click" data-key="${esc(it.key)}" title="Open ${esc(it.name)}"><td>${esc(it.name)}${it.names.length > 1 ? ` <span class="muted small" title="${esc(it.names.map(n => n.name).join(' / '))}">(${it.names.length} names)</span>` : ''}</td><td>${esc(it.category || '')}</td><td class="num">${it.supplierCount}</td><td class="num">${feQtyUnits(it.units, 'qtyRange')}</td><td class="num">${feQtyUnits(it.units, 'qtyAll')}</td><td class="num">${feAmt(it.spendAll)}</td><td class="num">${fePrice(u.latest.price)} <span class="muted small">/${esc(u.unit)}</span>${multiUnit}</td><td class="num">${feChg(u.change)}</td><td>${cheap}</td>${pix ? (() => { const ap = feApprovedOf(it, pix); return ap ? `<td class="num" title="${esc('Price list: ' + ap.item + (ap.pack ? ' (' + ap.pack + ')' : ''))}">${fePrice(ap.lowest)} ${feVsApproved(u.latest.price, ap)}<div class="small muted">${esc(ap.recommended)}</div></td>` : '<td class="num muted">–</td>'; })() : ''}</tr>`;
    }).join('') : `<tr><td colspan="${pix ? 10 : 9}" class="fe-empty">${q ? 'No item or supplier matches the search.' : 'No purchases with an item name yet.'}</td></tr>`
  }</tbody>`;
  $$('th.fe-sort', tb).forEach(h => { h.onclick = () => { const s = h.dataset.s; FE.itemSort = { k: s, dir: FE.itemSort.k === s ? -FE.itemSort.dir : (s === 'name' || s === 'category' ? 1 : -1) }; feRenderItems(); }; });
  $$('tbody tr.fe-click', tb).forEach(tr => { tr.onclick = () => feDrillItem(tr.dataset.key); });
  pageRows(tb);
}
const feMonthLabel = m => { const d = new Date(m + '-01T00:00:00Z'); return d.toLocaleString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }); };
// The item's full detail, in one click.
function feDrillItem(keyOrName) {
  if (!feAllProcReady()) {
    feModal('Loading item…', '', '<p class="muted">Loading every purchase since the first Zoho bill. This opens by itself in a moment.</p>');
    const t0 = Date.now();
    const wait = () => { if (feAllProcReady()) feDrillItem(keyOrName); else if (Date.now() - t0 < 30000 && !$('#kpiModal').hidden) setTimeout(wait, 400); };
    setTimeout(wait, 400);
    return;
  }
  const cat = feItemCatalog();
  const key = FHEntries.itemKey(keyOrName);
  const it = cat.items.find(x => x.key === keyOrName) || cat.items.find(x => x.key === key);
  if (!it) { feModal('Item', '', `<p class="muted">No purchases of "${esc(keyOrName)}" with an item name${S.f.location !== 'All' ? ' for this Branch' : ''}.</p>`); return; }
  const [from, to] = feRange();
  const m0 = feMonthLabel(cat.months[0]);
  const card = (label, value, sub) => `<div class="fe-it-card"><div class="kh">${label}</div><div class="fe-it-v">${value}</div>${sub ? `<div class="muted small">${sub}</div>` : ''}</div>`;
  const unitBlocks = it.units.map(u => {
    const gap = u.cheapest && u.dearest && u.suppliersNow > 1 ? u.dearest.price - u.cheapest.price : null;
    return `<div class="fe-it-unit">${it.units.length > 1 ? `<div class="fe-it-uh">Per ${esc(u.unit)}</div>` : ''}<div class="fe-it-cards">
      ${card('Qty · selected dates', `${feQty(u.qtyRange)} ${esc(u.unit)}`, `${money(u.spendRange)} spent, ${shortDay(from)} – ${shortDay(to)}`)}
      ${card('Qty · all time', `${feQty(u.qtyAll)} ${esc(u.unit)}`, `${money(u.spendAll)} spent since ${m0}`)}
      ${card('First price', `${fePrice(u.first.price)}`, `${shortDay(u.first.date)} · ${esc(u.first.supplier)}`)}
      ${card('Latest price', `${fePrice(u.latest.price)}`, `${shortDay(u.latest.date)} · ${esc(u.latest.supplier)}`)}
      ${card('First → latest', feChg(u.change), u.change != null && Math.abs(u.change) >= 0.0005 ? `${u.latest.price >= u.first.price ? '+' : ''}${fePrice(u.latest.price - u.first.price)} per ${esc(u.unit)}` : '')}
      ${card('Cheapest vs dearest now', gap != null ? `${esc(u.cheapest.supplier)} · ${fePrice(u.cheapest.price)}` : '<span class="muted">one supplier</span>', gap != null ? `${esc(u.dearest.supplier)} ${fePrice(u.dearest.price)}: ${fePrice(gap)} more per ${esc(u.unit)} (${pc(gap / u.cheapest.price, 1)})` : (u.cheapest ? `${esc(u.cheapest.supplier)} only` : ''))}
    </div></div>`;
  }).join('');
  // The cheapest supplier now in each unit is tinted green (only with a choice of suppliers).
  const isBest = s => { const u = it.units.find(x => x.unit === s.unit); return !!(u && u.suppliersNow > 1 && u.cheapest && u.cheapest.supplier === s.supplier); };
  const supRows = it.suppliers.map(s => `<tr${isBest(s) ? ' class="fe-it-best" title="Cheapest now for this unit"' : ''}><td>${esc(s.supplier)}</td><td>${esc(s.unit)}</td><td class="num">${s.buys}</td><td class="num">${feQty(s.qtyRange)}</td><td class="num">${feQty(s.qtyAll)}</td><td class="num">${feAmt(s.spendAll)}</td><td class="num">${fePrice(s.avg)}</td><td class="num">${fePrice(s.min)}</td><td class="num">${fePrice(s.max)}</td><td class="num">${fePrice(s.first.price)} <span class="muted small">${shortDay(s.first.date)}</span></td><td class="num">${fePrice(s.latest.price)} <span class="muted small">${shortDay(s.latest.date)}</span></td><td class="num">${feChg(s.change)}</td></tr>`).join('');
  const histRows = it.history.map(h => `<tr${h.inRange ? '' : ' class="fe-it-out"'}><td>${shortDay(h.date)}</td><td>${esc(h.supplier)}</td><td>${esc(h.invoiceNo)}</td><td>${esc(h.item)}</td><td class="num">${feQty(h.qty)} ${esc(h.unit)}</td><td class="num">${fePrice(h.price)}</td><td class="num">${feAmt(h.spend)}</td><td class="num">${h.prevPrice == null ? '<span class="muted">first buy</span>' : `${fePrice(h.prevPrice)} → ${fePrice(h.price)}`}</td><td class="num">${h.prevPrice == null ? '' : feChg(h.change)}</td><td>${h.location ? esc(h.location) : ''}</td></tr>`).join('');
  const names = it.names.map(n => `<li><b>${esc(n.name)}</b> <span class="muted">— ${n.suppliers.map(esc).join(', ')}</span></li>`).join('');
  const html = `<div class="fe-item">
    <p class="muted small">${esc(it.category || '')} · ${it.supplierCount} supplier${it.supplierCount === 1 ? '' : 's'} · ${cnt(it.buys)} purchase${it.buys === 1 ? '' : 's'} since ${m0} (${cnt(it.buysRange)} in the selected dates)${S.f.location !== 'All' ? ` · Branch: ${esc([].concat(S.f.location).join(', '))}` : ''}. Prices per unit, ex-VAT (line total ÷ qty).${it.units.length > 1 ? ' Bought in more than one unit, so each unit is shown on its own; they are never added together.' : ''}</p>
    ${unitBlocks}
    ${(() => { const ap = feApprovedOf(it, fePriceIx()); if (!ap) return ''; const lu = it.units[0].latest; return `<h4 class="fe-it-h">Approved price list</h4><p class="small"><b>${esc(ap.item)}</b>${ap.pack ? ` · ${esc(ap.pack)}` : ''}${ap.code ? ` · <span class="muted">${esc(ap.code)}</span>` : ''}: lowest <b>${fePrice(ap.lowest)}</b> from ${esc(ap.recommended)} (recommended)${ap.quotes.length > 1 ? `; quotes ${ap.quotes.map(q => `${esc(q.supplier)} ${fePrice(q.price)}`).join(' · ')}` : ''}${ap.status && !/^ok$/i.test(ap.status) ? ` · <span class="fe-warn">${esc(ap.status)}</span>` : ''}. Latest paid ${fePrice(lu.price)} (${esc(lu.supplier)}) ${feVsApproved(lu.price, ap)}. <span class="muted">Matched by name; check the pack size on the list.</span></p>`; })()}
    <h4 class="fe-it-h">Suppliers</h4>
    <div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Supplier</th><th scope="col">Unit</th><th scope="col" class="num">Buys</th><th scope="col" class="num">Qty · dates</th><th scope="col" class="num">Qty · all time</th><th scope="col" class="num">Spend · all time</th><th scope="col" class="num">Avg price</th><th scope="col" class="num">Lowest</th><th scope="col" class="num">Highest</th><th scope="col" class="num">First price</th><th scope="col" class="num">Latest price</th><th scope="col" class="num">Change</th></tr></thead><tbody>${supRows}</tbody></table></div>
    <h4 class="fe-it-h">Price history <span class="muted small">(newest first; each change is against the same supplier's previous buy in the same unit; greyed rows are outside the selected dates)</span></h4>
    <div class="tbl-wrap fe-it-hist"><table class="fe-table"><thead><tr><th scope="col">Date</th><th scope="col">Supplier</th><th scope="col">Invoice</th><th scope="col">Name on bill</th><th scope="col" class="num">Qty</th><th scope="col" class="num">Unit price</th><th scope="col" class="num">Line total</th><th scope="col" class="num">Before → after</th><th scope="col" class="num">Change</th><th scope="col">Branch</th></tr></thead><tbody>${histRows}</tbody></table></div>
    <h4 class="fe-it-h">Names matched as this item</h4>
    <ul class="fe-it-names">${names}</ul>
  </div>`;
  feModal(it.name, 'Item detail: every supplier, quantity and price', html);
  $('#kpiModal').classList.add('fe-wide');
  const body = $('#kpiModalBody');
  if (body) body.scrollTop = 0;
}

