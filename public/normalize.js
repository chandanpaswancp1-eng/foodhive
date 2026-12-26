/* Shared by the browser (CSV/XLSX import) and the Node proxy (live Grubcenter API).
   Maps loosely-named Grubcenter fields to one internal order record. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GCNormalize = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const key = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

  // internal field -> accepted source names (compared after key())
  const ALIASES = {
    id: ['orderid', 'uniqueorderid', 'id', 'ordernumber', 'orderno', 'ordernum', 'orderreference', 'externalorderid', 'externalid'],
    receivedAt: ['receivedat', 'orderreceivedat', 'ordercreatedtime', 'ordercreatedat', 'createdat', 'ordertime', 'orderdate', 'placedat', 'orderplacedat', 'date', 'datetime', 'receivedtime', 'occurredon', 'createdtime'],
    acceptedAt: ['acceptedat', 'acceptedtime', 'orderacceptedat'],
    startedAt: ['startedat', 'startedpreparingat', 'preparationstartedat', 'kitchenstartedat', 'startedtime'],
    preparedAt: ['preparedat', 'readyat', 'preparedtime', 'foodreadyat', 'readytime'],
    stdAt: ['senttodispatchertat', 'senttodispatcherat', 'senttodispatchat', 'senttodispatch', 'stdat', 'dispatchrequestedat', 'senttodriverat'],
    dispatchedAt: ['dispatchedat', 'dispatchedtime', 'pickedupat', 'outfordeliveryat'],
    deliveredAt: ['deliveredat', 'deliveredtime', 'completedat', 'deliverytime'],
    brand: ['brand', 'brandname', 'vendor', 'vendorname', 'restaurant', 'restaurantname', 'storename'],
    cuisine: ['cuisine', 'cuisinecluster', 'cuisinetype', 'cluster', 'category'],
    location: ['location', 'kitchenname', 'locationname', 'branch', 'branchname', 'kitchen', 'outlet', 'outletname', 'site'],
    channel: ['channel', 'orderchannel', 'channelname', 'source', 'ordersource', 'platform', 'aggregator', 'ordertype', 'ordermode'],
    payment: ['paymentmethod', 'payment', 'paymenttype', 'paymentmode'],
    partner: ['deliverypartnername', 'deliverypartner', 'deliveryprovider', 'courier', 'fleet', 'driverpartner'],
    netSales: ['netsales', 'netprice', 'netsale', 'netamount', 'netrevenue', 'net'],
    receiptTotal: ['receipttotal', 'totalreceipttotal', 'grossprice', 'totalprice', 'grosssales', 'grosstotal', 'total', 'ordertotal', 'totalamount', 'ordervalue', 'grossamount', 'subtotal'],
    discount: ['discount', 'discountedamount', 'discountamount', 'totaldiscount', 'discounts', 'promodiscount'],
    status: ['orderstatus', 'status', 'state', 'finalstatus'],
    cancelled: ['cancelled', 'iscancelled', 'cancelledyn', 'cancelflag'],
    reason: ['cancellationreason', 'cancelreason', 'reason', 'rejectionreason'],
    postCancelled: ['postcancelled', 'postcancel', 'cancelledafteraccept', 'cancelledafteracceptance'],
    rating: ['rating', 'orderrating', 'customerrating', 'stars', 'reviewrating', 'score'],
    estPrep: ['estimatedpreptime', 'estimatedpreparationtime', 'estprep', 'estimatedtime', 'preptimeestimate', 'brandestimatedtime']
  };

  // Files without a zone are Dubai local time (UTC+4, no daylight saving),
  // whatever the viewer's own zone: Excel serials and date cells, zone-less ISO,
  // dd/mm/yyyy (day first) and other zone-less text.
  const DXB = 4 * 3600e3;
  // A Date built in the reader's own zone (SheetJS cellDates, Date.parse of
  // zone-less text): its wall clock is the Dubai time the file meant.
  const wallAsDubai = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()) - DXB;
  const toDate = v => {
    if (v == null || v === '') return null;
    if (v instanceof Date) return isNaN(v) ? null : wallAsDubai(v);
    if (typeof v === 'number') return v > 1e11 ? v : (v > 20000 && v < 80000 ? Math.round((v - 25569) * 864e5) - DXB : v * 1000); // ms | excel serial | s
    const s = String(v).trim();
    const iso = s.match(/^\d{4}-\d{2}-\d{2}(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?))?$/);
    if (iso) return Date.parse(s.slice(0, 10) + 'T' + (iso[1] ? (iso[1].length === 5 ? iso[1] + ':00' : iso[1]) : '00:00:00') + '+04:00');
    // dd/mm/yyyy [hh:mm[:ss]] before Date.parse, which reads 05/12 as 12 May.
    const m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?)?$/);
    if (m) {
      const y = +m[3] < 100 ? 2000 + +m[3] : +m[3];
      let h = +(m[4] || 0);
      if (m[7]) h = h % 12 + (/p/i.test(m[7]) ? 12 : 0);
      return Date.UTC(y, +m[2] - 1, +m[1], h, +(m[5] || 0), +(m[6] || 0)) - DXB;
    }
    const t = Date.parse(s);
    if (isNaN(t)) return null;
    // Text with its own zone is that moment; without one, Dubai wall clock.
    return /:\d{2}(?::\d{2})?(?:\.\d+)?\s*(?:[AP]M\s*)?(?:Z|[+-]\d{2}:?\d{2})$|\b(?:GMT|UTC)\b/i.test(s) ? t : wallAsDubai(new Date(t));
  };
  const num = v => {
    if (v == null || v === '') return 0;
    if (typeof v === 'number') return v;
    const n = parseFloat(String(v).replace(/[^0-9.\-]/g, ''));
    return isNaN(n) ? 0 : n;
  };
  const str = v => (v == null ? '' : String(v).trim());
  const truthy = v => ['true', 'yes', 'y', '1'].includes(String(v).trim().toLowerCase());

  function buildMap(sampleKeys) {
    const lookup = {};
    sampleKeys.forEach(k => (lookup[key(k)] = k));
    const map = {};
    for (const f in ALIASES) for (const a of ALIASES[f]) if (lookup[a] !== undefined) { map[f] = lookup[a]; break; }
    return map;
  }

  function flatten(o, out) {
    out = out || {};
    for (const k in o) {
      const v = o[k];
      if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) flatten(v, out);
      else if (!(k in out)) out[k] = v;
    }
    return out;
  }

  const BRAND_CUISINES = {
    'zaataria': 'Levantine', 'manoushestreet': 'Levantine', 'sofretbeirut': 'Levantine', 'fatayerji': 'Levantine',
    'immtalal': 'Levantine', 'koussablaban': 'Levantine', 'tabkhetsalma': 'Tabkha', 'dukkanalman': 'Levantine',
    'fatayerfakher': 'Levantine', 'fatayerbox': 'Levantine', 'fatayerfactory': 'Levantine', 'fateeraalhajar': 'Levantine',
    'furnalasala': 'Levantine', 'manakeesh': 'Levantine', 'simplymanakeesh': 'Levantine', 'themanooshelab': 'Levantine',
    'themanooshalab': 'Levantine', 'ruknalmanakeesh': 'Levantine',
    'yopasta': 'Italian', 'worldofpizza': 'Italian', 'woodstonepizza': 'Italian', 'thepastacompany': 'Italian',
    'thepastacup': 'Italian', 'pastaamore': 'Italian', 'societypizza': 'Italian', 'romapastaco': 'Italian',
    'republicofpizza': 'Italian', 'republicofpasta': 'Italian', 'fireboxpizza': 'Italian', 'alfredopasta': 'Italian',
    'arrabiatapasta': 'Italian',
    'theburgercompany': 'American / Fried', 'simplyburgers': 'American / Fried', 'thekrispyburger': 'American / Fried',
    'thecheeseburgerkitchen': 'American / Fried', 'thecheeseburgerco': 'American / Fried', 'burgero': 'American / Fried',
    'burgerhq': 'American / Fried', 'burgercom': 'American / Fried', 'naughtybird': 'American / Fried',
    'smashstack': 'American / Fried',
    'healthy': 'Healthy', 'healthfull': 'Healthy', 'acaiboost': 'Healthy', 'acailuv': 'Healthy',
    'fitgrillhouse': 'Healthy', 'grillproteinbowls': 'Healthy', 'grillbeastchicken': 'Healthy', 'grillflexco': 'Healthy',
    'musclegrillgreens': 'Healthy', 'muscleproteinco': 'Healthy', 'proteinflex': 'Healthy', 'purelyhealthybowls': 'Healthy',
    'thehealthymacro': 'Healthy', 'thehealthymarco': 'Healthy', 'thehealthyfork': 'Healthy', 'vitalclub': 'Healthy',
    'healthycartel': 'Healthy', 'healthydistrict': 'Healthy', 'healthyedge': 'Healthy', 'healthyfuel': 'Healthy',
    'bagelbloom': 'Wraps & Salads', 'wrapped': 'Wraps & Salads', 'overstuffedrolls': 'Wraps & Salads',
    'sweetspot': 'Desserts', 'bakerhouse': 'Desserts', 'desserts': 'Desserts'
  };

  function inferCuisine(brand, existing) {
    if (existing && existing !== 'No Cluster' && existing !== '(Blank)' && existing !== 'Other') return existing;
    const bk = key(brand);
    for (const k in BRAND_CUISINES) {
      if (bk.includes(k) || k.includes(bk)) return BRAND_CUISINES[k];
    }
    // Levantine bakeries: manakeesh / mankousha / manoushe, fatayer / fateera,
    // and "furn" (bakery) brands like Furn Al-Dar. Mankousha, Manoushe Oven,
    // Furn Al-Dar and Furn Al-Hajar used to fall through to 'Other'.
    if (/manak|mank|manoosh|manoush|fatay|fatee|furn|levant|falafel|shawarma|zaatar|zaat|arabic|leban/i.test(brand)) return 'Levantine';
    if (/pizza|pasta|italian|lasag/i.test(brand)) return 'Italian';
    if (/burger|fry|fried|chicken|crispy|wings/i.test(brand)) return 'American / Fried';
    if (/health|diet|grill|salad|protein|macro|vital|acai/i.test(brand)) return 'Healthy';
    if (/bagel|roll|wrap|sandwich/i.test(brand)) return 'Wraps & Salads';
    if (/sweet|cake|dessert|bakery|bake|pastry|cookie/i.test(brand)) return 'Desserts';
    return 'Other';
  }

  // GrubCENTER's actual relationship (confirmed by reconciling the real
  // 2622-order dataset): receiptTotal = netSales * (1 + VAT_RATE) + discount
  // -- netSales is VAT-exclusive, receipt/discount are VAT-inclusive (UAE 5%
  // VAT). Only used by the fallback formulas below when one of the two
  // fields is missing from an imported file; live-synced data always has
  // netSales directly from the API, so this never fires for it.
  const VAT_RATE = 0.05;

  function normalizeOrders(rows) {
    if (!rows.length) return [];
    const flat = rows.map(r => flatten(r));
    const map = buildMap(Object.keys(flat.reduce((a, r) => Object.assign(a, r), {})));
    return flat.map((r, i) => {
      const g = f => (map[f] !== undefined ? r[map[f]] : undefined);
      const status = str(g('status')).toLowerCase();
      // A dedicated Yes/No "Cancelled" column (map.cancelled) is checked
      // alongside the free-text status/reason regex -- some import files
      // carry cancellation only as that kind of flag column, with no
      // status/reason text for the regex to match against. The live-sync
      // path always sets r.cancelled as a literal boolean beforehand, which
      // short-circuits before either of these is evaluated, so it's
      // completely unaffected by this.
      const cancelledFlag = map.cancelled !== undefined && truthy(g('cancelled'));
      const cancelled = typeof r.cancelled === 'boolean' ? r.cancelled : (cancelledFlag || /cancel|reject|fail|void/.test(status));
      const receipt = num(g('receiptTotal'));
      const discount = Math.abs(num(g('discount')));
      // Net Sales is (receipt − discount) ÷ 1.05 for every order, as FHMetrics
      // defines it (the user chose the formula, 9 Dec 2026). GrubCENTER's own
      // netSales field differs from it by a few fils per order (AED 132 on
      // Motor City, 1–9 Dec 2026), so it is used only when the receipt is missing.
      const net = map.receiptTotal !== undefined
        ? (receipt - discount) / (1 + VAT_RATE)
        : (map.netSales !== undefined ? num(g('netSales')) : 0);
      const brandStr = str(g('brand')) || '(Blank)';
      const cuisineStr = inferCuisine(brandStr, str(g('cuisine')));
      return {
        id: str(g('id')) || 'row' + i,
        receivedAt: toDate(g('receivedAt')),
        acceptedAt: toDate(g('acceptedAt')),
        startedAt: toDate(g('startedAt')),
        preparedAt: toDate(g('preparedAt')),
        stdAt: toDate(g('stdAt')),
        dispatchedAt: toDate(g('dispatchedAt')),
        deliveredAt: toDate(g('deliveredAt')),
        brand: brandStr,
        cuisine: cuisineStr,
        location: str(g('location')) || '(Blank)',
        channel: str(g('channel')) || '(Blank)',
        payment: str(g('payment')) || '(Blank)',
        partner: str(g('partner')) || '(Blank)',
        netSales: net,
        receiptTotal: g('receiptTotal') !== undefined ? receipt : net * (1 + VAT_RATE) + discount,
        discount,
        cancelled,
        postCancelled: cancelled && (map.postCancelled !== undefined ? truthy(g('postCancelled')) : (r.postCancelled || !!toDate(g('acceptedAt')))),
        reason: str(g('reason')) || (cancelled ? 'Unspecified' : ''),
        rating: num(g('rating')) || null,
        // Presence-checked (not `|| null`): a genuine 0-minute estimate must
        // survive as 0, not collapse to null -- renderDelayed() then falls
        // back to a 15-min default for null, which would wrongly overwrite a
        // real 0 and change whether the order gets flagged as delayed.
        // A blank cell is no estimate (null), not 0 minutes.
        estPrep: g('estPrep') == null || String(g('estPrep')).trim() === '' ? null : num(g('estPrep'))
      };
    }).filter(o => o.receivedAt);
  }

  // item availability ("86") events
  const ITEM_ALIASES = {
    item: ['item', 'itemname', 'name', 'menuitem', 'product'],
    brand: ALIASES.brand,
    location: ALIASES.location,
    type: ['type', 'itemtype'],
    source: ['source', 'itemsource', 'updatedby', 'origin'],
    at: ['unavailableat', 'date', 'datetime', 'timestamp', 'occurredon', 'changedat', 'updatedat', 'createdat', 'time'],
    cuisine: ALIASES.cuisine,
    action: ['actiontype', 'action', 'status']
  };
  function isItemDataset(rows) {
    if (!rows.length) return false;
    const ks = Object.keys(rows[0]).map(key);
    return (ks.includes('itemname') || ks.includes('item')) && !ks.some(k => ALIASES.netSales.includes(k) || ALIASES.receiptTotal.includes(k));
  }
  function normalizeItems(rows) {
    if (!rows.length) return [];
    const lookup = {};
    Object.keys(rows[0]).forEach(k => (lookup[key(k)] = k));
    const map = {};
    for (const f in ITEM_ALIASES) for (const a of ITEM_ALIASES[f]) if (lookup[a]) { map[f] = lookup[a]; break; }
    // The GrubCENTER availability export logs both directions. Only
    // "Unavailable" rows are 86 events; "Available" means back in stock.
    const live = map.action ? rows.filter(r => !/^\s*available\s*$/i.test(str(r[map.action]))) : rows;
    return live.map(r => ({
      item: str(r[map.item]) || '(Blank)',
      brand: str(r[map.brand]) || '(Blank)',
      cuisine: str(r[map.cuisine]) || 'No Cluster',
      location: str(r[map.location]) || '(Blank)',
      type: /modif/i.test(str(r[map.type])) ? 'Modifier' : 'Menu Item',
      source: str(r[map.source]) || 'Master',
      at: toDate(r[map.at])
    })).filter(x => x.at);
  }

  // GrubCENTER /operations-data/item-availability/snapshot/ returns every
  // menu item and modifier with its CURRENT status. Each "Unavailable" row
  // becomes one 86 event dated when it went unavailable. Times come back
  // zone-less for the Asia/Dubai time zone the request asks for, so they are
  // read as +04:00. Items that went 86 and came back between two syncs are
  // not in a snapshot and cannot be recovered from it.
  const SNAPSHOT_SOURCE = 'GrubCENTER Snapshot';
  function snapshotToItemEvents(rows) {
    // GrubCENTER's sandbox fixture brand is dropped here as it is for orders.
    return (rows || []).filter(r => r && /^\s*unavailable\s*$/i.test(str(r.status)) && str(r.brand) !== 'TEST BRAND').map(r => {
      const raw = str(r.lastItemAvailabilityUpdated);
      const m = raw.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$/);
      const isMod = /modif/i.test(str(r.itemType));
      const name = isMod ? str(r.modifier) : str(r.menuItem);
      return {
        item: (name && name !== '-' ? name : str(r.menuItem) || str(r.modifier)) || '(Blank)',
        brand: str(r.brand) || '(Blank)',
        // From the brand, like orders: a fixed 'No Cluster' made any cuisine
        // filter empty the whole 86 page.
        cuisine: inferCuisine(str(r.brand)),
        location: str(r.location) || '(Blank)',
        type: isMod ? 'Modifier' : 'Menu Item',
        source: SNAPSHOT_SOURCE,
        at: m ? Date.parse(`${m[1]}T${m[2].length === 5 ? m[2] + ':00' : m[2]}+04:00`) : null
      };
    }).filter(x => x.at);
  }
  // Union of 86 event lists, deduped on item + brand + location + type within
  // the same minute: a modifier shared by several modifier groups is logged
  // once per group a second apart, and is still one stock-out.
  const itemEventKey = x => [x.item, x.brand, x.location, x.type, Math.floor(x.at / 60000)].join('|').toLowerCase();
  function mergeItemEvents(...lists) {
    const seen = new Map();
    for (const list of lists) for (const x of list || []) {
      if (!x || !x.at || x.brand === 'TEST BRAND') continue;
      const k = itemEventKey(x);
      if (!seen.has(k)) seen.set(k, x);
    }
    return [...seen.values()].sort((a, b) => a.at - b.at);
  }

  // per-order line-item sales ("menu item sold" rows, incl. modifier sub-rows)
  const ORDER_ITEM_ALIASES = {
    orderId: ['orderid', 'uniqueorderid', 'orderexternalid', 'externalid'],
    item: ['recipename', 'item', 'itemname', 'menuitem', 'product'],
    itemId: ['recipeexternalid', 'itemexternalid', 'itemid', 'sku'],
    modifier: ['modifiername'],
    modifierId: ['modifierexternalid'],
    qty: ['quantity', 'qty', 'itemquantity'],
    unitPrice: ['itemprice', 'unitprice'],
    lineTotal: ['itemtotalprice', 'itemtotalsalesamount', 'linetotal'],
    discount: ['itemdiscount', 'discountedamount'],
    brand: ['brandname', ...ALIASES.brand],
    location: ['locationname', ...ALIASES.location],
    channel: ['channelname', ...ALIASES.channel],
    at: ['date', 'createdat', 'ordercreatedtime', ...ALIASES.receivedAt]
  };
  function normalizeOrderItems(rows) {
    if (!rows.length) return [];
    const lookup = {};
    Object.keys(rows[0]).forEach(k => (lookup[key(k)] = k));
    const map = {};
    for (const f in ORDER_ITEM_ALIASES) for (const a of ORDER_ITEM_ALIASES[f]) if (lookup[a]) { map[f] = lookup[a]; break; }
    return rows.map(r => {
      const modifier = str(r[map.modifier]);
      return {
        orderId: str(r[map.orderId]),
        item: str(r[map.item]) || '(Blank)',
        itemId: str(r[map.itemId]),
        modifier,
        modifierId: str(r[map.modifierId]),
        type: modifier ? 'Modifier' : 'Menu Item',
        qty: num(r[map.qty]) || 0,
        unitPrice: num(r[map.unitPrice]),
        lineTotal: num(r[map.lineTotal]),
        discount: Math.abs(num(r[map.discount])),
        brand: str(r[map.brand]) || '(Blank)',
        location: str(r[map.location]) || '(Blank)',
        channel: str(r[map.channel]) || '(Blank)',
        at: toDate(r[map.at])
      };
    }).filter(x => x.orderId && x.at);
  }


  // A GrubCENTER sync whose cancellation report failed for a day (or
  // altogether) sees every order of that day as not cancelled. Keep what was
  // stored for those orders: only a report that came back can clear a
  // cancellation (e.g. "Order reopened"). On 27 Oct 2026 an order cancelled
  // for "Customer change the mind" was saved back as a sale this way.
  // cancelKnown(order) says whether that order's day had a report.
  function keepCancellation(prev, next, cancelKnown) {
    if (!prev || !prev.cancelled || next.cancelled || cancelKnown(next)) return next;
    return Object.assign({}, next, { cancelled: true, reason: prev.reason || next.reason, postCancelled: !!prev.postCancelled });
  }

  // A day whose ops report failed comes back without prep times; a time once
  // recorded never goes away, so the stored one is kept (it used to be wiped
  // until a later sync's ops pull worked).
  const TIME_KEYS = ['acceptedAt', 'startedAt', 'preparedAt', 'sentToDispatcherAt', 'dispatchedAt', 'deliveredAt'];
  function keepTimes(prev, next) {
    if (!prev) return next;
    const keep = TIME_KEYS.filter(k => !next[k] && prev[k]);
    return keep.length ? Object.assign({}, next, Object.fromEntries(keep.map(k => [k, prev[k]]))) : next;
  }

  // Rows saved before the formula (9 Dec 2026) keep GrubCENTER's own netSales
  // (Nov 2026: 628 orders, AED 399.90 too high). Reads restate them from the
  // receipt, as normalizeOrders does, so every page and figure agrees.
  function formulaNet(o) {
    if (!o || o.receiptTotal == null || !isFinite(+o.receiptTotal)) return o;
    const net = Math.round(((+o.receiptTotal) - Math.abs(+o.discount || 0)) / (1 + VAT_RATE) * 1e5) / 1e5;
    return Math.abs(net - (+o.netSales || 0)) < 1e-4 ? o : { ...o, netSales: net };
  }
  return { formulaNet, keepCancellation, keepTimes, normalizeOrders, normalizeItems, normalizeOrderItems, snapshotToItemEvents, mergeItemEvents, itemEventKey, SNAPSHOT_SOURCE, isItemDataset, toDate, key, inferCuisine };
});
