// ================= PAGE: COMPARISON (Channel & Brand Day/Week-over-Period) =================
// Every window below anchors to the latest date present in the (location-)
// filtered order set, exactly like getPeriodStats()/#btnPrev -- never the
// viewer's real-world `new Date()` -- so this page never disagrees with the
// rest of the dashboard about what "today" means.
function comparisonWindows(orders) {
  const ts = orders.map(o => o.receivedAt);
  if (!ts.length) return null;
  const latestDate = dkey(maxOf(ts));

  const yesterdayKey = addDays(latestDate, -1);
  const sameDayLastWeekKey = addDays(latestDate, -7); // used by the "Today vs Same Day Last Week" hourly overlay

  // Yesterday's weekday, 7 days ago -- NOT the same as sameDayLastWeekKey
  // above. The Brand table compares Previous Day against this, so both sides
  // must be the identical weekday, 7 days apart.
  const yesterdaySameDayLastWeekKey = addDays(yesterdayKey, -7);

  // Monday-anchored week-to-date, same derivation as getPeriodStats' weekStart.
  const thisWeekStart = addDays(latestDate, -((weekdayOf(latestDate) + 6) % 7));

  // Last week's SAME partial span (Mon .. same weekday), not the full prior
  // week -- so a week that's only 3 days old isn't compared against a full
  // 7-day prior week.
  const lastWeekStart = addDays(thisWeekStart, -7);
  const lastWeekEnd = sameDayLastWeekKey;

  // When the latest day is the live Dubai day it is only partly over. Yesterday
  // is then cut at the same elapsed time (24h before the latest order), so Day-over-Day
  // compares like with like instead of a partial day against a full one.
  // null means the latest day is complete and no cut applies.
  // The cut is the latest order's time, not the clock: when the sync lags
  // (last order 20:00, now 22:00) yesterday must also stop at 20:00.
  const nowMs = Date.now(), lastMs = maxOf(ts);
  const yesterdayCutMs = latestDate === dkey(nowMs) ? lastMs - 24 * 3600 * 1000 : null;
  // Same for Week-over-Week: last week's same weekday is cut 7 days before it.
  const lastWeekCutMs = latestDate === dkey(nowMs) ? lastMs - 7 * 24 * 3600 * 1000 : null;

  return { latestDate, yesterdayKey, sameDayLastWeekKey, yesterdaySameDayLastWeekKey, thisWeekStart, lastWeekStart, lastWeekEnd, yesterdayCutMs, lastWeekCutMs };
}

// null (never Infinity/NaN) when there's no prior-period sales to compare
// against -- same guard getPeriodStats' momGrowthPct uses.
const deltaPct = (cur, prev) => (prev > 0 ? (cur - prev) / prev : null);

function deltaHtml(pct) {
  if (pct == null) return '<span class="delta flat">–</span>';
  const cls = pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat';
  const arrow = pct > 0 ? '▲' : pct < 0 ? '▼' : '▬';
  return `<span class="delta ${cls}">${arrow} ${pc(Math.abs(pct))}</span>`;
}

// 'sales' (Net Sales, AED) or 'orders' (order count) -- toggled via the
// "Net Sales | Orders" side toggle, same convention as the Cancellations
// page's "Cancelled Amt | Orders" toggle. Net Sales alone can't tell you
// whether a change in revenue came from more/fewer orders or a shift in
// basket size, so every table/chart on this page can be read either way.
const cmpMetricKey = () => (S.ui.cmpMetric === 'orders' ? 'orders' : 'sales');
const cmpFmt = () => (S.ui.cmpMetric === 'orders' ? cnt : money);

// base('comparison', true) minus one or more dimensions. A table's own row
// axis must never be narrowed by the selection that its own rows produce:
// clicking a channel row used to set S.f.channel, which base() then applied to
// the same table, collapsing an 8-row comparison down to the single row that
// was just clicked. Each row's figures are already scoped to its own channel/
// brand, so keeping the full axis changes no numbers -- it only keeps the
// comparison readable. Every other active filter still applies.
function cmpBaseExcept(...dims) {
  const f = S.f;
  const skip = new Set(dims);
  return S.orders.filter(o => {
    if (!eq(o.brand, skip.has('brand') ? 'All' : f.brand)) return false;
    if (!eq(o.location, f.location)) return false;
    if (!eq(o.cuisine, f.cuisine)) return false;
    if (!eq(o.channel, skip.has('channel') ? 'All' : f.channel)) return false;
    return true;
  });
}

// The page's date windows (Today / Yesterday / This Week / Last Week) come
// from the structural filters only -- never from channel or brand, which are
// the axes the widgets drill into. Deriving them per-widget let a drill-through
// silently redefine "today", so the tables and the hourly chart could end up
// comparing different pairs of days after a row click.
function cmpWindows() {
  return comparisonWindows(cmpBaseExcept('channel', 'brand').filter(o => !o.cancelled));
}

// A row is "active" when it matches S.f[dim], which may be 'All', a single
// value set by a row click, or an array set by the multi-select filter.
const cmpRowActive = (dim, k) => (Array.isArray(S.f[dim]) ? S.f[dim].includes(k) : S.f[dim] === k);

function channelDeltaRows() {
  const w = cmpWindows();
  if (!w) return [];
  const O = cmpBaseExcept('channel').filter(o => !o.cancelled);
  const mk = cmpMetricKey();
  const inWin = (from, to) => O.filter(o => { const k = dkey(o.receivedAt); return k >= from && k <= to; });
  const byKey = rows => new Map(rows.map(r => [r.k, r[mk]]));
  const todayM = byKey(salesAgg(inWin(w.latestDate, w.latestDate), o => o.channel));
  const ydayM = byKey(salesAgg(inWin(w.yesterdayKey, w.yesterdayKey), o => o.channel));
  const ydayToNowM = byKey(salesAgg(O.filter(o => dkey(o.receivedAt) === w.yesterdayKey && (w.yesterdayCutMs == null || o.receivedAt <= w.yesterdayCutMs)), o => o.channel));
  const thisWkM = byKey(salesAgg(inWin(w.thisWeekStart, w.latestDate), o => o.channel));
  const lastWkM = byKey(salesAgg(inWin(w.lastWeekStart, w.lastWeekEnd).filter(o => w.lastWeekCutMs == null || o.receivedAt <= w.lastWeekCutMs), o => o.channel));
  // The channel list comes from the structural view, not from O: with a brand
  // selected, deriving it from O dropped every other channel, so examining one
  // brand collapsed this comparison table too (Bagel Bloom sells on a single
  // channel, so the table became one row). The row's own figures still come
  // from O, so a channel that doesn't carry the brand correctly reads 0.
  const channels = uniq(cmpBaseExcept('channel', 'brand').map(o => o.channel)).filter(Boolean).sort();
  return channels.map(ch => {
    const todayNet = todayM.get(ch) || 0, ydayNet = ydayM.get(ch) || 0;
    const ydayToNowNet = ydayToNowM.get(ch) || 0;
    const twNet = thisWkM.get(ch) || 0, lwNet = lastWkM.get(ch) || 0;
    return {
      channel: ch, todayNet, ydayNet, ydayToNowNet, dodPct: deltaPct(todayNet, ydayToNowNet),
      twNet, lwNet, wowPct: deltaPct(twNet, lwNet)
    };
  });
}

function brandDeltaRows() {
  const w = cmpWindows();
  if (!w) return [];
  const O = cmpBaseExcept('brand').filter(o => !o.cancelled);
  const mk = cmpMetricKey();
  const prevDayM = new Map(salesAgg(O.filter(o => dkey(o.receivedAt) === w.yesterdayKey), o => o.brand).map(r => [r.k, r[mk]]));
  const sdlwM = new Map(salesAgg(O.filter(o => dkey(o.receivedAt) === w.yesterdaySameDayLastWeekKey), o => o.brand).map(r => [r.k, r[mk]]));
  const brands = uniq(O.map(o => o.brand)).filter(Boolean);
  // A % on a tiny base is noise (30.95 -> 219.05 read +607%): under 5 orders
  // or AED 100 last week there is no %, only "new" when this side is real.
  const minBase = mk === 'orders' ? 5 : 100;
  return brands.map(b => {
    const prevDayNet = prevDayM.get(b) || 0, sdlwNet = sdlwM.get(b) || 0;
    const thin = sdlwNet < minBase;
    return { brand: b, prevDayNet, sdlwNet, delta: prevDayNet - sdlwNet, pct: thin ? null : deltaPct(prevDayNet, sdlwNet), isNew: thin && prevDayNet >= minBase };
  });
}

// Date-wise comparison: lets the user pick any two arbitrary calendar dates
// (not just the automatic Yesterday/Today or Previous-Day/Same-Day-Last-Week
// pairs above) and see the delta between them, broken down by whichever
// dimension the "Date-wise Comparison By" toggle is set to (Channel/Hourly/
// Brand) -- e.g. a specific promo day vs. an ordinary day, by channel, or
// which hour of the day drove a spike, or which brand gained/lost the most.
const DATE_DIM_LABELS = { channel: 'Channel', hour: 'Hour', brand: 'Brand' };
function dateCompareKeyFn() {
  const dim = S.ui.cmpDateDim || 'channel';
  if (dim === 'hour') return o => pad(dubaiHour(o.receivedAt)) + ':00';
  if (dim === 'brand') return o => o.brand;
  return o => o.channel;
}
function dateCompareRows(dateA, dateB) {
  const dim = S.ui.cmpDateDim || 'channel';
  // Same rule as the two tables above: the dimension being tabulated keeps
  // every key so the date-to-date delta stays readable after a row click,
  // while any other active filter still applies.
  const O = (dim === 'channel' || dim === 'brand' ? cmpBaseExcept(dim) : cmpBaseExcept()).filter(o => !o.cancelled);
  const mk = cmpMetricKey();
  const keyFn = dateCompareKeyFn();
  const aM = new Map(salesAgg(O.filter(o => dkey(o.receivedAt) === dateA), keyFn).map(r => [r.k, r[mk]]));
  const bM = new Map(salesAgg(O.filter(o => dkey(o.receivedAt) === dateB), keyFn).map(r => [r.k, r[mk]]));
  const keys = dim === 'hour'
    ? Array.from({ length: 24 }, (_, h) => pad(h) + ':00')
    // Channel is a short, fixed list, so tabulating it by the structural view
    // keeps the table's shape stable while a brand is selected (a channel that
    // doesn't carry that brand reads 0). Brand is a long tail, so it stays
    // scoped to the active channel rather than listing hundreds of empty rows.
    : uniq((dim === 'channel' ? cmpBaseExcept('channel', 'brand') : O).map(keyFn)).filter(Boolean).sort();
  return keys.map(k => {
    const a = aM.get(k) || 0, b = bM.get(k) || 0;
    return { k, a, b, pct: deltaPct(b, a) };
  });
}

function renderDateCompareTable() {
  const el = $('#cmpDateTable');
  if (!el) return;
  // Quick preset: fills Date A/B with today's weekday 7 days ago vs today
  // (same pairing as the Hourly Net Sales panel above), so any dimension
  // (Channel/Hourly/Brand) can be compared same-day-last-week with one
  // click instead of typing both dates by hand.
  const sdlwBtn = $('#cmpDateSdlwBtn');
  if (sdlwBtn) {
    sdlwBtn.onclick = () => {
      const w = cmpWindows();
      if (!w) return;
      S.ui.cmpDateA = w.sameDayLastWeekKey;
      S.ui.cmpDateB = w.latestDate;
      const dA = $('#cmpDateA'), dB = $('#cmpDateB');
      if (dA) dA.value = S.ui.cmpDateA;
      if (dB) dB.value = S.ui.cmpDateB;
      renderDateCompareTable();
    };
  }
  const dateA = S.ui.cmpDateA, dateB = S.ui.cmpDateB;
  if (!dateA || !dateB) { el.innerHTML = ''; return; }
  const fmt = cmpFmt();
  const dim = S.ui.cmpDateDim || 'channel';
  const dimLabel = DATE_DIM_LABELS[dim];
  // Hour isn't a filter this page cross-filters by elsewhere, so those rows
  // are informational only -- Channel/Brand rows stay clickable, same as
  // every other cross-filtering table on this page.
  const clickable = dim !== 'hour';
  const sub = $('#t-cmpdatewise-sub');
  if (sub) sub.textContent = `(pick any two dates, by ${dimLabel.toLowerCase()})`;

  // Dimension switcher: inline in the panel (not a sidebar toggle), same
  // segmented-control pattern as the Daily/Weekly/.../Yearly grain switcher.
  const seg = $('#cmpDateDimSeg');
  if (seg) {
    seg.innerHTML = '';
    [['channel', 'Channel'], ['hour', 'Hourly'], ['brand', 'Brand']].forEach(([v, t]) => {
      const b = document.createElement('button');
      b.textContent = t;
      if (dim === v) b.className = 'on';
      b.onclick = () => { S.ui.cmpDateDim = v; renderDateCompareTable(); };
      seg.appendChild(b);
    });
  }
  // Hours are a time axis, so they always read 00:00 to 23:00. Sorting them by
  // %Δ scrambled the clock order (the default sort is %Δ descending).
  const sortState = dim === 'hour' ? { key: 'k', dir: 'asc' } : S.ui.cmpDateSort;
  const rows = sortRows(dateCompareRows(dateA, dateB), sortState, { k: r => r.k, a: r => r.a, b: r => r.b, pct: r => r.pct });
  const totA = sum(rows, r => r.a), totB = sum(rows, r => r.b);
  // A date outside the cache produced a silent column of zeros and a "–"
  // delta, which reads like "that day sold nothing" rather than "there is no
  // data for it". Say so explicitly, and name the range that does exist.
  const stats = getPeriodStats();
  const emptyDates = [];
  if (!totA) emptyDates.push(dateA);
  if (!totB) emptyDates.push(dateB);
  const emptyNote = emptyDates.length
    ? `<tr><td colspan="4" class="cmp-empty">No orders on ${emptyDates.map(esc).join(' or ')}${stats ? ` — this dashboard only has orders for ${esc(stats.minDate)} to ${esc(stats.latestDate)}` : ''}.</td></tr>`
    : '';
  el.innerHTML = `<thead><tr>
      <th data-k="k">${dimLabel}${sortArrow(sortState, 'k')}</th>
      <th data-k="a">${esc(dateA)}${sortArrow(sortState, 'a')}</th>
      <th data-k="b">${esc(dateB)}${sortArrow(sortState, 'b')}</th>
      <th data-k="pct">%Δ${sortArrow(sortState, 'pct')}</th>
    </tr></thead><tbody>
      <tr style="background:#1d1d1d;color:#FCD258;font-weight:700">
        <td>TOTAL</td><td class="num">${fmt(totA)}</td><td class="num">${fmt(totB)}</td><td class="num">${deltaHtml(deltaPct(totB, totA))}</td>
      </tr>
      ${emptyNote}
      ${rows.map(r => `<tr class="${clickable ? 'cmp-row' : ''}${clickable && cmpRowActive(dim, r.k) ? ' active' : ''}"${clickable ? ` data-channel="${esc(r.k)}"` : ''}>
        <td>${esc(r.k)}</td>
        <td class="num">${fmt(r.a)}</td>
        <td class="num">${fmt(r.b)}</td>
        <td class="num">${deltaHtml(r.pct)}</td>
      </tr>`).join('')}
    </tbody>`;
  $$('th[data-k]', el).forEach(th => th.onclick = () => {
    const k = th.dataset.k;
    S.ui.cmpDateSort = (S.ui.cmpDateSort.key === k) ? { key: k, dir: S.ui.cmpDateSort.dir === 'desc' ? 'asc' : 'desc' } : { key: k, dir: 'desc' };
    renderDateCompareTable();
  });
  if (!clickable) return;
  $$('tr.cmp-row', el).forEach(tr => tr.onclick = () => {
    const v = tr.dataset.channel;
    S.f[dim] = cmpRowActive(dim, v) ? 'All' : v;
    syncFilterUI();
    render();
  });
}

function hourlyOverlayRows() {
  const w = cmpWindows();
  if (!w) return null;
  const O = base('comparison', true).filter(o => !o.cancelled);
  const today = O.filter(o => dkey(o.receivedAt) === w.latestDate);
  const sdlw = O.filter(o => dkey(o.receivedAt) === w.sameDayLastWeekKey);
  const hoursPresent = uniq([...today, ...sdlw].map(o => dubaiHour(o.receivedAt)));
  if (!hoursPresent.length) return null;
  const lo = hoursPresent.reduce((a, b) => Math.min(a, b), Infinity), hi = hoursPresent.reduce((a, b) => Math.max(a, b), -Infinity);
  const hours = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
  const isOrders = S.ui.cmpMetric === 'orders';
  const byHour = (arr, h) => { const inHour = arr.filter(o => dubaiHour(o.receivedAt) === h); return isOrders ? inHour.length : sum(inHour, o => o.netSales); };
  // Hours that haven't happened yet on the latest day have no orders, but
  // plotting them as 0 drew a cliff at the end of today's line that read as a
  // collapse in sales; last week's line carries on to midnight. Emit null
  // instead so Chart.js stops the line rather than claiming zero revenue. Only
  // when the latest day IS the current Dubai day -- on an older day the zeros
  // are real.
  const nowKey = dkey(Date.now());
  const futureCut = w.latestDate === nowKey ? dubaiHour(Date.now()) : null;
  const todayAt = h => (futureCut != null && h > futureCut ? null : byHour(today, h));
  return {
    labels: hours.map(h => pad(h) + ':00'),
    series: [
      { name: `Today (${w.latestDate})`, color: Y, data: hours.map(todayAt) },
      { name: `Same Day Last Week (${w.sameDayLastWeekKey})`, color: BLUE, data: hours.map(h => byHour(sdlw, h)) }
    ]
  };
}

function sortRows(rows, sortState, getters) {
  const { key, dir } = sortState;
  const get = getters[key];
  return rows.slice().sort((a, b) => {
    const av = get(a), bv = get(b);
    const an = av == null ? -Infinity : av, bn = bv == null ? -Infinity : bv;
    if (an === bn) return 0;
    return dir === 'asc' ? (an > bn ? 1 : -1) : (an < bn ? 1 : -1);
  });
}

function sortArrow(sortState, key) { return key !== sortState.key ? '' : (sortState.dir === 'asc' ? ' ▲' : ' ▼'); }

function renderChannelDeltaTable() {
  const el = $('#cmpChannelTable');
  if (!el) return;
  const fmt = cmpFmt();
  // A channel with nothing in any column (Pickup) is left out.
  const rows = sortRows(channelDeltaRows().filter(r => r.ydayNet || r.todayNet || r.lwNet || r.twNet), S.ui.cmpChannelSort, {
    channel: r => r.channel, todayNet: r => r.todayNet, ydayNet: r => r.ydayNet, dodPct: r => r.dodPct,
    twNet: r => r.twNet, lwNet: r => r.lwNet, wowPct: r => r.wowPct
  });
  const sortState = S.ui.cmpChannelSort;
  const w = cmpWindows() || {};
  const on = key => (key ? ` <span class="muted small">${shortDay(key)}</span>` : '');
  el.innerHTML = `<thead><tr>
      <th data-k="channel">Channel${sortArrow(sortState, 'channel')}</th>
      <th data-k="ydayNet">Yesterday${on(w.yesterdayKey)}${sortArrow(sortState, 'ydayNet')}</th>
      <th data-k="todayNet">Today${on(w.latestDate)}${sortArrow(sortState, 'todayNet')}</th>
      <th data-k="dodPct" title="Today vs yesterday at the same time of day">Day-over-Day${sortArrow(sortState, 'dodPct')}</th>
      <th data-k="lwNet">Last Week${on(w.lastWeekStart)}${sortArrow(sortState, 'lwNet')}</th>
      <th data-k="twNet">This Week${on(w.thisWeekStart)}${sortArrow(sortState, 'twNet')}</th>
      <th data-k="wowPct">Week-over-Week${sortArrow(sortState, 'wowPct')}</th>
    </tr></thead><tbody>${rows.map(r => `<tr class="cmp-row${cmpRowActive('channel', r.channel) ? ' active' : ''}" data-channel="${esc(r.channel)}">
      <td>${esc(r.channel)}</td>
      <td class="num">${fmt(r.ydayNet)}</td>
      <td class="num">${fmt(r.todayNet)}</td>
      <td class="num">${deltaHtml(r.dodPct)}</td>
      <td class="num">${fmt(r.lwNet)}</td>
      <td class="num">${fmt(r.twNet)}</td>
      <td class="num">${deltaHtml(r.wowPct)}</td>
    </tr>`).join('')}</tbody>`;
  $$('th[data-k]', el).forEach(th => th.onclick = () => {
    const k = th.dataset.k;
    S.ui.cmpChannelSort = (S.ui.cmpChannelSort.key === k) ? { key: k, dir: S.ui.cmpChannelSort.dir === 'desc' ? 'asc' : 'desc' } : { key: k, dir: 'desc' };
    renderChannelDeltaTable();
  });
  $$('tr.cmp-row', el).forEach(tr => tr.onclick = () => {
    const ch = tr.dataset.channel;
    S.f.channel = cmpRowActive('channel', ch) ? 'All' : ch;
    syncFilterUI();
    render();
  });
}

function renderBrandDeltaTable() {
  const el = $('#cmpBrandTable');
  if (!el) return;
  const fmt = cmpFmt();
  const metricLabel = S.ui.cmpMetric === 'orders' ? 'Orders' : 'Net Sales';
  const q = (S.ui.cmpBrandSearch || '').toLowerCase();
  const filtered = brandDeltaRows().filter(r => r.brand.toLowerCase().includes(q));
  const sortState = S.ui.cmpBrandSort;
  const rows = sortRows(filtered, sortState, { brand: r => r.brand, prevDayNet: r => r.prevDayNet, sdlwNet: r => r.sdlwNet, pct: r => r.pct });
  const w = cmpWindows() || {};
  const on = key => (key ? ` <span class="muted small">${shortDay(key)}</span>` : '');
  el.innerHTML = `<thead><tr>
      <th data-k="brand">Brand${sortArrow(sortState, 'brand')}</th>
      <th data-k="prevDayNet">Previous Day ${metricLabel}${on(w.yesterdayKey)}${sortArrow(sortState, 'prevDayNet')}</th>
      <th data-k="sdlwNet">Same Day Last Week ${metricLabel}${on(w.yesterdaySameDayLastWeekKey)}${sortArrow(sortState, 'sdlwNet')}</th>
      <th data-k="pct">%Δ${sortArrow(sortState, 'pct')}</th>
    </tr></thead><tbody>${rows.map(r => `<tr class="cmp-row${cmpRowActive('brand', r.brand) ? ' active' : ''}" data-brand="${esc(r.brand)}">
      <td>${esc(r.brand)}</td>
      <td class="num">${fmt(r.prevDayNet)}</td>
      <td class="num">${fmt(r.sdlwNet)}</td>
      <td class="num">${r.isNew ? '<span class="delta up" title="Under the base last week (5 orders / AED 100), so no %">new</span>' : deltaHtml(r.pct)}</td>
    </tr>`).join('')}</tbody>`;
  $$('th[data-k]', el).forEach(th => th.onclick = () => {
    const k = th.dataset.k;
    S.ui.cmpBrandSort = (S.ui.cmpBrandSort.key === k) ? { key: k, dir: S.ui.cmpBrandSort.dir === 'desc' ? 'asc' : 'desc' } : { key: k, dir: 'desc' };
    renderBrandDeltaTable();
  });
  $$('tr.cmp-row', el).forEach(tr => tr.onclick = () => {
    const b = tr.dataset.brand;
    S.f.brand = cmpRowActive('brand', b) ? 'All' : b;
    syncFilterUI();
    render();
  });
  pageRows(el);
}

// The Comparison page's own filter bar (FILTERS.comparison) only exposes a
// Location dropdown -- but base('comparison', true) also respects
// S.f.channel (added so row-clicks can cross-filter) and S.f.brand (applied
// unconditionally for every page). Without this, a channel filter set on
// the Sales/Commission page, or a channel/brand row click left active from
// a previous visit, silently narrows every table/KPI here with no on-screen
// explanation -- this renders a dismissible chip whenever either is active,
// on every render (not just page navigation, since buildFilters() only runs
// on show()) so it never goes stale.
function renderComparisonActiveFilters() {
  const el = $('#cmpActiveFilters');
  if (!el) return;
  const chips = [];
  // The multi-select filter stores an array; show it as a list rather than
  // letting String(array) render "Deliveroo,Talabat".
  const fmtFilterVal = v => (Array.isArray(v) ? v.join(', ') : v);
  const isFiltered = v => v !== 'All' && !(Array.isArray(v) && v.length === 0);
  if (isFiltered(S.f.channel)) chips.push({ label: `Channel: ${fmtFilterVal(S.f.channel)}`, clear: () => { S.f.channel = 'All'; } });
  if (isFiltered(S.f.brand)) chips.push({ label: `Brand: ${fmtFilterVal(S.f.brand)}`, clear: () => { S.f.brand = 'All'; } });
  if (!chips.length) { el.innerHTML = ''; return; }
  el.innerHTML = chips.map((c, i) => `<span class="cmp-chip" data-i="${i}">${esc(c.label)} <b>✕</b></span>`).join('');
  $$('.cmp-chip', el).forEach((chip, i) => chip.onclick = () => {
    chips[i].clear();
    syncFilterUI();
    render();
  });
}

function renderComparison() {
  renderComparisonActiveFilters();
  // channelDeltaRows() deliberately returns every channel so its own table
  // stays a comparison after a row click; the KPI totals still have to follow
  // the selected channel, so narrow the rows here rather than in the table.
  const chanRows = channelDeltaRows().filter(r => eq(r.channel, S.f.channel));
  const todayTotal = sum(chanRows, r => r.todayNet), ydayTotal = sum(chanRows, r => r.ydayNet);
  const ydayToNowTotal = sum(chanRows, r => r.ydayToNowNet);
  const twTotal = sum(chanRows, r => r.twNet), lwTotal = sum(chanRows, r => r.lwNet);
  const brandRows = brandDeltaRows();
  // Movers are ranked by absolute change in the metric's own units, not by %.
  // A brand going 1 -> 4 orders is +300% but is noise, so a brand needs a real
  // base (5 orders / AED 100) on at least one side to qualify. A row only
  // counts as "gaining" if it actually rose and "declining" only if it fell.
  const minBase = S.ui.cmpMetric === 'orders' ? 5 : 100;
  const movers = brandRows.filter(r => Math.max(r.prevDayNet, r.sdlwNet) >= minBase);
  const topGainer = movers.filter(r => r.delta > 0).sort((a, b) => b.delta - a.delta)[0] || null;
  const topDecliner = movers.filter(r => r.delta < 0).sort((a, b) => a.delta - b.delta)[0] || null;
  const moverText = r => `${r.brand}: ${r.delta > 0 ? 'up' : 'down'} ${fmt(Math.abs(r.delta))} (${deltaHtml(r.pct).replace(/<[^>]+>/g, '')}) vs same day last week (${metricDesc}, ${scopeDesc}).`;
  const chanLabel = Array.isArray(S.f.channel) ? S.f.channel.join(', ') : S.f.channel;
  const scopeDesc = (S.f.channel === 'All' || chanLabel === '') ? 'across all channels' : `for ${chanLabel}`;

  const fmt = cmpFmt();
  const metricLabel = S.ui.cmpMetric === 'orders' ? 'Orders' : 'Net Sales';
  const metricDesc = S.ui.cmpMetric === 'orders' ? 'order count' : 'net sales';
  kpis('kpi-comparison', [
    [`${metricLabel} Today`, fmt(todayTotal), false, null, false, `Total ${metricDesc} ${scopeDesc} for the latest day in the data.`],
    [`${metricLabel} Yesterday`, fmt(ydayTotal), false, null, false, `Total ${metricDesc} ${scopeDesc} the day before.`],
    ['Day-over-Day', deltaHtml(deltaPct(todayTotal, ydayToNowTotal)), false, null, false, `Today vs Yesterday at the same time of day, ${metricDesc} ${scopeDesc}. Yesterday is only counted up to this time so a part-day is not compared with a full day.`],
    ['Week-over-Week', deltaHtml(deltaPct(twTotal, lwTotal)), false, null, false, `This week-to-date vs the same partial span last week, blended ${metricDesc} ${scopeDesc}.`],
    ['Top Gaining Brand', topGainer ? `${esc(topGainer.brand)} · +${fmt(topGainer.delta)}` : '–', true, topGainer ? () => { S.f.brand = cmpRowActive('brand', topGainer.brand) ? 'All' : topGainer.brand; syncFilterUI(); render(); } : null, !!topGainer && cmpRowActive('brand', topGainer.brand), topGainer ? `${moverText(topGainer)} Click to filter the page to this brand (click again to clear).` : `No brand with a real base was up on the same day last week (${metricDesc}, ${scopeDesc}).`],
    ['Top Declining Brand', topDecliner ? `${esc(topDecliner.brand)} · −${fmt(Math.abs(topDecliner.delta))}` : '–', true, topDecliner ? () => { S.f.brand = cmpRowActive('brand', topDecliner.brand) ? 'All' : topDecliner.brand; syncFilterUI(); render(); } : null, !!topDecliner && cmpRowActive('brand', topDecliner.brand), topDecliner ? `${moverText(topDecliner)} Click to filter the page to this brand (click again to clear).` : `No brand with a real base was down on the same day last week (${metricDesc}, ${scopeDesc}).`]
  ]);

  renderChannelDeltaTable();
  renderBrandDeltaTable();

  const t = $('#t-cmphourly');
  if (t) t.textContent = S.ui.cmpMetric === 'orders' ? 'Hourly Orders' : 'Hourly Net Sales';
  const hourly = hourlyOverlayRows();
  if (hourly) lineChart('c-cmphourly', hourly.labels, hourly.series, { fmt: cmpFmt(), dl: false });
  else mk('c-cmphourly', { __empty: true });

  // Date-wise comparison defaults to Yesterday vs Today on first visit (the
  // most recently-usable pair), then stays exactly where the user left it --
  // never reset by a later re-render (e.g. the 10-min auto-refresh). Gated
  // on cmpDateInited (not on the fields themselves being falsy) so that a
  // user who deliberately blanks a date field doesn't get it silently
  // overwritten back to the default on the next render.
  if (!S.ui.cmpDateInited) {
    const w = cmpWindows();
    if (w) { S.ui.cmpDateA = w.yesterdayKey; S.ui.cmpDateB = w.latestDate; S.ui.cmpDateInited = true; }
  }
  // Bound the pickers to the cached range so the calendar greys out days this
  // dashboard has no orders for (the table still explains it for typed dates).
  const periodStats = getPeriodStats();
  const dA = $('#cmpDateA'), dB = $('#cmpDateB');
  if (dA) {
    dA.value = S.ui.cmpDateA || '';
    if (periodStats) { dA.min = periodStats.minDate; dA.max = periodStats.latestDate; }
  }
  if (dB) {
    dB.value = S.ui.cmpDateB || '';
    if (periodStats) { dB.min = periodStats.minDate; dB.max = periodStats.latestDate; }
  }
  renderDateCompareTable();
}
