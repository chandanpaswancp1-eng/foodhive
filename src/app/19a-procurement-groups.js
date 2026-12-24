// ---------- Procurement group pages (restructure part 3, Dec 2026) ----------
// Each page shows its groups of the officer board (feProcBoard) above its
// own sections; the sections are the ones the old Procurement & Sales tabs
// held, drawn by the same renderers.
const PROC_BOARD = {
  procsales: ['Cost of goods'],
  procpos: ['Purchase orders', 'Invoices & PO matching'],
  payables: ['Payables'],
  inventory: ['Stock']
};
function renderProcPage(page, title, sub) {
  const ready = feEnsure(['proc']);
  feStatus(page, ['proc'], ready);
  const f = procFigures(null, { sel: false });
  f.kitchenList = feKitchens();
  const [from, to] = feRange();
  const prev = feProcPrev(from, to, S.f.location);
  const groups = page === 'procpos' ? (FE.posView === 'inv' ? ['Invoices & PO matching', 'Bills & payables', 'Price check (trackers)', 'Tracker vs Zoho'] : ['Purchase orders']) : PROC_BOARD[page];
  const board = feProcBoard(f, prev, groups);
  const el = $('#proc-dash-' + page);
  if (el) {
    const loc = S.f.location === 'All' ? 'All Branches' : esc(Array.isArray(S.f.location) ? S.f.location.join(', ') : S.f.location);
    el.innerHTML = `<div class="proc-head"><div class="proc-head-left"><h2 class="proc-title">${esc(title)} · ${loc}</h2><p class="proc-sub">${sub}</p></div></div>` + board.html;
    board.wire(el);
  }
  return f;
}
function fePoMatch(from, to) {
  const h = FE.zoho.pos && FE.zoho.pos.history;
  if (!S.zoho || !Array.isArray(S.zoho.bills) || !Array.isArray(h)) return null;
  const ks = feKitchens();
  const g = feGrpo();
  const key = [from, to, ks.join(','), FE.ver, S.zoho.lastSync, FE.zoho.pos.checkedAt, FE.grpo.cacheKey].join('|');
  if (FE.poMatchKey !== key) {
    // Only bills with cost-of-goods or packaging lines (the bills read into
    // purchases); equipment and service bills are not ordered by PO.
    const only = new Set(feRows('proc', 'purchases', { loc: 'All' }).filter(p => p.billId).map(p => String(p.billId)));
    FE.poMatchKey = key; FE.poMatchVal = FHEntries.poMatch(feBillsK(), h, from, to, ks, only.size ? only : null, g.links);
  }
  return FE.poMatchVal;
}
function feDrillInflation(infl) {
  const [a, b] = feRange();
  feModal('Price inflation, like for like', `${shortDay(a)} – ${shortDay(b)} vs the previous period of the same length · ${cnt(infl.items)} items bought in both · basket ${infl.pct > 0 ? '+' : ''}${pc(infl.pct, 1)} at the earlier quantities · AED ${feAmt(infl.cost)} on this period's quantities. Average price paid per period; a price ratio outside 0.5–2× is taken as a pack-size difference and left out.`, feTable([
    { label: 'Item', html: r => `<a href="#" class="fe-ilink" data-item="${esc(r.item)}">${esc(r.item)}</a>` },
    { label: 'Unit', val: r => r.unit || '' },
    { label: 'Earlier price', num: true, val: r => fePrice(r.prevPrice) },
    { label: 'Price now', num: true, val: r => fePrice(r.price) },
    { label: 'Change', num: true, html: r => `<span class="${r.change > 0.005 ? 'fe-bad' : r.change < -0.005 ? 'fe-ok' : ''}">${r.change > 0 ? '+' : ''}${pc(r.change, 1)}</span>` },
    { label: 'Qty now', num: true, val: r => feQty(r.qty) },
    { label: 'Cost of change', num: true, html: r => `<span class="${r.cost > 0.5 ? 'fe-bad' : r.cost < -0.5 ? 'fe-ok' : ''}">${r.cost > 0 ? '+' : ''}${feAmt(r.cost)}</span>` }
  ], infl.rows.slice(0, 500)));
  $('#kpiModal').classList.add('fe-wide');
  $$('#kpiModalBody .fe-ilink').forEach(x => { x.onclick = e => { e.preventDefault(); feDrillItem(x.dataset.item); }; });
}
// POs & Invoices has two views (user, 8 Dec 2026: "make a button for po and
// invoice separately"): Purchase Orders (its board group, the PO report and
// Open POs) or Supplier Invoices (its board group, PO Match by Supplier and
// the invoice report). FE.posView is kept while the page is open.
function renderProcPos() {
  if (FE.posView !== 'inv') FE.posView = 'po';
  const inv = FE.posView === 'inv';
  const mp = $('#poMatchPanel'), op = $('#posOpenPanel');
  if (mp) mp.hidden = !inv;
  if (op) op.hidden = inv;
  renderProcPage('procpos', 'Purchase Orders & Invoices', 'Open purchase orders are as of today, whatever the dates. Bills and PO matching follow the dates and the Branch filter.');
  const [from, to] = feRange();
  const pm = fePoMatch(from, to);
  const t = $('#poMatch');
  if (t) {
    if (!pm) t.innerHTML = `<tbody><tr><td class="fe-empty">${FE.zoho.pos && FE.zoho.pos.error ? esc(String(FE.zoho.pos.error)) : FE.zoho.pos && !FE.zoho.pos.history ? 'The PO history arrives with the next hourly Zoho PO sync.' : 'Loading Zoho bills and purchase orders…'}</td></tr></tbody>`;
    else {
      const rows = pm.bySupplier;
      t.innerHTML = `<thead><tr><th scope="col">Supplier</th><th scope="col" class="num">Bills</th><th scope="col" class="num">Billed (incl. VAT)</th><th scope="col" class="num">Matched to a PO</th><th scope="col" class="num">Match %</th><th scope="col" class="num">Without a PO</th></tr></thead><tbody>${
        rows.length ? rows.map((r, i) => `<tr class="fe-click" data-i="${i}" title="List this supplier's bills"><td>${esc(r.vendor)}</td><td class="num">${cnt(r.bills)}</td><td class="num">${feAmt(r.value)}</td><td class="num">${feAmt(r.matchedValue)}</td><td class="num ${r.pct != null && r.pct < 0.5 ? 'fe-bad' : ''}">${r.pct == null ? '–' : pc(r.pct, 0)}</td><td class="num">${feAmt(r.value - r.matchedValue)}</td></tr>`).join('')
          : '<tr><td colspan="6" class="fe-empty">No Zoho bills dated in the range.</td></tr>'
      }${rows.length ? `<tr class="fe-total"><td>Total</td><td class="num">${cnt(pm.bills)}</td><td class="num">${feAmt(pm.value)}</td><td class="num">${feAmt(pm.matchedValue)}</td><td class="num">${pm.pct == null ? '–' : pc(pm.pct, 0)}</td><td class="num">${feAmt(pm.value - pm.matchedValue)}</td></tr>` : ''}</tbody>`;
      $$('tr.fe-click', t).forEach(tr => { tr.onclick = () => { const r = rows[+tr.dataset.i]; const bills = pm.rows.filter(x => FHEntries.sameParty(x.vendor, r.vendor)); feModal(r.vendor, `${cnt(bills.length)} bills in ${shortDay(from)} – ${shortDay(to)}: matched by the PO the team's PO & invoice tracker names for the invoice, else the PO number in the bill's reference, else a PO from the same supplier up to ${FHEntries.PO_MATCH_DAYS} days earlier within ${pc(FHEntries.PO_MATCH_TOL, 0)} of the amount.`, feTable([
        { label: 'Date', val: x => hrDate(x.date) }, { label: 'Bill', val: x => x.number }, { label: 'Branch', val: x => x.branch }, { label: 'Total', num: true, val: x => feAmt(x.total) },
        { label: 'PO', val: x => x.po || '—' }, { label: 'PO date', val: x => (x.poDate ? hrDate(x.poDate) : '') }, { label: 'PO total', num: true, val: x => (x.poTotal == null ? '' : feAmt(x.poTotal)) }, { label: 'Matched by', val: x => (x.how === 'grpo' ? 'stated in the tracker' : x.how === 'reference' ? 'reference no.' : x.how === 'amount' ? 'supplier + amount' : '') }
      ], bills)); }; });
    }
  }
  const n = feRenderProcConsolidated() || {};
  if (!inv) feRenderPos();
  feRenderGrpo(inv);
  const bar = $('#procposView');
  if (bar) {
    const b = (v, label, count, note) => `<button type="button" class="fe-subtab${FE.posView === v ? ' on' : ''}" role="tab" aria-selected="${FE.posView === v}" data-v="${v}" title="${esc(note)}">${label} <span class="fe-tab-n">${count == null ? '–' : cnt(count)}</span></button>`;
    bar.innerHTML = b('po', 'Purchase Orders', n.pos, 'Open purchase orders in Zoho, as of today') + b('inv', 'Supplier Invoices', n.invs, 'Supplier bills dated in the selected dates');
    bar.onclick = e => { const x = e.target.closest('[data-v]'); if (!x || x.dataset.v === FE.posView) return; FE.posView = x.dataset.v; render(); };
  }
}
function renderPayablesPage() {
  renderProcPage('payables', 'Payables & Terms', 'Open Zoho bills as of today against each supplier\'s credit terms, and the approved price list. Only the Branch filter applies.');
  feRenderPayables();
}
function renderInventoryPage() {
  const f = renderProcPage('inventory', 'Inventory & COGS', 'Cost of goods per branch and category (opening + purchases − closing where counted), month-end stock, the count plan and sheets, saved counts and the Inventory Valuation.');
  const t = $('#invCogs');
  if (t) {
    const rows = (f.cg.detail || []).filter(r => r.category !== 'Cleaning & Disposables' && (r.bought || r.counted || r.basis === 'estimate')).sort((a, b) => a.location.localeCompare(b.location) || String(a.category).localeCompare(String(b.category)));
    const sumK = k => rows.reduce((a, r) => a + (+r[k] || 0), 0);
    const B = { stock: 'counts', purchases: 'purchases', mixed: 'counts + purchases', estimate: 'estimate at target' };
    t.innerHTML = `<thead><tr><th scope="col">Branch</th><th scope="col">Category</th><th scope="col" class="num">Opening</th><th scope="col" class="num">+ Purchases</th><th scope="col" class="num">− Closing</th><th scope="col" class="num">= Cost of goods</th><th scope="col">Basis</th></tr></thead><tbody>${
      rows.length ? rows.map(r => `<tr><td>${esc(r.location)}</td><td>${esc(r.category)}</td><td class="num">${r.counted ? feAmt(r.open) : '–'}</td><td class="num">${feAmt(r.bought)}</td><td class="num">${r.counted ? feAmt(r.close) : '–'}</td><td class="num"><b>${feAmt(r.used)}</b></td><td class="small muted">${esc(B[r.basis] || r.basis || '')}</td></tr>`).join('') + `<tr class="fe-total"><td>Total</td><td></td><td class="num">${feAmt(sumK('open'))}</td><td class="num">${feAmt(sumK('bought'))}</td><td class="num">${feAmt(sumK('close'))}</td><td class="num">${feAmt(sumK('used'))}</td><td></td></tr>`
        : '<tr><td colspan="7" class="fe-empty">No purchases or counts for these dates.</td></tr>'
    }</tbody>`;
  }
  const [from, to] = feRange();
  feSection('proc', 'stock', feRows('proc', 'stock', { from: FHEntries.addMonths(from.slice(0, 7), -1) + '-01', to }), [], {});
  feRenderInventory();
}

function renderProcSales() {
  const ready = feEnsure(['proc']);
  feStatus('procsales', ['proc'], ready);
  feChips('procsales');
  {
    const [a, b] = feRange();
    feTabs('proc', { purchases: feRows('proc', 'purchases', { from: a, to: b }).length, stock: feRows('proc', 'stock', { from: FHEntries.addMonths(a.slice(0, 7), -1) + '-01', to: b }).length , suppliers: feSupplierData().suppliers.length, pos: feOpenPos().length, payables: (fePayables() || { rows: [] }).rows.length, inventory: feInvCountTab() });
  }
  const sel = FE.sel.procsales;
  const f = procFigures();
  const fAll = Object.keys(sel).length ? procFigures(null, { sel: false }) : f;
  const cgAll = fAll.cg;
  f.kitchenList = feKitchens();
  const cg = f.cg, has = cg.purchases.length > 0 || cg.estimated > 0;
  const est = cg.estimated ? ' <small class="kv-note">est.</small>' : '';
  const allocNote = cg.allocated ? ' For part of a month, the range carries its share (by Net Sales) of that whole month\'s cost of goods, since deliveries do not arrive every day.' : '';
  const estNote = allocNote + (cg.estimated ? ` Includes ${money(cg.estimated)} estimated at the ${pc(f.target, 0)} target for branch-months with no food purchases entered.` : '');
  const basisNote = cg.basis === 'estimate' ? `an estimate of ${pc(f.target, 0)} of Net Sales (no food purchases entered)` : cg.basis === 'stock' ? 'opening stock + purchases − closing stock' : cg.basis === 'mixed' ? 'opening + purchases − closing for categories counted at both ends of a full month, purchases for the rest' : 'purchases basis: no category counted at both ends of a full month in the range';
  const top = f.suppliers[0];
  const pay = fePayables(), pcx = fePriceCheck();
  const plNote = FE.ref.prices && !FE.ref.prices.rows.length ? ' Upload the approved price list under Payables & Terms.' : '';

  // ---------- procurement exception detection ----------
  const pos = feOpenPos(), ks = feKitchens(), today = dkey(Date.now());
  const latePos = pos.filter(p => !p.draft && p.deliveryDate && p.deliveryDate < today && p.unbilled > 0);
  const draftPos = pos.filter(p => p.draft);
  const overDueBills = pay ? pay.rows.filter(r => r.overdue > 0) : [];
  const overLimitSup = pay && FE.ref.terms ? pay.overLimit : [];
  const priceVarianceLines = pcx ? pcx.aboveLines : [];
  const offListLines = pcx ? pcx.offLines : [];
  const priceRises = f.rises || [];

  // ---------- page header, officer KPI board, exceptions ----------
  const [from, to] = feRange();
  const locLabel = S.f.location === 'All' ? 'All Branches' : esc(S.f.location);
  const monLabel = `${shortDay(from)} – ${shortDay(to)}`;
  const prev = feProcPrev(from, to, S.f.location, sel);
  const board = feProcBoard(f, prev, PROC_BOARD.procsales);

  const exceptionAlerts = [];
  if (latePos.length > 0) exceptionAlerts.push({ type: 'bad', title: `${latePos.length} purchase order${latePos.length === 1 ? '' : 's'} past expected delivery`, sub: `AED ${feAmt(latePos.reduce((a, p) => a + p.unbilled, 0))} not yet invoiced · ${latePos.map(p => esc(p.vendor)).slice(0, 3).join(', ')}${latePos.length > 3 ? '…' : ''}`, action: 'Review open POs', handler: feOpenTab('pos') });
  if (overDueBills.length > 0) exceptionAlerts.push({ type: 'bad', title: `${overDueBills.length} supplier${overDueBills.length === 1 ? '' : 's'} with overdue bills`, sub: `AED ${feAmt(overDueBills.reduce((a, r) => a + r.overdue, 0))} past due date · ${overDueBills.map(r => esc(r.name)).slice(0, 3).join(', ')}${overDueBills.length > 3 ? '…' : ''}`, action: 'View payables', handler: feOpenPayables });
  if (overLimitSup.length > 0) exceptionAlerts.push({ type: 'warn', title: `${overLimitSup.length} supplier${overLimitSup.length === 1 ? '' : 's'} over credit limit`, sub: overLimitSup.map(r => `${esc(r.name)} ${pc(r.creditUsed, 0)}`).slice(0, 3).join(', ') + (overLimitSup.length > 3 ? '…' : ''), action: 'Review terms', handler: feOpenPayables });
  if (priceVarianceLines.length > 0) exceptionAlerts.push({ type: 'warn', title: `${priceVarianceLines.length} bill line${priceVarianceLines.length === 1 ? '' : 's'} paid above approved price`, sub: `AED ${feAmt(pcx.above)} extra vs approved list · ${priceVarianceLines.map(l => esc(l.p.item)).slice(0, 3).join(', ')}${priceVarianceLines.length > 3 ? '…' : ''}`, action: 'Review price variance', handler: () => feDrillPriceCheck('above') });
  if (priceRises.length > 0) exceptionAlerts.push({ type: 'warn', title: `${priceRises.length} item${priceRises.length === 1 ? '' : 's'} with a price increase`, sub: `Latest unit cost over +${Math.round(FHEntries.PRICE_RISE * 100)}% vs start of range`, action: 'View price changes', handler: () => feDrillPrices(f) });
  if (offListLines.length > 0) exceptionAlerts.push({ type: 'warn', title: `${offListLines.length} line${offListLines.length === 1 ? '' : 's'} bought off the recommended supplier`, sub: `AED ${feAmt(pcx.offList)} spent outside the recommended supplier`, action: 'Review off-list buys', handler: () => feDrillPriceCheck('off') });

  let html = `
    <div class="proc-head">
      <div class="proc-head-left">
        <h2 class="proc-title">Purchasing · ${locLabel}</h2>
        <p class="proc-sub">Cost of goods, spend, suppliers and prices for <b>${monLabel}</b>. Purchase orders, payables and stock have their own pages; the list below links to them.</p>
      </div>
      <div class="proc-head-act">
        <button type="button" class="btn-yellow" id="fe-proc-refresh" title="Reload the page with the latest Zoho data">↻ Refresh</button>
        <label class="btn-yellow fe-inv-up" title="Upload purchases (Excel/CSV)">⤒ Upload Purchases<input type="file" id="fe-proc-purch-file" accept=".xlsx,.xls,.csv" hidden></label>
        <label class="btn-yellow" title="Upload the approved price list">⤒ Price List<input type="file" id="fe-proc-pricelist-file" accept=".xlsx,.xls" hidden></label>
      </div>
    </div>`;
  html += board.html;
  html += exceptionAlerts.length
    ? `<div class="proc-exceptions"><div class="eg-title">Needs your attention</div>${exceptionAlerts.map(ex => `<div class="proc-exception proc-click" role="button" tabindex="0"><div class="ex-icon ${ex.type}">${ex.type === 'bad' ? '⚠' : '⚡'}</div><div class="ex-body"><div class="ex-title">${ex.title}</div><div class="ex-sub">${ex.sub}</div><div class="ex-action">${ex.action} →</div></div></div>`).join('')}</div>`
    : `<div class="proc-empty"><div class="fe-icon">✓</div><h3>No exceptions</h3><p>POs on schedule, bills current, no supplier over its credit limit and no price variances.</p></div>`;

  // The page's own sections (charts, price changes, kitchens, items bought
  // and the tabs incl. Inventory) stay in place below; only #proc-dash is redrawn.
  const dash = $('#proc-dash');
  if (dash) {
    dash.innerHTML = html;
    board.wire(dash);
    $$('.proc-exception.proc-click', dash).forEach((el, i) => { const h = exceptionAlerts[i].handler; el.onclick = () => h(); el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); h(); } }; });
  }

  // Wire up file uploads
  $('#fe-proc-purch-file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) feUploadPurchases(f); };
  $('#fe-proc-pricelist-file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) feUploadRef('prices', f); };
  $('#fe-proc-refresh').onclick = () => { location.reload(); };


  // ---------- charts ----------
  const pDay = {}, sDay = {};
  cgAll.purchases.forEach(p => { pDay[p.date] = (pDay[p.date] || 0) + cgAll.lineTotal(p); });
  feOrders().forEach(o => { if (!o.cancelled) { const d = dkey(o.receivedAt); sDay[d] = (sDay[d] || 0) + o.netSales; } });
  const days = [];
  for (let d = from; d <= to && d <= feToday() && days.length < 400; d = addDays(d, 1)) days.push(d);
  if (!cgAll.purchases.length || !days.length) mk('c-fe-pvs', { __empty: true, __emptyText: `No purchases entered for ${shortDay(from)} – ${shortDay(to)}. Use Entries → Purchases: + Add or Upload / paste.${cgAll.estimated ? ` Food cost is estimated at ${pc(f.target, 0)} of sales meanwhile.` : ''}` });
  else mk('c-fe-pvs', {
    type: 'bar',
    data: { labels: days.map(shortDay), datasets: [
      { type: 'bar', label: 'Purchases', data: days.map(d => pDay[d] || 0), backgroundColor: Y, order: 2, datalabels: { display: false } },
      { type: 'line', label: 'Net Sales', data: days.map(d => sDay[d] || 0), borderColor: BLUE, backgroundColor: BLUE, borderWidth: 2, pointRadius: days.length > 40 ? 0 : 2, order: 1, datalabels: { display: false } }
    ] },
    options: baseOpts({
      plugins: { legend: { display: true, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 12 } } }, tooltip: Object.assign({}, pbiTooltip, { callbacks: { label: c => `${c.dataset.label}: ${feAmt(c.raw)}`, footer: () => 'Click to show this day only' } }) },
      interaction: { mode: 'index', intersect: false },
      scales: { x: { ...gridless, ticks: { font: { size: 12 }, maxRotation: 0, autoSkip: true } }, y: { beginAtZero: true, ticks: { callback: money, maxTicksLimit: 5 }, grid: { color: '#eee' } } }
    })
  });
  feClickChart('c-fe-pvs', days, 'procsales', 'day');
  const cats = Object.entries(cgAll.byCat).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ k, v }));
  if (cats.length) donut('c-fe-pcat', cats, { legend: 'right' }); else mk('c-fe-pcat', { __empty: true, __emptyText: 'No purchases entered for this range.' });
  feClickChart('c-fe-pcat', cats.map(c => c.k), 'procsales', 'category');
  feRenderOtherFood(cgAll);
  const sup = fAll.suppliers.slice(0, 10);
  if (sup.length) hbar('c-fe-supp', sup, { name: 'Purchases' }); else mk('c-fe-supp', { __empty: true, __emptyText: 'No purchases entered for this range.' });
  feClickChart('c-fe-supp', sup.map(s => s.k), 'procsales', 'supplier');

  // Price changes table (in-panel already rendered above)
  const pt = $('#fe-prices');
  if (pt) {
    const list = fAll.prices.filter(p => Math.abs(p.change) >= 0.005).slice(0, 60);
    pt.innerHTML = `<thead><tr><th scope="col">Item</th><th scope="col">Supplier</th><th scope="col" class="num">Before</th><th scope="col" class="num">Latest</th><th scope="col" class="num">Change</th></tr></thead><tbody>${
      list.length ? list.map(p => `<tr class="proc-click${sel.item === p.item ? ' fe-on' : ''}" data-k="${esc(p.item)}" title="Open ${esc(p.item)}: every supplier, quantity and price"><td>${esc(p.item)} <span class="muted small">/${esc(p.unit)}</span></td><td>${esc(p.supplier)}</td><td class="num" title="${esc(p.prevDate)}">${feAmt(p.prevCost)}</td><td class="num" title="${esc(p.lastDate)}">${feAmt(p.lastCost)}</td><td class="num ${p.pack ? 'fe-warn' : p.change > FHEntries.PRICE_RISE ? 'fe-bad' : p.change < 0 ? 'fe-ok' : ''}"${p.pack ? ` title="${esc((p.change > 0 ? '+' : '') + pc(p.change, 1))}: a different pack size bought under this name"` : ''}>${p.pack ? 'check pack size' : (p.change > 0 ? '+' : '') + pc(p.change, 1)}</td></tr>`).join('')
        : '<tr><td colspan="5" class="fe-empty">No price changes: needs the same item bought at least twice.</td></tr>'
    }</tbody>`;
    $$('tr.proc-click', pt).forEach(tr => { tr.onclick = () => feDrillItem(tr.dataset.k); });
  }

  kitchenCompareTable('kc-procsales', 'procsales');
  feRenderItems();

  // ---------- tabs section ----------
  const pRows = cgAll.purchases.filter(p => (!sel.day || p.date === sel.day) && (!sel.category || p.category === sel.category) && (!sel.supplier || feSameSup(p.supplier, sel.supplier)) && (!sel.item || p.item === sel.item));
  feSection('proc', 'purchases', pRows, [{ label: 'Line total', val: p => feAmt(cgAll.lineTotal(p)), sum: p => cgAll.lineTotal(p) }], { onRow: p => feSelect('procsales', 'supplier', p.supplier), rowTitle: 'Click a row to show only its supplier, or an item name for its full detail', cells: { item: r => `<td><a href="#" class="fe-ilink" data-item="${esc(r.item)}" title="Open ${esc(r.item)}: every supplier, quantity and price">${esc(r.item)}</a></td>` } });
  feRenderSuppliers();
}// ---------- suppliers by location (Procurement & Sales tab) ----------
// Every supplier's purchases in the dates, split by kitchen (Branch filter
// applies), from FHEntries.supplierMatrix over the merged Zoho + typed lines.
FE.supOpen = null;
let feSupCache = { key: '', data: null };
function feSupplierData() {
  const [a, b] = feRange(), ks = feKitchens();
  const key = [FE.ver, a, b, ks.join(','), Object.keys(FE.docs.proc).length, Object.keys(FE.zoho.proc).length].join('|');
  if (feSupCache.key === key) return feSupCache.data;
  const rows = feRows('proc', 'purchases', { from: a, to: b }).filter(p => ks.includes(p.location));
  const data = Object.assign(FHEntries.supplierMatrix(rows, ks), { rows, from: a, to: b });
  feSupCache = { key, data };
  return data;
}
// Open POs per supplier key and kitchen (once Zoho POs are connected).
function feOpenPos() {
  const d = FE.zoho.pos;
  if (!d || d.error || !Array.isArray(d.pos)) return [];
  const ks = feKitchens();
  return d.pos.filter(p => ks.includes(p.branch)).map(p => Object.assign({}, p, { unbilled: FHEntries.poUnbilled(p), undelivered: FHEntries.poUndelivered(p), recvNotBilled: FHEntries.poReceivedNotBilled(p), draft: FHEntries.poIsDraft(p) }));
}
function feRenderSuppliers() {
  const el = $('#fe-sec-proc-suppliers');
  if (!el) return;
  feLoadPos();
  const m = feSupplierData(), ks = m.kitchens;
  const pos = feOpenPos(), poBy = {};
  pos.filter(p => !p.draft).forEach(p => { const k = FHEntries.supplierKey(p.vendor) + '|' + p.branch; poBy[k] = (poBy[k] || 0) + p.unbilled; });
  const hasPo = pos.length > 0;
  if (!m.suppliers.length) {
    el.innerHTML = `<div class="fe-empty-box"><p><b>No purchases ${S.f.location === 'All' ? '' : 'for ' + esc(S.f.location) + ' '}in these dates.</b> Pick a wider date range, set Branch to All, or add purchases in the Purchases tab. Zoho bills appear here once their lines are read.</p></div>`;
    return;
  }
  const kc = (s, k) => {
    const c = s.cells[k];
    if (!c.spend) return `<td class="num muted">–</td>`;
    const po = poBy[s.key + '|' + k];
    return `<td class="num fe-click-cell" data-cell="${esc(s.key)}" data-k="${esc(k)}" title="Click for the bill lines"><b>${feAmt(c.spend)}</b><div class="small muted">${pc(c.spend / (m.byKitchen[k] || 1), 0)} · ${cnt(c.bills)} bill${c.bills === 1 ? '' : 's'}${po ? ` · <span class="fe-po-n">PO ${feAmt(po)}</span>` : ''}</div></td>`;
  };
  const rowsHtml = m.suppliers.map(s => {
    const open = FE.supOpen === s.key;
    return `<tr class="fe-click fe-sup-row${open ? ' on' : ''}" data-sup="${esc(s.key)}"><td><span class="fe-sup-tw">${open ? '▾' : '▸'}</span> <b>${esc(s.name)}</b>${s.names.length > 1 ? ` <span class="muted small" title="${esc(s.names.join(' · '))}">(${s.names.length} spellings)</span>` : ''}</td>${ks.map(k => kc(s, k)).join('')}${ks.length > 1 ? `<td class="num"><b>${feAmt(s.total)}</b></td>` : ''}<td class="num">${pc(s.share, 1)}</td><td class="num">${cnt(s.itemCount)}</td><td>${hrDate(s.last)}</td></tr>${open ? `<tr class="fe-sup-items"><td colspan="${ks.length + (ks.length > 1 ? 5 : 4)}">${feSupplierItems(s, ks)}</td></tr>` : ''}`;
  }).join('');
  const tot = `<tr class="fe-total"><td>Total · ${cnt(m.suppliers.length)} supplier${m.suppliers.length === 1 ? '' : 's'}</td>${ks.map(k => `<td class="num">${feAmt(m.byKitchen[k])}<div class="small muted">${m.total ? pc(m.byKitchen[k] / m.total, 0) : ''}</div></td>`).join('')}${ks.length > 1 ? `<td class="num">${feAmt(m.total)}</td>` : ''}<td class="num">100%</td><td></td><td></td></tr>`;
  el.innerHTML = `<div class="fe-sec-head"><p class="muted small">Every supplier's purchases ${hrDate(m.from)} – ${hrDate(m.to)} by kitchen, ex-VAT (Zoho bills and typed purchases). Under each figure: its share of that kitchen's purchases and the bills.${hasPo ? ' <span class="fe-po-n">PO</span> = open purchase orders in Zoho.' : ''} <b>Click a supplier</b> for its items by kitchen, or a figure for its bill lines.</p><button type="button" class="fe-btn ghost" id="feSupCsv">⤓ CSV</button></div>
    <div class="tbl-wrap"><table class="fe-table fe-sup" id="feSupT"><thead><tr><th scope="col">Supplier</th>${ks.map(k => `<th scope="col" class="num">${esc(k)}</th>`).join('')}${ks.length > 1 ? '<th scope="col" class="num">Total</th>' : ''}<th scope="col" class="num">% of purchases</th><th scope="col" class="num">Items</th><th scope="col">Last purchase</th></tr></thead><tbody>${rowsHtml}${tot}</tbody></table></div>`;
  $('#feSupCsv').onclick = () => feSuppliersCsv(m);
  $('#feSupT').addEventListener('click', e => {
    const it = e.target.closest('[data-item]');
    if (it) { e.stopPropagation(); feDrillItem(it.dataset.item); return; }
    const gen = e.target.closest('[data-generic]');
    if (gen) { e.stopPropagation(); const s = m.suppliers.find(x => x.key === gen.dataset.generic); feLinesModal(`${s ? s.name : ''} · bill lines with no item name`, 'Zoho bills that give a total without listing items; counted in purchases under the supplier\'s usual food group', m.rows.filter(p => FHEntries.supplierKey(p.supplier) === gen.dataset.generic && FHEntries.isGenericLine(p))); return; }
    const only = e.target.closest('[data-only]');
    if (only) { e.stopPropagation(); const s = m.suppliers.find(x => x.key === only.dataset.only); FE.tab.proc = 'purchases'; feSelect('procsales', 'supplier', s.name); return; }
    const cell = e.target.closest('[data-cell]');
    if (cell) { feSupplierCell(m, cell.dataset.cell, cell.dataset.k); return; }
    const row = e.target.closest('[data-sup]');
    if (row) { FE.supOpen = FE.supOpen === row.dataset.sup ? null : row.dataset.sup; feRenderSuppliers(); }
  });
}
// One supplier's items, a column group per kitchen.
function feSupplierItems(s, ks) {
  const head = `<tr><th scope="col">Item</th><th scope="col">Unit</th>${ks.map(k => `<th scope="col" class="num">${esc(k)} qty</th><th scope="col" class="num">Avg price</th><th scope="col" class="num">Latest</th>`).join('')}<th scope="col" class="num">Spend</th></tr>`;
  const body = s.items.map(it => `<tr><td>${it.generic ? `<button type="button" class="fe-link muted" data-generic="${esc(s.key)}" title="Zoho bills that give a total without listing items. Click for each line, its bill and the food group it was counted under.">${esc(it.name)}</button>` : `<button type="button" class="fe-link" data-item="${esc(it.name)}" title="Every supplier and price for this item">${esc(it.name)}</button>`}</td><td class="small">${esc(it.unit)}</td>${ks.map(k => { const c = it.cells[k]; return c ? `<td class="num">${it.generic ? '' : esc(String(c.qty))}</td><td class="num">${it.generic ? '' : fePrice(c.avg)}</td><td class="num" title="${esc(hrDate(c.latestDate))}">${it.generic ? '' : fePrice(c.latest)}</td>` : '<td class="num muted">–</td><td></td><td></td>'; }).join('')}<td class="num">${feAmt(it.total)}</td></tr>`).join('');
  return `<div class="fe-sup-box"><div class="fe-sup-bar"><span class="small muted">${cnt(s.itemCount)} items from ${esc(s.name)}; prices ex-VAT per unit.</span><button type="button" class="fe-btn ghost hx-mini" data-only="${esc(s.key)}">Show only this supplier</button></div><div class="tbl-wrap"><table class="fe-table">${head}${body}</table></div></div>`;
}
// The bill lines behind one supplier × kitchen figure.
function feSupplierCell(m, key, k) {
  const s = m.suppliers.find(x => x.key === key);
  if (!s) return;
  const rows = m.rows.filter(p => p.location === k && FHEntries.supplierKey(p.supplier) === key).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const tot = rows.reduce((a, p) => a + (p.qty || 0) * (p.unitCost || 0), 0);
  feModal(`${s.name} · ${k}`, `${rows.length} lines · ${hrDate(m.from)} – ${hrDate(m.to)} · AED ${feAmt(tot)}`, `<div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Date</th><th scope="col">Invoice</th><th scope="col">Item</th><th scope="col" class="num">Qty</th><th scope="col">Unit</th><th scope="col" class="num">Unit price</th><th scope="col" class="num">Total</th><th scope="col"></th></tr></thead><tbody>${
    rows.map(p => `<tr><td>${hrDate(p.date)}</td><td>${esc(p.invoiceNo || '')}</td><td>${esc(p.item)}</td><td class="num">${esc(String(p.qty))}</td><td>${esc(p.unit || '')}</td><td class="num">${fePrice(p.unitCost)}</td><td class="num">${feAmt((p.qty || 0) * (p.unitCost || 0))}</td><td>${p.source === 'zoho' ? '<span class="fe-ro fe-ro-z">Zoho</span>' : p.source === 'grpo' ? '<span class="fe-ro fe-ro-z" title="From the team\u2019s PO &amp; invoice tracker">GRPO</span>' : '<span class="fe-ro">Typed</span>'}</td></tr>`).join('')
  }<tr class="fe-total"><td colspan="6">Total</td><td class="num">${feAmt(tot)}</td><td></td></tr></tbody></table></div>`);
  $('#kpiModal').classList.add('fe-wide');
}
function feSuppliersCsv(m) {
  const q = v => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const head = ['Supplier', 'Kitchen', 'Item', 'Unit', 'Qty', 'Avg price ex-VAT', 'Latest price ex-VAT', 'Latest price date', 'Spend ex-VAT', 'Supplier spend at kitchen', 'Bills at kitchen', 'Last purchase at kitchen'];
  const rows = [];
  m.suppliers.forEach(s => m.kitchens.forEach(k => {
    const c = s.cells[k];
    if (!c.spend) return;
    s.items.forEach(it => { const ic = it.cells[k]; if (ic) rows.push([s.name, k, it.name, it.unit, it.generic ? '' : ic.qty, it.generic ? '' : ic.avg, it.generic ? '' : ic.latest, ic.latestDate, ic.spend, c.spend, c.bills, c.last]); });
  }));
  const csv = [head].concat(rows).map(r => r.map(v => q(v == null ? '' : v)).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
  a.download = `FoodHive-Suppliers-by-Location-${m.from}-to-${m.to}.csv`;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
