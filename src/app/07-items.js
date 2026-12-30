// ================= PAGE 5: 86 ITEMS =================
function renderItemsPage() {
  const sales = S.ui.itemsView === 'sales';
  $('#kpi-items').hidden = sales;
  $('#grid-items').hidden = sales;
  $('#kpi-item-sales').hidden = !sales;
  $('#grid-item-sales').hidden = !sales;
  if (sales) renderItemSales(); else renderItems86();
}

// Items switched off right now, whatever the date filter: Motor City's
// events in the last GrubCENTER snapshot (S.itemsNow.keys) and Jaddaf's
// switched-off items in the last Atlas catalogue capture (its day). Brand and
// Branch filters apply. null = the server sent no snapshot yet.
// loc: kitchen to count (default the Branch filter); the kitchen table passes
// each kitchen, which a Branch pick must not narrow a second time.
function itemsOffNow(loc) {
  const kitchen = loc == null ? S.f.location : loc;
  const c = S.itemsNow;
  if (!c) return null;
  const keys = c.keys ? new Set(c.keys) : null;
  const atlasDay = c.atlasAt ? dkey(c.atlasAt) : null;
  // The last catalogue's own list when the server has it (an item switched back
  // on by a later capture the same day is not off); older meta: that day's events.
  const atlasOff = Array.isArray(c.atlasOff) ? new Set(c.atlasOff) : null;
  const atlasLatest = new Map();
  if (atlasOff) S.items.forEach(x => { if (x.source !== 'Atlas') return; const k = x.item + '|' + x.brand; if (atlasOff.has(k) && (!atlasLatest.has(k) || x.at > atlasLatest.get(k).at)) atlasLatest.set(k, x); });
  // Off since: the start of the current stock-out, not the first time ever.
  // Older Atlas logs hold one event a day while an item stays off (since
  // 25 Dec 2026 only the switch-off), so walk back over consecutive days.
  const offDays = new Map();
  S.items.forEach(x => { if (x.source !== 'Atlas') return; const k = [x.item, x.brand, x.location].join('|'), d = dkey(x.at);
    const m = offDays.get(k) || offDays.set(k, new Map()).get(k); if (!m.has(d) || x.at < m.get(d)) m.set(d, x.at); });
  const sinceOf = x => { const m = offDays.get([x.item, x.brand, x.location].join('|')); if (!m) return x.at;
    let d = dkey(x.at); while (m.has(addDays(d, -1))) d = addDays(d, -1); return Math.min(m.get(d), x.at); };
  return S.items.filter(x => (x.source === NZ.SNAPSHOT_SOURCE ? !!(keys && keys.has(NZ.itemEventKey(x))) : x.source === 'Atlas' && (atlasOff ? atlasLatest.get(x.item + '|' + x.brand) === x : !!atlasDay && dkey(x.at) === atlasDay))
    && eq(x.brand, S.f.brand) && eq(x.location, kitchen))
    .map(x => ({ ...x, since: x.source === 'Atlas' ? sinceOf(x) : x.at }))
    .sort((a, b) => a.since - b.since);
}
function openItemsNowModal() {
  const L = itemsOffNow() || [];
  const now = Date.now();
  const dur = ms => { const h = Math.floor(ms / 3600e3); return h >= 48 ? `${Math.floor(h / 24)} days` : h >= 1 ? `${h} h` : `${Math.max(1, Math.round(ms / 60e3))} min`; };
  const when = t => new Date(t + 4 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
  const body = $('#kpiModalBody');
  if (body) body.innerHTML = L.length ? `<div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Item</th><th scope="col">Brand</th><th scope="col">Kitchen</th><th scope="col">Off since</th><th scope="col" class="num">Off for</th></tr></thead><tbody>${
    L.map(x => `<tr><td><b>${esc(x.item)}</b>${x.type === 'Modifier' ? ' <span class="muted small">modifier</span>' : ''}</td><td>${esc(x.brand)}</td><td>${esc(x.location)}</td><td style="white-space:nowrap">${when(x.since)}${x.source === 'Atlas' ? ' <span class="muted small">(first seen)</span>' : ''}</td><td class="num" style="white-space:nowrap">${dur(now - x.since)}</td></tr>`).join('')
  }</tbody></table></div>` : '<p class="muted">Nothing is switched off right now for these brands and kitchens.</p>';
  openKpiModal("Currently 86'd", 'Items switched off right now (Motor City: last GrubCENTER snapshot; Jaddaf: last Atlas catalogue capture). The date filter does not apply.');
  $('#kpiModal').classList.add('fe-wide');
}

function renderItems86() {
  const f = S.f;
  const I = S.items.filter(x => dateOk(x.at) && eq(x.brand, f.brand) && eq(x.location, f.location) && eq(x.cuisine, f.cuisine) && (f.item === 'All' || x.item === f.item) && (f.source === 'All' || x.source === f.source) && (f.type === 'All' || x.type === f.type));
  const n = I.length;
  const topB = groupBy(I, x => x.brand).sort((a, b) => b.rows.length - a.rows.length)[0];
  const topL = groupBy(I, x => x.location).sort((a, b) => b.rows.length - a.rows.length)[0];

  const isBrandActive = !!(topB && isPick(f.brand, topB.k));
  const isLocActive = !!(topL && isPick(f.location, topL.k));
  const isAllActive = f.brand === 'All' && f.item === 'All' && f.source === 'All' && f.type === 'All';
  const ordersInScope = base('items').filter(o => !o.cancelled).length;

  kpis('kpi-items', [
    ['86 Items', cnt(n), false, () => {
      // Resets the 86 filters; the kitchen is a global choice (switcher).
      S.f.brand = 'All';
      S.f.item = 'All';
      S.f.source = 'All';
      S.f.type = 'All';
      syncFilterUI();
      renderItems86();
    }, isAllActive, 'Click to reset all 86 filters to show full inventory stock-outs'],
    (() => { const L = itemsOffNow(); return ["Currently 86'd", L ? cnt(L.length) : '–', false, openItemsNowModal, false, "Items switched off right now, whatever the dates: Motor City from GrubCENTER's last availability snapshot, Jaddaf from the last Atlas catalogue capture. Click for the list with how long each has been off.", 'drill']; })(),
    ['86 per 100 Orders', ordersInScope ? (n / ordersInScope * 100).toFixed(2) : '–', false, null, false, '86 events per 100 orders in the same date range, brand and kitchen: stock-outs relative to how busy the kitchen was.'],
    ['Brand with Most 86 Items', topB ? `${esc(topB.k)} · ${cnt(topB.rows.length)}` : '–', true, () => {
      if (!topB) return;
      S.f.brand = (isPick(S.f.brand, topB.k) ? 'All' : topB.k);
      syncFilterUI();
      render();
    }, isBrandActive, topB ? (isBrandActive ? `Currently showing Brand "${topB.k}" (click to reset)` : `Click to filter 86ed items for Brand "${topB.k}"`) : ''],
    ['Location with Most 86 Items', topL ? `${esc(topL.k)} · ${cnt(topL.rows.length)}` : '–', true, () => {
      if (!topL) return;
      setKitchen(isPick(S.f.location, topL.k) ? 'All' : topL.k);
    }, isLocActive, topL ? (isLocActive ? `Currently showing Location "${topL.k}" (click to reset)` : `Click to filter 86ed items for Location "${topL.k}"`) : '']
  ]);

  const cr = (kf, lim) => groupBy(I, kf).map(g => ({ k: g.k, v: g.rows.length })).sort((a, b) => b.v - a.v).slice(0, lim);
  $('#t-ibrand').textContent = `86 Items and %GT 86 Items by ${S.ui.igroup === 'brand' ? 'Brand' : 'Cuisine'}`;
  const tot = n || 1;
  const bRows = cr(x => (S.ui.igroup === 'brand' ? x.brand : x.cuisine), 12);
  combo('c-ibrand', bRows, { name: 'Total 86 Items', pctName: '%GT of 86 Items', fmt: cnt, filterKey: S.ui.igroup === 'brand' ? 'brand' : 'cuisine' });

  kitchenCompareTable('kc-items', 'items');

  hbar('c-idist', cr(x => x.item, 10), { fmt: cnt, filterKey: 'item' });
  donut('c-isrc', groupBy(I, x => x.source).map(g => ({ k: g.k, v: g.rows.length })).sort((a, b) => b.v - a.v), { fmt: cnt, colors: [Y, '#1e88e5', '#555', '#ee2a5c'], filterKey: 'source' });
  donut('c-ityp', groupBy(I, x => x.type).map(g => ({ k: g.k, v: g.rows.length })).sort((a, b) => b.v - a.v), { fmt: cnt, colors: [Y, '#555'], filterKey: 'type' });

  const allTimeItems = S.items.filter(x => eq(x.brand, f.brand) && eq(x.location, f.location) && eq(x.cuisine, f.cuisine) && (f.item === 'All' || x.item === f.item) && (f.source === 'All' || x.source === f.source) && (f.type === 'All' || x.type === f.type));
  const tr = groupBy(allTimeItems, x => dkey(x.at)).map(g => ({ k: g.k, v: g.rows.length })).sort((a, b) => (a.k < b.k ? -1 : 1));
  const iColors = tr.map(r => (S.f.from === r.k && S.f.to === r.k ? '#1d1d1d' : Y));
  const itrendOpts = baseOpts({
    onHover: (e, el) => {
      if (e.native && e.native.target) {
        e.native.target.style.cursor = el && el.length ? 'pointer' : 'default';
      }
    },
    onClick: (e, elements) => {
      if (!elements || !elements.length) return;
      const idx = elements[0].index;
      const row = tr[idx];
      if (!row) return;
      if (S.f.from === row.k && S.f.to === row.k) {
        setDates(...fullRange());
      } else {
        setDates(row.k, row.k);
      }
      dateChanged();
    },
    scales: {
      x: { ...gridless, ticks: { maxTicksLimit: 25, font: { size: 12 } } },
      y: { beginAtZero: true, ticks: { callback: cnt, maxTicksLimit: 5 }, grid: { color: '#eee' } }
    }
  });
  mk('c-itrend', tr.length ? {
    type: 'bar',
    data: {
      labels: tr.map(r => r.k.slice(5)),
      datasets: [{ label: '86 Items', data: tr.map(r => r.v), backgroundColor: iColors, datalabels: tr.length > 25 ? { display: false } : lbl(cnt) }]
    },
    options: itrendOpts
  } : { __empty: true });

  // fix %GT fields
  [['c-ibrand', bRows]].forEach(([id, rows]) => {
    const c = charts[id]; if (c && c.data.datasets[1]) { c.data.datasets[1].data = rows.map(r => r.v / tot * 100); c.update('none'); }
  });
}

// ---------------- PAGE 5b: ITEM SALES (items sold by time) ----------------
// Correctness rules (see plan): a cancelled order's items were never actually
// sold, and a bundle/combo order emits one base-item row plus several
// zero-price modifier rows under the same orderId -- summing qty across those
// would overcount "items sold" (confirmed against the live GrubCENTER data:
// one "Burger Box for 4" order produced 9 rows, 8 of them modifiers). Both
// must be excluded before any sold-item KPI or chart is computed.
//
// GrubCENTER's itemTotalPrice only nets out ITEM-level discounts -- an
// order-level promo code/voucher discount (applied at checkout, not per
// line) never shows up in it. Confirmed against the live data: for orders
// with a sizable order-level discount, summing itemTotalPrice across their
// lines reproduces receiptTotal (gross) almost exactly, not netSales --
// overstating revenue by the full discount amount. netSales in
// all_orders.json is the already-audited figure, so line-item revenue is
// prorated against it per order rather than trusted raw. grossByOrder/
// revenueOf are computed before the item-name filter so the ratio reflects
// the WHOLE order, not just whichever item the user has drilled into.
// Shared by renderItemSales() and the Items-Net-Sales/Avg-Items-per-Order
// drill-down modal, so neither can drift out of sync with the other.
function itemSalesBase() {
  const f = S.f;
  const cancelledIds = new Set(S.orders.filter(o => o.cancelled).map(o => o.id));
  // A line whose order the dashboard does not have (a brand the sync leaves
  // out, GrubCENTER's test fixture) is not a sale. Only days the loaded
  // orders cover are judged, so a line older than them still counts.
  const orderIds = new Set(S.orders.map(o => String(o.id)));
  let firstOrderAt = Infinity; S.orders.forEach(o => { if (o.receivedAt < firstOrderAt) firstOrderAt = o.receivedAt; });
  const hasOrder = x => orderIds.has(String(x.orderId)) || +x.at < firstOrderAt;
  const inScope = x =>
    !cancelledIds.has(x.orderId) && hasOrder(x) &&
    // Items has no Channel control, so a channel picked on another page
    // must not narrow it unseen.
    eq(x.brand, f.brand) && eq(x.location, f.location) &&
    // The Item Sales hour and slot charts set S.f.hour / S.f.slot, so they
    // apply here too (they used to narrow only Order Details). All lines of
    // an order share its time, so whole orders stay together.
    (f.hour == null || f.hour === 'All' || String(dubaiHour(x.at)) === String(f.hour)) &&
    (!f.slot || f.slot === 'All' || slotOf(dubaiHour(x.at)) === f.slot);
  const preItemFilter = S.lineItems.filter(x => x.type === 'Menu Item' && inScope(x));
  // Modifier lines in the same scope: not costed, but counted so the page can say so.
  const modifiers = S.lineItems.filter(x => x.type === 'Modifier' && inScope(x));
  const ordersById = new Map(S.orders.map(o => [o.id, o]));
  const grossByOrder = new Map();
  preItemFilter.forEach(x => grossByOrder.set(x.orderId, (grossByOrder.get(x.orderId) || 0) + x.lineTotal));
  // gross (sum of item-level-discounted lineTotal for the order) is normally
  // close to netSales (plus/minus a typical order-level discount, which
  // rarely exceeds ~50-70% in this business's data) -- a ratio this high
  // only happens when item-level discounts have shrunk gross toward zero
  // while netSales reflects charges (delivery/service fees) with no
  // corresponding Menu-Item line. Raw lineTotal is the safer, bounded
  // fallback there instead of an unbounded multiple (confirmed reproducible:
  // a near-zero-gross order inflated one line's reported revenue 40x+).
  const MAX_PRORATION_RATIO = 3;
  const revenueOf = x => {
    const o = ordersById.get(x.orderId), gross = grossByOrder.get(x.orderId);
    if (!o || !gross) return x.lineTotal;
    const ratio = o.netSales / gross;
    // ratio === 0 is a legitimate, common case (a 100%-discounted/comped
    // order -- netSales genuinely 0) and must still apply, not fall back to
    // raw lineTotal, or every comped order's items would wrongly show full
    // price as "revenue". Only an abnormally HIGH ratio (near-zero gross
    // against nonzero netSales) is the failure mode this guards against.
    return (ratio >= 0 && ratio <= MAX_PRORATION_RATIO) ? x.lineTotal * ratio : x.lineTotal;
  };
  const soldBase = preItemFilter.filter(x => f.item === 'All' || x.item === f.item);
  return { soldBase, revenueOf, modifiers };
}

function renderItemSales() {
  const f = S.f;
  const { soldBase, revenueOf } = itemSalesBase();
  const I = soldBase.filter(x => dateOk(x.at));
  const qtyAgg = (arr, kf) => groupBy(arr, kf).map(g => ({ k: g.k, v: sum(g.rows, x => x.qty) }));

  const totalQty = sum(I, x => x.qty);
  const totalRevenue = sum(I, revenueOf);
  const orderCount = uniq(I.map(x => x.orderId)).length;
  const topItem = qtyAgg(I, x => x.item).sort((a, b) => b.v - a.v)[0];
  const isItemActive = !!(topItem && f.item === topItem.k);

  kpis('kpi-item-sales', [
    ['Total Items Sold', cnt(totalQty), false, () => {
      S.f.item = 'All'; S.f.hour = 'All'; S.f.slot = 'All';
      syncFilterUI(); renderItemSales();
    }, f.item === 'All' && f.hour === 'All' && f.slot === 'All', 'Click to reset item/hour/slot filters'],
    ['Top Selling Item', topItem ? esc(topItem.k) : '–', true, () => {
      if (!topItem) return;
      S.f.item = (S.f.item === topItem.k ? 'All' : topItem.k);
      syncFilterUI(); renderItemSales();
    }, isItemActive, topItem ? (isItemActive ? `Currently showing "${topItem.k}" (click to reset)` : `Click to filter Item Sales for "${topItem.k}"`) : ''],
    ['Items Net Sales', money(totalRevenue), false, () => { openItemSalesDrillModal(); }, false, 'Each menu line\'s share of its order\'s Net Sales (ex-VAT, after discount), so paid modifiers and delivery/packaging charges are spread over the order\'s items. Lines whose order is not loaded fall back to their own line total (VAT-inclusive). Cancelled orders and modifier lines excluded. Click to view the daily breakdown.', 'drill'],
    ['Avg Items per Order', orderCount ? (totalQty / orderCount).toFixed(2) : '–', false, () => { openItemSalesDrillModal(); }, false, 'Total items sold ÷ distinct orders containing at least one sold item. Click to view the daily breakdown.', 'drill']
  ]);

  const hr = Array.from({ length: 24 }, (_, h) => ({ k: String(h), v: 0 }));
  I.forEach(x => { hr[dubaiHour(x.at)].v += x.qty; });
  // hr is always 24 slots long (even with zero items), so combo()'s own
  // `!rows.length` empty check never fires here -- gate on I.length explicitly.
  if (I.length) combo('c-isoldhour', hr, { name: 'Items Sold', pctName: '%GT Items Sold', fmt: cnt, filterKey: 'hour' });
  else mk('c-isoldhour', { __empty: true });

  const slRows = qtyAgg(I, x => slotOf(dubaiHour(x.at))).sort((a, b) => SLOTS.findIndex(s => s[0] === a.k) - SLOTS.findIndex(s => s[0] === b.k));
  combo('c-isoldslot', slRows, { name: 'Items Sold', pctName: '%GT Items Sold', fmt: cnt, filterKey: 'slot' });

  const topRows = qtyAgg(I, x => x.item).sort((a, b) => b.v - a.v).slice(0, 10);
  hbar('c-itopsold', topRows, { fmt: cnt, name: 'Items Sold', filterKey: 'item' });

  // Trend ignores the active date range (same convention as the 86-items
  // trend chart) so the full history stays click-to-drill-able.
  const tr = qtyAgg(soldBase, x => dkey(x.at)).sort((a, b) => (a.k < b.k ? -1 : 1));
  const trColors = tr.map(r => (S.f.from === r.k && S.f.to === r.k ? '#1d1d1d' : Y));
  const trendOpts = baseOpts({
    onHover: (e, el) => { if (e.native && e.native.target) e.native.target.style.cursor = el && el.length ? 'pointer' : 'default'; },
    onClick: (e, elements) => {
      if (!elements || !elements.length) return;
      const row = tr[elements[0].index];
      if (!row) return;
      if (S.f.from === row.k && S.f.to === row.k) setDates(...fullRange()); else setDates(row.k, row.k);
      dateChanged();
    },
    scales: {
      x: { ...gridless, ticks: { maxTicksLimit: 25, font: { size: 12 } } },
      y: { beginAtZero: true, ticks: { callback: cnt, maxTicksLimit: 5 }, grid: { color: '#eee' } }
    }
  });
  mk('c-isoldtrend', tr.length ? {
    type: 'bar',
    data: { labels: tr.map(r => r.k.slice(5)), datasets: [{ label: 'Items Sold', data: tr.map(r => r.v), backgroundColor: trColors, datalabels: tr.length > 25 ? { display: false } : lbl(cnt) }] },
    options: trendOpts
  } : { __empty: true });
}

