// ---------------- KPI LAYOUT (two kitchens) ----------------
// 1. One order on every page: money -> volume -> unit economics -> rate /
//    quality -> top performer. kpis() sorts each page's tiles by title.
// 2. Accounting tiles sit in labelled groups.
// 3. On "All", order-based tiles show a Motor City | Jaddaf split line, and
//    each page's kitchen comparison table uses the same calculators.
// Tile values, click handlers and tooltips stay in each page's render code;
// this layer only orders, groups and adds the per-kitchen figures.
const KITCHENS = ['Motor City', 'Jaddaf'];
const KITCHEN_SHORT = { 'Motor City': 'MC', Jaddaf: 'JD' };
const KPI_ORDER = {
  sales: ['Gross Sales', 'Net Sales', 'Total Orders', 'Avg Orders / Day', 'AOV', 'Total Discount', 'Discount %', 'Projected Gross Month-End', 'Gross Month-End Total', 'Projected Month-End', 'Month-End Total', 'Top Performing Brand'],
  cancel: ['Cancelled Orders Amount', 'Total Cancelled Orders', 'Cancel Rate %', 'Cancelled AOV', 'Refund Amount', 'Reverted by Aggregator'],
  prep: ['Receiving → Dispatched', 'Acc → Started', 'Started → Prepared', 'Prepared → STD', 'STD → Dispatched', 'Received → Delivered', 'Best vs Worst Brand Location'],
  ratings: ['Total Ratings', 'Positive Ratings', 'Negative Ratings', 'Negative Ratings %', 'Polarity rate'],
  items: ["Currently 86'd", '86 Items', '86 per 100 Orders', 'Brand with Most 86 Items', 'Location with Most 86 Items'],
  delayed: ['Delayed Orders', 'Orders with Prep Time', 'Prep Coverage %', 'Delayed %', 'Avg Delay (min)'],
  commission: ['Total Platform Cost', 'Net after Per-order Costs', 'Blended Cost % of Net Sales', 'Commission', 'Delivery Subsidies', 'Marketing on Platforms', 'Above Contract (bank)', 'Card Fees', 'Fixed Platform Fees', 'Commission % of Gross Sales'],
  ebitda: ['Net Sales', 'EBITDA', 'EBITDA Margin %', 'COGS %', 'Prime Cost %', 'Portal Commission %', 'Controllable Profit %', 'Download P&L (PDF)']
};
// Every page's tiles sit in small labelled clusters (one band, side by
// side): what kind of number each one is, at a glance. The cluster lists also
// set the tile order within the page, by importance: the headline result
// first; in a cluster, the rate comparable across periods before the counts;
// supporting detail and "top X" tiles last.
// Pages with many tiles: how many clusters show before "More figures".
const KPI_MORE = {};
// Finance pages show only the headline cluster (the first group in KPI_CLUSTERS).
// The other tiles are not drawn at all, so there is no "More figures" button.
const KPI_HEADLINE_ONLY = ['finance', 'ebitda', 'commission', 'expenses'];
const KPI_MORE_KEY = 'fh_kpi_more_v1';
const kpiMoreOpen = page => { try { return !!(JSON.parse(localStorage.getItem(KPI_MORE_KEY) || '{}')[page]); } catch (_) { return false; } };
const kpiMoreSet = (page, on) => { try { const m = JSON.parse(localStorage.getItem(KPI_MORE_KEY) || '{}'); if (on) m[page] = 1; else delete m[page]; localStorage.setItem(KPI_MORE_KEY, JSON.stringify(m)); } catch (_) {} };
// Pages whose whole tile area can be hidden by a button (user, 24 Dec 2026), remembered per page.
const KPI_HIDEABLE = ['acctsales'];
const KPI_HIDDEN_KEY = 'fh_kpi_hidden_v1';
const kpiHidden = page => { try { return !!(JSON.parse(localStorage.getItem(KPI_HIDDEN_KEY) || '{}')[page]); } catch (_) { return false; } };
const kpiHiddenSet = (page, on) => { try { const m = JSON.parse(localStorage.getItem(KPI_HIDDEN_KEY) || '{}'); if (on) m[page] = 1; else delete m[page]; localStorage.setItem(KPI_HIDDEN_KEY, JSON.stringify(m)); } catch (_) {} };
const KPI_CLUSTERS = {
  kitchendocs: [['Kitchen documents', ['Required on File', 'Missing Documents', 'Expiring in 60 Days', 'Expired or Not Signed', 'AMC Cost a Year']]],
  brandstatus: [['Brand status', ['Brands Live Everywhere', 'Brands With an Offline Listing', 'Offline Listings', 'Oldest Capture']]],
  hrattend: [['Pay', ['Calculated Payroll', 'Deductions', 'Sheet vs Calculated']], ['Attendance', ['Absent Days', 'Unpaid Days', 'Leave & Sick Days', 'Leave Over Balance']]],
  breakeven: [['Where we are', ['Break-even Sales', 'Break-even Gap', 'Safety Margin %']], ['Sales', ['Break-even Sales / Day', 'Sales Increase Needed %']], ['Orders', ['Break-even Orders / Day', 'Extra Orders / Day', 'AOV Needed']], ['Costs', ['Fixed Cost Cut Needed', 'Contribution Margin Needed']]],
  foodsafety: [['Certificates', ['Staff Certified', 'Certified %', 'No Certificate', 'Latest Course']]],
  hrdocs: [['People', ['Staff Complete', 'Photos on File']], ['Renewals', ['Expired', 'Expiring ≤ 30 Days', 'Expiring ≤ 60 Days']], ['Gaps', ['Missing Scans', 'No Expiry Date', 'Files Stored']]],
  hr: [['People', ['Headcount', 'New Joiners', 'Avg Tenure']], ['Payroll', ['Payroll % of Net Sales', 'Paid in Month', 'Monthly Package', 'Avg Package']], ['Compliance', ['Missing IBAN (WPS)', 'Visa Pending', 'Missing Emirates ID', 'Missing MOL']], ['Liabilities (estimates)', ['Gratuity Accrued', 'Leave Accrued', 'In Probation']]],
  sales: [['Revenue', ['Gross Sales', 'Net Sales', 'AOV']], ['Volume', ['Total Orders', 'Avg Orders / Day']], ['Outlook', ['Projected Gross Month-End', 'Gross Month-End Total', 'Projected Month-End', 'Month-End Total', 'Top Performing Brand']], ['Discounts', ['Discount %', 'Total Discount']]],
  cancel: [['Cancellations', ['Cancel Rate %', 'Total Cancelled Orders', 'Cancelled Orders Amount', 'Cancelled AOV']], ['Money returned', ['Refund Amount', 'Reverted by Aggregator']]],
  prep: [['End to end (min)', ['Receiving → Dispatched', 'Received → Delivered']], ['Kitchen stages (min)', ['Acc → Started', 'Started → Prepared', 'Prepared → STD', 'STD → Dispatched']], ['Outlets', ['Best vs Worst Brand Location']]],
  ratings: [['Aggregator ratings', ['Lowest Aggregator Rating', 'Listings Below 4.0★']], ['Rates', ['Negative Ratings %', 'Polarity rate']], ['Ratings', ['Total Ratings', 'Negative Ratings', 'Positive Ratings']]],
  items: [['Stock-outs', ["Currently 86'd", '86 per 100 Orders', '86 Items']], ['Hotspots', ['Brand with Most 86 Items', 'Location with Most 86 Items']]],
  delayed: [['Rates', ['Delayed %', 'Avg Delay (min)']], ['Delays', ['Delayed Orders', 'Orders with Prep Time', 'Prep Coverage %']]],
  commission: [['Platform cost', ['Net after Per-order Costs', 'Total Platform Cost', 'Blended Cost % of Net Sales']], ['Parts', ['Commission', 'Delivery Subsidies', 'Marketing on Platforms', 'Above Contract (bank)', 'Estimated Bank Costs (not yet settled)', 'Cancellation Fees', 'Card Fees', 'One-off Deductions', 'Fixed Platform Fees']], ['Bank check', ['Invoiced vs Contract', 'Bank vs Contract', 'Settlements Cover To']], ['Contracts', ['Next Contract Expiry']], ['Rates', ['Commission % of Gross Sales']], ['Top channel', ['Highest-Cost Channel']]],
  ebitda: [['Profit', ['EBITDA', 'EBITDA Margin %', 'Net Result']], ['Month-end outlook', ['Projected Month-End EBITDA', 'Projected Month-End Net Result']], ['Margins', ['Gross Profit %', 'Contribution %', 'Prime Cost %']], ['Cost ratios', ['Food Cost %', 'COGS %', 'Platform Cost %', 'Labour %']], ['Scale', ['Net Sales', 'Contribution / Order', 'Break-even Sales']], ['Report', ['Download P&L (PDF)']]],
  // Planning-mode and live-month tile names both listed; only one set shows at a time.
  targets: [['Target', ['Net Sales Target', 'Status']], ['Progress', ['Projected Net Sales', 'Achieved MTD', 'Projected % of Target', 'Achievement %', 'Target Achieved To Date', 'Gap to Target']], ['Pace', ['Target / Day vs Run-rate / Day', 'Need / Day vs Current / Day', 'Projected Month-End', 'Projected Orders', 'Orders vs Target']]],
  comparison: [['Sales', ['Net Sales Today', 'Net Sales Yesterday']], ['Change', ['Day-over-Day', 'Week-over-Week']], ['Brands', ['Top Gaining Brand', 'Top Declining Brand']]],
  finance: [['Profit', ['EBITDA', 'EBITDA Margin %', 'Net Sales']], ['Month-end outlook', ['Projected Month-End EBITDA']], ['Margins', ['Gross Profit %', 'Contribution %', 'Prime Cost %']], ['Outlook', ['Net Sales vs Target', 'Break-even Gap']], ['Cash & working capital', ['Cash at Bank', 'Aggregator Receivable', 'Days Sales Outstanding', 'Overdue to Suppliers', 'Stock on Hand']]],
  acctsales: [['Reconciliation', ['Recon Variance', 'Not Declared', 'Cash Short/Excess', 'Till Count Variance', 'Days Reconciled']], ['Receivables', ['Aggregator Payout (incl. VAT)', 'Aggregator Outstanding', 'Days Sales Outstanding', 'Collection %', 'Overdue Payouts', 'Next Aggregator Payout']], ['Cash · today', ['Bank Balance', 'Cash']], ['Owed · today', ['A/R Outstanding', 'A/P Outstanding', 'Overdue Invoices', 'Overdue Bills', 'Top Vendor Owed']], ['Balance Sheet · today', ['Total Assets', 'Total Liabilities', 'Total Equity']], ['Result', ['Operating Profit', 'Net Sales']]],
  payouts: [['Income (cash)', ['Payouts Received', 'Zoho Income', 'Received vs Zoho Income']], ['Zoho', ['Booked in Zoho', 'Not in Zoho']], ['Bank · today', ['Zoho Bank Balance', 'Not Yet in Zoho', 'Adjusted Bank Balance']]],
  expenses: [['Budget', ['Expenses vs Budget', 'Budget Variance', 'Categories Over Budget']], ['Expenses', ['Total Expenses', 'Expense % of Net Sales', 'Payroll', 'Staff Provisions', 'Top Expense Category', 'Estimated Costs']]],
  procsales: [['Cost', ['Actual Food Cost %', 'Food Cost vs Target', 'COGS', 'Packaging %']], ['Purchases', ['Purchases % of Sales', 'Total Purchases', 'Purchases / Order']], ['Stock', ['Closing Stock', 'Stock Days on Hand']], ['Suppliers', ['Top Supplier', 'Price Increases']], ['Payables · today', ['Supplier Payables', 'Overdue to Suppliers', 'Over Credit Limit']], ['Price list', ['Paid Above Approved Price', 'Off-list Supplier Buys']]]
};
Object.entries(KPI_CLUSTERS).forEach(([pg, groups]) => { KPI_ORDER[pg] = groups.flatMap(([, t]) => t); });
const KPI_GROUPS = Object.fromEntries(Object.entries(KPI_CLUSTERS).map(([pg, groups]) => [pg, Object.fromEntries(groups.flatMap(([g, t]) => t.map(x => [x, g])))]));

// Stable sort by the page's order; tiles not listed keep their relative
// position after the listed ones.
function orderKpis(page, list) {
  const ord = KPI_ORDER[page];
  if (!ord) return list;
  const rank = h => { const i = ord.indexOf(h); return i < 0 ? ord.length : i; };
  return list.map((t, i) => [t, i]).sort((a, b) => rank(a[0][0]) - rank(b[0][0]) || a[1] - b[1]).map(x => x[0]);
}

// Per-kitchen figures for one page: { tile title: { v: number|null, f: formatter, add: additive? } }.
// Same formulas as the page's own tiles, over base(page, false, kitchen).
// Trading days behind Avg Orders / Day: days in the date range on which the
// kitchen (Branch filter, or \`loc\`) had at least one order that was not
// cancelled (2 Jan 2027: four Jaddaf launch days with only cancelled orders
// counted as trading days). Only the date, Branch and Day Name filters apply, so a brand,
// channel or hour filter still divides by every day the kitchen was open
// and days it sold none of that brand count as zero.
const tradingDayKeys = loc => {
  const kitchen = loc == null ? S.f.location : loc;
  return new Set(S.orders.filter(o => !o.cancelled && dateOk(o.receivedAt) && eq(o.location, kitchen) && eq(dowOf(o.receivedAt), S.f.day)).map(o => dkey(o.receivedAt)));
};
// Avg Orders / Day counts whole days only. Today is still trading, so while
// another day is in range its orders and its day are both left out (a lone
// today still counts, so the tile is not blank). Returns the orders and days kept.
// With only today in range (still trading) Total Orders and the average were the
// same number; the average then comes from the last AVG_RECENT_DAYS complete days
// with the same filters (`page` given), and the tile says so.
const AVG_RECENT_DAYS = 28;
function avgBasis(orders, keys, page, loc) {
  const today = dkey(Date.now());
  const recent = page && (() => {
    const from = addDays(today, -AVG_RECENT_DAYS), inWin = t => { const d = dkey(t); return d >= from && d < today; };
    const kitchen = loc == null ? S.f.location : loc;
    return {
      orders: base(page, true, loc).filter(o => !o.cancelled && inWin(o.receivedAt)),
      keys: new Set(S.orders.filter(o => !o.cancelled && inWin(o.receivedAt) && eq(o.location, kitchen) && eq(dowOf(o.receivedAt), S.f.day)).map(o => dkey(o.receivedAt)))
    };
  });
  return FHKpi.avgBasis(orders, keys, o => dkey(o.receivedAt), today, recent);
}
const kAvg = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const KITCHEN_CALC = {
  sales: loc => {
    const O = base('sales', false, loc).filter(o => !o.cancelled);
    const net = sum(O, o => o.netSales), rec = sum(O, o => o.receiptTotal), disc = sum(O, o => o.discount), n = O.length;
    const avg = avgBasis(O, tradingDayKeys(loc), 'sales', loc);
    return {
      'Net Sales': { v: net, f: money, add: true }, 'Gross Sales': { v: rec, f: money, add: true },
      'Total Orders': { v: n, f: cnt, add: true }, 'Avg Orders / Day': { v: avg.days ? avg.n / avg.days : null, f: x => x.toFixed(1) + (avg.recent ? ' (4 wk)' : '') }, 'AOV': { v: n ? net / n : null, f: x => x.toFixed(2) },
      'Total Discount': { v: disc, f: money, add: true }, 'Discount %': { v: rec ? disc / rec : null, f: x => pc(x, 1) },
      // Delivery/packaging charges inside Gross and Net Sales. Only Jaddaf
      // (UrbanPiper) reports them; GrubCENTER's figures include them unseen.
      'Charges in Gross': { v: O.some(o => o.charges != null) ? sum(O, o => o.charges || 0) : null, f: money }
    };
  },
  cancel: loc => {
    const { C, rateBase } = cancelFigures(loc);
    const amt = sum(C, FHKpi.paidOf), n = C.length; // amount paid, as the headline tile
    return {
      'Cancelled Orders Amount': { v: amt, f: money, add: true }, 'Total Cancelled Orders': { v: n, f: cnt, add: true },
      'Cancel Rate %': { v: rateBase ? n / rateBase : null, f: x => pc(x, 2) }, 'Cancelled AOV': { v: n ? amt / n : null, f: x => x.toFixed(2) }
    };
  },
  prep: loc => {
    // Same slider filter as the page tiles, so the Group column matches them.
    const O = base('prep', false, loc).filter(o => !o.cancelled).map(o => stageVals(o)).filter(rngPass);
    return Object.fromEntries(STAGES.map(([k, l]) => [l, { v: kAvg(O.map(v => v[k]).filter(v => v != null)), f: x => (x === 0 ? '–' : x.toFixed(2)) }]));
  },
  ratings: loc => {
    let R = base('ratings', false, loc).filter(o => !o.cancelled).map(o => ({ ...o, rating: orderRating(o) })).filter(o => o.rating != null);
    if (S.selBrands.size) R = R.filter(o => S.selBrands.has(o.brand));
    if (S.selLocs.size) R = R.filter(o => S.selLocs.has(o.location));
    if (S.f.star && S.f.star !== 'All') R = R.filter(o => Math.round(o.rating) === +S.f.star);
    const n = R.length, neg = R.filter(o => Math.round(o.rating) <= 3).length, pos = n - neg;
    return {
      'Total Ratings': { v: n, f: cnt, add: true }, 'Positive Ratings': { v: pos, f: cnt, add: true }, 'Negative Ratings': { v: neg, f: cnt, add: true },
      'Negative Ratings %': { v: n ? neg / n : null, f: x => pc(x, 2) }, 'Polarity rate': { v: n ? (pos - neg) / n : null, f: x => pc(x, 2) }
    };
  },
  items: loc => {
    const f = S.f;
    const I = S.items.filter(x => dateOk(x.at) && eq(x.brand, f.brand) && eq(x.location, loc) && eq(x.cuisine, f.cuisine) && (f.item === 'All' || x.item === f.item) && (f.source === 'All' || x.source === f.source) && (f.type === 'All' || x.type === f.type));
    const orders = base('items', false, loc).filter(o => !o.cancelled).length;
    const nowL = itemsOffNow(loc);
    return { "Currently 86'd": { v: nowL ? nowL.length : null, f: cnt, add: true }, '86 Items': { v: I.length, f: cnt, add: true }, '86 per 100 Orders': { v: orders ? I.length / orders * 100 : null, f: x => x.toFixed(2) } };
  },
  delayed: loc => {
    const live = base('delayed', false, loc).filter(o => !o.cancelled);
    const all = live.map(o => { const p = prepOf(o); const est = o.estPrep != null ? o.estPrep : EST_DEFAULT; return { p, delay: p == null ? null : p - est }; }).filter(x => x.p != null);
    const d = all.filter(x => x.delay > DELAY_LIMIT);
    return {
      'Delayed Orders': { v: d.length, f: cnt, add: true }, 'Orders with Prep Time': { v: all.length, f: cnt, add: true },
      'Prep Coverage %': { v: live.length ? all.length / live.length : null, f: x => pc(x, 1) },
      'Delayed %': { v: all.length ? d.length / all.length : null, f: x => pc(x, 2) }, 'Avg Delay (min)': { v: kAvg(d.map(x => x.delay - DELAY_LIMIT)), f: x => x.toFixed(1) }
    };
  },
  commission: loc => {
    const A = base('commission', false, loc), O = A.filter(o => !o.cancelled);
    const net = sum(O, o => o.netSales), gross = sum(O, o => o.receiptTotal);
    const pcK = platformCosts(A, ...pcRange(), { locs: loc && loc !== 'All' ? [loc] : pcList(S.f.location) });
    const com = pcK.commission, tot = pcK.total;
    return {
      'Total Platform Cost': { v: tot, f: money, add: true }, 'Net after Per-order Costs': { v: net - pcK.perOrder, f: money, add: true },
      'Commission': { v: com, f: money, add: true }, 'Delivery Subsidies': { v: pcK.subsidy, f: money, add: true }, 'Marketing on Platforms': { v: pcK.marketing, f: money, add: true }, 'Above Contract (bank)': { v: pcK.above, f: money, add: true }, 'Estimated Bank Costs (not yet settled)': { v: pcK.aboveEst, f: money, add: true }, 'Card Fees': { v: pcK.card, f: money, add: true }, 'Cancellation Fees': { v: pcK.cancel, f: money, add: true }, 'One-off Deductions': { v: pcK.adjust, f: money, add: true }, 'Fixed Platform Fees': { v: pcK.fixedTotal, f: money, add: true }, 'Blended Cost % of Net Sales': { v: net ? tot / net : null, f: x => pc(x, 1) },
      'Commission % of Gross Sales': { v: gross ? com / (gross / 1.05) : null, f: x => pc(x, 1) }
    };
  },
  // Per kitchen from the same statement (FHPnl). None while the management
  // accounts are the headline (they are group-level), nor under an order
  // filter (the typed costs are not split by kitchen).
  ebitda: loc => {
    if (plNarrowed() || fbHeadline(S.f.from, S.f.to)) return {};
    const x = pnlStatement(loc, S.f.from, S.f.to, null), r = x.ratios, p1 = v => pc(v, 1);
    return {
      'Net Sales': { v: x.lines.net, f: money, add: true }, 'Gross Profit %': { v: r.gpPct, f: p1 }, 'Contribution %': { v: r.cmPct, f: p1 },
      'Food Cost %': { v: r.foodPct, f: p1 }, 'COGS %': { v: r.cogsPct, f: p1 }, 'Platform Cost %': { v: r.platformPct, f: p1 }, 'Contribution / Order': { v: r.perOrder && r.perOrder.contribution, f: money }
    };
  },
};
const kitchenHasOrders = loc => S.orders.some(o => o.location === loc);
const kFmt = (c, loc) => (!c || c.v == null || (!kitchenHasOrders(loc) && !c.v) ? '–' : c.f(c.v));

// Split lines for the page's tiles, only when the switcher is on All.
// Finance pages count head-office ("Group") costs under All only, so an
// additive figure's kitchens do not add up to it there; the difference is
// shown as HO (head office), as on Profit & Loss, so every split adds up.
const HO_PAGES = new Set(['acctsales', 'expenses', 'finance', 'ebitda']);
const hoPart = (g, per, t) => {
  if (!g || !g[t] || !g[t].add || g[t].v == null) return null;
  const d = g[t].v - per.reduce((a, c) => a + ((c[t] && c[t].v) || 0), 0);
  return Math.abs(d) >= 0.5 ? d : null;
};
function kpiSplitLines(page) {
  if ((S.f.location || 'All') !== 'All' || !KITCHEN_CALC[page]) return null;
  const per = KITCHENS.map(k => [k, KITCHEN_CALC[page](k)]);
  const g = HO_PAGES.has(page) ? KITCHEN_CALC[page]('All') : null;
  const out = {};
  Object.keys(per[0][1]).forEach(t => {
    const ho = g ? hoPart(g, per.map(p => p[1]), t) : null;
    out[t] = per.map(([k, c]) => `<span>${KITCHEN_SHORT[k]} ${esc(kFmt(c[t], k))}</span>`).join('<i>|</i>') +
      (ho != null ? `<i>|</i><span title="Head office: costs booked to the group (Branch &quot;Group&quot;), in the total but in neither kitchen">HO ${esc(g[t].f(ho))}</span>` : '');
  });
  return out;
}

// Motor City vs Jaddaf table for a page, in place of its single-location
// chart. Rows are the page's per-kitchen figures in the standard order.
function kitchenCompareTable(tableId, page) {
  const el = document.getElementById(tableId);
  if (!el || !KITCHEN_CALC[page]) return;
  const per = Object.fromEntries(KITCHENS.map(k => [k, KITCHEN_CALC[page](k)]));
  const grp = KITCHEN_CALC[page]('All');
  const ord = KPI_ORDER[page] || [];
  const titles = Object.keys(grp).sort((a, b) => (ord.indexOf(a) < 0 ? 99 : ord.indexOf(a)) - (ord.indexOf(b) < 0 ? 99 : ord.indexOf(b)));
  const cur = S.f.location || 'All';
  // Head office column when group costs make a total differ from its kitchens.
  const hoOf = t => (HO_PAGES.has(page) ? hoPart(grp, KITCHENS.map(k => per[k]), t) : null);
  const hasHo = titles.some(t => hoOf(t) != null);
  el.innerHTML = `<thead><tr><th scope="col">KPI</th>${KITCHENS.map(k => `<th scope="col" class="num kc-h${cur === k ? ' on' : ''}" data-k="${esc(k)}" title="Show ${esc(k)} only">${esc(k)}</th>`).join('')}${hasHo ? '<th scope="col" class="num" title="Costs booked to the group (Branch &quot;Group&quot;), in the total but in neither kitchen">Head office</th>' : ''}<th scope="col" class="num kc-h${cur === 'All' ? ' on' : ''}" data-k="All" title="Show both kitchens">Group</th><th scope="col" class="num">MC share</th></tr></thead><tbody>${
    titles.map(t => {
      const g = grp[t], mc = per['Motor City'][t];
      // A share only means something when both figures are positive and the
      // part is not bigger than the whole (a loss, or group-level rows, break it).
      const mv = mc && mc.v != null ? mc.v : 0;
      const share = g && g.add && g.v > 0 && mv >= 0 && mv <= g.v * 1.0001 ? pc(mv / g.v, 1) : '–';
      const ho = hasHo ? hoOf(t) : null;
      return `<tr><td>${esc(t)}</td>${KITCHENS.map(k => `<td class="num">${esc(kFmt(per[k][t], k))}</td>`).join('')}${hasHo ? `<td class="num">${ho == null ? '–' : esc(g.f(ho))}</td>` : ''}<td class="num"><b>${esc(g && g.v != null ? g.f(g.v) : '–')}</b></td><td class="num">${share}</td></tr>`;
    }).join('')
  }</tbody>`;
  $$('th.kc-h', el).forEach(th => { th.onclick = () => { if (typeof setKitchen === 'function') setKitchen(th.dataset.k); }; });
}

// ---------------- KPI card renderer ----------------
// If any KPI title in a band wraps, every title in the band keeps two lines
// (.kh2 in style.css) so the values below them stay level.
function fitKpiTitles(band) {
  if (!band || !band.isConnected) return;
  band.classList.toggle('kh2', false);
  const wraps = [...band.querySelectorAll('.kpi .kh')].some(h => {
    const lh = parseFloat(getComputedStyle(h).lineHeight) || 15;
    return h.getBoundingClientRect().height > lh * 1.5;
  });
  band.classList.toggle('kh2', wraps);
}
// A value wider than its tile shrinks until it fits (never below 13px), so
// no figure is cut off when a cluster is narrow (seen: "Food Cost vs Target",
// "Aggregator Outstanding" at desktop widths).
function fitKpiValues(band) {
  if (!band || !band.isConnected) return;
  band.querySelectorAll('.kpi .kv').forEach(v => {
    v.style.fontSize = '';
    let size = parseFloat(getComputedStyle(v).fontSize) || 24;
    while (v.scrollWidth > v.clientWidth + 1 && size > 13) { size -= 1; v.style.fontSize = size + 'px'; }
  });
}
let fitKpiTimer = null;
window.addEventListener('resize', () => { clearTimeout(fitKpiTimer); fitKpiTimer = setTimeout(() => $$('.kpis--clustered').forEach(b => { fitKpiTitles(b); fitKpiValues(b); }), 150); });

function kpis(id, list) {
  const container = $('#' + id);
  if (!container) return;
  const prevVals = {}, prevActive = {};
  container.querySelectorAll('.kpi').forEach(el => {
    const h = $('.kh', el), v = $('.kv', el);
    if (h && v) { prevVals[h.textContent] = v.textContent; prevActive[h.textContent] = el.classList.contains('active'); }
  });

  // Standard order, group rows and per-kitchen split lines (see KPI LAYOUT).
  const page = id.replace(/^kpi-/, '');
  list = orderKpis(page, list);
  const split = kpiSplitLines(page);
  const groupOf = KPI_GROUPS[page] || {};
  if (KPI_HEADLINE_ONLY.includes(page) && KPI_CLUSTERS[page]) {
    const head = KPI_CLUSTERS[page][0][1];
    list = list.filter(t => head.includes(t[0]));
  }
  const tileHtml = ([h, v, wide, , isActive, tooltip, kind], idx) => {
    const act = isActive ? ' active' : '';
    const kindCls = kind && kind !== 'filter' ? ` kpi--${kind}` : '';
    const tip = tooltip ? ` title="${esc(tooltip)}"` : ' title="Click to filter/reflect data"';
    const sub = split && split[h] ? `<div class="ks">${split[h]}</div>` : '';
    return `<div class="kpi${wide ? ' wide' : ''}${act}${kindCls}" data-idx="${idx}"${tip} role="button" tabindex="0">
      <div class="kh">${h}</div>
      <div class="kv${/^\s*[-−]\d/.test(String(v)) ? ' kv-neg' : ''}${String(v).replace(/<small[^>]*>.*?<\/small>|<div class="kv-sub">.*?<\/div>|<[^>]+>/g, '').trim().length > 7 ? ' kv-long' : ''}">${v}</div>${sub}
    </div>`;
  };
  // Consecutive tiles of the same group form one labelled cluster; tiles
  // without a group (new or page-specific) get a cluster of their own.
  const clusters = [];
  list.forEach((t, idx) => {
    const g = groupOf[t[0]] || '';
    const last = clusters[clusters.length - 1];
    if (last && last.g === g && g) last.items.push([t, idx]);
    else clusters.push({ g, items: [[t, idx]] });
  });
  const weight = c => c.items.reduce((w, [t]) => w + (t[2] ? 2.2 : 1), 0);
  // Ratings page in Operational mode: the figures are estimated from prep
  // time (orderRating), not customer ratings, so the labels say so.
  const label = g => (S.page === 'ratings' && S.ui.rmode !== 'strict' && (g === 'Ratings' || g === 'Rates') ? g + ' · ops estimate' : g);
  container.classList.add('kpis--clustered');
  // Crowded pages show their headline clusters first; the rest sit behind
  // "More figures" (remembered per page). A selected tile keeps them open.
  const keepN = KPI_MORE[page];
  const extra = keepN && clusters.length > keepN + 1 ? clusters.length - keepN : 0;
  const extraActive = extra && clusters.slice(keepN).some(c => c.items.some(([t]) => t[4]));
  const open = !extra || extraActive || kpiMoreOpen(page);
  container.classList.toggle('kpis--collapsed', !open);
  // Hide figures: a selected tile keeps them shown.
  const hideable = KPI_HIDEABLE.includes(page);
  const hideLabel = h => (h ? `Show figures (${list.length}) ▾` : 'Hide figures ▴');
  const hidden = hideable && kpiHidden(page) && !list.some(t => t[4]);
  container.classList.toggle('kpis--hidden', hidden);
  // The button sits just above the tile area, outside it, so redraws keep it.
  let hideBtn = container.previousElementSibling && container.previousElementSibling.classList.contains('kpi-hide-btn') ? container.previousElementSibling : null;
  if (hideable && !hideBtn) {
    hideBtn = document.createElement('button');
    hideBtn.type = 'button';
    hideBtn.className = 'kpi-more-btn kpi-hide-btn';
    container.parentNode.insertBefore(hideBtn, container);
  }
  if (hideBtn) { hideBtn.textContent = hideLabel(hidden); hideBtn.setAttribute('aria-expanded', String(!hidden)); }
  container.innerHTML = clusters.map((c, ci) => `<section class="kpi-cluster${extra && ci >= keepN ? ' kpi-cluster--more' : ''}" style="flex-grow:${weight(c)}"${c.g ? ` aria-label="${esc(label(c.g))}"` : ''}>
      ${c.g ? `<div class="kpi-cluster-h">${esc(label(c.g))}</div>` : ''}
      <div class="kpi-cluster-row">${c.items.map(([t, idx]) => tileHtml(t, idx)).join('')}</div>
    </section>`).join('') + (extra ? `<button type="button" class="kpi-more-btn" aria-expanded="${open}">${open ? 'Fewer figures ▴' : `More figures (${clusters.slice(keepN).reduce((a, c) => a + c.items.length, 0)}) ▾`}</button>` : '');
  if (hideBtn) hideBtn.onclick = e => {
    e.stopPropagation();
    const nowHidden = !container.classList.contains('kpis--hidden');
    kpiHiddenSet(page, nowHidden);
    container.classList.toggle('kpis--hidden', nowHidden);
    hideBtn.setAttribute('aria-expanded', String(!nowHidden));
    hideBtn.textContent = hideLabel(nowHidden);
    if (!nowHidden) { fitKpiTitles(container); fitKpiValues(container); }
  };
  const moreBtn = extra && container.querySelector('.kpi-more-btn');
  if (moreBtn) moreBtn.onclick = e => {
    e.stopPropagation();
    const nowOpen = container.classList.contains('kpis--collapsed');
    kpiMoreSet(page, nowOpen);
    container.classList.toggle('kpis--collapsed', !nowOpen);
    moreBtn.setAttribute('aria-expanded', String(nowOpen));
    moreBtn.textContent = nowOpen ? 'Fewer figures ▴' : `More figures (${clusters.slice(keepN).reduce((a, c) => a + c.items.length, 0)}) ▾`;
    if (nowOpen) { fitKpiTitles(container); fitKpiValues(container); }
  };
  fitKpiTitles(container);
  fitKpiValues(container);

  container.querySelectorAll('.kpi').forEach(el => {
    const idx = +el.dataset.idx;
    const item = list[idx];
    if (item && typeof item[3] === 'function') {
      const handler = (e) => {
        e.stopPropagation();
        item[3]();
      };
      el.onclick = handler;
      el.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handler(e); } };
    }
    const h = $('.kh', el), v = $('.kv', el);
    if (h && v && prevVals[h.textContent] !== undefined && prevVals[h.textContent] !== v.textContent) {
      v.classList.add('kv-bump');
    }
    if (h && el.classList.contains('active') && prevActive[h.textContent] === false) {
      el.classList.add('kpi-activate');
    }
  });
}

