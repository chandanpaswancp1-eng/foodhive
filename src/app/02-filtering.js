// ---------------- filtering ----------------
function dateOk(t) { const k = dkey(t); return (!S.f.from || k >= S.f.from) && (!S.f.to || k <= S.f.to); }
// f is 'All' (string), a single value (string, set by chart/table click-to-
// drill), or an array (set by the Brand/Channel multi-select filter below).
const eq = (v, f) => f === 'All' || (Array.isArray(f) ? f.includes(v) : v === f);
// A filter that is exactly this one value (a click on it again clears it), and
// a value among the picks (highlighted). Filters are a value or a multi-select list.
const isPick = (f, v) => (Array.isArray(f) ? f.length === 1 && String(f[0]) === String(v) : f === v);
const inPick = (f, v) => (Array.isArray(f) ? f.map(String).includes(String(v)) : String(f) === String(v));
// `loc` overrides the kitchen (location) for one call, so KPI splits and the
// kitchen comparison tables can compute any page's figures per kitchen with
// every other filter unchanged. Defaults to the selected branch (S.f.location).
function base(page, skipDate, loc) {
  const f = S.f;
  const kitchen = loc == null ? f.location : loc;
  return S.orders.filter(o => {
    if (!skipDate && !dateOk(o.receivedAt)) return false;
    if (!eq(o.brand, f.brand) || !eq(o.location, kitchen) || !eq(o.cuisine, f.cuisine)) return false;
    if (page === 'sales' || page === 'commission' || page === 'ebitda') {
      if (!eq(o.channel, f.channel)) return false;
      // Platform Costs and Profit & Loss show no Payment, Partner, Day or time control:
      // a pick left on Order Details narrowed them unseen.
      if (page !== 'sales') return true;
      if (!eq(o.payment, f.payment) || !eq(o.partner, f.partner)) return false;
      if (!eq(dowOf(o.receivedAt), f.day)) return false;
      if (f.slot && f.slot !== 'All' && slotOf(dubaiHour(o.receivedAt)) !== f.slot) return false;
      if (f.hour != null && f.hour !== 'All' && String(dubaiHour(o.receivedAt)) !== String(f.hour)) return false;
      return true;
    }
    if (page === 'cancel') return eq(o.channel, f.channel) && eq(o.reason, f.reason) && eq(o.postCancelled ? 'Yes' : 'No', f.post);
    // Comparison page has no channel/brand dropdown of its own (they're the
    // tables' own row axes) -- f.channel is instead set by clicking a row in
    // the Channel/Date-wise tables (see renderChannelDeltaTable/
    // renderDateCompareTable), cross-filtering every widget on the page down
    // to that one channel. f.brand is already applied unconditionally above
    // for every page, so Brand-table row clicks need no extra branch here.
    if (page === 'comparison') return eq(o.channel, f.channel);
    return true;
  });
}

// ---------------- filter bar configuration ----------------
// Branch (S.f.location: Motor City, Jaddaf) is a multi-select like Brand and
// sits in the filter bar of every page that has one. Like every filter in
// S.f it applies on all pages, so choosing it on one page carries over.
// Accounting (Zoho) is group-level, so it has no Branch filter.
const FILTERS = {
  brandstatus: [['location', 'Branch'], ['brand', 'Brand']],
  kitchendocs: [['location', 'Branch']],
  sales: [['dates', 'Received At'], ['channel', 'Channel'], ['brand', 'Brand'], ['location', 'Branch'], ['payment', 'Payment Method'], ['day', 'Day Name'], ['partner', 'Delivery Partner']],
  cancel: [['brand', 'Brand'], ['location', 'Branch'], ['reason', 'Reason'], ['channel', 'Channel'], ['post', 'Post Cancelled'], ['dates', 'Received At']],
  // Dates too: without them Prep Time silently showed whatever range another page last set.
  prep: [['dates', 'Received At'], ['brand', 'Brand'], ['location', 'Branch']],
  itemcost: [['dates', 'Received At'], ['brand', 'Brand'], ['location', 'Branch']],
  competitors: [['dates', 'Received At'], ['brand', 'Brand'], ['location', 'Branch']],
  ratings: [['location', 'Branch'], ['dates', 'Received At']],
  items: [['brand', 'Brand'], ['location', 'Branch'], ['dates', 'Received At']],
  delayed: [['brand', 'Brand'], ['location', 'Branch'], ['dates', 'Received At']],
  commission: [['dates', 'Received At'], ['channel', 'Channel'], ['brand', 'Brand'], ['location', 'Branch']],
  ebitda: [['dates', 'Received At'], ['channel', 'Channel'], ['brand', 'Brand'], ['location', 'Branch']],
  export: [['dates', 'Received At'], ['brand', 'Brand'], ['location', 'Branch']],
  comparison: [['location', 'Branch']],
  targets: [['channel', 'Channel']], // targets are company-wide: no kitchen targets exist, so no Branch control
  exec: [['location', 'Branch']],
  weekly: [['location', 'Branch']],
  hr: [['location', 'Branch']],
  hrdeck: [['location', 'Branch']],
  hrattend: [['location', 'Branch']],
  hrdocs: [['location', 'Branch']],
  foodsafety: [['location', 'Branch']],
  finance: [['dates', 'Received At'], ['location', 'Branch']],
  breakeven: [['dates', 'Received At'], ['location', 'Branch']],
  expenses: [['dates', 'Received At'], ['location', 'Branch']],
  // Payouts are company-wide credits: no Branch filter.
  payouts: [['dates', 'Paid On'], ['channel', 'Channel']],
  acctsales: [['dates', 'Received At'], ['location', 'Branch']],
  procsales: [['dates', 'Received At'], ['location', 'Branch']],
  procpos: [['dates', 'Received At'], ['location', 'Branch']],
  payables: [['location', 'Branch']],
  inventory: [['dates', 'Received At'], ['location', 'Branch']]
};

function optionsFor(key) {
  const src = S.page === 'items' ? S.items : S.orders;
  const get = { channel: o => o.channel, brand: o => o.brand, location: o => o.location, payment: o => o.payment, partner: o => o.partner, reason: o => o.reason };
  if (key === 'day') return DOW;
  if (key === 'post') return ['Yes', 'No'];
  if (key === 'reason') return uniq(S.orders.filter(o => o.cancelled).map(o => o.reason)).sort();
  // Both branches are always listed, Jaddaf included before it has orders.
  if (key === 'location') return uniq(['Motor City', 'Jaddaf'].concat(src.map(o => o.location))).filter(Boolean).sort();
  return uniq(src.map(get[key] || (() => ''))).filter(Boolean).sort();
}

function syncFilterUI() {
  $$('select[data-k]').forEach(s => {
    if (s.dataset.k in S.f) s.value = S.f[s.dataset.k];
  });
  // Keep the Brand/Channel multi-select button labels in sync too -- a
  // chart/table click-to-drill sets S.f.brand/channel directly (bypassing
  // the dropdown's own click handlers), so the button text needs an
  // explicit refresh or it'd keep showing whatever it last said.
  $$('.msel[data-k]').forEach(d => {
    if (d.dataset.k in S.f) {
      const btn = $('.msel-btn', d);
      if (btn) btn.textContent = multiSelectSummaryText(d.dataset.k);
    }
  });
}

// Month-end projection for latestDate's (live) month, by weekday seasonality.
// Food delivery swings hard between weekdays and weekends, and the business
// grows or shrinks month to month, so the two are kept apart: a weekday INDEX
// (how busy each weekday runs vs the average, trailing 8 weeks before the
// month) times this month's own BASE (a weekday-neutral day: complete days'
// total divided by the sum of their weekday indexes, so a month that so far
// is mostly Fridays isn't counted as faster and then scaled by Friday again).
// Only complete days feed the base: when latestDate is today in Dubai it is
// part-traded, so the rest of today is projected (expected day minus sales so
// far) on top of the remaining days. Day 1 with no complete day yet uses the
// trailing 8-week average day. val picks the measure (net sales, or 1 for orders).
function weekdayProjection(srcOrders, latestDate, val = o => o.netSales) {
  const monthStart = latestDate.slice(0, 7) + '-01';
  const [y, m] = monthStart.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const day = +latestDate.slice(8);
  const latestIsPartial = latestDate === dkey(Date.now());
  const completeThrough = day - (latestIsPartial ? 1 : 0);
  const keyOf = d => monthStart.slice(0, 8) + pad(d);
  const wdOfKey = k => (weekdayOf(k) + 6) % 7;
  const histStartKey = addDays(monthStart, -56);
  const histDaily = {}, monthDaily = {};
  srcOrders.forEach(o => {
    if (o.cancelled) return;
    const k = dkey(o.receivedAt);
    if (k >= histStartKey && k < monthStart) histDaily[k] = (histDaily[k] || 0) + val(o);
    else if (k >= monthStart && k <= latestDate) monthDaily[k] = (monthDaily[k] || 0) + val(o);
  });
  const wdSums = Array(7).fill(0), wdCounts = Array(7).fill(0);
  Object.entries(histDaily).forEach(([k, v]) => { const w = wdOfKey(k); wdSums[w] += v; wdCounts[w]++; });
  const histVals = Object.values(histDaily);
  const histAvg = histVals.length ? histVals.reduce((a, b) => a + b, 0) / histVals.length : 0;
  // A weekday with no sales in at least 4 weeks of history (a Day Name filter,
  // or a day the kitchen never trades) projects 0, not the average day. With a
  // shorter history (a new brand or kitchen) an unseen weekday stays average.
  const histKeys = Object.keys(histDaily).sort();
  const longHist = histKeys.length && histKeys[0] <= addDays(monthStart, -28);
  const wdIndex = wdSums.map((sv, i) => (wdCounts[i] && histAvg) ? (sv / wdCounts[i]) / histAvg : longHist ? 0 : 1);
  let idxSum = 0, completeVal = 0;
  for (let d = 1; d <= completeThrough; d++) { idxSum += wdIndex[wdOfKey(keyOf(d))]; completeVal += monthDaily[keyOf(d)] || 0; }
  const baseDay = idxSum > 0 ? completeVal / idxSum : histAvg;
  const mtd = Object.values(monthDaily).reduce((a, b) => a + b, 0);
  const todaySoFar = latestIsPartial ? (monthDaily[latestDate] || 0) : 0;
  let remainingProjected = latestIsPartial ? Math.max(0, baseDay * wdIndex[wdOfKey(latestDate)] - todaySoFar) : 0;
  let remainingDays = 0;
  for (let d = day + 1; d <= daysInMonth; d++) { remainingProjected += baseDay * wdIndex[wdOfKey(keyOf(d))]; remainingDays++; }
  return { mtd, completeThrough, baseDay, todaySoFar, latestIsPartial, remainingProjected, remainingDays, daysInMonth, value: mtd + remainingProjected };
}

function getPeriodStats(page) {
  // `page`, when given, scopes every figure below to the currently active
  // non-date dropdown filters (brand/location/channel/payment/partner/day)
  // via base(page, true) -- same filtering renderSales()/etc. already use
  // for their own tiles, just with the date-range check skipped (this
  // function computes its own date windows off the filtered set's own
  // latest order, so it must not be pre-narrowed by the date picker).
  // Callers that omit `page` keep the original global/unfiltered behaviour
  // (the cross-page date-pill rows in buildFilters(), which must stay
  // anchored to the full dataset regardless of any one page's filters).
  const srcOrders = page ? base(page, true) : S.orders;
  const ts = srcOrders.map(o => o.receivedAt);
  if (!ts.length) return null;
  const latestDate = dkey(maxOf(ts));
  const [fullMinDate, fullMaxDate] = fullRange();
  // Filtered callers anchor minDate/maxDate to their own filtered set (so a
  // brand with no recent orders gets its own correct "today"/"yesterday",
  // not the whole company's); unfiltered callers keep the original
  // fullRange() anchor, unchanged, to stay in lockstep with #btnPrev.
  const minDate = page ? dkey(minOf(ts)) : fullMinDate;
  const maxDate = page ? latestDate : fullMaxDate;

  // Today
  const todayOrders = srcOrders.filter(o => !o.cancelled && dkey(o.receivedAt) === latestDate);
  const todayNet = sum(todayOrders, o => o.netSales);

  // Yesterday -- same "one day before the latest full-dataset date" anchor
  // the #btnPrev nav button already uses, so the two never disagree.
  const yesterdayKey = addDays(maxDate, -1);
  const yesterdayOrders = srcOrders.filter(o => !o.cancelled && dkey(o.receivedAt) === yesterdayKey);
  const yesterdayNet = sum(yesterdayOrders, o => o.netSales);

  // This Week (from Monday of latestDate)
  const weekStart = addDays(latestDate, -((weekdayOf(latestDate) + 6) % 7));
  const weekOrders = srcOrders.filter(o => !o.cancelled && dkey(o.receivedAt) >= weekStart && dkey(o.receivedAt) <= latestDate);
  const weekNet = sum(weekOrders, o => o.netSales);

  // Previous Month (the full prior calendar month, not month-to-date)
  const [ly, lm] = latestDate.slice(0, 7).split('-').map(Number);
  const prevMonthEndDate = new Date(ly, lm - 1, 0);
  const monthEnd = `${prevMonthEndDate.getFullYear()}-${pad(prevMonthEndDate.getMonth() + 1)}-${pad(prevMonthEndDate.getDate())}`;
  const monthStart = monthEnd.slice(0, 7) + '-01';
  const monthOrders = srcOrders.filter(o => !o.cancelled && dkey(o.receivedAt) >= monthStart && dkey(o.receivedAt) <= monthEnd);
  const monthNet = sum(monthOrders, o => o.netSales);

  // All Time
  const allOrders = srcOrders.filter(o => !o.cancelled);
  const allNet = sum(allOrders, o => o.netSales);

  // Current (in-progress) Month-to-Date, for the Projected Month-End KPI.
  // Unlike `month` above (the full PRIOR calendar month), this uses
  // latestDate's own in-progress calendar month, day 1 through latestDate.
  // The month in progress is the whole dataset's (fullMaxDate), not the
  // filtered set's: a brand that last sold in November, viewed in December,
  // still has a December in progress (projected), not a final total of 0.
  const liveDate = page && fullMaxDate > latestDate ? fullMaxDate : latestDate;
  const curMonthStart = liveDate.slice(0, 7) + '-01';

  // "Month in view" for the Projected Month-End tile: anchored to the active
  // date-range filter (S.f.to, falling back to S.f.from, falling back to
  // latestDate when unset) so a completed past month selected via quick-pick
  // or custom range shows its own real total instead of the live month's
  // projection. Unfiltered callers (page omitted) never read S.f or
  // .projection, so viewRefDate === latestDate for them -- unchanged.
  const viewRefDate = page ? (S.f.to || S.f.from || latestDate) : latestDate;
  const viewMonthStart = viewRefDate.slice(0, 7) + '-01';
  const isLiveMonth = viewMonthStart === curMonthStart;
  const [vy, vm] = viewMonthStart.split('-').map(Number);
  const viewDaysInMonth = new Date(vy, vm, 0).getDate();
  const viewMonthEnd = isLiveMonth ? liveDate : `${viewMonthStart.slice(0, 7)}-${pad(viewDaysInMonth)}`;

  const mtdOrders = srcOrders.filter(o => !o.cancelled && dkey(o.receivedAt) >= viewMonthStart && dkey(o.receivedAt) <= viewMonthEnd);
  const monthToDateNet = sum(mtdOrders, o => o.netSales);
  const daysInMonth = viewDaysInMonth;
  // Live month: weekday-seasonal projection (weekdayProjection). A past month
  // in view is already complete: monthToDateNet IS its final total.
  const proj = isLiveMonth ? weekdayProjection(srcOrders, liveDate) : null;
  // Gross Sales (receipt totals) on the same weekday rule, for its own tile.
  const projG = isLiveMonth ? weekdayProjection(srcOrders, liveDate, o => o.receiptTotal || 0) : null;
  const mtdGross = sum(mtdOrders, o => o.receiptTotal);
  const daysElapsed = proj ? proj.completeThrough : daysInMonth;
  const avgDaily = proj ? proj.baseDay : (daysInMonth ? monthToDateNet / daysInMonth : 0);
  const remainingProjected = proj ? proj.remainingProjected : 0;
  const remainingDays = proj ? proj.remainingDays : 0;
  const projectedNet = monthToDateNet + remainingProjected;

  // Cross-month context for the Projected Month-End tile's TOOLTIP ONLY --
  // purely additive, does not feed projectedNet/avgDaily/wdIndex above.
  // One pass over the existing `allOrders` buckets net sales per day, then
  // rolls the per-day map up into per-month net + active-day totals --
  // simpler than salesAgg(), which has no day-count field.
  const dayNetAll = {};
  allOrders.forEach(o => {
    const k = dkey(o.receivedAt);
    dayNetAll[k] = (dayNetAll[k] || 0) + o.netSales;
  });
  const monthBreakdownMap = {};
  Object.entries(dayNetAll).forEach(([k, net]) => {
    const mk = k.slice(0, 7);
    if (!monthBreakdownMap[mk]) monthBreakdownMap[mk] = { net: 0, activeDays: 0 };
    monthBreakdownMap[mk].net += net;
    monthBreakdownMap[mk].activeDays++;
  });
  const monthBreakdown = Object.entries(monthBreakdownMap)
    .map(([k, v]) => ({ k, net: v.net, activeDays: v.activeDays }))
    .sort((a, b) => (a.k < b.k ? -1 : 1));

  // Same-period month-over-month comparison, reusing `monthOrders` (the
  // full PRIOR calendar month, already filtered above). "Same period" =
  // the prior month's first N days, N = today's day-of-month, capped to
  // the prior month's actual length via `prevMonthEndDate`.
  // Anchored to the month in progress (liveDate), not the filtered set's last
  // order day: a brand that last sold on 20 Nov, viewed on 24 Dec, compares
  // 1–24 Dec with 1–24 Nov (it compared with 1–20 Oct).
  const cmpPrevM = FHEntries.addMonths(liveDate.slice(0, 7), -1);
  const cmpPrevDays = FHEntries.daysInMonth(cmpPrevM);
  const cmpMonthOrders = srcOrders.filter(o => !o.cancelled && dkey(o.receivedAt).slice(0, 7) === cmpPrevM);
  const hasPriorMonth = cmpMonthOrders.length > 0; // existence, not net === 0 --
  // a real prior month can legitimately net $0.
  const liveDay = +liveDate.slice(8, 10);
  const cmpDay = Math.min(liveDay, cmpPrevDays);
  const prevSamePeriodEnd = cmpPrevM + '-' + pad(cmpDay);
  const liveIsPartial = liveDate === dkey(Date.now());
  // When today is only partly traded, last month's day N is cut at the same
  // time of day, so month-over-month compares equal elapsed time.
  const DUBAI_MS = 4 * 3600e3;
  const prevCutMs = liveIsPartial && cmpDay === liveDay
    ? Date.parse(prevSamePeriodEnd + 'T00:00:00Z') - DUBAI_MS + ((Date.now() + DUBAI_MS) % 86400000)
    : null;
  const prevSamePeriodNet = hasPriorMonth
    ? sum(cmpMonthOrders.filter(o => { const k = dkey(o.receivedAt); return k < prevSamePeriodEnd || (k === prevSamePeriodEnd && (prevCutMs == null || o.receivedAt <= prevCutMs)); }), o => o.netSales)
    : 0;
  const momGrowthPct = (hasPriorMonth && prevSamePeriodNet > 0)
    ? (monthToDateNet - prevSamePeriodNet) / prevSamePeriodNet
    : null; // null (never Infinity/NaN) when no prior month or it nets $0

  // All-time average daily run-rate over the full calendar span (minDate to
  // latestDate inclusive) -- calendar days, not just active-order days.
  const spanDays = Math.round((new Date(latestDate + 'T00:00:00') - new Date(minDate + 'T00:00:00')) / 86400000) + 1;
  const allAvgPerDay = spanDays ? allNet / spanDays : 0;

  return {
    latestDate,
    liveDate,
    weekStart,
    monthStart,
    monthEnd,
    minDate,
    yesterdayKey,
    curMonthStart,
    today: { count: todayOrders.length, net: todayNet },
    yesterday: { count: yesterdayOrders.length, net: yesterdayNet },
    week: { count: weekOrders.length, net: weekNet },
    month: { count: monthOrders.length, net: monthNet },
    all: { count: allOrders.length, net: allNet },
    projection: { mtdNet: monthToDateNet, daysElapsed, daysInMonth, avgDaily, remainingDays, value: projectedNet, mtdGross, grossValue: mtdGross + (projG ? projG.remainingProjected : 0), isLiveMonth, viewMonthStart, viewMonthEnd },
    monthTrend: { breakdown: monthBreakdown, hasPriorMonth, cmpDay, prevSamePeriodNet, momGrowthPct, allAvgPerDay, spanDays }
  };
}

// Finance pages (Accounts & Sales, Procurement & Sales) open on their
// latest month; leaving them gives back the usual default (feRestoreRange).
function getDefaultPeriod() {
  const usual = usualDefaultPeriod();
  if (!FE_RANGE_PAGES.includes(S.page)) return usual;
  S.f.from = S.f.to = '';
  FE.auto = null;
  const r = feAutoRange(S.page);
  FE.auto.prev = usual;
  return r;
}
function usualDefaultPeriod() {
  // Open on the current day, not the whole cached history. "latestDate" is
  // the newest day that actually has orders (which is today once the sync
  // has landed) -- anchoring to it rather than the wall clock means an
  // early-morning load shows yesterday's closing numbers instead of a blank
  // page, and it stays in lockstep with the Today pill. "All" still shows
  // the full history on demand.
  const st = getPeriodStats();
  if (!st) return fullRange();
  return [st.latestDate, st.latestDate];
}

// ---------------- Brand/Channel multi-select filter ----------------
// Every list filter is the same multi-select (one look across the filter bar);
// a chart click still sets a single value, and eq() reads either.
const MULTI_FILTER_KEYS = new Set(['brand', 'channel', 'location', 'payment', 'day', 'partner', 'reason', 'post']);

function selectedValuesFor(key) {
  const f = S.f[key];
  return Array.isArray(f) ? f : (f === 'All' ? [] : [f]);
}
function multiSelectSummaryText(key) {
  const f = S.f[key];
  if (f === 'All') return 'All';
  const arr = Array.isArray(f) ? f : [f];
  return arr.length === 1 ? arr[0] : `${arr.length} selected`;
}
function closeAllMultiSelects(exceptEl) {
  $$('.msel.open').forEach(el => { if (el !== exceptEl) el.classList.remove('open'); });
}
// Clicking a specific item while "All" is active starts a fresh selection
// with just that item (implicitly un-checking "All"), matching how the
// equivalent native <select> would behave on first pick. Unchecking the
// last remaining item falls back to 'All' rather than leaving an empty
// (and therefore everything-hiding) selection.
function toggleMultiFilterValue(key, value) {
  if (value === null) { S.f[key] = 'All'; return; }
  const cur = S.f[key] === 'All' ? [] : selectedValuesFor(key).slice();
  const idx = cur.indexOf(value);
  if (idx >= 0) cur.splice(idx, 1); else cur.push(value);
  // Both kitchens ticked is Branch = All: head-office costs and group figures
  // count only under All, so the two must not give different totals.
  const every = key === 'location' && FHEntries.BRANCHES.every(b => cur.includes(b));
  S.f[key] = cur.length && !every ? cur : 'All';
}
function buildMultiSelectBox(key, label) {
  const d = document.createElement('div');
  d.className = 'fbox msel';
  d.dataset.k = key;
  d.innerHTML = `
    <label>${label} <span class="chevron">⌄</span></label>
    <button type="button" class="msel-btn"></button>
    <div class="msel-panel">
      <input type="text" class="msel-search" placeholder="Search">
      <ul class="msel-list"></ul>
    </div>
  `;
  const btn = $('.msel-btn', d);
  const search = $('.msel-search', d);
  const list = $('.msel-list', d);
  const refreshList = () => {
    const q = search.value.toLowerCase();
    const isAll = S.f[key] === 'All';
    const selected = selectedValuesFor(key);
    const rows = [`<li class="${isAll ? 'on' : ''}" data-all="1"><input type="checkbox" ${isAll ? 'checked' : ''} tabindex="-1"><b>All</b></li>`]
      .concat(optionsFor(key).filter(o => o.toLowerCase().includes(q)).map(o =>
        `<li class="${!isAll && selected.includes(o) ? 'on' : ''}" title="${esc(o)}"><input type="checkbox" ${!isAll && selected.includes(o) ? 'checked' : ''} tabindex="-1">${esc(o)}</li>`
      ));
    list.innerHTML = rows.join('');
    $$('li', list).forEach(li => li.onclick = e => {
      e.stopPropagation();
      toggleMultiFilterValue(key, li.dataset.all ? null : li.getAttribute('title'));
      btn.textContent = multiSelectSummaryText(key);
      refreshList();
      render();
    });
  };
  btn.textContent = multiSelectSummaryText(key);
  btn.onclick = e => {
    e.stopPropagation();
    const willOpen = !d.classList.contains('open');
    closeAllMultiSelects();
    if (willOpen) { d.classList.add('open'); search.value = ''; refreshList(); search.focus(); }
  };
  search.onclick = e => e.stopPropagation();
  search.oninput = refreshList;
  return d;
}
document.addEventListener('click', () => closeAllMultiSelects());

function buildFilters() {
  const targetId = S.page === 'prep' ? 'filters-prep' : `filters-${S.page}`;
  const el = $('#' + targetId); if (!el) return;
  el.innerHTML = '';
  const list = FILTERS[S.page] || [];

  list.forEach(([key, label]) => {
    const d = document.createElement('div');
    if (key === 'dates') {
      const stats = getPeriodStats();
      const isYesterday = stats && S.f.from === stats.yesterdayKey && S.f.to === stats.yesterdayKey;
      const isToday = stats && S.f.from === stats.latestDate && S.f.to === stats.latestDate;
      // On a Monday "today" and "this week" are the same one-day range --
      // don't light up both pills.
      const isWeek = stats && !isToday && S.f.from === stats.weekStart && S.f.to === stats.latestDate;
      const isMonth = stats && S.f.from === stats.monthStart && S.f.to === stats.monthEnd;
      const isAll = stats && S.f.from === stats.minDate && S.f.to === stats.latestDate;

      d.className = 'fbox dates';
      d.innerHTML = `
        <label>${label} <span class="chevron">⌄</span></label>
        ${stats ? `
        <div class="period-pill-row">
          <button type="button" class="pp-btn${isYesterday ? ' on' : ''}" data-p="yesterday" title="Yesterday (${stats.yesterdayKey}): ${stats.yesterday.count} orders · ${money(stats.yesterday.net)} Net">Yesterday</button>
          <button type="button" class="pp-btn${isToday ? ' on' : ''}" data-p="today" title="Today (${stats.latestDate}): ${stats.today.count} orders · ${money(stats.today.net)} Net">Today</button>
          <button type="button" class="pp-btn${isWeek ? ' on' : ''}" data-p="week" title="This Week (${stats.weekStart} to ${stats.latestDate}): ${stats.week.count} orders · ${money(stats.week.net)} Net">Week</button>
          <button type="button" class="pp-btn${isMonth ? ' on' : ''}" data-p="month" title="Previous Month (${stats.monthStart} to ${stats.monthEnd}): ${stats.month.count} orders · ${money(stats.month.net)} Net">Month</button>
          <button type="button" class="pp-btn${isAll ? ' on' : ''}" data-p="all" title="All Time (${stats.minDate} to ${stats.latestDate}): ${stats.all.count} orders · ${money(stats.all.net)} Net">All</button>
        </div>` : ''}
        <div class="date-inputs">
          <input type="date" id="fFrom" value="${S.f.from}">
          <input type="date" id="fTo" value="${S.f.to}">
        </div>
        <div class="dual-slider">
          <div class="slider-track"><div class="slider-bar" id="dateBar"></div></div>
          <input type="range" id="slFrom" min="0" max="1000" value="0">
          <input type="range" id="slTo" min="0" max="1000" value="1000">
        </div>
      `;

      d.querySelectorAll('.pp-btn').forEach(btn => {
        btn.onclick = () => {
          const p = btn.dataset.p;
          const st = getPeriodStats();
          if (!st) return;
          if (p === 'yesterday') setDates(st.yesterdayKey, st.yesterdayKey);
          else if (p === 'today') setDates(st.latestDate, st.latestDate);
          else if (p === 'week') setDates(st.weekStart, st.latestDate);
          else if (p === 'month') setDates(st.monthStart, st.monthEnd);
          else if (p === 'all') setDates(...fullRange());
          dateChanged();
        };
      });
    } else if (MULTI_FILTER_KEYS.has(key)) {
      el.appendChild(buildMultiSelectBox(key, label));
      return;
    } else {
      d.className = 'fbox';
      d.innerHTML = `<label>${label} <span class="chevron">⌄</span></label><select data-k="${key}"><option>All</option>${optionsFor(key).map(o => `<option${S.f[key] === o ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    }
    el.appendChild(d);
  });

  $$('select', el).forEach(s => s.onchange = () => { S.f[s.dataset.k] = s.value; render(); });
  initDateSlider();
}

// Pages a long table after it is drawn: shows `size` rows at a time with a Prev / Next
// bar under it. Rows are only hidden, so click handlers, <tfoot> totals and CSV exports
// keep every row. An expanded detail row (class fe-sup-items) stays with the row above.
// The page is kept per table (key, else its id) and goes back to page 1 when the row
// count changes (a new filter or date). Call it again after each redraw.
const PAGER = {};
function pageRows(table, { size = 25, key } = {}) {
  if (!table || !table.tBodies[0]) return;
  const k = key || table.id;
  const groups = [];
  [...table.tBodies[0].rows].forEach(r => {
    if (r.classList.contains('fe-total')) { r.hidden = false; return; } // the Total row shows on every page and is not counted
    if (r.classList.contains('fe-sup-items') && groups.length) groups[groups.length - 1].push(r);
    else groups.push([r]);
  });
  const par = table.parentElement;
  const holder = par && /auto|scroll/.test(getComputedStyle(par).overflow) ? par : table;
  const old = holder.nextElementSibling;
  if (old && old.classList.contains('tbl-pager')) old.remove();
  if (groups.length <= size) { groups.flat().forEach(r => { r.hidden = false; }); return; }
  const st = PAGER[k] && PAGER[k].n === groups.length ? PAGER[k] : (PAGER[k] = { pg: 0, n: groups.length });
  const pages = Math.ceil(groups.length / size);
  st.pg = Math.min(Math.max(st.pg, 0), pages - 1);
  const from = st.pg * size;
  groups.forEach((g, i) => g.forEach(r => { r.hidden = i < from || i >= from + size; }));
  const n = x => x.toLocaleString('en-GB');
  const bar = document.createElement('div');
  bar.className = 'tbl-pager';
  bar.innerHTML = `<button type="button" class="btn-dark" data-pg="-1"${st.pg ? '' : ' disabled'}>‹ Prev</button>
    <span class="small muted" aria-live="polite">${n(from + 1)}–${n(Math.min(from + size, groups.length))} of ${n(groups.length)} · page ${st.pg + 1} of ${pages}</span>
    <button type="button" class="btn-dark" data-pg="1"${st.pg < pages - 1 ? '' : ' disabled'}>Next ›</button>`;
  bar.onclick = e => {
    const b = e.target.closest('button[data-pg]');
    if (!b || b.disabled) return;
    st.pg += +b.dataset.pg;
    pageRows(table, { size, key: k });
    if (holder !== table) holder.scrollTop = 0;
    table.scrollIntoView({ block: 'nearest' });
  };
  holder.after(bar);
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let dateTimer;
function dateChanged() {
  if (S.source === 'live' && S.f.from && S.f.to && S.loadedRange && (S.f.from < S.loadedRange[0] || S.f.to > S.loadedRange[1])) {
    clearTimeout(dateTimer); dateTimer = setTimeout(() => loadLive(S.f.from, S.f.to), 500);
  }
  ensureLineItems();
  render();
}

// ---------------- dual date range slider ----------------
function initDateSlider() {
  const [minD, maxD] = fullRange();
  if (!minD || !maxD) return;
  // Dubai midnight, whatever the viewer's own time zone: browser-local
  // midnight east of Dubai is still the day before in Dubai, so the slider's
  // right end and Prev day landed a day early for viewers in India.
  const tMin = Date.parse(minD + 'T00:00:00+04:00');
  const tMax = Date.parse(maxD + 'T00:00:00+04:00');
  const span = Math.max(tMax - tMin, 864e5);

  const targetId = S.page === 'prep' ? 'filters-prep' : 'filters-' + S.page;
  const root = $('#' + targetId) || document;
  const fr = $('#fFrom', root) || $('#fFrom');
  const to = $('#fTo', root) || $('#fTo');
  const slFr = $('#slFrom', root) || $('#slFrom');
  const slTo = $('#slTo', root) || $('#slTo');
  const bar = $('#dateBar', root) || $('#dateBar');
  if (!fr || !slFr || !to || !slTo) return;

  function syncPillButtons() {
    const stats = getPeriodStats();
    if (!stats) return;
    const isToday = S.f.from === stats.latestDate && S.f.to === stats.latestDate;
    $$('.pp-btn').forEach(btn => {
      const p = btn.dataset.p;
      const on = (p === 'yesterday' && S.f.from === stats.yesterdayKey && S.f.to === stats.yesterdayKey) ||
                 (p === 'today' && isToday) ||
                 (p === 'week' && !isToday && S.f.from === stats.weekStart && S.f.to === stats.latestDate) ||
                 (p === 'month' && S.f.from === stats.monthStart && S.f.to === stats.monthEnd) ||
                 (p === 'all' && S.f.from === stats.minDate && S.f.to === stats.latestDate);
      btn.classList.toggle('on', !!on);
    });
  }

  function updateBar() {
    const p1 = Math.min(+slFr.value, +slTo.value);
    const p2 = Math.max(+slFr.value, +slTo.value);
    if (bar) {
      bar.style.left = (p1 / 10) + '%';
      bar.style.width = ((p2 - p1) / 10) + '%';
    }
    syncPillButtons();
  }

  function syncFromDates() {
    const curFr = fr.value ? Date.parse(fr.value + 'T00:00:00+04:00') : tMin;
    const curTo = to.value ? Date.parse(to.value + 'T00:00:00+04:00') : tMax;
    slFr.value = Math.max(0, Math.min(1000, Math.round(((curFr - tMin) / span) * 1000)));
    slTo.value = Math.max(0, Math.min(1000, Math.round(((curTo - tMin) / span) * 1000)));
    updateBar();
  }

  slFr.oninput = () => {
    if (+slFr.value > +slTo.value) slFr.value = slTo.value;
    const t = tMin + (+slFr.value / 1000) * span;
    S.f.from = dkey(t); fr.value = S.f.from;
    updateBar();
    dateChanged();
  };
  slTo.oninput = () => {
    if (+slTo.value < +slFr.value) slTo.value = slFr.value;
    const t = tMin + (+slTo.value / 1000) * span;
    S.f.to = dkey(t); to.value = S.f.to;
    updateBar();
    dateChanged();
  };

  fr.onchange = () => { S.f.from = fr.value; syncFromDates(); dateChanged(); };
  to.onchange = () => { S.f.to = to.value; syncFromDates(); dateChanged(); };

  syncFromDates();
}

// ---------------- sidebar toggles ----------------
function buildToggles() {
  const top = $('#sideTogglesTop'), btm = $('#sideTogglesBottom');
  top.innerHTML = ''; btm.innerHTML = '';

  const add = (target, cap, key, opts) => {
    target.insertAdjacentHTML('beforeend', `<div class="cap">${cap}</div>`);
    opts.forEach(([v, t]) => {
      const b = document.createElement('button');
      b.className = 'tg' + (S.ui[key] === v ? ' on' : '');
      b.textContent = t;
      b.onclick = () => { S.ui[key] = v; buildToggles(); render(); };
      target.appendChild(b);
    });
  };

  switch (S.page) {
    case 'sales':
      add(top, 'Sales Metric', 'metric', [['gross', 'Gross Sales'], ['orders', 'Total Orders']]);
      add(btm, 'Brand | Cuisine', 'group', [['cuisine', 'Cuisine'], ['brand', 'Brand']]);
      break;
    case 'cancel':
      add(btm, 'Cancelled Amt | Orders', 'cmetric', [['value', 'Orders Value'], ['orders', 'Cancelled Orders']]);
      add(btm, 'Cancelled Orders Brand | Cuisine', 'cgroup', [['brand', 'Brand'], ['cuisine', 'Cuisine Cluster']]);
      break;
    case 'prep':
      add(top, 'Prep Time Brand | Cuisine', 'pgroup', [['brand', 'Brand'], ['cuisine', 'Cuisine Cluster']]);
      break;
    case 'ratings':
      add(top, 'Ratings Brand | Cuisine', 'rgroup', [['brand', 'Brand'], ['cuisine', 'Cuisine Cluster']]);
      add(top, 'Rating Mode', 'rmode', [['estimated', 'Operational (Live)'], ['strict', 'External Aggregator']]);
      break;
    case 'items':
      add(top, '86 Items | Item Sales', 'itemsView', [['86', '86 Items'], ['sales', 'Item Sales']]);
      add(btm, '86 by Brands | Cuisine', 'igroup', [['brand', 'Brand'], ['cuisine', 'Cuisine Cluster']]);
      break;
    case 'delayed':
      add(btm, 'Delayed By Brands | Cuisine', 'dgroup', [['brand', 'Brand'], ['cuisine', 'Cuisine Cluster']]);
      break;
    case 'comparison':
      add(btm, 'Net Sales | Orders', 'cmpMetric', [['sales', 'Net Sales'], ['orders', 'Orders']]);
      break;
  }
}

