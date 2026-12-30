// ---------------- data loading ----------------
// GrubCENTER sometimes labels an order's item lines with an old or misspelt
// brand ("Manakeesh Corner duplicate", "healthy cartel"). The order's brand
// is the one the filters and brand charts use, so lines take it from their
// order; lines whose order is not loaded keep their own.
function alignLineBrands(lines) {
  const brandOf = new Map(S.orders.map(o => [o.id, o.brand]));
  lines.forEach(x => { const b = brandOf.get(x.orderId) || brandOf.get('up_' + x.orderId); if (b && x.brand !== b) x.brand = b; });
  return lines;
}
// 86 events: one per stock-out (deduped like mergeItemEvents), no sandbox
// brand, and each event's cuisine taken from its brand's own orders, so the
// shared cuisine filter narrows the 86 log the same way it narrows orders.
function cleanItemEvents(items) {
  const cuisineOf = new Map();
  S.orders.forEach(o => { if (o.brand && o.cuisine && !cuisineOf.has(o.brand)) cuisineOf.set(o.brand, o.cuisine); });
  // The 86 log spells some brands differently from orders ("The Healthy
  // society"); take the orders' spelling when only case or spacing differs,
  // so a Brand filter keeps those events and charts show one bar per brand.
  // (NZ.itemEventKey is lowercased, so Currently 86'd still matches.)
  const brandOf = new Map();
  S.orders.forEach(o => { const k = String(o.brand || '').trim().toLowerCase(); if (k && !brandOf.has(k)) brandOf.set(k, o.brand); });
  return NZ.mergeItemEvents(items).map(x => {
    const brand = brandOf.get(String(x.brand || '').trim().toLowerCase()) || x.brand;
    return { ...x, brand, cuisine: cuisineOf.get(brand) || (x.cuisine && x.cuisine !== 'No Cluster' ? x.cuisine : NZ.inferCuisine(brand)) };
  });
}

function setData(orders, items, lineItems, source, label, opts = {}) {
  if (orders) {
    // Orders keep the cuisine worked out at sync. Re-infer the ones saved as
    // unclassified so a rule fix shows at once, without waiting for a resync.
    orders.forEach(o => { if (!o.cuisine || o.cuisine === 'Other' || o.cuisine === 'No Cluster' || o.cuisine === '(Blank)') o.cuisine = NZ.inferCuisine(o.brand, o.cuisine); });
    S.orders = orders;
    // Cache keys use this, not the order count: a live update can cancel an
    // order or change its value and keep the count.
    S.dataVer = (S.dataVer || 0) + 1;
    FIN.cache = {};
    feShareCache.clear();
  }
  if (items || orders) S.items = cleanItemEvents(items || S.items || []);
  if (lineItems) S.lineItems = lineItems;
  if (orders || lineItems) alignLineBrands(S.lineItems);
  S.source = source;
  const badge = $('#srcBadge');
  if (badge) {
    badge.textContent = label;
    badge.className = 'src-badge ' + (source === 'live' ? 'live' : source === 'error' ? 'err' : '');
  }
  S.loadedRange = fullRange();
  // A background refresh only adds/updates recent orders. Resetting filters
  // here (as a full data load must) would silently wipe the brand, location,
  // channel and prep-stage selections the user is looking at every couple
  // of minutes, so only reset them when the caller explicitly asks for a
  // fresh dataset. buildFilters() is still safe to rebuild -- it re-reads
  // the preserved S.f/S.selBrands/S.selLocs values.
  if (!opts.preserveFilters) {
    S.selBrands.clear(); S.selLocs.clear();
    resetFilters();
    initRanges();
  }
  buildFilters();
  buildToggles();
  render();
}
function log(msg) { $('#mLog').textContent += msg + '\n'; }

// Orders have a stable .id -- merge by it so a re-fetched/updated order
// (e.g. a late cancellation) replaces its old copy instead of duplicating.
function mergeOrdersById(existing, incoming) {
  const m = new Map(existing.map(o => [o.id, o]));
  incoming.forEach(o => m.set(o.id, o));
  return [...m.values()];
}
// Items/line-items are plain append-only event logs with no id field --
// dedup by full content instead, which is safe since these never get
// updated in place, only ever newly observed.
function mergeEvents(existing, incoming) {
  if (!incoming.length) return existing;
  const seen = new Set(existing.map(e => JSON.stringify(e)));
  const merged = existing.slice();
  incoming.forEach(e => { const k = JSON.stringify(e); if (!seen.has(k)) { seen.add(k); merged.push(e); } });
  return merged;
}

// Order line items come in date windows (/api/order-items sends the last 35
// days unless asked for a range; the store holds the full backfilled
// history). A response replaces only the days it covers (servedFrom to
// servedTo), so a refresh never drops older days already loaded.
// S.liFrom is the earliest day held; S.liCoveredFrom the earliest in store.
function mergeLineItemsByDay(existing, resp) {
  if (!resp || !Array.isArray(resp.items)) return existing;
  const f = resp.servedFrom, t = resp.servedTo;
  if (!f || !t) return mergeEvents(existing, resp.items);
  if (resp.coveredFrom) S.liCoveredFrom = resp.coveredFrom;
  if (!S.liFrom || f < S.liFrom) S.liFrom = f;
  return existing.filter(x => { const d = dkey(x.at); return d < f || d > t; }).concat(resp.items);
}
let liFetch = null;
// Picking dates older than the line items held (Items Detail "items sold",
// Export, Targets lookbacks): fetch just the missing days, then redraw.
// `want` defaults to the date filter's start; the Executive Summary passes
// the start of the month it shows.
function ensureLineItems(want = S.f.from) {
  if (S.source !== 'live' || !want || !S.liFrom || want >= S.liFrom || liFetch) return;
  if (S.liCoveredFrom && S.liFrom <= S.liCoveredFrom) return;
  const from = S.liCoveredFrom && want < S.liCoveredFrom ? S.liCoveredFrom : want;
  const to = new Date(Date.parse(S.liFrom + 'T00:00:00Z') - 864e5).toISOString().slice(0, 10);
  if (from > to) return;
  log(`Loading item sales ${from} → ${to}…`);
  liFetch = dataFetch(`/api/order-items?from=${from}&to=${to}`).then(r => r.json()).then(j => {
    S.lineItems = alignLineBrands(mergeLineItemsByDay(S.lineItems, j));
    if (!S.liFrom || from < S.liFrom) S.liFrom = from;
    log(`Loaded ${j.count} item lines (${from} → ${to}).`);
    render();
  }).catch(e => log('✗ Item sales history: ' + e.message)).finally(() => { liFetch = null; });
}

// GrubCENTER line items sync in their own function call (api/sync-line-items),
// started in the background on load and refresh; the server runs it at most
// every 10 minutes. Nothing waits on it.
function kickLineItemSync() { dataFetch('/api/sync-line-items').catch(() => {}); }

async function loadLive(from, to) {
  log('Contacting GrubCENTER…');
  try {
    const q = from && to ? `?from=${from}&to=${to}` : '';
    kickLineItemSync();
    const [ordRes, availRes, oiRes] = await Promise.all([
      dataFetch('/api/orders' + q),
      dataFetch('/api/availability' + q),
      dataFetch('/api/order-items' + q)
    ]);
    const j = await ordRes.json();
    if (!ordRes.ok) throw new Error(j.error || 'Failed to fetch orders');
    let items = [];
    try { const aj = await availRes.json(); items = aj.items || []; if (aj.current) S.itemsNow = aj.current; } catch (_) {}
    let oiJson = null;
    try { oiJson = await oiRes.json(); } catch (_) {}
    if (!j.orders.length) { log('GrubCENTER returned 0 orders for that range.'); }
    else log(`Loaded ${j.orders.length} orders.`);
    const keepFrom = from, keepTo = to;
    if (from && to) {
      // A range-scoped fetch (e.g. the user picked a narrower date filter)
      // -- merge into whatever's already in memory (e.g. the full history
      // loaded on boot) instead of replacing it outright, so switching
      // back to "All" afterward still shows the complete history rather
      // than just this one window. Full, unscoped fetches (from/to both
      // empty -- boot and the 10-minute auto-refresh) already return the
      // complete dataset, so a plain replace is correct there.
      const mergedOrders = mergeOrdersById(S.orders, j.orders);
      const mergedItems = mergeEvents(S.items, items);
      const mergedLineItems = mergeLineItemsByDay(S.lineItems, oiJson);
      // A date pick only adds days: the Brand, Branch and other picks stay as they are.
      setData(mergedOrders, mergedItems, mergedLineItems, 'live', `● Live · GrubCENTER (${mergedOrders.length})`, { preserveFilters: true });
      S.loadedRange = [
        S.loadedRange && S.loadedRange[0] && S.loadedRange[0] < from ? S.loadedRange[0] : from,
        S.loadedRange && S.loadedRange[1] && S.loadedRange[1] > to ? S.loadedRange[1] : to
      ];
    } else {
      setData(j.orders, items.length ? items : S.items, mergeLineItemsByDay(S.lineItems, oiJson), 'live', `● Live · GrubCENTER (${j.orders.length})`);
    }
    if (keepFrom) setDates(keepFrom, keepTo); else setDates(...fullRange());
    render();
    return true;
  } catch (e) {
    log('✗ ' + e.message);
    $('#srcBadge').textContent = 'Live unavailable'; $('#srcBadge').className = 'src-badge err';
    return false;
  }
}

