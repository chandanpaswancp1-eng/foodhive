/* Kaykroo Dashboard · FoodHive Operations & Sales
 * Exact replica of Kaykroo Power BI dashboard:
 * - Dual-range date slicers & stage sliders
 * - Top & bottom sidebar toggles per page
 * - Full interactive cross-filtering on charts
 * - Auto-sync with GrubCENTER live API and local decrypted exports
 */
(() => {
'use strict';
const NZ = window.GCNormalize;
Chart.register(ChartDataLabels);
Chart.defaults.font.family = "'Segoe UI', Inter, Arial, sans-serif";
Chart.defaults.font.size = 11;
Chart.defaults.plugins.datalabels.display = false;
// A bar never grows into a full-width slab when only 1-3 categories exist.
Chart.defaults.datasets.bar.maxBarThickness = 64;
// Animations off: Chart.js only builds its per-property Animation object when
// duration is truthy (see Animations._createAnimations); with it on, any
// property whose from/to/current value resolves to `undefined` (e.g. an
// element present in one render but not the next) hits
// `interpolators[cfg.type || typeof from]` with no matching key and throws
// "this._fn is not a function", aborting that paint -- which can also starve
// other charts queued in the same shared animation frame, leaving them blank.
Chart.defaults.animation = false;

const Y = '#FCD258', K = '#1d1d1d', GREY = '#666', BLUE = '#1b2a9b', LIGHT = '#FEE8AC';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
const avg = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const uniq = a => [...new Set(a)];
const pad = n => String(n).padStart(2, '0');
// The business runs on Asia/Dubai time (UTC+4, no DST). Using the raw
// Date getters here would bucket every chart by whatever timezone the
// *viewer's browser* happens to be set to, not Dubai's -- two people
// looking at the same dashboard from different timezones would see
// different day/hour groupings. Shifting by the fixed Dubai offset and
// reading back with the UTC getters makes this viewer-timezone-independent.
const DUBAI_OFFSET_MS = 4 * 3600 * 1000;
const dubaiDate = t => new Date(new Date(t).getTime() + DUBAI_OFFSET_MS);
const dkey = t => { const d = dubaiDate(t); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
const dubaiHour = t => dubaiDate(t).getUTCHours();
// Calendar-day arithmetic on 'YYYY-MM-DD' keys, done in UTC so the result never
// depends on the viewer's timezone (local-midnight Date math shifted a day back
// for viewers ahead of Dubai).
const addDays = (key, n) => { const d = new Date(key + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const weekdayOf = key => new Date(key + 'T00:00:00Z').getUTCDay();
const shortDay = key => new Date(key + 'T00:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });
const dubaiDOW = t => dubaiDate(t).getUTCDay();
// Missing figures (null, undefined, NaN, Infinity) show as "–", never 0.00 or NaN.
// (Numeric strings from Zoho still format.)
// Smallest / largest of a big array without Math.min(...)/max(...) spreads
// (orders, items: tens of thousands of arguments).
const minOf = a => { let m = Infinity; for (const v of a) if (v < m) m = v; return m; };
const maxOf = a => { let m = -Infinity; for (const v of a) if (v > m) m = v; return m; };
const isNum = n => n != null && n !== '' && typeof n !== 'boolean' && isFinite(+n);
const money = n => { if (!isNum(n)) return '–'; n = +n; const s = n < 0 ? '-' : '', a = Math.abs(n); return s + (a >= 1e6 ? (a / 1e6).toFixed(2) + 'M' : a >= 1e3 ? (a / 1e3).toFixed(2) + 'K' : a.toFixed(2)); };
// Counts: 8,964 (thousands separator up to 9,999), then 12.5K, 1.20M.
const cnt = n => n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e4 ? (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K' : Math.round(n).toLocaleString('en-US');
const pc = (n, d = 1) => (isNum(n) ? (+n * 100).toFixed(d) + '%' : '–');
const trunc = (s, n = 15) => (s && s.length > n ? s.slice(0, n - 1) + '…' : s || '');
const DOW = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const dowOf = t => DOW[(dubaiDOW(t) + 6) % 7];

function toCleanMs(v) {
  if (v == null) return null;
  if (typeof v === 'number') return v + 4 * 3600000;
  // String timestamps (e.g. "2026-10-11T17:04:43Z") are UTC. Parse as UTC
  // then apply the Dubai offset, matching how numeric epoch-ms values are
  // handled above. Without this, string timestamps would be read as local
  // time and be off by up to 4 hours on non-Dubai systems.
  const s = String(v).replace(/Z$/, '').replace('T', ' ');
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
  if (!m) return Date.parse(v) + 4 * 3600000 || null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) + 4 * 3600000;
}
const mins = (a, b) => {
  const ma = toCleanMs(a), mb = toCleanMs(b);
  if (!ma || !mb) return null;
  const d = (mb - ma) / 60000;
  return d >= 0 && d <= 1440 ? d : null;
};
function prepOf(o) {
  return mins(o.startedAt, o.preparedAt) ?? mins(o.acceptedAt || o.receivedAt, o.preparedAt);
}
function orderRating(o) {
  if (o.rating != null && o.rating > 0) return o.rating;
  if (S.ui.rmode === 'strict') return null;
  const p = prepOf(o);
  if (p == null) return null;
  if (p <= 12) return 5;
  if (p <= 18) return 4;
  if (p <= 26) return 3;
  if (p <= 38) return 2;
  return 1;
}

// ---------------- state ----------------
const S = {
  orders: [], items: [], lineItems: [], source: 'none', page: 'sales', loadedRange: null, zoho: null,
  f: {
    from: '', to: '', channel: 'All', brand: 'All', location: 'All', payment: 'All',
    day: 'All', partner: 'All', reason: 'All', post: 'All', ratingFilter: 'all',
    onlyDelayed: false, slot: 'All', hour: 'All', star: 'All', item: 'All',
    source: 'All', type: 'All', cuisine: 'All'
  },
  ui: {
    metric: 'gross', group: 'cuisine', grain: 'Daily', cmetric: 'orders',
    cgroup: 'brand', pgroup: 'brand', rgroup: 'cuisine', igroup: 'brand',
    dgroup: 'brand', rmode: 'estimated', activeStage: null, itemsView: '86',
  },
  rng: {}, selBrands: new Set(), selLocs: new Set()
};
const gk = (o, g) => (g === 'brand' ? o.brand : o.cuisine);

// ---------------- tooltip styling (Power BI Dark) ----------------
const pbiTooltip = {
  backgroundColor: '#1d1d1d',
  titleColor: '#FCD258',
  titleFont: { weight: 'bold', size: 12 },
  bodyColor: '#ffffff',
  bodyFont: { size: 11 },
  borderColor: '#555',
  borderWidth: 1,
  padding: 8,
  cornerRadius: 3,
  displayColors: true,
  boxWidth: 8,
  boxHeight: 8
};

// ---------------- charts ----------------
const charts = {};
window.charts = charts;
function destroyAllCharts() {
  Object.keys(charts).forEach(id => { charts[id].destroy(); delete charts[id]; });
}
// Tried animating the chart panel itself (the canvas's .pb parent) with
// Element.animate() on every mk() call as a "chart refreshed" flash. Verified
// in-browser that this reliably throws inside Chart.js's own event dispatch
// ("Cannot read properties of undefined (reading 'handleEvent')") during the
// destroy+recreate cycle mk() already does on every render -- confirmed by
// neutering Element.prototype.animate and watching the errors disappear.
// That .pb element is exactly what Chart.js's `responsive: true` resize
// handling watches, so animating it mid-recreate reintroduces the same class
// of crash commit 7455703 fixed (see the Chart.defaults.animation comment
// above). All chart-adjacent motion was removed for that reason; KPI tiles
// (plain DOM, never touched by Chart.js) are the safe place for motion.
// Default empty-chart text: says which dates came back empty, so an empty
// panel reads as "nothing happened" rather than "the chart is broken".
function emptyText() {
  const f = S.f || {};
  if (!f.from || !f.to) return 'Nothing to show for these filters';
  const r = f.from === f.to ? shortDay(f.from) : `${shortDay(f.from)} – ${shortDay(f.to)}`;
  const pg = (location.hash || '').slice(1);
  if (pg === 'items') return `Nothing was switched off on ${r} with these filters. "Currently 86'd" shows what is off now.`;
  if (pg === 'cancel') return `No cancellations on ${r} with these filters`;
  return `Nothing for ${r} with these filters`;
}
function mk(id, cfg) {
  // Unregister as well as destroy: with no data (cfg.__empty) no new chart
  // replaces it, and callers like patchPct() that look a chart up in
  // charts[id] would otherwise call update() on a destroyed chart, which
  // throws inside Chart.js ("addEventListener of null"). Reached whenever a
  // filter leaves a chart empty, e.g. the Jaddaf kitchen before go-live.
  if (charts[id]) { charts[id].destroy(); delete charts[id]; }
  const el = document.getElementById(id); if (!el) return;
  const p = el.parentElement; $$('.empty', p).forEach(e => e.remove());
  if (cfg.__empty) {
    const e = document.createElement('div'); e.className = 'empty'; e.textContent = cfg.__emptyText || emptyText(); p.appendChild(e);
    return;
  }
  charts[id] = new Chart(el, cfg);
}
// Deep-merge plugins/layout so callers that override e.g. plugins.legend
// don't silently lose the shared tooltip/padding defaults.
const baseOpts = (extra = {}) => {
  const base = {
    responsive: true, maintainAspectRatio: false,
    layout: { padding: { top: 18, right: 4 } },
    plugins: { legend: { display: false }, tooltip: pbiTooltip }
  };
  if (extra.layout) base.layout = { ...base.layout, ...extra.layout, padding: { ...base.layout.padding, ...(extra.layout.padding || {}) } };
  if (extra.plugins) base.plugins = { ...base.plugins, ...extra.plugins };
  const { layout, plugins, ...rest } = extra;
  return Object.assign(base, rest);
};

// Labels skip zero values (they piled up as "0.00" on empty hours and
// covered axis labels) and hide when they would overlap another label.
const lblShow = ctx => { const v = ctx.dataset.data[ctx.dataIndex]; return v == null || +v === 0 ? false : 'auto'; };
const lbl = (fmt, o = {}) => Object.assign({ display: lblShow, anchor: 'end', align: 'end', font: { size: 10, weight: '600' }, color: K, formatter: fmt, clamp: true }, o);
const pctLbl = () => ({ display: lblShow, align: 'bottom', offset: 6, backgroundColor: 'rgba(255,255,255,.9)', borderRadius: 3, padding: 1, color: K, font: { size: 10, weight: '600' }, formatter: v => v.toFixed(1) + '%' });
const gridless = { grid: { display: false } };

/** Cross-filter on bar click */
function addBarClick(opts, kf, filterKey) {
  opts.onHover = (e, el) => {
    if (e.native && e.native.target) {
      e.native.target.style.cursor = el && el.length ? 'pointer' : 'default';
    }
  };
  opts.onClick = (e, elements, chart) => {
    if (!elements || !elements.length) return;
    const idx = elements[0].index;
    const label = chart ? chart.data.labels[idx] : null;
    if (label == null) return;
    const cur = S.f[filterKey];
    S.f[filterKey] = (String(cur) === String(label) ? 'All' : String(label));
    syncFilterUI();
    render();
  };
  return opts;
}

/** value bars + % of total line */
// Axis label over two lines instead of cutting it ("American / Fusion").
function wrapLabel(s, width = 14, lines = 2) {
  const words = String(s).split(/\s+/);
  const out = [''];
  for (const w of words) {
    const cur = out[out.length - 1];
    if (!cur || (cur + ' ' + w).length <= width) out[out.length - 1] = cur ? cur + ' ' + w : w;
    else if (out.length < lines) out.push(w);
    else { out[out.length - 1] = trunc(cur + ' ' + w, width); break; }
  }
  return out.map(l => trunc(l, width + 1));
}
// A % label (drawn under its point) is hidden where it would land on the
// bar's own value label (drawn above the bar): with few points the line can
// still run along the bar tops (Day of Week chart, 7 points).
function pctClear(ctx) {
  const show = lblShow(ctx);
  if (!show) return false;
  const ch = ctx.chart, i = ctx.dataIndex, sy = ch.scales.y, sy1 = ch.scales.y1;
  if (!sy || !sy1) return show;
  const bar = ch.data.datasets[0] && ch.data.datasets[0].data[i];
  const yb = sy.getPixelForValue(+bar || 0) - 10;          // bar label centre
  const yl = sy1.getPixelForValue(+ctx.dataset.data[i] || 0) + 13; // % label centre
  return Math.abs(yb - yl) > 16 ? show : false;
}
function combo(id, rows, { vk = 'v', name = 'Value', pctName = '%GT', fmt = money, horizontal = false, color = Y, filterKey } = {}) {
  if (!rows.length) return mk(id, { __empty: true });
  const total = sum(rows, r => r[vk]) || 1;
  const many = rows.length > 26;
  // Past 12 points the bar values and the % line's labels collide (Hours
  // chart): keep the bar values, the % stays in the tooltip.
  const busy = rows.length > 12;
  const curF = filterKey ? S.f[filterKey] : 'All';
  const colors = rows.map(r => (curF !== 'All' ? (String(r.k) === String(curF) ? '#1d1d1d' : '#FEEBB4') : color));

  const ds = [{
    type: 'bar', label: name, data: rows.map(r => r[vk]), backgroundColor: colors, order: 2, yAxisID: 'y',
    datalabels: many ? { display: false } : lbl(fmt)
  }];
  const scales = {
    x: { ...gridless, ticks: { maxRotation: 55, minRotation: 0, autoSkip: false, font: { size: 10 }, callback(v) { return trunc(this.getLabelForValue(v), 16); } } },
    y: { beginAtZero: true, ticks: { callback: fmt, maxTicksLimit: 5 }, grid: { color: '#eee' } }
  };
  if (!horizontal) {
    ds.push({
      type: 'line', label: pctName, data: rows.map(r => r[vk] / total * 100),
      borderColor: BLUE, backgroundColor: BLUE, borderWidth: 1.6, pointRadius: 2, cubicInterpolationMode: 'monotone', yAxisID: 'y1', order: 1,
      datalabels: many || busy ? { display: false } : Object.assign(pctLbl(), { display: pctClear })
    });
    scales.y1 = { position: 'right', beginAtZero: true, grid: { display: false }, ticks: { callback: v => v + '%', maxTicksLimit: 5 } };
  }
  const opts = baseOpts({
    indexAxis: horizontal ? 'y' : 'x',
    scales: horizontal ? { y: { ...gridless, ticks: { font: { size: 10 }, callback(v) { return trunc(this.getLabelForValue(v), 20); } } }, x: { beginAtZero: true, ticks: { callback: fmt, maxTicksLimit: 5 }, grid: { color: '#eee' } } } : scales,
    plugins: { legend: { display: !horizontal, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 10 } } } }
  });
  if (filterKey) addBarClick(opts, r => r.k, filterKey);
  mk(id, { type: 'bar', data: { labels: rows.map(r => r.k), datasets: ds }, options: opts });
}

function hbar(id, rows, { fmt = money, color = Y, name = 'Value', filterKey } = {}) {
  if (!rows.length) return mk(id, { __empty: true });
  const curF = filterKey ? S.f[filterKey] : 'All';
  const colors = rows.map(r => (curF !== 'All' ? (String(r.k) === String(curF) ? '#1d1d1d' : '#FEEBB4') : color));
  const opts = baseOpts({
    indexAxis: 'y', layout: { padding: { right: 38, top: 2 } },
    scales: { y: { ...gridless, ticks: { font: { size: 10 }, autoSkip: false, callback(v) { return trunc(this.getLabelForValue(v), 20); } } }, x: { beginAtZero: true, ticks: { callback: fmt, maxTicksLimit: 5 }, grid: { color: '#eee' } } }
  });
  if (filterKey) addBarClick(opts, r => r.k, filterKey);
  mk(id, { type: 'bar', data: { labels: rows.map(r => r.k), datasets: [{ label: name, data: rows.map(r => r.v), backgroundColor: colors, datalabels: lbl(fmt, { align: 'end', anchor: 'end' }) }] }, options: opts });
}

function donut(id, rows, { fmt = money, colors, legend = 'right', pctLabels = true, filterKey } = {}) {
  if (!rows.length) return mk(id, { __empty: true });
  const pal = colors || ['#FCD258', '#3a3a3a', '#1e88e5', '#ff7043', '#8e24aa', '#ec407a', '#26a69a', '#7cb342', '#795548', '#9e9e9e'];
  const tot = sum(rows, r => r.v) || 1;
  const curF = filterKey ? S.f[filterKey] : 'All';
  const sliceColors = rows.map((r, i) => curF !== 'All' ? (String(r.k) === String(curF) ? pal[i % pal.length] : '#dedede') : pal[i % pal.length]);
  const opts = baseOpts({
    cutout: '58%', layout: { padding: 6 },
    plugins: {
      legend: {
        display: true, position: legend,
        labels: {
          boxWidth: 9, boxHeight: 9, font: { size: 10 },
          generateLabels: ch => ch.data.labels.map((l, i) => ({
            text: `${trunc(String(l), 16)} ${fmt(ch.data.datasets[0].data[i])} (${pc(ch.data.datasets[0].data[i] / tot)})`,
            fillStyle: ch.data.datasets[0].backgroundColor[i], strokeStyle: '#fff', index: i
          }))
        }
      }
    }
  });
  if (filterKey) addBarClick(opts, r => r.k, filterKey);
  mk(id, {
    type: 'doughnut',
    data: {
      labels: rows.map(r => r.k),
      datasets: [{
        data: rows.map(r => r.v),
        backgroundColor: sliceColors,
        borderWidth: 1, borderColor: '#fff',
        datalabels: {
          display: pctLabels,
          color: ctx => ['#3a3a3a', '#1e88e5', '#8e24aa', '#795548', '#1d1d1d', '#e53935'].includes(ctx.dataset.backgroundColor[ctx.dataIndex]) ? '#fff' : K,
          font: { size: 10, weight: '600' },
          formatter: (v) => (v / tot > .04 ? pc(v / tot) : '')
        }
      }]
    },
    options: opts
  });
}

function lineChart(id, labels, series, { fmt = money, smooth = true, fill = false, dl = false } = {}) {
  if (!labels.length) return mk(id, { __empty: true });
  mk(id, {
    type: 'line',
    data: {
      labels,
      datasets: series.map(s => ({
        label: s.name, data: s.data, borderColor: s.color, backgroundColor: s.color, borderWidth: 2,
        pointRadius: labels.length > 60 ? 0 : labels.length < 3 ? 4 : 2, tension: 0, cubicInterpolationMode: smooth ? 'monotone' : 'default', fill,
        datalabels: dl ? lbl(fmt, { align: 'top', anchor: 'end' }) : { display: false }
      }))
    },
    options: baseOpts({
      plugins: { legend: { display: series.length > 1, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 10 } } } },
      scales: { x: { ...gridless, offset: labels.length < 3, ticks: { maxTicksLimit: 12, font: { size: 10 } } }, y: { beginAtZero: false, ticks: { callback: fmt, maxTicksLimit: 6 }, grid: { color: '#eee' } } }
    })
  });
}

function barsPlain(id, rows, { color = Y, fmt = v => v.toFixed(1), name = 'Value', filterKey } = {}) {
  if (!rows.length) return mk(id, { __empty: true });
  const curF = filterKey ? S.f[filterKey] : 'All';
  const colors = rows.map(r => (curF !== 'All' ? (String(r.k) === String(curF) ? '#1d1d1d' : '#FEEBB4') : color));
  const opts = baseOpts({
    scales: { x: { ...gridless, ticks: { maxRotation: 70, minRotation: 55, autoSkip: false, font: { size: 9 }, callback(v) { return trunc(this.getLabelForValue(v), 16); } } }, y: { display: false, beginAtZero: true } }
  });
  if (filterKey) addBarClick(opts, r => r.k, filterKey);
  mk(id, {
    type: 'bar',
    data: { labels: rows.map(r => r.k), datasets: [{ label: name, data: rows.map(r => r.v), backgroundColor: colors, datalabels: lbl(fmt) }] },
    options: opts
  });
}

// ---------------- aggregation helpers ----------------
function groupBy(arr, kf) {
  const m = new Map();
  for (const o of arr) { const k = kf(o); let g = m.get(k); if (!g) m.set(k, g = { k, rows: [] }); g.rows.push(o); }
  return [...m.values()];
}
const salesAgg = (arr, kf) => groupBy(arr, kf).map(g => {
  const sales = sum(g.rows, o => o.netSales);
  const orders = g.rows.length;
  const disc = sum(g.rows, o => o.discount);
  const receipt = sum(g.rows, o => o.receiptTotal);
  return {
    k: g.k,
    sales,
    orders,
    disc,
    receipt,
    aov: orders ? sales / orders : 0,
    discPctGross: receipt ? (disc / receipt) * 100 : 0,
    discPct: receipt ? (disc / receipt) * 100 : 0
  };
});
const metricOf = (r, metric) => {
  if (metric === 'gross' || metric === 'receipt') return r.receipt;
  if (metric === 'sales' || metric === 'net') return r.sales;
  if (metric === 'orders') return r.orders;
  if (metric === 'aov') return r.aov;
  if (metric === 'disc') return r.disc;
  if (metric === 'discPctGross') return r.discPctGross;
  if (metric === 'discPct') return r.discPctGross;
  return r.sales;
};
const metricFmt = metric => {
  if (metric === 'orders') return cnt;
  if (metric === 'discPct' || metric === 'discPctGross') return n => n.toFixed(1) + '%';
  return money;
};

// ---------------- filtering ----------------
function dateOk(t) { const k = dkey(t); return (!S.f.from || k >= S.f.from) && (!S.f.to || k <= S.f.to); }
// f is 'All' (string), a single value (string, set by chart/table click-to-
// drill), or an array (set by the Brand/Channel multi-select filter below).
const eq = (v, f) => f === 'All' || (Array.isArray(f) ? f.includes(v) : v === f);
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
      if (!eq(o.channel, f.channel) || !eq(o.payment, f.payment) || !eq(o.partner, f.partner)) return false;
      if (!eq(dowOf(o.receivedAt), f.day)) return false;
      if (f.slot && f.slot !== 'All' && slotOf(dubaiHour(o.receivedAt)) !== f.slot) return false;
      if (f.hour != null && f.hour !== 'All' && String(dubaiHour(o.receivedAt)) !== String(f.hour)) return false;
      return true;
    }
    if (page === 'cancel') return eq(o.channel, f.channel) && eq(o.reason, f.reason) && eq(o.postCancelled ? 'Yes' : 'No', f.post);
    return true;
  });
}

// ---------------- filter bar configuration ----------------
// Branch (S.f.location: Motor City, Jaddaf) is a multi-select like Brand and
// sits in the filter bar of every page that has one. Like every filter in
// S.f it applies on all pages, so choosing it on one page carries over.
// Accounting (Zoho) is group-level, so it has no Branch filter.
const FILTERS = {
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
  targets: [['channel', 'Channel'], ['location', 'Branch']],
  exec: [['location', 'Branch']],
  weekly: [['location', 'Branch']],
  hr: [['location', 'Branch']],
  hrdeck: [['location', 'Branch']],
  hrattend: [['location', 'Branch']],
  hrdocs: [['location', 'Branch']],
  finance: [['dates', 'Received At'], ['location', 'Branch']],
  expenses: [['dates', 'Received At'], ['location', 'Branch']],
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
  const wdIndex = wdSums.map((sv, i) => (wdCounts[i] && histAvg) ? (sv / wdCounts[i]) / histAvg : 1);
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
  // Callers that omit `page` keep the original global/unfiltered behavior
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
  // Local-date read of day-of-month for the projection below; not used for keys.
  const ld = new Date(latestDate + 'T00:00:00');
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
  const latestIsPartial = latestDate === dkey(Date.now());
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
  const hasPriorMonth = monthOrders.length > 0; // existence, not monthNet === 0 --
  // a real prior month can legitimately net $0.
  const cmpDay = Math.min(ld.getDate(), prevMonthEndDate.getDate());
  const prevSamePeriodEnd = monthStart.slice(0, 7) + '-' + pad(cmpDay);
  // When today is only partly traded, last month's day N is cut at the same
  // time of day, so month-over-month compares equal elapsed time.
  const DUBAI_MS = 4 * 3600e3;
  const prevCutMs = latestIsPartial && cmpDay === ld.getDate()
    ? Date.parse(prevSamePeriodEnd + 'T00:00:00Z') - DUBAI_MS + ((Date.now() + DUBAI_MS) % 86400000)
    : null;
  const prevSamePeriodNet = hasPriorMonth
    ? sum(monthOrders.filter(o => { const k = dkey(o.receivedAt); return k < prevSamePeriodEnd || (k === prevSamePeriodEnd && (prevCutMs == null || o.receivedAt <= prevCutMs)); }), o => o.netSales)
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
    projection: { mtdNet: monthToDateNet, daysElapsed, daysInMonth, avgDaily, remainingDays, value: projectedNet, isLiveMonth, viewMonthStart, viewMonthEnd },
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
  S.f[key] = cur.length ? cur : 'All';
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

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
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
      add(top, '- Ratings Brand | Cuisine', 'rgroup', [['brand', 'Brand'], ['cuisine', 'Cuisine Cluster']]);
      add(top, 'Rating Mode', 'rmode', [['estimated', 'Operational (Live)'], ['strict', 'External Aggregator']]);
      break;
    case 'items':
      add(top, '86 Items | Item Sales', 'itemsView', [['86', '86 Items'], ['sales', 'Item Sales']]);
      add(btm, '86 by Brands | Cuisine', 'igroup', [['brand', 'Brand'], ['cuisine', 'Cuisine Cluster']]);
      break;
    case 'delayed':
      add(btm, 'Delayed By Brands | Cuisine', 'dgroup', [['brand', 'Brand'], ['cuisine', 'Cuisine Cluster']]);
      break;
  }
}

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
  sales: ['Gross Sales', 'Net Sales', 'Total Orders', 'Avg Orders / Day', 'AOV', 'Total Discount', 'Discount %', 'Projected Month-End', 'Month-End Total', 'Top Performing Brand'],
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
const KPI_HEADLINE_ONLY = ['finance', 'ebitda', 'commission', 'acctsales', 'expenses'];
const KPI_MORE_KEY = 'fh_kpi_more_v1';
const kpiMoreOpen = page => { try { return !!(JSON.parse(localStorage.getItem(KPI_MORE_KEY) || '{}')[page]); } catch (_) { return false; } };
const kpiMoreSet = (page, on) => { try { const m = JSON.parse(localStorage.getItem(KPI_MORE_KEY) || '{}'); if (on) m[page] = 1; else delete m[page]; localStorage.setItem(KPI_MORE_KEY, JSON.stringify(m)); } catch (_) {} };
const KPI_CLUSTERS = {
  hrattend: [['Pay', ['Calculated Payroll', 'Deductions', 'Sheet vs Calculated']], ['Attendance', ['Absent Days', 'Unpaid Days', 'Leave & Sick Days', 'Leave Over Balance']]],
  hrdocs: [['People', ['Staff Complete', 'Photos on File']], ['Renewals', ['Expired', 'Expiring ≤ 30 Days', 'Expiring ≤ 60 Days']], ['Gaps', ['Missing Scans', 'No Expiry Date', 'Files Stored']]],
  hr: [['People', ['Headcount', 'New Joiners', 'Avg Tenure']], ['Payroll', ['Payroll % of Net Sales', 'Paid in Month', 'Monthly Package', 'Avg Package']], ['Compliance', ['Missing IBAN (WPS)', 'Visa Pending', 'Missing Emirates ID', 'Missing MOL']], ['Liabilities (estimates)', ['Gratuity Accrued', 'Leave Accrued', 'In Probation']]],
  sales: [['Revenue', ['Gross Sales', 'Net Sales', 'AOV']], ['Volume', ['Total Orders', 'Avg Orders / Day']], ['Outlook', ['Projected Month-End', 'Month-End Total', 'Top Performing Brand']], ['Discounts', ['Discount %', 'Total Discount']]],
  cancel: [['Cancellations', ['Cancel Rate %', 'Total Cancelled Orders', 'Cancelled Orders Amount', 'Cancelled AOV']], ['Money returned', ['Refund Amount', 'Reverted by Aggregator']]],
  prep: [['End to end (min)', ['Receiving → Dispatched', 'Received → Delivered']], ['Kitchen stages (min)', ['Acc → Started', 'Started → Prepared', 'Prepared → STD', 'STD → Dispatched']], ['Outlets', ['Best vs Worst Brand Location']]],
  ratings: [['Aggregator ratings', ['Lowest Aggregator Rating', 'Listings Below 4.0★']], ['Rates', ['Negative Ratings %', 'Polarity rate']], ['Ratings', ['Total Ratings', 'Negative Ratings', 'Positive Ratings']]],
  items: [['Stock-outs', ["Currently 86'd", '86 per 100 Orders', '86 Items']], ['Hotspots', ['Brand with Most 86 Items', 'Location with Most 86 Items']]],
  delayed: [['Rates', ['Delayed %', 'Avg Delay (min)']], ['Delays', ['Delayed Orders', 'Orders with Prep Time', 'Prep Coverage %']]],
  commission: [['Platform cost', ['Net after Per-order Costs', 'Total Platform Cost', 'Blended Cost % of Net Sales']], ['Parts', ['Commission', 'Delivery Subsidies', 'Marketing on Platforms', 'Above Contract (bank)', 'Card Fees', 'One-off Deductions', 'Fixed Platform Fees']], ['Bank check', ['Invoiced vs Contract', 'Bank vs Contract', 'Settlements Cover To']], ['Contracts', ['Next Contract Expiry']], ['Rates', ['Commission % of Gross Sales']], ['Top channel', ['Highest-Cost Channel']]],
  ebitda: [['Profit', ['EBITDA', 'EBITDA Margin %', 'Net Result']], ['Month-end outlook', ['Projected Month-End EBITDA', 'Projected Month-End Net Result']], ['Margins', ['Gross Profit %', 'Contribution %', 'Prime Cost %']], ['Cost ratios', ['Food Cost %', 'COGS %', 'Platform Cost %', 'Labour %']], ['Scale', ['Net Sales', 'Contribution / Order', 'Break-even Sales']], ['Report', ['Download P&L (PDF)']]],
  // Planning-mode and live-month tile names both listed; only one set shows at a time.
  targets: [['Target', ['Net Sales Target', 'Status']], ['Progress', ['Projected Net Sales', 'Achieved MTD', 'Projected % of Target', 'Achievement %', 'Gap to Target']], ['Pace', ['Target / Day vs Run-rate / Day', 'Need / Day vs Current / Day', 'Projected Month-End', 'Projected Orders', 'Orders vs Target']]],
  finance: [['Profit', ['EBITDA', 'EBITDA Margin %', 'Net Sales']], ['Month-end outlook', ['Projected Month-End EBITDA']], ['Margins', ['Gross Profit %', 'Contribution %', 'Prime Cost %']], ['Outlook', ['Net Sales vs Target', 'Break-even Gap']], ['Cash & working capital', ['Cash at Bank', 'Aggregator Receivable', 'Days Sales Outstanding', 'Overdue to Suppliers', 'Stock on Hand']]],
  acctsales: [['Reconciliation', ['Recon Variance', 'Not Declared', 'Cash Short/Excess', 'Till Count Variance', 'Days Reconciled']], ['Receivables', ['Aggregator Outstanding', 'Days Sales Outstanding', 'Collection %', 'Overdue Payouts', 'Next Aggregator Payout']], ['Cash · today', ['Bank Balance', 'Cash']], ['Owed · today', ['A/R Outstanding', 'A/P Outstanding', 'Overdue Invoices', 'Overdue Bills', 'Top Vendor Owed']], ['Balance Sheet · today', ['Total Assets', 'Total Liabilities', 'Total Equity']], ['Result', ['Operating Profit', 'Management Accounts', 'Net Sales']]],
  expenses: [['Budget', ['Expenses vs Budget', 'Budget Variance', 'Categories Over Budget']], ['Expenses', ['Total Expenses', 'Expense % of Net Sales', 'Payroll', 'Top Expense Category', 'Estimated Costs']]],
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
// kitchen (Branch filter, or \`loc\`) had at least one order, cancelled ones
// included. Only the date, Branch and Day Name filters apply, so a brand,
// channel or hour filter still divides by every day the kitchen was open
// and days it sold none of that brand count as zero.
const tradingDays = loc => {
  const kitchen = loc == null ? S.f.location : loc;
  return new Set(S.orders.filter(o => dateOk(o.receivedAt) && eq(o.location, kitchen) && eq(dowOf(o.receivedAt), S.f.day)).map(o => dkey(o.receivedAt))).size;
};
const kAvg = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const KITCHEN_CALC = {
  sales: loc => {
    const O = base('sales', false, loc).filter(o => !o.cancelled);
    const net = sum(O, o => o.netSales), rec = sum(O, o => o.receiptTotal), disc = sum(O, o => o.discount), n = O.length;
    const days = tradingDays(loc);
    return {
      'Net Sales': { v: net, f: money, add: true }, 'Gross Sales': { v: rec, f: money, add: true },
      'Total Orders': { v: n, f: cnt, add: true }, 'Avg Orders / Day': { v: days ? n / days : null, f: x => x.toFixed(1) }, 'AOV': { v: n ? net / n : null, f: x => x.toFixed(2) },
      'Total Discount': { v: disc, f: money, add: true }, 'Discount %': { v: rec ? disc / rec : null, f: x => pc(x, 1) },
      // Delivery/packaging charges inside Gross and Net Sales. Only Jaddaf
      // (UrbanPiper) reports them; GrubCENTER's figures include them unseen.
      'Charges in Gross': { v: O.some(o => o.charges != null) ? sum(O, o => o.charges || 0) : null, f: money }
    };
  },
  cancel: loc => {
    const { C, rateBase } = cancelFigures(loc);
    const amt = sum(C, o => o.receiptTotal), n = C.length;
    return {
      'Cancelled Orders Amount': { v: amt, f: money, add: true }, 'Total Cancelled Orders': { v: n, f: cnt, add: true },
      'Cancel Rate %': { v: rateBase ? n / rateBase : null, f: x => pc(x, 2) }, 'Cancelled AOV': { v: n ? amt / n : null, f: x => x.toFixed(2) }
    };
  },
  prep: loc => {
    // Same slider filter as the page tiles, so the Group column matches them.
    const O = base('prep', false, loc).filter(o => !o.cancelled).map(o => stageVals(o)).filter(rngPass);
    return Object.fromEntries(STAGES.map(([k, l]) => [l, { v: kAvg(O.map(v => v[k]).filter(v => v != null)), f: x => x.toFixed(2) }]));
  },
  ratings: loc => {
    let R = base('ratings', false, loc).filter(o => !o.cancelled).map(o => ({ ...o, rating: orderRating(o) })).filter(o => o.rating != null);
    if (S.selBrands.size) R = R.filter(o => S.selBrands.has(o.brand));
    if (S.selLocs.size) R = R.filter(o => S.selLocs.has(o.location));
    if (S.f.star && S.f.star !== 'All') R = R.filter(o => Math.round(o.rating) === +S.f.star);
    const n = R.length, neg = R.filter(o => o.rating <= 3).length, pos = n - neg;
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
      'Total Platform Cost': { v: tot, f: money, add: true }, 'Net after Per-order Costs': { v: net - tot, f: money, add: true },
      'Commission': { v: com, f: money, add: true }, 'Delivery Subsidies': { v: pcK.subsidy, f: money, add: true }, 'Marketing on Platforms': { v: pcK.marketing, f: money, add: true }, 'Above Contract (bank)': { v: pcK.above, f: money, add: true }, 'Estimated Bank Costs (not yet settled)': { v: pcK.aboveEst, f: money, add: true }, 'Card Fees': { v: pcK.card, f: money, add: true }, 'One-off Deductions': { v: pcK.adjust, f: money, add: true }, 'Fixed Platform Fees': { v: pcK.fixedTotal, f: money, add: true }, 'Blended Cost % of Net Sales': { v: net ? tot / net : null, f: x => pc(x, 1) },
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
  el.innerHTML = `<thead><tr><th>KPI</th>${KITCHENS.map(k => `<th class="num kc-h${cur === k ? ' on' : ''}" data-k="${esc(k)}" title="Show ${esc(k)} only">${esc(k)}</th>`).join('')}${hasHo ? '<th class="num" title="Costs booked to the group (Branch &quot;Group&quot;), in the total but in neither kitchen">Head office</th>' : ''}<th class="num kc-h${cur === 'All' ? ' on' : ''}" data-k="All" title="Show both kitchens">Group</th><th class="num">MC share</th></tr></thead><tbody>${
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
  container.innerHTML = clusters.map((c, ci) => `<section class="kpi-cluster${extra && ci >= keepN ? ' kpi-cluster--more' : ''}" style="flex-grow:${weight(c)}"${c.g ? ` aria-label="${esc(label(c.g))}"` : ''}>
      ${c.g ? `<div class="kpi-cluster-h">${esc(label(c.g))}</div>` : ''}
      <div class="kpi-cluster-row">${c.items.map(([t, idx]) => tileHtml(t, idx)).join('')}</div>
    </section>`).join('') + (extra ? `<button type="button" class="kpi-more-btn" aria-expanded="${open}">${open ? 'Fewer figures ▴' : `More figures (${clusters.slice(keepN).reduce((a, c) => a + c.items.length, 0)}) ▾`}</button>` : '');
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

// ================= PAGE 1: SALES =================
const SLOTS = [['Breakfast', 6, 10], ['Lunch', 11, 14], ['Afternoon Snack', 15, 17], ['Dinner', 18, 21], ['Late Night', 22, 23], ['Overnight', 0, 5]];
const slotOf = h => (SLOTS.find(s => h >= s[1] && h <= s[2]) || SLOTS[5])[0];
const todOf = h => (h >= 5 && h < 12 ? 'Morning' : h >= 12 && h < 17 ? 'Afternoon' : h >= 17 && h < 21 ? 'Evening' : 'Night');
// All four grains must bucket by Dubai-local calendar date, not the viewer's
// own timezone (the same class of bug server.js's dubaiDateKey() comment
// warns about) -- derive everything from dubaiDate(t)'s UTC getters, which
// already carry the +4h correction, and never re-run dkey()/dubaiDate() on
// an already-shifted Date (that would double-apply the offset).
const grainKey = {
  Daily: t => dkey(t),
  Weekly: t => {
    const d = dubaiDate(t);
    const x = new Date(d);
    x.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`;
  },
  Monthly: t => dkey(t).slice(0, 7),
  Quarterly: t => { const d = dubaiDate(t); return d.getUTCFullYear() + ' Q' + (Math.floor(d.getUTCMonth() / 3) + 1); },
  Yearly: t => String(dubaiDate(t).getUTCFullYear())
};

// Pure date-string arithmetic: building local-midnight Dates and passing them
// to dkey() (Dubai) shifted every range a day back for viewers east of UTC+4.
function timeRangeForGrain(key, grain) {
  const ymd = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m is 1-based
  if (grain === 'Daily') return [key, key];
  if (grain === 'Weekly') return [key, addDays(key, 6)];
  if (grain === 'Monthly') {
    const [y, m] = key.split('-').map(Number);
    return [ymd(y, m, 1), ymd(y, m, lastDay(y, m))];
  }
  if (grain === 'Quarterly') {
    const [y, qStr] = key.split(' Q');
    const q = Number(qStr);
    return [ymd(+y, (q - 1) * 3 + 1, 1), ymd(+y, q * 3, lastDay(+y, q * 3))];
  }
  if (grain === 'Yearly') {
    return [`${key}-01-01`, `${key}-12-31`];
  }
  return [key, key];
}

// ---------------- generic KPI drill-down modal ----------------
// Shared shell for every drill-down below. Each one follows the same proven
// shape as openItemSalesDrillModal()/renderItemSalesDrillBody() below: an
// open*() that shows the modal, and an idempotent render*Body() that row
// clicks self-invoke again after changing a filter, so the modal always
// repaints from live state instead of a stale closure.
function openKpiModal(title, subtitle) {
  $('#kpiModalTitle').textContent = title;
  $('#kpiModalSubtitle').textContent = subtitle || '';
  const modal = $('#kpiModal');
  if (modal) { modal.classList.remove('fe-wide'); modal.hidden = false; }
}

function openCommissionDrillModal() {
  renderCommissionDrillBody();
  openKpiModal('Platform Cost by Channel', 'Commission, Keeta subsidy, Careem marketing and fixed fees, at the signed contract terms. Click a channel to filter the page by it.');
}
function renderCommissionDrillBody() {
  const body = $('#kpiModalBody');
  if (!body) return;
  const { net, total: commission, chanAgg } = commissionChannelAgg();
  const rows = chanAgg.filter(r => r.total > 0 || r.netSales > 0).sort((a, b) => b.total - a.total);
  const totOrders = sum(rows, r => r.orders);
  body.innerHTML = `
    <div class="a-ratecard">
      <table>
        <thead><tr><th>Channel</th><th style="text-align:right">Orders</th><th style="text-align:right">Net Sales</th><th style="text-align:right">Commission</th><th style="text-align:right">Eff. Rate</th><th style="text-align:center">Cross-Filter</th></tr></thead>
        <tbody>
          <tr style="background:#1d1d1d;color:#FCD258;font-weight:700">
            <td>TOTAL</td><td style="text-align:right">${cnt(totOrders)}</td><td style="text-align:right">${money(net)}</td><td style="text-align:right">${money(commission)}</td><td style="text-align:right">${net ? pc(commission / net, 1) : '–'}</td><td style="text-align:center">–</td>
          </tr>
          ${rows.map(r => {
            const isActive = S.f.channel === r.k;
            return `<tr class="kpi-drill-row" data-channel="${esc(r.k)}" style="cursor:pointer;background:${isActive ? '#FFFDF2' : '#fff'};transition:background-color .15s ease">
              <td style="font-weight:600;${isActive ? 'color:#b38600' : ''}">${isActive ? '● ' : ''}${esc(r.k)}</td>
              <td style="text-align:right">${cnt(r.orders)}</td>
              <td style="text-align:right">${money(r.netSales)}</td>
              <td style="text-align:right;font-weight:600" title="Commission ${money(r.commission)}${r.subsidy ? ' · Keeta subsidy ' + money(r.subsidy) : ''}${r.marketing ? ' · Careem marketing ' + money(r.marketing) : ''}${r.fixed ? ' · fixed fees ' + money(r.fixed) : ''}">${money(r.total)}</td>
              <td style="text-align:right">${(r.effRate * 100).toFixed(1)}%</td>
              <td style="text-align:center"><button class="btn-yellow" style="padding:2px 8px;font-size:10px">${isActive ? 'Clear' : 'Filter'}</button></td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>`;
  body.querySelectorAll('.kpi-drill-row').forEach(tr => {
    const ch = tr.dataset.channel;
    tr.onclick = () => {
      S.f.channel = (S.f.channel === ch ? 'All' : ch);
      syncFilterUI();
      renderCommission();
      renderCommissionDrillBody();
    };
  });
}

function openEbitdaDrillModal() {
  renderEbitdaDrillBody();
  openKpiModal('P&L Waterfall — Gross Sales to EBITDA', 'Read-only summary for the current filter and date range.');
}
function renderEbitdaDrillBody() {
  const body = $('#kpiModalBody');
  if (!body || !lastPL) return;
  const net = lastPL.net;
  body.innerHTML = `
    <div class="a-plwaterfall">
      <table>
        <thead><tr><th>Line</th><th>AED</th><th>% of Net Sales</th></tr></thead>
        <tbody>
          ${lastPL.rows.map(r => `<tr class="${r.cls}"><td>${esc(r.label)}</td><td class="cost-amt">${money(r.amount)}</td><td class="cost-amt">${net ? pc(r.amount / net, 1) : '–'}</td></tr>`).join('')}
        </tbody>
      </table>
      <div class="pl-memo">Prime cost (food, packaging and labour): ${money(lastPL.primeCost)} — ${net ? pc(lastPL.primeCost / net, 1) : '–'} of Net Sales</div>
    </div>`;
}

function openItemSalesDrillModal() {
  renderItemSalesDrillBody();
  openKpiModal('Item Sales — Daily Breakdown', 'Click a day to slice Item Sales (and the whole dashboard) to that date.');
}
function renderItemSalesDrillBody() {
  const body = $('#kpiModalBody');
  if (!body) return;
  const { soldBase, revenueOf } = itemSalesBase();
  const I = soldBase.filter(x => dateOk(x.at));
  const byDay = groupBy(I, x => dkey(x.at)).map(g => {
    const qty = sum(g.rows, x => x.qty);
    const revenue = sum(g.rows, revenueOf);
    const orders = uniq(g.rows.map(x => x.orderId)).length;
    return { date: g.k, qty, revenue, orders, avg: orders ? qty / orders : 0 };
  }).sort((a, b) => (a.date < b.date ? 1 : -1));
  const totQty = sum(byDay, d => d.qty);
  const totRevenue = sum(byDay, d => d.revenue);
  const totOrders = sum(byDay, d => d.orders);
  body.innerHTML = `
    <div class="tbl-wrap">
      <table style="width:100%;border-collapse:collapse;font-size:12px;">
        <thead><tr><th>Date</th><th style="text-align:right">Items Sold</th><th style="text-align:right">Items Net Sales</th><th style="text-align:right">Orders</th><th style="text-align:right">Avg Items/Order</th><th style="text-align:center">Cross-Filter</th></tr></thead>
        <tbody>
          <tr style="background:#1d1d1d;color:#FCD258;font-weight:700">
            <td>TOTAL (${byDay.length} Days)</td><td style="text-align:right">${cnt(totQty)}</td><td style="text-align:right">${money(totRevenue)}</td><td style="text-align:right">${cnt(totOrders)}</td><td style="text-align:right">${totOrders ? (totQty / totOrders).toFixed(2) : '0'}</td><td style="text-align:center">–</td>
          </tr>
          ${byDay.map(d => {
            const isSlice = S.f.from === d.date && S.f.to === d.date;
            return `<tr class="kpi-drill-row" data-date="${d.date}" style="cursor:pointer;background:${isSlice ? '#FFFDF2' : '#fff'};transition:background-color .15s ease">
              <td style="font-weight:600;${isSlice ? 'color:#b38600' : ''}">${isSlice ? '● ' : ''}${d.date}</td>
              <td style="text-align:right">${cnt(d.qty)}</td>
              <td style="text-align:right;font-weight:600">${money(d.revenue)}</td>
              <td style="text-align:right">${cnt(d.orders)}</td>
              <td style="text-align:right">${d.avg.toFixed(2)}</td>
              <td style="text-align:center"><button class="btn-yellow" style="padding:2px 8px;font-size:10px">${isSlice ? 'Clear' : 'Slice'}</button></td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>`;
  body.querySelectorAll('.kpi-drill-row').forEach(tr => {
    const dt = tr.dataset.date;
    tr.onclick = () => {
      if (S.f.from === dt && S.f.to === dt) setDates(...fullRange()); else setDates(dt, dt);
      dateChanged();
      renderItemSalesDrillBody();
    };
  });
}

function renderSales() {
  const all = base('sales'); const O = all.filter(o => !o.cancelled);
  const net = sum(O, o => o.netSales), rec = sum(O, o => o.receiptTotal), disc = sum(O, o => o.discount), n = O.length;
  const days = tradingDays();
  // Always the best seller by Net Sales: ranking by the metric toggle named the
  // brand with the most discount, or a one-order brand with a high AOV.
  const top = salesAgg(O, o => o.brand).sort((a, b) => b.sales - a.sales)[0];
  // 'sales' scopes the projection to the active brand/location/channel/
  // payment/partner/day filters -- previously this always read raw
  // S.orders, so Projected Month-End showed the same whole-company figure
  // no matter what was filtered.
  const stats = getPeriodStats('sales');
  // Full AED precision (not K-abbreviated) so hand-checking the tooltip's
  // numbers against the displayed total doesn't hit compounded display
  // rounding. This is the *effective* blended rate implied by the
  // weekday-seasonal projection (value ÷ days in month), for display only --
  // it is not itself an input to the projection math.
  const effAvgDailyStr = stats && stats.projection.daysInMonth ? (stats.projection.value / stats.projection.daysInMonth).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
  // Extra tooltip-only context: cross-month breakdown + all-time average +
  // same-period MoM growth (when available). Does not affect the headline
  // number or the tile's visible subtitle.
  const monthTrendStr = stats && stats.monthTrend.breakdown.length
    ? ` Monthly totals: ${stats.monthTrend.breakdown.map(m => `${m.k} ${money(m.net)} (${m.activeDays}d)`).join(', ')} — all-time ${money(stats.all.net)} over ${stats.monthTrend.spanDays} days (~${money(stats.monthTrend.allAvgPerDay)}/day avg).` +
      // "First N days vs. same period last month" only makes sense for the
      // live in-progress month -- suppress it when showing a past month's
      // already-final total (see stats.projection.isLiveMonth).
      (stats.projection.isLiveMonth && stats.monthTrend.momGrowthPct != null
        ? ` First ${stats.monthTrend.cmpDay} day${stats.monthTrend.cmpDay === 1 ? '' : 's'} this month: ${money(stats.projection.mtdNet)} vs. ${money(stats.monthTrend.prevSamePeriodNet)} same period last month (${stats.monthTrend.momGrowthPct >= 0 ? '+' : ''}${pc(stats.monthTrend.momGrowthPct, 0)}).`
        : '')
    : '';
  // Projected Month-End tile: label/subtitle/tooltip branch on whether the
  // currently filtered-to month is the real live month (weekday-seasonal
  // projection, unchanged) or a different, already-completed month (its
  // real final total, no extrapolation -- see getPeriodStats' isLiveMonth).
  const liveMonth = !stats || stats.projection.isLiveMonth;
  const projLabel = liveMonth ? 'Projected Month-End' : 'Month-End Total';
  const effAvgDaily = stats && stats.projection.daysInMonth ? stats.projection.value / stats.projection.daysInMonth : 0;
  const projSubtitle = stats
    ? (liveMonth
        ? `≈${money(effAvgDaily)}/day · MTD to ${shortDay(stats.latestDate)}: ${money(stats.projection.mtdNet)}`
        : `≈${money(effAvgDaily)}/day · final total for ${feMonthName(stats.projection.viewMonthStart.slice(0, 7))}`)
    : '';
  const projTooltip = !stats
    ? 'Weekday-seasonal month-end Net Sales projection'
    : liveMonth
      ? `Weekday-seasonal projection: Month-to-date Net Sales (${money(stats.projection.mtdNet)}) thru ${stats.latestDate} + ${stats.projection.remainingDays} remaining day${stats.projection.remainingDays === 1 ? '' : 's'} in ${stats.projection.daysInMonth}-day month, plus the rest of today, each projected from this month's complete days (weekday-adjusted) scaled by that weekday's historical share of the week (trailing 8 weeks), = ${money(stats.projection.value)} (~${effAvgDailyStr}/day avg). Not a true forecast.${monthTrendStr} Click to jump back to month-to-date (${stats.curMonthStart} → ${stats.latestDate}).`
      : `${stats.projection.viewMonthStart.slice(0, 7)} is a completed month: actual Net Sales for the full month (${stats.projection.viewMonthStart} → ${stats.projection.viewMonthEnd}) = ${money(stats.projection.value)}. No projection applied (month already elapsed).${monthTrendStr} Click to jump back to the live month-to-date (${stats.curMonthStart} → ${stats.latestDate}).`;

  const m = S.ui.metric;
  const mnameMap = {
    gross: 'Gross Sales',
    sales: 'Net Sales',
    orders: 'Total Orders',
    receipt: 'Gross Sales',
    aov: 'Average Order Value (AOV)',
    disc: 'Total Discount',
    discPct: 'Discount %',
    discPctGross: 'Discount %'
  };
  const mname = mnameMap[m] || (m === 'gross' ? 'Gross Sales' : 'Net Sales');
  const mf = metricFmt(m);
  // Chart headers name the measure being plotted (they said Net Sales while
  // the default measure is Gross Sales).
  $$('#page-sales .ph[data-ph]').forEach(h => { h.textContent = `${mname}${m === 'orders' ? '' : ' | Total Orders'} ${h.dataset.ph}`; });

  kpis('kpi-sales', [
    ['Gross Sales', money(rec), false, () => {
      S.ui.metric = (m === 'gross' || m === 'receipt' ? 'sales' : 'gross');
      buildToggles();
      renderSales();
    }, m === 'gross' || m === 'receipt', 'Click to switch all dashboard charts and metrics to Gross Sales (GMV before discount, includes 5% VAT)'],

    ['Net Sales', money(net), false, () => {
      S.ui.metric = 'sales';
      buildToggles();
      renderSales();
    }, m === 'sales', 'Click to switch all dashboard charts and metrics to Net Sales (after discount, excludes VAT)'],

    ['Total Orders', cnt(n), false, () => {
      S.ui.metric = 'orders';
      buildToggles();
      renderSales();
    }, m === 'orders', 'Click to view Order Volume counts across all charts'],

    ['Avg Orders / Day', days ? (n / days).toFixed(1) : '0', false, () => {
      S.ui.metric = 'orders';
      buildToggles();
      renderSales();
    }, false, `${cnt(n)} orders over ${days} trading day${days === 1 ? '' : 's'} (days the kitchen took at least one order). Click to view Order Volume across all charts`],

    ['AOV', n ? (net / n).toFixed(2) : '0', false, () => {
      S.ui.metric = (m === 'aov' ? 'sales' : 'aov');
      buildToggles();
      renderSales();
    }, m === 'aov', 'Click to view Average Order Value (AOV) across all charts'],

    ['Total Discount', money(disc), false, () => {
      S.ui.metric = (m === 'disc' ? 'sales' : 'disc');
      buildToggles();
      renderSales();
      const el = document.getElementById('c-disc');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, m === 'disc', 'Click to view Total Discounts across all charts'],

    ['Discount %', rec ? pc(disc / rec, 1) : '–', false, () => {
      S.ui.metric = (m === 'discPctGross' ? 'sales' : 'discPctGross');
      buildToggles();
      renderSales();
    }, m === 'discPctGross', 'Click to view Discount as % of Gross Sales: Total Discount / Gross Sales (both VAT-inclusive)'],

    ['Top Performing Brand', top ? `${esc(top.k)} · ${money(top.sales)}` : '–', true, () => {
      if (!top) return;
      if (S.f.brand === top.k) {
        S.f.brand = 'All';
      } else {
        S.f.brand = top.k;
      }
      syncFilterUI();
      render();
    }, top && S.f.brand === top.k, top ? `Click to filter dashboard for "${top.k}" (click again to reset)` : ''],

    [projLabel, stats ? `${money(stats.projection.value)}<div class="kv-sub">${projSubtitle}</div>` : '–', false, () => {
      if (!stats) return;
      setDates(stats.curMonthStart, stats.latestDate);
      dateChanged();
    }, !!stats && S.f.from === stats.curMonthStart && S.f.to === stats.latestDate, projTooltip]
  ]);

  const grpName = S.ui.group === 'brand' ? 'Brands' : 'Cuisines';
  $('#t-brand').textContent = `${grpName} by ${mname}`;
  const br = salesAgg(O, o => gk(o, S.ui.group)).map(r => ({ k: r.k, v: metricOf(r, m) })).sort((a, b) => b.v - a.v).slice(0, 14);
  
  const curBrand = S.f[S.ui.group === 'brand' ? 'brand' : 'cuisine'];
  const bColors = br.map(r => (curBrand !== 'All' ? (String(r.k) === String(curBrand) ? '#1d1d1d' : '#FEEBB4') : Y));
  const bOpts = baseOpts({
    scales: { x: { ...gridless, ticks: { autoSkip: false, maxRotation: 0, font: { size: 10 }, callback(v) { return wrapLabel(this.getLabelForValue(v), br.length > 8 ? 10 : 14); } } }, y: { display: false, beginAtZero: true } }
  });
  addBarClick(bOpts, r => r.k, S.ui.group === 'brand' ? 'brand' : 'cuisine');
  mk('c-brand', br.length ? {
    type: 'bar',
    data: { labels: br.map(r => r.k), datasets: [{ label: mname, data: br.map(r => r.v), backgroundColor: bColors, datalabels: lbl(mf) }] },
    options: bOpts
  } : { __empty: true });

  // grain switcher
  const gs = $('#grainSeg'); gs.innerHTML = '';
  Object.keys(grainKey).forEach(g => {
    const b = document.createElement('button');
    b.textContent = g;
    if (S.ui.grain === g) b.className = 'on';
    b.onclick = () => { S.ui.grain = g; renderSales(); };
    gs.appendChild(b);
  });

  const phTime = $('#t-time');
  if (phTime) {
    phTime.textContent = `${mname} Over time`;
    phTime.style.cursor = 'pointer';
    phTime.title = `Currently viewing ${mname}. Click to toggle Gross Sales | Total Orders`;
    phTime.onclick = () => {
      S.ui.metric = (S.ui.metric === 'gross' ? 'orders' : 'gross');
      buildToggles();
      renderSales();
    };
  }
  // O is already filtered by base('sales') which applies date + brand +
  // location + channel + payment + partner + day + slot + hour filters.
  // Using O here ensures the time series chart respects the same filters as
  // the KPI cards, instead of showing all-time data from S.orders.
  const timeOrders = O;
  const ts = salesAgg(timeOrders, o => grainKey[S.ui.grain](o.receivedAt)).sort((a, b) => (a.k < b.k ? -1 : 1));

  const timeBarColors = ts.map(r => {
    const [f, t] = timeRangeForGrain(r.k, S.ui.grain);
    const isActive = S.f.from === f && S.f.to === t;
    return isActive ? '#1d1d1d' : Y;
  });

  const tOpts = baseOpts({
    onHover: (e, el) => {
      if (e.native && e.native.target) {
        e.native.target.style.cursor = el && el.length ? 'pointer' : 'default';
      }
    },
    onClick: (e, elements, chart) => {
      if (!elements || !elements.length) return;
      const idx = elements[0].index;
      const label = chart ? chart.data.labels[idx] : ts[idx]?.k;
      if (!label) return;
      const [f, t] = timeRangeForGrain(label, S.ui.grain);
      if (S.f.from === f && S.f.to === t) {
        setDates(...fullRange());
      } else {
        setDates(f, t);
      }
      dateChanged();
    },
    scales: {
      x: { ...gridless, ticks: { maxTicksLimit: 12, font: { size: 10 } } },
      y: { beginAtZero: true, ticks: { callback: mf, maxTicksLimit: 5 }, grid: { color: '#eee' }, title: { display: true, text: mname } }
    }
  });

  mk('c-time', ts.length ? {
    type: 'bar',
    data: {
      labels: ts.map(r => r.k),
      datasets: [{
        label: mname,
        data: ts.map(r => metricOf(r, m)),
        backgroundColor: timeBarColors,
        datalabels: ts.length > 20 ? { display: false } : lbl(mf)
      }]
    },
    options: tOpts
  } : { __empty: true });

  // Kitchens side by side (replaces the single-location bar chart).
  kitchenCompareTable('kc-sales', 'sales');

  // Through the day, not by size: Breakfast → … → Overnight.
  const slotIdx = k => SLOTS.findIndex(x => x[0] === k);
  const sl = salesAgg(O, o => slotOf(dubaiHour(o.receivedAt))).sort((a, b) => slotIdx(a.k) - slotIdx(b.k));
  combo('c-slot', sl.map(r => ({ k: r.k, v: metricOf(r, m) })), { name: mname, pctName: '%GT Total Orders', filterKey: 'slot', fmt: mf });
  patchPct('c-slot', sl, n);

  // The selected measure (its header names it) plus Total Orders. It used to
  // plot Net Sales under a "Gross Sales" header and legend.
  const chanRows = salesAgg(O, o => o.channel).sort((a, b) => metricOf(b, m) - metricOf(a, m));
  const chanOrdersOnly = m === 'orders';
  const curChan = S.f.channel;
  const chanNetColors = chanRows.map(r => (curChan !== 'All' ? (String(r.k) === String(curChan) ? '#1d1d1d' : '#FEEBB4') : Y));
  const chanOrdColors = chanRows.map(r => (curChan !== 'All' ? (String(r.k) === String(curChan) ? '#1d1d1d' : '#FEEBB4') : BLUE));
  const chanOpts = baseOpts({
    indexAxis: 'y',
    layout: { padding: { right: 38, top: 2 } },
    plugins: { legend: { display: true, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 10 } } } },
    scales: {
      y: { ...gridless, ticks: { font: { size: 10 }, autoSkip: false, callback(v) { return trunc(this.getLabelForValue(v), 20); } } },
      x: { beginAtZero: true, position: 'bottom', ticks: { callback: mf, maxTicksLimit: 5 }, grid: { color: '#eee' } },
      x1: { display: !chanOrdersOnly, beginAtZero: true, position: 'top', grid: { display: false }, ticks: { callback: cnt, maxTicksLimit: 5 } }
    }
  });
  addBarClick(chanOpts, r => r.k, 'channel');
  mk('c-chan', chanRows.length ? {
    type: 'bar',
    data: {
      labels: chanRows.map(r => r.k),
      datasets: [
        { label: mname, data: chanRows.map(r => metricOf(r, m)), backgroundColor: chanNetColors, xAxisID: 'x', yAxisID: 'y', datalabels: lbl(mf, { align: 'end', anchor: 'end' }) }
      ].concat(chanOrdersOnly ? [] : [
        { label: 'Total Orders', data: chanRows.map(r => r.orders), backgroundColor: chanOrdColors, xAxisID: 'x1', yAxisID: 'y', datalabels: lbl(cnt, { align: 'end', anchor: 'end' }) }
      ])
    },
    options: chanOpts
  } : { __empty: true });

  // date & time of day
  const tods = ['Morning', 'Afternoon', 'Evening', 'Night'];
  const cols = { Morning: K, Afternoon: Y, Evening: '#ff7043', Night: '#1e88e5' };
  const dates = uniq(O.map(o => dkey(o.receivedAt))).sort();
  // salesAgg + metricOf, like the other charts: ratio metrics (Discount %,
  // AOV) are computed per bucket. Summing per order used to fall through to
  // Net Sales, so Discount % read as AED with a "%" (e.g. 196.8%).
  const tmap = {};
  salesAgg(O, o => todOf(dubaiHour(o.receivedAt)) + '|' + dkey(o.receivedAt)).forEach(r => { tmap[r.k] = metricOf(r, m); });
  if (dates.length === 1) {
    // One day: four lone dots said little; bars by time of day instead.
    const d0 = dates[0];
    mk('c-tod', {
      type: 'bar',
      data: { labels: tods.map(t => `${t} · ${shortDay(d0)}`), datasets: [{ label: mname, data: tods.map(t => tmap[t + '|' + d0] || 0), backgroundColor: Y, datalabels: lbl(mf) }] },
      options: baseOpts({ scales: { x: { ...gridless, ticks: { font: { size: 10 } } }, y: { beginAtZero: true, ticks: { callback: mf, maxTicksLimit: 5 }, grid: { color: '#eee' } } } })
    });
  } else {
    lineChart('c-tod', dates.map(shortDay), tods.map(t => ({ name: t, color: cols[t], data: dates.map(d => tmap[t + '|' + d] || 0) })), { fmt: mf });
  }

  const byHour = new Map(salesAgg(O, o => dubaiHour(o.receivedAt)).map(r => [r.k, r]));
  // Today alone: hours not reached yet are left empty, not drawn as 0.
  const nowKey = dkey(Date.now()), nowHour = dubaiHour(Date.now());
  const future = h => S.f.from === nowKey && S.f.to === nowKey && h > nowHour;
  const hr = Array.from({ length: 24 }, (_, h) => { const r = byHour.get(h); return { k: String(h), v: r ? metricOf(r, m) : (future(h) ? null : 0), o: r ? r.orders : 0 }; });
  // hr is always 24 slots long (even with zero orders), so combo()'s own
  // `!rows.length` empty check never fires here -- gate on n explicitly.
  if (n) { combo('c-hour', hr, { name: mname, pctName: '%GT Total Orders', filterKey: 'hour', fmt: mf }); patchPct('c-hour', hr.map(h => ({ orders: h.o })), n); }
  else mk('c-hour', { __empty: true });

  // Average per day of each weekday, not a total: a range with four Mondays
  // and three Fridays made Friday look ~25% weaker purely by count. Today's
  // part-day is left out. Ratio metrics (AOV, Discount %) are per bucket already.
  // A range with no complete day (the default: today) has nothing to
  // average, so the chart falls back to the last 8 complete weeks with the
  // same filters (the window weekdayProjection uses) and says so.
  const todayKey = dkey(Date.now());
  let Odow = O.filter(o => dkey(o.receivedAt) !== todayKey);
  const dowFallback = !Odow.length;
  if (dowFallback) { const from8 = addDays(todayKey, -56); Odow = base('sales', true).filter(o => !o.cancelled && dkey(o.receivedAt) >= from8 && dkey(o.receivedAt) < todayKey); }

  // Divide by the days the kitchen traded (as Avg Orders / Day does), not the
  // days the filtered orders exist: a brand that sold on 2 of 4 Mondays
  // averages over all 4.
  const dowDays = Array.from({ length: 7 }, () => new Set());
  const inDowWindow = dowFallback ? (d => d >= addDays(todayKey, -56) && d < todayKey) : (d => d !== todayKey);
  S.orders.forEach(o => {
    if (!dowFallback && !dateOk(o.receivedAt)) return;
    const d = dkey(o.receivedAt);
    if (!inDowWindow(d) || !eq(o.location, S.f.location)) return;
    dowDays[(dubaiDOW(o.receivedAt) + 6) % 7].add(d);
  });
  const additive = ['sales', 'gross', 'receipt', 'orders', 'disc'].includes(m);
  // Totals are averaged per day; ratio measures (AOV, Discount %) are not.
  const dowHead = $('#c-dow') && $('#c-dow').closest('.panel').querySelector('.ph');
  if (dowHead) dowHead.textContent += (additive ? ' (avg per day)' : '') + (dowFallback && Odow.length ? ' · last 8 weeks' : '');
  const byDow = new Map(salesAgg(Odow, o => (dubaiDOW(o.receivedAt) + 6) % 7).map(r => [r.k, r]));
  const dw = DOW.map((d, i) => { const r = byDow.get(i), days = dowDays[i].size || 1; return { k: d, v: r ? metricOf(r, m) / (additive ? days : 1) : 0, o: r ? r.orders : 0 }; });
  // dw is always 7 slots long (even with zero orders) -- same reasoning as c-hour above.
  if (Odow.length) { combo('c-dow', dw, { name: mname + (additive ? ' (avg per day)' : ''), pctName: '%GT Total Orders', filterKey: 'day', fmt: mf }); patchPct('c-dow', dw.map(d => ({ orders: d.o })), Odow.length); }
  else mk('c-dow', { __empty: true });

  const dc = salesAgg(O, o => o.channel).filter(r => r.disc > 0).sort((a, b) => b.disc - a.disc).map(r => ({ k: r.k, v: r.disc }));
  donut('c-disc', dc, { legend: 'right', filterKey: 'channel' });
  const discGrossPct = rec ? pc(disc / rec, 1) : '–';
  // Both sides ex-VAT: discount is VAT-inclusive, net sales are not.
  const discNetPct = net ? pc(disc / 1.05 / net, 1) : '–';
  $('#discTotal').innerHTML = `${money(disc)}<div style="font-size:9.5px;font-weight:600;color:#555;margin-top:2px;">${discGrossPct} Gross · ${discNetPct} Net</div>`;
}

function patchPct(id, rows, totalOrders) {
  const c = charts[id]; if (!c || !c.data.datasets[1]) return;
  // A bar left empty (an hour not reached yet) keeps an empty % point too.
  c.data.datasets[1].data = rows.map((r, i) => (c.data.datasets[0].data[i] == null ? null : totalOrders ? (r.orders / totalOrders) * 100 : 0));
  c.update('none');
}

// ================= PAGE 2: CANCELLATIONS =================
// Refund-eligible = cancelled AND paid by PREPAID or CARD (money captured at
// order time). CASH (pay-on-delivery) and FOC (free-of-charge) orders are
// excluded -- no money ever changed hands for those, so cancelling one isn't
// a real refund, unlike the "Cancelled Orders Amount" KPI above which sums
// every cancelled order's receiptTotal regardless of payment method.
// "Duplicated order" cancellations are the same order entered twice and then
// voided, not a lost sale: 35 of the first 64 cancellations. They are left out
// of every Cancellations figure unless the Reason filter picks them, and are
// never counted as real orders in the Cancel Rate denominator.
const DUP_REASON = 'Duplicated order';
const isDupCancel = o => o.cancelled && o.reason === DUP_REASON;
const dupPicked = () => { const r = S.f.reason; return r !== 'All' && (Array.isArray(r) ? r.includes(DUP_REASON) : r === DUP_REASON); };
// Cancelled orders for the page's filters (duplicates out unless picked), the
// duplicates left out, and the order base for Cancel Rate: the same date,
// brand, kitchen, cuisine and channel filters but NOT the Reason / Post
// filters (non-cancelled orders have no reason, so with those on the rate
// read 100%), and without duplicates.
function cancelFigures(loc) {
  const all = base('cancel', false, loc).filter(o => o.cancelled);
  const keepDup = dupPicked();
  const C = keepDup ? all : all.filter(o => !isDupCancel(o));
  const f = S.f, kitchen = loc == null ? f.location : loc;
  const scope = S.orders.filter(o => dateOk(o.receivedAt) && eq(o.brand, f.brand) && eq(o.location, kitchen) && eq(o.cuisine, f.cuisine) && eq(o.channel, f.channel) && !isDupCancel(o));
  return { C, dupsExcluded: all.length - C.length, rateBase: scope.length + (keepDup ? all.filter(isDupCancel).length : 0) };
}

function refundChannelAgg() {
  const C = cancelFigures().C.filter(o => o.payment === 'PREPAID' || o.payment === 'CARD');
  const amt = sum(C, o => o.receiptTotal), n = C.length;
  const chanAgg = groupBy(C, o => o.channel).map(g => ({ k: g.k, amount: sum(g.rows, o => o.receiptTotal), orders: g.rows.length }));
  return { amt, n, chanAgg };
}
function openRefundDrillModal() {
  renderRefundDrillBody();
  openKpiModal('Refund Amount by Channel', 'Cancelled orders paid by PREPAID or CARD only (money already captured at order time) — excludes CASH-on-delivery and FOC (free) orders. Click a channel to cross-filter.');
}
function renderRefundDrillBody() {
  const body = $('#kpiModalBody');
  if (!body) return;
  const { amt, chanAgg } = refundChannelAgg();
  const rows = chanAgg.slice().sort((a, b) => b.amount - a.amount);
  const totOrders = sum(rows, r => r.orders);
  body.innerHTML = `
    <div class="a-ratecard">
      <table>
        <thead><tr><th>Channel</th><th style="text-align:right">Orders</th><th style="text-align:right">Refund Amount</th><th style="text-align:center">Cross-Filter</th></tr></thead>
        <tbody>
          <tr style="background:#1d1d1d;color:#FCD258;font-weight:700">
            <td>TOTAL</td><td style="text-align:right">${cnt(totOrders)}</td><td style="text-align:right">${money(amt)}</td><td style="text-align:center">–</td>
          </tr>
          ${rows.map(r => {
            const isActive = S.f.channel === r.k;
            return `<tr class="kpi-drill-row" data-channel="${esc(r.k)}" style="cursor:pointer;background:${isActive ? '#FFFDF2' : '#fff'};transition:background-color .15s ease">
              <td style="font-weight:600;${isActive ? 'color:#b38600' : ''}">${isActive ? '● ' : ''}${esc(r.k)}</td>
              <td style="text-align:right">${cnt(r.orders)}</td>
              <td style="text-align:right;font-weight:600">${money(r.amount)}</td>
              <td style="text-align:center"><button class="btn-yellow" style="padding:2px 8px;font-size:10px">${isActive ? 'Clear' : 'Filter'}</button></td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>`;
  body.querySelectorAll('.kpi-drill-row').forEach(tr => {
    const ch = tr.dataset.channel;
    tr.onclick = () => {
      S.f.channel = (S.f.channel === ch ? 'All' : ch);
      syncFilterUI();
      renderCancel();
      renderRefundDrillBody();
    };
  });
}

// Reasons where GrubCENTER attributes the cancellation to the aggregator /
// delivery-partner side (platform-cancelled order, rider/captain couldn't be
// found, or a captain-caused delay) rather than FoodHive or the customer --
// these are the cancellations the aggregator is expected to make FoodHive
// whole for. "Duplicated order" -- the large majority of cancellations by
// both count and value -- is deliberately excluded: it's a system/POS
// duplicate-push glitch, not an aggregator-fault reason, and FoodHive
// confirmed it is not reimbursed for these in aggregator settlements.
// Exact-match allowlist (not a substring/regex guess) since these read as
// GrubCENTER's own fixed reason codes/labels, same convention as the
// contract-sourced CHANNEL_RATES table in commission.js.
const AGGREGATOR_FAULT_REASONS = new Set([
  'DELIVEROO_ORDER_CANCEL',
  'Cancelled by Noon',
  'REQUESTED_BY_FOOD_AGGREGATOR',
  'UNABLE_TO_FIND',
  'Order delayed because of captain'
]);
// Valued at Net Sales (FoodHive's own lost revenue), not Receipt Total --
// unlike the customer-facing Refund Amount above, this is aggregator-to-
// restaurant compensation, so it's based on what FoodHive itself lost, not
// the VAT-inclusive amount the customer was charged.
function aggregatorRevertChannelAgg() {
  const C = base('cancel').filter(o => o.cancelled && AGGREGATOR_FAULT_REASONS.has(o.reason));
  const amt = sum(C, o => o.netSales), n = C.length;
  const chanAgg = groupBy(C, o => o.channel).map(g => ({ k: g.k, amount: sum(g.rows, o => o.netSales), orders: g.rows.length }));
  return { amt, n, chanAgg };
}
function openAggregatorRevertDrillModal() {
  renderAggregatorRevertDrillBody();
  openKpiModal('Reverted by Aggregator — by Channel', 'Net Sales of cancelled orders GrubCENTER attributes to the aggregator/delivery partner (platform-cancelled, rider not found, captain delay) — excludes "Duplicated order" and other non-aggregator reasons. Click a channel to cross-filter.');
}
function renderAggregatorRevertDrillBody() {
  const body = $('#kpiModalBody');
  if (!body) return;
  const { amt, chanAgg } = aggregatorRevertChannelAgg();
  const rows = chanAgg.slice().sort((a, b) => b.amount - a.amount);
  const totOrders = sum(rows, r => r.orders);
  body.innerHTML = `
    <div class="a-ratecard">
      <table>
        <thead><tr><th>Channel</th><th style="text-align:right">Orders</th><th style="text-align:right">Reverted Amount</th><th style="text-align:center">Cross-Filter</th></tr></thead>
        <tbody>
          <tr style="background:#1d1d1d;color:#FCD258;font-weight:700">
            <td>TOTAL</td><td style="text-align:right">${cnt(totOrders)}</td><td style="text-align:right">${money(amt)}</td><td style="text-align:center">–</td>
          </tr>
          ${rows.map(r => {
            const isActive = S.f.channel === r.k;
            return `<tr class="kpi-drill-row" data-channel="${esc(r.k)}" style="cursor:pointer;background:${isActive ? '#FFFDF2' : '#fff'};transition:background-color .15s ease">
              <td style="font-weight:600;${isActive ? 'color:#b38600' : ''}">${isActive ? '● ' : ''}${esc(r.k)}</td>
              <td style="text-align:right">${cnt(r.orders)}</td>
              <td style="text-align:right;font-weight:600">${money(r.amount)}</td>
              <td style="text-align:center"><button class="btn-yellow" style="padding:2px 8px;font-size:10px">${isActive ? 'Clear' : 'Filter'}</button></td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>`;
  body.querySelectorAll('.kpi-drill-row').forEach(tr => {
    const ch = tr.dataset.channel;
    tr.onclick = () => {
      S.f.channel = (S.f.channel === ch ? 'All' : ch);
      syncFilterUI();
      renderCancel();
      renderAggregatorRevertDrillBody();
    };
  });
}

function renderCancel() {
  const { C, dupsExcluded, rateBase } = cancelFigures();
  const amt = sum(C, o => o.receiptTotal), n = C.length;
  const val = S.ui.cmetric === 'value';
  const mv = r => (val ? r.receipt : r.orders);
  const lbf = val ? money : cnt;
  const refund = refundChannelAgg();
  const reverted = aggregatorRevertChannelAgg();
  kpis('kpi-cancel', [
    ['Cancelled Orders Amount', money(amt), false, () => { S.ui.cmetric = 'value'; buildToggles(); renderCancel(); }, val, 'Gross value (receipt total, VAT-inclusive) of cancelled orders, duplicated orders excluded. Click to view Cancelled Orders Value in AED across all charts'],
    ['Total Cancelled Orders', cnt(n) + (dupsExcluded ? `<div class="muted small">${cnt(dupsExcluded)} duplicate${dupsExcluded === 1 ? '' : 's'} excluded</div>` : ''), false, () => { S.ui.cmetric = 'orders'; buildToggles(); renderCancel(); }, !val, 'Cancelled orders, excluding "Duplicated order" (the same order entered twice and voided, not a lost sale); pick that reason in the Reason filter to see them. Click to view Cancelled Orders Count volume across all charts'],
    ['Cancel Rate %', rateBase ? pc(n / rateBase, 2) : '–', false, null, false, 'Cancelled orders / all orders for the same date, brand, branch and channel (the Reason and Post Cancelled filters narrow the cancellations only, not the order base). Duplicated orders are not counted as orders.'],
    ['Cancelled AOV', n ? (amt / n).toFixed(2) : '0', false, null, false, 'Gross (VAT-inclusive) value per cancelled order: Cancelled Orders Amount / Total Cancelled Orders. Not comparable to the Net Sales AOV on Order Details. Use the "Post Cancelled" filter above to isolate direct kitchen food waste.'],
    ['Refund Amount', money(refund.amt), false, openRefundDrillModal, false, 'Gross (VAT-inclusive) value of cancelled orders paid by PREPAID or CARD only (money already captured at order time) — excludes CASH-on-delivery and FOC (free) orders, since no money changed hands for those, and duplicated orders. Click for the channel breakdown.', 'drill'],
    ['Reverted by Aggregator', money(reverted.amt), false, openAggregatorRevertDrillModal, false, 'Net Sales (ex-VAT, after discount) of cancelled orders attributed to the aggregator/delivery partner (platform-cancelled, rider not found, captain delay) — excludes "Duplicated order" and other non-aggregator reasons. Click for the channel breakdown.', 'drill']
  ]);

  // The %GT line follows the bars: share of cancelled value in value mode,
  // share of cancelled orders in count mode.
  const mkRows = (kf, lim) => { const rr = salesAgg(C, kf).sort((a, b) => mv(b) - mv(a)); const tot = sum(rr, mv); return { rows: rr.slice(0, lim), tot }; };
  const fill = (id, kf, lim, filterKey) => {
    const { rows, tot } = mkRows(kf, lim);
    combo(id, rows.map(r => ({ k: r.k, v: mv(r) })), { name: val ? 'Orders Value' : 'Cancelled Orders', pctName: val ? '%GT Cancelled Value' : '%GT Cancelled Orders', fmt: lbf, filterKey });
    const c = charts[id]; if (c && c.data.datasets[1]) { c.data.datasets[1].data = rows.map(r => (tot ? mv(r) / tot * 100 : 0)); c.update('none'); }
  };
  kitchenCompareTable('kc-cancel', 'cancel');
  fill('c-cchan', o => o.channel, 8, 'channel');

  const post = groupBy(C, o => (o.postCancelled ? 'Yes' : 'No')).map(g => ({ k: g.k, v: val ? sum(g.rows, o => o.receiptTotal) : g.rows.length }));
  donut('c-cpost', post, { fmt: lbf, legend: 'bottom', colors: ['#555', Y], filterKey: 'post' });

  // Headers name what is plotted: the toggle's measure and its share of all cancellations.
  const cHead = `${val ? 'Cancelled Orders Value' : 'Cancelled Orders'} | % of Cancellations`;
  $$('#page-cancel .ph[data-cph]').forEach(h => { h.textContent = `${cHead} ${h.dataset.cph}`; });
  $('#t-cbrand').textContent = `${cHead} by ${S.ui.cgroup === 'brand' ? 'Brand' : 'Cuisine'}`;
  hbar('c-cbrand', salesAgg(C, o => gk(o, S.ui.cgroup)).map(r => ({ k: r.k, v: mv(r) })).sort((a, b) => b.v - a.v).slice(0, 14), { fmt: lbf, filterKey: S.ui.cgroup === 'brand' ? 'brand' : 'cuisine' });

  // C is already filtered by base('cancel') which applies date + brand +
  // location + channel + reason + post filters. Using C here ensures the
  // cancellation trend chart respects the same date range as the KPI cards.
  const timeCancel = C;
  const tr = salesAgg(timeCancel, o => dkey(o.receivedAt)).sort((a, b) => (a.k < b.k ? -1 : 1));
  const tot = n || 1;
  const cBarColors = tr.map(r => {
    const isActive = S.f.from === r.k && S.f.to === r.k;
    return isActive ? '#1d1d1d' : Y;
  });

  const cTrendOpts = baseOpts({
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
    plugins: { legend: { display: true, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 10 } } } },
    scales: {
      x: { ...gridless, ticks: { maxTicksLimit: 31, font: { size: 10 } } },
      y: { beginAtZero: true, ticks: { callback: lbf, maxTicksLimit: 5 }, grid: { color: '#eee' } },
      y1: { position: 'right', beginAtZero: true, grid: { display: false }, ticks: { callback: v => v + '%', maxTicksLimit: 5 } }
    }
  });

  mk('c-ctrend', tr.length ? {
    type: 'bar',
    data: {
      labels: tr.map(r => r.k.slice(5)),
      datasets: [
        { type: 'bar', label: val ? 'Orders Value' : 'Cancelled Orders', data: tr.map(mv), backgroundColor: cBarColors, yAxisID: 'y', order: 2, datalabels: tr.length > 32 ? { display: false } : lbl(lbf) },
        { type: 'line', label: '%GT Cancelled Orders', data: tr.map(r => r.orders / tot * 100), borderColor: BLUE, backgroundColor: BLUE, borderWidth: 1.6, pointRadius: 2, cubicInterpolationMode: 'monotone', yAxisID: 'y1', order: 1, datalabels: tr.length > 12 ? { display: false } : pctLbl() }
      ]
    },
    options: cTrendOpts
  } : { __empty: true });
}

// ================= PAGE 3: PREP TIME =================
const STAGES = [
  ['acc', 'Acc → Started', 'Accepted To Started', o => [o.acceptedAt, o.startedAt]],
  ['prep', 'Started → Prepared', 'Started To Prepared', o => [o.startedAt, o.preparedAt]],
  ['std', 'Prepared → STD', 'Prepared To Sent To Dispatch', o => [o.preparedAt, o.stdAt]],
  ['disp', 'STD → Dispatched', 'STD To Dispatched', o => [o.stdAt, o.dispatchedAt]],
  ['recDisp', 'Receiving → Dispatched', 'Receiving To Dispatched', o => [o.acceptedAt || o.receivedAt, o.dispatchedAt]],
  ['recDel', 'Received → Delivered', 'Received To Delivered', o => [o.acceptedAt || o.receivedAt, o.deliveredAt]]
];
function stageVals(o) { const r = {}; STAGES.forEach(([k, , , f]) => { const [a, b] = f(o); r[k] = mins(a, b); }); return r; }

function initRanges() {
  const col = $('#rangeCol'); if (!col) return;
  col.innerHTML = '';
  const O = S.orders.filter(o => !o.cancelled).map(o => ({ o, v: stageVals(o) }));
  S.rng = {};

  STAGES.forEach(([k, label]) => {
    const vals = O.map(x => x.v[k]).filter(v => v != null);
    const lo = vals.length ? Math.floor(minOf(vals) * 100) / 100 : 0;
    const hi = vals.length ? Math.ceil(maxOf(vals) * 100) / 100 : 30;
    S.rng[k] = { lo, hi, min: lo, max: hi };

    const d = document.createElement('div');
    d.className = 'rng';
    d.innerHTML = `
      <div class="rng-head"><label>${label}</label><span class="chevron">⌄</span></div>
      <div class="pair">
        <input type="number" step="0.01" value="${lo}" id="inMin-${k}" data-r="${k}" data-e="min">
        <input type="number" step="0.01" value="${hi}" id="inMax-${k}" data-r="${k}" data-e="max">
      </div>
      <div class="dual-slider">
        <div class="slider-track"><div class="slider-bar" id="bar-${k}"></div></div>
        <input type="range" id="slMin-${k}" min="0" max="1000" value="0" data-r="${k}">
        <input type="range" id="slMax-${k}" min="0" max="1000" value="1000" data-r="${k}">
      </div>
    `;
    col.appendChild(d);
  });

  // Slider event binding
  STAGES.forEach(([k]) => {
    const slMin = $(`#slMin-${k}`), slMax = $(`#slMax-${k}`);
    const inMin = $(`#inMin-${k}`), inMax = $(`#inMax-${k}`);
    const bar = $(`#bar-${k}`);
    const r = S.rng[k];
    const span = Math.max(r.hi - r.lo, 1);

    function updateStageBar() {
      const p1 = Math.min(+slMin.value, +slMax.value);
      const p2 = Math.max(+slMin.value, +slMax.value);
      if (bar) {
        bar.style.left = (p1 / 10) + '%';
        bar.style.width = ((p2 - p1) / 10) + '%';
      }
    }

    slMin.oninput = () => {
      if (+slMin.value > +slMax.value) slMin.value = slMax.value;
      r.min = +(r.lo + (+slMin.value / 1000) * span).toFixed(2);
      inMin.value = r.min;
      updateStageBar();
      renderPrep();
    };
    slMax.oninput = () => {
      if (+slMax.value < +slMin.value) slMax.value = slMin.value;
      r.max = +(r.lo + (+slMax.value / 1000) * span).toFixed(2);
      inMax.value = r.max;
      updateStageBar();
      renderPrep();
    };
    inMin.onchange = () => {
      r.min = parseFloat(inMin.value) || r.lo;
      slMin.value = Math.max(0, Math.min(1000, Math.round(((r.min - r.lo) / span) * 1000)));
      updateStageBar();
      renderPrep();
    };
    inMax.onchange = () => {
      r.max = parseFloat(inMax.value) || r.hi;
      slMax.value = Math.max(0, Math.min(1000, Math.round(((r.max - r.lo) / span) * 1000)));
      updateStageBar();
      renderPrep();
    };
    updateStageBar();
  });
}

// Prep stage sliders. An end left at its full-range position is no limit:
// the range is set at page load, so a slower order arriving after a refresh
// (above the old maximum) was silently dropped from every average.
function rngPass(vals) {
  return STAGES.every(([k]) => {
    const v = vals[k], r = S.rng && S.rng[k];
    if (v == null || !r) return true;
    const minOn = !isNaN(r.min) && r.min > r.lo + 1e-9, maxOn = !isNaN(r.max) && r.max < r.hi - 1e-9;
    return (!minOn || v >= r.min - 1e-9) && (!maxOn || v <= r.max + 1e-9);
  });
}

function renderPrep() {
  let O = base('prep').filter(o => !o.cancelled).map(o => ({ o, v: stageVals(o) }));
  O = O.filter(x => rngPass(x.v));
  const avgOf = (arr, k) => avg(arr.map(x => x.v[k]).filter(v => v != null));
  // No timing for a stage (e.g. Jaddaf has no Started / STD times) reads "–", not 0.00 min.
  const hasStage = (arr, k) => arr.some(x => x.v[k] != null);
  const stageTarget = {
    acc: 'c-pb-acc',
    prep: 'c-pb-prep',
    std: 'c-pb-std',
    recDisp: 'c-pb-recDisp',
    disp: 'c-pb-recDisp',
    recDel: 'c-ploc'
  };

  const focusStage = (k) => {
    S.ui.activeStage = (S.ui.activeStage === k ? null : k);
    const tid = stageTarget[k] || 'prepTable';
    const targetEl = document.getElementById(tid);
    if (targetEl) {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const parentPanel = targetEl.closest('.panel') || targetEl;
      parentPanel.style.transition = 'all 0.3s ease';
      parentPanel.style.outline = '3px solid #FDCB3C';
      parentPanel.style.boxShadow = '0 0 16px rgba(253, 203, 60, 0.6)';
      setTimeout(() => {
        parentPanel.style.outline = '';
        parentPanel.style.boxShadow = '';
      }, 1600);
    }
    renderPrep();
  };

  const kp = STAGES.map(([k, l]) => [
    l,
    hasStage(O, k) ? avgOf(O, k).toFixed(2) : '–',
    false,
    () => focusStage(k),
    S.ui.activeStage === k,
    `Click to spotlight and sort by ${l}`
  ]);
  
  // best vs worst outlet
  // Rank only outlets with enough orders to mean something: with any outlet
  // allowed, one or three quick orders (a new Jaddaf brand) won "best". If a
  // narrow filter leaves no outlet with that many, rank them all.
  const MIN_OUTLET_ORDERS = 10;
  // Ranked by kitchen prep (prepOf: Started → Prepared, Jaddaf Accepted →
  // Ready), as defined; Receiving → Dispatched also counted rider wait.
  const allPairs = groupBy(O.map(x => ({ ...x, p: prepOf(x.o) })).filter(x => x.p != null), x => `${x.o.brand} - ${x.o.location}`).map(g => ({ k: g.k, v: avg(g.rows.map(x => x.p)), n: g.rows.length })).sort((a, b) => a.v - b.v);
  const qualified = allPairs.filter(p => p.n >= MIN_OUTLET_ORDERS);
  const pairs = qualified.length >= 2 ? qualified : allPairs;
  const best = pairs[0], worst = pairs[pairs.length - 1];

  const bBrand = best ? best.k.split(' - ')[0] : '';
  const wBrand = worst ? worst.k.split(' - ')[0] : '';
  const isBestActive = S.f.brand === bBrand;
  const isWorstActive = S.f.brand === wBrand;

  kp.push([
    'Best vs Worst Brand Location',
    best ? `🏆 Best outlet ${esc(best.k)} – ${best.v.toFixed(1)} min (${cnt(best.n)} order${best.n === 1 ? '' : 's'}) | 🚨 Underperforming: ${esc(worst.k)} – ${worst.v.toFixed(1)} min (${cnt(worst.n)} order${worst.n === 1 ? '' : 's'})` : '–',
    true,
    () => {
      if (!best) return;
      if (S.f.brand === bBrand) {
        S.f.brand = wBrand;
      } else if (S.f.brand === wBrand) {
        S.f.brand = 'All';
      } else {
        S.f.brand = bBrand;
      }
      syncFilterUI();
      render();
    },
    isBestActive || isWorstActive,
    isBestActive ? `Currently showing Best Brand: "${bBrand}" (click for Worst)` : isWorstActive ? `Currently showing Worst Brand: "${wBrand}" (click to reset)` : `Click to filter Best Brand: "${bBrand}"`
  ]);
  kpis('kpi-prep', kp);

  const g = S.ui.pgroup, gname = g === 'brand' ? 'Brand' : 'Cuisine';
  const grp = groupBy(O, x => gk(x.o, g));
  const wrap = $('#prepCharts');
  if (wrap) {
    if (!wrap.children.length) {
      const sel = [['acc', 'Accepted → Started (min)'], ['prep', 'Started → Prepared (min)'], ['std', 'Prepared → Sent to Dispatch (min)'], ['recDisp', 'Receiving → Dispatched (min)']];
      wrap.innerHTML = sel.map(([k, t]) => `<div class="panel"><div class="ph" data-t="Best ${t}"></div><div class="pb"><canvas id="c-pb-${k}"></canvas></div></div>`).join('') + sel.map(([k, t]) => `<div class="panel"><div class="ph dark" data-t="Worst ${t}"></div><div class="pb"><canvas id="c-pw-${k}"></canvas></div></div>`).join('');
      const kids = [...wrap.children]; wrap.innerHTML = '';
      [0, 4, 1, 5, 2, 6, 3, 7].forEach(i => wrap.appendChild(kids[i]));
    }
    $$('.ph[data-t]', wrap).forEach(h => { h.textContent = `${h.dataset.t} by ${gname}`; });
    ['acc', 'prep', 'std', 'recDisp'].forEach(k => {
      const rows = grp.map(gr => ({ k: gr.k, v: avgOf(gr.rows, k), n: gr.rows.filter(x => x.v[k] != null).length })).filter(r => r.n);
      barsPlain('c-pb-' + k, rows.slice().sort((a, b) => a.v - b.v).slice(0, 10), { color: Y, filterKey: g === 'brand' ? 'brand' : 'cuisine' });
      barsPlain('c-pw-' + k, rows.slice().sort((a, b) => b.v - a.v).slice(0, 10), { color: GREY, filterKey: g === 'brand' ? 'brand' : 'cuisine' });
    });
  }

  // matrix table
  const t = $('#prepTable');
  if (t) {
    const sortKey = S.ui.activeStage || 'recDisp';
    const sortedGrp = grp.slice().sort((a, b) => {
      if (S.ui.activeStage) {
        return avgOf(a.rows, sortKey) - avgOf(b.rows, sortKey);
      }
      return (a.k < b.k ? -1 : 1);
    });
    const rowFilterKey = g === 'brand' ? 'brand' : 'cuisine';
    t.innerHTML = `<thead><tr><th>${gname}</th>${STAGES.map(s => `<th style="${S.ui.activeStage === s[0] ? 'background:#FCD258;color:#000;font-weight:700' : ''}">${s[1].replace(' → ', ' →<br>')}</th>`).join('')}</tr></thead><tbody>${sortedGrp.map(gr => {
      const isRowActive = S.f[rowFilterKey] === gr.k;
      return `<tr data-key="${esc(gr.k)}" style="cursor:pointer;background:${isRowActive ? '#FFFDF2' : ''};outline:${isRowActive ? '2px solid #b38600' : ''}"><td><b>${esc(gr.k)}</b></td>${STAGES.map(([k]) => { const v = avgOf(gr.rows, k); return `<td style="${S.ui.activeStage === k ? 'background:rgba(253,203,60,0.2);font-weight:700' : ''}">${v ? v.toFixed(2) : ''}</td>`; }).join('')}</tr>`;
    }).join('')}</tbody>`;
    // Wired here, not inline: an inline handler built from the name broke on an apostrophe.
    $$('tbody tr[data-key]', t).forEach(tr => {
      tr.onclick = () => { const k = tr.dataset.key; S.f[rowFilterKey] = S.f[rowFilterKey] === k ? 'All' : k; syncFilterUI(); render(); };
    });
  }

  // Kitchens side by side (replaces the order count by location chart).
  kitchenCompareTable('kc-prep', 'prep');
}

function renderRatings() {
  const allRatings = base('ratings').filter(o => !o.cancelled).map(o => ({ ...o, rating: orderRating(o) })).filter(o => o.rating != null);
  let R = allRatings;
  if (S.selBrands.size) R = R.filter(o => S.selBrands.has(o.brand));
  if (S.selLocs.size) R = R.filter(o => S.selLocs.has(o.location));
  if (S.f.star && S.f.star !== 'All') R = R.filter(o => Math.round(o.rating) === +S.f.star);
  const n = R.length, neg = R.filter(o => o.rating <= 3).length, pos = n - neg;
  const rf = S.f.ratingFilter || 'all';

  kpis('kpi-ratings', [
    ['Total Ratings', cnt(n), false, () => { S.f.ratingFilter = 'all'; S.f.star = 'All'; renderRatings(); }, rf === 'all' && (!S.f.star || S.f.star === 'All'), 'Click to show all ratings across all outlets'],
    ['Negative Ratings', cnt(neg), false, () => { S.f.ratingFilter = (rf === 'neg' ? 'all' : 'neg'); S.f.star = 'All'; renderRatings(); }, rf === 'neg', 'Click to filter and drill down into Negative Ratings (≤3★) across brands and locations'],
    ['Positive Ratings', cnt(pos), false, () => { S.f.ratingFilter = (rf === 'pos' ? 'all' : 'pos'); S.f.star = 'All'; renderRatings(); }, rf === 'pos', 'Click to filter and inspect Positive Ratings (4-5★) across brands and locations'],
    ['Negative Ratings %', n ? pc(neg / n, 2) : '–', false, () => { S.f.ratingFilter = (rf === 'neg' ? 'all' : 'neg'); S.f.star = 'All'; renderRatings(); }, rf === 'neg', 'Click to isolate negative feedback rate drivers'],
    ['Polarity rate', n ? pc((pos - neg) / n, 2) : '–', false, () => { S.f.ratingFilter = (rf === 'pos' ? 'all' : 'pos'); S.f.star = 'All'; renderRatings(); }, rf === 'pos', 'Net sentiment: (Positive − Negative) / Total ratings, from −100% (all negative) to +100% (all positive). Click to isolate positive ratings.'],
    ...aggRatingKpis()
  ]);
  renderAggRatings();

  let chartR = R;
  if (rf === 'neg') chartR = R.filter(o => o.rating <= 3);
  else if (rf === 'pos') chartR = R.filter(o => o.rating >= 4);

  const agg = kf => groupBy(chartR, kf).map(g => ({ k: g.k, n: g.rows.length, a: avg(g.rows.map(o => o.rating)) }));
  const rc = (id, rows, color, filterKey) => {
    if (!rows.length) return mk(id, { __empty: true });
    const opts = baseOpts({
      plugins: { legend: { display: true, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 10 } } } },
      scales: { x: { ...gridless, ticks: { autoSkip: false, maxRotation: 55, font: { size: 9 }, callback(v) { return trunc(this.getLabelForValue(v), 12); } } }, y: { display: false, beginAtZero: true }, y1: { display: false, min: 0, max: 5.5 } }
    });
    if (filterKey) addBarClick(opts, r => r.k, filterKey);
    mk(id, {
      type: 'bar',
      data: {
        labels: rows.map(r => r.k),
        datasets: [
          { type: 'bar', label: rf === 'neg' ? 'Negative Ratings (≤3★)' : rf === 'pos' ? 'Positive Ratings (4-5★)' : 'Total Ratings', data: rows.map(r => r.n), backgroundColor: rf === 'neg' ? '#ee2a5c' : color, yAxisID: 'y', order: 2, datalabels: lbl(v => v) },
          { type: 'line', label: S.ui.rmode === 'strict' ? 'Average Rating' : 'Avg Rating (ops estimate)', data: rows.map(r => +r.a.toFixed(1)), borderColor: K, backgroundColor: K, borderWidth: 1.6, pointRadius: 2, cubicInterpolationMode: 'monotone', yAxisID: 'y1', order: 1, datalabels: { display: rows.length < 26, align: 'top', backgroundColor: 'rgba(255,255,255,.85)', borderRadius: 3, padding: 1, font: { size: 10, weight: '600' }, color: K } }
        ]
      },
      options: opts
    });
  };

  const loc = agg(o => o.location).filter(r => r.n >= 1);
  rc('c-rbl', loc.slice().sort((a, b) => b.a - a.a || b.n - a.n).slice(0, 10), Y, 'location');
  rc('c-rwl', loc.slice().sort((a, b) => a.a - b.a || b.n - a.n).slice(0, 12), Y, 'location');

  const bg = agg(o => gk(o, S.ui.rgroup)).filter(r => r.n >= 1);
  const nm = S.ui.rgroup === 'brand' ? 'Brands' : 'Brands (Cuisine Cluster)';
  $('#t-rbb').textContent = (rf === 'neg' ? 'Lowest Impact ' : 'Best ') + nm + ' By Rating';
  $('#t-rwb').textContent = (rf === 'neg' ? 'Most Negative ' : 'Worst ') + nm + ' By Ratings';
  rc('c-rbb', bg.slice().sort((a, b) => b.a - a.a || b.n - a.n).slice(0, 10), Y, S.ui.rgroup === 'brand' ? 'brand' : 'cuisine');
  rc('c-rwb', bg.slice().sort((a, b) => a.a - b.a || b.n - a.n).slice(0, 12), Y, S.ui.rgroup === 'brand' ? 'brand' : 'cuisine');

  rc('c-rall', agg(o => o.location).sort((a, b) => b.n - a.n).slice(0, 26), Y, 'location');

  const dist = [5, 4, 3, 2, 1].map(s => ({ k: String(s), v: chartR.filter(o => Math.round(o.rating) === s).length }));
  donut('c-rdist', dist, { fmt: v => v, colors: [Y, LIGHT, '#ececec', '#ee2a5c', '#1d1d1d'], filterKey: 'star' });

  // search lists
  fillList('#lstBrand', '#srchBrand', uniq(S.orders.map(o => o.brand)).sort(), S.selBrands);
  fillList('#lstLoc', '#srchLoc', uniq(S.orders.map(o => o.location)).sort(), S.selLocs);
}

function fillList(ul, input, values, set) {
  const q = $(input).value.toLowerCase(); const el = $(ul);
  el.innerHTML = values.filter(v => v.toLowerCase().includes(q)).map(v => `<li class="${set.has(v) ? 'on' : ''}" title="${esc(v)}">${esc(v)}</li>`).join('');
  $$('li', el).forEach(li => li.onclick = () => {
    const v = li.textContent;
    set.has(v) ? set.delete(v) : set.add(v);
    renderRatings();
  });
}

// ================= BRAND RATINGS BY AGGREGATOR =================
// Real store ratings from each aggregator's partner portal (GrubCENTER sends
// none). Shared server-side in brand_ratings.json via /api/brand-ratings;
// logic shared with the server lives in public/ratings.js (FHRatings).
// These are lifetime store ratings, so the date filter does not apply; the
// brand filters and the Branch filter do.
S.brandRatings = null;
let aggLoading = null;
function loadBrandRatings(force) {
  if (S.brandRatings && !force) return Promise.resolve(S.brandRatings);
  if (aggLoading && !force) return aggLoading;
  aggLoading = fetch('/api/brand-ratings', { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : FHRatings.empty()))
    .catch(() => FHRatings.empty())
    .then(d => { S.brandRatings = d; aggLoading = null; return d; });
  return aggLoading;
}
const aggChName = ch => (ch === 'Keeta 2.0' ? 'Keeta' : ch);
function aggRowFilter() {
  const loc = S.f.location || 'All';
  return r => (!S.selBrands.size || S.selBrands.has(r.brand))
    && eq(r.brand, S.f.brand || 'All')
    && (loc === 'All' || (Array.isArray(loc) ? loc.includes(r.location) : r.location === loc))
    && (!S.selLocs.size || !r.location || S.selLocs.has(r.location));
}
function aggMatrix() { return FHRatings.matrix(S.brandRatings, aggRowFilter()); }
const fmtDay = ms => (ms ? new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Dubai' }) : '');

function renderAggRatings() {
  const el = $('#agg-ratings');
  if (!el) return;
  if (!S.brandRatings) { el.innerHTML = '<tbody><tr><td class="agg-empty">Loading ratings…</td></tr></tbody>'; loadBrandRatings().then(() => { if (S.page === 'ratings') renderRatings(); }); return; }
  const { rows, totals } = aggMatrix();
  const chs = FHRatings.CHANNELS;
  const last = FHRatings.lastCapture(S.brandRatings);
  $('#aggRatingsNote').textContent = last ? `· store ratings from partner portals, last updated ${fmtDay(last)}` : '';
  if (!rows.length) {
    el.innerHTML = `<tbody><tr><td class="agg-empty">${last ? 'No ratings match the current brand or branch filter.' : 'No aggregator ratings yet. Click <b>Update ratings</b> to capture them from a partner portal or enter them by hand.'}</td></tr></tbody>`;
    return;
  }
  const cell = (x, brand, ch) => x
    ? `<td class="agg-cell ${FHRatings.band(x.rating)}" data-b="${esc(brand)}" data-c="${esc(ch)}" title="${esc(brand)} on ${esc(aggChName(ch))}: click for details"><span class="r">${x.rating.toFixed(2)}★</span><span class="c">${x.count ? cnt(x.count) + ' ratings' : '&nbsp;'}</span></td>`
    : '<td>–</td>';
  el.innerHTML = `<thead><tr><th>Brand</th>${chs.map(c => `<th>${esc(aggChName(c))}</th>`).join('')}<th>All aggregators</th></tr></thead>
    <tbody>${rows.map(r => `<tr><td>${esc(r.brand)}</td>${chs.map(c => cell(r.per[c], r.brand, c)).join('')}${r.overall ? `<td class="${FHRatings.band(r.overall.rating)}"><span class="r">${r.overall.rating.toFixed(2)}★</span><span class="c">${r.overall.count ? cnt(r.overall.count) + ' ratings' : '&nbsp;'}</span></td>` : '<td>–</td>'}</tr>`).join('')}</tbody>
    <tfoot><tr><td>Average · captured</td>${chs.map(c => { const t = totals[c]; return t.avg ? `<td>${t.avg.rating.toFixed(2)}★<span class="c${t.stale ? ' stale' : ''}">${fmtDay(t.capturedAt)}${t.stale ? ' · stale' : ''}</span></td>` : '<td>–</td>'; }).join('')}<td></td></tr></tfoot>`;
  $$('td.agg-cell', el).forEach(td => { td.onclick = () => openAggCellModal(td.dataset.b, td.dataset.c); });
}

// KPI tiles for the Ratings page (the "Aggregator ratings" cluster).
function aggRatingKpis() {
  const notYet = ['Lowest Aggregator Rating', '–<div class="muted small" style="font-size:11px;font-weight:500;margin-top:2px">Not imported yet · click to add</div>', false, () => openAggUpdateModal(), false, 'No aggregator ratings imported yet. Capture them from the Talabat, Deliveroo, Careem, Keeta or Noon partner portal. Click to add them.'];
  if (!S.brandRatings) return [notYet, ['Listings Below 4.0★', '–', false, () => openAggUpdateModal(), false, 'Appears once aggregator ratings are imported.']];
  const { rows } = aggMatrix();
  // Per store listing (brand x kitchen x aggregator), not the brand's blended
  // cell: a weak Jaddaf store (3.6 on 50 ratings) was hidden inside a green
  // brand average carried by its Motor City store.
  const cells = rows.flatMap(r => FHRatings.CHANNELS.filter(c => r.per[c]).flatMap(c => (r.per[c].rows || []).map(x => ({ brand: r.brand, ch: c, location: x.location, store: x.store, rating: x.rating, count: x.count }))));
  const scroll = () => { const p = $('.agg-panel'); if (p) p.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  if (!cells.length) return [notYet, ['Listings Below 4.0★', '–', false, () => openAggUpdateModal(), false, 'Appears once aggregator ratings are imported.']];
  const low = cells.reduce((a, b) => (b.rating < a.rating ? b : a));
  const below = cells.filter(c => c.rating < 4);
  const tied = cells.filter(c => c.rating === low.rating).length;
  return [
    ['Lowest Aggregator Rating', `${low.rating.toFixed(2)}★<div class="muted small" style="font-size:11px;font-weight:500;margin-top:2px">${esc(low.brand)}${low.location ? ' (' + esc(low.location) + ')' : ''} · ${esc(aggChName(low.ch))}${tied > 1 ? ` · ${tied} stores at ${low.rating.toFixed(2)}★` : ''}</div>`, false, () => openAggCellModal(low.brand, low.ch), false, 'Lowest rating of any single store (brand, kitchen and aggregator) from the partner portals. Click for details.'],
    ['Listings Below 4.0★', cnt(below.length), false, scroll, false, `Store listings (brand, kitchen and aggregator) rated under 4.0, out of ${cells.length}. Click to see the full table.`]
  ];
}

function openAggCellModal(brand, ch) {
  const { rows } = aggMatrix();
  const r = rows.find(x => x.brand === brand);
  const x = r && r.per[ch];
  if (!x) return;
  const cap = S.brandRatings.byChannel[ch].capturedAt;
  const stars = [5, 4, 3, 2, 1].map(s => ({ s, n: x.rows.reduce((a, row) => a + ((row.stars && row.stars[s]) || 0), 0) }));
  const starTot = stars.reduce((a, b) => a + b.n, 0);
  const hist = (S.brandRatings.history || []).filter(h => h.brand === brand && h.channel === ch).slice(-12);
  $('#kpiModalBody').innerHTML = `<div class="a-ratecard"><table>
      <thead><tr><th>Store (portal name)</th><th>Branch</th><th style="text-align:right">Rating</th><th style="text-align:right">Ratings</th></tr></thead>
      <tbody>${x.rows.map(row => `<tr><td>${esc(row.store || row.brand)}</td><td>${esc(row.location || '–')}</td><td style="text-align:right">${row.rating.toFixed(2)}★</td><td style="text-align:right">${row.count == null ? '–' : cnt(row.count)}</td></tr>`).join('')}</tbody>
    </table></div>
    ${starTot ? `<h4 style="margin:14px 0 6px">Star breakdown</h4><div class="a-ratecard"><table><tbody>${stars.map(t => `<tr><td>${t.s}★</td><td style="text-align:right">${cnt(t.n)}</td><td style="text-align:right">${pc(t.n / starTot, 1)}</td></tr>`).join('')}</tbody></table></div>` : ''}
    ${hist.length > 1 ? `<h4 style="margin:14px 0 6px">Previous captures</h4><div class="a-ratecard"><table><tbody>${hist.map(h => `<tr><td>${esc(h.date)}</td><td>${esc(h.location || '')}</td><td style="text-align:right">${h.rating.toFixed(2)}★</td><td style="text-align:right">${h.count == null ? '–' : cnt(h.count)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
  openKpiModal(`${brand} on ${aggChName(ch)}: ${x.rating.toFixed(2)}★`, `Store rating from the ${aggChName(ch)} partner portal, captured ${fmtDay(cap)}.`);
}

function downloadAggCsv() {
  const { rows } = aggMatrix();
  const out = [];
  rows.forEach(r => FHRatings.CHANNELS.forEach(c => (r.per[c] ? r.per[c].rows : []).forEach(row => out.push({
    Brand: r.brand, Aggregator: aggChName(c), Branch: row.location || '', 'Portal store name': row.store || '',
    Rating: row.rating, Ratings: row.count == null ? '' : row.count, Captured: fmtDubaiTs(S.brandRatings.byChannel[c].capturedAt)
  }))));
  downloadCSV(`brand_ratings_by_aggregator_${new Date().toISOString().slice(0, 10)}.csv`, ['Brand', 'Aggregator', 'Branch', 'Portal store name', 'Rating', 'Ratings', 'Captured'], out);
}

// ---- Update ratings: capture paste, CSV paste, or manual edit ----
// Rows are edited in one table, then saved for one aggregator at a time.
const aggForm = { channel: 'Talabat', capturedAt: null, rows: [] };
function aggBrandList() {
  return uniq(S.orders.map(o => o.brand).concat(Object.values((S.brandRatings && S.brandRatings.aliases) || {}))).filter(Boolean).sort();
}
// Accepts the bookmarklet JSON, or CSV/TSV lines: store, rating[, count].
function parseAggPaste(text) {
  const t = text.trim();
  if (!t) return null;
  if (t[0] === '{' || t[0] === '[') {
    const j = JSON.parse(t);
    const obj = Array.isArray(j) ? { rows: j } : j;
    return { channel: obj.channel, capturedAt: obj.capturedAt, rows: (obj.rows || []).map(r => ({ store: r.store || r.brand || r.name, location: r.location || null, rating: +r.rating, count: r.count == null || r.count === '' ? null : Math.round(+r.count), stars: r.stars || null })) };
  }
  // One delimiter per line (tab, then semicolon, then comma) so a count like
  // "1,204" in a tab-separated copy stays whole; quoted fields keep commas.
  const splitLine = l => {
    const d = l.includes('\t') ? '\t' : l.includes(';') ? ';' : ',';
    const out = []; let cur = '', q = false;
    for (const ch of l) {
      if (ch === '"') q = !q;
      else if (ch === d && !q) { out.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };
  const rows = t.split(/\r?\n/).map(splitLine).filter(c => c.length >= 2 && c[0] && isFinite(parseFloat(c[1])));
  return { rows: rows.map(c => ({ store: c[0], rating: parseFloat(c[1]), count: c[2] && isFinite(parseInt(c[2].replace(/[^\d]/g, ''), 10)) ? parseInt(c[2].replace(/[^\d]/g, ''), 10) : null })) };
}
function aggFormFromSaved(ch) {
  const c = S.brandRatings && S.brandRatings.byChannel[ch];
  aggForm.channel = ch;
  aggForm.capturedAt = null;
  aggForm.rows = c ? c.rows.map(r => ({ store: r.store || r.brand, brand: r.brand, location: r.location, rating: r.rating, count: r.count, stars: r.stars, mapped: false })) : [];
}
function openAggUpdateModal() {
  loadBrandRatings().then(() => {
    aggFormFromSaved(aggForm.channel);
    renderAggUpdateBody();
    openKpiModal('Update aggregator ratings', 'Capture from a signed-in partner portal with the bookmarklet, paste CSV, or type ratings in. Saved for everyone who uses the dashboard.');
  });
}
function renderAggUpdateBody(msg) {
  const body = $('#kpiModalBody');
  const brands = aggBrandList();
  const aliases = (S.brandRatings && S.brandRatings.aliases) || {};
  aggForm.rows.forEach(r => {
    if (!r.brand || r.mapped === 'auto') { const m = FHRatings.matchStore(r.store, brands, aliases); if (!r.brand && m.brand) { r.brand = m.brand; r.mapped = 'auto'; } if (!r.location && m.location) r.location = m.location; }
  });
  body.innerHTML = `<div class="agg-form">
    <div>1. Drag <a class="agg-bm" id="aggBookmarklet" href="#" title="Drag me to your bookmarks bar">⭐ FoodHive ratings</a> to your bookmarks bar. Open the ratings page of a partner portal you are signed in to, click the bookmark, then come back and paste below.</div>
    <div>2. Paste the capture, or CSV lines like <code>Alfredo Pasta - Motor City, 4.3, 1250</code> (store, rating, ratings count):
      <textarea id="aggPaste" placeholder='{"channel":"Talabat","rows":[...]}  or  store, rating, count'></textarea>
      <button class="btn-dark" id="aggParse" style="margin-top:4px;padding:4px 10px;font-size:11px">Read pasted data</button></div>
    <div>3. Check the rows, then save. <label>Aggregator <select id="aggCh">${FHRatings.CHANNELS.map(c => `<option${c === aggForm.channel ? ' selected' : ''} value="${esc(c)}">${esc(aggChName(c))}</option>`).join('')}</select></label>
      <span class="muted small">Saving replaces this aggregator's saved rows.</span></div>
    ${msg ? `<div class="${msg.err ? 'agg-err' : ''}">${esc(msg.text)}</div>` : ''}
    <table><thead><tr><th>Portal store name</th><th>Brand</th><th>Branch</th><th>Rating</th><th>Ratings</th><th></th></tr></thead><tbody>
      ${aggForm.rows.map((r, i) => `<tr class="${r.brand ? '' : 'unmatched'}" data-i="${i}">
        <td><input data-f="store" value="${esc(r.store || '')}" style="width:150px"></td>
        <td><select data-f="brand"><option value="">Pick brand…</option>${brands.map(b => `<option${b === r.brand ? ' selected' : ''}>${esc(b)}</option>`).join('')}</select></td>
        <td><select data-f="location"><option value="">–</option>${FHRatings.LOCATIONS.map(l => `<option${l === r.location ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></td>
        <td><input data-f="rating" type="number" min="1" max="5" step="0.01" value="${r.rating == null || isNaN(r.rating) ? '' : r.rating}"></td>
        <td><input data-f="count" type="number" min="0" step="1" value="${r.count == null ? '' : r.count}"></td>
        <td><button class="btn-dark" data-del="${i}" style="padding:2px 6px;font-size:10px" title="Remove row">✕</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted">No rows yet for this aggregator.</td></tr>'}
    </tbody></table>
    <div class="row" style="gap:6px"><button class="btn-dark" id="aggAddRow" style="padding:4px 10px;font-size:11px">+ Add row</button>
      <button class="btn-yellow" id="aggSave" style="padding:4px 14px;font-size:12px">Save ${esc(aggChName(aggForm.channel))} ratings</button></div>
  </div>`;
  fetch('ratings-capture.js', { cache: 'no-store' }).then(r => r.text()).then(src => { const a = $('#aggBookmarklet'); if (a) a.href = 'javascript:' + encodeURIComponent(src.replace(/\/\*[\s\S]*?\*\//g, '').trim()); }).catch(() => {});
  $('#aggBookmarklet').onclick = e => { e.preventDefault(); };
  $('#aggCh').onchange = e => { aggFormFromSaved(e.target.value); renderAggUpdateBody(); };
  $('#aggParse').onclick = () => {
    try {
      const p = parseAggPaste($('#aggPaste').value);
      if (!p || !p.rows.length) return renderAggUpdateBody({ err: true, text: 'Nothing to read. Paste the bookmarklet capture or CSV lines.' });
      if (p.channel && FHRatings.CHANNELS.includes(p.channel)) aggForm.channel = p.channel;
      aggForm.capturedAt = p.capturedAt || null;
      aggForm.rows = p.rows.map(r => ({ ...r, brand: null, mapped: false }));
      const unmatched = aggForm.rows.filter(r => !FHRatings.matchStore(r.store, brands, aliases).brand).length;
      renderAggUpdateBody({ text: `Read ${aggForm.rows.length} rows for ${aggChName(aggForm.channel)}.${unmatched ? ` Pick the brand for the ${unmatched} highlighted row${unmatched > 1 ? 's' : ''}.` : ''}` });
    } catch (e) { renderAggUpdateBody({ err: true, text: 'Could not read that: ' + e.message }); }
  };
  $$('tbody tr[data-i]', body).forEach(tr => {
    const r = aggForm.rows[+tr.dataset.i];
    $$('[data-f]', tr).forEach(inp => {
      inp.onchange = () => {
        const f = inp.dataset.f, v = inp.value;
        if (f === 'rating') r.rating = v === '' ? null : +v;
        else if (f === 'count') r.count = v === '' ? null : Math.round(+v);
        else if (f === 'brand') { r.brand = v || null; r.mapped = 'user'; tr.classList.toggle('unmatched', !v); }
        else r[f] = v || null;
      };
    });
  });
  $$('[data-del]', body).forEach(b => { b.onclick = () => { aggForm.rows.splice(+b.dataset.del, 1); renderAggUpdateBody(); }; });
  $('#aggAddRow').onclick = () => { aggForm.rows.push({ store: '', brand: null, location: null, rating: null, count: null, mapped: 'user' }); renderAggUpdateBody(); };
  $('#aggSave').onclick = saveAggForm;
}
async function saveAggForm() {
  const rows = aggForm.rows.filter(r => r.brand || r.store || r.rating != null);
  const bad = rows.find(r => !r.brand);
  if (bad) return renderAggUpdateBody({ err: true, text: `Pick a brand for "${bad.store || 'the new row'}" or remove it.` });
  const aliases = {};
  rows.forEach(r => { if (r.mapped === 'user' && r.store && FHRatings.norm(r.store) !== FHRatings.norm(r.brand)) aliases[FHRatings.splitLocation(r.store).name] = r.brand; });
  const payload = { channel: aggForm.channel, capturedAt: aggForm.capturedAt || Date.now(), aliases, rows: rows.map(r => ({ brand: r.brand, location: r.location || null, store: r.store || null, rating: r.rating, count: r.count, stars: r.stars || null })) };
  const err = FHRatings.validate(payload);
  if (err) return renderAggUpdateBody({ err: true, text: err });
  $('#aggSave').disabled = true;
  try {
    const res = await fetch('/api/brand-ratings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.ok) throw new Error(j.error || `HTTP ${res.status}`);
    S.brandRatings = j.doc;
    aggFormFromSaved(aggForm.channel);
    renderAggUpdateBody({ text: `Saved ${payload.rows.length} ${aggChName(payload.channel)} ratings.` });
    if (S.page === 'ratings') renderRatings();
  } catch (e) {
    renderAggUpdateBody({ err: true, text: 'Save failed: ' + e.message });
  }
}
if ($('#aggUpdateBtn')) $('#aggUpdateBtn').onclick = openAggUpdateModal;
if ($('#aggCsvBtn')) $('#aggCsvBtn').onclick = downloadAggCsv;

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
  const firstOff = new Map();
  S.items.forEach(x => { const k = [x.item, x.brand, x.location].join('|'); if (!firstOff.has(k) || x.at < firstOff.get(k)) firstOff.set(k, x.at); });
  return S.items.filter(x => (x.source === NZ.SNAPSHOT_SOURCE ? !!(keys && keys.has(NZ.itemEventKey(x))) : x.source === 'Atlas' && !!atlasDay && dkey(x.at) === atlasDay)
    && eq(x.brand, S.f.brand) && eq(x.location, kitchen))
    .map(x => ({ ...x, since: x.source === 'Atlas' ? firstOff.get([x.item, x.brand, x.location].join('|')) : x.at }))
    .sort((a, b) => a.since - b.since);
}
function openItemsNowModal() {
  const L = itemsOffNow() || [];
  const now = Date.now();
  const dur = ms => { const h = Math.floor(ms / 3600e3); return h >= 48 ? `${Math.floor(h / 24)} days` : h >= 1 ? `${h} h` : `${Math.max(1, Math.round(ms / 60e3))} min`; };
  const when = t => new Date(t + 4 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
  const body = $('#kpiModalBody');
  if (body) body.innerHTML = L.length ? `<div class="tbl-wrap"><table class="fe-table"><thead><tr><th>Item</th><th>Brand</th><th>Kitchen</th><th>Off since</th><th class="num">Off for</th></tr></thead><tbody>${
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

  const isBrandActive = !!(topB && f.brand === topB.k);
  const isLocActive = !!(topL && f.location === topL.k);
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
    ['86 per 100 Orders', ordersInScope ? (n / ordersInScope * 100).toFixed(2) : '0', false, null, false, '86 events per 100 orders in the same date range, brand and kitchen: stock-outs relative to how busy the kitchen was.'],
    ['Brand with Most 86 Items', topB ? `${esc(topB.k)} · ${cnt(topB.rows.length)}` : '–', true, () => {
      if (!topB) return;
      S.f.brand = (S.f.brand === topB.k ? 'All' : topB.k);
      syncFilterUI();
      render();
    }, isBrandActive, topB ? (isBrandActive ? `Currently showing Brand "${topB.k}" (click to reset)` : `Click to filter 86ed items for Brand "${topB.k}"`) : ''],
    ['Location with Most 86 Items', topL ? `${esc(topL.k)} · ${cnt(topL.rows.length)}` : '–', true, () => {
      if (!topL) return;
      setKitchen(S.f.location === topL.k ? 'All' : topL.k);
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

  const allTimeItems = S.items.filter(x => eq(x.brand, f.brand) && eq(x.location, f.location) && (f.item === 'All' || x.item === f.item) && (f.source === 'All' || x.source === f.source) && (f.type === 'All' || x.type === f.type));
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
      x: { ...gridless, ticks: { maxTicksLimit: 25, font: { size: 10 } } },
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
    ['Avg Items per Order', orderCount ? (totalQty / orderCount).toFixed(2) : '0', false, () => { openItemSalesDrillModal(); }, false, 'Total items sold ÷ distinct orders containing at least one sold item. Click to view the daily breakdown.', 'drill']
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
      x: { ...gridless, ticks: { maxTicksLimit: 25, font: { size: 10 } } },
      y: { beginAtZero: true, ticks: { callback: cnt, maxTicksLimit: 5 }, grid: { color: '#eee' } }
    }
  });
  mk('c-isoldtrend', tr.length ? {
    type: 'bar',
    data: { labels: tr.map(r => r.k.slice(5)), datasets: [{ label: 'Items Sold', data: tr.map(r => r.v), backgroundColor: trColors, datalabels: tr.length > 25 ? { display: false } : lbl(cnt) }] },
    options: trendOpts
  } : { __empty: true });
}

// ================= PAGE 6: DELAYED =================
const EST_DEFAULT = 15, DELAY_LIMIT = 10;
function renderDelayed() {
  // Delay can only be judged on orders with a prep time, so the base is
  // "Orders with Prep Time" (not Total Orders, which counts every order);
  // Prep Coverage % shows how many orders that is.
  const liveOrders = base('delayed').filter(o => !o.cancelled);
  const allOrders = liveOrders.map(o => {
    const p = prepOf(o); const est = o.estPrep != null ? o.estPrep : EST_DEFAULT; return { o, p, est, delay: p == null ? null : p - est };
  }).filter(x => x.p != null);
  const delayed = allOrders.filter(x => x.delay > DELAY_LIMIT);
  const isOnlyDelayed = !!S.f.onlyDelayed;

  kpis('kpi-delayed', [
    ['Orders with Prep Time', cnt(allOrders.length), false, () => {
      S.f.onlyDelayed = false;
      renderDelayed();
    }, !isOnlyDelayed, 'Orders (not cancelled) with a prep time, the base of Delayed %. Click to show all of them in delay analytics'],
    ['Prep Coverage %', liveOrders.length ? pc(allOrders.length / liveOrders.length, 1) : '–', false, null, false, `Orders with a prep time ÷ all ${cnt(liveOrders.length)} orders not cancelled. Orders never marked prepared (common at Jaddaf) cannot be judged for delay.`],
    ['Delayed Orders', cnt(delayed.length), false, () => {
      S.f.onlyDelayed = !S.f.onlyDelayed;
      renderDelayed();
      const el = document.getElementById('delayTable');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, isOnlyDelayed, 'Click to filter dashboard to only delayed orders (>10 min delay) and highlight bottlenecks'],
    ['Delayed %', allOrders.length ? pc(delayed.length / allOrders.length, 2) : '–', false, () => {
      S.f.onlyDelayed = !S.f.onlyDelayed;
      renderDelayed();
    }, isOnlyDelayed, 'Share of orders delayed more than 10 minutes past their estimated prep time. Click to toggle the delayed-only view.'],
    ['Avg Delay (min)', delayed.length ? (sum(delayed, x => x.delay - DELAY_LIMIT) / delayed.length).toFixed(1) : '–', false, null, false, 'For delayed orders: average minutes beyond the 10-minute allowance over the estimated prep time (15 min when the platform sends none). Motor City prep is Started → Prepared; Jaddaf (UrbanPiper) has no Started time, so its prep is Accepted → Ready and includes queue time.']
  ]);

  const O = isOnlyDelayed ? delayed : allOrders;

  const dcombo = (id, kf, lim, filterKey) => {
    const rows = groupBy(O, x => kf(x.o)).map(g => ({ k: g.k, c: g.rows.length, d: g.rows.filter(x => x.delay > DELAY_LIMIT).length })).sort((a, b) => (isOnlyDelayed ? b.d - a.d : b.c - a.c)).slice(0, lim);
    if (!rows.length) return mk(id, { __empty: true });
    const opts = baseOpts({
      plugins: { legend: { display: true, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 10 } } } },
      // grace: the tallest bar otherwise reaches the very top of the plot
      // area, so its value label is painted above it into the legend row
      // (the "768" / ">10 Min %" overlap). 10% headroom keeps the label
      // inside the plot.
      scales: { x: { ...gridless, ticks: { autoSkip: false, maxRotation: 0, font: { size: 10 }, callback(v) { return trunc(this.getLabelForValue(v), 11); } } }, y: { display: false, beginAtZero: true, grace: '10%' }, y1: { display: false, beginAtZero: true, grace: '10%' } }
    });
    if (filterKey) addBarClick(opts, r => r.k, filterKey);
    mk(id, {
      type: 'bar',
      data: {
        labels: rows.map(r => r.k),
        datasets: [
          { type: 'bar', label: isOnlyDelayed ? 'Delayed Orders' : 'Completed Orders', data: rows.map(r => r.c), backgroundColor: isOnlyDelayed ? '#ee2a5c' : Y, yAxisID: 'y', order: 3, datalabels: lbl(v => v) },
          { type: 'bar', label: 'Delayed >10 Minutes', data: rows.map(r => r.d), backgroundColor: GREY, yAxisID: 'y', order: 2, datalabels: lbl(v => v) },
          // Straight segments: a curve between separate brands bulged into a
          // false hump next to a single delayed brand.
          { type: 'line', label: '>10 Minutes %', data: rows.map(r => r.c ? r.d / r.c * 100 : 0), borderColor: K, backgroundColor: K, borderWidth: 1.6, pointRadius: 2, tension: 0, yAxisID: 'y1', order: 1, datalabels: { display: rows.length < 20, align: 'top', backgroundColor: 'rgba(255,255,255,.85)', borderRadius: 3, padding: 1, font: { size: 10, weight: '600' }, color: K, formatter: v => v.toFixed(0) + '%' } }
        ]
      },
      options: opts
    });
  };
  dcombo('c-dbrand', o => gk(o, S.ui.dgroup), 8, S.ui.dgroup === 'brand' ? 'brand' : 'cuisine');
  dcombo('c-dloc', o => o.location, 14, 'location');

  const pv = groupBy(O, x => gk(x.o, S.ui.dgroup)).map(g => ({ k: g.k, a: avg(g.rows.map(x => x.p)), e: avg(g.rows.map(x => x.est)), n: g.rows.length })).sort((a, b) => b.a - a.a).slice(0, 8);
  const curDPrep = S.f[S.ui.dgroup === 'brand' ? 'brand' : 'cuisine'];
  const dprepOpts = baseOpts({
    plugins: { legend: { display: true, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 10 } } } },
    scales: { x: { ...gridless, ticks: { autoSkip: false, font: { size: 10 }, callback(v) { return trunc(this.getLabelForValue(v), 11); } } }, y: { display: false, beginAtZero: true } }
  });
  addBarClick(dprepOpts, r => r.k, S.ui.dgroup === 'brand' ? 'brand' : 'cuisine');
  if (!pv.length) mk('c-dprep', { __empty: true });
  else mk('c-dprep', {
    type: 'bar',
    data: {
      labels: pv.map(r => r.k),
      datasets: [
        { label: 'Brand Preparation Time', data: pv.map(r => +r.a.toFixed(1)), backgroundColor: pv.map(r => curDPrep !== 'All' ? (String(r.k) === String(curDPrep) ? '#1d1d1d' : '#dedede') : GREY), datalabels: lbl(v => v.toFixed(1)) },
        { label: 'Brand Estimated Time', data: pv.map(r => +r.e.toFixed(1)), backgroundColor: pv.map(r => curDPrep !== 'All' ? (String(r.k) === String(curDPrep) ? '#FCD258' : '#FEEBB4') : Y), datalabels: lbl(v => v.toFixed(1)) }
      ]
    },
    options: dprepOpts
  });

  // ranked delay table
  const rk = groupBy(O.filter(x => x.delay != null), x => `${gk(x.o, S.ui.dgroup)}|${x.o.location}`).map(g => ({
    name: S.ui.dgroup === 'brand' ? `${g.rows[0].o.brand}, ${g.rows[0].o.location}` : g.rows[0].o.cuisine + ', ' + g.rows[0].o.location,
    targetKey: S.ui.dgroup === 'brand' ? g.rows[0].o.brand : g.rows[0].o.cuisine,
    // Same definition as the Avg Delay tile: minutes past the allowance,
    // over the delayed orders only (0 when none was delayed).
    d: (() => { const dl = g.rows.filter(x => x.delay > DELAY_LIMIT); return dl.length ? avg(dl.map(x => x.delay - DELAY_LIMIT)) : 0; })(),
    late: g.rows.filter(x => x.delay > DELAY_LIMIT).length,
    count: g.rows.length
  })).sort((a, b) => b.d - a.d);
  // Heat scale: only POSITIVE delays are bad. The previous denominator was
  // rk[0].d (the largest average) with no floor, so when every outlet beat
  // its estimate the max was negative, every r.d/mx ratio came out >= 1 and
  // the whole table was painted the darkest red -- the "worst" colour for
  // the best outcomes. Clamp the denominator to >= 1 and give early outlets
  // a green tint instead.
  const maxPositive = rk.reduce((m, r) => Math.max(m, r.d), 1);
  const thPrefix = isOnlyDelayed ? '🚨 Delayed Outlets (>10m)' : (S.ui.dgroup === 'brand' ? 'Brand' : 'Cuisine');
  const curTargetKey = S.f[S.ui.dgroup === 'brand' ? 'brand' : 'cuisine'];
  const filterField = S.ui.dgroup === 'brand' ? 'brand' : 'cuisine';
  $('#delayTable').innerHTML = `<thead><tr><th style="text-align:left">${thPrefix}</th><th>Orders</th><th>Delayed</th><th>Avg Delay (min)</th></tr></thead><tbody>${rk.map((r, i) => {
    const t = r.d <= 0 ? 0 : Math.min(1, r.d / maxPositive);
    const heat = r.d <= 0 ? '#eef7ee' : `hsl(4,85%,${Math.max(40, 94 - t * 40)}%)`;
    const isRowActive = curTargetKey === r.targetKey;
    // No delayed order: no average delay ("–"), not 0.00.
    return `<tr data-key="${esc(r.targetKey)}" style="cursor:pointer;background:${isRowActive ? '#FFFDF2' : (i % 2 ? '#111' : '#fff')};color:${isRowActive ? '#000' : (i % 2 ? '#fff' : '#111')};outline:${isRowActive ? '2px solid #b38600' : 'none'}"><td>${isRowActive ? '✓ ' : ''}${esc(r.name)}</td><td>${r.count}</td><td>${r.late}</td><td style="background:${r.late ? heat : '#f4f6f6'};color:#111;font-weight:700">${r.late ? r.d.toFixed(2) : '–'}</td></tr>`;
  }).join('')}</tbody>`;
  // Clicks are wired here: the inline handler built JS from the brand name and
  // broke on an apostrophe (D'leon Burger).
  $$('#delayTable tbody tr[data-key]').forEach(tr => {
    tr.onclick = () => { const k = tr.dataset.key; S.f[filterField] = S.f[filterField] === k ? 'All' : k; syncFilterUI(); render(); };
  });
}

// ================= PAGE 7: COMMISSION =================
// Shared by renderCommission() and the "Blended Commission %" drill-down
// modal, so the two can never drift apart -- both read FHCommission's
// contracted per-channel rates through this one place.
// Aggregator costs the signed contracts charge (public/commission.js): per
// order commission + Keeta delivery subsidy + Careem marketing commitment, and
// fixed monthly fees (Deliveroo platform fee, Talabat subscription) for the
// dates, kitchens and channels. Every profit figure uses this (one profit
// everywhere). Fixed fees cannot be split by brand: none under a brand filter.
const pcAll = v => !v || v === 'All' || (Array.isArray(v) && !v.length);
const pcList = v => (pcAll(v) ? null : [].concat(v));
// Aggregator and payment costs for profit, the one place every page takes
// them from. Parts (each ex-VAT; they add up to total):
//  - commission, subsidy, marketing: the signed contracts, every order;
//  - above: where a bank settlement covers the order (Motor City; Finance
//    workbooks), what the platform actually kept less the contract parts:
//    marketing (Talabat CPC / Super Saver / Pro), ads, adjustments. Days after
//    the last settlement use the platform's last three runs (bankEst);
//  - card: acquiring fee on own-channel card sales (1.62%, Rates sheet);
//  - adjust: one-off deductions between runs (Talabat registration fees);
//  - fixed: monthly fees not already netted from a settlement.
// Without the workbooks it is the contract model alone, as before.
// Platform tax invoices from the mailbox (FHBooks.mailCharges, document
// agg_mailbox.json): a platform's month is spread over that month's orders by
// customer-paid value across both kitchens and every brand, so a filter, a
// kitchen or part of a month takes its share. Cached per save and order count.
const MAILC = { key: '', charges: {}, base: {} };
const mailPaid = o => (o.receiptTotal || 0) - (o.discount || 0);
function mailChargeInfo() {
  const doc = fbDoc('mail');
  const key = [(FB.docs.mail && FB.docs.mail.savedAt) || 0, S.orders.length].join('|');
  if (MAILC.key !== key) Object.assign(MAILC, FHPnlFigures.mailIndex(doc, S.orders, dkey), { key });
  return MAILC;
}
// This order's share of its platform's invoiced month, or null.
function mailShare(o) {
  return FHPnlFigures.mailShareOf(mailChargeInfo(), o, dkey);
}
// Page context for the shared profit figures (public/pnl-figures.js).
function pcCtx() {
  return { settlements: fbDoc('settlements'), rates: fbDoc('rates'), mail: mailChargeInfo(), portal: fbDoc('portal'), dkey, filters: S.f, today: feToday() };
}
function platformCosts(orders, from, to, opts = {}) {
  return FHPnlFigures.platformCosts(orders, from, to, opts, pcCtx());
}
const pcRange = () => [S.f.from, S.f.to];
// Platform cost rate per channel for Targets & Growth: what each platform
// actually cost (platformCosts: invoices, bank settlements, contracts, fees)
// ÷ its Net Sales over the 30 days to `latest`. A channel with fewer than 20
// orders there keeps its contract rate. Cached per day and data version.
const GROWTH_RATES = {};
function growthCostRates(latest, channels) {
  const from = FHGrowth.addDaysKey(latest, -29);
  const key = [latest, S.orders.length, FE.ver, (FB.docs.mail && FB.docs.mail.savedAt) || 0, (FB.docs.settlements && FB.docs.settlements.savedAt) || 0].join('|');
  if (GROWTH_RATES.key !== key) {
    const A = S.orders.filter(o => { const d = dkey(o.receivedAt); return d >= from && d <= latest; });
    const pcs = platformCosts(A, from, latest);
    const net = {}, n = {};
    A.filter(o => !o.cancelled).forEach(o => { net[o.channel] = (net[o.channel] || 0) + (o.netSales || 0); n[o.channel] = (n[o.channel] || 0) + 1; });
    const out = {};
    Object.keys(pcs.byCh || {}).forEach(ch => {
      const c = pcs.byCh[ch];
      const total = c.commission + c.subsidy + c.marketing + (c.cancel || 0) + (c.above || 0) + (c.aboveEst || 0) + (c.card || 0) + (c.adjust || 0) + (c.fixed || 0);
      if ((n[ch] || 0) >= 20 && net[ch] > 0) out[ch] = total / net[ch];
    });
    GROWTH_RATES.key = key; GROWTH_RATES.val = out;
  }
  const asOfMs = Date.parse(latest + 'T23:59:59+04:00');
  return Object.fromEntries((channels || []).map(ch => [ch, GROWTH_RATES.val[ch] != null ? GROWTH_RATES.val[ch] : FHCommission.rateForChannel(ch, asOfMs)]));
}
function commissionChannelAgg() {
  const A = base('commission'), O = A.filter(o => !o.cancelled);
  const net = sum(O, o => o.netSales);
  const gross = sum(O, o => o.receiptTotal);
  const pcs = platformCosts(A, ...pcRange());
  const groups = new Map(groupBy(O, o => o.channel).map(g => [g.k, g.rows]));
  Object.keys(pcs.byCh).forEach(k => { if (!groups.has(k)) groups.set(k, []); });
  const chanAgg = [...groups.entries()].map(([k, rows]) => {
    const cNet = sum(rows, o => o.netSales), c = pcs.byCh[k] || { commission: 0, subsidy: 0, marketing: 0, cancel: 0, above: 0, card: 0, adjust: 0, fixed: 0, bankActual: 0, bankEst: 0, contractOfBank: 0 };
    const total = c.commission + c.subsidy + c.marketing + (c.cancel || 0) + (c.above || 0) + (c.aboveEst || 0) + (c.card || 0) + (c.adjust || 0) + c.fixed;
    return { k, netSales: cNet, base: cNet * FHCommission.BASE_VAT, commission: c.commission, subsidy: c.subsidy, marketing: c.marketing, cancel: c.cancel || 0, above: c.above || 0, card: c.card || 0, adjust: c.adjust || 0, fixed: c.fixed, bankActual: c.bankActual || 0, bankEst: c.bankEst || 0, aboveEst: c.aboveEst || 0, contractOfBank: c.contractOfBank || 0, contractActual: c.contractActual || 0, salesActual: c.salesActual || 0, salesEst: c.salesEst || 0, nActual: c.nActual || 0, nEst: c.nEst || 0, invoiced: c.invoiced || 0, contractInvoiced: c.contractInvoiced || 0, total, orders: rows.length, effRate: cNet ? total / cNet : 0, commRate: cNet ? c.commission / cNet : 0 };
  });
  return { net, gross, commission: pcs.commission, pcs, total: pcs.total, chanAgg };
}

// Bank settlements vs contract, per platform (Motor City orders the
// settlements cover, for the dates and filters): sales, what the platform
// kept, the contract's figure for the same orders and the gap; days after the
// last settlement are estimated at the last three runs' rate.
// Invoiced charges vs contract, per platform and month a tax invoice covers
// (whole month, both kitchens and every brand, whatever the filters), so the
// contracts can be checked against what was actually charged.
function renderCommInvoices(pcs) {
  const el = $('#commInvTable'), panel = el && el.closest('.panel');
  if (!el) return;
  const months = Object.values(pcs.invMonths || {}).sort((a, b) => a.month.localeCompare(b.month) || a.channel.localeCompare(b.channel));
  if (panel) panel.hidden = !months.length;
  if (!months.length) return;
  const fees = FHBooks.feeList(FHCommission.FIXED_FEES, fbDoc('settlements'));
  const rows = months.map(m => {
    const O = S.orders.filter(o => !o.cancelled && o.channel === m.channel && dkey(o.receivedAt).slice(0, 7) === m.month);
    const c = { commission: 0, delivery: 0, marketing: 0 };
    O.forEach(o => { const p = FHCommission.platformParts(o); c.commission += p.commission; c.delivery += p.subsidy; c.marketing += p.marketing; });
    const [y, mo] = m.month.split('-').map(Number), last = new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
    c.subscription = FHCommission.fixedFees(m.month + '-01', last, null, [m.channel], fees).total;
    const P = m.parts, inv = { commission: (P.commission || 0) + (P.payment || 0), delivery: P.delivery || 0, marketing: P.marketing || 0, subscription: P.subscription || 0, oneoff: (P.registration || 0) + (P.compensation || 0) + (P.other || 0) };
    const ti = inv.commission + inv.delivery + inv.marketing + inv.subscription + inv.oneoff, tc = c.commission + c.delivery + c.marketing + c.subscription;
    return { m, n: O.length, paid: sum(O, mailPaid), net: sum(O, o => o.netSales), inv, c, ti, tc };
  });
  const pair = (i, c) => `<td class="num">${money(i)}</td><td class="num muted">${money(c)}</td>`;
  const flag = (i, c) => { const g = c ? (i - c) / c : null; return g == null ? '<span class="muted">–</span>' : Math.abs(g) > 0.05 ? `<span class="fe-badge ${g > 0 ? 'bad' : 'ok'}">${g > 0 ? '+' : ''}${pc(g, 1)}</span>` : '<span class="fe-badge ok">within 5%</span>'; };
  el.innerHTML = `<thead><tr><th>Month</th><th>Channel</th><th class="num">Orders</th><th class="num">Net Sales</th><th class="num" title="Commission + card, cash-handling and credit charges, as invoiced">Commission &amp; payment</th><th class="num muted">contract</th><th class="num">Delivery</th><th class="num muted">contract</th><th class="num" title="Premium placement, Super Saver, sponsored deals, banners (Careem's 4% under contract)">Marketing</th><th class="num muted">contract</th><th class="num">Subscription</th><th class="num muted">contract</th><th class="num" title="Registration, customer compensation and any other invoice">One-off</th><th class="num">Total invoiced</th><th class="num muted">contract</th><th class="num">% of Net Sales</th><th>Invoiced vs contract</th></tr></thead><tbody>` +
    rows.map(r => `<tr><td>${esc(r.m.month)}</td><td><b>${esc(r.m.channel)}</b></td><td class="num">${cnt(r.n)}</td><td class="num">${money(r.net)}</td>${pair(r.inv.commission, r.c.commission)}${pair(r.inv.delivery, r.c.delivery)}${pair(r.inv.marketing, r.c.marketing)}${pair(r.inv.subscription, r.c.subscription)}<td class="num">${money(r.inv.oneoff)}</td><td class="num"><b>${money(r.ti)}</b></td><td class="num muted">${money(r.tc)}</td><td class="num">${r.net ? pc(r.ti / r.net, 1) : '–'}</td><td>${flag(r.ti, r.tc)} <span class="muted small">commission ${flag(r.inv.commission, r.c.commission)}</span></td></tr>`).join('') +
    `</tbody><tfoot><tr><td colspan="17" class="muted small">Invoices are spread over each month's orders by amount paid; on this page the dates, Branch and other filters take their share. VAT on the invoices (5%) is recoverable and left out. Source: ${esc(FHBooks.LABELS.mail)}.</td></tr></tfoot>`;
}
function renderCommBank(chanAgg, pcs) {
  const el = $('#commBankTable'), panel = el && el.closest('.panel');
  if (!el) return;
  if (panel) panel.hidden = !pcs.bank.on;
  if (!pcs.bank.on) return;
  const rows = chanAgg.filter(r => r.nActual || r.nEst).sort((a, b) => (b.bankActual + b.bankEst) - (a.bankActual + a.bankEst));
  const cov = pcs.bank.coveredTo;
  const d = x => (x ? fmtDay(Date.parse(x + 'T12:00:00Z')) : '–');
  const body = rows.map(r => {
    const p = FHBooks.PLATFORM_OF[r.k];
    const gap = r.bankActual - r.contractActual, gp = r.contractActual ? gap / r.contractActual : 0;
    const flag = r.nActual ? (Math.abs(gp) > 0.05 ? `<span class="fe-badge ${gp > 0 ? 'bad' : 'ok'}">${gp > 0 ? '+' : ''}${pc(gp, 1)}</span>` : '<span class="fe-badge ok">within 5%</span>') : '';
    return `<tr><td><b>${esc(r.k)}</b></td><td class="num">${cnt(r.nActual)}</td><td class="num">${money(r.salesActual)}</td><td class="num">${money(r.bankActual)}</td><td class="num">${r.salesActual ? pc(r.bankActual / r.salesActual, 1) : '–'}</td><td class="num">${money(r.contractActual)}</td><td class="num">${money(gap)}</td><td>${flag}</td><td class="num">${cnt(r.nEst)}</td><td class="num">${r.nEst ? money(r.bankEst) : '–'}</td><td>${d(cov[p])}</td></tr>`;
  }).join('');
  const T = k => sum(rows, r => r[k]);
  el.innerHTML = rows.length ? `<thead><tr><th>Channel</th><th class="num">Orders settled</th><th class="num">Customer paid</th><th class="num">Kept by platform</th><th class="num" title="Kept by the platform ÷ what customers paid (receipt − discount, incl. VAT); VAT on Careem, Deliveroo and Noon fees is taken out of the kept figure">% of paid</th><th class="num">Contract figure</th><th class="num">Above contract</th><th>Bank vs contract</th><th class="num" title="After the last settlement: estimated at the last three runs' rate">Orders after</th><th class="num">Estimated</th><th>Settled to</th></tr></thead><tbody>${body}<tr class="fe-total"><td>Total</td><td class="num">${cnt(T('nActual'))}</td><td class="num">${money(T('salesActual'))}</td><td class="num">${money(T('bankActual'))}</td><td class="num">${T('salesActual') ? pc(T('bankActual') / T('salesActual'), 1) : '–'}</td><td class="num">${money(T('contractActual'))}</td><td class="num">${money(T('bankActual') - T('contractActual'))}</td><td></td><td class="num">${cnt(T('nEst'))}</td><td class="num">${money(T('bankEst'))}</td><td></td></tr></tbody>`
    : '<tbody><tr><td class="muted">No Motor City aggregator orders in these dates fall in or after a bank settlement.</td></tr></tbody>';
}
// Portal vs contract, per aggregator with portal payouts (fin workbooks'
// portal document: what each platform paid out, read from its partner portal).
// Portal deduction = customer paid (receipt − discount) − paid out over the
// portal's own period; contract = the signed rates on the same orders, incl.
// 5% VAT. All branches and every brand, whatever the page filters.
function renderCommPortal() {
  const el = $('#commPortalTable'), panel = el && el.closest('.panel');
  if (!el) return;
  const portal = fbDoc('portal');
  const pays = portal && Array.isArray(portal.payouts) ? portal.payouts : [];
  if (panel) panel.hidden = !pays.length;
  if (!pays.length) return;
  const VAT = 1.05;
  const d = x => (x ? fmtDay(Date.parse(x + 'T12:00:00Z')) : '–');
  const rows = [...new Set(pays.map(p => p.channel))].map(ch => {
    const mine = pays.filter(p => p.channel === ch);
    const from = mine.map(p => p.periodFrom).sort()[0], to = mine.map(p => p.periodTo).sort().slice(-1)[0];
    const paid = sum(mine, p => p.paid);
    const O = S.orders.filter(o => !o.cancelled && o.channel === ch && dkey(o.receivedAt) >= from && dkey(o.receivedAt) <= to);
    const cust = sum(O, o => (o.receiptTotal || 0) - (o.discount || 0));
    const deduction = cust - paid;
    const contract = sum(O, o => FHCommission.platformParts(o).total) * VAT;
    return { ch, from, to, n: O.length, cust, paid, deduction, contract, diff: deduction - contract };
  });
  const tot = k => sum(rows, r => r[k]);
  const cell = (v, fmt) => (v == null || !isFinite(v) ? '–' : fmt(v));
  const diffCell = r => (r.contract ? `${money(r.diff)} <span class="fe-badge ${r.diff > 0 ? 'bad' : 'ok'}">${r.diff > 0 ? '+' : ''}${pc(r.diff / r.contract, 1)}</span>` : money(r.diff));
  el.innerHTML = `<thead><tr><th>Channel</th><th>Portal period</th><th class="num">Orders</th><th class="num">Customer paid</th><th class="num">Paid out</th><th class="num" title="Customer paid less paid out: what the platform kept">Portal deduction</th><th class="num" title="Contract platform cost on the same orders, incl. 5% VAT">Contract (incl. VAT)</th><th class="num">Portal − Contract</th></tr></thead>` +
    `<tbody>${rows.map(r => `<tr><td><b>${esc(r.ch)}</b></td><td>${d(r.from)} – ${d(r.to)}</td><td class="num">${cnt(r.n)}</td><td class="num">${money(r.cust)}</td><td class="num">${money(r.paid)}</td><td class="num"><b>${money(r.deduction)}</b></td><td class="num">${money(r.contract)}</td><td class="num">${diffCell(r)}</td></tr>`).join('')}</tbody>` +
    `<tfoot><tr><td colspan="2"><b>Total</b></td><td class="num">${cnt(tot('n'))}</td><td class="num">${money(tot('cust'))}</td><td class="num">${money(tot('paid'))}</td><td class="num"><b>${money(tot('deduction'))}</b></td><td class="num">${money(tot('contract'))}</td><td class="num">${money(tot('diff'))}</td></tr></tfoot>`;
}
function renderCommission() {
  const { net, gross, commission, pcs, total, chanAgg } = commissionChannelAgg();
  const top = chanAgg.slice().sort((a, b) => b.total - a.total)[0];
  const drill = () => openCommissionDrillModal();
  kpis('kpi-commission', [
    ['Net after Per-order Costs', money(net - total), false, drill, false, 'Net Sales minus everything the aggregators and the card acquirer keep: what the business keeps before food and operating costs.' + (pcs.bank.on ? ' Motor City orders a bank settlement covers use what the platform actually kept.' : ''), 'drill'],
    ['Total Platform Cost', money(total), false, drill, false, 'Commission + Keeta delivery subsidy + Careem marketing commitment' + (pcs.cancel ? ` + Noon cancellation fees (2% on orders cancelled after acceptance: ${money(pcs.cancel)})` : '') + (pcs.bank.on ? ' + above contract (bank settlements) + card fees + one-off deductions' : '') + ' + fixed monthly fees, ex-VAT. Click for each channel.', 'drill'],
    ['Blended Cost % of Net Sales', net ? pc(total / net, 1) : '–', false, drill, false, 'Total Platform Cost ÷ Net Sales (ex-VAT).', 'drill'],
    ['Commission', money(commission), false, drill, false, 'Commission and payment / processing fees at the signed contract rates, charged on the VAT-inclusive order value after your discounts (net sales × 1.05): Talabat 24% + 2%, Deliveroo 0/10/28%, Careem 23% + 2%, Noon 19% + 2%, Keeta 25% (AED 6 minimum) + 2% (Keeta’s base keeps packaging fees; others leave out every charge). A month a platform’s tax invoices cover (Talabat Sep–Nov 2026) uses the invoiced commission and payment charges instead.', 'drill'],
    ['Delivery Subsidies', money(pcs.subsidy), false, drill, false, 'Keeta contract: AED 4 merchant-funded delivery subsidy on each order of AED 25 or more before vouchers, for the first 12 months of each shop (Motor City from 28 Sep 2026, Jaddaf from 16 Nov 2026). Months with Talabat tax invoices add Talabat\u2019s Pro delivery fee.', 'drill'],
    ['Marketing on Platforms', money(pcs.marketing), false, drill, false, 'Careem contract, Schedule 1: 4% of Net Sales a month must be spent on Careem marketing (shortfall is charged). Months with Talabat tax invoices add what Talabat invoiced for premium placement, Super Saver, sponsored deals and banners.', 'drill'],
    ...(pcs.invoiced ? [['Invoiced vs Contract', (() => { const ci = sum(chanAgg, r => r.contractInvoiced || 0), iv = pcs.invoiced; return ci ? (iv >= ci ? '+' : '') + pc((iv - ci) / ci, 1) : '–'; })(), false, () => { const el = $('#commInvTable'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, false, `Orders in months a platform's tax invoices cover (mailbox): commission, payment, delivery and marketing charges invoiced ${money(pcs.invoiced)} against ${money(sum(chanAgg, r => r.contractInvoiced || 0))} under the contracts for the same orders (subscription and one-off invoices left out). See Invoiced charges vs contract below.`, 'drill']] : []),
    ...(pcs.bank.on ? [
      ['Above Contract (bank)', money(pcs.above), false, drill, false, `What the platforms kept beyond the contract parts on Motor City orders (marketing such as Talabat CPC, Super Saver and Pro, ads, adjustments, VAT on fees taken out): bank cost ${money(pcs.bank.actual + pcs.bank.est)} − contract ${money(pcs.bank.contract)}. ${cnt(pcs.bank.nActual)} orders covered by a bank settlement, ${cnt(pcs.bank.nEst)} after the last one at the rate of each platform's last three runs (estimate).`, 'drill'],
      ['Card Fees', money(pcs.card), false, drill, false, 'Card acquiring fee on own-channel card sales (Take Away, Dine In, Pickup): ' + pc(FHBooks.cardFee(fbDoc('rates')), 2) + ' of the amount paid (Rates workbook; VAT on it is recoverable).', 'drill'],
      ['One-off Deductions', money(pcs.adjust), false, drill, false, pcs.adjRows.length ? pcs.adjRows.map(r => `${r.platform} ${r.date}: ${r.label} ${money(r.amount)}`).join(' · ') : (pcAll(S.f.brand) ? 'Deductions outside the settlement runs (Talabat registration fees AED 2,625 on 30 Oct 2026); none in these dates.' : 'Not split by brand: clear the Brand filter to include them.'), 'drill']
    ] : []),
    ['Fixed Platform Fees', money(pcs.fixedTotal), false, drill, false, pcs.fixed.rows.length ? pcs.fixed.rows.map(r => `${r.channel} ${r.label}: ${money(r.amount)} for these dates`).join(' · ') + '. Prorated by day, ex-VAT.' : (pcAll(S.f.brand) ? (pcs.bank.on ? 'Monthly fees are netted from the payouts, so days a settlement covers (and fees already in the last runs) are inside the bank cost; only fees starting later count here (Deliveroo AED 50 × 86 sites from 1 Dec 2026).' : 'Deliveroo AED 50 per site a month from 1 Dec 2026 (86 sites) and Talabat AED 250 a month per brand LOA, Motor City; none in these dates or for this branch.') : 'Not split by brand: clear the Brand filter to include them.'), 'drill'],
    ['Commission % of Gross Sales', gross ? pc(commission / (gross / 1.05), 1) : '–', false, drill, false, 'Commission ÷ Gross Sales excluding VAT (receipt total ÷ 1.05, before discount).', 'drill'],
    ...(pcs.bank.on ? (() => {
      const ca = sum(chanAgg, r => r.contractActual), ba = sum(chanAgg, r => r.bankActual);
      const cov = Object.entries(pcs.bank.coveredTo).map(([p, d]) => `${p} ${fmtDay(Date.parse(d + 'T12:00:00Z'))}`).join(' · ');
      const last = Object.values(pcs.bank.coveredTo).sort();
      return [
        ['Bank vs Contract', ca ? (ba >= ca ? '+' : '') + pc((ba - ca) / ca, 1) : '–', false, () => { const el = $('#commBankTable'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, false, ca ? `On days a bank settlement covers: the platforms kept ${money(ba)} against ${money(ca)} under the contracts. See Bank settlements vs contract below.` : 'No order in these dates is covered by a bank settlement.', ''],
        ['Settlements Cover To', last.length ? (last[0] === last[last.length - 1] ? fmtDay(Date.parse(last[0] + 'T12:00:00Z')) : `${fmtDay(Date.parse(last[0] + 'T12:00:00Z'))} – ${fmtDay(Date.parse(last[last.length - 1] + 'T12:00:00Z'))}`) : '–', false, null, false, 'Last day each platform\'s bank settlements cover (Finance workbooks): ' + cov + '. Later days use the last three runs\' rate.', '']
      ];
    })() : []),
    ...(() => {
      const st = fbDoc('settlements');
      if (!st) return [];
      const reg = FHBooks.contractsRegister(st, feToday());
      const go = () => { const el = $('#contractsTable'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
      return [['Next Contract Expiry', reg.next ? `${esc(reg.next.platform)} · ${shortDay(reg.next.expiry)} ${reg.next.expiry.slice(0, 4)}` : '–', true, go, false, (reg.next ? `${reg.next.platform} ${reg.next.name} expires ${reg.next.expiry}; give renewal notice by ${reg.next.notice} (30 days before). ` : '') + (reg.missing.length ? `No contract on file for ${reg.missing.map(r => `${r.platform} ${r.name}`).join(', ')}. ` : '') + 'Click for the contracts register.', 'drill']];
    })(),
    ['Highest-Cost Channel', top && top.total ? `${esc(top.k)} · ${money(top.total)}` : '–', true, () => {
      if (!top) return;
      S.f.channel = S.f.channel === top.k ? 'All' : top.k;
      syncFilterUI();
      render();
    }, top && S.f.channel === top.k, top ? `Click to filter the dashboard for "${top.k}" (click again to reset)` : '']
  ]);

  const dc = chanAgg.filter(r => r.total > 0).sort((a, b) => b.total - a.total).map(r => ({ k: r.k, v: r.total }));
  donut('c-commchan', dc, { legend: 'left', filterKey: 'channel' });
  $('#commTotal').textContent = money(total);

  // Own channels pay nothing: they are named in a note, not drawn as empty rows.
  const rateRows = chanAgg.filter(r => r.netSales > 0 && r.effRate > 0).sort((a, b) => b.effRate - a.effRate).map(r => ({ k: r.k, v: r.effRate * 100 }));
  hbar('c-commbar', rateRows, { fmt: v => v.toFixed(1) + '%', name: 'Platform cost % of Net Sales', filterKey: 'channel' });
  const freeCh = chanAgg.filter(r => r.netSales > 0 && !(r.effRate > 0)).map(r => r.k);
  const rh = $('#c-commbar') && $('#c-commbar').closest('.panel').querySelector('.ph');
  if (rh) rh.innerHTML = 'Platform Cost % of Net Sales by Channel' + (freeCh.length ? ` <span class="muted small">(none: ${esc(freeCh.join(', '))})</span>` : '');

  // Per-channel breakdown: aggregators ranked by platform cost % of net sales,
  // cost families as columns (a family with nothing in it is hidden), and the
  // own channels as one summary row so the total reconciles to the tiles.
  const ct = $('#commChanTable');
  if (ct) {
    const isAgg = k => FHEntries.AGGREGATORS.includes(k);
    const famOf = r => ({ commission: r.commission + r.subsidy, marketing: r.marketing + r.above + (r.aboveEst || 0), fees: r.card + r.adjust + r.fixed + r.cancel });
    const live = chanAgg.filter(r => r.total > 0 || r.netSales > 0);
    const aggRows = live.filter(r => isAgg(r.k)).sort((a, b) => b.effRate - a.effRate);
    const ownRows = live.filter(r => !isAgg(r.k));
    const sumRows = list => list.reduce((t, r) => {
      const f = famOf(r);
      ['orders', 'netSales', 'total'].forEach(k => { t[k] = (t[k] || 0) + (r[k] || 0); });
      t.commission = (t.commission || 0) + f.commission; t.marketing = (t.marketing || 0) + f.marketing; t.fees = (t.fees || 0) + f.fees;
      return t;
    }, {});
    const ownSum = ownRows.length ? sumRows(ownRows) : null;
    const allTot = sumRows(aggRows.concat(ownRows));
    const show = { commission: allTot.commission > 0, marketing: allTot.marketing > 0, fees: allTot.fees > 0 };
    const hiddenFams = [!show.marketing && 'Marketing', !show.fees && 'Fees'].filter(Boolean);
    const cell = (v, title) => `<td class="num"${title ? ` title="${esc(title)}"` : ''}>${v ? money(v) : '<span class="muted">–</span>'}</td>`;
    const largest = f => { const e = Object.entries({ Commission: f.commission, Marketing: f.marketing, Fees: f.fees }).sort((a, b) => b[1] - a[1])[0]; return e && e[1] > 0 ? e[0] : '–'; };
    const rowHtml = (r, fam, isOwn) => {
      const pctW = Math.max(0, Math.min(100, (r.effRate || 0) * 100)).toFixed(1);
      const hover = { commission: `Commission ${money(r.commission)}, Keeta subsidy ${money(r.subsidy)}`, marketing: `Careem marketing ${money(r.marketing)}, above contract ${money(r.above + (r.aboveEst || 0))}`, fees: `Card fees ${money(r.card)}, one-off ${money(r.adjust)}, fixed ${money(r.fixed)}, cancellation fee ${money(r.cancel)}` };
      const attrs = isOwn ? 'class="fe-own"' : `class="fe-click${S.f.channel === r.k ? ' fe-on' : ''}" data-ch="${esc(r.k)}" title="Filter the page to ${esc(r.k)}"`;
      return `<tr ${attrs}><td><b>${esc(r.k)}</b></td><td class="num">${cnt(r.orders)}</td><td class="num">${money(r.netSales)}</td><td class="num"><b>${money(r.total)}</b></td><td class="pcb"><span class="pcb-track"><span class="pcb-fill" style="width:${pctW}%"></span></span><span class="num">${r.netSales ? pc(r.effRate, 1) : '–'}</span></td><td>${largest(fam)}</td>${cell(fam.commission, hover.commission)}${show.marketing ? cell(fam.marketing, hover.marketing) : ''}${show.fees ? cell(fam.fees, hover.fees) : ''}</tr>`;
    };
    const ownLabel = ownRows.length ? { k: 'Own channels (' + ownRows.map(r => r.k).join(', ') + ')', orders: ownSum.orders, netSales: ownSum.netSales, total: ownSum.total, effRate: ownSum.netSales ? ownSum.total / ownSum.netSales : 0, commission: 0, subsidy: 0, marketing: 0, above: 0, aboveEst: 0, card: 0, adjust: 0, fixed: 0, cancel: 0 } : null;
    const ownFam = ownRows.length ? { commission: ownSum.commission, marketing: ownSum.marketing, fees: ownSum.fees } : null;
    ct.innerHTML = `<thead><tr><th>Channel</th><th class="num">Orders</th><th class="num">Net Sales</th><th class="num">Platform cost</th><th>% of Net Sales</th><th>Largest cost</th><th class="num">Commission</th>${show.marketing ? '<th class="num">Marketing</th>' : ''}${show.fees ? '<th class="num">Fees</th>' : ''}</tr></thead><tbody>${
      aggRows.map(r => rowHtml(r, famOf(r), false)).join('')
    }${ownLabel ? rowHtml(Object.assign(ownLabel, { commission: ownFam.commission, marketing: ownFam.marketing, fees: ownFam.fees }), ownFam, true) : ''
    }<tr class="fe-total"><td>Total</td><td class="num">${cnt(allTot.orders)}</td><td class="num">${money(allTot.netSales)}</td><td class="num">${money(allTot.total)}</td><td class="num">${allTot.netSales ? pc(allTot.total / allTot.netSales, 1) : '–'}</td><td>${largest({ commission: allTot.commission, marketing: allTot.marketing, fees: allTot.fees })}</td><td class="num">${money(allTot.commission)}</td>${show.marketing ? `<td class="num">${money(allTot.marketing)}</td>` : ''}${show.fees ? `<td class="num">${money(allTot.fees)}</td>` : ''}</tr></tbody>`;
    const wrap = ct.closest('.tbl-wrap');
    if (wrap) {
      let note = wrap.parentElement.querySelector('.comm-chan-note');
      if (!note) { note = document.createElement('div'); note.className = 'comm-chan-note muted small'; wrap.after(note); }
      note.textContent = hiddenFams.length ? `Hidden: ${hiddenFams.join(', ')} (zero for every channel in these dates).` : '';
      note.style.display = hiddenFams.length ? '' : 'none';
    }
    $$('tr[data-ch]', ct).forEach(tr => { tr.onclick = () => { const ch = tr.dataset.ch; S.f.channel = S.f.channel === ch ? 'All' : ch; syncFilterUI(); render(); }; });
  }

  renderCommBank(chanAgg, pcs);
  renderCommInvoices(pcs);
  renderCommPortal();
  const cpanel = $('#contractsTable') && $('#contractsTable').closest('.panel');
  const reg = fbDoc('settlements') ? FHBooks.contractsRegister(fbDoc('settlements'), feToday()) : null;
  if (cpanel) cpanel.hidden = !reg;
  if (reg) {
    const d = x => (x ? `${shortDay(x)} ${x.slice(0, 4)}` : '–');
    $('#contractsTable').innerHTML = `<thead><tr><th>Platform</th><th>Contract</th><th>Number</th><th>Signed</th><th>Starts</th><th>Term</th><th>Expires</th><th>Renewal notice by</th><th>Status</th></tr></thead><tbody>${
      reg.rows.map(r => `<tr><td><b>${esc(r.platform)}</b></td><td>${esc(r.name)}</td><td>${esc(r.ref || '–')}</td><td>${d(r.signed)}</td><td>${d(r.start)}</td><td>${esc(r.term || '–')}</td><td>${d(r.expiry)}</td><td>${d(r.notice)}</td><td><span class="fe-badge ${r.tone}">${esc(r.status)}</span></td></tr>`).join('')
    }</tbody>`;
  }

  const rc = $('#rateCardTable');
  if (rc) {
    rc.innerHTML = `<thead><tr><th>Portal</th><th>Contract terms (applied)</th><th>In the contract, not applied</th><th>Source</th></tr></thead><tbody>${
      FHCommission.RATE_CARD.map(r => `<tr><td><b>${esc(r.channel)}</b></td><td>${esc(r.structure)}</td><td class="rc-note">${esc(r.note)}</td><td class="rc-note">${esc(r.verified || '')}</td></tr>`).join('')
    }</tbody>`;
  }
}

// ================= PAGE 8: EBITDA =================
// Manual cost categories (COGS, Labor, Controllable, Occupancy, G&A) are not
// derivable from order data, so the user enters them directly on this page,
// following the standard F&B operating P&L structure:
//   Net Sales - COGS = Gross Profit
//   Gross Profit - Labor - Commission - Other Controllable = Controllable Profit
//   Controllable Profit - Occupancy - G&A = EBITDA
// Persisted per-browser via localStorage -- there's no backend database for
// this app to store them in.
const COSTS_KEY = 'fh_ebitda_costs';
const COST_CATEGORIES = [
  { key: 'cogs', label: 'Cost of Goods Sold (Food & Beverage)', defaults: ['Food Cost', 'Beverage Cost / Packaging'] },
  { key: 'labor', label: 'Labor Cost', defaults: ['Kitchen / Hourly Labor', 'Management & Admin Payroll', 'Payroll Taxes & Benefits'] },
  { key: 'controllable', label: 'Other Controllable Expenses', defaults: ['Marketing (non-portal)', 'Repairs & Maintenance', 'Utilities', 'Supplies & Small Equipment'] },
  { key: 'occupancy', label: 'Occupancy Costs', defaults: ['Kitchen Rent / Lease', 'Insurance', 'Property Tax / CAM'] },
  { key: 'ga', label: 'General & Administrative (G&A)', defaults: ['Admin Salaries (HQ)', 'Professional Fees (Legal/Accounting)', 'Software & Subscriptions', 'Bank Charges'] }
];
// Best-guess keyword routing used only once, to migrate rows saved by the
// earlier flat (non-categorized) version of this panel.
const MIGRATE_KEYWORDS = [
  { key: 'occupancy', re: /rent|lease|insuranc|property|\bcam\b/i },
  { key: 'labor', re: /payroll|labor|labour|wage|salary/i },
  { key: 'cogs', re: /food|beverage|cogs/i },
  { key: 'controllable', re: /marketing|utilit|repair|maint|supplies/i }
];

function defaultCosts() {
  const o = {};
  COST_CATEGORIES.forEach(c => { o[c.key] = c.defaults.map(label => ({ label, amount: 0 })); });
  return o;
}
function loadCosts() {
  try {
    const raw = localStorage.getItem(COSTS_KEY);
    if (!raw) return defaultCosts();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      // Old flat-list format from the earlier version of this panel --
      // migrate each row into a category by keyword match, G&A as catch-all,
      // so nothing the user already entered is lost.
      const migrated = defaultCosts();
      COST_CATEGORIES.forEach(c => { migrated[c.key] = []; });
      parsed.forEach(row => {
        const hit = MIGRATE_KEYWORDS.find(m => m.re.test(row.label || ''));
        migrated[hit ? hit.key : 'ga'].push({ label: row.label || '', amount: +row.amount || 0 });
      });
      try { localStorage.setItem(COSTS_KEY, JSON.stringify(migrated)); } catch (_) {}
      return migrated;
    }
    // Already-categorized format -- make sure every category key exists.
    COST_CATEGORIES.forEach(c => { if (!Array.isArray(parsed[c.key])) parsed[c.key] = []; });
    return parsed;
  } catch (_) { return defaultCosts(); }
}
function saveCosts() {
  try { localStorage.setItem(COSTS_KEY, JSON.stringify(manualCosts)); } catch (_) {}
}
// Tracks which date range the currently-saved cost figures were entered
// for, so a stale lump sum left over from a wider range (e.g. a month's
// COGS) can be flagged rather than silently applied as-is to a narrower
// range the user has since filtered down to.
const COSTS_RANGE_KEY = 'fh_ebitda_costs_range';
function loadCostsRange() {
  try {
    const raw = localStorage.getItem(COSTS_RANGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_) { return null; }
}
function saveCostsRange() {
  try { localStorage.setItem(COSTS_RANGE_KEY, JSON.stringify(costsRange)); } catch (_) {}
}
function touchCostsRange() {
  costsRange = { from: S.f.from, to: S.f.to };
  saveCostsRange();
}
let manualCosts = loadCosts();
let costsRange = loadCostsRange();

function catSubtotal(key) {
  return sum(manualCosts[key] || [], r => +r.amount || 0);
}

function renderCostsBuilder(commission) {
  const root = $('#costsBuilder');
  if (root) {
    root.innerHTML = COST_CATEGORIES.map(c => {
      const rows = manualCosts[c.key] || [];
      const sub = sum(rows, r => +r.amount || 0);
      const commRow = c.key === 'controllable'
        ? `<tr class="cost-ro"><td>Portal / Aggregator Platform Cost <span class="muted small">(commission, Keeta subsidy, Careem marketing, fixed fees from the signed contracts — see Commission page)</span></td><td class="cost-amt">${money(commission)}</td><td></td></tr>`
        : '';
      return `<div class="cost-cat" data-cat="${c.key}">
        <table>
          <thead><tr><th>${esc(c.label)}</th><th>Amount (AED)</th><th></th></tr></thead>
          <tbody>
            ${commRow}
            ${rows.map((r, i) => `<tr>
              <td><input type="text" data-cat="${c.key}" data-idx="${i}" data-f="label" value="${esc(r.label)}" placeholder="e.g. ${esc(c.defaults ? c.defaults[0] : 'Item')}"></td>
              <td class="cost-amt"><input type="number" step="0.01" min="0" data-cat="${c.key}" data-idx="${i}" data-f="amount" value="${r.amount}"></td>
              <td class="cost-del"><button type="button" class="btn-del-cost" data-cat="${c.key}" data-idx="${i}" title="Remove this cost row">✕</button></td>
            </tr>`).join('')}
            <tr class="cost-sub"><td colspan="2">Subtotal — ${esc(c.label)}</td><td class="cost-amt">${money(sub)}</td></tr>
          </tbody>
        </table>
        <button type="button" class="btn-yellow btn-add-cat" data-cat="${c.key}">+ Add to ${esc(c.label)}</button>
      </div>`;
    }).join('');

    root.querySelectorAll('input').forEach(inp => {
      inp.onchange = () => {
        const cat = inp.dataset.cat, idx = +inp.dataset.idx, f = inp.dataset.f;
        manualCosts[cat][idx][f] = f === 'amount' ? (parseFloat(inp.value) || 0) : inp.value;
        saveCosts();
        touchCostsRange();
        renderEbitda();
      };
    });
    root.querySelectorAll('.btn-del-cost').forEach(btn => {
      btn.onclick = () => {
        manualCosts[btn.dataset.cat].splice(+btn.dataset.idx, 1);
        saveCosts();
        touchCostsRange();
        renderEbitda();
      };
    });
    root.querySelectorAll('.btn-add-cat').forEach(btn => {
      btn.onclick = () => {
        manualCosts[btn.dataset.cat].push({ label: '', amount: 0 });
        saveCosts();
        touchCostsRange();
        renderEbitda();
      };
    });
  }
  const totals = {};
  COST_CATEGORIES.forEach(c => { totals[c.key] = catSubtotal(c.key); });
  totals.total = COST_CATEGORIES.reduce((s, c) => s + totals[c.key], 0);

  // Flag a stale cost range rather than silently applying it to whatever
  // date range is now active -- see Fix 1 in the data-accuracy plan. Never
  // warn on the empty default state, and never false-positive on data saved
  // before this range-tracking existed (silently adopt the current view
  // once instead).
  const hasAnyCost = COST_CATEGORIES.some(c => (manualCosts[c.key] || []).some(r => +r.amount > 0));
  const banner = $('#costsRangeBanner');
  // The costs are one company-wide lump sum. With a channel, brand, branch or
  // other order filter on, Net Sales shrink to that slice but every cost is
  // still taken off, so EBITDA understates (e.g. one channel's 40k net against
  // 120k of company costs reads -80k).
  const f = S.f, set = v => v != null && v !== 'All' && !(Array.isArray(v) && !v.length);
  const slice = [['channel', 'Channel'], ['brand', 'Brand'], ['location', 'Branch'], ['cuisine', 'Cuisine'], ['payment', 'Payment'], ['partner', 'Partner'], ['day', 'Day'], ['slot', 'Time slot'], ['hour', 'Hour']].filter(([k]) => set(f[k])).map(([, l]) => l);
  const sliceMsg = hasAnyCost && slice.length ? `⚠ ${esc(slice.join(', '))} filter on: Net Sales cover only that slice, but the costs entered are for the whole company, so EBITDA and the cost % here are understated. Clear those filters, or enter only that slice's costs.` : '';
  if (banner) {
    let rangeMsg = '';
    if (hasAnyCost && !costsRange) {
      costsRange = { from: S.f.from, to: S.f.to };
      saveCostsRange();
    } else if (hasAnyCost && S.f.from && S.f.to && (costsRange.from !== S.f.from || costsRange.to !== S.f.to)) {
      rangeMsg = `⚠ These costs were last saved for <b>${esc(costsRange.from)} to ${esc(costsRange.to)}</b> — your current filter is <b>${esc(S.f.from)} to ${esc(S.f.to)}</b>. The EBITDA figures below use that older lump sum as-is and may be wrong for this range. Edit/re-save any amount to apply it to the current range.`;
    }
    const msgs = [rangeMsg, sliceMsg].filter(Boolean);
    banner.hidden = !msgs.length;
    banner.innerHTML = msgs.join('<br>');
  }
  return totals;
}

// Holds the most recently rendered P&L waterfall + its context, so the
// "Download P&L" KPI tile can export exactly what's on screen without
// recomputing it.
let lastPL = null;

// Fetches assets/logo.png and re-encodes it as a PNG data URL via canvas, so
// jsPDF (which needs a data URL/ArrayBuffer, not a plain <img> src) can embed
// it. Same-origin, so the canvas is never tainted. Resolves null on any
// failure -- the PDF renders fine without the logo, it's cosmetic only.
function loadLogoDataUrl() {
  return new Promise(resolve => {
    try {
      const img = new Image();
      img.onload = () => {
        try {
          // Downscale before encoding -- the PDF only ever shows this at
          // ~32mm wide, so re-encoding the full source resolution (which can
          // be several MB once canvas PNG-encodes it) just bloats the file.
          const MAX_W = 440;
          const scale = Math.min(1, MAX_W / img.naturalWidth);
          const c = document.createElement('canvas');
          c.width = Math.round(img.naturalWidth * scale);
          c.height = Math.round(img.naturalHeight * scale);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/png'));
        } catch (_) { resolve(null); }
      };
      img.onerror = () => resolve(null);
      img.src = 'assets/logo.png';
    } catch (_) { resolve(null); }
  });
}

async function downloadPLPdf() {
  if (!lastPL) return;
  if (!window.jspdf || !window.jspdf.jsPDF) { alert('PDF library failed to load (offline?) -- use the CSV download instead.'); return; }
  const { net, primeCost, from, to, channel, brand, location } = lastPL;
  // Cost lines print as positive shares of Net Sales; profit lines keep
  // their sign, so a loss prints as a negative %.
  const pctOf = v => net ? (Math.abs(v) / net * 100).toFixed(1) + '%' : '0.0%';
  const pctSigned = v => net ? (v / net * 100).toFixed(1) + '%' : '0.0%';
  const fmtAmt = v => (v < 0 ? '(' + Math.abs(v).toFixed(2) + ')' : v.toFixed(2));
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const pageW = doc.internal.pageSize.getWidth();
  let y = 16;

  const logo = await loadLogoDataUrl();
  if (logo) { try { doc.addImage(logo, 'PNG', pageW / 2 - 16, y, 32, 16); y += 20; } catch (_) {} }

  doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(29, 29, 29);
  doc.text('FOODHIVE PROFIT & LOSS STATEMENT', pageW / 2, y, { align: 'center' });
  y += 4;
  doc.setDrawColor(29, 29, 29); doc.setLineWidth(0.5); doc.line(20, y, pageW - 20, y);
  y += 8;

  doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(60, 60, 60);
  doc.text(`Period: ${from} to ${to}`, 20, y);
  const ctx = [];
  if (channel !== 'All') ctx.push(`Channel: ${channel}`);
  if (brand !== 'All') ctx.push(`Brand: ${brand}`);
  if (location !== 'All') ctx.push(`Location: ${location}`);
  if (ctx.length) { y += 6; doc.text(ctx.join(' | '), 20, y); }
  y += 8;

  // The statement on screen (FHPnl lines): bridge to Net Sales, then the
  // contribution layout down to EBITDA (and net result when known).
  const body = [], sectionRows = [], highlightRows = [], subtotalRows = [];
  const SECTION = { net: 'REVENUE', food: 'COST OF GOODS', platform: 'PLATFORM & CARD COSTS', labour: 'OPERATING COSTS', depreciation: 'BELOW EBITDA' };
  lastPL.rows.forEach((r, i) => {
    if (i === 0) { sectionRows.push(body.length); body.push(['SALES', '', '', '']); }
    if (r.k && SECTION[r.k] && r.k !== 'net') { sectionRows.push(body.length); body.push([SECTION[r.k], '', '', '']); }
    const label = r.label.replace(/^(\(−\)|=)\s*/, '');
    if (r.kind === 'total') { highlightRows.push(body.length); body.push([label.toUpperCase(), '', fmtAmt(r.amount), pctSigned(r.amount)]); }
    else if (r.kind === 'sub' || r.k === 'net') { subtotalRows.push(body.length); body.push([label, '', fmtAmt(r.amount), r.k === 'net' ? '100.0%' : pctSigned(r.amount)]); }
    else body.push(['', r.label, i < 3 && i > 0 ? fmtAmt(-Math.abs(r.amount)) : r.kind === 'cost' ? fmtAmt(-Math.abs(r.amount)) : fmtAmt(r.amount), pctOf(r.amount)]);
  });
  doc.autoTable({
    startY: y,
    head: [['Category', 'Description', 'Amount (AED)', 'Percentage']],
    body,
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: 9, cellPadding: 2.4, lineColor: [217, 223, 225], textColor: [29, 29, 29] },
    headStyles: { fillColor: [29, 29, 29], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' } },
    didParseCell(data) {
      const i = data.row.index;
      if (sectionRows.includes(i) || highlightRows.includes(i)) {
        data.cell.styles.fillColor = [253, 203, 60]; data.cell.styles.fontStyle = 'bold';
      } else if (subtotalRows.includes(i)) {
        data.cell.styles.fillColor = [250, 240, 210]; data.cell.styles.fontStyle = 'bold';
      }
    }
  });

  let fy = doc.lastAutoTable.finalY + 8;
  doc.setFont('helvetica', 'italic'); doc.setFontSize(9); doc.setTextColor(90, 90, 90);
  doc.text(`Memo: Prime cost (food, packaging and labour) ${primeCost.toFixed(2)} AED, ${pctOf(primeCost)} of Net Sales${lastPL.official ? ' · management accounts official for these months' : ''}`, 20, fy);
  fy += 12;
  doc.setDrawColor(217, 223, 225); doc.line(20, fy - 5, pageW - 20, fy - 5);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(90, 90, 90);
  doc.text(`Prepared by: FoodHive Operations & Sales Dashboard | Date: ${new Date().toLocaleDateString()} | FoodHive.com`, pageW / 2, fy, { align: 'center' });

  doc.save(`FoodHive_PL_${from}_to_${to}.pdf`);
}

// Read-only reference: the real Zoho Books account-level breakdown behind
// this month's booked COGS/Operating Expense, shown next to (never feeding
// into) the manual cost entries above -- Zoho has no Labor data and no
// reliable automatic mapping onto these 5 generic buckets, so this is
// informational context for manual reconciliation, not an auto-fill.
function renderZohoCostRef() {
  const el = $('#zohoCostRef');
  if (!el) return;
  const z = S.zoho;
  const b = z && z.currentMonthExpenseBreakdown;
  if (!z || !z.lastSync || !b) {
    el.textContent = 'Zoho Books not connected -- no real expense data to reference.';
    return;
  }
  el.innerHTML = `Per Zoho Books (this month): Cost of Goods Sold ${money(b.cogs.total)} · Operating Expenses ${money(b.operatingExpense.total)} · <span class="zoho-cost-link" id="zohoCostRefLink">view breakdown</span>`;
  const link = $('#zohoCostRefLink');
  if (link) link.onclick = openZohoCostBreakdownModal;
}

function openZohoCostBreakdownModal() {
  renderZohoCostBreakdownBody();
  openKpiModal('Zoho Books — Expense Accounts (This Month)', 'Real booked amounts per account, for reference against your manual cost entries above.');
}
function renderZohoCostBreakdownBody() {
  const body = $('#kpiModalBody');
  const b = S.zoho && S.zoho.currentMonthExpenseBreakdown;
  if (!body || !b) return;
  const section = (title, data) => `
    <div class="a-ratecard" style="margin-bottom:14px">
      <table>
        <thead><tr><th>${esc(title)}</th><th style="text-align:right">Amount</th></tr></thead>
        <tbody>
          ${data.items.length ? data.items.map(i => `<tr><td>${esc(i.name)}</td><td style="text-align:right">${money(i.amount)}</td></tr>`).join('') : '<tr><td colspan="2" class="rc-note">No accounts booked this month.</td></tr>'}
          <tr style="background:#1d1d1d;color:#FCD258;font-weight:700"><td>Total</td><td style="text-align:right">${money(data.total)}</td></tr>
        </tbody>
      </table>
    </div>`;
  body.innerHTML = section('Cost of Goods Sold', b.cogs) + section('Operating Expense', b.operatingExpense);
}

// ---------- Profit & Loss (#pnl; internal page id 'ebitda') ----------
// One statement in the restaurant contribution layout (public/pnl.js,
// FHPnl). Without an order filter it is the dashboard's build-up from
// acctFigures (orders, bank settlements, Zoho bills and expenses, payroll),
// so it equals Operating Profit on Accounts & Sales; for whole months the
// management accounts cover (both kitchens, no brand or channel filter)
// their figures are official and shown beside it. Under a brand, channel or
// other order filter the typed cost panel supplies the costs.
const PL = { view: 'kitchen' };
const plNarrowed = () => ['channel', 'brand', 'payment', 'partner', 'day', 'slot', 'hour', 'cuisine'].some(k => S.f[k] != null && S.f[k] !== 'All' && !(Array.isArray(S.f[k]) && !S.f[k].length));
// The dashboard build-up for one kitchen (or the filter's) and dates.
// The expense categories inside an operating-cost line, and the accounts
// inside each (hover text on the statement; "Other" never stands unnamed).
function plLineParts(st, k) {
  if (!st || !st.pf || !['labour', 'occupancy', 'marketing', 'ga'].includes(k)) return '';
  const parts = expCategoryParts(st.pf);
  const cats = Object.entries(st.pf.byCat || {}).filter(([c, v]) => v > 0.5 && FHPnl.lineOfCategory(c) === k).sort((x, y) => y[1] - x[1]);
  if (!cats.length) return '';
  return '\n\nIn this line (dashboard build-up):\n' + cats.map(([c, v]) => `${c}: ${feAmt(v)}` + ((parts[c] || []).length ? ` (${parts[c].slice(0, 4).map(p => p.name).join(', ')}${parts[c].length > 4 ? ', …' : ''})` : '')).join('\n');
}
// Days from one date to another, both included (the tax threshold is pro-rated by it).
function periodDays(from, to) {
  return Math.max(1, Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000) + 1);
}
function pnlStatement(loc, from, to, depreciation) {
  const f = acctFigures(loc, { sel: false, from, to });
  const s = FHPnl.fromDashboard({ net: f.net, orders: f.orders.filter(o => !o.cancelled).length, food: f.cg.foodCogs, packaging: f.cg.packaging, platformTotal: f.platform.total, card: f.platform.card || 0, byCat: f.byCat, depreciation }, { days: periodDays(from, to) });
  s.est = { food: f.cg.estimated || 0, expenses: f.estExp || 0 };
  s.pf = f;
  return s;
}
function renderEbitda() {
  feEnsure(['acct', 'proc']);
  const A = base('ebitda'), O = A.filter(o => !o.cancelled);
  const gross = sum(O, o => o.receiptTotal), disc = sum(O, o => o.discount), net = sum(O, o => o.netSales);
  // receiptTotal/discount include VAT, netSales does not: the gap is VAT,
  // its own line so the bridge from Gross Sales foots.
  const vat = gross - disc - net;
  const pcE = platformCosts(A, ...pcRange());
  const costs = renderCostsBuilder(pcE.total);
  renderZohoCostRef();
  const narrowed = plNarrowed();
  const from = S.f.from, to = S.f.to;
  const wm = fbWholeMonths(from, to);
  const hl = narrowed ? null : fbHeadline(from, to);
  const offE = hl ? hl.m : null;
  const dep = offE ? offE.depreciation : null;
  let st;
  if (!narrowed) st = pnlStatement(S.f.location, from, to, dep);
  else {
    st = FHPnl.compute({ net, food: costs.cogs, packaging: 0, platform: pcE.total - (pcE.card || 0), card: pcE.card || 0, labour: costs.labor, occupancy: costs.occupancy, marketing: 0, ga: costs.controllable + costs.ga, depreciation: null }, { orders: O.length, basis: 'typed' });
    st.source = { net: 'orders', food: 'typed below', packaging: 'typed below', platform: 'bank & contracts', card: 'contract rate', labour: 'typed below', occupancy: 'typed below', marketing: 'typed below', ga: 'typed below' };
  }
  const off = offE ? FHPnl.fromStatements(offE) : null;
  const H = off || st; // headline: official where it applies
  const L = H.lines, R = H.ratios;
  const badge = fbHeadBadge(hl);
  const pcv = v => (v == null ? '–' : pc(v, 1));
  const why = hl && hl.flash ? `${fbFlashWhy(hl)} The dashboard build-up gives ${money(st.lines.ebitda)} EBITDA, reconciled below.` : off ? ` Management accounts for ${fbMonthsLabel(offE.months)} (official); the dashboard build-up gives ${money(st.lines.ebitda)} EBITDA, reconciled below.` : narrowed ? ' Under a brand, channel or other order filter the costs are the figures typed in the cost panel below.' : '';
  const est = !off && !narrowed && (st.est.food || st.est.expenses) ? ` Includes estimates: ${st.est.food ? `food ${money(st.est.food)} at the ${pc(FE.settings.foodCostTarget, 0)} target` : ''}${st.est.food && st.est.expenses ? ', ' : ''}${st.est.expenses ? `regular costs not yet booked ${money(st.est.expenses)}` : ''}.` : '';
  const tipOf = l => FHMetrics.tip(l) + why;
  const drill = () => openEbitdaDrillModal();
  const toTable = () => { const el = $('#plTable'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
  // One sentence with the answer, from the same figures as the tiles below it.
  const plHead = $('#pl-headline');
  if (plHead) {
    const period = from === to ? shortDay(from) : `${shortDay(from)} – ${shortDay(to)}`;
    const flashTxt = hl && hl.flash ? ` Flash estimate for ${esc(feMonthName(hl.flash.months[0]))}.` : '';
    plHead.innerHTML = `<b>${esc(period)}:</b> EBITDA ${money(L.ebitda)} on net sales of ${money(L.net)} (${pcv(R.ebitdaPct)} of net sales).${narrowed ? ' Filtered view.' : ''}${flashTxt}`;
  }
  kpis('kpi-ebitda', [
    ['EBITDA', money(L.ebitda) + badge, false, drill, false, tipOf('EBITDA') + est, 'drill'],
    ['EBITDA Margin %', pcv(R.ebitdaPct) + badge, false, drill, false, tipOf('EBITDA Margin %'), 'drill'],
    ['Net Result', L.netResult == null ? '–' : money(L.netResult) + badge, false, () => fbScrollMgmt(), false, L.netResult == null ? 'Depreciation comes from the management accounts, so the net result shows for whole months they cover.' : tipOf('Net Result'), 'drill'],
    ...(hl && hl.monthEnd ? (() => { const me = FHPnl.fromStatements(hl.monthEnd), mo = feMonthName(hl.monthEnd.months[0]); const t = ` ${mo} as a whole: Net Sales projected by weekday (${money(me.lines.net)}), every cost for the full month on the flash estimate's rules.`; return [
      ['Projected Month-End EBITDA', money(me.lines.ebitda) + ' ' + fbFlashBadge, false, () => fbScrollMgmt(), false, FHMetrics.tip('Projected Month-End EBITDA') + t, 'drill'],
      ['Projected Month-End Net Result', money(me.lines.netResult) + ' ' + fbFlashBadge, false, () => fbScrollMgmt(), false, FHMetrics.tip('Projected Month-End Net Result') + t, 'drill']
    ]; })() : []),
    ['Gross Profit %', pcv(R.gpPct) + badge, false, toTable, false, tipOf('Gross Profit %'), 'nav'],
    ['Contribution %', pcv(R.cmPct) + badge, false, toTable, false, tipOf('Contribution %'), 'nav'],
    ['Prime Cost %', pcv(R.primePct) + badge, false, toTable, false, tipOf('Prime Cost %') + ' Most operators aim for 60–65% or less.', 'nav'],
    ['Food Cost %', pcv(R.foodPct) + badge, false, () => show('procsales'), false, tipOf('Food Cost %') + ` Target ${pc(FE.settings.foodCostTarget, 0)}. Click for Procurement.`, 'nav'],
    ['COGS %', pcv(R.cogsPct) + badge, false, () => show('procsales'), false, tipOf('COGS %'), 'nav'],
    ['Platform Cost %', pcv(R.platformPct) + badge, false, () => show('commission'), false, tipOf('Platform Cost %') + ' Click for Platform Costs.', 'nav'],
    ['Labour %', pcv(R.labourPct) + badge, false, toTable, false, tipOf('Labour %'), 'nav'],
    ['Net Sales', money(L.net) + badge, false, drill, false, tipOf('Net Sales') + why, 'drill'],
    ['Contribution / Order', R.perOrder ? money(R.perOrder.contribution) + badge : '–', false, toTable, false, tipOf('Contribution / Order') + (R.perOrder ? ` Per order: Net Sales ${money(R.perOrder.net)}, variable costs ${money(R.perOrder.variable)}.` : ''), 'nav'],
    ['Break-even Sales', R.breakEven == null ? 'not reachable' : money(R.breakEven) + badge, false, toTable, false, tipOf('Break-even Sales') + (R.breakEven == null ? ' Contribution is negative, so no sales level covers the fixed costs at this margin.' : ` For these dates; ${R.breakEven > L.net ? money(R.breakEven - L.net) + ' more Net Sales needed' : 'already above it'}.`), 'nav'],
    ['Download P&L (PDF)', '⬇ PDF', false, downloadPLPdf, false, 'Download the statement below as a PDF for the current dates and filters', 'download']
  ]);

  // Columns: kitchens (Branch = All, no order filter) or months; then the
  // total, % of Net Sales, and the management accounts where they apply.
  const multiKitchen = !narrowed && pcAll(S.f.location);
  const months = FHEntries.monthsBetween(from.slice(0, 7), to.slice(0, 7));
  const view = narrowed ? 'none' : PL.view === 'month' && months.length > 1 ? 'month' : multiKitchen ? 'kitchen' : 'none';
  let cols = [];
  if (view === 'kitchen') {
    cols = FHEntries.BRANCHES.map(b => ({ h: b, s: pnlStatement(b, from, to, null) }));
    // Costs booked to the group (head office, Branch "Group"), counted only
    // under All: total − kitchens, so the columns add up to the total.
    const ho = {}; let any = false;
    FHPnl.LINES.forEach(l => { if (l.k === 'depreciation' || l.k === 'netResult') return; ho[l.k] = st.lines[l.k] - cols.reduce((a, c) => a + (c.s.lines[l.k] || 0), 0); if (l.kind === 'cost' && Math.abs(ho[l.k]) >= 0.5) any = true; });
    if (any) cols.push({ h: 'Head office', s: { lines: ho }, ho: true });
  }
  if (view === 'month') cols = months.map(m => { const a = from > m + '-01' ? from : m + '-01', e = `${m}-${pad(FHEntries.daysInMonth(m))}`, b = to < e ? to : e; return { h: feMonthName(m) + (a.slice(8) !== '01' || b !== e ? '*' : ''), s: pnlStatement(S.f.location, a, b, null) }; });
  const fmtV = (v, k) => (v == null ? '<span class="muted">–</span>' : `<span class="${v < 0 && (k === 'gp' || k === 'contribution' || k === 'ebitda' || k === 'netResult') ? 'kv-neg' : ''}">${money(v)}</span>`);
  const rowsT = FHPnl.rows(st);
  const offRows = off ? FHPnl.rows(off) : null;
  const sign = r => (r.kind === 'cost' ? '(−) ' : r.kind === 'sub' || r.kind === 'total' ? '= ' : '');
  const cls = r => (r.kind === 'sub' ? 'pl-sub' : r.kind === 'total' ? 'pl-total' : '');
  const pl = $('#plTable');
  if (pl) {
    pl.innerHTML = `<thead><tr><th>Line</th>${cols.map(c => `<th class="cost-amt">${esc(c.h)}</th>`).join('')}<th class="cost-amt">${cols.length ? 'Total' : 'AED'}${off ? ' (dashboard)' : ''}</th><th class="cost-amt">% of Net Sales</th>${off ? `<th class="cost-amt" title="${hl && hl.flash ? esc(fbFlashWhy(hl).trim()) : 'Official management accounts'}">${hl && hl.flash ? 'Mgmt accounts / flash est.' : 'Mgmt accounts'}</th><th class="cost-amt">%</th>` : ''}<th>Source</th></tr></thead><tbody>
      ${rowsT.map((r, i) => `<tr class="${cls(r)}" title="${esc(r.note + plLineParts(st, r.k))}"><td>${sign(r)}${esc(r.label)}</td>${cols.map(c => `<td class="cost-amt">${fmtV(c.s.lines[r.k], r.k)}</td>`).join('')}<td class="cost-amt">${fmtV(r.value, r.k)}</td><td class="cost-amt">${r.pct == null ? '–' : pc(r.pct, 1)}</td>${off ? `<td class="cost-amt">${fmtV(offRows[i].value, r.k)}</td><td class="cost-amt">${offRows[i].pct == null ? '–' : pc(offRows[i].pct, 1)}</td>` : ''}<td class="muted small">${esc(r.source || '')}</td></tr>`).join('')}
    </tbody>`;
  }
  const memo = $('#plMemo');
  if (memo) {
    const sr = st.ratios;
    memo.innerHTML = `Prime cost ${money(st.lines.food + st.lines.packaging + st.lines.labour)} (${pcv(sr.primePct)}) · contribution margin ${pcv(sr.cmPct)} · fixed costs ${money(sr.fixed)} · break-even ${sr.breakEven == null ? 'not reachable' : money(sr.breakEven)}${view === 'month' && cols.some(c => /\*$/.test(c.h)) ? ' · * part of the month' : ''}${est ? ' · ' + esc(est.trim()) : ''}`;
  }
  const vt = $('#plView');
  if (vt) {
    vt.hidden = narrowed;
    vt.innerHTML = `<button type="button" class="pl-v${view !== 'month' ? ' on' : ''}" data-v="kitchen">By kitchen</button><button type="button" class="pl-v${view === 'month' ? ' on' : ''}" data-v="month"${months.length > 1 ? '' : ' disabled title="Pick dates across more than one month"'}>By month</button>`;
    $$('.pl-v', vt).forEach(b => { b.onclick = () => { PL.view = b.dataset.v; render(); }; });
  }
  // Management accounts, reconciliation and break-even (moved from Accounting).
  renderAcctMgmt(hl ? hl.months : wm || months, off && st.pf, offE, '#plMgmt', hl);

  const bridge = [
    { label: 'Gross Sales (incl. VAT)', amount: gross, cls: '' },
    { label: '(−) Discounts', amount: disc, cls: '' },
    { label: '(−) VAT (5%)', amount: vat, cls: '' }
  ];
  lastPL = {
    gross, disc, vat, net: st.lines.net, eb: st.lines.ebitda, statement: st, official: off,
    primeCost: st.lines.food + st.lines.packaging + st.lines.labour,
    from, to, channel: S.f.channel, brand: S.f.brand, location: S.f.location,
    rows: bridge.concat(rowsT.filter(r => r.value != null).map(r => ({ label: sign(r) + r.label, amount: r.value, cls: cls(r), kind: r.kind, k: r.k })))
  };
  const costs2 = { total: st.lines.food + st.lines.packaging + st.lines.labour + st.lines.occupancy + st.lines.marketing + st.lines.ga };
  const dates = uniq(O.map(o => dkey(o.receivedAt))).sort();
  const byDate = {};
  O.forEach(o => {
    const k = dkey(o.receivedAt);
    const row = byDate[k] || (byDate[k] = { net: 0, comm: 0 });
    row.net += o.netSales;
    row.comm += FHCommission.platformCostForOrder(o);
  });
  // Fixed monthly fees, day by day (same filters as the tile).
  if (pcAll(S.f.brand)) dates.forEach(d => { const fx = FHCommission.fixedFees(d, d, pcList(S.f.location), pcList(S.f.channel)).total; if (fx && byDate[d]) byDate[d].comm += fx; });
  // Operating costs are entered as one lump sum for the whole selected
  // period, so they're spread evenly across the days shown here for the
  // trend line; the KPI tile above uses the exact lump-sum total.
  const dailyOtherCosts = dates.length ? costs2.total / dates.length : 0;
  lineChart('c-ebitdatrend', dates, [
    { name: 'Net Sales', color: Y, data: dates.map(d => byDate[d] ? byDate[d].net : 0) },
    { name: 'Platform cost', color: '#e53935', data: dates.map(d => byDate[d] ? byDate[d].comm : 0) },
    { name: 'EBITDA', color: BLUE, data: dates.map(d => { const r = byDate[d] || { net: 0, comm: 0 }; return FHCommission.ebitda(r.net, r.comm, dailyOtherCosts); }) }
  ], { fmt: money });
}

// ================= PAGE: ACCOUNTING (Zoho Books) =================
function openAccountingTrendDrillModal() {
  renderAccountingTrendDrillBody();
  openKpiModal('Income, Expenses & Net Profit — Full History', 'Every month since this org\'s first Zoho Books bill/invoice.');
}
function renderAccountingTrendDrillBody() {
  const body = $('#kpiModalBody');
  const z = S.zoho;
  if (!body || !z) return;
  const { byMonth, coverageStart, partialMonth, firstDay } = grubCenterNetSalesByMonth();
  const rows = (z.trend || []).slice().reverse();
  body.innerHTML = `
    <div class="a-ratecard">
      <table>
        <thead><tr><th>Month</th><th style="text-align:right">Income</th><th style="text-align:right">Expenses</th><th style="text-align:right">Net Profit</th><th style="text-align:right">Net Margin</th></tr></thead>
        <tbody>
          ${rows.map(r => {
            const noData = !coverageStart || r.key < coverageStart;
            const partial = r.key === partialMonth;
            const income = noData ? null : (byMonth[r.key] || 0);
            const netProfit = noData ? null : income - r.expenses;
            return `<tr${noData || partial ? ' style="color:#999;font-style:italic"' : ''}>
            <td style="font-weight:600">${esc(r.label)}${partial ? ` <span class="muted small">(sales from ${esc(firstDay.slice(8))} only)</span>` : ''}</td>
            <td style="text-align:right">${income == null ? 'no GrubCENTER data' : money(income)}</td>
            <td style="text-align:right">${money(r.expenses)}</td>
            <td style="text-align:right;font-weight:600">${netProfit == null ? 'no GrubCENTER data' : money(netProfit)}</td>
            <td style="text-align:right">${income ? pc(netProfit / income, 1) : '–'}</td>
          </tr>`; }).join('')}
        </tbody>
      </table>
      <div class="pl-memo">Income is GrubCENTER Net Sales for that month; Net Profit is Income − Expenses, before Portal Commission. Neither uses Zoho's own income: Zoho holds some aggregator sales invoices, and using both would count sales twice. Expenses are Zoho's own booked figures. A month marked "sales from DD only" has orders for part of the month against a full month of expenses, so its profit is understated. Months marked "no GrubCENTER data" are outside this dashboard's cached order history (a rolling ~45-day window) -- not zero revenue.</div>
    </div>`;
}

function openAccountingCashDrillModal(kind) {
  renderAccountingCashDrillBody(kind);
  const label = kind === 'bank' ? 'Bank' : kind === 'cash' ? 'Cash' : 'Cash & Bank';
  openKpiModal(`${label} Balance — By Account`, `Active ${kind === 'bank' ? 'bank' : kind === 'cash' ? 'cash' : 'bank and cash'} accounts in Zoho Books.`);
}
function renderAccountingCashDrillBody(kind) {
  const body = $('#kpiModalBody');
  const z = S.zoho;
  if (!body || !z) return;
  const rows = (z.bankAccounts || []).filter(a => !kind || a.type === kind);
  body.innerHTML = `
    <div class="a-ratecard">
      <table>
        <thead><tr><th>Account</th><th>Type</th><th style="text-align:right">Balance</th></tr></thead>
        <tbody>
          ${rows.length ? rows.map(a => `<tr>
            <td style="font-weight:600">${esc(a.name)}</td>
            <td>${esc(a.type)}</td>
            <td style="text-align:right">${money(a.balance)} ${esc(a.currency || '')}</td>
          </tr>`).join('') : `<tr><td colspan="3" class="rc-note">No active ${kind || 'bank/cash'} accounts found.</td></tr>`}
        </tbody>
      </table>
    </div>`;
}

function openAccountingAgingDrillModal(kind) {
  renderAccountingAgingDrillBody(kind);
  openKpiModal(kind === 'ar' ? 'Accounts Receivable — Aging & Outstanding Invoices' : 'Accounts Payable — Aging & Outstanding Bills', 'Bucketed by days outstanding, plus every record with a nonzero balance.');
}
function renderAccountingAgingDrillBody(kind) {
  const body = $('#kpiModalBody');
  const z = S.zoho;
  if (!body || !z) return;
  const buckets = (kind === 'ar' ? z.arAging : z.apAging) || [];
  const records = (kind === 'ar' ? z.invoices : z.bills) || [];
  const outstanding = records.filter(x => (+x.balance || 0) > 0).sort((a, b) => (+b.balance || 0) - (+a.balance || 0));
  const who = kind === 'ar' ? 'Customer' : 'Vendor';
  const numberLabel = kind === 'ar' ? 'Invoice #' : 'Bill #';
  body.innerHTML = `
    <div class="a-ratecard">
      <table>
        <thead><tr><th>Aging Bucket</th><th style="text-align:right">Amount</th></tr></thead>
        <tbody>
          ${buckets.length ? buckets.map(b => `<tr><td>${esc(b.label)}</td><td style="text-align:right">${money(b.amount)}</td></tr>`).join('') : '<tr><td colspan="2" class="rc-note">No aging data.</td></tr>'}
        </tbody>
      </table>
    </div>
    <div class="a-ratecard" style="margin-top:14px">
      <table>
        <thead><tr><th>${numberLabel}</th><th>${who}</th><th>Due Date</th><th style="text-align:right">Balance</th></tr></thead>
        <tbody>
          ${outstanding.length ? outstanding.map(x => `<tr>
            <td>${esc(kind === 'ar' ? x.invoice_number : x.bill_number)}</td>
            <td>${esc(kind === 'ar' ? x.customer_name : x.vendor_name)}</td>
            <td>${esc(x.due_date || '')}</td>
            <td style="text-align:right;font-weight:600">${money(x.balance)}</td>
          </tr>`).join('') : `<tr><td colspan="4" class="rc-note">No outstanding ${kind === 'ar' ? 'invoices' : 'bills'}.</td></tr>`}
        </tbody>
      </table>
    </div>`;
}

function openAccountingOverdueDrillModal(kind) {
  renderAccountingOverdueDrillBody(kind);
  openKpiModal(kind === 'invoices' ? 'Overdue Invoices' : 'Overdue Bills', 'Past their due date, per Zoho Books.');
}
function renderAccountingOverdueDrillBody(kind) {
  const body = $('#kpiModalBody');
  const z = S.zoho;
  if (!body || !z) return;
  // Balance + due-date based, not status-based: Zoho relabels an invoice/bill
  // 'partially_paid' once any payment lands, even if it's still outstanding
  // and past due, so a status==='overdue' filter alone silently drops those
  // records. This mirrors the aging drill-down's own balance-based
  // "outstanding" filter just above.
  const todayKey = dkey(Date.now());
  const records = ((kind === 'invoices' ? z.invoices : z.bills) || [])
    .filter(x => (+x.balance || 0) > 0 && (x.due_date || x.date) && (x.due_date || x.date) < todayKey && x.status !== 'draft' && x.status !== 'void' && !/rejected/i.test(x.status || ''))
    .sort((a, b) => (a.due_date || a.date || '').localeCompare(b.due_date || b.date || ''));
  const who = kind === 'invoices' ? 'Customer' : 'Vendor';
  const numberLabel = kind === 'invoices' ? 'Invoice #' : 'Bill #';
  body.innerHTML = `
    <div class="a-ratecard">
      <table>
        <thead><tr><th>${numberLabel}</th><th>${who}</th><th>Due Date</th><th style="text-align:right">Balance</th></tr></thead>
        <tbody>
          ${records.length ? records.map(x => `<tr>
            <td>${esc(kind === 'invoices' ? x.invoice_number : x.bill_number)}</td>
            <td>${esc(kind === 'invoices' ? x.customer_name : x.vendor_name)}</td>
            <td>${esc(x.due_date || '')}</td>
            <td style="text-align:right;font-weight:600">${money(x.balance)}</td>
          </tr>`).join('') : `<tr><td colspan="4" class="rc-note">No overdue ${kind}.</td></tr>`}
        </tbody>
      </table>
    </div>`;
}

// Sums outstanding balance per vendor across all their bills and returns the
// single largest, as "Vendor Name · AED amount" (or a friendly fallback if
// nothing is owed).
function topVendorOwedLabel(z) {
  const byVendor = new Map();
  (z.bills || []).forEach(b => {
    const bal = +b.balance || 0;
    if (bal <= 0 || !b.vendor_name) return;
    byVendor.set(b.vendor_name, (byVendor.get(b.vendor_name) || 0) + bal);
  });
  if (!byVendor.size) return 'None owed';
  const [vendor, amount] = [...byVendor.entries()].sort((a, b) => b[1] - a[1])[0];
  return `${vendor} · ${money(amount)}`;
}

// Generic single-record detail popup, reused for both a Bill row and an
// Invoice row -- shows every field relevant to that record, not just the
// handful of columns visible in the table.
function openRecordDetailModal(kind, record) {
  renderRecordDetailBody(kind, record);
  const title = kind === 'bill' ? `Bill ${record.bill_number || ''}` : `Invoice ${record.invoice_number || ''}`;
  openKpiModal(title, kind === 'bill' ? (record.vendor_name || '') : (record.customer_name || ''));
}
function renderRecordDetailBody(kind, record) {
  const body = $('#kpiModalBody');
  if (!body) return;
  const fields = kind === 'bill'
    ? [['Bill Number', 'bill_number'], ['Vendor', 'vendor_name'], ['Bill Date', 'date'], ['Due Date', 'due_date'], ['Status', 'status'], ['Reference #', 'reference_number'], ['Total', 'total', 'money'], ['Balance Due', 'balance', 'money'], ['Currency', 'currency_code']]
    : [['Invoice Number', 'invoice_number'], ['Customer', 'customer_name'], ['Invoice Date', 'date'], ['Due Date', 'due_date'], ['Status', 'status'], ['Reference #', 'reference_number'], ['Total', 'total', 'money'], ['Balance Due', 'balance', 'money'], ['Currency', 'currency_code']];
  body.innerHTML = `
    <div class="a-ratecard">
      <table>
        <tbody>
          ${fields.map(([label, key, fmt]) => `<tr><td style="font-weight:700;width:160px">${esc(label)}</td><td>${fmt === 'money' ? money(record[key]) : esc(record[key] == null || record[key] === '' ? '–' : record[key])}</td></tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}

// Zoho invoices or bills open today, one row each, so the table adds up to the
// tiles above it (FHEntries.zohoOpenItems). The date range does not filter it.
function renderZohoOpenTable(el, all, kind, today, zohoTotal) {
  if (!el) return;
  const bill = kind === 'bill';
  const open = FHEntries.zohoOpenItems(all, today);
  const name = bill ? 'Bill' : 'Invoice';
  const party = bill ? 'Vendor' : 'Customer';
  const numKey = bill ? 'bill_number' : 'invoice_number';
  const partyKey = bill ? 'vendor_name' : 'customer_name';
  el.className = 'fe-table';
  if (!open.length) {
    const pendAll = FHEntries.zohoPendingItems(all);
    el.innerHTML = `<tbody><tr><td class="rc-note">No open ${bill ? 'supplier bills' : 'customer invoices'} in Zoho Books today.${pendAll.length ? ` ${pendAll.length} pending approval (${feAmt(pendAll.reduce((s, x) => s + (+x.balance || 0), 0))}) are not in the tiles.` : ''}</td></tr></tbody>`;
    return;
  }
  const sumTotal = open.reduce((s, x) => s + (+x.total || 0), 0);
  const sumBal = open.reduce((s, x) => s + (+x.balance || 0), 0);
  const buckets = FHEntries.zohoAgingBuckets(open).filter(b => Math.abs(b.amount) > 0.005);
  const agree = zohoTotal == null || !isFinite(zohoTotal) ? '' : (Math.abs(zohoTotal - sumBal) < 0.5
    ? ' · agrees with the Zoho aging summary'
    : ` · Zoho aging summary ${feAmt(zohoTotal)}, difference ${feAmt(sumBal - zohoTotal)} (items Zoho ages differently)`);
  const pend = FHEntries.zohoPendingItems(all);
  const pendNote = pend.length ? ` · ${pend.length} pending approval, not in the tiles: ${feAmt(pend.reduce((s, x) => s + (+x.balance || 0), 0))}` : '';
  const caption = `<caption class="fe-cap small muted">${open.length} open as of ${shortDay(today)} · ${buckets.map(b => `${esc(b.label)} ${feAmt(b.amount)}`).join(' · ')}${agree}${pendNote}</caption>`;
  el.innerHTML = `${caption}
    <thead><tr><th>${name} #</th><th>${party}</th><th>${name} date</th><th>Due date</th><th class="num">Days overdue</th><th>Aging</th><th>Status</th><th class="num">Total</th><th class="num">Balance</th></tr></thead>
    <tbody>
      ${open.map((x, i) => `<tr data-idx="${i}">
        <td>${esc(x[numKey] || '')}</td>
        <td>${esc(x[partyKey] || '')}</td>
        <td>${shortDay(x.date || '')}</td>
        <td>${shortDay(x._due)}</td>
        <td class="num${x._days > 0 ? ' fe-bad' : ''}">${x._days > 0 ? x._days : '–'}</td>
        <td>${esc(FHEntries.AGE_BUCKETS[x._bucket])}</td>
        <td>${esc(FHEntries.zohoStatusLabel(x.status))}</td>
        <td class="num">${feAmt(x.total)}</td>
        <td class="num">${feAmt(x.balance)}</td>
      </tr>`).join('')}
    </tbody>
    <tfoot><tr class="fe-total"><td colspan="7"><b>Total open</b></td><td class="num">${feAmt(sumTotal)}</td><td class="num"><b>${feAmt(sumBal)}</b></td></tr></tfoot>`;
  el.querySelectorAll('tbody tr').forEach(tr => {
    const r = open[+tr.dataset.idx];
    tr.onclick = () => openRecordDetailModal(kind, r);
  });
}
function liveCurrentMonthKey() {
  const now = dubaiDate(Date.now());
  return `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}`;
}

// GrubCENTER Net Sales summed per calendar month ('YYYY-MM', Dubai-local,
// same key format as z.trend's monthRange().key), across the order history
// held in S.orders -- used to stand in for Zoho's own "Income", which is
// always ~0 for this org (no sales invoices booked in Zoho).
//
// S.orders only holds a rolling window of GrubCENTER history (45 days by
// default -- see server.js's daysAgo(45)), while Zoho's own expense trend
// can reach back to the org's book-opening month. So this also returns
// coverageStart: the earliest month S.orders actually has order data for.
// A trend month before that isn't "zero revenue" -- it's simply outside
// what this dashboard has cached, and callers should show that distinctly
// (e.g. "–") rather than a misleading hard 0.
function grubCenterNetSalesByMonth() {
  const byMonth = {};
  let minKey = null, firstDay = null;
  S.orders.forEach(o => {
    const d = dkey(o.receivedAt), k = d.slice(0, 7);
    if (minKey === null || k < minKey) minKey = k;
    if (firstDay === null || d < firstDay) firstDay = d;
    if (o.cancelled) return;
    byMonth[k] = (byMonth[k] || 0) + (o.netSales || 0);
  });
  // The first loaded month is only partly covered when the order history
  // starts after its 1st: its income is part-month against a full month of
  // Zoho expenses, so its profit must not be read as that month's result.
  const partialMonth = minKey && firstDay > minKey + '-01' ? minKey : null;
  return { byMonth, coverageStart: minKey, partialMonth, firstDay };
}

// GrubCENTER's own Net Sales and portal commission for the current month --
// the revenue side Zoho Books never records (this org books vendor bills but
// no sales invoices), computed straight from order data like every other
// page already does.
// Accounting follows the date filter by whole calendar months: Zoho reports
// profit and loss by month, so the P&L tiles cover every month the range
// touches (order sales for the same months, so the two sides match).
function acctMonths() {
  const [from, to] = feRange();
  return FHEntries.monthsBetween(from.slice(0, 7), to.slice(0, 7)).slice(-24);
}
const acctMonthsLabel = ms => (ms.length === 1 ? feMonthName(ms[0]) : `${feMonthName(ms[0])} – ${feMonthName(ms[ms.length - 1])}`);
const feMonthName = m => new Date(m + '-01T00:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', month: 'short', year: 'numeric' });
// Zoho expenses for the months, from its monthly trend; months it has no
// figure for are listed in `missing`.
function zohoExpensesFor(z, months) {
  const t = (z && z.trend) || [];
  const have = t.filter(x => months.includes(x.key));
  return { value: have.reduce((s, x) => s + (+x.expenses || 0), 0), missing: months.filter(m => !t.some(x => x.key === m)) };
}
function grubCenterMonthFigures(loc, months) {
  const set = new Set(months || acctMonths());
  const A = S.orders.filter(o => set.has(dkey(o.receivedAt).slice(0, 7)) && (!loc || loc === 'All' || o.location === loc)), O = A.filter(o => !o.cancelled);
  const ms = [...set].sort();
  return {
    netSales: sum(O, o => o.netSales),
    commission: ms.length ? platformCosts(A, ms[0] + '-01', monthEndKey(ms[ms.length - 1]), { locs: !loc || loc === 'All' ? null : [loc], channels: null, brand: 'All' }).total : 0
  };
}



// Recursively renders a Zoho report tree (Balance Sheet, same shape as P&L)
// as an indented table -- unlike flattenPL()'s name->total lookup, the
// Balance Sheet drill shows the FULL hierarchy, not just a couple of totals,
// so depth/indentation needs to be visible to the reader.
function renderReportTreeRows(rows, depth) {
  depth = depth || 0;
  return (rows || []).map(r => {
    const label = r.total_label || r.name;
    const isTotal = !!r.total_label;
    const row = `<tr${isTotal ? ' style="font-weight:700;background:#f7f3e4"' : ''}>
      <td style="padding-left:${10 + depth * 16}px">${esc(label)}</td>
      <td style="text-align:right">${money(r.total)}</td>
    </tr>`;
    const children = (r.account_transactions && r.account_transactions.length) ? renderReportTreeRows(r.account_transactions, depth + 1) : '';
    return row + children;
  }).join('');
}

function openBalanceSheetDrillModal() {
  renderBalanceSheetDrillBody();
  openKpiModal('Balance Sheet (As of Today)', 'Assets, Liabilities & Equity, per Zoho Books.');
}
function renderBalanceSheetDrillBody() {
  const body = $('#kpiModalBody');
  const bs = S.zoho && S.zoho.balanceSheet;
  if (!body || !bs) return;
  body.innerHTML = `
    ${bs.balanced === false ? `<div class="costs-range-banner">⚠ Zoho's reported Total Assets (${money(bs.totalAssets)}) don't equal Total Liabilities + Total Equity (${money(bs.totalLiabilities + bs.totalEquity)}). Check the source report in Zoho Books.</div>` : ''}
    <div class="a-ratecard">
      <table>
        <thead><tr><th>Account</th><th style="text-align:right">Amount</th></tr></thead>
        <tbody>${renderReportTreeRows(bs.tree)}</tbody>
      </table>
    </div>`;
}

let acctProfitParts = null;
// What Zoho has not booked for the months (payroll and rent), for tooltips.
function acctMissingNote(months) {
  const t = ((S.zoho && S.zoho.trend) || []).filter(x => months.includes(x.key) && x.accounts);
  if (!t.length) return '';
  const names = t.flatMap(x => (x.accounts.opex || []).concat(x.accounts.nonop || [])).map(a => FHEntries.zohoAccountCategory(a.name));
  const miss = ['Salaries & Staff', 'Rent'].filter(c => !names.includes(c));
  return miss.length ? ` Zoho has no ${miss.join(' or ').toLowerCase()} booked for these months.` : '';
}
// A month whose booked costs are under half the 3 months before it.
function acctLowBooking(z, months) {
  const tr = (z && z.trend) || [];
  const notes = months.map(m => {
    const i = tr.findIndex(t => t.key === m);
    const prev = tr.slice(Math.max(0, i - 3), i).filter(t => t.expenses > 0);
    if (i < 0 || prev.length < 2) return null;
    const avg = prev.reduce((a, t) => a + t.expenses, 0) / prev.length;
    return tr[i].expenses < avg / 2 ? `${feMonthName(m)} has ${money(tr[i].expenses)} of costs booked in Zoho against ${money(avg)} a month before it: bills may not be booked yet.` : null;
  }).filter(Boolean);
  return notes.length ? ' ' + notes.join(' ') : '';
}
// Zoho balances that need attention (accounts in the red, aggregator
// accounts not booked lately).
function acctDataChecks(z) {
  const out = [];
  const neg = (z.bankAccounts || []).filter(a => a.balance < -0.5);
  if (neg.length) out.push(`${neg.map(a => `${a.name.trim()} ${money(a.balance)}`).join(', ')} ${neg.length === 1 ? 'is' : 'are'} below zero in Zoho: payments recorded without the money coming in.`);
  const act = FE.zoho.payouts && FE.zoho.payouts.lastActivity;
  if (act) {
    const old = Object.entries(act).filter(([, d]) => d < addDays(feToday(), -14));
    if (old.length) out.push(`Sales accounts not booked in Zoho since ${old.map(([c, d]) => `${c === 'Cash' ? 'Cash A/c' : c} ${shortDay(d)}`).join(', ')}: their daily sales and payouts are missing after that.`);
  }
  const st = FE.zoho.state;
  if (st && st.pending) out.push(`Reading bill lines from Zoho: ${cnt(st.total - st.pending)} of ${cnt(st.total)} bills so far; purchases fill in over the next syncs.`);
  // An expense account below zero in a recent month (a reversal or a credit
  // booked to the wrong side) lowers that month's costs and raises profit.
  const negAcc = [];
  (z.trend || []).slice(-3).forEach(t => ['cogs', 'opex', 'nonop'].forEach(k => ((t.accounts || {})[k] || []).forEach(a => { if (a.amount < -0.5) negAcc.push(`${a.name} ${money(a.amount)} (${t.label || t.key})`); })));
  if (negAcc.length) out.push(`${negAcc.join(', ')} ${negAcc.length === 1 ? 'is' : 'are'} below zero in Zoho's P&L: a reversal or credit booked against an expense, which lowers costs and raises profit until corrected.`);
  const nk = FHEntries.zohoNoKitchen(z.bills);
  if (nk.count) out.push(`${cnt(nk.count)} bill${nk.count === 1 ? '' : 's'} (AED ${feAmt(nk.amount)}) sit at a Zoho location that names no kitchen (${nk.locations.join(', ')}): counted as Motor City. Set the location to "- MC" or "- J" in Zoho so each lands in the right kitchen.`);
  if (FE.dupTyped.length) out.push(`${FE.dupTyped.length} typed purchase${FE.dupTyped.length === 1 ? '' : 's'} match a Zoho bill (same supplier and invoice) and ${FE.dupTyped.length === 1 ? 'is' : 'are'} left out to avoid counting twice.`);
  return out;
}
// Management accounts (Finance workbooks) as the official figures for the
// months they cover (the user chose this, 7 Dec 2026). Group-level: only with
// both kitchens and no brand or channel filter. null = use the dashboard's own
// build-up. The dashboard's profit has no depreciation, so it maps to EBITDA.
function fbGroupOk(opts = {}) {
  if (opts.group) return true;
  if (!pcAll(S.f.location) && !(Array.isArray(S.f.location) && FHEntries.BRANCHES.every(b => S.f.location.includes(b)))) return false;
  return pcAll(S.f.brand) && pcAll(S.f.channel);
}
// The statements as the official figures see them: each month with the HR
// estimate of gratuity and leave earned added (FHBooks.withProvision). Asks for
// the HR roster once when the PIN is in memory; the page redraws when it lands.
function fbStatements() {
  const d = fbDoc('statements');
  if (!d || !d.months) return d;
  if (!HR.roster && !HR.loading && hrPin() && !FIN.hrTried) (FIN.hrTried = true, hrLoad()).then(() => render());
  const months = {};
  Object.keys(d.months).forEach(m => { months[m] = FHBooks.withProvision(d.months[m], prProvision(m)); });
  return Object.assign({}, d, { months });
}
function fbOfficial(months, opts = {}) {
  if (!fbGroupOk(opts)) return null;
  return FHBooks.monthsSum(fbStatements(), months);
}
// Whole calendar months exactly covered by from..to, or null.
function fbWholeMonths(from, to) {
  if (!from || !to || from.slice(8) !== '01') return null;
  const last = to.slice(0, 7);
  if (to !== `${last}-${pad(FHEntries.daysInMonth(last))}`) return null;
  return FHEntries.monthsBetween(from.slice(0, 7), last);
}
const fbMonthsLabel = ms => (ms.length === 1 ? feMonthName(ms[0]) : `${feMonthName(ms[0])} – ${feMonthName(ms[ms.length - 1])}`);
const fbBadge = '<small class="kv-note">mgmt accounts</small>';
const fbFlashBadge = '<small class="kv-note kv-flash">flash est.</small>';
// The headline statement for the dates (the user chose it, 8 Dec 2026):
// the management accounts where they cover every month; for a range that
// ends in the month after them (starting on a month's first day and running
// to that month's end, or to today), those months plus a flash estimate of
// the last one (FHBooks.flashMonth); else null (the dashboard's build-up).
// Returns { m (monthsSum shape), months, flash, monthEnd } or null.
function fbHeadline(from, to, opts = {}) {
  if (!from || !to) return null;
  const wm = fbWholeMonths(from, to);
  const off = wm ? fbOfficial(wm, opts) : null;
  if (off) return { m: off, months: wm, flash: null, monthEnd: null };
  if (from.slice(8) !== '01' || !fbGroupOk(opts)) return null;
  const stm = fbStatements();
  if (!stm || !stm.months) return null;
  const today = feToday();
  const months = FHEntries.monthsBetween(from.slice(0, 7), to.slice(0, 7));
  const last = months[months.length - 1];
  const end = `${last}-${pad(FHEntries.daysInMonth(last))}`;
  const through = to < today ? to : today;
  if (stm.months[last] || months.slice(0, -1).some(m => !stm.months[m]) || through < last + '-01') return null;
  if (to !== end && to !== today) return null;
  const inp = fbFlashInput(last, through);
  const flash = FHBooks.flashMonth(stm, last, inp);
  if (!flash) return null;
  const monthEnd = flash.partial ? FHBooks.flashMonth(stm, last, inp, { monthEnd: true }) : null;
  return { m: FHBooks.monthsSum(FHBooks.withFlash(stm, flash), months), months, flash, monthEnd };
}
// What the flash estimate takes from the dashboard for month m up to
// `through`: Net Sales by statements revenue line, orders, cost of goods
// from bills and counts (not the food-cost target), platform costs, the HR
// sheet's pay, and the weekday projection to month end. Both kitchens.
const FLASH_REV = { Talabat: 'talabat', 'Keeta 2.0': 'keeta', Deliveroo: 'deliveroo', Careem: 'careem', Noon: 'noon' };
function fbFlashInput(m, through) {
  const key = ['flash', m, through, FE.ver, S.orders.length, (FB.docs.statements && FB.docs.statements.savedAt) || 0, JSON.stringify(prProvision(m))].join('|');
  if (FIN.cache[key]) return FIN.cache[key];
  const from = m + '-01';
  const O = S.orders.filter(o => { if (o.cancelled) return false; const d = dkey(o.receivedAt); return d >= from && d <= through; });
  const revenue = { talabat: 0, keeta: 0, deliveroo: 0, careem: 0, noon: 0, direct: 0 };
  O.forEach(o => { revenue[FLASH_REV[o.channel] || 'direct'] += o.netSales || 0; });
  const pf = acctFigures('All', { sel: false, from, to: through });
  const live = through === feToday();
  const all = S.orders.filter(o => !o.cancelled);
  const proj = live ? weekdayProjection(all, through) : null;
  const projO = live ? weekdayProjection(all, through, () => 1) : null;
  const act = FE.settings && FE.settings.payrollActual;
  const inp = {
    through, revenue, orders: O.length,
    food: Math.max(0, (pf.cg.foodCogs || 0) - (pf.cg.estimated || 0)), packaging: pf.cg.packaging || 0,
    // Card fees stay out: the statements carry them in bank charges, which
    // the flash takes from the history (median), so they would count twice.
    platform: pf.platform ? pf.platform.total - (pf.platform.card || 0) : null,
    payroll: act && act[m] != null && isFinite(act[m]) ? +act[m] : null,
    provision: prProvision(m),
    projectedNet: proj ? proj.value : null, projectedOrders: projO ? projO.value : null
  };
  FIN.cache[key] = inp;
  return inp;
}
const fbHeadBadge = hl => (hl ? ' ' + (hl.flash ? fbFlashBadge : fbBadge) : '');
// One line on where a flash estimate's figures come from (tooltips).
function fbFlashWhy(hl) {
  if (!hl || !hl.flash) return '';
  const f = hl.flash, b = f.basis, mo = feMonthName(f.months[0]);
  return ` Flash estimate for ${mo}${f.partial ? ` (${f.elapsed} of ${f.dim} days)` : ''}, built like the management accounts until they cover it: revenue from orders; food ${b.food}; packaging ${b.packaging}; platform ${b.aggregator}; salaries ${b.payroll}; other costs ${b.rent.replace(/,.*/, '')}; depreciation ${b.depreciation}.${hl.months.length > 1 ? ` ${fbMonthsLabel(hl.months.slice(0, -1))} are the management accounts.` : ''}`;
}
// Management accounts panel (P&L by month, reconciliation, break-even, balance sheet, cash flow) on Profit & Loss.
function renderAcctMgmt(months, pf, off, hostSel = '#plMgmt', hl = null) {
  // Whole AED with thousands separators (no K), so the month columns line up.
  const mny = v => (isNum(v) ? (v < 0 ? '-' : '') + Math.round(Math.abs(+v)).toLocaleString('en-US') : '–');
  const el = $(hostSel);
  if (!el) return;
  const stm0 = fbStatements();
  el.hidden = !stm0;
  if (!stm0) return;
  // A flash estimate (fbHeadline) adds its month as a column ("to date") and,
  // for the month in progress, a month-end column after it.
  const stm = hl && hl.flash ? FHBooks.withFlash(stm0, hl.flash) : stm0;
  const fm = hl && hl.flash ? hl.flash.months[0] : null;
  const ME = fm + ' end';
  const mon = Object.assign({}, stm.months);
  if (hl && hl.monthEnd) mon[ME] = hl.monthEnd;
  const lab = m => (m === ME ? `${feMonthName(fm)} · month-end (est.)` : m === fm ? `${feMonthName(fm)}${hl.flash.partial ? ' · to date' : ''} (est.)` : feMonthName(m));
  const all = Object.keys(mon).sort();
  const sel = months.filter(m => stm.months[m]);
  const tot = sel.length ? FHBooks.monthsSum(stm, sel) : null;
  const pcv = (v, base) => (base ? pc(v / base, 1) : '–');
  const neg = v => (Math.abs(v) < 0.005 ? '<span class="muted">–</span>' : `<span class="${v < 0 ? 'kv-neg' : ''}">${mny(v)}</span>`);
  const one = sel.length === 1;
  const col = m => `<th class="num${sel.includes(m) ? ' mg-sel' : ''}${mon[m].estimate ? ' mg-est' : ''}"${mon[m].estimate ? ` title="${esc(fbFlashWhy(hl).trim())}"` : ''}>${esc(lab(m))}</th>`;
  // Corporate income tax estimate: the P&L statement's rule (FHPnl.corporateTax) per month; the Total column sums the selected months.
  const taxOf = m => (m ? FHPnl.corporateTax(mon[m].ebitda - mon[m].depreciation, FHEntries.daysInMonth(m.slice(0, 7))) || 0 : sel.reduce((a, s) => a + taxOf(s), 0));
  const L = [
    ['Revenue', null, 'h'],
    ...[['talabat', 'Talabat'], ['keeta', 'Keeta'], ['deliveroo', 'Deliveroo'], ['careem', 'Careem'], ['noon', 'Noon'], ['direct', 'Direct (take-away, pick-up, dine-in)']].map(([k, l]) => [l, x => x.revenue[k], 'i']),
    ['Total revenue', x => x.revenue.total, 't'],
    ['Food & beverage', x => -(x.cogs.food + (x.cogs.inventory || 0)), 'i'],
    ['Packaging & consumables', x => -x.cogs.packaging, 'i'],
    ['Gross profit', x => x.grossProfit, 't'],
    ...Object.keys(FHBooks.OPEX_LABEL).map(k => [FHBooks.OPEX_LABEL[k], x => -(x.opex[k] || 0), 'i']),
    ['EBITDA', x => x.ebitda, 't'],
    ['Depreciation', x => -x.depreciation, 'i'],
    ['Corporate income tax (est.)', (x, m) => -taxOf(m), 'i'],
    ['Net result after tax (est.)', (x, m) => x.net - taxOf(m), 't'],
    ['Orders', x => x.orders, 'n']
  ];
  const plRows = L.map(([label, f, kind]) => {
    if (kind === 'h') return `<tr class="mg-h"><td colspan="${all.length + (one ? 2 : 3)}">${label}</td></tr>`;
    const cells = all.map(m => `<td class="num${sel.includes(m) ? ' mg-sel' : ''}${mon[m].estimate ? ' mg-est' : ''}">${kind === 'n' ? cnt(f(mon[m], m)) : neg(f(mon[m], m))}</td>`).join('');
    const t = tot ? f(tot) : null;
    return `<tr class="${kind === 't' ? 'fe-total' : ''}"><td>${kind === 'i' ? '&nbsp;&nbsp;' : ''}${esc(label)}</td>${cells}${one ? '' : `<td class="num mg-sel">${t == null ? '–' : kind === 'n' ? cnt(t) : neg(t)}</td>`}<td class="num muted">${t == null || kind === 'n' ? '' : pcv(t, tot.revenue.total)}</td></tr>`;
  }).join('');
  const selLabel = sel.length ? fbMonthsLabel(sel) : '';
  let rec = '';
  if (off && pf) {
    const r = FHBooks.reconcileLines({ net: pf.net, food: pf.cg.foodCogs, packaging: pf.cg.packaging, platform: pf.commission, byCat: pf.byCat }, off);
    rec = `<h4 class="mg-t">Dashboard build-up vs management accounts${fm ? ' (flash estimate)' : ''} · ${esc(selLabel)}</h4>
      ${fm ? `<p class="small muted">${esc(feMonthName(fm))} is not in the statements yet, so its column is the flash estimate built on their basis; the differences below are what the estimate adds to the dashboard's build-up (accruals for utilities, IT and professional fees, visa and labour, depreciation).</p>` : ''}
      <p class="small muted">The dashboard's own figure is built from orders, bank settlements, Zoho bills and entries; the management accounts are the accountant's accrual figures and are the official ones for these months. Difference = effect on profit (negative: the statements carry the higher cost or the lower revenue).</p>
      <table class="fe-table mg-tbl"><thead><tr><th>Line</th><th class="num">Dashboard</th><th class="num">Management accounts</th><th class="num">Effect on profit</th><th>Why they differ</th></tr></thead><tbody>${
        r.lines.map(l => `<tr><td>${esc(l.k)}</td><td class="num">${mny(l.dash)}</td><td class="num">${mny(l.stmt)}</td><td class="num">${neg(l.diff)}</td><td class="small muted">${esc(l.why)}</td></tr>`).join('')
      }<tr class="fe-total"><td>Profit before depreciation (EBITDA)</td><td class="num">${neg(r.dashProfit)}</td><td class="num">${neg(r.ebitda)}</td><td class="num">${neg(r.ebitda - r.dashProfit)}</td><td class="small muted">${Math.abs(r.unexplained) >= 1 ? `${mny(r.unexplained)} in statement lines not listed above` : 'Every statement line is listed above'}</td></tr>
      <tr><td>Depreciation</td><td class="num muted">not in the dashboard</td><td class="num">${neg(-r.depreciation)}</td><td></td><td class="small muted">Fit-out and equipment, written off over their life</td></tr>
      <tr class="fe-total"><td>Net result</td><td class="num">${neg(r.dashProfit)}</td><td class="num">${neg(r.net)}</td><td class="num">${neg(r.net - r.dashProfit)}</td><td></td></tr></tbody></table>`;
  }
  let cs = '';
  const c = tot && FHBooks.costStructure(tot);
  if (c) {
    const n = sel.length;
    cs = `<h4 class="mg-t">Cost structure and break-even · ${esc(selLabel)}${n > 1 ? ' (per month)' : ''}</h4>
      <div class="mg-cs">
        <div><span>Revenue</span><b>${mny(c.revenue / n)}</b></div>
        <div><span>Variable costs <small>(food, packaging, platform)</small></span><b>${mny(c.variable / n)}</b><small>${pc(c.variable / c.revenue, 1)} of revenue</small></div>
        <div><span>Contribution</span><b class="${c.contribution < 0 ? 'kv-neg' : ''}">${mny(c.contribution / n)}</b><small>${pc(c.cmRate, 1)} of revenue</small></div>
        <div><span>Fixed costs <small>(before depreciation)</small></span><b>${mny(c.fixed / n)}</b></div>
        <div><span>Break-even revenue</span><b>${c.breakEven ? mny(c.breakEven / n) : 'not reachable'}</b><small>${c.breakEven ? `${mny(c.breakEven / n - c.revenue / n)} more a month at this margin` : 'variable costs exceed revenue'}</small></div>
        <div><span>Per order</span><b>${c.aov != null ? mny(c.aov) : '–'}</b><small>${c.perOrderVariable != null ? `revenue, of which ${mny(c.perOrderVariable)} variable cost` : ''}</small></div>
      </div>
      <p class="small muted">Break-even = fixed costs ÷ contribution margin. A higher margin (lower platform cost or food cost) lowers it faster than more volume does.</p>`;
  }
  const bs = stm.balance || { dates: [], lines: [] };
  const bsT = bs.dates.length ? `<h4 class="mg-t">Balance sheet</h4><div class="tbl-wrap"><table class="fe-table mg-tbl"><thead><tr><th>Line</th>${bs.dates.map(d => `<th class="num">${esc(shortDay(d))} ${d.slice(2, 4)}</th>`).join('')}</tr></thead><tbody>${
    bs.lines.map(l => `<tr class="${l.total ? 'fe-total' : ''}"><td>${l.total ? '' : '&nbsp;&nbsp;'}${esc(l.label)}</td>${l.values.map(v => `<td class="num">${v == null ? '' : neg(v)}</td>`).join('')}</tr>`).join('')
  }</tbody></table></div>` : '';
  const cf = stm.cashflow || { periods: [], lines: [] };
  const cfT = cf.periods.length ? `<h4 class="mg-t">Cash flow</h4><div class="tbl-wrap"><table class="fe-table mg-tbl"><thead><tr><th>Line</th>${cf.periods.map(p => `<th class="num">${esc(p)}</th>`).join('')}</tr></thead><tbody>${
    cf.lines.map(l => { const t = /^net |^cash and cash/i.test(l.label); return `<tr class="${t ? 'fe-total' : ''}"><td>${t ? '' : '&nbsp;&nbsp;'}${esc(l.label)}</td>${cf.periods.map(p => `<td class="num">${l.values[p] == null ? '' : neg(l.values[p])}</td>`).join('')}</tr>`; }).join('')
  }</tbody></table></div>` : '';
  el.innerHTML = `<div class="ph">Management Accounts <span class="muted small">(accrual basis, ${esc(fbMonthsLabel(Object.keys(stm0.months).sort()))}${fm ? ` + ${esc(feMonthName(fm))} flash estimate` : ''}; as of ${esc(FHBooks.asOfOf('statements', stm0))}; ${esc((FB.docs.statements && FB.docs.statements.fileName) || '')})</span></div>
    <div class="pb mg-body">
      ${fm ? `<p class="small muted"><b>${esc(feMonthName(fm))} (est.)</b> is a flash estimate on the statements' basis until they cover it:${esc(fbFlashWhy(hl).replace(/^ Flash estimate for [^:]*:/, ''))}</p>` : ''}
      ${off ? '' : `<p class="small muted">${sel.length ? 'Part of the selected months is not in the statements, so the tiles above use the dashboard\'s own build-up.' : 'The selected months are not in the statements yet, so the tiles above use the dashboard\'s own build-up.'}</p>`}
      <h4 class="mg-t">Profit &amp; loss by month</h4>
      <div class="tbl-wrap"><table class="fe-table mg-tbl"><thead><tr><th>AED</th>${all.map(col).join('')}${one ? '' : `<th class="num mg-sel">${sel.length ? esc(selLabel) : 'Selected'}</th>`}<th class="num">% of revenue${one ? ` · ${esc(selLabel)}` : ''}</th></tr></thead><tbody>${plRows}</tbody></table></div>
      ${rec}${cs}${bsT}${cfT}
    </div>`;
}
// Management accounts live on Profit & Loss (#pnl).
const fbScrollMgmt = () => { const go = () => { const el = $('#plMgmt'); if (el && !el.hidden) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }; if (S.page !== 'ebitda') { show('ebitda'); setTimeout(go, 500); } else go(); };
// ---------- Zoho Books pieces (Accounting was retired, Dec 2026) ----------
// Cash, owed and balance-sheet tiles as of today, and the aging charts and
// bill / invoice tables, now on Cash & Receivables; the sync line on
// Finance Overview. Profit lives on Profit & Loss (one statement, FHPnl).
function zohoCashTiles() {
  const z = S.zoho;
  const has = z && z.lastSync;
  const drill = fn => (has ? fn : null);
  const bankOnly = has ? (z.bankAccounts || []).filter(a => a.type === 'bank').reduce((s2, a) => s2 + (+a.balance || 0), 0) : 0;
  const cashOnly = has ? (z.bankAccounts || []).filter(a => a.type === 'cash').reduce((s2, a) => s2 + (+a.balance || 0), 0) : 0;
  const bs = has && z.balanceSheet;
  return [
    ['Bank Balance', has ? money(bankOnly) : '–', false, drill(() => openAccountingCashDrillModal('bank')), false, 'Sum of all active bank account balances in Zoho Books, today. Click for each account.', 'drill'],
    ['Cash', has ? money(cashOnly) : '–', false, drill(() => openAccountingCashDrillModal('cash')), false, 'Sum of all active cash account balances in Zoho Books, today. Click for each account.', 'drill'],
    ['A/R Outstanding', has ? money(z.ar) : '–', false, drill(() => openAccountingAgingDrillModal('ar')), false, 'Unpaid customer invoices in Zoho Books today (aging summary). Aggregator payouts are tracked separately under Aggregator Outstanding. Click for the aging and the invoices.', 'drill'],
    ['A/P Outstanding', has ? money(z.ap) : '–', false, drill(() => openAccountingAgingDrillModal('ap')), false, 'Unpaid supplier bills in Zoho Books today (aging summary). Click for the aging and the bills.', 'drill'],
    ['Overdue Invoices', has ? (z.overdueInvoices.count ? `${z.overdueInvoices.count} · ${money(z.overdueInvoices.amount)}` : 'None') : '–', false, drill(() => openAccountingOverdueDrillModal('invoices')), false, 'Invoices past their due date: count and balance. Click to list them.', 'drill'],
    ['Overdue Bills', has ? money(z.overdueBills.amount) : '–', false, drill(() => openAccountingOverdueDrillModal('bills')), false, `Balance of ${has ? z.overdueBills.count : 0} supplier bill(s) past their due date. Click to list them.`, 'drill'],
    ['Top Vendor Owed', has ? topVendorOwedLabel(z) : '–', true, drill(() => openAccountingAgingDrillModal('ap')), false, 'The supplier with the largest unpaid balance. Click for the A/P breakdown.', 'drill'],
    ['Total Assets', bs ? money(z.balanceSheet.totalAssets) : '–', false, bs ? openBalanceSheetDrillModal : null, false, 'Total assets on the Zoho balance sheet, today. Click for the breakdown.', 'drill'],
    ['Total Liabilities', bs ? money(z.balanceSheet.totalLiabilities) : '–', false, bs ? openBalanceSheetDrillModal : null, false, 'Total liabilities on the Zoho balance sheet, today. Click for the breakdown.', 'drill'],
    ['Total Equity', bs ? money(z.balanceSheet.totalEquity) : '–', false, bs ? openBalanceSheetDrillModal : null, false, "Total equity on the Zoho balance sheet, today (Zoho's own figure, checked against assets − liabilities). Click for the breakdown.", 'drill']
  ];
}
function renderZohoOwedPanels() {
  const z = S.zoho;
  if (!z || !z.lastSync) {
    ['c-araging', 'c-apaging'].forEach(id => mk(id, { __empty: true, __emptyText: z && z.configured === false ? 'Zoho Books is not configured on this server.' : 'Waiting for the first Zoho Books sync…' }));
    return;
  }
  const aging = (id, list, color, name, none) => ((list || []).some(b => +b.amount)
    ? hbar(id, list.map(b => ({ k: b.label, v: b.amount })), { fmt: money, color, name })
    : mk(id, { __empty: true, __emptyText: none }));
  aging('c-araging', z.arAging, Y, 'A/R', 'Nothing owed to FoodHive on Zoho invoices today.');
  aging('c-apaging', z.apAging, '#e53935', 'A/P', 'Nothing owed to suppliers today.');
  const today = feToday();
  renderZohoOpenTable($('#acctBillsTable'), z.bills, 'bill', today, z.ap);
  renderZohoOpenTable($('#acctInvoicesTable'), z.invoices, 'invoice', today, z.ar);
}
function zohoSyncLine() {
  const z = S.zoho, el = $('#acctLastSync');
  if (!el) return;
  if (!z || !z.lastSync) { el.textContent = z && z.configured === false ? 'Zoho Books is not configured on this server.' : 'Waiting for the first Zoho Books sync…'; return; }
  const mins = Math.max(0, Math.round((Date.now() - z.lastSync) / 60000));
  el.textContent = `Zoho Books synced ${mins < 1 ? 'just now' : mins + 'm ago'} · ${z.currency || 'AED'} · cash, owed and balance sheet are as of today`;
}

// ================= PAGE: TARGETS & GROWTH =================
// Company and channel monthly targets. There are no brand targets. Targets are
// entered by the user and kept per browser, keyed by YYYY-MM. Channel targets
// are auto-split from the company target by margin-weighted sales share; any
// channel the user edits is locked as manual. Rules live in growth.js (FHGrowth).
const TARGETS_KEY = 'fh_targets_v1';
const EMPTY_MONTH_TARGETS = () => ({ company: { sales: 0, orders: 0 }, channels: {} });
const RAG_LABEL = { on: 'On track', risk: 'At risk', off: 'Off track', none: 'No target' };
const ragChip = r => `<span class="rag rag-${r}">${RAG_LABEL[r]}</span>`;
const STANCE_CLASS = { 'Push volume': 'st-push', 'Protect margin': 'st-protect', 'Fix first': 'st-fix', 'Balanced': 'st-bal' };
let allTargets = (() => { try { const raw = localStorage.getItem(TARGETS_KEY); return raw ? JSON.parse(raw) : {}; } catch (_) { return {}; } })();
let tgtMonth = null;
let tgtLast = null;
// Click-to-detail registry: data-tgt keys on clickable elements map to a detail
// shown in the shared KPI modal. Rebuilt on every render.
let tgtDetail = {};
let tgtChartDays = [];
function openTgtDetail(key) {
  const d = tgtDetail[key];
  if (!d) return;
  openKpiModal(d.title, d.subtitle);
  $('#kpiModalBody').innerHTML = d.html || '';
}
const detTable = rows => `<table class="det-table"><tbody>${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(String(v))}</td></tr>`).join('')}</tbody></table>`;
function saveTargets() {
  try { localStorage.setItem(TARGETS_KEY, JSON.stringify(allTargets)); } catch (_) {}
}
function monthTargetsOf(mKey) { return allTargets[mKey] || EMPTY_MONTH_TARGETS(); }
function latestKey() { let m = -Infinity; for (const o of S.orders) if (o.receivedAt > m) m = o.receivedAt; return isFinite(m) ? dkey(m) : null; }

// Targets are company-wide, so this page scopes only by the channel filter.
// Brand and location filters set elsewhere are not applied here.
function tgtOrders() { return S.orders.filter(o => eq(o.channel, S.f.channel)); }

// Target for the current selection: the company target, or the sum of the
// selected channels' targets when a channel filter is set.
function targetForSelection(mt) {
  const f = S.f;
  if (f.channel === 'All') return { ...mt.company, scope: 'Company' };
  const keys = Array.isArray(f.channel) ? f.channel : [f.channel];
  const t = keys.reduce((a, k) => {
    const r = mt.channels[k] || {};
    a.sales += +r.sales || 0; a.orders += +r.orders || 0;
    return a;
  }, { sales: 0, orders: 0 });
  return { ...t, scope: keys.join(', ') };
}

// Last day with data, clipped to the target month. Null if the month has not started.
function tgtAsOf(mKey) {
  const latest = latestKey();
  if (!latest || latest < mKey + '-01') return null;
  const monthEnd = mKey + '-' + pad(FHGrowth.daysInMonth(mKey));
  return latest > monthEnd ? monthEnd : latest;
}

// Auto-split: recompute every channel that is not locked as manual. Sales
// shares and commission come from the last 30 days of orders.
function recomputeSplit(mKey, resetManual = false) {
  const mt = allTargets[mKey] || (allTargets[mKey] = EMPTY_MONTH_TARGETS());
  if (resetManual) Object.values(mt.channels).forEach(r => { r.manual = false; });
  const latest = latestKey();
  if (!latest) return;
  const from = FHGrowth.addDaysKey(latest, -29);
  const sales30 = {}, orders30 = {}, commissionRates = {};
  S.orders.filter(o => !o.cancelled && dkey(o.receivedAt) >= from && dkey(o.receivedAt) <= latest).forEach(o => {
    sales30[o.channel] = (sales30[o.channel] || 0) + o.netSales;
    orders30[o.channel] = (orders30[o.channel] || 0) + 1;
  });
  Object.assign(commissionRates, growthCostRates(latest, Object.keys(sales30)));
  const split = FHGrowth.splitTarget({ total: mt.company.sales, orderTotal: mt.company.orders, sales30, orders30, commissionRates });
  // Unlocked channels with no sales in the window get no share: left as they
  // were, an old target made the channels add up to more than the company.
  Object.keys(mt.channels).forEach(ch => {
    const row = mt.channels[ch];
    if (!row.manual && !split[ch]) { row.sales = 0; row.orders = 0; delete row.basis; }
  });
  Object.keys(split).forEach(ch => {
    const row = mt.channels[ch] || (mt.channels[ch] = { sales: 0, orders: 0, manual: false });
    if (row.manual) return;
    row.sales = split[ch].sales;
    row.orders = split[ch].orders;
    row.basis = { sharePct: split[ch].sharePct, commissionPct: split[ch].commissionPct };
  });
  saveTargets();
}

function setTarget(mKey, dim, key, metric, value) {
  const mt = allTargets[mKey] || (allTargets[mKey] = EMPTY_MONTH_TARGETS());
  const v = Math.max(0, +value || 0);
  if (dim === 'company') {
    mt.company[metric] = v;
    recomputeSplit(mKey);
    return;
  }
  const row = mt.channels[key] || (mt.channels[key] = { sales: 0, orders: 0, manual: false });
  row[metric] = v;
  if (metric !== 'budget') row.manual = true;
  saveTargets();
}

function renderTargetSetup(mKey, mt) {
  const latest = latestKey();
  const channels = uniq([...S.orders.map(o => o.channel), ...Object.keys(mt.channels)]).filter(Boolean).sort();
  const cell = (dim, key, metric, val, step) =>
    `<input class="tgt-in" type="number" min="0" step="${step}" data-dim="${dim}" data-key="${esc(key)}" data-metric="${metric}" value="${val || ''}" placeholder="0">`;
  const row = (label, dim, key, t, extra = '') => `<tr>
      <td>${esc(label)}</td>
      <td class="num">${cell(dim, key, 'sales', t.sales, 100)}</td>
      <td class="num">${cell(dim, key, 'orders', t.orders, 10)}</td>
      <td class="num">${t.orders ? money(t.sales / t.orders) : '–'}</td>
      ${extra}
    </tr>`;
  const chRows = channels.map(ch => {
    const r = mt.channels[ch] || { sales: 0, orders: 0 };
    const b = r.basis;
    const basis = b ? `${b.sharePct}% sales · ${b.commissionPct}% comm.` : '–';
    const mode = r.manual ? '<span class="mode mode-manual">Manual</span>' : '<span class="mode mode-auto">Auto</span>';
    return row(ch, 'channel', ch, r, `<td class="num">${cell('channel', ch, 'budget', r.budget, 100)}</td><td class="muted small">${basis}</td><td>${mode}</td>`);
  }).join('');
  const sumCh = Object.values(mt.channels).reduce((s, r) => s + (+r.sales || 0), 0);
  const diff = mt.company.sales - sumCh;
  const footNote = !mt.company.sales ? 'Set a company target to split it across channels.'
    : Math.abs(diff) < 5 ? `Channels add up to the company target.`
    : diff > 0 ? `Channels total AED ${money(sumCh)}: AED ${money(diff)} of the company target is unallocated.`
    : `Channels total AED ${money(sumCh)}: over-allocated by AED ${money(-diff)} against the company target.`;
  $('#tgtSetupTable').innerHTML = `<thead><tr><th>Scope</th><th class="num">Net Sales target (AED)</th><th class="num">Orders target</th><th class="num">Implied AOV</th><th class="num">Marketing budget (AED)</th><th>Split basis</th><th>Mode</th></tr></thead><tbody>${
    row('Company', 'company', '', mt.company, '<td></td><td></td><td></td>')
  }${chRows}</tbody>`;
  $('#tgtSetupNote').textContent = footNote + (latest ? '' : ' No order data loaded yet.');
}

function nextMonthKey(k) {
  const [y, m] = k.split('-').map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
}
function monthLabel(mKey) {
  return new Date(mKey + '-01T00:00:00Z').toLocaleString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

// Per-channel rows, worst first. In planning mode the figures are projections.
// Row click filters the page to that channel.
function channelAchievementTable(valueByCh, mt, elapsed, totalDays, commissionRates, planning, partialDay = false, todayByCh = {}) {
  const keys = uniq([...S.orders.map(o => o.channel), ...Object.keys(mt.channels)]).filter(Boolean);
  const active = S.f.channel;
  const rows = keys.map(k => {
    const achieved = valueByCh[k] || 0;
    const t = mt.channels[k] || { sales: 0, orders: 0 };
    const a = FHGrowth.achievement({ achieved, target: +t.sales || 0, elapsedDays: planning ? 0 : elapsed, totalDays, partialDay: !planning && partialDay, todaySoFar: todayByCh[k] || 0 });
    const rag = t.sales > 0 ? (planning ? FHGrowth.projectedRag(achieved, +t.sales) : a.rag) : 'none';
    return { k, t, a, achieved, rag, isActive: active === k };
  }).filter(r => r.t.sales > 0 || r.achieved > 0);
  // Furthest behind target first; without targets, largest sales first.
  rows.sort((x, y) => ((x.a.pct ?? Infinity) - (y.a.pct ?? Infinity)) || (y.achieved - x.achieved));
  if (!rows.length) return '<tbody><tr><td class="muted small">No channel sales or targets for this month yet.</td></tr></tbody>';
  const head = planning ? 'Projected' : 'Achieved';
  return `<thead><tr><th>Channel</th><th class="num">Target</th><th class="num">${head}</th><th class="num">%</th><th class="num">Gap</th><th class="num">Need / day</th><th class="num">Commission</th><th>Status</th></tr></thead><tbody>${
    rows.map(r => `<tr class="tgt-row${r.isActive ? ' on' : ''}" data-key="${esc(r.k)}">
      <td><b>${esc(r.k)}</b></td>
      <td class="num">${r.t.sales ? money(r.t.sales) : '–'}</td>
      <td class="num">${money(r.achieved)}</td>
      <td class="num">${r.a.pct == null ? '–' : pc(r.a.pct, 1)}</td>
      <td class="num ${r.a.gap > 0 && r.t.sales ? 'neg' : 'pos'}">${r.t.sales ? (r.a.gap > 0 ? money(r.a.gap) : '+' + money(-r.a.gap)) : '–'}</td>
      <td class="num">${r.t.sales && r.a.remainingDays ? money(r.a.requiredDaily) : '–'}</td>
      <td class="num">${Math.round((commissionRates[r.k] || 0) * 100)}%</td>
      <td>${ragChip(r.rag)}</td>
    </tr>`).join('')
  }</tbody>`;
}

function planCard(p, remaining) {
  tgtDetail[`plan:${p.channel}`] = {
    title: `${p.channel}: channel plan`,
    subtitle: `${p.stance} · ${p.planning ? 'Projected' : 'Achieved'} AED ${money(p.achieved)} of AED ${money(p.target)} target`,
    html: `<p class="muted small">Estimates only. Each promotion shows its own assumption.</p>`
      + (p.guard ? `<div class="cp-guard">${esc(p.guard)}</div>` : '')
      + detTable([
        ['Target (AED)', money(p.target)], [p.planning ? 'Projected (AED)' : 'Achieved (AED)', money(p.achieved)],
        ['Gap (AED)', money(p.gap)], ['Commission', p.commissionPct + '%'], ['Discount', p.discPct + '%'],
        ['AOV (AED)', p.aov], ['Cancel rate', p.cancelRate + '%'], ['Budget cap (AED)', money(p.budget)],
        ['Est. uplift (AED)', money(p.uplift)], ['Coverage', p.coverage == null ? '–' : p.coverage + '%'],
        ['Stretch gap (AED)', money(p.stretch)]
      ])
  };
  p.promos.forEach((x, i) => {
    tgtDetail[`promo:${p.channel}:${i}`] = {
      title: x.title, subtitle: `${p.channel} · ${p.stance}`,
      html: detTable([
        ['Mechanic', x.mechanic], ['When', x.when], ['Duration (days)', remaining], ['Effort', x.effort],
        ['Budget cap (AED)', money(x.budget)], ['Est. uplift (AED)', money(x.uplift)],
        ['Counted in coverage', x.counts ? 'Yes' : 'No'], ['Assumption', x.assumption]
      ])
    };
  });
  const promos = p.promos.length
    ? p.promos.map((x, i) => `<li class="cp-promo${x.counts ? '' : ' cp-muted'}" data-tgt="promo:${esc(p.channel)}:${i}" tabindex="0" role="button">
        <div class="cp-ptitle">${esc(x.title)}${x.counts ? '' : ' <span class="cp-tag">not counted in coverage</span>'}</div>
        <div class="cp-pmeta">When: ${esc(x.when)} · Duration: ${remaining} days · Effort: ${esc(x.effort)}</div>
        <div class="cp-pmeta">Budget cap AED ${money(x.budget)} · Est. uplift AED ${money(x.uplift)}</div>
        <div class="cp-assume">${esc(x.mechanic)}. ${esc(x.assumption)}</div>
      </li>`).join('')
    : '<li class="muted small">No promotion needed: the channel is on pace and no rule fired.</li>';
  return `<div class="cp-card" data-tgt="plan:${esc(p.channel)}" tabindex="0" role="button">
    <div class="cp-head"><b>${esc(p.channel)}</b> <span class="stance ${STANCE_CLASS[p.stance] || 'st-bal'}">${esc(p.stance)}</span> ${ragChip(p.rag)}</div>
    ${p.campaign ? `<div class="cp-campaign" data-tgt="camp:${esc(p.channel)}" tabindex="0" role="button">
      <b>Recommended campaign: ${esc(p.campaign.name)}</b>
      <div class="cp-pmeta">${esc(p.campaign.objective)}</div>
      <div class="cp-pmeta">KPI: ${esc(p.campaign.kpis.join(', '))} · Effort: ${esc(p.campaign.effort)}</div>
      ${p.aboveCap ? '<div class="cp-guard">Budget override is above the auto cap: extra spend is not counted in uplift.</div>' : ''}
    </div>` : ''}
    <div class="cp-stats">Target AED ${money(p.target)} · ${p.planning ? 'Projected' : 'Achieved'} AED ${money(p.achieved)} (${p.pct == null ? '–' : pc(p.pct, 0)}) · ${p.planning ? 'Gap' : 'Gap at current pace'} AED ${money(p.gap)}</div>
    <div class="cp-stats muted small">Commission ${p.commissionPct}% · Discount ${p.discPct}% · AOV AED ${p.aov} · Cancel rate ${p.cancelRate}%</div>
    ${p.guard ? `<div class="cp-guard">${esc(p.guard)}</div>` : ''}
    <ol class="cp-promos">${promos}</ol>
    <div class="cp-foot">Budget cap AED ${money(p.budget)} · Est. uplift AED ${money(p.uplift)}${p.coverage == null ? '' : ` · covers ${p.coverage}% of gap`}${p.stretch > 0 ? ` · stretch AED ${money(p.stretch)}` : ''}</div>
  </div>`;
}

function calendarHtml(cal) {
  if (!cal.weeks.length) return '<div class="muted small">No days left in this month.</div>';
  const head = `<tr><th>Channel</th>${cal.weeks.map(w => `<th>${esc(w)}</th>`).join('')}<th class="num">Budget</th></tr>`;
  const body = cal.rows.filter(r => r.budget > 0).map(r => `<tr>
      <td><b>${esc(r.channel)}</b><div class="muted small">${esc(r.stance)}</div></td>
      ${r.cells.map((c, wi) => `<td>${c.map((x, ci) => {
        const key = `cal:${r.channel}:${wi}:${ci}`;
        tgtDetail[key] = {
          title: x.title, subtitle: `${r.channel} · ${cal.weeks[wi]}`,
          html: detTable([['Stance', r.stance], ['Budget this week (AED)', money(x.budget)], ['Channel budget, all weeks (AED)', money(r.budget)], ['Week', cal.weeks[wi]]])
        };
        return `<div class="cal-chip" data-tgt="${esc(key)}" tabindex="0" role="button">${esc(x.title)}<span>AED ${money(x.budget)}</span></div>`;
      }).join('')}</td>`).join('')}
      <td class="num">AED ${money(r.budget)}</td>
    </tr>`).join('');
  const foot = `<tr class="cal-total"><td>Total</td>${cal.weekBudget.map(b => `<td class="num">AED ${money(b)}</td>`).join('')}<td class="num">AED ${money(cal.total)}</td></tr>`;
  return `<table class="cal-table"><thead>${head}</thead><tbody>${body || `<tr><td colspan="${cal.weeks.length + 2}" class="muted small">No promotions with a budget for the remaining days.</td></tr>`}${foot}</tbody></table>`;
}

function playbookCard(r) {
  tgtDetail[`pb:${r.id}`] = {
    title: r.title, subtitle: `${r.type} · ${r.priority} priority`,
    html: detTable([['Evidence', r.evidence], ['Est. impact (AED)', r.impact > 0 ? money(r.impact) : 'Not quantified'], ['Effort', r.effort], ['Assumption', r.assumption]])
  };
  return `<div class="pb-card pb-${r.priority.toLowerCase()}" data-tgt="pb:${esc(r.id)}" tabindex="0" role="button">
    <div class="pb-top"><span class="pb-type">${esc(r.type)}</span><span class="pb-prio">${esc(r.priority)} priority</span></div>
    <h4>${esc(r.title)}</h4>
    <p class="pb-ev">${esc(r.evidence)}</p>
    <div class="pb-foot"><span class="pb-impact">${r.impact > 0 ? '≈ AED ' + money(r.impact) + ' (est.)' : 'Not quantified'}</span><span class="pb-eff">Effort: ${esc(r.effort)}</span></div>
    <div class="pb-assume">Assumption: ${esc(r.assumption)}</div>
  </div>`;
}

function renderTargets() {
  const mon = $('#tgtMonth');
  const latest = latestKey();
  if (!tgtMonth) tgtMonth = latest ? nextMonthKey(latest.slice(0, 7)) : new Date().toISOString().slice(0, 7);
  if (mon) mon.value = tgtMonth;
  const mKey = tgtMonth;
  const mt = monthTargetsOf(mKey);
  const totalDays = FHGrowth.daysInMonth(mKey);
  const asOf = tgtAsOf(mKey);
  const planning = !asOf;                       // month not started: project from the last 30 days
  const elapsed = asOf ? +asOf.slice(8) : 0;
  const inThisMonth = o => dkey(o.receivedAt).slice(0, 7) === mKey;

  // Last 30 complete days of orders: the run-rate that projects a month that
  // has not started. Today's part-day is left out, and each kitchen's sales
  // are divided by the days it actually traded in the window (Jaddaf went live
  // on 10 Nov), not a flat 30, so a newer kitchen isn't understated.
  const todayKey = dkey(Date.now());
  const runEnd = latest && latest === todayKey ? FHGrowth.addDaysKey(latest, -1) : latest;
  const from30 = runEnd ? FHGrowth.addDaysKey(runEnd, -29) : '';
  const trailing = S.orders.filter(o => runEnd && dkey(o.receivedAt) >= from30 && dkey(o.receivedAt) <= runEnd);
  const trailingLive = trailing.filter(o => !o.cancelled);
  const kitchenDays = {};
  trailing.forEach(o => { (kitchenDays[o.location] = kitchenDays[o.location] || new Set()).add(dkey(o.receivedAt)); });
  const daysOf = loc => (kitchenDays[loc] && kitchenDays[loc].size) || 30;
  const forecastByCh = {}, ordersByCh = {};
  trailingLive.forEach(o => {
    forecastByCh[o.channel] = (forecastByCh[o.channel] || 0) + o.netSales / daysOf(o.location) * totalDays;
    ordersByCh[o.channel] = (ordersByCh[o.channel] || 0) + totalDays / daysOf(o.location);
  });
  const dailyRunRate = sum(trailingLive, o => o.netSales / daysOf(o.location));

  const scoped = tgtOrders();
  const inMonth = scoped.filter(inThisMonth);
  const live = inMonth.filter(o => !o.cancelled);
  const allMonth = S.orders.filter(inThisMonth);
  const allLive = allMonth.filter(o => !o.cancelled);
  const achievedByCh = {};
  allLive.forEach(o => { achievedByCh[o.channel] = (achievedByCh[o.channel] || 0) + o.netSales; });

  const tgt = targetForSelection(mt);
  const selKeys = S.f.channel === 'All' ? Object.keys(forecastByCh) : [].concat(S.f.channel);
  const selSum = map => sum(selKeys, k => map[k] || 0);
  const achievedSel = planning ? selSum(forecastByCh) : sum(live, o => o.netSales);
  const ordersSel = planning ? selSum(ordersByCh) : live.length;
  // Today is still trading when the month's last data day is today: pace is
  // then measured on complete days and today counts as a day still to come.
  const partialDay = !planning && asOf === todayKey;
  const liveToday = partialDay ? live.filter(o => dkey(o.receivedAt) === todayKey) : [];
  // Same weekday-seasonal month-end projection as the Sales page, when the
  // month is the live one (a past month is complete: projected = achieved).
  const liveMonthOfData = !planning && asOf === latest;
  const projSales = liveMonthOfData ? weekdayProjection(scoped, asOf).value : undefined;
  const projOrders = liveMonthOfData ? weekdayProjection(scoped, asOf, () => 1).value : undefined;
  const ach = FHGrowth.achievement({ achieved: achievedSel, target: tgt.sales, elapsedDays: planning ? 0 : elapsed, totalDays, partialDay, todaySoFar: sum(liveToday, o => o.netSales), projected: projSales });
  const ordAch = FHGrowth.achievement({ achieved: ordersSel, target: tgt.orders, elapsedDays: planning ? 0 : elapsed, totalDays, partialDay, todaySoFar: liveToday.length, projected: projOrders });
  const hasTarget = tgt.sales > 0;
  const rag = hasTarget ? (planning ? FHGrowth.projectedRag(achievedSel, tgt.sales) : ach.rag) : 'none';
  const gapTxt = hasTarget ? (ach.gap > 0 ? money(ach.gap) : 'Ahead by ' + money(-ach.gap)) : '–';
  const pctTxt = hasTarget && ach.pct != null ? pc(ach.pct, 1) : '–';

  const scopeNote = $('#tgtScopeNote');
  if (scopeNote) {
    scopeNote.textContent = planning
      ? `Planning ${monthLabel(mKey)}: the month has not started, so figures are projected from the last 30 days. Brand and location filters do not change targets.`
      : `Showing ${tgt.scope === 'Company' ? 'company' : 'channel'} target: ${tgt.scope}. Brand and location filters do not change targets.` + (!asOf ? ' No orders yet for this month.' : '');
    // No target yet: say so, with a way to set one.
    if (!hasTarget) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'btn-yellow tgt-set-btn'; b.textContent = `Set the ${monthLabel(mKey)} target`;
      b.onclick = () => { const el = document.getElementById('tgtSetup'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
      scopeNote.append(' No target is set for this month yet. ', b);
    }
  }

  const goSetup = () => { const el = document.getElementById('tgtSetup'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const noop = () => {};
  const targetCell = ['Net Sales Target', hasTarget ? money(tgt.sales) : '<span class="tgt-set">Set target →</span>', false, goSetup, false, hasTarget ? 'Monthly Net Sales target for the current selection. Click to edit targets in Target Setup.' : 'No target set for this month. Click to set one in Target Setup.', 'nav'];
  const kpiList = planning ? [
    targetCell,
    ['Projected Net Sales', money(achievedSel), false, noop, false, 'Last 30 days of Net Sales per day, multiplied by the days in the month, for the current selection.', ''],
    ['Projected % of Target', pctTxt, false, noop, false, 'Projected Net Sales / Net Sales target.', ''],
    ['Gap to Target', gapTxt, false, noop, false, 'Target minus projected Net Sales. Negative means the projection already beats target.', ''],
    ['Target / Day vs Run-rate / Day', `${hasTarget ? money(tgt.sales / totalDays) : '–'} / ${money(achievedSel / totalDays)}`, true, noop, false, 'Net Sales per day the target needs, against the last-30-day run-rate per day.', ''],
    ['Projected Orders', ordAch.target ? `${cnt(ordersSel)} / ${cnt(ordAch.target)}` : cnt(ordersSel), false, noop, false, 'Projected non-cancelled orders for the month against the orders target.', ''],
    ['Status', ragChip(rag), false, noop, false, 'Projection vs target: On track at 98% or more, At risk 90% to 98%, Off track below 90%.', '']
  ] : [
    targetCell,
    ['Achieved MTD', money(achievedSel), false, noop, false, 'Net Sales for the selected month to date, excluding cancelled orders.', ''],
    ['Achievement %', pctTxt, false, noop, false, 'Achieved Net Sales / Net Sales target.', ''],
    ['Gap to Target', gapTxt, false, noop, false, 'Target minus achieved. Negative means the target is already beaten.', ''],
    ['Need / Day vs Current / Day', `${hasTarget && ach.remainingDays ? money(ach.requiredDaily) : '–'} / ${money(ach.currentDaily)}`, true, noop, false, 'Net Sales per day still needed to hit target (from today, today included), against the average of the complete days so far.', ''],
    ['Projected Month-End', money(ach.projected) + (hasTarget ? `<div class="muted small">(${pc(ach.projected / tgt.sales, 0)} of target)</div>` : ''), false, noop, false, 'Same weekday-seasonal projection as Order Details: this month\'s complete days, weekday-adjusted, carried over the rest of today and the remaining days.', ''],
    ['Orders vs Target', ordAch.target ? `${cnt(live.length)} / ${cnt(ordAch.target)}` : cnt(live.length), false, noop, false, 'Non-cancelled orders this month against the orders target.', ''],
    ['Status', ragChip(rag), false, noop, false, 'Pace on complete days: achieved through yesterday against the target pro-rated to yesterday (today counts once it is over). On track at 98% or more, At risk 90% to 98%, Off track below 90%.', '']
  ];
  // kpis() stops propagation on tile clicks, so each tile opens its detail through its own handler.
  kpiList.forEach(k => { k[3] = () => openTgtDetail('kpi:' + k[0]); });
  kpis('kpi-targets', kpiList);
  // Every KPI tile opens the same breakdown of the inputs behind the figures.
  const kpiInputs = detTable([
    ['Scope', tgt.scope],
    ['Month', monthLabel(mKey)],
    ['Days in month', totalDays],
    ['Days with data', planning ? '0 (month not started)' : elapsed + (partialDay ? ` (${ach.completeDays} complete + today so far)` : '')],
    ['Target (AED)', hasTarget ? money(tgt.sales) : '–'],
    [planning ? 'Projected (AED)' : 'Achieved (AED)', money(achievedSel)],
    ['Gap (AED)', gapTxt],
    ['Run-rate per day (AED)', money(planning ? achievedSel / totalDays : ach.currentDaily)],
    ['Orders (projected or achieved / target)', `${cnt(ordersSel)} / ${cnt(ordAch.target)}`]
  ]);
  kpiList.forEach(k => { tgtDetail['kpi:' + k[0]] = { title: k[0], subtitle: k[5] || '', html: kpiInputs }; });

  // Pace chart. Planning: target path vs run-rate projection. In progress: actual vs target vs projected.
  const dayKeys = Array.from({ length: totalDays }, (_, i) => mKey + '-' + pad(i + 1));
  const targetPath = dayKeys.map((_, i) => +(tgt.sales * (i + 1) / totalDays).toFixed(2));
  const perDay = new Map();
  live.forEach(o => { const k = dkey(o.receivedAt); perDay.set(k, (perDay.get(k) || 0) + o.netSales); });
  let run = 0;
  const actual = dayKeys.map((k, i) => { if (i + 1 > elapsed) return null; run += perDay.get(k) || 0; return +run.toFixed(2); });
  const actualAtAsOf = elapsed ? (actual[elapsed - 1] || 0) : 0;
  const projected = dayKeys.map((_, i) => planning
    ? +(achievedSel / totalDays * (i + 1)).toFixed(2)
    : (i + 1 < elapsed ? null : +(actualAtAsOf + (ach.projected - actualAtAsOf) * (totalDays > elapsed ? (i + 1 - elapsed) / (totalDays - elapsed) : 0)).toFixed(2)));
  tgtChartDays = dayKeys.map((k, i) => ({ k, target: targetPath[i], actual: planning ? null : actual[i], projected: projected[i] }));
  if (planning) {
    lineChart('c-tgtpace', dayKeys.map(k => k.slice(8)), [
      { name: 'Target path', data: targetPath, color: BLUE },
      { name: 'Projected (last-30-day run-rate)', data: projected, color: Y }
    ].filter(x => hasTarget || x.name !== 'Target path'), { fmt: money, smooth: false });
  } else {
    lineChart('c-tgtpace', dayKeys.map(k => k.slice(8)), [
      { name: 'Actual', data: actual, color: Y },
      { name: 'Target path', data: targetPath, color: BLUE },
      { name: 'Projected', data: projected, color: '#9a9a9a' }
    ].filter(x => hasTarget || x.name !== 'Target path'), { fmt: money, smooth: false });
  }

  const commissionRates = {};
  // Actual platform cost rate over the last 30 days (growthCostRates).
  Object.assign(commissionRates, growthCostRates(latestKey() || dkey(Date.now()), uniq([...S.orders.map(o => o.channel), ...Object.keys(mt.channels)]).filter(Boolean)));

  renderTargetSetup(mKey, mt);
  const todayByCh = {};
  if (partialDay) allLive.filter(o => dkey(o.receivedAt) === todayKey).forEach(o => { todayByCh[o.channel] = (todayByCh[o.channel] || 0) + o.netSales; });
  $('#tgtChannelTable').innerHTML = channelAchievementTable(planning ? forecastByCh : achievedByCh, mt, elapsed, totalDays, commissionRates, planning, partialDay, todayByCh);

  // Channel promotion plans. History is the last 30 days, cancelled orders included.
  const history = trailing.map(o => ({
    key: dkey(o.receivedAt), channel: o.channel, netSales: o.netSales, receiptTotal: o.receiptTotal,
    discount: o.discount, cancelled: o.cancelled, hour: dubaiHour(o.receivedAt)
  }));
  const monthRows = planning ? [] : allMonth.map(o => ({ key: dkey(o.receivedAt), channel: o.channel, cancelled: o.cancelled, netSales: o.netSales }));
  const targets = {};
  Object.keys(mt.channels).forEach(ch => { targets[ch] = { sales: +mt.channels[ch].sales || 0, orders: +mt.channels[ch].orders || 0 }; });
  // Brands per channel and net per brand over the last 30 days: feeds requirements and assortment.
  const brandSets = {}, brandNet = {};
  trailingLive.forEach(o => {
    (brandSets[o.channel] = brandSets[o.channel] || new Set()).add(o.brand);
    brandNet[o.brand] = (brandNet[o.brand] || 0) + o.netSales;
  });
  const brandsByCh = Object.fromEntries(Object.entries(brandSets).map(([c, set]) => [c, [...set]]));
  const budgets = {};
  Object.keys(mt.channels).forEach(ch => { if (+mt.channels[ch].budget > 0) budgets[ch] = +mt.channels[ch].budget; });
  renderRequirements(FHGrowth.channelRequirements({ history, commissionRates, brandsByCh }));
  const { plans, baseline } = FHGrowth.channelPlans({
    history, monthRows, targets, commissionRates,
    forecast: planning ? forecastByCh : undefined,
    elapsedDays: elapsed, totalDays, remainingDays: ach.remainingDays, monthKey: mKey, asOfDay: elapsed, partialDay, todayKey,
    brandsByCh, brandNet, budgets,
    // Food-cost target + packaging share: the variable cost besides the platform.
    variableCostRate: ((FE.settings && FE.settings.foodCostTarget) || 0.25) + 0.05
  });
  const cal = FHGrowth.promoCalendar(plans, { monthKey: mKey, totalDays, asOfDay: elapsed });

  plans.forEach(p => {
    if (!p.campaign) return;
    const c = p.campaign;
    tgtDetail['camp:' + p.channel] = {
      title: c.name, subtitle: p.channel + ' · ' + p.stance,
      html: detTable([
        ['Objective', c.objective], ['Offer', c.offer], ['Timing', c.timing], ['KPIs', c.kpis.join(', ')],
        ['Guardrails', c.guardrails.join(' · ')], ['Effort', c.effort], ['Budget (AED)', money(c.budget)],
        ['Expected uplift (AED)', money(c.uplift)], ['Assumption', c.assumption]
      ])
    };
  });
  const totalGap = sum(plans, p => p.gap);
  const totalUplift = sum(plans, p => p.uplift);
  const totalBudget = sum(plans, p => p.budget);
  const coverTxt = totalGap > 0 ? ` (covers ${pc(Math.min(totalUplift, totalGap) / totalGap, 0)} of the gap)` : '';
  const planSummary = $('#tgtPlanSummary');
  if (planning) {
    const projAll = sum(Object.values(forecastByCh), v => v);
    planSummary.innerHTML = `Plan for <b>${monthLabel(mKey)}</b>: projected Net Sales <b>AED ${money(projAll)}</b> from the last 30 days. Channel gap <b>AED ${money(totalGap)}</b> · Plan budget cap <b>AED ${money(totalBudget)}</b> · Est. uplift <b>AED ${money(totalUplift)}</b>${coverTxt}. Company-wide baseline: discount ${baseline.discPct}%, cancel rate ${baseline.cancelRate}%.`;
  } else if (!asOf) planSummary.innerHTML = 'No orders for this month yet, so there is nothing to plan.';
  else if (!plans.length) planSummary.innerHTML = 'No channel has enough orders (20 in 30 days) or a target yet.';
  else planSummary.innerHTML = `Channel gap: <b>AED ${money(totalGap)}</b> · Plan budget cap: <b>AED ${money(totalBudget)}</b> · Est. uplift: <b>AED ${money(totalUplift)}</b>${coverTxt}. Company-wide baseline: discount ${baseline.discPct}%, cancel rate ${baseline.cancelRate}%.`;
  $('#tgtPlans').innerHTML = plans.map(p => planCard(p, ach.remainingDays)).join('');
  $('#tgtCalendar').innerHTML = calendarHtml(cal);

  // Company-wide actions. Planning uses the last 30 days; otherwise the selected month.
  const actionOrders = planning ? trailing : allMonth;
  const liveIds = new Set((planning ? trailingLive : allLive).map(o => o.id));
  const menuLines = S.lineItems.filter(x => x.type === 'Menu Item' && liveIds.has(x.orderId));
  const eventRows = S.items.filter(x => planning ? (latest && dkey(x.at) >= from30 && dkey(x.at) <= latest) : inThisMonth(x));
  const events = eventRows.map(x => ({ item: x.item, dayKey: dkey(x.at) }));
  const pb = (planning || elapsed > 0)
    ? FHGrowth.playbook({ orders: actionOrders, target: tgt.sales, achieved: achievedSel, elapsedDays: planning ? 30 : elapsed, lineItems: menuLines, events })
    : { recs: [], gap: 0, estimated: 0, covered: 0 };
  tgtLast = { plans, cal, pb, remaining: ach.remainingDays };

  const summary = $('#tgtPlaybookSummary');
  summary.innerHTML = asOf || planning
    ? 'Company-wide actions that apply across every channel: cancellations, service quality, and menu. Estimates only.'
    : '';
  const group = g => {
    const list = pb.recs.filter(r => r.group === g).slice(0, 8);
    const empty = g === 'Menu' && !menuLines.length
      ? 'Menu actions need line-item data, which is not loaded for this selection.'
      : `No ${g.toLowerCase()} actions for this period. More data may be needed.`;
    return `<div class="pb-group">${g}</div>` + (list.length ? list.map(playbookCard).join('') : `<div class="muted small pb-empty">${empty}</div>`);
  };
  $('#tgtPlaybook').innerHTML = group('Operations') + group('Menu');
}

// Channel requirements table: contract facts, floors, discount, basket and peak hours.
// Each row opens its full detail, including facts that are not applied per order.
function renderRequirements(reqs) {
  const t = $('#tgtReqTable');
  if (!t) return;
  const peak = r => (r.peakHours.length ? r.peakHours.map(h => pad(h) + ':00').join(', ') : '–');
  t.innerHTML = `<thead><tr><th>Channel</th><th class="num">Commission</th><th class="num">Floor</th><th class="num">Orders below floor</th><th class="num">Discount</th><th class="num">AOV (AED)</th><th class="num">p75 basket (AED)</th><th class="num">Brands</th><th>Peak hours</th><th>Weakest day</th><th class="num">Share of orders</th></tr></thead><tbody>${
    reqs.map(r => {
      const key = 'req:' + r.channel;
      tgtDetail[key] = {
        title: `${r.channel}: channel requirements`,
        subtitle: r.source || 'No contract on file',
        html: detTable([
          ['Commission', r.commissionPct + '%'],
          ['Per-order floor (AED)', r.floorAED || 'none'],
          ['Floor threshold (AED net)', r.floorThreshold || '–'],
          ['Orders below floor', r.floorSharePct + '%'],
          ['Discount', `${r.discountPct}% (${r.discountGapPts >= 0 ? '+' : ''}${r.discountGapPts} pts vs company)`],
          ['AOV (AED)', r.aov],
          ['p75 basket (AED)', r.p75Basket],
          ['Brands sold', `${r.brands} (${Math.round(r.brandRatio * 100)}% of the widest channel)`],
          ['Peak hours', peak(r)],
          ['Weakest day', r.weakDay],
          ['Not applied (not trackable per order)', r.notApplied || 'none'],
          ['Note', r.note || '–'],
          ['Source', r.source || '–']
        ])
      };
      return `<tr class="tgt-row-req" data-tgt="${esc(key)}" tabindex="0" role="button">
        <td><b>${esc(r.channel)}</b></td>
        <td class="num">${r.commissionPct}%</td>
        <td class="num">${r.floorAED ? 'AED ' + r.floorAED : '–'}</td>
        <td class="num">${r.floorSharePct}%</td>
        <td class="num">${r.discountPct}% <span class="muted small">(${r.discountGapPts >= 0 ? '+' : ''}${r.discountGapPts})</span></td>
        <td class="num">${r.aov}</td>
        <td class="num">${r.p75Basket}</td>
        <td class="num">${r.brands}</td>
        <td>${peak(r)}</td>
        <td>${esc(r.weakDay)}</td>
        <td class="num">${r.orderSharePct}%</td>
      </tr>`;
    }).join('')
  }</tbody>`;
}

function downloadPlanCsv() {
  if (!tgtLast) return;
  const headers = ['Section', 'Channel / Group', 'Stance / Priority', 'Action', 'Detail', 'When', 'Duration (days)', 'Effort', 'Budget cap (AED)', 'Est. impact (AED)', 'Assumption'];
  const rows = [];
  tgtLast.plans.forEach(p => p.promos.forEach(x => rows.push({
    Section: 'Channel promotion', 'Channel / Group': p.channel, 'Stance / Priority': p.stance, Action: x.title,
    Detail: x.mechanic + (x.counts ? '' : ' (not counted in coverage)'), When: x.when, 'Duration (days)': tgtLast.remaining,
    Effort: x.effort, 'Budget cap (AED)': x.budget, 'Est. impact (AED)': x.uplift, Assumption: x.assumption
  })));
  tgtLast.pb.recs.forEach(r => rows.push({
    Section: 'Company action', 'Channel / Group': r.group, 'Stance / Priority': r.priority, Action: r.title,
    Detail: r.evidence, When: 'Ongoing', 'Duration (days)': '', Effort: r.effort,
    'Budget cap (AED)': '', 'Est. impact (AED)': r.impact, Assumption: r.assumption
  }));
  tgtLast.plans.forEach(p => {
    if (!p.campaign) return;
    const c = p.campaign;
    rows.push({
      Section: 'Campaign brief', 'Channel / Group': p.channel, 'Stance / Priority': p.stance, Action: c.name,
      Detail: `${c.objective} | ${c.offer}`, When: c.timing, 'Duration (days)': tgtLast.remaining, Effort: c.effort,
      'Budget cap (AED)': c.budget, 'Est. impact (AED)': c.uplift, Assumption: `${c.guardrails.join('; ')}. ${c.assumption}`
    });
  });
  downloadCSV(`FoodHive_targets_plan_${tgtMonth}.csv`, headers, rows);
}

function wireTargetsPage() {
  const mon = $('#tgtMonth');
  if (mon) mon.onchange = e => { if (e.target.value) { tgtMonth = e.target.value; renderTargets(); } };
  const setup = $('#tgtSetupTable');
  if (setup) setup.onchange = e => {
    const t = e.target;
    if (!t.matches || !t.matches('.tgt-in')) return;
    setTarget(tgtMonth, t.dataset.dim, t.dataset.key, t.dataset.metric, t.value);
    renderTargets();
  };
  const page = $('#page-targets');
  if (page) page.addEventListener('click', e => {
    const row = e.target.closest && e.target.closest('tr.tgt-row');
    if (row) {
      const key = row.dataset.key;
      S.f.channel = S.f.channel === key ? 'All' : key;
      syncFilterUI();
      render();
      return;
    }
    const kpiTile = e.target.closest && e.target.closest('#kpi-targets .kpi');
    if (kpiTile) { openTgtDetail('kpi:' + kpiTile.querySelector('.kh').textContent); return; }
    const el = e.target.closest && e.target.closest('[data-tgt]');
    if (el) openTgtDetail(el.dataset.tgt);
  });
  if (page) page.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    const el = e.target.closest && e.target.closest('[data-tgt]');
    if (el) openTgtDetail(el.dataset.tgt);
  });
  // Pace chart: clicking a point opens that day's figures.
  const pace = document.getElementById('c-tgtpace');
  if (pace) pace.onclick = evt => {
    const chart = Chart.getChart('c-tgtpace');
    if (!chart) return;
    const hit = chart.getElementsAtEventForMode(evt, 'index', { intersect: false }, false)[0];
    const d = hit && tgtChartDays[hit.index];
    if (!d) return;
    tgtDetail['chart:day'] = {
      title: `Day ${d.k}`, subtitle: 'Cumulative Net Sales up to this day',
      html: detTable([
        ['Target path (AED)', money(d.target)],
        ['Actual (AED)', d.actual == null ? '–' : money(d.actual)],
        ['Projected (AED)', d.projected == null ? '–' : money(d.projected)],
        ['Actual minus target (AED)', d.actual == null ? '–' : money(d.actual - d.target)]
      ])
    };
    openTgtDetail('chart:day');
  };
  const rs = $('#tgtResplit'); if (rs) rs.onclick = () => { recomputeSplit(tgtMonth, true); renderTargets(); };
  const csv = $('#tgtCsv'); if (csv) csv.onclick = downloadPlanCsv;
}
wireTargetsPage();

// ---------------- render & navigation ----------------
// ================= BRANCH (kitchen) SELECTION =================
// One dashboard, two branches: Motor City (GrubCENTER) and Jaddaf
// (UrbanPiper). The branch is a normal filter (S.f.location), chosen from the
// Branch filter on Order Details or a kitchen comparison table's header.
function lsGet(k) { try { return localStorage.getItem(k); } catch (_) { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (_) {} }
// The branch used to be remembered per browser; a stale saved choice would
// now filter silently, so drop it.
try { localStorage.removeItem('fh_kitchen_v1'); } catch (_) {}
function setKitchen(k) {
  S.f.location = k;
  S.selLocs.clear();
  syncFilterUI();
  render();
}

// ================= NAV SECTIONS =================
// Collapsible groups; the open/closed state is remembered per browser. The
// active page stays visible even inside a closed group.
(function initNavSections() {
  const KEY = 'fh_nav_closed_v1';
  let closed = [];
  try { closed = JSON.parse(lsGet(KEY) || '[]'); } catch (_) {}
  $$('#nav .nav-sec').forEach(sec => {
    if (closed.includes(sec.dataset.sec)) sec.classList.add('closed');
    const h = $('.nav-sec-h', sec);
    h.setAttribute('aria-expanded', String(!sec.classList.contains('closed')));
    h.onclick = () => {
      sec.classList.toggle('closed');
      h.setAttribute('aria-expanded', String(!sec.classList.contains('closed')));
      lsSet(KEY, JSON.stringify($$('#nav .nav-sec.closed').map(x => x.dataset.sec)));
    };
  });
})();

// ================= DATA SOURCES =================
// Health of every source behind the dashboard (/api/sources), shown as the
// sidebar pill and on the Data Sources page.
S.sources = null;
function agoText(ms) {
  if (ms == null) return 'never';
  const m = Math.round(ms / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return m + ' min ago';
  const h = Math.round(m / 60);
  return h < 48 ? h + ' h ago' : Math.round(h / 24) + ' days ago';
}
async function refreshSources() {
  try {
    const j = await fetch('/api/sources').then(r => r.json());
    if (!j || !Array.isArray(j.sources)) return;
    S.sources = j;
    const pill = $('#sourcesPill');
    if (pill) {
      const st = j.summary.status;
      pill.className = 'sources-pill ' + (st === 'ok' ? '' : st === 'renew' ? 'stale' : st);
      pill.textContent = st === 'ok' ? '● Sources: all fresh' : `● ${j.summary.problems.length} source${j.summary.problems.length > 1 ? 's' : ''} need attention`;
      pill.title = st === 'ok' ? 'All data sources are fresh' : 'Needs attention: ' + j.summary.problems.join(', ');
    }
    if (S.page === 'sources') render();
  } catch (_) {}
}
function renderSources() {
  const j = S.sources;
  if (!j) { refreshSources(); kpis('kpi-sources', [['Data Sources', 'Loading…', true, null, false, '', '']]); return; }
  const list = j.sources;
  const n = st => list.filter(s => s.status === st).length;
  kpis('kpi-sources', [
    ['Sources', String(list.length), false, null, false, 'Data sources feeding the dashboard.', ''],
    ['Fresh', String(n('ok')), false, null, false, 'Sources whose latest data is within their freshness limit.', ''],
    ['Need Attention', String(n('stale') + n('renew') + n('error')), false, null, false, 'Sources that are stale, need reconnecting soon, or whose last attempt failed.', ''],
    ['Waiting', String(n('waiting')), false, null, false, 'Set up, but no data has arrived yet (for example Jaddaf before go-live).', ''],
    ['Not Configured', String(n('off')), false, null, false, 'Sources with no credentials set on this server.', ''],
    ['Checked', agoText(Date.now() - j.checkedAt), false, () => refreshSources(), false, 'When this status was last checked. Click to check again.', 'nav']
  ]);
  const grid = $('#sourcesGrid');
  if (grid) grid.innerHTML = list.map(s => `
    <div class="src-card ${s.status}">
      <h3>${esc(s.name)}</h3>
      <div class="src-k">${esc(s.kitchen)}</div>
      <div class="src-what">${esc(s.what)}</div>
      <dl>
        <dt>Status</dt><dd><span class="src-status ${s.status}">${esc(s.status === 'off' ? 'not configured' : s.status === 'renew' ? 'reconnect soon' : s.status)}</span></dd>
        <dt>Last update</dt><dd>${s.lastSync ? esc(agoText(s.ageMs)) : '–'}</dd>
        ${s.records != null ? `<dt>Records</dt><dd>${Number(s.records).toLocaleString()}</dd>` : ''}
        ${s.error ? `<dt>Error</dt><dd>${esc(s.error)}</dd>` : ''}
        ${s.note ? `<dt>Note</dt><dd>${esc(s.note)}</dd>` : ''}
      </dl>
      ${s.atlas ? '<button class="btn-yellow src-atlas" style="margin-top:8px;padding:4px 12px;font-size:12px">Update from Atlas</button>' : ''}
    </div>`).join('');
  $$('.src-atlas', grid || document).forEach(b => { b.onclick = () => openAtlasModal(); });
  renderFinBooks();
}

// ---------- Finance workbooks (public/fin-workbooks.js, FHBooks) ----------
// The finance team's three workbooks: management accounts, bank settlements
// with contract dates, verified rates. Read in the browser (only cleaned
// figures are sent), checked, compared with the saved copy, and saved only
// when every check passes. Pages read them through fbDoc(kind); the copy is
// dropped when its save time (settings refsAt fin_<kind>) moves.
const FB = { docs: {}, req: {}, pending: [], msg: '' };
function fbLoad(kind) {
  if (FB.docs[kind] !== undefined || FB.req[kind]) return FB.req[kind] || Promise.resolve();
  FB.req[kind] = pinFetch('/api/entries?fin=' + kind).then(r => r.json())
    .then(j => { FB.docs[kind] = j && j.data ? j : null; })
    .catch(() => { FB.docs[kind] = null; })
    // FE.ver keys the cached statements (flash, month comparison, budget
    // baselines): a workbook arriving after them must rebuild them.
    .finally(() => { FB.req[kind] = null; FE.ver++; if (typeof render === 'function') setTimeout(() => { try { if (S.page) render(); } catch (_) {} }, 0); });
  return FB.req[kind];
}
// The saved workbook's data, or null (starts loading it once).
function fbDoc(kind) { if (FB.docs[kind] === undefined) { fbLoad(kind); return null; } return FB.docs[kind] && FB.docs[kind].data; }
function fbRefsChanged(refsAt, old) {
  let changed = false;
  Object.keys(FHBooks.DOC_KEYS).forEach(k => { if (old && (refsAt['fin_' + k] || 0) !== (old['fin_' + k] || 0) && FB.docs[k] !== undefined) { delete FB.docs[k]; changed = true; } });
  return changed;
}
// What a new upload changes against the saved copy, in words.
function fbDiff(kind, d, old) {
  const out = [];
  const f = v => aed(v);
  if (!old) return ['Nothing saved yet: everything is new.'];
  if (kind === 'statements') {
    Object.keys(d.months).sort().forEach(m => {
      const a = d.months[m], b = old.months && old.months[m];
      if (!b) out.push(`${m}: new month, net result ${f(a.net)}`);
      else if (Math.abs(a.net - b.net) >= 1 || Math.abs(a.revenue.total - b.revenue.total) >= 1) out.push(`${m}: net result ${f(b.net)} → ${f(a.net)}, revenue ${f(b.revenue.total)} → ${f(a.revenue.total)}`);
    });
    const nd = (d.balance.dates || []).filter(x => !((old.balance && old.balance.dates) || []).includes(x));
    if (nd.length) out.push(`Balance sheet: new date${nd.length > 1 ? 's' : ''} ${nd.join(', ')}`);
  } else if (kind === 'settlements') {
    FHBooks.PLATFORMS.forEach(p => {
      const a = d.platforms[p], b = old.platforms && old.platforms[p];
      if (!a) return;
      const bRuns = b ? b.rows.length : 0;
      if (!b || a.rows.length !== bRuns || Math.abs(a.totals.received - b.totals.received) >= 0.01) out.push(`${p}: ${a.rows.length - bRuns >= 0 ? '+' : ''}${a.rows.length - bRuns} settlement${Math.abs(a.rows.length - bRuns) === 1 ? '' : 's'}, received ${f(b ? b.totals.received : 0)} → ${f(a.totals.received)}`);
    });
    if ((d.contracts || []).length !== ((old.contracts || []).length)) out.push(`Contracts: ${(old.contracts || []).length} → ${d.contracts.length}`);
  } else {
    const card = FHBooks.cardFee(d), oc = FHBooks.cardFee(old);
    if (card !== oc) out.push(`Card fee ${(oc * 100).toFixed(2)}% → ${(card * 100).toFixed(2)}%`);
    if ((d.rows || []).length !== (old.rows || []).length) out.push(`Rates: ${(old.rows || []).length} → ${d.rows.length} rows`);
  }
  return out.length ? out : ['Same figures as the saved copy.'];
}
async function fbPick(files) {
  FB.msg = '';
  FB.pending = [];
  for (const file of files) {
    try {
      if (typeof XLSX === 'undefined') throw new Error('The spreadsheet reader has not loaded; reload the page');
      // raw serial dates (no cellDates): FHBooks reads Excel day numbers.
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const r = FHBooks.parse(FHBooks.sheetsFrom(XLSX, wb));
      if (r.error) { FB.pending.push({ file: file.name, error: r.error }); continue; }
      const data = FHBooks.clean(r.kind, r.data);
      await fbLoad(r.kind);
      const old = FB.docs[r.kind] && FB.docs[r.kind].data;
      FB.pending.push({ file: file.name, kind: r.kind, data, checks: r.checks, ok: r.ok, summary: FHBooks.summaryOf(r.kind, data), asOf: FHBooks.asOfOf(r.kind, data), diff: fbDiff(r.kind, data, old) });
    } catch (e) { FB.pending.push({ file: file.name, error: e.message }); }
  }
  // One workbook of each kind: the last picked wins.
  const seen = new Set();
  FB.pending = FB.pending.reverse().filter(p => !p.kind || (!seen.has(p.kind) && seen.add(p.kind))).reverse();
  renderFinBooks();
}
async function fbSave() {
  const todo = FB.pending.filter(p => p.kind && p.ok);
  if (!todo.length) return;
  const done = [];
  for (const p of todo) {
    try {
      const res = await pinFetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fin: p.kind, data: p.data, fileName: p.file }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || 'HTTP ' + res.status);
      delete FB.docs[p.kind];
      done.push(FHBooks.LABELS[p.kind]);
    } catch (e) { FB.msg = `<span class="fe-bad">${esc(FHBooks.LABELS[p.kind])}: ${esc(e.message)}</span>`; renderFinBooks(); return; }
  }
  FB.pending = [];
  FB.msg = `<span class="fe-ok">✓ Saved ${esc(done.join(', '))}. Every finance page now uses them.</span>`;
  refreshSources();
  renderFinBooks();
}
function renderFinBooks() {
  const el = $('#finBooks');
  if (!el) return;
  Object.keys(FHBooks.DOC_KEYS).forEach(k => fbDoc(k));
  const saved = Object.keys(FHBooks.DOC_KEYS).map(k => {
    const d = FB.docs[k];
    const st = d === undefined ? 'Loading…' : d ? `As of ${esc(FHBooks.asOfOf(k, d.data) || '–')} · ${esc(FHBooks.summaryOf(k, d.data))} · ${esc(d.fileName || '')}` : 'Not uploaded yet';
    return `<tr><td><b>${esc(FHBooks.LABELS[k])}</b></td><td>${st}</td><td class="muted">${d && d.savedAt ? esc(agoText(Date.now() - d.savedAt)) : ''}</td></tr>`;
  }).join('');
  const pend = FB.pending.map(p => {
    if (p.error) return `<div class="fb-file bad"><div class="fb-h"><b>${esc(p.file)}</b> <span class="fe-badge bad">not read</span></div><div class="fe-bad">${esc(p.error)}</div></div>`;
    const failed = p.checks.filter(c => !c.ok);
    return `<div class="fb-file ${p.ok ? 'ok' : 'bad'}">
      <div class="fb-h"><b>${esc(p.file)}</b> <span class="fe-badge blue">${esc(FHBooks.LABELS[p.kind])}</span> <span class="fe-badge ${p.ok ? 'ok' : 'bad'}">${p.ok ? `${p.checks.length} checks passed` : `${failed.length} of ${p.checks.length} checks failed`}</span></div>
      <div class="small">As of <b>${esc(p.asOf || '–')}</b> · ${esc(p.summary)}</div>
      ${failed.length ? `<ul class="fb-list fe-bad">${failed.map(c => `<li>${esc(c.label)}${c.detail ? ` (${esc(c.detail)})` : ''}</li>`).join('')}</ul><div class="small">Fix these in the workbook and pick it again; nothing is saved while a check fails.</div>` : ''}
      <div class="small muted" style="margin-top:4px">Changes against the saved copy:</div>
      <ul class="fb-list">${p.diff.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
    </div>`;
  }).join('');
  const canSave = FB.pending.some(p => p.kind && p.ok);
  el.innerHTML = `<div class="ph">Finance workbooks</div>
    <div class="pb">
      <p class="small muted" style="margin:0 0 8px">Management accounts (P&amp;L, balance sheet, cash flow), aggregator bank settlements with contract dates, and the verified rates. Each workbook is read in this browser and checked (lines add up, the balance sheet balances, settlements match the sheet's totals); only figures, dates and contract numbers are saved, never notes, names or bank details.</p>
      <table class="fb-saved"><tbody>${saved}</tbody></table>
      <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
        <label class="btn-yellow" style="padding:4px 14px;font-size:12px;cursor:pointer">⤒ Pick workbooks<input type="file" id="fbFile" accept=".xlsx,.xls" multiple hidden></label>
        ${canSave ? '<button class="btn-dark" id="fbSave" style="padding:4px 14px;font-size:12px">Save checked workbooks</button><button class="btn-dark" id="fbCancel" style="padding:4px 14px;font-size:12px">Cancel</button>' : ''}
        <span id="fbMsg" class="small">${FB.msg}</span>
      </div>
      ${pend ? `<div class="fb-pending">${pend}</div>` : ''}
    </div>`;
  $('#fbFile').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) fbPick(f); };
  if ($('#fbSave')) $('#fbSave').onclick = () => { $('#fbSave').disabled = true; fbSave(); };
  if ($('#fbCancel')) $('#fbCancel').onclick = () => { FB.pending = []; FB.msg = ''; renderFinBooks(); };
}

// Jaddaf runs on UrbanPiper Atlas, which has no read API and no webhook set
// up. The Atlas bookmarklet (atlas-capture.js) copies orders or the
// catalogue from a signed-in Atlas tab; pasting it here saves it for
// everyone through /api/up-import (shared rules in public/atlas.js).
// Receiving end of the bookmarklet's "Connect dashboard": it opens this page
// with ?atlas-connect=1 and posts the Atlas session here (postMessage, never
// in a URL). Only messages from the Atlas origin are accepted.
const ATLAS_ORIGIN = 'https://atlas.urbanpiper.com';
(function atlasConnectReceiver() {
  let params;
  try { params = new URLSearchParams(location.search); } catch (_) { return; }
  if (!params.has('atlas-connect') || !window.opener) return;
  try { history.replaceState(null, '', location.pathname + '#sources'); } catch (_) {}
  let handled = false;
  window.addEventListener('message', async e => {
    if (e.origin !== ATLAS_ORIGIN || !e.data || e.data.type !== 'fh-atlas-token' || handled) return;
    handled = true;
    let j;
    try {
      const r = await fetch('/api/up-connect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: e.data.token }) });
      j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
    } catch (err) { j = { ok: false, error: err.message }; }
    try { e.source.postMessage({ type: 'fh-atlas-connected', ok: !!j.ok, error: j.error || null, useUntil: j.useUntil || null }, ATLAS_ORIGIN); } catch (_) {}
    const t = j.ok ? `Atlas connected until ${new Date(j.useUntil).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}. Syncing Jaddaf with Motor City…` : 'Atlas not connected: ' + j.error;
    const m = $('#syncMsg'); if (m) { m.textContent = t; m.className = 'sync-msg' + (j.ok ? ' ok' : ' err'); }
    refreshSources();
    if (j.ok) syncNow(false);
  });
  try { window.opener.postMessage({ type: 'fh-atlas-ready' }, ATLAS_ORIGIN); } catch (_) {}
})();

function openAtlasModal(msg) {
  const body = $('#kpiModalBody');
  const up = S.sources && S.sources.sources.find(x => x.id === 'upOrders');
  body.innerHTML = `<div class="agg-form">
    <div><b>Live orders (set up once):</b> in Atlas open <b>Settings → Webhooks → Add Webhook</b>, URL <code>${esc(location.origin)}/api/up-webhook</code>, events <b>Order Relay</b> and <b>Order Status Update</b>, retry on. Under <b>Headers</b> add <code>X-FH-Webhook-Key</code> with the key from your Vercel setting <code>UP_WEBHOOK_SECRET</code>, for both events. Jaddaf orders then arrive by themselves, with no reconnecting.
      ${up && up.note ? `<div class="muted small" style="margin-top:4px">${esc(up.note)}</div>` : ''}</div>
    <div><b>Optional, for the menu catalogue and the daily cross-check:</b> drag <a class="agg-bm" id="atlasBookmarklet" href="#" title="Drag me to your bookmarks bar">🍽 FoodHive Atlas</a> to your bookmarks bar (once), then in a signed-in <a href="https://atlas.urbanpiper.com/orders" target="_blank" rel="noopener">Atlas</a> tab click it and press <b>Connect dashboard</b>. The session lasts about 7 days.</div>
    <div>Without a connection you can still capture by hand: in the bookmark press <b>Capture orders</b> (or <b>Capture catalogue</b>), then paste here:
      <textarea id="atlasPaste" placeholder='{"kind":"orders","orders":[...]}'></textarea></div>
    <div id="atlasMsg" class="${msg && msg.err ? 'agg-err' : ''}">${msg ? esc(msg.text) : ''}</div>
    <div class="row" style="gap:6px"><button class="btn-yellow" id="atlasSave" style="padding:4px 14px;font-size:12px">Save to dashboard</button>
      <span class="muted small">Orders are matched by Atlas order id, so capturing the same days again just updates them. Test orders are skipped.</span></div>
  </div>`;
  openKpiModal('Update Jaddaf from Atlas', 'Orders arrive by UrbanPiper webhook. The optional Atlas session (about 7 days) is stored privately on the server and never shown.');
  fetch('atlas-capture.js', { cache: 'no-store' }).then(r => r.text()).then(src => { const a = $('#atlasBookmarklet'); if (a) a.href = 'javascript:' + encodeURIComponent(src.replace(/\/\*[\s\S]*?\*\//g, '').replace('__FH_DASHBOARD__', location.origin).trim()); }).catch(() => {});
  $('#atlasBookmarklet').onclick = e => { e.preventDefault(); };
  const say = (text, err) => { const m = $('#atlasMsg'); m.textContent = text; m.className = err ? 'agg-err' : ''; };
  $('#atlasPaste').oninput = () => {
    const t = $('#atlasPaste').value.trim();
    if (!t) return say('');
    try { const p = JSON.parse(t); const e = FHAtlas.validate(p); say(e || 'Ready to save: ' + FHAtlas.summary(p) + '.', !!e); }
    catch (_) { say('That is not a complete capture. Copy it again from the Atlas bookmark.', true); }
  };
  $('#atlasSave').onclick = async () => {
    let p;
    try { p = JSON.parse($('#atlasPaste').value.trim()); } catch (_) { return say('Paste the capture from the Atlas bookmark first.', true); }
    const e = FHAtlas.validate(p);
    if (e) return say(e, true);
    $('#atlasSave').disabled = true;
    say('Saving…');
    try {
      const r = await fetch('/api/up-import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || 'HTTP ' + r.status);
      $('#atlasPaste').value = '';
      say(j.kind === 'orders'
        ? `Saved: ${j.added} new and ${j.updated} updated Jaddaf orders${j.skippedTests ? `, ${j.skippedTests} test orders skipped` : ''}. ${j.total} Jaddaf orders in total. Reloading data…`
        : `Saved ${j.items} catalogue items (${j.disabled} switched off). Reloading data…`);
      await loadLive();
      refreshSources();
      say($('#atlasMsg').textContent.replace('Reloading data…', 'Dashboard updated.'));
    } catch (err) { say('Could not save: ' + err.message, true); }
    finally { const b = $('#atlasSave'); if (b) b.disabled = false; }
  };
}
$('#sourcesPill') && ($('#sourcesPill').onclick = () => show('sources'));
refreshSources();
setInterval(() => { if (document.visibilityState !== 'hidden') refreshSources(); }, 60 * 1000);

// ---------------- Executive Summary (#exec) ----------------
// A monthly slide deck in the shape of the ops "Executive Summary": every
// slide states the month's figure against the month before, charts the last
// four months, and lists Key Highlights / Key Focus written from the numbers
// by fixed rules (no typed commentary). Only the Branch filter applies. The
// month in progress is compared with the same days of the month before, so
// a half month is never set against a whole one.
const EX = { month: null, idx: 0, ro: null };
const EX_TREND = 4;
const EX_W = 1280, EX_H = 720;
// The 86 log is thin before mid-November 2026; a month with fewer events
// than this is not compared against (it read as "+10,600%").
const EX_MIN_86 = 20;
const prevMonthKey = k => { const [y, m] = k.split('-').map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7); };
const monthEndKey = k => { const [y, m] = k.split('-').map(Number); return `${k}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`; };
const shortMonth = k => new Date(k + '-01T00:00:00Z').toLocaleString('en', { month: 'short', timeZone: 'UTC' });
const monthYY = k => `${shortMonth(k)} ’${k.slice(2, 4)}`;
const aed = v => (isNum(v) ? 'AED ' + money(v) : '–');
const minSec = v => { if (v == null) return '–'; const s = Math.round(v * 60); return `${Math.floor(s / 60)} min ${pad(s % 60)} sec`; };
const minTxt = v => (v == null ? '–' : v.toFixed(1) + ' min');
const pcOr = (v, d = 1) => (v == null ? '–' : pc(v, d));
const exDayMemo = new WeakMap();
const oDay = o => { let d = exDayMemo.get(o); if (!d) { d = dkey(o.receivedAt); exDayMemo.set(o, d); } return d; };

// [from, to] of month k. The month in progress ends at the latest order day;
// `days` cuts a month to its first n days (the like-for-like comparison).
function exRange(k, latest, days) {
  let to = monthEndKey(k);
  if (latest && to > latest) to = latest;
  if (days) { const cut = `${k}-${pad(Math.min(days, +monthEndKey(k).slice(8)))}`; if (cut < to) to = cut; }
  return [k + '-01', to];
}

// Every figure the deck uses, from one set of orders.
function exFig(all) {
  const O = all.filter(o => !o.cancelled);
  const C = all.filter(o => o.cancelled && !isDupCancel(o));
  const rateBase = all.length - all.filter(isDupCancel).length;
  const net = sum(O, o => o.netSales), gross = sum(O, o => o.receiptTotal), disc = sum(O, o => o.discount);
  const comm = sum(O, o => FHCommission.platformCostForOrder(o)); // per-order platform cost (fixed fees are not split by group)
  const days = new Set(O.map(oDay)).size;
  const timed = [];
  O.forEach(o => { const p = prepOf(o); if (p != null) timed.push({ o, p, d: p - (o.estPrep != null ? o.estPrep : EST_DEFAULT) }); });
  const late = timed.filter(x => x.d > DELAY_LIMIT);
  const deliv = O.map(o => mins(o.acceptedAt || o.receivedAt, o.deliveredAt)).filter(v => v != null);
  const rated = O.map(orderRating).filter(v => v != null);
  return {
    all, O, C, timed, late, net, gross, disc, comm, orders: O.length, days,
    aov: O.length ? net / O.length : null,
    daily: days ? net / days : null,
    discPct: gross ? disc / gross : null,
    commPct: net ? comm / net : null,
    afterComm: net - comm,
    cancels: C.length, cancelRate: rateBase ? C.length / rateBase : null,
    cancelAmt: sum(C, o => o.receiptTotal),
    postCancel: C.filter(o => o.postCancelled).length,
    prep: timed.length ? avg(timed.map(x => x.p)) : null,
    delayedPct: timed.length ? late.length / timed.length : null,
    avgDelay: late.length ? avg(late.map(x => x.d - DELAY_LIMIT)) : null,
    delivery: deliv.length ? avg(deliv) : null,
    // Share of orders with a delivered time: Jaddaf (UrbanPiper) reports it
    // for only ~40% of orders, so its delivery time is a sample.
    deliveryCover: O.length ? deliv.length / O.length : null,
    rating: rated.length ? avg(rated) : null
  };
}
function exEvents(r, loc) { return S.items.filter(x => { const d = dkey(x.at); return d >= r[0] && d <= r[1] && eq(x.location, loc); }); }

function exContext() {
  const latest = latestKey();
  const months = uniq(S.orders.map(oDay).map(d => d.slice(0, 7))).sort();
  if (!latest || !months.length) return null;
  // Months before today's (Dubai) month are complete, even before the first
  // order of the new month arrives.
  const done = months.filter(m => m < dkey(Date.now()).slice(0, 7));
  if (!EX.month || !months.includes(EX.month)) EX.month = done.length ? done[done.length - 1] : months[months.length - 1];
  const M = EX.month, P = prevMonthKey(M), loc = S.f.location;
  const cur = exRange(M, latest);
  const partial = cur[1] < monthEndKey(M);
  const prev = exRange(P, latest, partial ? +cur[1].slice(8) : 0);
  const scope = r => S.orders.filter(o => { const d = oDay(o); return d >= r[0] && d <= r[1] && eq(o.location, loc); });
  // Order history starts mid-month (17 Aug 2026; a kitchen's first month too).
  // That month is labelled "from 17" and is never compared against: a half
  // month set against a full one read as growth that never happened.
  const firstDay = S.orders.reduce((m, o) => { if (!eq(o.location, loc)) return m; const d = oDay(o); return !m || d < m ? d : m; }, '');
  const startsLate = k => firstDay.slice(0, 7) === k && firstDay > k + '-01';
  const fromTxt = k => (startsLate(k) ? ` (from ${+firstDay.slice(8)})` : '');
  const trend = months.filter(m => m <= M).slice(-EX_TREND).map(k => {
    const r = exRange(k, latest), all = scope(r), f = exFig(all);
    // Two-line axis label when the month is partial ("Aug ’26" / "from 17").
    const note = (startsLate(k) ? `from ${+firstDay.slice(8)}` : '') + (r[1] < monthEndKey(k) ? (startsLate(k) ? ' · ' : '') + 'MTD' : '');
    return { k, r, f, ev: exEvents(r, loc), label: note ? [monthYY(k), note] : monthYY(k) };
  });
  const noCompare = !months.includes(P) || startsLate(P) || startsLate(M);
  const curAll = scope(cur), prevAll = noCompare ? [] : scope(prev);
  return {
    M, P, loc, latest, months, cur, prev, partial, trend, noCompare, firstDay,
    c: exFig(curAll), p: exFig(prevAll),
    ev: exEvents(cur, loc), evP: noCompare ? [] : exEvents(prev, loc),
    mName: monthLabel(M) + fromTxt(M) + (partial ? ` (1–${+cur[1].slice(8)})` : ''),
    pShort: noCompare ? `${shortMonth(P)} (no full month)` : partial ? `${shortMonth(P)} 1–${+prev[1].slice(8)}` : shortMonth(P)
  };
}

// Change chip. mode rel = % change, pp = percentage points, abs = plain
// difference (minutes, stars). goodUp says which direction is green.
function exChip(cur, prev, { mode = 'rel', goodUp = true, unit = '', dp = 1 } = {}) {
  if (cur == null || prev == null || (mode === 'rel' && !prev)) return '';
  const d = mode === 'rel' ? (cur - prev) / Math.abs(prev) : cur - prev;
  if (Math.abs(d) < 1e-9) return '<span class="ex-chip flat">no change</span>';
  const up = d > 0;
  const txt = mode === 'rel' ? pc(Math.abs(d), 1) : mode === 'pp' ? (Math.abs(d) * 100).toFixed(dp) + ' pp' : Math.abs(d).toFixed(dp) + unit;
  return `<span class="ex-chip ${up === goodUp ? 'good' : 'bad'}">${up ? '▲' : '▼'} ${txt}</span>`;
}
const exVerb = (c, p) => (c == null || p == null ? 'came to' : c > p ? 'increased to' : c < p ? 'decreased to' : 'held at');
const exFrom = (c, p, fmt, X) => (p == null || (!p && !X.p.orders) ? '' : ` from ${fmt(p)} in ${X.pShort}`);
const exSent = (name, c, p, fmt, X) => `${name} ${exVerb(c, p)} <b>${fmt(c)}</b>${exFrom(c, p, fmt, X)}`;
const exB = (title, text) => `<b>${esc(title)}</b> — ${text}`;

// Ranked groups with their figures, e.g. channels or brands.
function exGroups(all, kf, prevAll) {
  const prevBy = new Map(groupBy(prevAll || [], kf).map(g => [g.k, exFig(g.rows)]));
  return groupBy(all, kf).map(g => ({ k: g.k, f: exFig(g.rows), p: prevBy.get(g.k) || exFig([]) })).sort((a, b) => b.f.net - a.f.net);
}

// Canvas ids per deck: both decks stay in the page, so sharing ids made
// getElementById find the other deck's canvas and leave this one blank.
let exChartN = 0, exChartPre = 'exc';
const exCid = () => exChartPre + (++exChartN);
function exBox(id, title, sub = '') {
  return `<div class="ex-cbox"><div class="ex-ch">${esc(title)}${sub ? `<span>${esc(sub)}</span>` : ''}</div><div class="ex-cv"><canvas id="${id}"></canvas></div></div>`;
}
const exRgba = (hex, a) => { const h = hex.replace('#', ''); const n = parseInt(h.length === 3 ? h.replace(/./g, c => c + c) : h, 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`; };
// Bar, horizontal bar or line chart for a slide. datasets: [{label, data, color}]
function exChart(id, type, labels, datasets, fmt, { horizontal = false } = {}) {
  if (!labels.length || !datasets.some(d => d.data.some(v => v))) return mk(id, { __empty: true });
  // Gradient fills, built per draw from the chart area (no animation).
  const grad = (hex, from, to, alongX) => ctx => {
    const { ctx: g, chartArea: a } = ctx.chart;
    if (!a) return exRgba(hex, from);
    const gr = alongX ? g.createLinearGradient(a.left, 0, a.right, 0) : g.createLinearGradient(0, a.bottom, 0, a.top);
    gr.addColorStop(0, exRgba(hex, to)); gr.addColorStop(1, exRgba(hex, from));
    return gr;
  };
  const last = labels.length - 1;
  const ds = datasets.map((d, i) => {
    const col = d.color || (i ? '#bfc6c9' : Y);
    return type === 'line'
      ? { label: d.label, data: d.data, borderColor: col, backgroundColor: grad(col, 0.22, 0, false), fill: datasets.length === 1 ? 'origin' : false,
          pointRadius: c => (c.dataIndex === last ? 6 : 3.5), pointHoverRadius: 7, pointBackgroundColor: c => (c.dataIndex === last ? col : '#fff'), pointBorderColor: col, pointBorderWidth: 2, borderWidth: 3, tension: 0.35, spanGaps: true }
      : { label: d.label, data: d.data, backgroundColor: grad(col, 1, i || d.color === '#bfc6c9' ? 0.55 : 0.6, horizontal), borderRadius: 6, borderSkipped: false, maxBarThickness: horizontal ? 18 : 56 };
  });
  const cat = { grid: { display: false }, ticks: { font: { size: 11 }, color: '#333', autoSkip: false, callback: function (v) { const l = this.getLabelForValue(v); return Array.isArray(l) ? l : trunc(l, horizontal ? 22 : 14); } } };
  const val = { display: false, beginAtZero: true, grace: horizontal ? '28%' : '18%' };
  mk(id, {
    type, data: { labels, datasets: ds },
    options: baseOpts({
      devicePixelRatio: 2,
      indexAxis: horizontal ? 'y' : 'x',
      layout: { padding: { top: type === 'line' ? 26 : 16, right: horizontal ? 40 : 14, left: 4 } },
      plugins: {
        legend: { display: datasets.length > 1, position: 'top', align: 'end', labels: { boxWidth: 9, boxHeight: 9, font: { size: 10 } } },
        tooltip: { ...pbiTooltip, callbacks: { label: c => ` ${c.dataset.label}: ${fmt(c.raw)}` } },
        datalabels: { display: ctx => (ctx.dataset.data[ctx.dataIndex] == null ? false : 'auto'), anchor: 'end', align: horizontal ? 'end' : 'top', offset: 2, font: { size: 10.5, weight: '700' }, color: K, formatter: v => fmt(v), clamp: true }
      },
      scales: horizontal ? { x: val, y: cat } : { x: cat, y: val }
    })
  });
}
const exTrendChart = (X, title, pick, fmt, type = 'bar', sub = '') => {
  const id = exCid();
  return { html: exBox(id, title, sub), draw: () => exChart(id, type, X.trend.map(t => t.label), [{ label: title, data: X.trend.map(t => pick(t)), color: type === 'line' ? K : null }], fmt) };
};
const exHiFocus = (hi, focus) => `
  <div class="ex-hf">
    <div class="ex-hf-col"><div class="ex-hf-h">Key Highlights</div><ul>${hi.slice(0, 5).map(x => `<li>${x}</li>`).join('')}</ul></div>
    <div class="ex-hf-col focus"><div class="ex-hf-h">Key Focus</div><ul>${(focus.length ? focus : ['<b>Hold the line</b> — no figure moved the wrong way this month; keep the current routines.']).slice(0, 4).map(x => `<li>${x}</li>`).join('')}</ul></div>
  </div>`;
// Four charts on the left, highlights and focus on the right.
const exFourUp = (charts, hi, focus, note = '') => ({
  body: `<div class="ex-4up"><div class="ex-grid4">${charts.map(c => c.html).join('')}</div>${exHiFocus(hi, focus)}</div>${note ? `<div class="ex-fine">${esc(note)}</div>` : ''}`,
  draw: () => charts.forEach(c => c.draw()),
  focus
});

// UrbanPiper sends reason codes (DELIVERY_ETA_TOO_LONG); show them as words.
const reasonLabel = r => {
  if (!r) return 'No reason';
  if (!/^[A-Z0-9_]+$/.test(r)) return r;
  const t = r.toLowerCase().replace(/_/g, ' ').replace(/\beta\b/, 'ETA');
  return t[0].toUpperCase() + t.slice(1);
};
// First match wins, so platform-side causes come before kitchen ones.
const EX_REASON_ACTIONS = [
  [/cancell?ed by (talabat|deliveroo|careem|keeta|noon)|aggregator|courier|rider|driver|\beta\b/i, 'Raise platform-side cancellations (rider, ETA, platform) with the aggregator, ask for the cause and claim back orders the kitchen was not at fault for'],
  [/closed|busy|capacity/i, 'Keep store hours and busy mode in step across platforms so orders are not taken that cannot be made'],
  [/item|unavailab|stock|\b86\b|sold out/i, 'Improve item availability: switch 86s off on every platform at once and review par levels'],
  [/late|delay|long|slow|wait/i, 'Protect prep times at peak: pre-batch top items and staff the busiest hours'],
  [/wrong|missing|incorrect|quality|cold|spill|damag|mistake|error|content|misleading/i, 'Tighten order accuracy: packing checklist and a final check before dispatch'],
  [/address|location|area/i, 'Confirm addresses on risky orders and escalate repeat cases with the aggregator'],
  [/unprofessional|behaviou?r|rude/i, 'Brief the team on courtesy with riders and customers and review the incident'],
  [/customer|user|changed|request|mind|payment|modification/i, 'Cut customer cancellations: clear photos, descriptions and realistic delivery times']
];
const exReasonAction = (reason, n) => { const hit = EX_REASON_ACTIONS.find(([re]) => re.test(reason || '')); return hit ? `${hit[1]} (“${esc(reason)}”, ${n} orders).` : `Find the cause behind “${esc(reason || 'No reason')}” (${n} orders) and give it an owner.`; };
const EX_JADDAF_PREP = 'Jaddaf prep is Accepted → Ready (UrbanPiper sends no Started time), so it includes queue time.';

// ---- slides ----
function exCover(X) {
  const scope = X.loc === 'All' ? 'Motor City · Jaddaf' : (Array.isArray(X.loc) ? X.loc.join(' · ') : X.loc);
  return {
    title: '', cls: 'ex-cover-slide',
    body: `<div class="ex-cover">
      <img src="assets/logo.png" alt="FoodHive" class="ex-cover-logo">
      <div class="ex-cover-num" aria-hidden="true">${esc(shortMonth(X.M).toUpperCase())}</div>
      <div class="ex-cover-k">Operations &amp; Sales</div>
      <div class="ex-cover-t">Executive Summary</div>
      <div class="ex-cover-m">${esc(X.mName)}</div>
      <div class="ex-cover-s">${esc(scope)} · ${X.noCompare ? 'first month of order history, no comparison' : 'compared with ' + esc(X.partial ? X.pShort : monthLabel(X.P))}</div>
      <div class="ex-cover-f">Prepared ${esc(new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Dubai' }))} from GrubCENTER and UrbanPiper order data</div>
    </div>`
  };
}

const exSvg = d => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const EX_ICONS = {
  'Net Sales': exSvg('<path d="M3 17l6-6 4 4 8-8"/><path d="M14 7h7v7"/>'),
  'Orders': exSvg('<path d="M6 2l1.5 4h9L18 2"/><rect x="3" y="6" width="18" height="15" rx="2"/><path d="M9 11h6"/>'),
  'Average Order Value': exSvg('<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.7 12.4a2 2 0 0 0 2 1.6h8.6a2 2 0 0 0 2-1.6L22 7H6"/>'),
  'Avg Net Sales / Day': exSvg('<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4"/>'),
  'Net after Per-order Costs': exSvg('<path d="M19 5L5 19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>'),
  'Cancellation Rate': exSvg('<circle cx="12" cy="12" r="9"/><path d="M15 9l-6 6M9 9l6 6"/>'),
  'Average Prep Time': exSvg('<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/>'),
  'Delayed %': exSvg('<path d="M12 3a9 9 0 1 0 9 9"/><path d="M12 7v5l3 3M17 3l4 4M21 3l-4 4"/>'),
  '86 per 100 Orders': exSvg('<path d="M4 7h16M6 7l1 13h10l1-13M9 7V4h6v3"/><path d="M10 11v6M14 11v6"/>'),
  'Aggregator Rating': exSvg('<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>')
};
function exGlance(X) {
  const { c, p } = X;
  const per100 = (ev, f) => (f.orders ? ev.length / f.orders * 100 : null);
  let rating = null;
  if (S.brandRatings) {
    const { rows } = aggMatrix();
    const all = rows.map(r => r.overall).filter(Boolean);
    const n = sum(all, x => x.count || 0);
    if (all.length) rating = { v: n ? sum(all, x => x.rating * (x.count || 0)) / n : avg(all.map(x => x.rating)), last: FHRatings.lastCapture(S.brandRatings) };
  }
  const card = (label, value, prevTxt, chip, note = '') => `<div class="ex-kc${/class="ex-chip good/.test(chip) ? ' up' : /class="ex-chip bad/.test(chip) ? ' down' : ''}"><div class="ex-kl"><span class="ex-ki">${EX_ICONS[label] || ''}</span>${esc(label)}</div><div class="ex-kv">${value}</div><div class="ex-kp">${chip}${prevTxt ? `<span>${prevTxt}</span>` : ''}</div>${note ? `<div class="ex-kn">${note}</div>` : ''}</div>`;
  const was = (v, fmt) => (p.orders || p.cancels ? `from ${fmt(v)} in ${esc(X.pShort)}` : '');
  const e100 = per100(X.ev, c), e100p = per100(X.evP, p);
  return {
    title: 'Operations Excellence — At a Glance',
    body: `<div class="ex-glance">
      <div class="ex-row-h">Sales</div>
      <div class="ex-krow">
        ${card('Net Sales', aed(c.net), was(p.net, aed), exChip(c.net, p.net))}
        ${card('Net after Per-order Costs', aed(c.afterComm), was(p.afterComm, aed), exChip(c.afterComm, p.afterComm), `platform costs ${pcOr(c.commPct)} of net`)}
        ${card('Orders', cnt(c.orders), was(p.orders, cnt), exChip(c.orders, p.orders))}
        ${card('Average Order Value', aed(c.aov), was(p.aov, aed), exChip(c.aov, p.aov))}
        ${card('Avg Net Sales / Day', aed(c.daily), was(p.daily, aed), exChip(c.daily, p.daily), `${c.days} trading days`)}
      </div>
      <div class="ex-row-h">Operations</div>
      <div class="ex-krow">
        ${card('Cancellation Rate', pcOr(c.cancelRate, 2), was(p.cancelRate, v => pcOr(v, 2)), exChip(c.cancelRate, p.cancelRate, { mode: 'pp', goodUp: false, dp: 2 }), `${cnt(c.cancels)} orders · ${aed(c.cancelAmt)}`)}
        ${card('Delayed %', pcOr(c.delayedPct), was(p.delayedPct, pcOr), exChip(c.delayedPct, p.delayedPct, { mode: 'pp', goodUp: false }), `over ${DELAY_LIMIT} min past estimated prep`)}
        ${card('Average Prep Time', minSec(c.prep), was(p.prep, minSec), exChip(c.prep, p.prep, { mode: 'abs', goodUp: false, unit: ' min' }))}
        ${card('Aggregator Rating', rating ? rating.v.toFixed(2) + '★' : '–', '', '', rating ? `partner portals, updated ${esc(fmtDay(rating.last))}` : 'not imported yet (Ratings page)')}
        ${card('86 per 100 Orders', e100 == null ? '–' : e100.toFixed(2), X.evP.length >= EX_MIN_86 ? was(e100p, v => (v == null ? '–' : v.toFixed(2))) : '', X.evP.length >= EX_MIN_86 ? exChip(e100, e100p, { mode: 'abs', goodUp: false, dp: 2 }) : '', `${cnt(X.ev.length)} items switched off`)}
      </div>
    </div>`
  };
}

function exSales(X) {
  const { c, p } = X;
  const ch = exGroups(c.all, o => o.channel, p.all);
  const br = exGroups(c.all, o => o.brand, p.all);
  const chTop = ch.slice(0, 6);
  const id = exCid(), id2 = exCid();
  const dowRows = DOW.map(d => { const rows = c.O.filter(o => dowOf(o.receivedAt) === d); const n = new Set(c.all.filter(o => dowOf(o.receivedAt) === d).map(oDay)).size; return { d, v: n ? sum(rows, o => o.netSales) / n : null }; });
  const charts = [
    exTrendChart(X, 'Net Sales by Month', t => t.f.net, money),
    exTrendChart(X, 'Orders by Month', t => t.f.orders, cnt),
    { html: exBox(id, 'Net Sales by Channel', `${shortMonth(X.M)} vs ${X.pShort}`), draw: () => exChart(id, 'bar', chTop.map(r => aggChName(r.k)), [{ label: shortMonth(X.M), data: chTop.map(r => r.f.net) }, { label: X.pShort, data: chTop.map(r => r.p.net) }], money, { horizontal: true }) },
    { html: exBox(id2, 'Average Day by Weekday', shortMonth(X.M)), draw: () => exChart(id2, 'bar', dowRows.map(r => r.d.slice(0, 3)), [{ label: 'Avg net sales / day', data: dowRows.map(r => r.v) }], money) }
  ];
  const hi = [exB('Net Sales', exSent('Net Sales', c.net, p.net, aed, X) + (p.net ? ` (${c.net >= p.net ? '+' : '−'}${pc(Math.abs(c.net - p.net) / p.net, 1)})` : '') + '.')];
  hi.push(exB('Volume & Basket', `${cnt(c.orders)} orders${p.orders ? ` vs ${cnt(p.orders)}` : ''}; AOV ${exVerb(c.aov, p.aov)} <b>${aed(c.aov)}</b>.`));
  if (br[0]) hi.push(exB('Top Brand', `${esc(br[0].k)} led with ${aed(br[0].f.net)} (${pc(br[0].f.net / (c.net || 1), 1)} of net sales).`));
  const movers = ch.filter(r => r.p.net).map(r => ({ ...r, d: r.f.net - r.p.net })).sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
  if (movers[0]) hi.push(exB('Biggest Channel Move', `${esc(aggChName(movers[0].k))} ${movers[0].d >= 0 ? 'grew' : 'fell'} by ${aed(Math.abs(movers[0].d))} (${pc(Math.abs(movers[0].d) / movers[0].p.net, 1)}).`));
  hi.push(exB('Discounts', `${pcOr(c.discPct)} of gross sales (${aed(c.disc)})${p.discPct != null ? `, ${c.discPct > p.discPct ? 'up' : 'down'} from ${pcOr(p.discPct)}` : ''}.`));
  const focus = [];
  const losers = movers.filter(r => r.d < 0).sort((a, b) => a.d - b.d);
  if (c.net < p.net && losers[0]) focus.push(exB('Recover Sales', `${esc(aggChName(losers[0].k))} lost ${aed(-losers[0].d)} against ${esc(X.pShort)}; review its listing, menu visibility and promotions.`));
  if (c.discPct != null && p.discPct != null && c.discPct - p.discPct > 0.01) focus.push(exB('Rein in Discounts', `discounts rose to ${pc(c.discPct, 1)} of gross; keep only the promotions that pay back in orders.`));
  if (c.aov != null && p.aov != null && c.aov < p.aov) focus.push(exB('Rebuild the Basket', `AOV slipped to ${aed(c.aov)}; push add-ons, combos and bundles at checkout.`));
  const dv = dowRows.filter(r => r.v != null).sort((a, b) => a.v - b.v);
  if (dv.length > 2) focus.push(exB(`Lift ${dv[0].d}s`, `the slowest day at ${aed(dv[0].v)} a day, ${pc(1 - dv[0].v / dv[dv.length - 1].v, 0)} below ${dv[dv.length - 1].d}; target it with a weekday offer.`));
  const dear = ch.filter(r => r.f.orders >= 30 && r.f.commPct != null).sort((a, b) => b.f.commPct - a.f.commPct)[0];
  if (dear && dear.f.commPct > 0.2) focus.push(exB('Protect Margin', `${esc(aggChName(dear.k))} costs ${pc(dear.f.commPct, 1)} of its net sales in commission; steer repeat customers to cheaper channels.`));
  return { title: 'Sales Highlights', ...exFourUp(charts, hi, focus) };
}

function exCancel(X) {
  const { c, p } = X;
  const reasons = groupBy(c.C, o => reasonLabel(o.reason)).map(g => ({ k: g.k, n: g.rows.length })).sort((a, b) => b.n - a.n);
  const chRate = groupBy(c.all.filter(o => !isDupCancel(o)), o => o.channel).map(g => ({ k: g.k, n: g.rows.length, x: g.rows.filter(o => o.cancelled).length })).filter(r => r.n >= 20).map(r => ({ ...r, r: r.x / r.n })).sort((a, b) => b.r - a.r);
  const brands = groupBy(c.C, o => o.brand).map(g => ({ k: g.k, n: g.rows.length })).sort((a, b) => b.n - a.n);
  const id = exCid(), id2 = exCid();
  const top6 = reasons.slice(0, 6), ch6 = chRate.slice(0, 6);
  const charts = [
    exTrendChart(X, 'Cancellation Rate by Month', t => t.f.cancelRate, v => pcOr(v, 2), 'line'),
    exTrendChart(X, 'Cancelled Orders by Month', t => t.f.cancels, cnt),
    { html: exBox(id, 'Top Cancellation Reasons', shortMonth(X.M)), draw: () => exChart(id, 'bar', top6.map(r => r.k), [{ label: 'Cancelled orders', data: top6.map(r => r.n), color: '#e0896b' }], cnt, { horizontal: true }) },
    { html: exBox(id2, 'Cancellation Rate by Channel', shortMonth(X.M)), draw: () => exChart(id2, 'bar', ch6.map(r => aggChName(r.k)), [{ label: 'Cancel rate', data: ch6.map(r => r.r), color: '#e0896b' }], v => pc(v, 1)) }
  ];
  const hi = [exB('Cancellations', `${exSent('The cancellation rate', c.cancelRate, p.cancelRate, v => pcOr(v, 2), X)} (${cnt(c.cancels)} orders).`)];
  hi.push(exB('Value Lost', `cancelled orders were worth ${aed(c.cancelAmt)} gross${p.cancelAmt ? ` vs ${aed(p.cancelAmt)}` : ''}.`));
  if (reasons[0]) hi.push(exB('Top Reason', `“${esc(reasons[0].k)}” — ${reasons[0].n} orders (${pc(reasons[0].n / c.cancels, 0)} of cancellations).`));
  if (chRate[0]) hi.push(exB('Highest-Rate Channel', `${esc(aggChName(chRate[0].k))} cancelled ${pc(chRate[0].r, 1)} of its orders.`));
  if (c.cancels) hi.push(exB('After Acceptance', `${cnt(c.postCancel)} (${pc(c.postCancel / c.cancels, 0)}) were cancelled after the kitchen accepted them.`));
  if (brands.length >= 3) hi.push(exB('Most Affected Brands', `${brands.slice(0, 3).map(b => esc(b.k)).join(', ')} — ${pc(sum(brands.slice(0, 3), b => b.n) / c.cancels, 0)} of cancellations.`));
  const focus = [];
  reasons.slice(0, 2).forEach((r, i) => focus.push(exB(i ? 'Next Reason' : 'Top Reason', exReasonAction(r.k, r.n))));
  if (chRate[0] && chRate[0].r > (c.cancelRate || 0) * 1.3) focus.push(exB(`Work with ${aggChName(chRate[0].k)}`, `${pc(chRate[0].r, 1)} of its orders cancelled against ${pcOr(c.cancelRate, 1)} overall.`));
  if (c.cancels && c.postCancel / c.cancels > 0.3) focus.push(exB('Cut Late Cancellations', `${c.postCancel} orders were cancelled after acceptance, often with food already made.`));
  if (brands[0]) focus.push(exB(`Review ${brands[0].k}`, `the most cancellations (${brands[0].n}); check its menu availability and prep load.`));
  return { title: 'Cancellation Highlights', ...exFourUp(charts, hi, focus) };
}

function exPrep(X) {
  const { c, p } = X;
  const id = exCid();
  const brandLate = groupBy(c.timed, x => x.o.brand).filter(g => g.rows.length >= 20).map(g => ({ k: g.k, n: g.rows.length, r: g.rows.filter(x => x.d > DELAY_LIMIT).length / g.rows.length })).sort((a, b) => b.r - a.r).slice(0, 7);
  const hours = groupBy(c.timed, x => dubaiHour(x.o.receivedAt)).filter(g => g.rows.length >= 20).map(g => ({ h: +g.k, n: g.rows.length, r: g.rows.filter(x => x.d > DELAY_LIMIT).length / g.rows.length })).sort((a, b) => b.r - a.r);
  const charts = [
    exTrendChart(X, 'Average Prep Time (min)', t => t.f.prep, v => (v == null ? '' : v.toFixed(1)), 'line'),
    exTrendChart(X, 'Delayed Orders %', t => t.f.delayedPct, v => pcOr(v, 1)),
    exTrendChart(X, 'Received → Delivered (min)', t => t.f.delivery, v => (v == null ? '' : v.toFixed(1)), 'line', c.deliveryCover != null && c.deliveryCover < 0.95 ? `${pc(c.deliveryCover, 0)} of orders report delivery` : ''),
    { html: exBox(id, 'Delayed % by Brand', `${shortMonth(X.M)} · 20+ orders`), draw: () => exChart(id, 'bar', brandLate.map(r => r.k), [{ label: 'Delayed', data: brandLate.map(r => r.r), color: '#e0896b' }], v => pc(v, 1), { horizontal: true }) }
  ];
  const hi = [exB('Prep Time', `${exSent('Average prep time', c.prep, p.prep, minSec, X)}.`)];
  hi.push(exB('Delayed %', `${exSent('The share of delayed orders', c.delayedPct, p.delayedPct, pcOr, X)}; a late order ran ${minTxt(c.avgDelay)} past its allowance on average.`));
  if (c.delivery != null) hi.push(exB('Delivery', `${exSent('Received → Delivered', c.delivery, p.delivery, minTxt, X)}${c.deliveryCover < 0.95 ? ` (from the ${pc(c.deliveryCover, 0)} of orders that report a delivered time)` : ''}.`));
  if (X.loc === 'All') {
    const kit = KITCHENS.map(k => ({ k, f: exFig(c.all.filter(o => o.location === k)) })).filter(x => x.f.prep != null);
    if (kit.length === 2) hi.push(exB('Kitchens', kit.map(x => `${x.k} ${minTxt(x.f.prep)} · ${pcOr(x.f.delayedPct)} delayed`).join('; ') + '.'));
  }
  if (brandLate[0]) hi.push(exB('Slowest Brand', `${esc(brandLate[0].k)} — ${pc(brandLate[0].r, 1)} of its orders delayed.`));
  const focus = [];
  if (c.delayedPct != null && c.delayedPct > 0.15) focus.push(exB('Bring Delays Under 15%', `${pc(c.delayedPct, 1)} of orders ran over ${DELAY_LIMIT} min past estimate; pre-batch the top sellers before each peak.`));
  else if (c.delayedPct != null && p.delayedPct != null && c.delayedPct > p.delayedPct) focus.push(exB('Stop the Drift', `delayed orders rose to ${pc(c.delayedPct, 1)}; check station readiness at shift change.`));
  if (hours[0]) focus.push(exB(`Staff the ${pad(hours[0].h)}:00 Hour`, `${pc(hours[0].r, 0)} of its ${hours[0].n} orders were delayed — the worst hour of the day.`));
  if (brandLate[0]) focus.push(exB(`Fix ${brandLate[0].k}`, `review its recipes and station layout; ${pc(brandLate[0].r, 0)} of orders late.`));
  if (c.prep != null && p.prep != null && c.prep > p.prep) focus.push(exB('Reverse the Prep Rise', `prep time is up ${(c.prep - p.prep).toFixed(1)} min; hold every station to under ${Math.max(1, Math.floor(p.prep))} min.`));
  return { title: 'Prep Time & Delivery', ...exFourUp(charts, hi, focus, c.all.some(o => o.location === 'Jaddaf') ? EX_JADDAF_PREP : '') };
}

function exChannels(X) {
  const { c, p } = X;
  const ch = exGroups(c.all, o => o.channel, p.all).filter(r => r.f.orders || r.f.cancels);
  const td = (v, cls = '') => `<td class="${cls}">${v}</td>`;
  const rows = ch.map(r => `<tr><td class="ex-tl">${esc(aggChName(r.k))}</td>${td(aed(r.f.net))}${td(pc(r.f.net / (c.net || 1), 1))}${td(exChip(r.f.net, r.p.net) || '–')}${td(aed(r.f.afterComm))}${td(cnt(r.f.orders))}${td(aed(r.f.aov))}${td(pcOr(r.f.cancelRate, 2), r.f.cancelRate > 0.05 ? 'ex-bad' : '')}${td(pcOr(r.f.delayedPct), r.f.delayedPct > 0.2 ? 'ex-bad' : '')}${td(minTxt(r.f.prep))}${td(pcOr(r.f.discPct))}${td(pcOr(r.f.commPct))}</tr>`).join('');
  const tot = `<tr class="ex-tot"><td class="ex-tl">Total</td>${td(aed(c.net))}${td('100%')}${td(exChip(c.net, p.net) || '–')}${td(aed(c.afterComm))}${td(cnt(c.orders))}${td(aed(c.aov))}${td(pcOr(c.cancelRate, 2))}${td(pcOr(c.delayedPct))}${td(minTxt(c.prep))}${td(pcOr(c.discPct))}${td(pcOr(c.commPct))}</tr>`;
  const big = ch.filter(r => r.f.orders >= 30);
  const grow = X.noCompare ? null : big.filter(r => r.p.net).sort((a, b) => (b.f.net / b.p.net) - (a.f.net / a.p.net))[0];
  const keep = big.filter(r => r.f.net).sort((a, b) => a.f.afterComm / a.f.net - b.f.afterComm / b.f.net)[0];
  const canc = big.slice().sort((a, b) => (b.f.cancelRate || 0) - (a.f.cancelRate || 0))[0];
  const notes = [];
  if (grow) notes.push(exB('Fastest Growth', `${esc(aggChName(grow.k))} ${grow.f.net >= grow.p.net ? 'up' : 'down'} ${pc(Math.abs(grow.f.net / grow.p.net - 1), 1)} on ${esc(X.pShort)}.`));
  if (keep) notes.push(exB('Thinnest Margin', `${esc(aggChName(keep.k))} keeps ${pc(keep.f.afterComm / keep.f.net, 0)} of net sales after per-order costs.`));
  if (canc && canc.f.cancelRate) notes.push(exB('Most Cancellations', `${esc(aggChName(canc.k))} at ${pc(canc.f.cancelRate, 2)} of orders.`));
  return {
    title: 'Aggregator Scorecard',
    body: `<div class="ex-tablewrap"><table class="ex-table"><thead><tr><th class="ex-tl">Channel</th><th>Net Sales</th><th>Share</th><th>vs ${esc(X.pShort)}</th><th>Net after Comm.</th><th>Orders</th><th>AOV</th><th>Cancel %</th><th>Delayed</th><th>Avg Prep</th><th>Discount</th><th>Commission</th></tr></thead><tbody>${rows}${tot}</tbody></table></div>
      <div class="ex-notes">${notes.map(n => `<div>${n}</div>`).join('')}</div>
      <div class="ex-fine">Commission is estimated from each aggregator's contract terms (Commission page). Discount is a share of gross; cancel rate leaves out duplicated orders.</div>`,
    focus: canc && canc.f.cancelRate > 0.05 ? [exB(`Cancellations on ${aggChName(canc.k)}`, `${pc(canc.f.cancelRate, 1)} of its orders cancelled; take it up with the account manager.`)] : []
  };
}

// One slide per leading aggregator, four metrics each with a trend, the
// month's line and an action, like the per-platform pages of the ops deck.
function exSpotlight(X, chKey) {
  const pick = o => o.channel === chKey, chName = aggChName(chKey);
  const tr = X.trend.map(t => ({ label: t.label, f: exFig(t.f.all.filter(pick)) }));
  const c = exFig(X.c.all.filter(pick)), p = exFig(X.p.all.filter(pick));
  const reasons = groupBy(c.C, o => reasonLabel(o.reason)).sort((a, b) => b.rows.length - a.rows.length);
  const cell = (title, getter, fmt, type, sentence, action) => {
    const id = exCid();
    return {
      html: `<div class="ex-spot"><div class="ex-ch">${esc(title)}</div><div class="ex-spot-v"><canvas id="${id}"></canvas></div><p>${sentence}</p><p class="ex-act"><b>Action:</b> ${action}</p></div>`,
      draw: () => exChart(id, type, tr.map(t => t.label), [{ label: title, data: tr.map(t => getter(t.f)), color: type === 'line' ? K : null }], fmt)
    };
  };
  const cells = [
    cell('Net Sales', f => f.net, money, 'bar', `In ${esc(shortMonth(X.M))}, ${exSent('net sales', c.net, p.net, aed, X)}.`,
      c.net >= p.net || X.noCompare ? `Keep the top sellers live and visible on ${esc(chName)}; protect what is working.` : `Win back volume with a funded ${esc(chName)} campaign on the three best brands.`),
    cell('Average Order Value', f => f.aov, money, 'line', `${exSent('AOV', c.aov, p.aov, aed, X)} across ${cnt(c.orders)} orders.`,
      c.aov != null && p.aov != null && c.aov < p.aov ? `Add bundles and upsell prompts to ${esc(chName)} menus.` : 'Keep combos and add-ons prominent in the menu.'),
    cell('Cancellation Rate', f => f.cancelRate, v => pcOr(v, 2), 'line', `${exSent('The cancellation rate', c.cancelRate, p.cancelRate, v => pcOr(v, 2), X)}.`,
      reasons[0] ? exReasonAction(reasons[0].k, reasons[0].rows.length) : 'Keep cancellations at zero.'),
    cell('Delayed %', f => f.delayedPct, v => pcOr(v, 1), 'bar', `${exSent('Delayed orders', c.delayedPct, p.delayedPct, pcOr, X)}; average prep ${minTxt(c.prep)}.`,
      c.delayedPct != null && c.delayedPct > 0.15 ? `Tighten kitchen readiness for ${esc(chName)}'s peak hours to push delays below 15%.`
        : c.delayedPct != null && p.delayedPct != null && c.delayedPct > p.delayedPct ? `Delays are up ${((c.delayedPct - p.delayedPct) * 100).toFixed(1)} pp; check station readiness before ${esc(chName)}'s peak hours.`
          : 'Keep prep and dispatch routines as they are; delays are steady or falling.')
  ];
  return { title: `${chName} Highlights`, body: `<div class="ex-grid4 ex-spots">${cells.map(x => x.html).join('')}</div>`, draw: () => cells.forEach(x => x.draw()) };
}

function exBrands(X) {
  const { c, p } = X;
  const br = exGroups(c.all, o => o.brand, p.all).filter(r => r.f.orders);
  const top = br.slice(0, 12);
  const rows = top.map((r, i) => `<tr><td>${i + 1}</td><td class="ex-tl">${esc(r.k)}</td><td>${aed(r.f.net)}</td><td>${exChip(r.f.net, r.p.net) || (X.noCompare ? '–' : '<span class="ex-chip flat">new</span>')}</td><td>${cnt(r.f.orders)}</td><td>${aed(r.f.aov)}</td><td class="${r.f.cancelRate > 0.05 ? 'ex-bad' : ''}">${pcOr(r.f.cancelRate, 1)}</td><td class="${r.f.delayedPct > 0.2 ? 'ex-bad' : ''}">${pcOr(r.f.delayedPct)}</td><td>${minTxt(r.f.prep)}</td></tr>`).join('');
  const moved = br.filter(r => r.p.orders).map(r => ({ k: r.k, d: r.f.net - r.p.net }));
  const gain = moved.filter(r => r.d > 0).sort((a, b) => b.d - a.d).slice(0, 3);
  const drop = moved.filter(r => r.d < 0).sort((a, b) => a.d - b.d).slice(0, 3);
  const list = (title, arr, cls) => `<div class="ex-mv ${cls}"><div class="ex-hf-h">${title}</div>${arr.length ? arr.map(r => `<div><span>${esc(r.k)}</span><b>${r.d > 0 ? '+' : '−'}${aed(Math.abs(r.d))}</b></div>`).join('') : '<div class="muted">None</div>'}</div>`;
  const share3 = sum(br.slice(0, 3), r => r.f.net) / (c.net || 1);
  return {
    title: 'Brand Performance',
    body: `<div class="ex-brands"><div class="ex-tablewrap"><table class="ex-table"><thead><tr><th>#</th><th class="ex-tl">Brand</th><th>Net Sales</th><th>vs ${esc(X.pShort)}</th><th>Orders</th><th>AOV</th><th>Cancel %</th><th>Delayed</th><th>Avg Prep</th></tr></thead><tbody>${rows}</tbody></table></div>
      <div class="ex-side">${list('Biggest Gains', gain, 'up')}${list('Biggest Drops', drop, 'down')}
      <div class="ex-mv"><div class="ex-hf-h">Concentration</div><p>The top 3 brands make ${pc(share3, 0)} of net sales; ${br.length} brands sold this month.</p></div></div></div>`,
    focus: drop[0] ? [exB(`Recover ${drop[0].k}`, `down ${aed(-drop[0].d)} on ${esc(X.pShort)}; check availability, ratings and promotions.`)] : []
  };
}

function exKitchens(X) {
  if (X.loc !== 'All') return null;
  const kc = KITCHENS.map(k => ({ k, c: exFig(X.c.all.filter(o => o.location === k)), p: exFig(X.p.all.filter(o => o.location === k)) }));
  if (kc.some(x => !x.c.orders)) return null;
  const metrics = [
    ['Net Sales', f => f.net, aed, {}], ['Net after Per-order Costs', f => f.afterComm, aed, {}], ['Orders', f => f.orders, cnt, {}], ['AOV', f => f.aov, aed, {}],
    ['Cancellation Rate', f => f.cancelRate, v => pcOr(v, 2), { mode: 'pp', goodUp: false, dp: 2 }], ['Delayed %', f => f.delayedPct, pcOr, { mode: 'pp', goodUp: false }],
    ['Avg Prep Time', f => f.prep, minTxt, { mode: 'abs', goodUp: false, unit: ' min' }], ['Discount %', f => f.discPct, pcOr, { mode: 'pp', goodUp: false }]
  ];
  const id = exCid(), id2 = exCid();
  const tr = X.trend.map(t => ({ label: t.label, mc: exFig(t.f.all.filter(o => o.location === 'Motor City')), jd: exFig(t.f.all.filter(o => o.location === 'Jaddaf')) }));
  return {
    title: 'Kitchens — Motor City vs Jaddaf',
    body: `<div class="ex-kit"><div class="ex-tablewrap"><table class="ex-table"><thead><tr><th class="ex-tl">${esc(shortMonth(X.M))}</th>${kc.map(x => `<th>${x.k}</th><th>vs ${esc(X.pShort)}</th>`).join('')}</tr></thead><tbody>
      ${metrics.map(([n, g, fmt, o]) => `<tr><td class="ex-tl">${n}</td>${kc.map(x => `<td><b>${fmt(g(x.c))}</b></td><td>${exChip(g(x.c), g(x.p), o) || '–'}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div>
      <div class="ex-grid2">${exBox(id, 'Net Sales by Month')}${exBox(id2, 'Delayed Orders % by Month')}</div></div>
      <div class="ex-fine">${esc(EX_JADDAF_PREP)}</div>`,
    draw: () => {
      exChart(id, 'bar', tr.map(t => t.label), [{ label: 'Motor City', data: tr.map(t => t.mc.net), color: Y }, { label: 'Jaddaf', data: tr.map(t => t.jd.net), color: BLUE }], money);
      exChart(id2, 'bar', tr.map(t => t.label), [{ label: 'Motor City', data: tr.map(t => t.mc.delayedPct), color: Y }, { label: 'Jaddaf', data: tr.map(t => t.jd.delayedPct), color: BLUE }], v => pcOr(v, 1));
    }
  };
}

function exMenu(X) {
  const { c } = X;
  const okOrders = new Map(c.O.map(o => [o.id, o]));
  const covered = S.liFrom && S.liFrom <= X.cur[0];
  const lines = S.lineItems.filter(x => x.type === 'Menu Item' && (okOrders.has(x.orderId) || okOrders.has('up_' + x.orderId)));
  const sold = groupBy(lines, x => x.item).map(g => ({ k: g.k, q: sum(g.rows, x => x.qty || 0) })).sort((a, b) => b.q - a.q).slice(0, 8);
  const off = groupBy(X.ev, x => x.item).map(g => ({ k: g.k, n: g.rows.length })).sort((a, b) => b.n - a.n).slice(0, 8);
  const offBrand = groupBy(X.ev, x => x.brand).sort((a, b) => b.rows.length - a.rows.length)[0];
  const id = exCid(), id2 = exCid();
  const per100 = t => (t.f.orders ? t.ev.length / t.f.orders * 100 : null);
  const charts = [
    exTrendChart(X, '86 Events by Month', t => t.ev.length, cnt),
    exTrendChart(X, '86 per 100 Orders', per100, v => (v == null ? '' : v.toFixed(2)), 'line'),
    { html: exBox(id, 'Top Items Sold', `${shortMonth(X.M)} · quantity${covered ? '' : ' · loading history…'}`), draw: () => exChart(id, 'bar', sold.map(r => r.k), [{ label: 'Qty', data: sold.map(r => r.q) }], cnt, { horizontal: true }) },
    { html: exBox(id2, 'Most-86ed Items', shortMonth(X.M)), draw: () => exChart(id2, 'bar', off.map(r => r.k), [{ label: '86 events', data: off.map(r => r.n), color: '#e0896b' }], cnt, { horizontal: true }) }
  ];
  const e = X.ev.length, ep = X.evP.length;
  const hi = [exB('86 Events', `${ep >= EX_MIN_86 ? exSent('Items switched off', e, ep, cnt, X) : `Items switched off came to <b>${cnt(e)}</b>`}${c.orders ? ` — ${(e / c.orders * 100).toFixed(2)} per 100 orders` : ''}.`)];
  if (offBrand) hi.push(exB('Most 86s', `${esc(offBrand.k)} with ${offBrand.rows.length} (${pc(offBrand.rows.length / (e || 1), 0)}).`));
  if (off[0]) hi.push(exB('Most-86ed Item', `${esc(off[0].k)} — switched off ${off[0].n} times.`));
  if (sold[0] && covered) hi.push(exB('Best Seller', `${esc(sold[0].k)} — ${cnt(sold[0].q)} sold.`));
  const focus = [];
  if (off[0]) focus.push(exB('Fix the Repeat 86s', `${off.slice(0, 3).map(r => esc(r.k)).join(', ')} keep running out; raise their par levels and check supplier lead times.`));
  if (e > ep && ep >= EX_MIN_86) focus.push(exB('Reverse the Rise', `86 events are up ${pc((e - ep) / ep, 0)}; check stock before each peak.`));
  if (sold[0] && covered) focus.push(exB('Protect the Best Sellers', `never let ${esc(sold[0].k)} and the other top sellers run out at peak.`));
  return { title: 'Menu & Item Availability', ...exFourUp(charts, hi, focus) };
}

function exRatings(X) {
  if (!S.brandRatings) return null;
  const { rows, totals } = aggMatrix();
  if (!rows.length) return null;
  const cells = rows.flatMap(r => FHRatings.CHANNELS.filter(ch => r.per[ch]).flatMap(ch => (r.per[ch].rows || []).map(x => ({ brand: r.brand, ch, location: x.location, rating: x.rating, count: x.count }))));
  const low = cells.slice().sort((a, b) => a.rating - b.rating).slice(0, 8);
  const below = cells.filter(x => x.rating < 4);
  const chs = FHRatings.CHANNELS.filter(ch => totals[ch] && totals[ch].avg);
  const id = exCid();
  const band = v => FHRatings.band(v);
  return {
    title: 'Aggregator Ratings',
    body: `<div class="ex-rate">
      <div class="ex-rate-cards">${chs.map(ch => `<div class="ex-kc ${band(totals[ch].avg.rating)}"><div class="ex-kl">${esc(aggChName(ch))}</div><div class="ex-kv">${totals[ch].avg.rating.toFixed(2)}★</div><div class="ex-kn">captured ${esc(fmtDay(totals[ch].capturedAt))}${totals[ch].stale ? ' · stale' : ''}</div></div>`).join('')}</div>
      <div class="ex-grid2">
        <div class="ex-cbox"><div class="ex-ch">Lowest-Rated Listings<span>${below.length} of ${cells.length} below 4.0★</span></div>
          <table class="ex-table ex-compact"><thead><tr><th class="ex-tl">Brand</th><th class="ex-tl">Aggregator</th><th>Rating</th><th>Ratings</th></tr></thead><tbody>${low.map(x => `<tr><td class="ex-tl">${esc(x.brand)}${x.location ? ` <span class="muted">(${esc(x.location)})</span>` : ''}</td><td class="ex-tl">${esc(aggChName(x.ch))}</td><td class="${band(x.rating)}"><b>${x.rating.toFixed(2)}★</b></td><td>${x.count ? cnt(x.count) : '–'}</td></tr>`).join('')}</tbody></table></div>
        ${exBox(id, 'Order Experience Score by Month', 'ops estimate from prep time, 1–5')}
      </div>
      <div class="ex-fine">Store ratings are lifetime figures from the partner portals, not this month's. The experience score is the dashboard's prep-time estimate (Ratings page), not a customer rating.</div>
    </div>`,
    draw: () => exChart(id, 'line', X.trend.map(t => t.label), [{ label: 'Score', data: X.trend.map(t => t.f.rating), color: K }], v => (v == null ? '' : v.toFixed(2))),
    focus: below.length ? [exB('Lift Listings Below 4.0★', `${below.length} store listings, starting with ${esc(low[0].brand)} on ${esc(aggChName(low[0].ch))} (${low[0].rating.toFixed(2)}★); answer reviews and check packaging.`)] : []
  };
}

function exFinance(X) {
  const z = S.zoho;
  if (!z || !Array.isArray(z.trend)) return null;
  const byKey = new Map(z.trend.map(r => [r.key, r]));
  const T = X.trend.filter(t => byKey.has(t.k));
  if (!T.some(t => t.k === X.M)) return null;
  // Group level: Zoho has no branch, so income is both kitchens.
  const group = t => S.orders.filter(o => { const d = oDay(o); return !o.cancelled && d >= t.r[0] && d <= t.r[1]; });
  // The same profit as the dashboard (Accounting "Profit (all costs)",
  // Accounts & Sales, EBITDA): it used to show Zoho's booked figure as "Net
  // Profit" (Nov 2026: 215.24K, 76.2% margin, before commission, payroll and
  // most cost of goods) against 71.78K on the dashboard.
  const ready = feEnsureMonths(T.map(t => t.k));
  // One statement per month (FHPnl): management accounts where they cover the
  // whole month (official), else the dashboard build-up.
  const rows = T.map(t => {
    const O = group(t), zexp = byKey.get(t.k).expenses || 0;
    const pf = acctFigures('All', { sel: false, from: t.r[0], to: t.r[1] });
    const hl = fbHeadline(t.r[0], t.r[1], { group: true });
    const off = hl ? hl.m : null;
    const s = off ? FHPnl.fromStatements(off) : FHPnl.fromDashboard({ net: pf.net, orders: O.length, food: pf.cg.foodCogs, packaging: pf.cg.packaging, platformTotal: pf.platform.total, card: pf.platform.card || 0, byCat: pf.byCat });
    const x = s.lines;
    return { label: t.label, inc: x.net, comm: x.platform + x.card, contribution: x.contribution, cm: s.ratios.cmPct, prime: s.ratios.primePct, costs: x.food + x.packaging + x.labour + x.occupancy + x.marketing + x.ga, np: x.ebitda, net: x.netResult, zohoNp: sum(O, o => o.netSales) - zexp, est: !off && pf.cg.estimated > 0, off: !!off, flash: !!(hl && hl.flash), dash: pf.opProfit };
  });
  const cur = rows[rows.length - 1], prv = rows.length > 1 ? rows[rows.length - 2] : null;
  const id = exCid(), id2 = exCid();
  const k = (l, v, pv, note) => `<div class="ex-kc"><div class="ex-kl">${l}</div><div class="ex-kv ${v < 0 ? 'ex-neg' : ''}">${aed(v)}</div><div class="ex-kp">${pv != null ? exChip(v, pv) : ''}</div>${note ? `<div class="ex-kn">${note}</div>` : ''}</div>`;
  return {
    title: 'Financial Snapshot',
    body: `<div class="ex-fin"><div class="ex-krow ex-k4">
      ${k('Net Sales (Income)', cur.inc, prv && prv.inc, cur.flash ? 'orders · flash estimate' : cur.off ? 'management accounts' : '')}
      ${k('Portal Commission', cur.comm, prv && prv.comm, `${pc(cur.comm / (cur.inc || 1), 1)} of net · ${cur.off ? 'management accounts' : 'bank settlements and contracts'}`)}
      ${k('Contribution', cur.contribution, prv && prv.contribution, `${cur.cm == null ? '' : pc(cur.cm, 1) + ' of net · '}after food, packaging and platform costs · prime cost ${cur.prime == null ? '–' : pc(cur.prime, 1)}`)}
      ${k('EBITDA', cur.np, prv && prv.np, cur.off ? `${cur.flash ? 'flash estimate (management accounts basis)' : 'management accounts'} · net result after depreciation ${aed(cur.net)} · dashboard build-up ${aed(cur.dash)}` : `margin ${pc(cur.np / (cur.inc || 1), 1)}${cur.est ? ' · part estimated' : ''} · Zoho booked ${aed(cur.zohoNp)}`)}
      </div>
      <div class="ex-grid2">${exBox(id, 'Income vs All Costs by Month')}${exBox(id2, 'EBITDA by Month')}</div>
      <div class="ex-fine">Group level (both kitchens, Branch filter not applied).${rows.some(r => r.off && !r.flash) ? ` Months in the management accounts (${rows.filter(r => r.off && !r.flash).map(r => r.label).join(', ')}) use their figures, which are official; others use the dashboard's own build-up.` : ''}${rows.some(r => r.flash) ? ` ${rows.filter(r => r.flash).map(r => r.label).join(', ')}: flash estimate on the management accounts' basis (orders, bank and contract platform costs, the usual food and packaging share, median fixed costs) until the statements cover it.` : ''} Same statement as Profit &amp; Loss: Net Sales − food &amp; beverage − packaging = gross profit; − platform and card costs = contribution; − labour, occupancy, marketing and G&amp;A = EBITDA (the same figure as Accounting's Profit (all costs) and Accounts &amp; Sales' Operating Profit). "Zoho booked" is income less what Zoho has booked, which leaves out payroll when Zoho has none.${ready ? '' : ' Loading finance data…'}</div></div>`,
    draw: () => {
      exChart(id, 'bar', rows.map(r => r.label), [{ label: 'Income', data: rows.map(r => r.inc), color: Y }, { label: 'All costs', data: rows.map(r => r.costs + r.comm), color: '#9aa3a7' }], money);
      exChart(id2, 'line', rows.map(r => r.label), [{ label: 'EBITDA', data: rows.map(r => r.np), color: BLUE }], money);
    },
    focus: cur.np < 0 ? [exB('Return to Profit', `costs and commission of ${aed(cur.costs + cur.comm)} exceeded income by ${aed(-cur.np)}.`)] : []
  };
}

function exPriorities(X, slides) {
  const areas = slides.filter(s => s.focus && s.focus.length && s.title);
  const nextM = monthLabel(nextMonthKey(X.M)).split(' ')[0];
  return {
    title: `Priorities for ${X.partial ? 'the Rest of ' + monthLabel(X.M).split(' ')[0] : nextM}`,
    body: `<div class="ex-prio">${areas.map(s => `<div class="ex-prio-c"><div class="ex-hf-h">${esc(s.title.replace(/ Highlights$/, ''))}</div><ol>${s.focus.slice(0, 2).map(f => `<li>${f}</li>`).join('')}</ol></div>`).join('')}</div>`
  };
}

function exBuild(X) {
  exChartN = 0; exChartPre = 'exc';
  const slides = [exCover(X), exGlance(X), exSales(X), exCancel(X), exPrep(X), exChannels(X)];
  exGroups(X.c.all, o => o.channel).filter(r => r.f.orders >= 30).slice(0, 3).forEach(r => slides.push(exSpotlight(X, r.k)));
  [exBrands(X), exKitchens(X), exMenu(X), exRatings(X), exFinance(X)].forEach(s => s && slides.push(s));
  slides.push(exPriorities(X, slides));
  return slides;
}

// ---- deck motion (both decks) ----
// CSS/DOM only: Chart.js animation stays off (see the MOTION block in
// style.css), and chart boxes only fade and wipe (opacity / clip-path), which
// never changes their size, so Chart.js resizing is untouched. A slide
// animates the first time it scrolls into view; slides already seen for the
// same month and branch show their final state when a live refresh redraws
// the deck. Reduced motion and printing skip it all.
const exKick = t => (/Glance/.test(t) ? 'Overview' : /^Sales/.test(t) ? 'Sales' : /Cancel/.test(t) ? 'Cancellations' : /Prep/.test(t) ? 'Kitchen operations'
  : /Scorecard|Highlights/.test(t) ? 'Aggregators' : /Brand/.test(t) ? 'Brands' : /Kitchens/.test(t) ? 'Kitchens' : /Menu/.test(t) ? 'Menu'
  : /Ratings/.test(t) ? 'Customers' : /Financial/.test(t) ? 'Finance' : /Priorities/.test(t) ? 'Next steps' : 'FoodHive');
const wkKick = t => (/Company|Score$/.test(t) ? 'Company scorecard' : /Brand Scorecard/.test(t) ? 'Brand scorecard' : /Kitchen Comparison/.test(t) ? 'Kitchens'
  : /Kitchen$/.test(t) ? 'Kitchen scorecard' : /Winners|Reward/.test(t) ? 'Recognition' : /Focus/.test(t) ? 'Focus' : 'Weekly review');
const DECK_ANIM = '.ex-cover > *, .ex-kc, .ex-row-h, .ex-cbox, .ex-hf-col, .ex-hf li, .ex-table tbody tr, .ex-notes > div, .ex-spot, .ex-mv, .ex-prio-c, .ex-fine, .wk-badge, .wk-box, .wk-rem td, .wk-win, .wk-focus, .wk-quote, .wk-spark';
const DECK_COUNT = '.ex-kv, .wk-badge b, .wk-win-s, .wk-score .wk-pill';
const deckSeen = {}; // deck id -> { key, idx: Set }
const reduceMotion = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return false; } };
// Counts the first number in an element's first text node up from 0, then
// puts the exact original text back.
function deckCountUp(el) {
  const node = [...el.childNodes].find(n => n.nodeType === 3 && /\d/.test(n.nodeValue));
  if (!node || el.dataset.counted) return;
  el.dataset.counted = '1';
  const text = node.nodeValue, m = text.match(/\d[\d,]*(\.\d+)?/);
  if (!m) return;
  const target = parseFloat(m[0].replace(/,/g, '')), dp = m[1] ? m[1].length - 1 : 0, comma = m[0].includes(',');
  const t0 = performance.now(), dur = 750;
  const fmt = v => { const s = v.toFixed(dp); return comma ? Number(s).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp }) : s; };
  const step = now => {
    if (!node.isConnected) return;
    const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
    node.nodeValue = k < 1 ? text.slice(0, m.index) + fmt(target * e) + text.slice(m.index + m[0].length) : text;
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function deckPlay(wrap) {
  $$(DECK_ANIM, wrap).forEach((el, i) => el.style.setProperty('--i', Math.min(i, 28)));
  wrap.classList.remove('in', 'still');
  void wrap.offsetWidth; // restart the CSS animations
  wrap.classList.add('in');
  $$(DECK_COUNT, wrap).forEach(el => { delete el.dataset.counted; deckCountUp(el); });
}
// Call after a deck's slides are mounted. key = what the slides show.
function deckReveal(deck, key) {
  const id = deck.id, wraps = $$('.ex-wrap', deck);
  if (!deckSeen[id] || deckSeen[id].key !== key) deckSeen[id] = { key, idx: new Set() };
  const seen = deckSeen[id];
  if (deck._io) deck._io.disconnect();
  if (reduceMotion()) { wraps.forEach(w => w.classList.add('in', 'still')); return; }
  wraps.forEach((w, i) => { if (seen.idx.has(i)) w.classList.add('in', 'still'); });
  deck._io = new IntersectionObserver(entries => entries.forEach(e => {
    if (!e.isIntersecting) return;
    const i = wraps.indexOf(e.target);
    deck._io.unobserve(e.target);
    if (seen.idx.has(i)) return;
    seen.idx.add(i);
    deckPlay(e.target);
  }), { threshold: 0.3 });
  wraps.forEach((w, i) => { if (!seen.idx.has(i)) deck._io.observe(w); });
}
// Present mode: replay the entrance of the slide being shown.
function deckPresentGo(deck, idx) {
  const wraps = $$('.ex-wrap', deck);
  deck.style.setProperty('--prog', `${((idx + 1) / Math.max(1, wraps.length)) * 100}%`);
  if (deck.classList.contains('ex-present') && wraps[idx] && !reduceMotion()) deckPlay(wraps[idx]);
}
// Before printing: every slide in its final state.
function deckFinish(deck) {
  $$('.ex-wrap', deck).forEach(w => w.classList.add('in', 'still'));
  $$('[data-counted]', deck).forEach(el => { el.dataset.counted = ''; });
}

function exScale() {
  const deck = $('#exDeck'); if (!deck) return;
  const present = deck.classList.contains('ex-present');
  $$('.ex-wrap', deck).forEach(w => {
    const W = w.clientWidth, H = w.clientHeight;
    const s = present ? Math.min(W / EX_W, H / EX_H) : W / EX_W;
    const sl = w.firstElementChild; if (!sl) return;
    sl.style.transform = `translate(${present ? (W - EX_W * s) / 2 : 0}px, ${present ? (H - EX_H * s) / 2 : 0}px) scale(${s})`;
  });
}
function exGo(i) {
  const n = $$('#exDeck .ex-wrap').length; if (!n) return;
  EX.idx = Math.max(0, Math.min(n - 1, i));
  $$('#exDeck .ex-wrap').forEach((w, j) => w.classList.toggle('cur', j === EX.idx));
  const c = $('#exCount'); if (c) c.textContent = `${EX.idx + 1} / ${n}`;
  deckPresentGo($('#exDeck'), EX.idx);
  if (!$('#exDeck').classList.contains('ex-present')) { const w = $$('#exDeck .ex-wrap')[EX.idx]; if (w) w.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  exScale();
}

function renderExec() {
  const deck = $('#exDeck'), bar = $('#exBar');
  if (!deck || !bar) return;
  const X = exContext();
  if (!X) { deck.innerHTML = '<div class="empty" style="position:static">No orders loaded yet.</div>'; return; }
  ensureLineItems(X.cur[0]);
  if (!S.brandRatings) loadBrandRatings().then(() => { if (S.page === 'exec') render(); }).catch(() => {});
  const slides = exBuild(X);
  const foot = `FoodHive · Executive Summary · ${X.mName}`;
  bar.innerHTML = `
    <label class="ex-sel">Month <select id="exMonth">${X.months.slice().reverse().map(m => `<option value="${m}"${m === X.M ? ' selected' : ''}>${esc(monthLabel(m))}${m === X.latest.slice(0, 7) ? ' (to date)' : ''}</option>`).join('')}</select></label>
    <span class="muted small">vs ${esc(X.partial ? X.pShort : monthLabel(X.P))}${X.loc === 'All' ? '' : ' · ' + esc(Array.isArray(X.loc) ? X.loc.join(', ') : X.loc)}</span>
    <span class="ex-sp"></span>
    <button class="btn-dark" id="exPrevBtn" title="Previous slide">‹</button><span id="exCount" class="ex-count"></span><button class="btn-dark" id="exNextBtn" title="Next slide">›</button>
    <button class="btn-yellow" id="exPresent" title="Full screen, one slide at a time (arrow keys to move, Esc to leave)">▶ Present</button>
    <button class="btn-dark" id="exPdf" title="Print or save as PDF, one slide per page">⤓ Save as PDF</button>`;
  deck.innerHTML = slides.map((s, i) => `<div class="ex-wrap"><article class="ex-slide ${s.cls || ''}">
    ${s.title ? `<header class="ex-top"><div><span class="ex-kick">${pad(i + 1)} · ${esc(exKick(s.title))}</span><h2>${esc(s.title)}</h2></div><span class="ex-when">${esc(X.mName)}</span></header>` : ''}
    <div class="ex-body">${s.body}</div>
    ${i ? `<footer class="ex-foot"><img src="assets/logo.png" alt=""><span>${esc(foot)}</span><i class="ex-prog"><i style="width:${((i + 1) / slides.length * 100).toFixed(1)}%"></i></i><b>${i + 1}</b></footer>` : ''}
  </article></div>`).join('');
  slides.forEach(s => s.draw && s.draw());
  $('#exMonth').onchange = e => { EX.month = e.target.value; EX.idx = 0; render(); };
  $('#exPrevBtn').onclick = () => exGo(EX.idx - 1);
  $('#exNextBtn').onclick = () => exGo(EX.idx + 1);
  $('#exPresent').onclick = () => { deck.classList.add('ex-present'); exGo(EX.idx); // Full screen puts the deck in the top layer; without it (blocked or
    // unsupported) present mode cannot cover the page, so it is left.
    (deck.requestFullscreen ? deck.requestFullscreen() : Promise.reject()).catch(() => { deck.classList.remove('ex-present'); exScale(); }); exScale(); };
  $('#exPdf').onclick = () => { deckFinish(deck); document.body.classList.add('ex-print'); exScale(); setTimeout(() => window.print(), 50); };
  if (!EX.ro) {
    EX.ro = new ResizeObserver(() => exScale()); EX.ro.observe(deck);
    document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) { deck.classList.remove('ex-present'); requestAnimationFrame(exScale); } else exScale(); });
    window.addEventListener('afterprint', () => { document.body.classList.remove('ex-print'); exScale(); });
    deck.addEventListener('click', e => { if (deck.classList.contains('ex-present') && !e.target.closest('canvas')) exGo(EX.idx + 1); });
    document.addEventListener('keydown', e => {
      if (S.page !== 'exec' || /INPUT|SELECT|TEXTAREA/.test((e.target && e.target.tagName) || '')) return;
      if (!deck.classList.contains('ex-present')) return;
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); exGo(EX.idx + 1); }
      if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); exGo(EX.idx - 1); }
      if (e.key === 'Escape' && deck.classList.contains('ex-present') && !document.fullscreenElement) { deck.classList.remove('ex-present'); exScale(); }
    });
  }
  EX.idx = Math.min(EX.idx, slides.length - 1);
  $$('.ex-wrap', deck).forEach((w, j) => w.classList.toggle('cur', j === EX.idx));
  $('#exCount').textContent = `${EX.idx + 1} / ${slides.length}`;
  exScale();
  deckReveal(deck, `${X.M}|${[].concat(X.loc).join(',')}`);
  deck.style.setProperty('--prog', `${((EX.idx + 1) / slides.length) * 100}%`);
}

// ---------------- Weekly Ops Metrics (#weekly) ----------------
// FoodHive's version of the ops "Weekly Metrics Review" deck: a scorecard per
// kitchen, for the company and for the top brands, each with 7 measures ×
// target × Monday–Sunday weeks of the month × month to date, scored out of 14
// (rules and targets in public/ops-review.js). Remarks are written from the
// numbers; a manager can overwrite them, and what is typed is saved for the
// whole team (/api/ops-review). Only the Branch filter applies. It has its
// own slide viewer so the Executive Summary's stays untouched; it borrows the
// .ex-* slide classes and the exChart / exBox chart helpers.
const WK = { month: null, idx: 0, wired: false, cardSel: null };
const WK_MIN = 5;      // fewer timed or delivered orders than this: no value
const WK_MIN_ORD = 10; // fewer orders than this: no rate
const WK_BRANDS = 6;
const WK_DELIV_COVER = 0.6;
const wkBrandKey = b => String(b || '').trim().toLowerCase();
const WK_ACTIONS = {
  prepTalabat: 'Pre-batch Talabat best sellers before each peak and keep one station on Talabat orders.',
  delayed: 'Staff the peak hours and check station readiness at every shift change.',
  cancelRate: 'Go through the top cancellation reasons daily and fix the repeat causes.',
  per100_86: 'Raise par levels on the most-86ed items and check central-kitchen orders.',
  postCancel: 'Confirm stock and capacity before accepting; never cancel after acceptance.',
  delivery: 'Have orders packed at the pick-up point and chase late riders with the aggregator.',
  prepKeeta: 'Give Keeta orders the same priority and batching as Talabat.'
};
S.opsReview = null;
let wkLoading = null;
function loadOpsReview(force) {
  if (S.opsReview && !force) return Promise.resolve(S.opsReview);
  if (wkLoading && !force) return wkLoading;
  wkLoading = pinFetch('/api/ops-review', { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : FHOpsReview.empty()))
    .catch(() => FHOpsReview.empty())
    .then(d => { S.opsReview = d; wkLoading = null; return d; });
  return wkLoading;
}

const wkFmt = (m, v) => (v == null ? '–' : m.unit === 'pct' ? pc(v, 2) : v.toFixed(2));
const wkTgt = (m, v) => (m.unit === 'pct' ? pc(v, 1) : m.unit === 'min' ? `${+v.toFixed(2)} min` : String(+v.toFixed(2)));
const wkScoreTxt = s => (s == null ? '–' : String(+s.toFixed(2)));
const wkCls = p => (p === 2 ? 'wk-ok' : p === 1 ? 'wk-near' : p === 0 ? 'wk-bad' : '');

// Monday–Sunday weeks of month k, clipped to the month and to today.
function wkWeeks(k, today) {
  const end = monthEndKey(k), last = end < today ? end : today;
  const weeks = [];
  for (let d = k + '-01'; d <= last; d = addDays(d, 1)) {
    if (!weeks.length || weekdayOf(d) === 1) {
      const sun = addDays(d, (7 - weekdayOf(d)) % 7);
      weeks.push({ from: d, to: d, full: sun < end ? sun : end });
    }
    weeks[weeks.length - 1].to = d;
  }
  return weeks.map((w, i) => ({ ...w, i, key: 'w' + (i + 1), label: `Week ${i + 1}`, partial: w.to < w.full, sub: `${+w.from.slice(8)}–${+w.full.slice(8)} ${shortMonth(k)}` }));
}

// The 7 measures for a set of orders and 86 events.
function wkValues(all, ev) {
  const O = all.filter(o => !o.cancelled);
  const base = all.filter(o => !isDupCancel(o));
  const C = base.filter(o => o.cancelled);
  const timed = [];
  O.forEach(o => { const p = prepOf(o); if (p != null) timed.push({ o, p }); });
  const prepOn = ch => { const v = timed.filter(x => x.o.channel === ch).map(x => x.p); return v.length >= WK_MIN ? avg(v) : null; };
  const deliv = O.map(o => mins(o.acceptedAt || o.receivedAt, o.deliveredAt)).filter(v => v != null);
  const rated = base.length >= WK_MIN_ORD;
  return {
    prepTalabat: prepOn('Talabat'),
    delayed: timed.length >= WK_MIN ? timed.filter(x => x.p - (x.o.estPrep != null ? x.o.estPrep : EST_DEFAULT) > DELAY_LIMIT).length / timed.length : null,
    cancelRate: rated ? C.length / base.length : null,
    per100_86: O.length >= WK_MIN_ORD ? ev.length / O.length * 100 : null,
    postCancel: rated ? C.filter(o => o.postCancelled).length / base.length : null,
    delivery: deliv.length >= WK_MIN ? avg(deliv) : null,
    deliveryCover: O.length ? deliv.length / O.length : null,
    prepKeeta: prepOn('Keeta 2.0'),
    orders: O.length, net: sum(O, o => o.netSales), jaddaf: O.some(o => o.location === 'Jaddaf')
  };
}

// Auto remark for one column: the measures off target, worst first.
function wkAutoRemark(v, sc, T) {
  const off = FHOpsReview.MEASURES.filter(m => sc.per[m.key] != null && sc.per[m.key] < 2)
    .map(m => ({ m, r: v[m.key] / (T[m.key] || 1) })).sort((a, b) => b.r - a.r);
  if (!sc.measured) return 'Not enough orders to score.';
  if (!off.length) return 'All measures on target — maintain.';
  return off.slice(0, 2).map(({ m }) => `${m.label} ${sc.per[m.key] === 1 ? 'slightly over' : 'high'} (${wkFmt(m, v[m.key])} vs ${wkTgt(m, T[m.key])})`).join('; ') + '.';
}

function wkContext() {
  const today = dkey(Date.now());
  const months = uniq(S.orders.map(oDay).map(d => d.slice(0, 7))).sort();
  if (!months.length) return null;
  // The month to date, except in its first 3 days (too little to review),
  // when the month just ended opens instead.
  if (!WK.month || !months.includes(WK.month)) {
    const cur = today.slice(0, 7), prev = prevMonthKey(cur);
    WK.month = months.includes(cur) && (+today.slice(8) > 3 || !months.includes(prev)) ? cur : months.includes(prev) ? prev : months[months.length - 1];
  }
  const M = WK.month, loc = S.f.location;
  const weeks = wkWeeks(M, today);
  const from = M + '-01', to = weeks.length ? weeks[weeks.length - 1].to : from;
  const doc = S.opsReview || FHOpsReview.empty();
  const T = FHOpsReview.targetsOf(doc);
  const saved = (doc.months && doc.months[M]) || { quote: '', cards: {} };
  const orders = S.orders.filter(o => { const d = oDay(o); return d >= from && d <= to && eq(o.location, loc); });
  const events = S.items.filter(x => { const d = dkey(x.at); return d >= from && d <= to && eq(x.location, loc); });
  const evDay = new Map(events.map(x => [x, dkey(x.at)]));
  const card = (kind, name, pickO, pickE) => {
    const O = orders.filter(pickO), E = events.filter(pickE);
    // A delivery time reported by under WK_DELIV_COVER of orders (Jaddaf) is
    // shown with † but not scored: a sample should not cost a kitchen points.
    const col = (a, e) => { const v = wkValues(a, e); const thin = v.deliveryCover != null && v.deliveryCover < WK_DELIV_COVER; return { v, thin, sc: FHOpsReview.score(thin ? { ...v, delivery: null } : v, T) }; };
    const wk = weeks.map(w => col(O.filter(o => { const d = oDay(o); return d >= w.from && d <= w.to; }), E.filter(x => { const d = evDay.get(x); return d >= w.from && d <= w.to; })));
    const mtd = col(O, E);
    const key = `${kind}:${name}`;
    const s = (saved.cards && saved.cards[key]) || { remarks: {}, notes: '' };
    const remark = (k, v, sc) => (s.remarks && s.remarks[k]) || wkAutoRemark(v, sc, T);
    return {
      kind, name, key, wk, mtd, notes: s.notes || '',
      remarks: weeks.map((w, i) => remark(w.key, wk[i].v, wk[i].sc)).concat(remark('month', mtd.v, mtd.sc)),
      autoRemarks: weeks.map((w, i) => wkAutoRemark(wk[i].v, wk[i].sc, T)).concat(wkAutoRemark(mtd.v, mtd.sc, T))
    };
  };
  const kitchens = KITCHENS.filter(k => orders.some(o => o.location === k));
  const company = card('company', 'All Kitchens', () => true, () => true);
  const kCards = kitchens.map(k => card('kitchen', k, o => o.location === k, x => x.location === k));
  const brands = groupBy(orders.filter(o => !o.cancelled), o => o.brand).map(g => ({ k: g.k, net: sum(g.rows, o => o.netSales) })).sort((a, b) => b.net - a.net).slice(0, WK_BRANDS);
  // The 86 log spells some brands differently ("The Healthy society").
  const bCards = brands.map(b => card('brand', b.k, o => o.brand === b.k, x => wkBrandKey(x.brand) === wkBrandKey(b.k)));
  return { M, loc, today, months, weeks, T, doc, saved, company, kCards, bCards, mName: monthLabel(M) + (to < monthEndKey(M) ? ` (to ${+to.slice(8)} ${shortMonth(M)})` : '') };
}

const WK_NOTE = 'Cancellation rate, 86 per 100 orders, Cancelled after acceptance and Received → Delivered stand in for the ops deck\'s Waste %, 86 complaints, Ops complaints and Negative ratings, which FoodHive has no data for. Score: 2 points on target, 1 within 10%, 0 beyond; scaled to 14 when a measure has too few orders.';

function wkNotes(c) {
  const out = [WK_NOTE];
  if (c.wk.concat(c.mtd).some(x => x.thin && x.v.delivery != null)) out.push(`† Received → Delivered from the ${pc(c.mtd.v.deliveryCover || 0, 0)} of orders that report a delivered time; not scored.`);
  if (c.mtd.v.jaddaf) out.push(EX_JADDAF_PREP);
  return out.join(' ');
}
function wkTable(W, c) {
  const head = `<tr><th class="ex-tl">Parameters</th><th>Target</th>${W.weeks.map(w => `<th>${w.label}${w.partial ? '<i>to date</i>' : `<i>${esc(w.sub)}</i>`}</th>`).join('')}<th class="wk-mtd">Average MTD</th></tr>`;
  const cell = (x, m, extra = '') => { const dag = m.key === 'delivery' && x.thin && x.v.delivery != null; return `<td class="${extra}${dag ? 'wk-dim' : wkCls(x.sc.per[m.key])}">${wkFmt(m, x.v[m.key])}${dag ? '†' : ''}</td>`; };
  const rows = FHOpsReview.MEASURES.map(m => `<tr><td class="ex-tl">${esc(m.label)}</td><td class="wk-t">${wkTgt(m, W.T[m.key])}</td>${c.wk.map(x => cell(x, m)).join('')}${cell(c.mtd, m, 'wk-mtd ')}</tr>`).join('');
  const pill = v => `<span class="wk-pill ${wkBadgeCls(v)}">${wkScoreTxt(v)}</span>`;
  const score = `<tr class="wk-score"><td class="ex-tl">Average score</td><td class="wk-t">${FHOpsReview.MAX}</td>${c.wk.map(x => `<td>${pill(x.sc.score14)}</td>`).join('')}<td class="wk-mtd">${pill(c.mtd.sc.score14)}</td></tr>`;
  const orders = `<tr class="wk-ord"><td class="ex-tl">Orders</td><td></td>${c.wk.map(x => `<td>${cnt(x.v.orders)}</td>`).join('')}<td class="wk-mtd">${cnt(c.mtd.v.orders)}</td></tr>`;
  return `<table class="ex-table wk-table"><thead>${head}</thead><tbody>${rows}${score}${orders}</tbody></table>`;
}
function wkAreas(W, c) {
  const off = FHOpsReview.MEASURES.filter(m => c.mtd.sc.per[m.key] != null && c.mtd.sc.per[m.key] < 2).map(m => ({ m, r: c.mtd.v[m.key] / (W.T[m.key] || 1) })).sort((a, b) => b.r - a.r);
  return off.length ? off.slice(0, 3).map(({ m }) => `${esc(m.label)} ${wkFmt(m, c.mtd.v[m.key])} vs ${wkTgt(m, W.T[m.key])}`) : ['All measures on target — maintain it.'];
}
function wkBadgeCls(s) { return s == null ? '' : s >= 12 ? 'wk-ok' : s >= 9 ? 'wk-near' : 'wk-bad'; }

// The branch scorecard layout of the ops deck.
function wkScorecard(W, c, title) {
  const id = exCid();
  const remarks = `<table class="wk-rem"><thead><tr>${W.weeks.map(w => `<th>${w.label}</th>`).join('')}<th>Overall Month</th></tr></thead><tbody><tr>${c.remarks.map(r => `<td>${esc(r)}</td>`).join('')}</tr></tbody></table>`;
  return {
    title,
    body: `<div class="wk-card">
      <div class="wk-left">${wkTable(W, c)}<div class="wk-rem-h">Manager Remarks</div>${remarks}</div>
      <div class="wk-right">
        <div class="wk-badge ${wkBadgeCls(c.mtd.sc.score14)}"><span>Average Overall Score (MTD)</span><b>${wkScoreTxt(c.mtd.sc.score14)}</b><small>out of ${FHOpsReview.MAX}</small></div>
        <div class="wk-box"><div class="ex-hf-h">Area of Improvement</div><ul>${wkAreas(W, c).map(a => `<li>${a}</li>`).join('')}</ul></div>
        ${c.notes ? `<div class="wk-box wk-notes"><div class="ex-hf-h">Notes</div><ul>${c.notes.split(/\n+/).filter(Boolean).map(n => `<li>${esc(n.replace(/^[•\-\s]+/, ''))}</li>`).join('')}</ul></div>` : ''}
        <div class="ex-cbox wk-spark"><div class="ex-ch">Score by Week</div><div class="ex-cv"><canvas id="${id}"></canvas></div></div>
      </div></div>
      <div class="ex-fine">${esc(wkNotes(c))}</div>`,
    draw: () => exChart(id, 'bar', W.weeks.map(w => w.label.replace('Week ', 'W')), [{ label: 'Score', data: c.wk.map(x => x.sc.score14), color: Y }], v => (v == null ? '' : wkScoreTxt(v)))
  };
}

function wkCompare(W) {
  const cols = W.kCards.concat(W.company);
  const id = exCid();
  return {
    title: 'Kitchen Comparison',
    body: `<div class="wk-cmp"><div>
      <table class="ex-table wk-table"><thead><tr><th class="ex-tl">Parameters</th><th>Target</th>${cols.map(c => `<th${c.kind === 'company' ? ' class="wk-mtd"' : ''}>${esc(c.kind === 'company' ? 'Average MTD' : c.name)}</th>`).join('')}</tr></thead><tbody>
      ${FHOpsReview.MEASURES.map(m => `<tr><td class="ex-tl">${esc(m.label)}</td><td class="wk-t">${wkTgt(m, W.T[m.key])}</td>${cols.map(c => { const dag = m.key === 'delivery' && c.mtd.thin && c.mtd.v.delivery != null; return `<td class="${c.kind === 'company' ? 'wk-mtd ' : ''}${dag ? 'wk-dim' : wkCls(c.mtd.sc.per[m.key])}">${wkFmt(m, c.mtd.v[m.key])}${dag ? '†' : ''}</td>`; }).join('')}</tr>`).join('')}
      <tr class="wk-score"><td class="ex-tl">Average score</td><td class="wk-t">${FHOpsReview.MAX}</td>${cols.map(c => `<td${c.kind === 'company' ? ' class="wk-mtd"' : ''}>${wkScoreTxt(c.mtd.sc.score14)}</td>`).join('')}</tr>
      </tbody></table>
      <div class="wk-rem-h">Remarks</div><div class="wk-box">${esc(W.company.remarks[W.company.remarks.length - 1])}</div></div>
      ${exBox(id, 'Score by Week', 'per kitchen')}</div>
      <div class="ex-fine">${esc([cols.some(c => c.mtd.thin && c.mtd.v.delivery != null) ? '† Received → Delivered from the part of orders that report a delivered time; not scored.' : '', W.kCards.some(c => c.name === 'Jaddaf') ? EX_JADDAF_PREP : ''].filter(Boolean).join(' '))}</div>`,
    draw: () => exChart(id, 'bar', W.weeks.map(w => w.label), W.kCards.map((c, i) => ({ label: c.name, data: c.wk.map(x => x.sc.score14), color: i ? BLUE : Y })), v => (v == null ? '' : wkScoreTxt(v)))
  };
}

const wkBest = (cards, pick) => cards.filter(c => pick(c).sc.score14 != null).sort((a, b) => pick(b).sc.score14 - pick(a).sc.score14 || pick(b).v.orders - pick(a).v.orders)[0];
const wkWinner = (label, c, pick, sub) => `<div class="wk-win"><div class="wk-win-l">${esc(label)}</div>${c ? `<div class="wk-win-n">${esc(c.name)}</div><div class="wk-win-s">${wkScoreTxt(pick(c).sc.score14)}<small> / ${FHOpsReview.MAX}</small></div>` : '<div class="wk-win-n">–</div>'}${sub ? `<div class="wk-win-x">${esc(sub)}</div>` : ''}</div>`;

// Best kitchen and brand of each week (same tie-break as the month: score,
// then orders). A week where no card has enough orders shows –.
function wkWeekWinners(W) {
  const two = W.kCards.length > 1;
  const cell = c => (c ? `${esc(c.name)} <b class="${wkBadgeCls(c.sc)}">${wkScoreTxt(c.sc)}</b>` : '–');
  const rows = W.weeks.map((w, i) => {
    const pick = c => c.wk[i];
    const k = two ? wkBest(W.kCards, pick) : null, b = wkBest(W.bCards, pick);
    return `<tr><td class="ex-tl">${esc(w.label)} <span>${+w.from.slice(8)}–${+w.to.slice(8)}</span></td>${two ? `<td>${cell(k && { name: k.name, sc: k.wk[i].sc.score14 })}</td>` : ''}<td>${cell(b && { name: b.name, sc: b.wk[i].sc.score14 })}</td></tr>`;
  }).join('');
  return `<table class="ex-table wk-wkwin-t"><thead><tr><th class="ex-tl">Week</th>${two ? '<th>Kitchen</th>' : ''}<th>Brand</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function wkWinners(W) {
  const all = W.bCards;
  const id = exCid();
  const rows = W.kCards.concat(all).map(c => ({ k: c.name + (c.kind === 'kitchen' ? ' (kitchen)' : ''), s: c.mtd.sc.score14 })).sort((a, b) => (b.s || 0) - (a.s || 0));
  const kw = W.kCards.length > 1 ? wkBest(W.kCards, c => c.mtd) : null;
  return {
    title: 'Score Comparison & Winners',
    body: `<div class="wk-winners">${exBox(id, 'Average Overall Score (MTD)', 'kitchens and top brands')}
      <div class="wk-win-col">${wkWinner('Monthly Kitchen Winner', kw, c => c.mtd, W.kCards.length > 1 ? '' : 'needs both kitchens in the Branch filter')}${wkWinner('Monthly Brand Winner', wkBest(all, c => c.mtd), c => c.mtd)}
        <div class="wk-box wk-wkwin"><div class="ex-hf-h">Winners by week</div>${wkWeekWinners(W)}</div></div></div>`,
    draw: () => exChart(id, 'bar', rows.map(r => r.k), [{ label: 'Score', data: rows.map(r => r.s), color: Y }], v => (v == null ? '' : wkScoreTxt(v)), { horizontal: true })
  };
}

function wkFocus(W) {
  const c = W.company;
  const off = FHOpsReview.MEASURES.filter(m => c.mtd.sc.per[m.key] != null && c.mtd.sc.per[m.key] < 2).map(m => ({ m, v: c.mtd.v[m.key], t: W.T[m.key] })).sort((a, b) => b.v / b.t - a.v / a.t).slice(0, 4);
  const cards = off.length ? off.map((x, i) => `<div class="wk-focus"><div class="wk-focus-l">${'ABCD'[i]}</div><div><div class="wk-focus-h">${esc(x.m.label)}</div>
      <p>Month to date <b>${wkFmt(x.m, x.v)}</b> against a target of ${wkTgt(x.m, x.t)} (${pc(x.v / x.t - 1, 0)} over).</p><p class="ex-act"><b>Action:</b> ${esc(WK_ACTIONS[x.m.key])}</p></div></div>`).join('')
    : '<div class="wk-focus"><div class="wk-focus-l">✓</div><div><div class="wk-focus-h">All measures on target</div><p>Every measure is within target this month. Keep the routines that got it there.</p></div></div>';
  return { title: 'Major Focus of the Month', body: `<div class="wk-focus-grid">${cards}</div>` };
}

function wkRewards(W) {
  // The latest complete week of 4+ days: a month's last week can be a single
  // day (30 Nov 2026), too little to crown a winner on.
  const span = w => (Date.parse(w.to) - Date.parse(w.from)) / 864e5 + 1;
  const done = W.weeks.map((w, i) => (!w.partial ? i : -1)).filter(i => i >= 0);
  const longDone = done.filter(i => span(W.weeks[i]) >= 4);
  const wi = longDone.length ? longDone[longDone.length - 1] : done.length ? done[done.length - 1] : W.weeks.length - 1;
  const wkPick = c => c.wk[wi];
  const wLabel = W.weeks[wi] ? `${W.weeks[wi].label} (${W.weeks[wi].sub})` : '';
  const quote = W.saved.quote;
  return {
    title: 'Reward & Recognition',
    body: `<div class="wk-rewards">
      <div class="wk-win-row">${wkWinner('Weekly Kitchen Winner', W.kCards.length > 1 ? wkBest(W.kCards, wkPick) : null, wkPick, wLabel)}${wkWinner('Weekly Brand Winner', wkBest(W.bCards, wkPick), wkPick, wLabel)}
      ${wkWinner('Monthly Kitchen Winner', W.kCards.length > 1 ? wkBest(W.kCards, c => c.mtd) : null, c => c.mtd)}${wkWinner('Monthly Brand Winner', wkBest(W.bCards, c => c.mtd), c => c.mtd)}</div>
      ${quote ? `<div class="wk-quote"><div class="ex-hf-h">Quote of the Week</div><blockquote>“${esc(quote)}”</blockquote></div>` : ''}
    </div>`
  };
}

// Company and kitchen scorecards shown (the edit panel lists the same). With
// one kitchen both hold the same figures, so one shows: the kitchen card under
// a Branch pick (its remarks also show under All), else the company card.
function wkTopCards(W) {
  if (W.kCards.length !== 1) return [W.company].concat(W.kCards);
  return W.loc === 'All' ? [W.company] : W.kCards;
}

function wkBuild(W) {
  exChartN = 0; exChartPre = 'wkc';
  const pres = W.doc.presenter;
  const slides = [{
    cls: 'ex-cover-slide', noFoot: true,
    body: `<div class="ex-cover"><img src="assets/logo.png" alt="FoodHive" class="ex-cover-logo">
      <div class="ex-cover-num" aria-hidden="true">${esc(shortMonth(W.M).toUpperCase())}</div>
      <div class="ex-cover-k">Operational Excellence Dashboard</div><div class="ex-cover-t">Weekly Metrics Review</div>
      <div class="ex-cover-m">${esc(W.mName)}</div>
      <div class="ex-cover-s">${esc(W.loc === 'All' ? 'Motor City · Jaddaf' : [].concat(W.loc).join(' · '))}${pres ? ` · Presented by ${esc(pres)}` : ''}</div>
      <div class="ex-cover-f">Prepared ${esc(new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Dubai' }))} from GrubCENTER and UrbanPiper order data</div></div>`
  }];
  wkTopCards(W).forEach(c => slides.push(wkScorecard(W, c, c.kind === 'kitchen' ? `${c.name} Kitchen` : W.loc === 'All' ? 'Overall Company Score' : `${[].concat(W.loc).join(' · ')} Score`)));
  if (W.kCards.length > 1) slides.push(wkCompare(W));
  W.bCards.forEach(c => slides.push(wkScorecard(W, c, `${c.name} — Brand Scorecard`)));
  if (W.bCards.length) slides.push(wkWinners(W));
  slides.push(wkFocus(W), wkRewards(W));
  slides.push({ cls: 'ex-cover-slide', noFoot: true, body: '<div class="ex-cover wk-end"><img src="assets/logo.png" alt="FoodHive" class="ex-cover-logo"><div class="ex-cover-t">Thank you</div></div>' });
  return slides;
}

// ---- viewer (own copy; the Executive Summary keeps its own) ----
function wkScale() {
  const deck = $('#wkDeck'); if (!deck) return;
  const present = deck.classList.contains('ex-present');
  $$('.ex-wrap', deck).forEach(w => {
    const W = w.clientWidth, H = w.clientHeight;
    const s = present ? Math.min(W / EX_W, H / EX_H) : W / EX_W;
    const sl = w.firstElementChild; if (!sl) return;
    sl.style.transform = `translate(${present ? (W - EX_W * s) / 2 : 0}px, ${present ? (H - EX_H * s) / 2 : 0}px) scale(${s})`;
  });
}
function wkGo(i, scroll = true, replay = true) {
  const deck = $('#wkDeck'), wraps = $$('#wkDeck .ex-wrap'), n = wraps.length; if (!n) return;
  WK.idx = Math.max(0, Math.min(n - 1, i));
  wraps.forEach((w, j) => w.classList.toggle('cur', j === WK.idx));
  const c = $('#wkCount'); if (c) c.textContent = `${WK.idx + 1} / ${n}`;
  if (replay) deckPresentGo(deck, WK.idx);
  else deck.style.setProperty('--prog', `${((WK.idx + 1) / n) * 100}%`);
  if (scroll && !deck.classList.contains('ex-present')) wraps[WK.idx].scrollIntoView({ behavior: 'smooth', block: 'start' });
  wkScale();
}

function renderWeekly() {
  const deck = $('#wkDeck'), bar = $('#wkBar');
  if (!deck || !bar) return;
  if (!S.opsReview) { loadOpsReview().then(() => { if (S.page === 'weekly') render(); }); deck.innerHTML = '<div class="muted small">Loading…</div>'; return; }
  const W = wkContext();
  if (!W) { deck.innerHTML = '<div class="empty" style="position:static">No orders loaded yet.</div>'; return; }
  const slides = wkBuild(W);
  const foot = `FoodHive · Weekly Ops Metrics · ${W.mName}`;
  bar.innerHTML = `
    <label class="ex-sel">Month <select id="wkMonth">${W.months.slice().reverse().map(m => `<option value="${m}"${m === W.M ? ' selected' : ''}>${esc(monthLabel(m))}${m === W.today.slice(0, 7) ? ' (to date)' : ''}</option>`).join('')}</select></label>
    <button class="btn-dark" id="wkEdit" title="Targets, presenter, quote, and remarks or notes on any scorecard; saved for everyone">✎ Edit remarks &amp; targets</button>
    <span class="ex-sp"></span>
    <button class="btn-dark" id="wkPrevBtn" title="Previous slide">‹</button><span id="wkCount" class="ex-count"></span><button class="btn-dark" id="wkNextBtn" title="Next slide">›</button>
    <button class="btn-yellow" id="wkPresent" title="Full screen, one slide at a time (arrow keys or click to move, Esc to leave)">▶ Present</button>
    <button class="btn-dark" id="wkPdf" title="Print or save as PDF, one slide per page">⤓ Save as PDF</button>`;
  deck.innerHTML = slides.map((s, i) => `<div class="ex-wrap"><article class="ex-slide ${s.cls || ''}">
    ${s.title ? `<header class="ex-top"><div><span class="ex-kick">${pad(i + 1)} · ${esc(wkKick(s.title))}</span><h2>${esc(s.title)}</h2></div><span class="ex-when">${esc(W.mName)}</span></header>` : ''}
    <div class="ex-body">${s.body}</div>
    ${s.noFoot ? '' : `<footer class="ex-foot"><img src="assets/logo.png" alt=""><span>${esc(foot)}</span><i class="ex-prog"><i style="width:${((i + 1) / slides.length * 100).toFixed(1)}%"></i></i><b>${i + 1}</b></footer>`}
  </article></div>`).join('');
  slides.forEach(s => s.draw && s.draw());
  WK.last = W;
  $('#wkMonth').onchange = e => { WK.month = e.target.value; WK.idx = 0; render(); };
  $('#wkEdit').onclick = () => openWkEdit();
  $('#wkPrevBtn').onclick = () => wkGo(WK.idx - 1);
  $('#wkNextBtn').onclick = () => wkGo(WK.idx + 1);
  $('#wkPresent').onclick = () => {
    deck.classList.add('ex-present'); wkGo(WK.idx, false);
    // Full screen puts the deck in the top layer; without it present mode
    // cannot cover the page, so it is left.
    (deck.requestFullscreen ? deck.requestFullscreen() : Promise.reject()).catch(() => { deck.classList.remove('ex-present'); wkScale(); });
  };
  $('#wkPdf').onclick = () => { deckFinish(deck); document.body.classList.add('wk-print'); wkScale(); setTimeout(() => window.print(), 50); };
  if (!WK.wired) {
    WK.wired = true;
    new ResizeObserver(() => wkScale()).observe(deck);
    document.addEventListener('fullscreenchange', () => { if (document.fullscreenElement !== deck) { deck.classList.remove('ex-present'); requestAnimationFrame(wkScale); } else wkScale(); });
    window.addEventListener('afterprint', () => { document.body.classList.remove('wk-print'); wkScale(); });
    deck.addEventListener('click', e => { if (deck.classList.contains('ex-present') && !e.target.closest('canvas')) wkGo(WK.idx + 1); });
    document.addEventListener('keydown', e => {
      if (S.page !== 'weekly' || !deck.classList.contains('ex-present') || /INPUT|SELECT|TEXTAREA/.test((e.target && e.target.tagName) || '')) return;
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); wkGo(WK.idx + 1); }
      if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); wkGo(WK.idx - 1); }
      if (e.key === 'Escape' && !document.fullscreenElement) { deck.classList.remove('ex-present'); wkScale(); }
    });
  }
  wkGo(Math.min(WK.idx, slides.length - 1), false, false);
  deckReveal(deck, `${W.M}|${[].concat(W.loc).join(',')}`);
}

// ---- edit panel: targets, presenter, quote, remarks and notes ----
function openWkEdit() {
  openKpiModal('Edit remarks & targets', 'Saved for everyone who opens the dashboard. Leave a box empty to use the automatic text or the default target.');
  renderWkEdit();
}
function renderWkEdit(msg) {
  const body = $('#kpiModalBody'), W = WK.last;
  if (!body || !W) return;
  const cards = wkTopCards(W).concat(W.bCards);
  if (!WK.cardSel || !cards.some(c => c.key === WK.cardSel)) WK.cardSel = cards[0].key;
  const c = cards.find(x => x.key === WK.cardSel);
  const savedCard = (W.saved.cards && W.saved.cards[c.key]) || { remarks: {}, notes: '' };
  const tIn = m => { const own = W.doc.targets && W.doc.targets[m.key]; const shown = v => (m.unit === 'pct' ? +(v * 100).toFixed(3) : v); return `<label class="wk-f"><span>${esc(m.label)}${m.unit === 'pct' ? ' (%)' : m.unit === 'min' ? ' (min)' : ''}</span><input type="number" step="any" min="0" data-wkt="${m.key}" value="${own != null ? shown(own) : ''}" placeholder="${shown(FHOpsReview.DEFAULT_TARGETS[m.key])}"></label>`; };
  const cols = W.weeks.map(w => [w.key, w.label]).concat([['month', 'Overall Month']]);
  body.innerHTML = `<div class="wk-edit">
    ${msg ? `<div class="wk-msg">${esc(msg)}</div>` : ''}
    <div class="wk-sec">Deck</div>
    <label class="wk-f"><span>Presented by</span><input id="wkPres" maxlength="${FHOpsReview.TEXT_MAX}" value="${esc(W.doc.presenter || '')}"></label>
    <label class="wk-f"><span>Quote of the week (${esc(monthLabel(W.M))})</span><input id="wkQuote" maxlength="${FHOpsReview.TEXT_MAX}" value="${esc(W.saved.quote || '')}"></label>
    <div class="wk-sec">Targets</div><div class="wk-tgrid">${FHOpsReview.MEASURES.map(tIn).join('')}</div>
    <div class="wk-sec">Remarks for <select id="wkCardSel">${cards.map(x => `<option value="${esc(x.key)}"${x.key === c.key ? ' selected' : ''}>${esc(x.kind === 'brand' ? x.name + ' (brand)' : x.name)}</option>`).join('')}</select></div>
    ${cols.map(([k, l], i) => `<label class="wk-f"><span>${esc(l)}</span><textarea rows="2" maxlength="${FHOpsReview.TEXT_MAX}" data-wkr="${k}" placeholder="${esc(c.autoRemarks[i])}">${esc((savedCard.remarks && savedCard.remarks[k]) || '')}</textarea></label>`).join('')}
    <label class="wk-f"><span>Notes (one per line, shown as bullets)</span><textarea rows="3" maxlength="${FHOpsReview.TEXT_MAX}" id="wkNotes">${esc(savedCard.notes || '')}</textarea></label>
    <div class="row end" style="gap:8px;margin-top:10px"><button class="btn-yellow" id="wkSave" style="width:auto;padding:6px 14px">Save</button></div>
  </div>`;
  $('#wkCardSel').onchange = e => { WK.cardSel = e.target.value; renderWkEdit(); };
  $('#wkSave').onclick = () => saveWkEdit(c, savedCard);
}
async function saveWkEdit(c, savedCard) {
  const W = WK.last, changes = [];
  const pres = $('#wkPres').value.trim(), quote = $('#wkQuote').value.trim();
  if (pres !== (W.doc.presenter || '')) changes.push({ presenter: pres });
  if (quote !== (W.saved.quote || '')) changes.push({ month: W.M, quote });
  const targets = {};
  FHOpsReview.MEASURES.forEach(m => {
    const raw = $(`[data-wkt="${m.key}"]`, $('#kpiModalBody')).value.trim();
    const v = raw === '' ? null : (m.unit === 'pct' ? +raw / 100 : +raw);
    const cur = W.doc.targets && W.doc.targets[m.key] != null ? W.doc.targets[m.key] : null;
    if (v !== cur && !(v != null && cur != null && Math.abs(v - cur) < 1e-9)) targets[m.key] = v;
  });
  if (Object.keys(targets).length) changes.push({ targets });
  const remarks = {};
  $$('[data-wkr]', $('#kpiModalBody')).forEach(el => { const k = el.dataset.wkr, v = el.value.trim(); if (v !== ((savedCard.remarks && savedCard.remarks[k]) || '')) remarks[k] = v; });
  const notes = $('#wkNotes').value.trim();
  if (Object.keys(remarks).length || notes !== (savedCard.notes || '')) changes.push({ month: W.M, card: c.key, remarks, notes });
  if (!changes.length) return renderWkEdit('Nothing changed.');
  $('#wkSave').disabled = true;
  try {
    for (const b of changes) {
      const r = await pinFetch('/api/ops-review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || 'HTTP ' + r.status);
      S.opsReview = j.doc;
    }
    render();
    renderWkEdit('Saved.');
  } catch (e) {
    renderWkEdit('Not saved: ' + e.message);
  }
}

// ================= FINANCE ENTRIES: Accounts & Sales, Procurement & Sales =================
// What the finance and procurement team types in or uploads (cash and card
// takings, aggregator reports and payouts, expenses, supplier purchases,
// month-end stock), set against the dashboard's own orders. Rules, validation
// and every formula live in public/finance-entries.js (FHEntries); entries
// are saved for everyone through /api/entries, one document per book per
// month. Only the date and Branch filters apply: reconciliation and food cost
// are whole-kitchen figures, so the orders used here ignore brand, channel
// and the other order filters.
const FE = { docs: { acct: {}, proc: {} }, pending: new Set(), error: null, failedAt: 0 };
// Procurement group (restructure part 3): Purchasing (page id procsales,
// address #purchasing), POs & Invoices, Payables & Terms, Inventory & COGS.
const PROC_PAGES = ['procsales', 'procpos', 'payables', 'inventory'];
const FE_PAGES = ['acctsales', 'ebitda', 'finance', 'expenses'].concat(PROC_PAGES);
const feToday = () => dkey(Date.now());
const feMonthNow = () => feToday().slice(0, 7);
const feAmt = n => (n == null || !isFinite(n) ? '' : Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const feDayCount = (from, to) => Math.max(1, Math.round((Date.parse((to < feToday() ? to : feToday()) + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000) + 1);

// The days the date filter covers; open ends fall back to the loaded orders.
function feRange() {
  let from = S.f.from, to = S.f.to;
  if (!from || !to) { const [a, b] = fullRange(); from = from || a || feToday(); to = to || b || feToday(); }
  return [from, to];
}
// Months a page needs: procurement also reads the month before (its closing
// count is the opening stock); accounts also the month after (a payout is
// filed under the end of the period it covers, often the next month).
function feMonths(book) {
  const [from, to] = feRange();
  let a = from.slice(0, 7), b = to.slice(0, 7);
  if (book === 'proc') a = FHEntries.addMonths(a, -1);
  if (book === 'acct') b = FHEntries.addMonths(b, 1);
  if (b > feMonthNow()) b = feMonthNow();
  if (a > b) a = b;
  return FHEntries.monthsBetween(a, b).slice(-37);
}
async function feFetch(book, months) {
  const need = months.filter(m => !(m in FE.docs[book]) && !FE.pending.has(book + m)).sort();
  if (!need.length) return;
  need.forEach(m => FE.pending.add(book + m));
  try {
    // Requests of at most 13 consecutive months (the API's limit).
    const chunks = [];
    need.forEach(m => {
      const c = chunks[chunks.length - 1];
      if (c && FHEntries.monthsBetween(c[0], m).length <= 13) c.push(m); else chunks.push([m]);
    });
    for (const c of chunks) {
      const r = await pinFetch(`/api/entries?book=${book}&from=${c[0]}&to=${c[c.length - 1]}`, { cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
      Object.entries(j.months || {}).forEach(([m, d]) => { FE.docs[book][m] = d || FHEntries.emptyDoc(book, m); });
      FE.ver++;
    }
    FE.error = null;
  } catch (e) {
    FE.error = e.message;
    FE.failedAt = Date.now();
    throw e;
  } finally {
    need.forEach(m => FE.pending.delete(book + m));
  }
}
// True when every month the page needs is loaded; otherwise starts loading
// and renders again when it arrives (a failure waits 30 s before retrying).
function feEnsure(books) {
  feLoadSettings();
  feLoadZoho(feMonths('proc'));
  const missing = books.filter(b => feMonths(b).some(m => !(m in FE.docs[b])));
  if (!missing.length) return true;
  if (Date.now() - FE.failedAt < 30000) return false;
  if (missing.every(b => feMonths(b).every(m => m in FE.docs[b] || FE.pending.has(b + m)))) return false;
  Promise.all(missing.map(b => feFetch(b, feMonths(b)))).then(
    () => { if (FE_PAGES.includes(S.page)) render(); },
    () => { if (FE_PAGES.includes(S.page)) render(); }
  );
  return false;
}
// Finance entries are monthly, but the dashboard opens on today, which
// showed these pages empty. A finance page opened on a single day shows the
// latest month that has entries (month to date for the current month); the
// range it replaced comes back when you leave for another page, unless you
// changed it meanwhile. A range picked by hand is never changed.
const FE_RANGE_PAGES = ['acctsales', 'finance', 'expenses', 'procsales', 'procpos', 'inventory'];
FE.index = null;
FE.auto = null; // { range: [from, to], prev: [from, to] }
let feIndexReq = null;
function feLoadIndex() {
  if (!feIndexReq) {
    feIndexReq = pinFetch('/api/entries?index=1', { cache: 'no-store' }).then(r => r.json()).then(j => {
      FE.index = j;
      // The month may differ from the guess made before the index arrived.
      const a = FE.auto;
      if (a && FE_RANGE_PAGES.includes(S.page) && S.f.from === a.range[0] && S.f.to === a.range[1]) {
        const r = feDefaultMonth(S.page);
        if (r[0] !== a.range[0] || r[1] !== a.range[1]) { setDates(...r); a.range = r; render(); }
      }
    }).catch(() => { feIndexReq = null; });
  }
  return feIndexReq;
}
function feDefaultMonth(page) {
  const book = PROC_PAGES.includes(page) ? 'proc' : 'acct';
  const today = feToday(), cur = today.slice(0, 7);
  // Finance Overview opens on the month to date.
  if (page === 'finance') return [cur + '-01', today];
  const months = Object.keys((FE.index && FE.index[book] && FE.index[book].months) || {}).filter(m => m <= cur).sort();
  const m = months.length ? months[months.length - 1] : cur;
  return [m + '-01', m === cur ? today : `${m}-${pad(FHEntries.daysInMonth(m))}`];
}
// The range a finance page should open on, or null to keep the current one.
function feAutoRange(page) {
  if (!FE_RANGE_PAGES.includes(page)) return null;
  feLoadIndex();
  if (S.f.from && S.f.to && S.f.from !== S.f.to) return null;
  const r = feDefaultMonth(page);
  FE.auto = { range: r, prev: FE.auto && FE.auto.prev ? FE.auto.prev : [S.f.from, S.f.to] };
  return r;
}
// Leaving the finance pages: give back the range they replaced if untouched.
// The Finance pages (Commission, EBITDA, Accounting) are read by month too,
// so they keep it.
const FE_KEEP_RANGE = ['commission', 'ebitda'];
function feRestoreRange(page) {
  const a = FE.auto;
  if (!a || FE_RANGE_PAGES.includes(page) || FE_KEEP_RANGE.includes(page)) return;
  if (S.f.from === a.range[0] && S.f.to === a.range[1] && a.prev[0]) setDates(a.prev[0], a.prev[1]);
  FE.auto = null;
}

// Orders for the finance pages: date range and kitchen only.
const feOrders = loc => S.orders.filter(o => dateOk(o.receivedAt) && eq(o.location, loc == null ? S.f.location : loc));
// Saved rows of one section, by its date field and Branch. "Group" rows
// (head-office expenses) count only when Branch is All.
// Zoho Books data for these pages (api/_lib/zoho-finance.js, read through
// /api/entries?zoho=...): bill lines by month become purchases, transfers
// from the aggregator accounts become payouts. Read-only on the pages.
FE.zoho = { proc: {}, payouts: null, state: null, pos: null, pending: new Set() };
// Open purchase orders from Zoho (zoho_pos.json), loaded once and again when
// the sync's checkedAt moves (feRefresh).
function feLoadPos() {
  if (FE.zoho.pos || FE.zoho.pending.has('pos')) return;
  FE.zoho.pending.add('pos');
  pinFetch('/api/entries?zoho=pos', { cache: 'no-store' }).then(r => r.json()).then(j => { FE.zoho.pos = j || { pos: [] }; })
    .catch(() => { FE.zoho.pos = { pos: [], error: 'Could not load open POs' }; })
    .finally(() => { FE.zoho.pending.delete('pos'); FE.ver++; if (PROC_PAGES.includes(S.page)) render(); });
}
FE.ver = 0;
function feLoadZoho(months) {
  const need = months.filter(m => !(m in FE.zoho.proc) && !FE.zoho.pending.has(m)).sort();
  const jobs = [];
  if (need.length) {
    need.forEach(m => FE.zoho.pending.add(m));
    const chunks = [];
    need.forEach(m => { const c = chunks[chunks.length - 1]; if (c && FHEntries.monthsBetween(c[0], m).length <= 13) c.push(m); else chunks.push([m]); });
    chunks.forEach(c => jobs.push(pinFetch(`/api/entries?zoho=proc&from=${c[0]}&to=${c[c.length - 1]}`, { cache: 'no-store' }).then(r => r.json()).then(j => {
      Object.entries((j && j.months) || {}).forEach(([m, d]) => { FE.zoho.proc[m] = d; });
    }).catch(() => {}).finally(() => c.forEach(m => FE.zoho.pending.delete(m)))));
  }
  if (FE.zoho.payouts == null && !FE.zoho.pending.has('payouts')) {
    FE.zoho.pending.add('payouts');
    jobs.push(Promise.all([
      pinFetch('/api/entries?zoho=payouts', { cache: 'no-store' }).then(r => r.json()),
      pinFetch('/api/entries?zoho=state', { cache: 'no-store' }).then(r => r.json())
    ]).then(([p, st]) => { FE.zoho.payouts = p || { transfers: [] }; FE.zoho.state = st; }).catch(() => { FE.zoho.payouts = { transfers: [] }; }).finally(() => FE.zoho.pending.delete('payouts')));
  }
  if (jobs.length) Promise.all(jobs).then(() => { FE.ver++; if (FE_PAGES.concat(['exec', 'pnlreport']).includes(S.page)) render(); });
}
// Keeping open pages current. Data is fetched per month and kept, so without
// this a page opened before a Zoho sync or someone else's entry kept the old
// figures until a reload (seen live: November showed no purchases after its
// bills were read). feRefresh reads three tiny status documents and drops
// only the months whose change stamp moved (entries_index.json stamps,
// zoho_bills_state.json monthStamps, payouts checkedAt, settings updatedAt);
// feEnsure then refetches just those. Runs on the 2-minute refresh, after
// Sync Now and when the tab becomes visible.
FE.seen = null;
let feRefreshing = false;
async function feRefresh() {
  if (feRefreshing) return;
  feRefreshing = true;
  try {
    const get = u => pinFetch(u, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
    const [ix, st, set] = await Promise.all([get('/api/entries?index=1'), get('/api/entries?zoho=state'), get('/api/entries?settings=1')]);
    if (!ix || !st) return;
    const now = { acct: (ix.acct && ix.acct.stamps) || {}, proc: (ix.proc && ix.proc.stamps) || {}, zoho: st.monthStamps || {}, payoutsAt: st.payoutsAt || 0, posAt: st.posAt || 0 };
    const prev = FE.seen;
    let changed = false;
    const drop = (obj, m) => { if (m in obj) { delete obj[m]; changed = true; } };
    if (prev) {
      ['acct', 'proc'].forEach(b => Object.keys(now[b]).forEach(m => { if (now[b][m] !== prev[b][m]) drop(FE.docs[b], m); }));
      Object.keys(now.zoho).forEach(m => { if (now.zoho[m] !== prev.zoho[m]) drop(FE.zoho.proc, m); });
      if (now.payoutsAt !== prev.payoutsAt && FE.zoho.payouts) { FE.zoho.payouts = null; changed = true; }
      if (now.posAt !== prev.posAt && FE.zoho.pos) { FE.zoho.pos = null; changed = true; }
    } else {
      // First check: a month held as empty that now has data was fetched
      // before it changed.
      ['acct', 'proc'].forEach(b => Object.keys(now[b]).forEach(m => { const d = FE.docs[b][m]; if (d && !FHEntries.rowCount(b, d)) drop(FE.docs[b], m); }));
      Object.keys(now.zoho).forEach(m => { if (m in FE.zoho.proc && !FE.zoho.proc[m]) drop(FE.zoho.proc, m); });
    }
    FE.seen = now;
    FE.index = ix;
    if (FE.zoho.state && FE.zoho.state.pending !== st.pending) changed = true;
    FE.zoho.state = st;
    if (set && set.refsAt) {
      ['terms', 'prices'].forEach(k => { if (FE.refsAt && (set.refsAt[k] || 0) !== (FE.refsAt[k] || 0) && FE.ref[k]) { FE.ref[k] = null; FE.priceIx = null; changed = true; } });
      if (FE.refsAt && (set.refsAt.inventory || 0) !== (FE.refsAt.inventory || 0) && FE.inv.index) { feInvReset(); changed = true; }
      if (FE.refsAt && (set.refsAt.grpo || 0) !== (FE.refsAt.grpo || 0) && FE.grpo.index) { feGrpoReset(); changed = true; }
      if (fbRefsChanged(set.refsAt, FE.refsAt)) changed = true;
      if (FE.refsAt && (set.refsAt.pnl_report || 0) !== (FE.refsAt.pnl_report || 0) && PR.doc && !PR.saving) { prLoadDoc(true); }
      FE.refsAt = set.refsAt;
    }
    if (set && Array.isArray(set.payroll) && JSON.stringify(set) !== JSON.stringify(FE.settings)) { FE.settings = set; changed = true; }
    if (changed) {
      FE.ver++;
      if (FE_PAGES.includes(S.page)) render();
    }
  } finally {
    feRefreshing = false;
  }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') feRefresh(); });

// Purchases and stock the pages read: typed entries plus Zoho bill lines.
// A typed purchase with the same supplier and invoice number as a Zoho bill
// is the same purchase, so only Zoho's copy counts (FE.dupTyped lists them).
let feMergedKey = '', feMerged = null;
FE.dupTyped = [];
function feProcDocs() {
  feLoadInv();
  // Tracker (GRPO) invoices Zoho does not have, as purchases by month.
  const gp = feGrpo();
  const key = FE.ver + '|' + Object.keys(FE.docs.proc).length + '|' + Object.keys(FE.zoho.proc).length + '|' + FE.inv.ver + '|' + FE.grpo.cacheKey;
  if (key === feMergedKey && feMerged) return feMerged;
  const norm = x => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const zohoKeys = new Set();
  const zrows = {};
  Object.entries(FE.zoho.proc).forEach(([m, d]) => {
    zrows[m] = [];
    Object.values((d && d.bills) || {}).forEach(b => {
      zohoKeys.add(norm(b.vendor) + '|' + norm(b.number));
      const k = gp.kitchens.get(String(b.id));
      FHEntries.zohoBillToPurchases(k ? Object.assign({}, b, { kitchen: k }) : b).forEach(r => zrows[m].push(r));
    });
  });
  // A tracker invoice counts only in a month whose Zoho bills are loaded
  // (the same months the page asked for).
  Object.keys(gp.purchases).forEach(m => { if (zrows[m]) gp.purchases[m].forEach(r => { zrows[m].push(r); zohoKeys.add(norm(r.supplier) + '|' + norm(r.invoiceNo)); }); });
  // Lump-sum "COGS" lines take their supplier's usual food category.
  const supCat = FHEntries.supplierCategories([].concat(...Object.values(zrows), ...Object.values(FE.docs.proc).map(d => (d && d.purchases) || [])));
  Object.keys(zrows).forEach(m => { zrows[m] = FHEntries.applySupplierCategory(zrows[m], supCat); });
  const out = {};
  FE.dupTyped = [];
  new Set(Object.keys(FE.docs.proc).concat(Object.keys(zrows))).forEach(m => {
    const d = FE.docs.proc[m] || {};
    const typed = (d.purchases || []).filter(p => {
      const dup = p.invoiceNo && zohoKeys.has(norm(p.supplier) + '|' + norm(p.invoiceNo));
      if (dup) FE.dupTyped.push(p);
      return !dup;
    });
    out[m] = { month: m, purchases: typed.concat(zrows[m] || []), stock: feStockWithInventory(m, d.stock || []) };
  });
  // Months with an uploaded inventory count but nothing else loaded.
  Object.keys(FE.inv.months).forEach(m => { if (!out[m]) out[m] = { month: m, purchases: [], stock: feStockWithInventory(m, []) }; });
  feMergedKey = key; feMerged = out;
  return out;
}
// Finance data for given months, for pages outside the finance group (the
// Executive Summary's Financial Snapshot): true when loaded; otherwise starts
// loading and redraws the page when it arrives.
// Only missing entry months are fetched, one request set at a time, and the
// redraw waits for the next tick. Zoho months load through feLoadZoho, which
// redraws by itself. (A first version re-requested while Zoho was still
// loading; the instantly-resolved request redrew and asked again in a
// microtask loop that froze the page.)
let feMonthsReq = null;
function feEnsureMonths(months) {
  feLoadSettings();
  const procMonths = uniq(months.concat(months.map(m => FHEntries.addMonths(m, -1))));
  feLoadZoho(procMonths);
  const needAcct = months.filter(m => !(m in FE.docs.acct)), needProc = procMonths.filter(m => !(m in FE.docs.proc));
  const zohoLoaded = procMonths.every(m => m in FE.zoho.proc);
  if (!needAcct.length && !needProc.length) return zohoLoaded;
  if (feMonthsReq || Date.now() - FE.failedAt < 30000) return false;
  feMonthsReq = Promise.all([feFetch('acct', needAcct), feFetch('proc', needProc)])
    .then(() => { feMonthsReq = null; if (S.page === 'exec' || S.page === 'pnlreport') setTimeout(render, 0); }, () => { feMonthsReq = null; });
  return false;
}
// Zoho transfers, with the bank settlements (Finance workbooks) and then the
// mailbox payment notices replacing them for each platform up to its last credit.
// Bank, portal and email payouts are company-wide credits; they are split
// per kitchen (FHEntries.splitPayouts: the platform's own split where it
// itemises one, else by expected payout) before receivables match them.
// Cached per data version, since the split reads every order.
const FE_PAYS = { key: '', rows: [] };
function feZohoPayouts() {
  const saved = k => (FB.docs[k] && FB.docs[k].savedAt) || 0;
  const key = [FE.ver, S.orders.length, FE.zoho.payouts ? FE.zoho.payouts.checkedAt || 1 : 0, saved('settlements'), saved('mail'), saved('portal')].join('|');
  if (FE_PAYS.key !== key) {
    const merged = FHBooks.mergePayouts(FE.zoho.payouts ? FHEntries.zohoPayoutRows(FE.zoho.payouts) : [], fbDoc('settlements'), fbDoc('mail'), fbDoc('portal'));
    FE_PAYS.rows = FHEntries.splitPayouts(merged, S.orders, dkey, feCostFor);
    FE_PAYS.key = key;
  }
  return FE_PAYS.rows;
}
// Platform cost per order for expected payouts: what the platform actually
// kept where a bank settlement covers the order (or its last runs' rate after
// the last one), else the contract. A settled run's expected payout then
// equals what the bank received.
// A month the platform's tax invoices cover uses its share of them.
// Expected payout cost per order. From an invoiced month only the per-order
// parts are spread over orders: registration, compensation and subscription
// are one-offs (their own lines in platformCosts); spread, they made a small
// month's expected payouts negative (Talabat Sep 2026: −4,288).
const feCostFor = o => FHPnlFigures.orderCost(o, pcCtx());
// Daily sales booked in Zoho as declared reconciliation lines; a typed line
// for the same day, branch and tender replaces Zoho's.
function feZohoRecon() {
  if (!FE.zoho.payouts) return [];
  const typed = new Set(Object.values(FE.docs.acct).flatMap(d => (d && d.recon) || []).map(r => `${r.date}|${r.location}|${r.tender}`));
  return FHEntries.zohoReconRows(FE.zoho.payouts).filter(r => !typed.has(`${r.date}|${r.location}|${r.tender}`));
}
function feRows(book, section, { from, to, loc } = {}) {
  const dk = FHEntries.SECTIONS[book][section].dateKey;
  const kitchen = loc == null ? S.f.location : loc;
  const out = [];
  const docs = book === 'proc' ? Object.values(feProcDocs()) : Object.values(FE.docs[book]).concat(section === 'payouts' ? [{ payouts: feZohoPayouts() }] : section === 'recon' ? [{ recon: feZohoRecon() }] : []);
  docs.forEach(d => ((d && d[section]) || []).forEach(r => {
    const day = String(r[dk] || '');
    if ((from && day < from) || (to && day > to)) return;
    if (r.location === 'Group') { if (kitchen !== 'All') return; } else if (!eq(r.location, kitchen)) return;
    out.push(r);
  }));
  return out;
}

// Food-cost target and monthly payroll (finance_settings.json via
// /api/entries?settings=1). The defaults (25%, AED 71,700 from Aug 2026)
// apply until the saved settings arrive, so figures never wait for them.
FE.settings = FHEntries.defaultSettings();
let feSettingsReq = null;
function feLoadSettings() {
  if (!feSettingsReq) {
    feSettingsReq = pinFetch('/api/entries?settings=1', { cache: 'no-store' }).then(r => r.json()).then(j => {
      if (j && Array.isArray(j.payroll)) {
        const changed = JSON.stringify(j) !== JSON.stringify(FE.settings);
        FE.settings = j;
        if (changed) FE.ver++; // payroll and budgets feed cached statements
        if (changed && FE_PAGES.includes(S.page)) render();
      }
    }).catch(() => { feSettingsReq = null; });
  }
  return feSettingsReq;
}
// A kitchen's share of a whole month's Net Sales (splits the payroll). A
// month with no sales splits evenly.
const feShareCache = new Map();
function feShareOf(month) {
  const key = month + '|' + S.orders.length;
  if (feShareCache.has(key)) return feShareCache.get(key);
  const out = FHPnlFigures.shareOf(S.orders, month, dkey, FHEntries.BRANCHES);
  feShareCache.set(key, out);
  return out;
}
const feSameSup = (a, b) => a === b || (FHEntries.supplierKey(a || '') && FHEntries.supplierKey(a || '') === FHEntries.supplierKey(b || ''));
const feLocs = kitchen => (kitchen === 'All' ? FHEntries.BRANCHES : FHEntries.BRANCHES.filter(k => eq(k, kitchen)));
// Payroll for the range (up to today: it accrues by day), per month and branch.
// Zoho expense accounts for the range and kitchen (FHEntries.zohoExpenseRows).
function feZohoExpenses(from, to, kitchen) {
  const z = S.zoho;
  if (!z || !z.trend) return [];
  // A month the HR salary sheet covers takes pay from it (fePayroll), not
  // from salary booked in Zoho, so that booking is left out here.
  const hr = (FE.settings && FE.settings.payrollActual) || {};
  return FHEntries.zohoExpenseRows(z.trend, from, to, feToday(), feLocs(kitchen)).filter(r => (r.location === 'Group' ? kitchen === 'All' : eq(r.location, kitchen)))
    .filter(r => !(r.category === 'Salaries & Staff' && hr[r.month] != null && isFinite(hr[r.month])));
}
function fePayroll(from, to, kitchen) {
  // Salary booked in Zoho, or typed, makes that month's payroll an actual.
  // (The HR salary sheet beats a Zoho booking: payrollCost, feZohoExpenses.)
  const zSalary = ((S.zoho && S.zoho.trend) || []).filter(t => t.accounts && (t.accounts.opex || []).concat(t.accounts.nonop || []).some(a => a.amount > 0 && FHEntries.zohoAccountCategory(a.name) === 'Salaries & Staff')).map(t => ({ category: 'Salaries & Staff', date: t.key + '-01', source: 'zoho' }));
  const allExp = Object.values(FE.docs.acct).flatMap(d => (d && d.expenses) || []).concat(zSalary);
  const end = to < feToday() ? to : feToday();
  return FHEntries.payrollCost(FE.settings, from, end, feShareOf, allExp, feLocs(kitchen));
}
// Gratuity and leave earned in the months of the range (through today), per
// kitchen from each person's location. Expensed as earned (hr.js provisionFor).
// Needs the HR roster: loaded once when the PIN is in memory.
function feProvisions(from, to, kitchen) {
  if (!HR.roster || !HR.roster.staff) {
    if (!FE.hrTried && hrPin() && !HR.loading) { FE.hrTried = true; hrLoad().then(() => { FE.ver++; render(); }); }
    return [];
  }
  const end = to < feToday() ? to : feToday();
  const locs = feLocs(kitchen), out = [];
  const next = k => { const [y, mo] = k.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; };
  for (let m = from.slice(0, 7); m <= end.slice(0, 7); m = next(m)) {
    const dim = FHEntries.daysInMonth(m);
    const a = from > m + '-01' ? from : m + '-01', b = end < `${m}-${String(dim).padStart(2, '0')}` ? end : `${m}-${String(dim).padStart(2, '0')}`;
    const days = periodDays(a, b);
    const byLoc = {};
    HR.roster.staff.forEach(p => {
      const loc = p.location === 'Motor City' || p.location === 'Jaddaf' ? p.location : 'Head office';
      if (loc === 'Head office' ? kitchen !== 'All' : !locs.includes(loc)) return;
      byLoc[loc] = (byLoc[loc] || 0) + FHHR.provisionFor(p, m);
    });
    Object.entries(byLoc).forEach(([loc, v]) => {
      const amount = Math.round(v * days / dim * 100) / 100;
      if (amount) out.push({ month: m, location: loc, amount, days, dim, share: 0, provision: true });
    });
  }
  return out;
}
// Cost of goods with the food-cost target as the estimate for branch-months
// that have nothing entered.
// flt narrows to a category, supplier or item (a selection): then only those
// purchases count, stock counts only for a category, and nothing is estimated.
function feCogs(from, to, kitchen, flt) {
  const net = {};
  S.orders.forEach(o => {
    if (o.cancelled || !eq(o.location, kitchen)) return;
    const d = dkey(o.receivedAt);
    if (d < from || d > to) return;
    const k = o.location + '|' + d.slice(0, 7);
    net[k] = (net[k] || 0) + o.netSales;
  });
  // Whole-month Net Sales per branch, for sharing a month's cost of goods
  // across part-month ranges (FHEntries.cogs).
  const whole = {};
  const months = new Set(FHEntries.monthsBetween(from.slice(0, 7), to.slice(0, 7)));
  S.orders.forEach(o => {
    if (o.cancelled || !eq(o.location, kitchen)) return;
    const m = dkey(o.receivedAt).slice(0, 7);
    if (!months.has(m)) return;
    const k = o.location + '|' + m;
    whole[k] = (whole[k] || 0) + o.netSales;
  });
  let docs = feProcDocs(), rate = FE.settings.foodCostTarget;
  if (flt && (flt.category || flt.supplier || flt.item)) {
    const keep = p => (!flt.category || p.category === flt.category) && (!flt.supplier || feSameSup(p.supplier, flt.supplier)) && (!flt.item || p.item === flt.item);
    docs = Object.fromEntries(Object.entries(docs).map(([m, d]) => [m, d && { purchases: (d.purchases || []).filter(keep), stock: flt.supplier || flt.item ? [] : (d.stock || []).filter(x => x.category === flt.category) }]));
    rate = 0;
  }
  return FHEntries.cogs(docs, from, to, kitchen, { estimateRate: rate, netByLocMonth: net, netWholeLocMonth: whole });
}
// Percentages on a kitchen with under AED 1,000 of Net Sales are not shown
// in split lines or the kitchen table (e.g. Jaddaf at 4252.9% expenses).
const FE_MIN_NET = 1000;

// Figures for Accounts & Sales. By default they follow the page's selection
// (FE.sel.acctsales): a day narrows everything to that day; a tender narrows
// orders, reconciliation and receivables (expenses and profit cannot be split
// by tender, so they are left out: f.byTender); a category narrows expenses.
// { sel: false } gives the whole range (charts and tables use that).
function acctFigures(loc, opts) {
  const kitchen = loc == null ? S.f.location : loc;
  const sel = opts && opts.sel === false ? {} : FE.sel.acctsales;
  let [from, to] = opts && opts.from ? [opts.from, opts.to] : feRange();
  if (sel.day) from = to = sel.day;
  const O = S.orders.filter(o => { const d = dkey(o.receivedAt); return d >= from && d <= to && eq(o.location, kitchen) && (!sel.tender || FHEntries.tenderOf(o) === sel.tender); });
  const live = O.filter(o => !o.cancelled);
  const net = sum(live, o => o.netSales);
  // Everything the aggregator contracts charge (platformCosts); a tender
  // selection keeps only that channel's fixed fee.
  const platform = platformCosts(O, from, to, { locs: feLocs(kitchen), channels: sel.tender ? [sel.tender] : null, brand: 'All' });
  const commission = platform.total;
  const reconRows = feRows('acct', 'recon', { from, to, loc: kitchen }).filter(r => !sel.tender || r.tender === sel.tender);
  const floatRows = sel.tender ? [] : feRows('acct', 'float', { from, to, loc: kitchen });
  const recon = FHEntries.reconcile(reconRows, O, dkey, floatRows);
  const typedExp = feRows('acct', 'expenses', { from, to, loc: kitchen }).filter(r => !sel.category || r.category === sel.category);
  // Zoho P&L expense accounts, spread by days (Group rows only under All).
  const zohoExp = feZohoExpenses(from, to, kitchen).filter(r => !sel.category || r.category === sel.category);
  const exp = typedExp.concat(zohoExp);
  const payroll = !sel.category || sel.category === 'Salaries & Staff' ? fePayroll(from, to, kitchen).concat(feProvisions(from, to, kitchen)) : [];
  const payrollTotal = sum(payroll, r => r.amount);
  const enteredExp = sum(typedExp, r => r.amount || 0);
  const zohoExpTotal = sum(zohoExp, r => r.amount || 0);
  const expTotal = enteredExp + zohoExpTotal + payrollTotal;
  const byCat = {};
  exp.forEach(r => { byCat[r.category] = (byCat[r.category] || 0) + (r.amount || 0); });
  if (payrollTotal) byCat['Salaries & Staff'] = (byCat['Salaries & Staff'] || 0) + payrollTotal;
  const pays = feRows('acct', 'payouts', { loc: kitchen }).filter(p => p.location !== 'Group' && (!sel.tender || p.channel === sel.tender));
  // Whole history for the kitchen: a payout crossing the range edge is split
  // by its sales on each side (FHEntries.receivables).
  const recv = FHEntries.receivables(S.orders.filter(o => eq(o.location, kitchen) && (!sel.tender || o.channel === sel.tender)), pays, dkey, feCostFor, from, to, feToday(), FHCommission.payoutDue);
  const cg = feCogs(from, to, kitchen);
  const traded = new Set(live.map(o => dkey(o.receivedAt) + '|' + o.location));
  const branchDays = traded.size;
  // Declared branch-days that traded (a declaration for a closed day does not count).
  recon.daysReconciled = new Set(recon.lines.filter(l => !l.undeclared).map(l => l.date + '|' + l.location).filter(k => traded.has(k))).size;
  const goods = cg.foodCogs + cg.packaging;
  // Profit needs every cost: not shown for one tender or one expense category.
  const partial = !!(sel.tender || sel.category);
  const estExp = sum(zohoExp.filter(r => r.estimated), r => r.amount || 0);
  return { from, to, sel, net, commission, platform, reconRows, floatRows, recon, exp, typedExp, zohoExp, zohoExpTotal, estExp, payroll, payrollTotal, enteredExp, expTotal, byCat, pays, recv, cg, goods, branchDays, partial, byTender: !!sel.tender, opProfit: partial ? null : net - commission - goods - expTotal, orders: O };
}

// Figures for Procurement & Sales, following the page's selection
// (FE.sel.procsales: a day, category, supplier or item); { sel: false } gives
// the whole range for the charts and tables.
function procFigures(loc, opts) {
  const kitchen = loc == null ? S.f.location : loc;
  // opts.sel: false = whole range, an object = that selection, else the page's.
  const sel = opts && opts.sel === false ? {} : opts && opts.sel && typeof opts.sel === 'object' ? opts.sel : FE.sel.procsales;
  let [from, to] = (opts && opts.range) || feRange();
  if (sel.day) from = to = sel.day;
  const live = S.orders.filter(o => { const d = dkey(o.receivedAt); return !o.cancelled && d >= from && d <= to && eq(o.location, kitchen); });
  const net = sum(live, o => o.netSales);
  const narrowed = !!(sel.category || sel.supplier || sel.item);
  const cg = feCogs(from, to, kitchen, narrowed ? sel : null);
  const days = feDayCount(from, to);
  // One supplier however Zoho spells it (supplierKey); shown under its
  // most-used spelling.
  const supp = new Map();
  cg.purchases.forEach(p => {
    const key = FHEntries.supplierKey(p.supplier || '') || String(p.supplier || '');
    const x = supp.get(key) || { v: 0, names: {} };
    const lt = cg.lineTotal(p);
    x.v += lt; x.names[p.supplier] = (x.names[p.supplier] || 0) + lt;
    supp.set(key, x);
  });
  const suppliers = [...supp.values()].map(x => ({ k: Object.entries(x.names).sort((a, b) => b[1] - a[1])[0][0], v: x.v })).sort((a, b) => b.v - a.v);
  const allP = feRows('proc', 'purchases', { loc: kitchen }).filter(p => (!sel.category || p.category === sel.category) && (!sel.supplier || feSameSup(p.supplier, sel.supplier)) && (!sel.item || p.item === sel.item));
  const prices = FHEntries.priceChanges(allP, from, to);
  // Over +100% is almost always a different pack size under the same name,
  // not a price rise: listed with "check pack size", not counted.
  const rises = prices.filter(p => p.change > FHEntries.PRICE_RISE && p.change <= 1);
  const perDay = cg.foodCogs / days;
  const target = FE.settings.foodCostTarget;
  const foodPct = net && cg.foodCogs ? cg.foodCogs / net : null;
  // Gross and Net Sales of the same kitchen and dates (FHEntries.salesByBranch: the
  // definitions of the Order Details tiles). Branch 'All' is the total of both kitchens.
  const sales = FHEntries.salesByBranch(S.orders, o => dkey(o.receivedAt), from, to, FHEntries.BRANCHES);
  const sold = kitchen === 'All' || !kitchen ? sales.total : (sales.byBranch[kitchen] || { gross: 0, discount: 0, net: 0, orders: 0 });
  return {
    from, to, sel, narrowed, net, gross: sold.gross, discount: sold.discount, orders: live.length, cg, days, suppliers, prices, rises, target,
    foodPct, packPct: net ? cg.packaging / net : null, purchPct: net ? cg.total / net : null, grossPct: sold.gross && !narrowed ? cg.total / sold.gross : null,
    // Only an estimate (equals the target by construction), or one category,
    // supplier or item (the target is for all food): no comparison.
    vsTarget: foodPct == null || cg.basis === 'estimate' || narrowed ? null : foodPct - target, gapAed: foodPct == null ? null : cg.foodCogs - target * net,
    perOrder: live.length ? cg.total / live.length : null,
    // Against the cost of goods of the kitchens the count covers only.
    daysOnHand: (() => { if (cg.closing == null) return null; const pd = (cg.foodCogsOf ? cg.foodCogsOf(cg.closingLocs) : cg.foodCogs) / days; return pd > 0 ? cg.closing / pd : null; })()
  };
}
// Food cost against target: green at or under, amber up to 2 points over, red beyond.
const feTargetKind = d => (d == null ? null : d <= 0 ? 'ok' : d <= 0.02 ? 'warn' : 'bad');
// Food cost against target in plain words (the user found "17.9 pts under"
// unclear, 5 Dec 2026): "Below target" with "7.1% vs 25%" under it. No
// "pts" and no minus sign (under target is good; a minus would show red).
const feVsWord = d => { const r = Math.round(d * 1000) / 10; return r === 0 ? 'On target' : r > 0 ? 'Above target' : 'Below target'; };
const feVsTarget = (actual, target) => `${feVsWord(actual - target)}<div class="kv-sub">${pc(actual, 1)} vs ${pc(target, 0)} target</div>`;
// Kitchen split line: "1.0% vs 25%".
const fePts = d => { const t = FE.settings.foodCostTarget; return `${pc(t + d, 1)} vs ${pc(t, 0)}`; };

KITCHEN_CALC.acctsales = loc => {
  const f = acctFigures(loc);
  const pct = v => (f.net >= FE_MIN_NET ? v : null);
  return {
    'Recon Variance': { v: f.recon.lines.length ? f.recon.variance : null, f: money, add: true },
    'Cash Short/Excess': { v: f.recon.cashVariance, f: money, add: true },
    'Expense % of Net Sales': { v: f.byTender ? null : pct(f.net && f.expTotal ? f.expTotal / f.net : null), f: x => pc(x, 1) },
    'Total Expenses': { v: f.byTender ? null : f.expTotal, f: money, add: true },
    'Payroll': { v: f.byTender ? null : f.payrollTotal || null, f: money, add: true },
    'Aggregator Outstanding': { v: f.recv.expected ? f.recv.outstanding : null, f: money, add: true },
    'Next Aggregator Payout': { v: f.recv.nextDue ? f.recv.nextDue.amount : null, f: money },
    'Collection %': { v: f.recv.collection, f: x => pc(x, 1) },
    'Operating Profit': { v: f.opProfit, f: money, add: true },
    'Net Sales': { v: f.net, f: money, add: true }
  };
};
KITCHEN_CALC.procsales = loc => {
  const f = procFigures(loc);
  const has = f.cg.foodCogs > 0 || f.cg.purchases.length > 0;
  const pct = v => (has && f.net >= FE_MIN_NET ? v : null);
  return {
    'Actual Food Cost %': { v: pct(f.foodPct), f: x => pc(x, 1) },
    'Food Cost vs Target': { v: pct(f.vsTarget), f: fePts },
    'COGS': { v: has ? f.cg.foodCogs : null, f: money, add: true },
    'Packaging %': { v: pct(f.packPct), f: x => pc(x, 1) },
    'Purchases % of Sales': { v: pct(f.purchPct), f: x => pc(x, 1) },
    'Total Purchases': { v: f.cg.total, f: money, add: true },
    'Purchases / Order': { v: has && f.orders ? f.perOrder : null, f: x => x.toFixed(2) },
    'Closing Stock': { v: f.cg.closing, f: money, add: true },
    'Net Sales': { v: f.net, f: money, add: true },
    ...(() => {
      // 'All' is both kitchens (as a one-item list it matched no bill, so the
      // kitchen table's total read 0).
      const ks = loc === 'All' ? FHEntries.BRANCHES : [loc];
      const pay = fePayables(ks), pcx = fePriceCheck(ks);
      return {
        'Supplier Payables': { v: pay ? pay.open : null, f: money, add: true },
        'Overdue to Suppliers': { v: pay ? pay.overdue : null, f: money, add: true },
        'Paid Above Approved Price': { v: pcx ? pcx.above : null, f: money, add: true },
        'Off-list Supplier Buys': { v: pcx ? pcx.offList : null, f: money, add: true }
      };
    })()
  };
};

function feStatus(page, books, ready) {
  const el = $('#fe-status-' + page);
  if (!el) return;
  const [from, to] = feRange();
  const rows = books.reduce((n, b) => n + Object.keys(FHEntries.SECTIONS[b]).reduce((m, s) => m + feRows(b, s, { from, to, loc: 'All' }).length, 0), 0);
  const msg = FE.error && !ready ? `<span class="fe-err">Entries could not be loaded: ${esc(FE.error)}. Retrying shortly.</span>`
    : !ready ? 'Loading saved entries…'
    : `${cnt(rows)} entr${rows === 1 ? 'y' : 'ies'} for ${shortDay(from)} – ${shortDay(to)}, including Zoho Books bills, expense accounts and payouts. Only the date and Branch filters apply. Click a chart, a table row or a tile to look closer.`;
  // Zoho's aggregator accounts may not be booked up to date.
  const act = FE.zoho.payouts && FE.zoho.payouts.lastActivity;
  const lastPay = act && Object.values(act).sort().pop();
  const lastRecon = FHEntries.zohoReconLastDay(FE.zoho.payouts);
  const payNote = page === 'acctsales' && lastPay && lastPay < to ? ` <span class="fe-warn">Zoho's bookkeeping stops on ${shortDay(lastPay)}: daily sales (the declared side of reconciliation${lastRecon ? `, booked up to ${shortDay(lastRecon)}` : ''}) and aggregator payouts after that are not in Zoho, so later days show as not reconciled, and aggregator sales after each channel's last booked payout are "not tracked" (left out of Outstanding, Overdue and Collection). Regular monthly costs Zoho has not booked (rent, depreciation, insurance, licences, software, utilities) are estimated from their last bookings (median of the last 3) and marked "est.". Type the missing days under Entries → Reconciliation or Aggregator payouts, or book them in Zoho.</span>` : '';
  const st = FE.zoho.state;
  const billNote = PROC_PAGES.includes(page) && st && st.pending ? ` <span class="fe-warn">Reading Zoho bills: ${cnt(st.total - st.pending)} of ${cnt(st.total)} so far (newest first); older months fill in over the next syncs.</span>` : '';
  const nk = PROC_PAGES.includes(page) && S.zoho ? FHEntries.zohoNoKitchen(S.zoho.bills) : { count: 0 };
  const nkNote = nk.count ? ` <span class="fe-warn" title="${esc(nk.locations.join(', '))}">${cnt(nk.count)} Zoho bill${nk.count === 1 ? '' : 's'} (AED ${feAmt(nk.amount)}) name no kitchen in their location and count as Motor City; set "- MC" or "- J" in Zoho.</span>` : '';
  // Bills awaiting approval in Zoho are left out of purchases and payables.
  const pend = PROC_PAGES.includes(page) && S.zoho ? FHEntries.zohoPendingBills(feBillsK(), from, to, FHEntries.BRANCHES.filter(k => eq(k, S.f.location))) : { count: 0 };
  const pendNote = pend.count ? ` <span class="fe-warn">${cnt(pend.count)} Zoho bill${pend.count === 1 ? '' : 's'} pending approval (AED ${feAmt(pend.amount)} incl. VAT) ${pend.count === 1 ? 'is' : 'are'} counted as purchases and payables (the goods are received) but not as overdue until approved in Zoho.</span>` : '';
  el.innerHTML = msg + (ready ? payNote + billNote + nkNote + pendNote : '');
}
const feScroll = id => () => { const el = document.getElementById(id); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); };

// ---------- click-to-select ----------
// Clicking a chart bar or slice, or a summary-table row, selects that value
// (a day, tender, category, supplier, item). The entry tables below narrow
// to it, the charts dim everything else, and a chip bar shows what is
// selected with a ✕ to clear it. Tiles keep showing the whole range, like
// the date filter says. Selections are per page and kept until cleared.
FE.sel = { acctsales: {}, procsales: {} };
const FE_SEL_LABEL = { day: 'Day', tender: 'Tender', category: 'Category', supplier: 'Supplier', item: 'Item' };
function feSelect(page, key, val) {
  const s = FE.sel[page];
  if (val == null || s[key] === val) delete s[key]; else s[key] = val;
  const tab = FE_SEL_TAB[page] && FE_SEL_TAB[page][key];
  if (tab && s[key] != null) FE.tab[page === 'acctsales' ? 'acct' : 'proc'] = tab;
  render();
}
function feChips(page) {
  const el = $('#fe-sel-' + page);
  if (!el) return;
  const s = FE.sel[page];
  const keys = Object.keys(s);
  el.hidden = !keys.length;
  el.innerHTML = keys.length ? `<span class="fe-sel-h">Showing only:</span>${keys.map(k => `<button type="button" class="fe-chip" data-k="${k}" title="Clear this selection">${esc(FE_SEL_LABEL[k] || k)}: <b>${esc(k === 'day' ? shortDay(s[k]) : s[k])}</b> <span aria-hidden="true">✕</span></button>`).join('')}<button type="button" class="fe-chip ghost" data-k="*">Clear all</button>` : '';
  $$('.fe-chip', el).forEach(b => { b.onclick = () => { if (b.dataset.k === '*') FE.sel[page] = {}; else delete FE.sel[page][b.dataset.k]; render(); }; });
}
// Make a chart select on click; keys[i] is the value of point i.
function feClickChart(id, keys, page, selKey) {
  const ch = charts[id];
  if (!ch) return;
  const cur = FE.sel[page][selKey];
  // Redraw after Chart.js has finished handling the click: render() destroys
  // this chart, and doing it inside the handler threw inside Chart.js.
  ch.options.onClick = (e, els) => { if (els.length) { const k = keys[els[0].index]; setTimeout(() => feSelect(page, selKey, k), 0); } };
  ch.options.onHover = (e, els) => { const t = e.native && e.native.target; if (t) t.style.cursor = els.length ? 'pointer' : 'default'; };
  if (cur != null) {
    ch.data.datasets.forEach(ds => {
      if (ds.type === 'line') return;
      const base = Array.isArray(ds.backgroundColor) ? ds.backgroundColor : keys.map(() => ds.backgroundColor);
      ds.backgroundColor = base.map((c, i) => (keys[i] === cur ? c : '#e3e3e3'));
    });
  }
  ch.update('none');
}
// Drill-down tables in the shared KPI modal.
function feTable(head, rows, { total, onRow } = {}) {
  const th = head.map(h => `<th${h.num ? ' class="num"' : ''}>${esc(h.label)}</th>`).join('');
  const td = (h, r) => `<td${h.num ? ' class="num"' : ''}>${h.html ? h.html(r) : esc(h.val(r) == null ? '' : h.val(r))}</td>`;
  return `<table class="fe-table fe-drill"><thead><tr>${th}</tr></thead><tbody>${
    rows.length ? rows.map((r, i) => `<tr data-i="${i}"${onRow ? ' class="fe-click"' : ''}>${head.map(h => td(h, r)).join('')}</tr>`).join('') : `<tr><td colspan="${head.length}" class="fe-empty">Nothing to show.</td></tr>`
  }${total ? `<tr class="fe-total">${head.map(h => td(h, total)).join('')}</tr>` : ''}</tbody></table>`;
}
function feModal(title, subtitle, html, onRow, rows) {
  openKpiModal(title, subtitle);
  const body = $('#kpiModalBody');
  body.innerHTML = html;
  if (onRow) $$('tr.fe-click', body).forEach(tr => { tr.onclick = () => onRow(rows[+tr.dataset.i]); });
}
const feVar = v => `<span class="${v < -0.5 ? 'fe-bad' : v > 0.5 ? 'fe-warn' : 'fe-ok'}">${(v > 0 ? '+' : '') + feAmt(v)}</span>`;

// Orders behind one system figure (day, branch, tender).
function feDrillOrders(date, location, tender) {
  const O = S.orders.filter(o => !o.cancelled && dkey(o.receivedAt) === date && o.location === location && FHEntries.tenderOf(o) === tender)
    .sort((a, b) => a.receivedAt - b.receivedAt);
  const tot = { t: 'Total', paid: sum(O, FHEntries.paidOf), receiptTotal: sum(O, o => o.receiptTotal), discount: sum(O, o => o.discount) };
  feModal(`${tender} orders · ${location} · ${shortDay(date)}`, `${O.length} orders make up the system figure (customer-paid = receipt − discount, VAT-inclusive; cancelled orders excluded).`,
    feTable([
      { label: 'Time', val: o => o.t || fmtDubaiTs(o.receivedAt).slice(11, 16) },
      { label: 'Order', val: o => o.id || '' },
      { label: 'Brand', val: o => o.brand || '' },
      { label: 'Channel', val: o => o.channel || '' },
      { label: 'Payment', val: o => o.payment || '' },
      { label: 'Receipt', num: true, val: o => feAmt(o.receiptTotal) },
      { label: 'Discount', num: true, val: o => feAmt(o.discount) },
      { label: 'Paid', num: true, val: o => feAmt(o.paid != null ? o.paid : FHEntries.paidOf(o)) }
    ], O, { total: tot }));
}
function feDrillRecon(lines, title, subtitle) {
  const rows = lines.slice().sort((a, b) => Math.abs(b.variance) - Math.abs(a.variance) || a.date.localeCompare(b.date));
  feModal(title, subtitle + ' Click a line to see its orders.', feTable([
    { label: 'Date', val: l => l.date }, { label: 'Branch', val: l => l.location }, { label: 'Tender', val: l => l.tender },
    { label: 'Declared', num: true, val: l => feAmt(l.declared) }, { label: 'System', num: true, val: l => feAmt(l.system) }, { label: 'Status', val: l => l.status || '' },
    { label: 'Variance', num: true, html: l => (l.t ? `<b>${feVar(l.variance)}</b>` : feVar(l.variance)) }, { label: 'Note', val: l => (l.notes || []).join('; ') }
  ], rows, { total: { t: 1, date: 'Total', location: '', tender: '', declared: sum(rows, l => l.declared), system: sum(rows, l => l.system), variance: sum(rows, l => l.variance) }, onRow: l => feDrillOrders(l.date, l.location, l.tender) }), null);
  $$('#kpiModalBody tr.fe-click').forEach(tr => { tr.onclick = () => { const l = rows[+tr.dataset.i]; feDrillOrders(l.date, l.location, l.tender); }; });
}
// Till counts: expected till (opening float + cash sales) against the count.
function feDrillTills(tills) {
  const rows = tills.filter(t => t.variance != null).sort((a, b) => Math.abs(b.variance) - Math.abs(a.variance) || a.date.localeCompare(b.date));
  feModal('Till count', 'Counted till against opening float + cash sales. Positive = over, negative = short.', feTable([
    { label: 'Date', val: t => t.date }, { label: 'Branch', val: t => t.location }, { label: 'Opening float', num: true, val: t => feAmt(t.opening) },
    { label: 'Cash sales', num: true, val: t => feAmt(t.cashSales) }, { label: 'Expected', num: true, val: t => feAmt(t.expected) },
    { label: 'Counted', num: true, val: t => feAmt(t.closing) }, { label: 'Variance', num: true, html: t => feVar(t.variance) }, { label: 'Status', val: t => t.status }
  ], rows, { total: { t: 1, date: 'Total', location: '', opening: '', cashSales: '', expected: '', closing: '', variance: sum(rows, t => t.variance), status: '' } }));
}
// Orders cancelled after payment (own channels): check each for a refund.
function feRenderRefunds(list, total) {
  const el = $('#fe-refunds');
  if (!el) return;
  if (!list.length) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.innerHTML = `<div class="fe-refunds-head"><b>Cancelled after payment</b> <span class="muted">${list.reduce((s, c) => s + c.n, 0)} orders, ${money(total)} paid on orders now cancelled. Check each one was refunded.</span></div>`
    + `<div class="tbl-wrap"><table class="fe-table"><thead><tr><th>Date</th><th>Branch</th><th>Tender</th><th class="num">Orders</th><th class="num">Paid (AED)</th></tr></thead><tbody>`
    + list.map(c => `<tr><td>${esc(shortDay(c.date))}</td><td>${esc(c.location)}</td><td>${esc(c.tender)}</td><td class="num">${c.n}</td><td class="num">${feAmt(c.amount)}</td></tr>`).join('')
    + `</tbody></table></div>`;
}
function feDrillUnreconciled(f) {
  const done = new Set(f.recon.lines.filter(l => !l.undeclared).map(l => l.date + '|' + l.location));
  const by = new Map();
  f.orders.filter(o => !o.cancelled).forEach(o => {
    const k = dkey(o.receivedAt) + '|' + o.location;
    if (done.has(k)) return;
    const g = by.get(k) || { date: dkey(o.receivedAt), location: o.location, orders: 0, paid: 0 };
    g.orders++; g.paid += FHEntries.paidOf(o); by.set(k, g);
  });
  const rows = [...by.values()].sort((a, b) => a.date.localeCompare(b.date));
  feModal('Branch-days not reconciled', `${rows.length} branch-day${rows.length === 1 ? '' : 's'} traded with nothing declared. Click one to declare it.`, feTable([
    { label: 'Date', val: r => r.date }, { label: 'Branch', val: r => r.location }, { label: 'Orders', num: true, val: r => r.orders }, { label: 'Customer-paid', num: true, val: r => feAmt(r.paid) }
  ], rows), r => feOpenForm('acct', 'recon', null, { date: r.date, location: r.location }), rows);
}
// One row per aggregator, branch and contract payout period
// (FHCommission.payoutDue), with its status. onlyOverdue: recorded periods
// more than PAYOUT_GRACE_DAYS past their due date that no payout covers.
// Bank settlements (Finance workbooks), Motor City: each EIB credit with the
// period it paid, the workbook's expected net against what arrived, the
// accrued period still to be paid, and cancellation claims to raise. Runs
// whose period touches the date range; Branch = Jaddaf alone hides it.
function feRenderSettlements(f) {
  const panel = $('#fe-settle-panel'), el = $('#fe-settle');
  if (!panel || !el) return;
  const st = fbDoc('settlements');
  const locs = feKitchens();
  panel.hidden = !st || !locs.includes(FHBooks.SETTLED_LOCATION);
  if (panel.hidden) return;
  const sel = FE.sel.acctsales || {};
  const d = x => (x ? shortDay(x) : '–');
  const rows = [];
  FHBooks.PLATFORMS.forEach(p => {
    const ch = FHBooks.CHANNEL[p];
    if (sel.tender && sel.tender !== ch) return;
    FHBooks.runsOf(st, p).filter(r => r.to >= f.from && r.from <= f.to).forEach(r => rows.push({ p, ch, r }));
  });
  rows.sort((a, b) => a.r.from.localeCompare(b.r.from) || a.p.localeCompare(b.p));
  const flag = (exp, rec) => {
    if (!exp) return '';
    const g = (rec - exp) / exp;
    return Math.abs(g) <= 0.05 ? '<span class="fe-badge ok">within 5%</span>' : `<span class="fe-badge ${g < 0 ? 'bad' : 'blue'}">${g > 0 ? '+' : ''}${pc(g, 1)}</span>`;
  };
  const T = k => sum(rows, x => x.r[k]);
  const accr = FHBooks.PLATFORMS.filter(p => !sel.tender || sel.tender === FHBooks.CHANNEL[p]).map(p => ({ p, a: st.platforms[p] && st.platforms[p].accrued })).filter(x => x.a && x.a.sales);
  el.innerHTML = `<thead><tr><th>Platform</th><th>Period</th><th>Credited</th><th class="num">Orders</th><th class="num" title="Receipt − discount, incl. VAT (equals the dashboard's Motor City orders for the period)">Sales</th><th class="num" title="The workbook's expected net payout under the contract rates">Expected (contract)</th><th class="num">Received in EIB</th><th class="num">Difference</th><th>Check</th></tr></thead><tbody>${
    rows.length ? rows.map(({ p, r }) => `<tr><td><b>${esc(p)}</b></td><td>${esc(r.label)}</td><td>${d(r.credit)}</td><td class="num">${cnt(r.orders)}</td><td class="num">${feAmt(r.sales)}</td><td class="num">${feAmt(r.expected)}</td><td class="num">${feAmt(r.received)}</td><td class="num">${feVar(r.received - r.expected)}</td><td>${flag(r.expected, r.received)}</td></tr>`).join('')
      + `<tr class="fe-total"><td>Total</td><td></td><td></td><td class="num">${cnt(T('orders'))}</td><td class="num">${feAmt(T('sales'))}</td><td class="num">${feAmt(T('expected'))}</td><td class="num">${feAmt(T('received'))}</td><td class="num">${feVar(T('received') - T('expected'))}</td><td></td></tr>`
      : `<tr><td colspan="9" class="fe-empty">No settlement covers these dates (settled to ${Object.values(FHBooks.coveredTo(st)).sort().slice(-1)[0] || '–'}).</td></tr>`
  }${accr.length ? `<tr><td colspan="9" class="small"><b>Accrued, not yet paid:</b> ${accr.map(x => `${esc(x.p)} ${d(x.a.from)}–${d(x.a.to)} ${feAmt(x.a.sales)} sales, ${feAmt(x.a.expected)} expected${x.a.due ? ` (due ${d(x.a.due)})` : ''}`).join(' · ')}</td></tr>` : ''}
  <tr><td colspan="9" class="small muted">Expected is the workbook's figure at the contract rates. Below it: platform marketing and ads (Talabat CPC, Super Saver, Pro), shown on the Commission page as "Above contract". Above it: a credit that also paid another period (the workbook notes Talabat's 10–26 Nov credit). Each credit counts as the payout for its period in the receivables above.</td></tr></tbody>`;
  const cl = $('#fe-claims');
  const cn = st.cancels || {};
  const claims = (cn.claims || []).filter(c => c.claim > 0 && (!sel.tender || sel.tender === FHBooks.CHANNEL[c.platform]));
  if (cl) cl.innerHTML = claims.length ? `<div class="fe-claims"><b>Claims to raise</b> <span class="muted small">(commission and fees charged on cancelled orders, listed in the workbook as owed back)</span>: ${cn.claimTotal != null && !sel.tender ? `${feAmt(cn.claimTotal)} in all; ` : ''}${feAmt(sum(claims, c => c.claim))} itemised on ${cnt(claims.length)} order${claims.length === 1 ? '' : 's'}${cn.claimTotal != null && !sel.tender && cn.claimTotal - sum(claims, c => c.claim) > 0.5 ? ', the rest on later register lines in the workbook' : ''}
    <table class="fe-table"><thead><tr><th>Platform</th><th>Brand</th><th>Order</th><th>Date</th><th>Type</th><th>Cancelled by</th><th class="num">Order value</th><th class="num">Claim</th><th>Status</th></tr></thead><tbody>${claims.map(c => `<tr><td>${esc(c.platform)}</td><td>${esc(c.brand)}</td><td>${esc(c.order)}</td><td>${d(c.date)}</td><td>${esc(c.type)}</td><td>${esc(c.fault)}</td><td class="num">${feAmt(c.value)}</td><td class="num">${feAmt(c.claim)}</td><td class="small">${esc(c.status)}</td></tr>`).join('')}</tbody></table></div>` : '';
}
function feDrillReceivables(f, onlyOverdue) {
  const covered = (o, d) => f.pays.some(p => p.channel === o.channel && p.location === o.location && d >= p.periodFrom && d <= p.periodTo);
  const known = new Map();
  f.pays.forEach(p => { const k = p.channel + '|' + p.location, d = String(p.receivedOn || p.periodTo || ''); if (d > (known.get(k) || '')) known.set(k, d); });
  const today = feToday();
  const by = new Map();
  f.orders.filter(o => !o.cancelled && FHEntries.AGGREGATORS.includes(o.channel)).forEach(o => {
    const d = dkey(o.receivedAt);
    if ((f.from && d < f.from) || (f.to && d > f.to)) return;
    const due = FHCommission.payoutDue(o.channel, d);
    if (!due) return;
    const kn = known.get(o.channel + '|' + o.location) || '';
    const paid = covered(o, d) || (kn && d <= kn && f.pays.some(p => p.fifo && p.channel === o.channel && p.location === o.location && String(p.periodTo) >= d));
    let status;
    if (paid) status = 'Payout recorded';
    else if (due.contracted === false) status = 'Expected';
    else if (due.dueOn > today) status = 'Not yet due';
    else if (!kn || d > kn) status = 'Due, not recorded';
    else status = addDays(due.dueOn, FHEntries.PAYOUT_GRACE_DAYS) < (kn < today ? kn : today) ? 'Overdue' : 'Due';
    if (onlyOverdue && status !== 'Overdue') return;
    const k = [o.channel, o.location, due.periodFrom].join('|');
    const g = by.get(k) || { channel: o.channel, location: o.location, from: due.periodFrom, to: due.periodEnd, dueOn: due.dueOn, orders: 0, expected: 0, statuses: new Map() };
    const e = FHEntries.expectedPayout(o, feCostFor);
    g.orders++; g.expected += e; g.statuses.set(status, (g.statuses.get(status) || 0) + e);
    by.set(k, g);
  });
  const rows = [...by.values()].map(g => Object.assign(g, { status: [...g.statuses.entries()].sort((a, b) => b[1] - a[1])[0][0] }))
    .sort((a, b) => b.dueOn.localeCompare(a.dueOn) || a.channel.localeCompare(b.channel));
  const T = FHCommission.PAYOUT_TERMS;
  feModal(onlyOverdue ? 'Overdue payouts' : 'Aggregator payouts by contract period', (onlyOverdue ? `Recorded sales more than ${FHEntries.PAYOUT_GRACE_DAYS} days past their contract payout date with no payout entered. ` : 'Each aggregator\'s payout periods for the range, with the date the contract says they are paid. ') + 'Talabat and Keeta are weekly, assumed (their agreements do not state it). Click a row to record its payout.', feTable([
    { label: 'Aggregator', val: r => r.channel }, { label: 'Branch', val: r => r.location }, { label: 'Period', val: r => (r.from ? `${shortDay(r.from)} – ${shortDay(r.to)}` : '') },
    { label: 'Due on', val: r => (r.dueOn ? shortDay(r.dueOn) + (T[r.channel] && T[r.channel].contracted === false ? ' (expected)' : '') : '') }, { label: 'Orders', num: true, val: r => r.orders },
    { label: 'Expected payout', num: true, val: r => feAmt(r.expected) }, { label: 'Status', val: r => r.status }
  ], rows, { total: { channel: 'Total', location: '', from: '', to: '', dueOn: '', orders: sum(rows, r => r.orders), expected: sum(rows, r => r.expected), status: '' } }),
  r => feOpenForm('acct', 'payouts', null, { channel: r.channel, location: r.location, periodFrom: r.from, periodTo: r.to, receivedOn: feToday() }), rows);
}
function feDrillProfit(f) {
  const lines = [{ k: 'Net Sales (orders, ex-VAT)', v: f.net }, { k: '− Aggregator commission (contract rates)', v: -f.platform.commission }, ...(f.platform.subsidy ? [{ k: '− Keeta delivery subsidy (AED 4 / order ≥ AED 25)', v: -f.platform.subsidy }] : []), ...(f.platform.marketing ? [{ k: '− Careem marketing commitment (4%)', v: -f.platform.marketing }] : []), ...(f.platform.above ? [{ k: '− Above contract (bank settlements: platform marketing, ads, adjustments)', v: -f.platform.above }] : []), ...(f.platform.card ? [{ k: '− Card acquiring fees (own channels)', v: -f.platform.card }] : []), ...(f.platform.adjust ? [{ k: '− One-off platform deductions', v: -f.platform.adjust }] : []), ...(f.platform.fixedTotal ? [{ k: '− Fixed platform fees (Deliveroo, Talabat)', v: -f.platform.fixedTotal }] : []), { k: '− Food & beverage COGS (' + f.cg.basis + ' basis)', v: -f.cg.foodCogs }, { k: '− Packaging', v: -f.cg.packaging }]
    .concat(Object.entries(f.byCat).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ k: '− ' + k + (k === 'Salaries & Staff' && f.payrollTotal ? ' (incl. monthly payroll ' + money(f.payrollTotal) + ')' : ''), v: -v, cat: k })));
  feModal('Operating Profit', 'How the figure is built for the range. Click an expense line to narrow the expense table to it.', feTable([
    { label: 'Line', val: r => r.k }, { label: 'AED', num: true, html: r => (r.t ? `<b>${feAmt(r.v)}</b>` : feAmt(r.v)) }, { label: '% of Net Sales', num: true, val: r => (f.net ? pc(r.v / f.net, 1) : '–') }
  ], lines, { total: { t: 1, k: '= Operating Profit', v: f.opProfit } }), r => { if (r.cat) { $('#kpiModal').hidden = true; FE.sel.acctsales.category = r.cat; render(); feScroll('fe-sec-acct-expenses')(); } }, lines);
}
function feDrillCogs(f) {
  const rows = f.cg.detail.filter(r => r.bought || r.counted || r.basis === 'estimate');
  const isCost = r => r.category !== 'Cleaning & Disposables';
  const target = pc(FE.settings.foodCostTarget, 0);
  const tot = (cats) => ({ location: 'Total', category: cats, bought: sum(rows.filter(isCost), r => r.bought), open: sum(rows.filter(isCost), r => r.open), close: sum(rows.filter(isCost), r => r.close), used: sum(rows.filter(isCost), r => r.used), basis: '' });
  feModal('Cost of goods: how it is built', 'Per branch and category. A category counted at the end of a full month and of the month before uses opening + purchases − closing; otherwise its purchases count as used. COGS is food & beverage; packaging is shown on its own; cleaning is not a cost of goods. Click a row to narrow the tables to that category.', feTable([
    { label: 'Branch', val: r => r.location }, { label: 'Category', val: r => r.category },
    { label: 'Opening stock', num: true, val: r => (r.counted ? feAmt(r.open) : '–') }, { label: '+ Purchases', num: true, val: r => (r.basis === 'estimate' ? '–' : feAmt(r.bought)) },
    { label: '− Closing stock', num: true, val: r => (r.counted ? feAmt(r.close) : '–') }, { label: '= Used', num: true, html: r => (r.basis === 'not in COGS' ? `<span class="muted">${feAmt(r.used)}</span>` : `<b>${feAmt(r.used)}</b>`) },
    { label: 'Basis', val: r => (r.basis === 'estimate' ? `estimate: ${target} of Net Sales (${uniq(r.estMonths || []).join(', ')}, no food purchases entered)` : r.basis) + (r.allocated ? '; the range\'s share of the month (by sales)' : '') }
  ], rows, { total: tot('food, beverage & packaging') }) + `<p class="muted small">COGS (food &amp; beverage) ${feAmt(f.cg.foodCogs)}${f.cg.estimated ? ` (of which ${feAmt(f.cg.estimated)} estimated)` : ''} · Packaging used ${feAmt(f.cg.packaging)} · Target food cost ${pc(FE.settings.foodCostTarget, 1)}.</p>`, r => { if (r.basis === 'estimate') return; $('#kpiModal').hidden = true; feSelect('procsales', 'category', r.category); }, rows);
}
function feDrillStock(f) {
  const m = f.cg.closingMonth;
  const prev = m ? FHEntries.addMonths(m, -1) : null;
  const val = (mm, loc, cat) => { const d = FE.docs.proc[mm]; const r = ((d && d.stock) || []).find(s => s.location === loc && s.category === cat); return r ? r.closingValue : null; };
  const rows = [];
  if (m) f.kitchenList.forEach(loc => FHEntries.PURCHASE_CATS.forEach(cat => { const c = val(m, loc, cat), o = val(prev, loc, cat); if (c != null || o != null) rows.push({ loc, cat, o, c, ch: c != null && o != null ? c - o : null }); }));
  feModal(m ? `Stock count · ${m}` : 'Stock count', m ? `Closing count for ${m} against ${prev}. Click a category to narrow the tables to it.` : 'No month-end count entered for the range.', feTable([
    { label: 'Branch', val: r => r.loc }, { label: 'Category', val: r => r.cat }, { label: prev ? 'Count ' + prev : 'Before', num: true, val: r => (r.o == null ? '–' : feAmt(r.o)) },
    { label: m ? 'Count ' + m : 'Count', num: true, val: r => (r.c == null ? '–' : feAmt(r.c)) }, { label: 'Change', num: true, html: r => (r.ch == null ? '–' : feVar(r.ch)) }
  ], rows), r => { $('#kpiModal').hidden = true; feSelect('procsales', 'category', r.cat); }, rows);
}
function feDrillPrices(f) {
  const rows = f.prices.filter(p => Math.abs(p.change) >= 0.005);
  feModal('Price changes', `Per supplier and item: the latest unit cost in the range against the price at its start (the last buy before the range, or the first buy in it). More than ${Math.round(FHEntries.PRICE_RISE * 100)}% up is flagged. Click an item to see its purchases.`, feTable([
    { label: 'Item', val: p => p.item + ' /' + p.unit }, { label: 'Supplier', val: p => p.supplier }, { label: 'Before', num: true, val: p => feAmt(p.prevCost) }, { label: 'On', val: p => p.prevDate },
    { label: 'Latest', num: true, val: p => feAmt(p.lastCost) }, { label: 'On', val: p => p.lastDate }, { label: 'Change', num: true, html: p => `<span class="${p.change > FHEntries.PRICE_RISE ? 'fe-bad' : p.change < 0 ? 'fe-ok' : ''}">${(p.change > 0 ? '+' : '') + pc(p.change, 1)}</span>` }
  ], rows), p => { $('#kpiModal').hidden = true; feSelect('procsales', 'item', p.item); feScroll('fe-sec-proc-purchases')(); }, rows);
}
function feDrillPayroll(f) {
  const rows = f.payroll.slice().sort((a, b) => a.month.localeCompare(b.month) || a.location.localeCompare(b.location));
  feModal('Payroll', 'Monthly payroll × days of the month in the range (up to today) ÷ days in the month × the kitchen\'s share of that month\'s Net Sales. A month with Salaries & Staff entries uses those instead. Change it under ⚙ Targets & payroll.', feTable([
    { label: 'Month', val: r => r.month }, { label: 'Branch', val: r => r.location }, { label: 'Monthly payroll', num: true, val: r => (r.t ? '' : feAmt(r.monthly)) }, { label: 'From', val: r => (r.t ? '' : FE.settings.payrollActual && FE.settings.payrollActual[r.month] != null ? 'HR salary sheet (paid)' : 'Targets & payroll') },
    { label: 'Days', num: true, val: r => (r.t ? '' : `${r.days} / ${r.dim}`) }, { label: 'Sales share', num: true, val: r => (r.t ? '' : pc(r.share, 1)) }, { label: 'Cost', num: true, html: r => `<b>${feAmt(r.amount)}</b>` }
  ], rows, { total: { t: 1, month: 'Total', location: '', amount: sum(rows, r => r.amount) } }));
}
// Entry tables sit in tabs, one section at a time (FE.tab per book).
FE.tab = { acct: 'recon', proc: 'purchases' };
function feTab(book, section, scroll) {
  FE.tab[book] = section;
  feShowTab(book);
  if (scroll) feScroll(`fe-entries-${book}`)();
}
// Report tabs after the entry tabs (Procurement & Sales): not entry sections.
const FE_EXTRA_TABS = { proc: { suppliers: 'Suppliers by Location' } };
// Entry sections shown on their own page rather than as a tab (Expenses & Budget).
const FE_TAB_OFF = { acct: ['expenses'], proc: ['stock'] };
// Procurement sections that live on their own page (restructure part 3).
const FE_SEC_PAGE = { stock: 'inventory', inventory: 'inventory', pos: 'procpos', payables: 'payables' };
const feTabSecs = book => Object.keys(FHEntries.SECTIONS[book]).filter(s => !(FE_TAB_OFF[book] || []).includes(s));
function feShowTab(book) {
  if ((FE_TAB_OFF[book] || []).includes(FE.tab[book])) FE.tab[book] = feTabSecs(book)[0];
  const secs = feTabSecs(book).concat(Object.keys(FE_EXTRA_TABS[book] || {}));
  secs.forEach(s => { const el = $(`#fe-sec-${book}-${s}`); if (el) el.hidden = s !== FE.tab[book]; });
  $$(`#fe-tabs-${book} .fe-tab`).forEach(b => { const on = b.dataset.s === FE.tab[book]; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
}
function feTabs(book, counts) {
  const el = $(`#fe-tabs-${book}`);
  if (!el) return;
  el.innerHTML = feTabSecs(book).map(s => `<button type="button" class="fe-tab" role="tab" data-s="${s}">${esc(FHEntries.SECTIONS[book][s].label)} <span class="fe-tab-n">${cnt(counts[s] || 0)}</span></button>`).join('')
    + Object.entries(FE_EXTRA_TABS[book] || {}).map(([s, label]) => `<button type="button" class="fe-tab fe-tab-rep" role="tab" data-s="${s}">${esc(label)}${counts[s] != null ? ` <span class="fe-tab-n">${cnt(counts[s])}</span>` : ''}</button>`).join('')
    + `<button type="button" class="fe-tab fe-settings-btn" title="Food-cost target and monthly payroll, saved for everyone">⚙ Targets &amp; payroll</button>`;
  $$('.fe-tab[data-s]', el).forEach(b => { b.onclick = () => feTab(book, b.dataset.s); });
  $('.fe-settings-btn', el).onclick = feOpenSettings;
  feShowTab(book);
}
const FE_SEL_TAB = { acctsales: { tender: 'recon' }, procsales: { category: 'purchases', supplier: 'purchases', item: 'purchases' } };

const feKitchens = () => (S.f.location === 'All' ? FHEntries.BRANCHES : FHEntries.BRANCHES.filter(k => eq(k, S.f.location)));

// Days Sales Outstanding for aggregator sales: what is still to come
// (outstanding + due, not recorded + not yet due) ÷ expected payouts per day.
function feDso(f) {
  const r = f.recv || {};
  const daysN = feDayCount(f.from, f.to);
  // Each sale once: outstanding holds the tracked ones (due or not), the
  // other two only sales after the last recorded payout.
  const balance = (r.outstanding || 0) + (r.dueUnrecorded || 0) + (r.notYetDueUntracked || 0);
  const flow = r.expectedAll || 0;
  return { days: FHEntries.daysOutstanding(balance, flow, daysN), balance, perDay: flow / daysN, daysN };
}

// ---------- Finance Overview (#finance) ----------
// The landing page of Finance: the same statement as Profit & Loss (FHPnl)
// for the dates, cash and working capital as of today, and everything that
// needs attention, each opening its page.
const FIN = { cache: {} };
function finMonthStatement(m) {
  // A whole month (to today for the current one): management accounts where
  // they cover it, else the dashboard build-up. Cached per data version.
  const key = [m, FE.ver, S.orders.length, (FB.docs.statements && FB.docs.statements.savedAt) || 0, JSON.stringify(prProvision(m))].join('|');
  if (FIN.cache[key]) return FIN.cache[key];
  const today = feToday(), end = `${m}-${pad(FHEntries.daysInMonth(m))}`;
  const to = end < today ? end : today;
  const hl = fbHeadline(m + '-01', to, { group: true });
  const st = hl ? FHPnl.fromStatements(hl.m) : pnlStatement('All', m + '-01', to, null);
  st.month = m; st.partial = to !== end; st.official = !!(hl && !hl.flash); st.flash = !!(hl && hl.flash);
  FIN.cache[key] = st;
  return st;
}
function renderFinance() {
  const ready = feEnsure(['acct', 'proc']);
  feStatus('finance', ['acct'], ready);
  zohoSyncLine();
  const [from, to] = feRange();
  const hl = fbHeadline(from, to);
  // One note says the month is an estimate; the figures carry no label of their own.
  const stEl = $('#fe-status-finance');
  if (stEl) {
    let note = stEl.parentElement.querySelector('.fin-flash-note');
    if (!note) { note = document.createElement('div'); note.className = 'fin-flash-note'; stEl.after(note); }
    note.innerHTML = hl && hl.flash ? `<b>Flash estimate:</b> ${esc(feMonthName(hl.flash.months[0]))} is not closed yet. Its figures use order sales and the last three months' cost ratios until its management accounts are uploaded. Hover a figure for its basis.` : '';
    note.style.display = note.innerHTML ? '' : 'none';
  }
  const offE = hl ? hl.m : null;
  const st = pnlStatement(S.f.location, from, to, offE ? offE.depreciation : null);
  const off = offE ? FHPnl.fromStatements(offE) : null;
  const H = off || st, L = H.lines, R = H.ratios;
  const badge = '';
  const fw = fbFlashWhy(hl);
  const meS = hl && hl.monthEnd ? FHPnl.fromStatements(hl.monthEnd) : null;
  const pcv = v => (v == null ? '–' : pc(v, 1));
  const f = st.pf;
  // Net Sales target: the company monthly targets (Targets & Growth),
  // prorated to the dates.
  // Up to today: the sales beside it are to date.
  const tgtTo = to > feToday() ? feToday() : to;
  const tgt = from > tgtTo ? 0 : FHEntries.monthsBetween(from.slice(0, 7), tgtTo.slice(0, 7)).reduce((acc, m) => {
    const e = `${m}-${pad(FHEntries.daysInMonth(m))}`;
    return acc + FHEntries.budgetFor(((allTargets[m] || {}).company || {}).sales || 0, from > m + '-01' ? from : m + '-01', tgtTo < e ? tgtTo : e);
  }, 0);
  const groupAll = pcAll(S.f.location);
  const pay = fePayables(feKitchens());
  const z = S.zoho, zHas = z && z.lastSync;
  const bank = zHas ? (z.bankAccounts || []).reduce((a, x) => a + (+x.balance || 0), 0) : null;
  const d = feDso(f);
  const recvBal = d.balance;
  const be = R.breakEven;
  kpis('kpi-finance', [
    ['EBITDA', money(L.ebitda) + badge, false, () => show('ebitda'), false, FHMetrics.tip('EBITDA') + fw + ' Click for the full statement.', 'nav'],
    ['EBITDA Margin %', pcv(R.ebitdaPct) + badge, false, () => show('ebitda'), false, FHMetrics.tip('EBITDA Margin %') + fw, 'nav'],
    ...(meS ? [['Projected Month-End EBITDA', money(meS.lines.ebitda), false, () => show('ebitda'), false, FHMetrics.tip('Projected Month-End EBITDA') + ` Net Sales projected by weekday: ${money(meS.lines.net)}.`, 'nav']] : []),
    ['Net Sales', money(L.net) + badge, false, () => show('ebitda'), false, FHMetrics.tip('Net Sales'), 'nav'],
    ['Gross Profit %', pcv(R.gpPct) + badge, false, () => show('ebitda'), false, FHMetrics.tip('Gross Profit %'), 'nav'],
    ['Contribution %', pcv(R.cmPct) + badge, false, () => show('ebitda'), false, FHMetrics.tip('Contribution %'), 'nav'],
    ['Prime Cost %', pcv(R.primePct) + badge, false, () => show('ebitda'), false, FHMetrics.tip('Prime Cost %'), 'nav'],
    ['Net Sales vs Target', tgt && groupAll ? pc(st.lines.net / tgt, 1) : '–', false, () => show('targets'), false, tgt && groupAll ? `${money(st.lines.net)} of ${money(tgt)}: the company Net Sales target for these dates (monthly target × days ÷ days in month; Targets & Growth). Click to open Targets.` : 'No company Net Sales target for these months (set it on Targets & Growth), or a Branch filter is set (targets are company-wide).', 'nav'],
    ['Break-even Gap', be == null ? 'not reachable' : money(be - L.net) + badge, false, () => show('ebitda'), false, FHMetrics.tip('Break-even Gap') + (be == null ? ' Contribution is negative, so no sales level covers the fixed costs at this margin.' : ` Break-even ${money(be)} for these dates; ${be > L.net ? 'more' : 'less'} Net Sales than now.`), 'nav'],
    ['Cash at Bank', bank == null ? '–' : money(bank), false, zHas ? () => openAccountingCashDrillModal('bank') : null, false, FHMetrics.tip('Cash at Bank'), 'drill'],
    ['Aggregator Receivable', f.recv.expectedAll ? money(recvBal) : '–', false, () => show('acctsales'), false, FHMetrics.tip('Aggregator Receivable') + ' Click for Cash & Receivables.', 'nav'],
    ['Days Sales Outstanding', d.days == null ? '–' : `${d.days.toFixed(1)} days`, false, () => show('acctsales'), false, FHMetrics.tip('Days Sales Outstanding'), 'nav'],
    ['Overdue to Suppliers', pay ? money(pay.overdue) : '–', false, () => show('payables'), false, FHMetrics.tip('Overdue to Suppliers') + (pay ? ` ${money(pay.open)} open in all.` : ''), 'nav'],
    ['Stock on Hand', f.cg.closing ? money(f.cg.closing) : '–', false, () => show('inventory'), false, FHMetrics.tip('Stock on Hand') + (f.cg.closing ? '' : ' No month-end count in the dates yet.'), 'nav']
  ]);

  // Needs attention: one line each, worst first, each opening its page.
  const A = [];
  const add = (tone, text, page) => A.push({ tone, text, page });
  if (S.sources && S.sources.summary && S.sources.summary.problems.length) add('warn', `Data sources need attention: ${S.sources.summary.problems.join(', ')}.`, 'sources');
  if (zHas) acctDataChecks(z).forEach(t => add('warn', 'Zoho: ' + t, 'acctsales'));
  if (L.ebitda < 0) add('bad', `EBITDA is ${money(L.ebitda)} for these dates (${pcv(R.ebitdaPct)} of Net Sales).`, 'ebitda');
  if (R.primePct != null && R.primePct > 0.65) add('warn', `Prime cost is ${pc(R.primePct, 1)} of Net Sales, above the usual 60–65% ceiling.`, 'ebitda');
  if (R.foodPct != null && FE.settings && R.foodPct > FE.settings.foodCostTarget + 0.02) add('warn', `Food cost is ${pc(R.foodPct, 1)} against a ${pc(FE.settings.foodCostTarget, 0)} target.`, 'procsales');
  if (f.recv.overdue > 0.5) add('bad', `${money(f.recv.overdue)} of aggregator payouts are overdue.`, 'acctsales');
  if (f.recv.dueUnrecorded > 0.5) add('warn', `${money(f.recv.dueUnrecorded)} of aggregator payouts are past their contract date but not recorded.`, 'acctsales');
  const unrec = f.branchDays - f.recon.daysReconciled;
  if (unrec > 0) add('warn', `${unrec} trading branch-day${unrec === 1 ? '' : 's'} not reconciled (no declared cash, card or aggregator figure).`, 'acctsales');
  if (pay && pay.overLimit && pay.overLimit.length) add('bad', `${pay.overLimit.length} supplier${pay.overLimit.length === 1 ? '' : 's'} over the credit limit.`, 'payables');
  if (pay && pay.overdue > 0.5) add('warn', `${money(pay.overdue)} owed to suppliers is past its due date.`, 'payables');
  const setl = fbDoc('settlements');
  if (setl) { const cr = FHBooks.contractsRegister(setl, feToday()); cr.soon.forEach(c => add('warn', `${c.platform}${c.name ? ' · ' + c.name : ''}: ${c.status}.`, 'commission')); if (cr.missing.length) add('warn', `${cr.missing.length} platform listing${cr.missing.length === 1 ? '' : 's'} with no contract on file.`, 'commission'); }
  const lastClosed = FHEntries.addMonths(feToday().slice(0, 7), -1);
  if (fbDoc('statements') && !fbOfficial([lastClosed], { group: true })) add('info', `Management accounts do not cover ${feMonthName(lastClosed)} yet: it shows a flash estimate until they are uploaded on Data Sources → Finance workbooks.`, 'sources');
  if (f.estExp > 0.5) add('info', `${money(f.estExp)} of regular costs are estimated (not yet booked in Zoho).`, 'expenses');
  const al = $('#finAlerts');
  if (al) {
    const rank = { bad: 0, warn: 1, info: 2 };
    A.sort((a, b) => rank[a.tone] - rank[b.tone]);
    al.innerHTML = A.length ? `<ul class="fin-al">${A.map((x, i) => `<li class="fin-al-${x.tone}" data-i="${i}" role="button" tabindex="0"><span class="fin-dot"></span>${esc(x.text)}</li>`).join('')}</ul>` : '<p class="muted small">Nothing needs attention for these dates.</p>';
    $$('li[data-i]', al).forEach(li => { li.onclick = li.onkeydown = e => { if (e.type === 'keydown' && e.key !== 'Enter') return; show(A[+li.dataset.i].page); }; });
  }

  // This period vs the last closed month, line by line.
  const lc = finMonthStatement(lastClosed);
  const ct = $('#finCompare');
  if (ct) {
    const cur = FHPnl.rows(H), prev = FHPnl.rows(lc);
    const sign = r => (r.kind === 'cost' ? '(−) ' : r.kind === 'sub' || r.kind === 'total' ? '= ' : '');
    ct.innerHTML = `<thead><tr><th>Line</th><th class="num">${esc(shortDay(from))} – ${esc(shortDay(to))}</th><th class="num">%</th><th class="num">${esc(feMonthName(lastClosed))}${lc.official ? ' ' + fbBadge : lc.flash ? ' ' + fbFlashBadge : ''}</th><th class="num">%</th><th class="num" title="Change in share of Net Sales, percentage points">Δ % pts</th></tr></thead><tbody>${
      cur.filter(r => r.value != null || prev.find(p => p.k === r.k).value != null).map(r => { const p = prev.find(x => x.k === r.k); const dp = r.pct != null && p.pct != null && r.k !== 'net' ? (r.pct - p.pct) * 100 : null; const good = dp == null ? '' : (r.kind === 'cost' ? dp <= 0 : dp >= 0) ? 'fe-ok' : 'fe-bad'; return `<tr class="${r.kind === 'sub' || r.kind === 'total' ? 'fe-total' : ''}"><td>${sign(r)}${esc(r.label)}</td><td class="num">${r.value == null ? '–' : money(r.value)}</td><td class="num muted">${r.pct == null ? '' : pc(r.pct, 1)}</td><td class="num">${p.value == null ? '–' : money(p.value)}</td><td class="num muted">${p.pct == null ? '' : pc(p.pct, 1)}</td><td class="num ${Math.abs(dp || 0) >= 0.05 ? good : ''}">${dp == null ? '' : (dp > 0 ? '+' : '') + dp.toFixed(1)}</td></tr>`; }).join('')
    }</tbody>`;
  }
  // Last 6 months: Net Sales, contribution and EBITDA.
  const months = FHEntries.monthsBetween(FHEntries.addMonths(feToday().slice(0, 7), -5), feToday().slice(0, 7)).filter(m => m >= '2026-08');
  const ready2 = feEnsureMonths(months);
  const T = ready2 ? months.map(finMonthStatement) : [];
  if (!T.length) mk('c-fin-trend', { __empty: true, __emptyText: 'Loading the finance months…' });
  else lineChart('c-fin-trend', T.map(t => feMonthName(t.month) + (t.partial ? ' (to date)' : '') + (t.official ? ' (mgmt)' : t.flash ? ' (flash est.)' : '')), [
    { name: 'Net Sales', color: Y, data: T.map(t => t.lines.net) },
    { name: 'Contribution', color: '#43a047', data: T.map(t => t.lines.contribution) },
    { name: 'EBITDA', color: BLUE, data: T.map(t => t.lines.ebitda) }
  ], { fmt: money });
}

// ---------- Expenses & Budget (#expenses) ----------
// Every expense (typed, Zoho expense accounts, estimates for regular costs
// not yet booked, payroll) by category and P&L line, against a monthly
// budget per category (finance_settings.json budget; the user sets it with
// ⚙ Set budget). Without one, a category is compared with its baseline: the
// median of its last 3 whole months.
const EXP = { cat: null, hist: {} };
function expHistory(from, loc) {
  const months = [1, 2, 3].map(i => FHEntries.addMonths(from.slice(0, 7), -i)).filter(m => m >= '2026-08');
  const ready = feEnsureMonths(months);
  const key = [months.join(','), JSON.stringify(loc), FE.ver, S.orders.length].join('|');
  if (ready && !EXP.hist[key]) EXP.hist[key] = months.map(m => acctFigures(loc, { sel: false, from: m + '-01', to: `${m}-${pad(FHEntries.daysInMonth(m))}` }).byCat);
  return { months, byCat: EXP.hist[key] || null };
}
function renderExpenses() {
  const ready = feEnsure(['acct', 'proc']);
  feStatus('expenses', ['acct'], ready);
  const [from, to] = feRange();
  const f = acctFigures(null, { sel: false });
  const h = expHistory(from, S.f.location);
  const budget = (FE.settings && FE.settings.budget) || {};
  // Budget up to today, like the actual costs beside it.
  const bva = FHEntries.budgetVsActual(f.byCat, budget, h.byCat || [], from, to > feToday() ? feToday() : to);
  const over = bva.rows.filter(r => r.over);
  const topCat = bva.rows.filter(r => r.actual > 0)[0];
  const basisNote = bva.anyBudget ? 'Budget from ⚙ Set budget; categories without one use their baseline (median of the last 3 whole months).' : `No budget set yet: every category is compared with its baseline, the median of ${h.months.map(feMonthName).join(', ')}. Set a budget with ⚙ Set budget.`;
  kpis('kpi-expenses', [
    ['Expenses vs Budget', bva.budget ? pc(bva.actual / bva.budget, 1) : '–', false, feScroll('exBudget'), false, FHMetrics.tip('Expenses vs Budget') + ' ' + basisNote, 'nav'],
    ['Budget Variance', bva.budget ? (bva.variance > 0 ? '+' : '') + money(bva.variance) : '–', false, feScroll('exBudget'), false, FHMetrics.tip('Budget Variance') + ' ' + basisNote, 'nav'],
    ['Categories Over Budget', bva.budget ? `${over.length} / ${bva.rows.filter(r => r.budget != null).length}` : '–', false, feScroll('exBudget'), false, over.length ? 'Over: ' + over.map(r => `${r.category} ${money(r.variance)}`).join(', ') : 'No category is over its budget or baseline.', 'nav'],
    ['Total Expenses', money(f.expTotal) + (f.estExp ? ' <small class="kv-note">est.</small>' : ''), false, () => feDrillProfit(f), false, FHMetrics.tip('Total Expenses') + ` ${money(f.enteredExp)} typed${S.f.location === 'All' ? ' (Group / head-office rows included)' : ''}, ${money(f.zohoExpTotal)} from Zoho, ${money(f.payrollTotal)} payroll.`, 'drill'],
    ['Expense % of Net Sales', f.net ? pc(f.expTotal / f.net, 1) : '–', false, () => feDrillProfit(f), false, FHMetrics.tip('Expense % of Net Sales'), 'drill'],
    ['Payroll', f.payrollTotal ? money(f.payrollTotal) : '–', false, () => feDrillPayroll(f), false, FHMetrics.tip('Payroll') + ' Click for each month.', 'drill'],
    ['Top Expense Category', topCat ? `${esc(topCat.category)} · ${money(topCat.actual)}` : '–', true, topCat ? () => { EXP.cat = EXP.cat === topCat.category ? null : topCat.category; render(); } : null, !!(topCat && EXP.cat === topCat.category), 'Click to list only this category below.'],
    ['Estimated Costs', f.estExp ? money(f.estExp) : '–', false, () => { EXP.cat = null; render(); feScroll('fe-sec-acct-expenses')(); }, false, FHMetrics.tip('Estimated Costs'), 'nav']
  ]);

  const bt = $('#exBudget');
  if (bt) {
    const lineName = c => (FHPnl.LINES.find(l => l.k === FHPnl.lineOfCategory(c)) || {}).label || '';
    const maxV = Math.max(1, ...bva.rows.map(r => Math.max(r.actual, r.budget || 0)));
    // What is in each category (8 Dec 2026, the user asked that "Other" say
    // what is in it): the Zoho accounts and typed vendors behind it, biggest first.
    const inCat = expCategoryParts(f);
    const partsCell = c => { const ps = inCat[c] || []; if (!ps.length) return '<td class="small muted">–</td>'; const all = ps.map(p => `${p.name}: ${feAmt(p.amt)}`).join('\n'); return `<td class="small" title="${esc(all)}">${ps.slice(0, 3).map(p => esc(p.name)).join(' · ')}${ps.length > 3 ? ` <span class="muted">+${ps.length - 3} more</span>` : ''}</td>`; };
    bt.innerHTML = `<thead><tr><th>Category</th><th>What's in it</th><th>P&amp;L line</th><th class="num">Monthly</th><th class="num">Budget (dates)</th><th class="num">Actual</th><th class="num">Variance</th><th class="num">Var %</th><th style="width:22%">Actual vs budget</th></tr></thead><tbody>${
      bva.rows.map(r => `<tr class="fe-click${EXP.cat === r.category ? ' fe-on' : ''}" data-k="${esc(r.category)}"><td>${esc(r.category)}</td>${partsCell(r.category)}<td class="small muted">${esc(lineName(r.category))}</td><td class="num">${r.monthly == null ? '–' : feAmt(r.monthly)} <small class="muted">${r.basis === 'budget' ? 'budget' : r.basis === 'baseline' ? 'baseline' : ''}</small></td><td class="num">${r.budget == null ? '–' : feAmt(r.budget)}</td><td class="num">${feAmt(r.actual)}</td><td class="num ${r.over ? 'fe-bad' : r.variance != null && r.variance < -0.5 ? 'fe-ok' : ''}">${r.variance == null ? '–' : (r.variance > 0 ? '+' : '') + feAmt(r.variance)}</td><td class="num">${r.variancePct == null ? '–' : (r.variancePct > 0 ? '+' : '') + pc(r.variancePct, 1)}</td><td><div class="ex-bar-t"><span class="ex-bar-a${r.over ? ' over' : ''}" style="width:${(r.actual / maxV * 100).toFixed(1)}%"></span>${r.budget != null ? `<span class="ex-bar-b" style="left:${(r.budget / maxV * 100).toFixed(1)}%"></span>` : ''}</div></td></tr>`).join('')
    }<tr class="fe-total"><td>Total</td><td></td><td></td><td></td><td class="num">${feAmt(bva.budget)}</td><td class="num">${feAmt(bva.actual)}</td><td class="num ${bva.variance > 0.5 ? 'fe-bad' : ''}">${(bva.variance > 0 ? '+' : '') + feAmt(bva.variance)}</td><td class="num">${bva.variancePct == null ? '–' : pc(bva.variancePct, 1)}</td><td class="small muted">${esc(basisNote)}${h.byCat ? '' : ' Loading earlier months…'}</td></tr></tbody>`;
    $$('tr.fe-click', bt).forEach(tr => { tr.onclick = () => { EXP.cat = EXP.cat === tr.dataset.k ? null : tr.dataset.k; render(); }; });
  }
  const bb = $('#exBudgetBtn');
  if (bb) bb.onclick = () => expOpenBudget(bva);

  // By P&L line: actual against budget.
  const lines = ['labour', 'occupancy', 'marketing', 'ga'];
  const lineL = k => FHPnl.LINES.find(l => l.k === k).label;
  const act = Object.fromEntries(lines.map(k => [k, 0])), bud = Object.fromEntries(lines.map(k => [k, 0]));
  bva.rows.forEach(r => { const k = FHPnl.lineOfCategory(r.category); act[k] += r.actual; bud[k] += r.budget || 0; });
  if (!bva.actual && !bva.budget) mk('c-exp-line', { __empty: true, __emptyText: 'No expenses for these dates.' });
  else mk('c-exp-line', {
    type: 'bar',
    data: { labels: lines.map(lineL), datasets: [
      { label: 'Actual', data: lines.map(k => act[k]), backgroundColor: Y, datalabels: { display: false } },
      { label: 'Budget', data: lines.map(k => bud[k]), backgroundColor: '#9aa3a7', datalabels: { display: false } }
    ] },
    options: baseOpts({ plugins: { legend: { display: true, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 10 } } }, tooltip: Object.assign({}, pbiTooltip, { callbacks: { label: c => `${c.dataset.label}: ${feAmt(c.raw)}` } }) },
      scales: { x: { ...gridless, ticks: { font: { size: 10 } } }, y: { beginAtZero: true, ticks: { callback: money, maxTicksLimit: 5 }, grid: { color: '#eee' } } } })
  });
  const cats = bva.rows.filter(r => r.actual > 0).map(r => ({ k: r.category, v: r.actual }));
  if (cats.length) donut('c-fe-exp', cats, { legend: 'right' }); else mk('c-fe-exp', { __empty: true, __emptyText: 'No expenses for these dates. Add them below, or set the monthly payroll under ⚙ Targets & payroll.' });
  const ch = charts['c-fe-exp'];
  if (ch) ch.options.onClick = (e, els) => { if (!els.length) return; const k = cats[els[0].index].k; setTimeout(() => { EXP.cat = EXP.cat === k ? null : k; render(); }, 0); };

  const sel = EXP.cat;
  const payLines = (!sel || sel === 'Salaries & Staff') ? f.payroll.map(p => ({ id: 'payroll-' + p.month + '-' + p.location, readOnly: true, date: p.month, location: p.location, category: 'Salaries & Staff', vendor: p.provision ? `Gratuity & leave earned (estimate, ${p.days} of ${p.dim} days)` : `Monthly payroll (${p.days} of ${p.dim} days, ${pc(p.share, 1)} of sales)`, amount: p.amount, note: p.provision ? 'HR: end-of-service gratuity and annual leave earned this month' : 'From Targets & payroll' })) : [];
  feSection('acct', 'expenses', f.exp.filter(x => !sel || x.category === sel).concat(payLines), [], { onRow: x => { EXP.cat = EXP.cat === x.category ? null : x.category; render(); }, rowTitle: 'Click to show only this category' });
}
// Each expense category's parts for the dates: Zoho accounts (estimates
// marked), typed vendors and the monthly payroll, biggest first.
function expCategoryParts(f) {
  const out = {};
  const add = (c, name, amt) => { if (!(amt > 0)) return; const m = out[c] = out[c] || {}; m[name] = (m[name] || 0) + amt; };
  (f.exp || []).forEach(x => add(x.category, x.vendor || x.account || x.note || '(no vendor)', +x.amount || 0));
  if (f.payrollTotal) add('Salaries & Staff', 'Monthly payroll (HR sheet / setting)', f.payrollTotal);
  return Object.fromEntries(Object.entries(out).map(([c, m]) => [c, Object.entries(m).map(([name, amt]) => ({ name, amt })).sort((a, b) => b.amt - a.amt)]));
}
// ⚙ Set budget: a monthly amount per expense category, saved for everyone
// with the other finance settings. Empty = use the baseline.
function expOpenBudget(bva) {
  openKpiModal('Monthly expense budget', 'Saved for everyone. Leave a category empty to compare it with its baseline (median of its last 3 whole months).');
  const body = $('#kpiModalBody');
  const cur = (FE.settings && FE.settings.budget) || {};
  const base = Object.fromEntries(bva.rows.map(r => [r.category, r.basis === 'baseline' ? r.monthly : null]));
  body.innerHTML = `<form class="fe-form" id="exBudForm" novalidate><table class="fe-table"><thead><tr><th>Category</th><th class="num">Monthly budget (AED, ex-VAT)</th><th class="num muted">Baseline</th></tr></thead><tbody>${
    FHEntries.EXPENSE_CATS.map(c => `<tr><td>${esc(c)}</td><td class="num"><input type="number" min="0" step="1" name="${esc(c)}" value="${cur[c] != null ? cur[c] : ''}" placeholder="${base[c] != null ? Math.round(base[c]) : ''}" style="width:130px;text-align:right"></td><td class="num muted">${base[c] != null ? feAmt(base[c]) : '–'}</td></tr>`).join('')
  }</tbody></table><div class="fe-form-actions"><button type="submit" class="btn-yellow" id="exBudSave">Save budget</button> <span class="fe-msg" id="exBudMsg"></span></div></form>`;
  $('#exBudForm', body).onsubmit = async e => {
    e.preventDefault();
    const budget = {};
    $$('input', body).forEach(inp => { if (inp.value !== '') budget[inp.name] = +inp.value; });
    const st = Object.assign({}, FE.settings, { budget });
    delete st.payrollActual; delete st.payrollActualAt; delete st.refsAt;
    const msg = $('#exBudMsg', body);
    $('#exBudSave', body).disabled = true; msg.className = 'fe-msg'; msg.textContent = 'Saving…';
    try {
      const r = await pinFetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings: st }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || 'HTTP ' + r.status);
      FE.settings = Object.assign({}, FE.settings, j.settings);
      $('#kpiModal').hidden = true;
      render();
    } catch (er) { $('#exBudSave', body).disabled = false; msg.className = 'fe-msg fe-bad'; msg.textContent = 'Not saved: ' + er.message; }
  };
}

// The Grubtech vs aggregators sheet (api/entries.js ?sheet=1 refreshes it from Google
// at most every 10 minutes; this page asks again every 5 minutes).
let feSheetReq = null;
function feLoadSheet(force) {
  const K = FE.sheet || (FE.sheet = { doc: null, at: 0 });
  if (feSheetReq || (!force && K.at && Date.now() - K.at < 5 * 60 * 1000)) return;
  feSheetReq = pinFetch('/api/entries?sheet=1' + (force ? '&force=1' : ''), { cache: 'no-store' }).then(r => r.json())
    .then(j => { K.doc = j; K.at = Date.now(); })
    .catch(e => { K.doc = { error: e.message }; K.at = Date.now(); })
    .finally(() => { feSheetReq = null; if (S.page === 'acctsales') render(); });
}
function feSheetHtml() {
  const K = FE.sheet;
  if (!K || !K.doc) return '<p class="muted small">Loading the sheet…</p>';
  const d = K.doc;
  const f = v => (v == null || v === '' ? '–' : typeof v === 'number' ? (+v).toLocaleString('en', { maximumFractionDigits: 2 }) : esc(v));
  const pct = v => (typeof v === 'number' ? (+v).toFixed(1) + '%' : v == null ? '–' : esc(v));
  const note = d.error ? `<span class="fe-bad">${d.stale ? 'Showing the last saved copy: ' : ''}${esc(d.error)}</span>` : '';
  const head = `<p class="small muted" style="margin:0 0 6px">${note}${note ? ' · ' : ''}Sheet prepared ${esc(d.prepared || '–')}${d.fetchedAt ? ` · saved ${esc(new Date(d.fetchedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dubai' }))} (Dubai)` : ''}</p>`;
  const sales = d.sales_and_payouts || [], bank = d.bank_vs_statements || [];
  if (!sales.length && !bank.length) return head;
  const cols = ['Aggregator', 'Payout cycle', 'Grubtech orders', 'Grubtech gross sales', 'Grubtech earnings (after discount)', 'Payout % used', 'Est. payout on sales', 'Received so far for those sales', 'Est. still to come', 'Next payout (est.)'];
  const key = ['Aggregator', 'Payout cycle', 'Grubtech orders', 'Grubtech gross sales', 'Grubtech earnings (after discount)', 'Payout % used', 'Est. payout on 1-9 Dec sales', 'Received so far for Dec sales', 'Est. still to come', 'Next payout (est.)'];
  const t1 = `<div class="tbl-wrap"><table class="fe-table"><thead><tr>${cols.map((c, i) => `<th${i > 1 && i < 9 ? ' class="num"' : ''}>${esc(c)}</th>`).join('')}</tr></thead><tbody>${sales.map(r => `<tr>${key.map((k, i) => `<td${i > 1 && i < 9 ? ' class="num"' : ''}>${i === 5 ? pct(r[k]) : f(r[k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const bcols = ['Aggregator', 'Bank credits', 'Received in bank', 'Checked against a statement', 'Statement amount', 'Difference', 'Not checkable (no statement)'];
  const bkey = ['Aggregator', 'Bank credits', 'Received in bank', 'Of which checked against a statement', 'Statement amount', 'Difference', 'Not checkable (no statement)'];
  const t2 = `<div class="tbl-wrap" style="margin-top:8px"><table class="fe-table"><thead><tr>${bcols.map((c, i) => `<th${i > 0 ? ' class="num"' : ''}>${esc(c)}</th>`).join('')}</tr></thead><tbody>${bank.map(r => `<tr>${bkey.map((k, i) => `<td${i > 0 ? ' class="num"' : ''}>${f(r[k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  return head + t1 + t2;
}
function renderAcctSales() {
  const ready = feEnsure(['acct', 'proc']);
  feStatus('acctsales', ['acct'], ready);
  feChips('acctsales');
  {
    const [a, b] = feRange();
    feTabs('acct', { recon: feRows('acct', 'recon', { from: a, to: b }).length, float: feRows('acct', 'float', { from: a, to: b }).length, payouts: feRows('acct', 'payouts', {}).filter(p => p.periodTo >= a && p.periodTo <= b).length });
  }
  const sel = FE.sel.acctsales;
  // Tiles follow the selection (f); charts and tables use the whole range
  // (fAll) so another day or category can still be picked.
  const f = acctFigures();
  const fAll = Object.keys(sel).length ? acctFigures(null, { sel: false }) : f;
  f.kitchenList = feKitchens();
  const r = f.recon;
  const noTender = 'Not split by tender: clear the Tender selection to see it.';
  const topCat = Object.entries(f.byCat).sort((a, b) => b[1] - a[1])[0];
  const sign = v => (v > 0 ? '+' : '') + money(v);
  kpis('kpi-acctsales', [
    ['Recon Variance', r.lines.length ? sign(r.variance) : '–', false, () => feDrillRecon(r.lines.filter(l => !l.undeclared && Math.abs(l.variance) >= 0.01), 'Reconciliation differences', `Declared − system for every line that does not match (absolute total ${money(r.absVariance)}).`), false, `Declared − system over the ${r.lines.length - r.undeclared} declared day/branch/tender lines (customer-paid, VAT-inclusive). Negative = short, positive = excess. Sales never declared are under Not Declared.`, 'drill'],
    ['Not Declared', r.undeclared ? money(r.undeclaredAmount) : '–', false, () => feDrillRecon(r.lines.filter(l => l.undeclared), 'Sales not declared', 'System sales with no declared line for that day, branch and tender. Declare them or confirm they were not taken.'), false, `Sales in the system with no declared line (${r.undeclared} day/branch/tender). Not counted in Recon Variance.`, 'drill'],
    ['Cash Short/Excess', r.cashVariance == null ? '–' : sign(r.cashVariance), false, () => feDrillRecon(r.lines.filter(l => l.tender === 'Cash' && !l.undeclared), 'Cash: declared vs system', 'Every cash line, biggest difference first.'), false, 'Cash declared − cash orders in the system (own channels, payment CASH), on the days cash was declared. Click for each day.', 'drill'],
    ['Till Count Variance', r.tillVariance == null ? '–' : sign(r.tillVariance), false, () => feDrillTills(r.tills), false, `Counted till − (opening float + cash sales), for the ${r.tills.length - r.tillsNotCounted} till day${r.tills.length - r.tillsNotCounted === 1 ? '' : 's'} with a count. ${r.tillsNotCounted ? r.tillsNotCounted + ' day' + (r.tillsNotCounted === 1 ? '' : 's') + ' with a float but no count yet.' : ''}`, 'drill'],
    ['Days Reconciled', f.branchDays ? `${r.daysReconciled} / ${f.branchDays}` : '–', false, () => feDrillUnreconciled(f), false, `Branch-days with at least one declared line (typed, or daily sales booked in Zoho${FHEntries.zohoReconLastDay(FE.zoho.payouts) ? ` up to ${shortDay(FHEntries.zohoReconLastDay(FE.zoho.payouts))}` : ''}), out of branch-days that traded in the range. Click for the days still missing.`, 'drill'],
    ['Aggregator Outstanding', f.recv.expected ? money(f.recv.outstanding) : f.recv.dueUnrecorded ? `${money(f.recv.dueUnrecorded)} <small class="kv-note">due, not recorded</small>` : '–', false, () => feDrillReceivables(f, false), false, `Expected aggregator payouts for sales in the range (customer-paid − platform costs − VAT on fees where the platform charges it) minus payouts received. Where a bank settlement covers the sales, the cost is what the platform actually kept, so a paid run shows nothing outstanding; later sales use each platform's last three runs.${f.recv.untracked ? ` ${money(f.recv.untracked)} of expected payouts are for sales after the last payout recorded for that channel${f.recv.trackedTo ? ` (latest ${shortDay(f.recv.trackedTo)})` : ''}, so whether they were paid is not known; ${money(f.recv.dueUnrecorded)} of them are past their contract payout date ("due, not recorded").` : ''} Click for each payout period.`, 'drill'],
    ['Next Aggregator Payout', f.recv.nextDue ? `${money(f.recv.nextDue.amount)} <small class="kv-note">${shortDay(f.recv.nextDue.date)}</small>` : '–', false, () => feDrillReceivables(f, false), false, 'The next payout date under the contracts (Deliveroo weekly, paid within 2 business days of each Sunday; Careem weekly; Noon fortnightly; Talabat and Keeta weekly, assumed) and the expected amount for the range\'s sales it covers. Click for each payout period.', 'drill'],
    (() => { const d = feDso(f); return ['Days Sales Outstanding', d.days == null ? '–' : `${d.days.toFixed(1)} days`, false, () => feDrillReceivables(f, false), false, FHMetrics.tip('Days Sales Outstanding') + (d.days == null ? ' No aggregator sales in the range.' : ` ${money(d.balance)} still to come (outstanding, due not recorded and not yet due) ÷ ${money(d.perDay)} of expected payouts a day over ${d.daysN} days. Contract payout cycles are weekly or fortnightly, so about 7–21 days is normal.`), 'drill']; })(),
    ['Collection %', f.recv.collection == null ? '–' : pc(f.recv.collection, 1), false, feScroll('fe-recv'), false, 'Payouts received ÷ expected payouts for the range, for sales up to each channel\'s last recorded payout. "–" when no payout is recorded for the range\'s sales.', 'nav'],
    ['Overdue Payouts', f.recv.expected ? money(f.recv.overdue) : '–', false, () => feDrillReceivables(f, true), false, `Recorded sales more than ${FHEntries.PAYOUT_GRACE_DAYS} days past their contract payout date that no payout has reached. Sales after the last recorded payout are "due, not recorded", never overdue. Click for each payout period.`, 'drill'],
    ['Operating Profit', f.opProfit == null ? '–' : money(f.opProfit) + (f.cg.estimated || f.estExp ? ' <small class="kv-note">est.</small>' : ''), false, () => feDrillProfit(f.partial ? fAll : f), false, f.partial ? `Profit needs every cost, so it is not shown for one ${f.sel.tender ? 'tender' : 'expense category'}. Clear the selection to see it.` : `Net Sales ${money(f.net)} − aggregator costs ${money(f.commission)} (commission, Keeta subsidy, Careem marketing, fixed fees) − cost of goods ${money(f.goods)} (Procurement page, ${f.cg.basis} basis${f.cg.estimated ? `; ${money(f.cg.estimated)} estimated at ${pc(FE.settings.foodCostTarget, 0)} of sales where no purchases are entered` : ''}) − expenses ${money(f.expTotal)} (payroll included${f.estExp ? `; ${money(f.estExp)} of it estimated: regular monthly costs Zoho has not booked for the month, at the median of their last 3 bookings` : ''}).${(() => { const hq = sum(f.exp.filter(x => x.location === 'Group'), x => x.amount || 0); return hq && S.f.location === 'All' ? ` The MC | JD figures below leave out head-office (Group) costs of ${money(hq)}, which count only in the company total, so they do not add up to it.` : ''; })()} Click for the breakdown.`, 'drill'],
    ...(() => {
      const h = !f.partial && pcAll(S.f.location) ? fbHeadline(f.from, f.to) : null;
      const wm = h && h.months, o = h && h.m;
      return o ? [['Management Accounts', money(o.ebitda) + fbHeadBadge(h), false, () => { fbScrollMgmt(); }, false, `${h.flash ? `EBITDA on the management accounts' basis for ${fbMonthsLabel(wm)}${fbFlashWhy(h)} Net result after depreciation ${money(o.net)}.` : `EBITDA in the management accounts for ${fbMonthsLabel(wm)} (official; net result after depreciation ${money(o.net)}).`} Operating Profit here is the dashboard's own build-up: ${money(f.opProfit)}, a gap of ${money(o.ebitda - f.opProfit)}. Click for the line-by-line reconciliation on Profit & Loss.`, 'nav']] : [];
    })(),
    ['Net Sales', money(f.net), false, null, false, f.sel.tender ? `Net Sales (ex-VAT) of ${f.sel.tender} orders.` : 'Net Sales (ex-VAT) from orders, whole kitchen, all brands and channels.'],
    ...zohoCashTiles()
  ]);
  renderZohoOwedPanels();

  // Declared vs system by day; click a day to narrow the tables to it.
  const byDay = {};
  fAll.recon.lines.forEach(l => { const d = byDay[l.date] || (byDay[l.date] = { d: 0, s: 0 }); d.d += l.declared; d.s += l.system; });
  const days = Object.keys(byDay).sort();
  const zLast = FHEntries.zohoReconLastDay(FE.zoho.payouts);
  if (!days.length) mk('c-fe-recon', { __empty: true, __emptyText: `Nothing declared for ${shortDay(f.from)} – ${shortDay(f.to)}${zLast && f.from > zLast ? `: Zoho has daily sales booked only up to ${shortDay(zLast)}` : ''}. Add the day's cash, card and aggregator figures under Entries → Reconciliation.` });
  else mk('c-fe-recon', {
    type: 'bar',
    data: { labels: days.map(shortDay), datasets: [
      { label: 'Declared', data: days.map(d => byDay[d].d), backgroundColor: Y, datalabels: { display: false } },
      { label: 'System', data: days.map(d => byDay[d].s), backgroundColor: K, datalabels: { display: false } }
    ] },
    options: baseOpts({
      plugins: { legend: { display: true, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 10 } } },
        tooltip: Object.assign({}, pbiTooltip, { callbacks: { label: c => `${c.dataset.label}: ${feAmt(c.raw)}`, footer: items => { const d = days[items[0].dataIndex]; return 'Variance: ' + feAmt(byDay[d].d - byDay[d].s) + '\nClick to show this day only'; } } }) },
      // Anywhere in a day's column hovers and clicks that day.
      interaction: { mode: 'index', intersect: false },
      scales: { x: { ...gridless, ticks: { font: { size: 10 }, maxRotation: 0, autoSkip: true } }, y: { beginAtZero: true, ticks: { callback: money, maxTicksLimit: 5 }, grid: { color: '#eee' } } }
    })
  });
  feClickChart('c-fe-recon', days, 'acctsales', 'day');

  // Receivables by aggregator; click a row to narrow recon and payouts to it.
  const rt = $('#fe-recv');
  if (rt) {
    const ch = fAll.recv.channels;
    const ut = fAll.recv.untracked > 0;
    const chk = FHEntries.receivableCheck(fAll.recv);
    const chkText = chk.ok
      ? `The channel totals equal the sum of their payout periods below (expected ${feAmt(chk.expected)}, received ${feAmt(chk.received)}).`
      : `<span class="fe-warn">Does not agree with the payout periods below: expected differs by ${feAmt(chk.diffExpected)}, received by ${feAmt(chk.diffReceived)}. Check before using these figures.</span>`;
    const recvCaption = `<caption class="fe-cap small muted">One row per aggregator for the sales in the range. ${chkText}</caption>`;
    const T = FHCommission.PAYOUT_TERMS;
    const nd = n => (n ? `${shortDay(n.date)} · ${feAmt(n.amount)}` : '–');
    const amt = (v, cls) => `<td class="num${v > 0.5 && cls ? ' ' + cls : ''}">${v > 0.005 ? feAmt(v) : '–'}</td>`;
    rt.innerHTML = `${recvCaption}<thead><tr><th>Aggregator</th><th>Payout cycle</th><th class="num" title="Customer-paid − platform costs (bank-settled where known) − VAT on fees (Careem, Deliveroo, Noon) for every aggregator sale in the range">Expected payout</th><th class="num" title="Payouts recorded (bank settlements from the Finance workbooks, Zoho transfers or typed) against these sales">Received</th><th class="num" title="Expected − received, for sales up to the last recorded payout">Outstanding</th><th class="num" title="Past the contract payout date, but no payout is recorded: the payout may simply not be booked yet">Due, not recorded</th><th class="num" title="The contract payout date has not come yet">Not yet due</th><th title="The next contract payout date and the expected amount">Next payout</th><th class="num" title="Recorded sales more than ${FHEntries.PAYOUT_GRACE_DAYS} days past their contract payout date that no payout reached">Overdue</th><th>Payouts recorded to</th></tr></thead><tbody>${
      ch.length ? ch.map(c => { const t = T[c.channel]; return `<tr class="fe-click${sel.tender === c.channel ? ' fe-on' : ''}" data-k="${esc(c.channel)}" title="Show only ${esc(c.channel)} in the tables below"><td>${esc(c.channel)}</td><td class="small" title="${esc(t ? t.basis : '')}">${t ? esc(t.label) : '–'}</td><td class="num">${feAmt(c.expectedAll)}</td><td class="num"${c.extra > 0.5 ? ` title="Payouts so far are ${feAmt(c.extra)} more than every expected payout up to them (the commission estimate is a little high, or a statement adjustment). Not set against these sales."` : ''}>${c.received > 0.005 ? feAmt(c.received) : '–'}${c.extra > 0.5 ? ` <span class="muted small">+${feAmt(c.extra)} extra</span>` : ''}</td>${amt(c.outstanding, 'fe-warn')}${amt(c.dueUnrecorded, 'fe-warn')}${amt(c.notYetDue)}<td>${nd(c.nextDue)}</td>${amt(c.overdue, 'fe-bad')}<td class="small">${c.trackedTo ? shortDay(c.trackedTo) : '<span class="muted">none recorded</span>'}</td></tr>`; }).join('')
        + `<tr class="fe-total"><td>Total</td><td></td><td class="num">${feAmt(fAll.recv.expectedAll)}</td><td class="num">${fAll.recv.received > 0.005 ? feAmt(fAll.recv.received) : '–'}</td>${amt(fAll.recv.outstanding)}${amt(fAll.recv.dueUnrecorded)}${amt(fAll.recv.notYetDue)}<td>${nd(fAll.recv.nextDue)}</td>${amt(fAll.recv.overdue)}<td></td></tr>`
        : '<tr><td colspan="10" class="fe-empty">No aggregator sales in this range.</td></tr>'
    }<tr><td colspan="10" class="small muted fe-recv-note">Payout dates follow the contracts: Deliveroo weekly (Mon–Sun), paid within 2 business days; Careem weekly; Noon fortnightly; Keeta for 1–7, 8–14, 15–21 and 22–month end, paid within 4 business days (General Terms). Talabat (not in its LOA) pays twice a week, Sat–Mon and Tue–Fri runs about 3 days later, as its payment emails show; its notices and noon's payment advices from the company mailbox continue the bank settlements (badge Email). Received counts payouts recorded in Zoho or typed under Entries → Aggregator payouts${ut ? `; Zoho's bookkeeping of aggregator transfers stopped on 7 Oct and Jaddaf's payouts were never booked, so later sales past their payout date show as "Due, not recorded" (not Overdue) until the payouts are booked or typed` : ''}. Expected payouts are estimates: statements also carry refunds and adjustments.</td></tr></tbody>`;
    $$('tr.fe-click', rt).forEach(tr => { tr.onclick = () => feSelect('acctsales', 'tender', tr.dataset.k); });
  }

  // Each contract payout period: what was received against its sales and what
  // is still to come, with the payout due date (FHEntries.receivables periods).
  feLoadSheet(false);
  $('#fe-sheet') && ($('#fe-sheet').innerHTML = feSheetHtml());
  const pt = $('#fe-periods');
  if (pt) {
    const T = FHCommission.PAYOUT_TERMS;
    const fa = v => (Math.abs(v) > 0.005 ? feAmt(v) : '–');
    const P = fAll.recv.periods || [];
    const tot = k => P.reduce((a, r) => a + (r[k] || 0), 0);
    const cls = { 'Overdue': 'fe-bad', 'Due, not recorded': 'fe-bad', 'Received': 'fe-good' };
    const rows = P.map(r => `<tr><td><b>${esc(r.channel)}</b></td><td>${esc(r.location)}</td><td>${shortDay(r.from)} – ${shortDay(r.to)}</td><td>${esc(T[r.channel] ? T[r.channel].label : '')}</td><td>${r.dueOn ? shortDay(r.dueOn) + (r.judged === false ? ' <span class="small">(expected)</span>' : '') : ''}</td><td class="num">${r.orders}</td><td class="num">${fa(r.expected)}</td><td class="num">${fa(r.received)}</td><td class="num">${fa(r.remaining)}</td><td class="num">${fa(r.untracked)}</td><td class="${cls[r.status] || ''}">${esc(r.status)}</td></tr>`).join('');
    const total = P.length ? `<tr class="fe-total"><td colspan="5"><b>Total</b></td><td class="num">${tot('orders')}</td><td class="num">${fa(tot('expected'))}</td><td class="num">${fa(tot('received'))}</td><td class="num">${fa(tot('remaining'))}</td><td class="num">${fa(tot('untracked'))}</td><td></td></tr>` : '';
    const pChk = FHEntries.receivableCheck(fAll.recv);
    const pCaption = `<caption class="fe-cap small muted">One row per contract payout period. Expected here plus Not tracked equals the channel table's Expected payout, and Received equals its Received. ${pChk.ok ? 'They agree.' : `<span class="fe-warn">They do not agree (expected differs by ${feAmt(pChk.diffExpected)}, received by ${feAmt(pChk.diffReceived)}).</span>`}</caption>`;
    pt.innerHTML = `${pCaption}<thead><tr><th>Aggregator</th><th>Branch</th><th>Sales period</th><th>Payout cycle</th><th>Payout due</th><th class="num">Orders</th><th class="num">Expected</th><th class="num">Received</th><th class="num">Still to come</th><th class="num">Not tracked</th><th>Status</th></tr></thead><tbody>${rows || '<tr><td colspan="11" class="muted small">No aggregator sales in the range.</td></tr>'}${total}</tbody>`;
  }
  feRenderSettlements(fAll);
  kitchenCompareTable('kc-acctsales', 'acctsales');

  // Saved rows, narrowed by the selection, with the system figure beside each
  // declared line; clicking a line lists its orders.
  const lineOf = new Map(fAll.recon.lines.map(l => [`${l.date}|${l.location}|${l.tender}`, l]));
  const reconRows = fAll.reconRows.filter(x => (!sel.day || x.date === sel.day) && (!sel.tender || x.tender === sel.tender));
  feSection('acct', 'recon', reconRows, [
    { label: 'System', val: x => { const l = lineOf.get(`${x.date}|${x.location}|${x.tender}`); return l ? feAmt(l.system) : ''; } },
    { label: 'Variance', val: x => { const l = lineOf.get(`${x.date}|${x.location}|${x.tender}`); return l ? feVar(l.variance) : ''; } },
    { label: 'Check', val: x => { const l = lineOf.get(`${x.date}|${x.location}|${x.tender}`); return l && l.duplicate ? 'Declared twice' : ''; } }
  ], { onRow: x => feDrillOrders(x.date, x.location, x.tender), rowTitle: 'Click to see the orders behind the system figure' });
  // Till float per day and branch: expected till against the count.
  const tillOf = new Map(fAll.recon.tills.map(t => [`${t.date}|${t.location}`, t]));
  const floatRowsShown = fAll.floatRows.filter(x => (!sel.day || x.date === sel.day));
  feSection('acct', 'float', floatRowsShown, [
    { label: 'Cash sales', val: x => { const t = tillOf.get(`${x.date}|${x.location}`); return t ? feAmt(t.cashSales) : ''; } },
    { label: 'Expected till', val: x => { const t = tillOf.get(`${x.date}|${x.location}`); return t ? feAmt(t.expected) : ''; } },
    { label: 'Till check', val: x => { const t = tillOf.get(`${x.date}|${x.location}`); return t ? (t.variance == null ? 'No count' : feVar(t.variance)) : ''; } }
  ], { rowTitle: 'Till float: opening float and the count at close' });
  feRenderRefunds(fAll.recon.cancelled, fAll.recon.cancelledTotal);
  const payRows = feRows('acct', 'payouts', { loc: S.f.location }).filter(p => p.periodTo >= fAll.from && p.periodTo <= fAll.to && (!sel.tender || p.channel === sel.tender) && (!sel.day || (sel.day >= p.periodFrom && sel.day <= p.periodTo)));
  const expectedFor = p => sum(S.orders.filter(o => !o.cancelled && o.channel === p.channel && o.location === p.location && dkey(o.receivedAt) >= p.periodFrom && dkey(o.receivedAt) <= p.periodTo), o => FHEntries.expectedPayout(o, feCostFor));
  // One tab per aggregator inside Aggregator payouts (user, 5 Dec 2026):
  // All, then each channel with its payouts in the range, plus that
  // channel's receivables (contract payout terms) above its table.
  const chans = FHEntries.AGGREGATORS;
  if (FE.payCh && !chans.includes(FE.payCh)) FE.payCh = null;
  const payShown = FE.payCh ? payRows.filter(p => p.channel === FE.payCh) : payRows;
  feSection('acct', 'payouts', payShown, [
    { label: 'Expected', val: p => feAmt(expectedFor(p)) },
    { label: 'Difference', val: p => feVar(p.received - expectedFor(p)) }
  ], { onRow: p => feSelect('acctsales', 'tender', p.channel), rowTitle: 'Click to show only this aggregator' });
  const psec = $('#fe-sec-acct-payouts');
  if (psec) {
    const n = ch => payRows.filter(p => p.channel === ch).length;
    const bar = document.createElement('div');
    bar.className = 'fe-subtabs';
    bar.setAttribute('role', 'tablist');
    bar.setAttribute('aria-label', 'Aggregator');
    bar.innerHTML = [null].concat(chans).map(ch => `<button type="button" class="fe-subtab${(FE.payCh || null) === ch ? ' on' : ''}" role="tab" aria-selected="${(FE.payCh || null) === ch}" data-ch="${esc(ch || '')}">${esc(ch || 'All')} <span class="fe-tab-n">${cnt(ch ? n(ch) : payRows.length)}</span></button>`).join('');
    psec.prepend(bar);
    if (FE.payCh) {
      const c = (fAll.recv.channels || []).find(x => x.channel === FE.payCh);
      const t = FHCommission.PAYOUT_TERMS && FHCommission.PAYOUT_TERMS[FE.payCh];
      const box = document.createElement('div');
      box.className = 'fe-ch-sum small';
      box.innerHTML = `<b>${esc(FE.payCh)}</b>${t ? ` · ${esc(t.label)}` : ''}${t && t.basis ? ` <span class="small">(${t.contracted === false ? 'not in the contract; ' : 'contract: '}${esc(t.basis)})</span>` : ''} · ${hrDate(fAll.from)} – ${hrDate(fAll.to)}: ` + (c ? [
        `expected payout ${money(c.expectedAll)}`, `received ${money(sum(payShown, p => p.received || 0))}`,
        c.outstanding ? `outstanding ${money(c.outstanding)}` : '', c.dueUnrecorded ? `<span class="fe-warn">due, not recorded ${money(c.dueUnrecorded)}</span>` : '',
        c.notYetDue ? `not yet due ${money(c.notYetDue)}` : '', c.nextDue ? `next payout ${shortDay(c.nextDue.date)} · ${money(c.nextDue.amount)}` : '',
        c.overdue ? `<span class="fe-bad">overdue ${money(c.overdue)}</span>` : ''
      ].filter(Boolean).join(' · ') : 'no sales on this channel in the range.');
      bar.after(box);
    }
    $$('.fe-subtab', bar).forEach(b => { b.onclick = () => { FE.payCh = b.dataset.ch || null; render(); }; });
  }
}

// ---------- upload purchases to Procurement & Sales ----------
async function feUploadPurchases(file) {
  const msg = t => { const m = $('#fe-status-procsales'); if (m) m.innerHTML = t; };
  try {
    msg(`Reading ${esc(file.name)}…`);
    // Read like the entry form's uploader: Excel day numbers as numbers and
    // CSV text through FHEntries.parseTable, so dd/mm/yyyy stays day first.
    // (With cellDates every Excel date arrived as a Date that parseDate
    // refused, a CSV "05/12/2026" became 12 May, and the post had no month,
    // so this button never saved a row.)
    let sheets;
    if (/\.xlsx?$/i.test(file.name)) {
      if (typeof XLSX === 'undefined') throw new Error('The spreadsheet reader has not loaded; reload the page');
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      sheets = wb.SheetNames.map(n => ({ name: n, rows: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, blankrows: false, defval: '' }) }));
    } else {
      sheets = [{ name: file.name, rows: FHEntries.parseTable(await file.text()) }];
    }
    // Find the sheet with a Date, Supplier, Item, Qty, Unit, Unit cost header row
    let best = null, lastErr = '';
    for (const s of sheets) {
      const r = FHEntries.rowsFromTable('proc', 'purchases', s.rows);
      if (r.error) { lastErr = r.error; continue; }
      if (!best || r.items.length > best.items.length) best = r;
    }
    if (!best) throw new Error(lastErr || 'No sheet with Date, Supplier, Item, Qty, Unit, Unit cost columns');
    const valid = best.items.filter(x => x.row && !x.error);
    const invalid = best.items.filter(x => x.error);
    if (!valid.length) throw new Error('No valid purchase rows found' + (invalid[0] ? `: ${invalid[0].error}` : ''));
    // One post per month (a row belongs to the month of its date), at most
    // MAX_POST_ROWS each, as the API takes one section of one month.
    const byMonth = {};
    valid.forEach(x => { const m = FHEntries.monthOf('proc', 'purchases', x.row); (byMonth[m] = byMonth[m] || []).push(x.row); });
    let done = 0;
    for (const [m, list] of Object.entries(byMonth).sort()) {
      for (let i = 0; i < list.length; i += FHEntries.MAX_POST_ROWS) {
        const part = list.slice(i, i + FHEntries.MAX_POST_ROWS);
        msg(`Saving ${cnt(done + part.length)} of ${cnt(valid.length)}…`);
        await fePost({ book: 'proc', section: 'purchases', month: m, op: 'upsert', rows: part });
        done += part.length;
      }
    }
    msg(`<span class="fe-ok">✓ Uploaded ${cnt(done)} purchase rows from ${esc(file.name)} into ${Object.keys(byMonth).length} month${Object.keys(byMonth).length === 1 ? '' : 's'}${invalid.length ? ` · ${cnt(invalid.length)} skipped` : ''}</span>`);
    setTimeout(() => { render(); }, 800);
  } catch (e) { msg(`<span class="fe-bad">${esc(e.message)}</span>`); }
}

// ---------- Procurement officer's KPI board (#procsales) ----------
// Seven groups an officer works through: cost of goods, spend, suppliers,
// prices & compliance, purchase orders (today), payables (today), stock.
// Range figures compare with the previous period of the same length
// (feProcPrev, computed once its months are loaded); each figure shows the
// Motor City | Jaddaf split under Branch = All. A tile with a `go` opens
// the drill-down or tab behind it.
function feOpenTab(s) {
  if (FE_SEC_PAGE[s]) return () => { if (s === 'pos') FE.posView = 'po'; if (S.page !== FE_SEC_PAGE[s]) show(FE_SEC_PAGE[s]); else if (s === 'pos') render(); setTimeout(feScroll('fe-sec-proc-' + s), 350); };
  return () => { if (S.page !== 'procsales') show('procsales'); FE.tab.proc = s; feShowTab('proc'); setTimeout(feScroll('fe-entries-proc'), 350); };
}
let feProcPrevCache = { key: '', f: null };
const feProcPrevAsked = new Set();
// The period before, of the same length, under the same selection: a clicked
// day compares with the day before, a supplier with that supplier (the board
// used to set a narrowed period against the whole previous range).
function feProcPrev(from, to, kitchen, sel) {
  const { day, ...narrow } = sel || {};
  if (day) from = to = day;
  const days = feDayCount(from, to);
  const pTo = addDays(from, -1), pFrom = addDays(from, -days);
  const ms = FHEntries.monthsBetween(FHEntries.addMonths(pFrom.slice(0, 7), -1), pTo.slice(0, 7));
  // Request each month once; only a load that really finished redraws (a
  // redraw on every draw while nothing was left to load froze the page).
  const docMissing = ms.filter(m => !(m in FE.docs.proc));
  if (docMissing.some(m => !FE.pending.has('proc' + m)) && Date.now() - FE.failedAt > 30000) feFetch('proc', docMissing).then(() => { if (PROC_PAGES.includes(S.page)) render(); }, () => {});
  const zFresh = ms.filter(m => !(m in FE.zoho.proc) && !feProcPrevAsked.has(m));
  if (zFresh.length) { zFresh.forEach(m => feProcPrevAsked.add(m)); feLoadZoho(zFresh); } // redraws itself when done
  const zReady = ms.every(m => m in FE.zoho.proc || (feProcPrevAsked.has(m) && !FE.zoho.pending.has(m)));
  if (docMissing.length || !zReady) return { from: pFrom, to: pTo, f: null };
  const key = [FE.ver, pFrom, pTo, JSON.stringify(kitchen), JSON.stringify(narrow), Object.keys(FE.docs.proc).length, Object.keys(FE.zoho.proc).length, S.orders.length].join('|');
  if (feProcPrevCache.key !== key) feProcPrevCache = { key, f: procFigures(kitchen, { sel: Object.keys(narrow).length ? narrow : false, range: [pFrom, pTo] }) };
  return { from: pFrom, to: pTo, f: feProcPrevCache.f };
}
// Distinct bills (supplier + invoice) behind purchase lines.
const feBillCount = rows => new Set(rows.map(p => `${p.supplier}|${p.invoiceNo || p.billId || p.date}`)).size;
function feProcBoardData(f, prev) {
  const cg = f.cg, [from, to] = [f.from, f.to], today = dkey(Date.now());
  const ks = feKitchens();
  const split = S.f.location === 'All' ? ks.map(k => ({ k, f: procFigures(k) })) : null;
  const pf = prev.f;
  const bills = feBillCount(cg.purchases);
  // Suppliers: concentration, new suppliers, single-source items (need every month loaded).
  // Active = net spend above zero (a supplier with only a credit in the
  // dates is not active); shares over that same positive spend.
  const sup = f.suppliers.filter(s => s.v > 0.005), supTotal = sup.reduce((a, s) => a + s.v, 0);
  const top = sup[0] || null, top5 = sup.slice(0, 5).reduce((a, s) => a + s.v, 0);
  const allReady = feAllProcReady();
  let newSup = null, single = null;
  if (allReady) {
    const first = {};
    feRows('proc', 'purchases', { loc: S.f.location }).forEach(p => { const k = FHEntries.supplierKey(p.supplier || '') || p.supplier; if (!first[k] || p.date < first[k]) first[k] = p.date; });
    newSup = sup.filter(s => first[FHEntries.supplierKey(s.k || '') || s.k] >= from).map(s => s.k);
    const cat = feItemCatalog();
    const inRange = cat.items.filter(it => it.units.some(u => u.qtyRange > 0) && !it.generic);
    const one = inRange.filter(it => it.supplierCount === 1);
    const spendOf = it => it.units.reduce((a, u) => a + (u.spendRange || 0), 0);
    single = { n: one.length, of: inRange.length, spend: one.reduce((a, it) => a + spendOf(it), 0), all: inRange.reduce((a, it) => a + spendOf(it), 0) };
  }
  // Prices: rises in the range and what they cost (lines bought above the earlier price).
  const nk = s => String(s == null ? '' : s).toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); // FHEntries' priceChanges key
  const riseBy = new Map(f.rises.map(r => [`${nk(r.supplier)}|${nk(r.item)}|${nk(r.unit)}`, r]));
  let inflation = 0;
  cg.purchases.forEach(p => { const r = riseBy.get(`${nk(p.supplier)}|${nk(p.item)}|${nk(p.unit)}`); if (r && p.unitCost > r.prevCost) inflation += (p.unitCost - r.prevCost) * p.qty; });
  const biggest = f.rises.slice().sort((a, b) => b.change - a.change)[0] || null;
  const pcx = fePriceCheck(null, f.sel);
  // Coverage base: food and packaging lines actually bought (no credits, no
  // cleaning), like the lines the price list can check.
  const pcBase = sum(cg.purchases.filter(p => p.unitCost > 0 && p.qty > 0 && !p.credit && !/clean/i.test(p.category || '')), p => cg.lineTotal(p));
  // Purchase orders and payables are as of today, whatever the dates.
  const pos = feOpenPos(), live = pos.filter(p => !p.draft);
  // Late: past its delivery date with lines neither received nor billed.
  const late = live.filter(p => p.deliveryDate && p.deliveryDate < today && p.undelivered > 0);
  const oldest = live.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)))[0] || null;
  const pay = fePayables();
  const perDayInclVat = cg.total * 1.05 / f.days;
  // Stock counts: latest per branch.
  feLoadInv();
  const invIx = (FE.inv.index && FE.inv.index.months) || {};
  const lastCount = ks.map(k => { const m = Object.keys(invIx).filter(x => invIx[x][k]).sort().pop(); return { k, m, c: m ? invIx[m][k] : null }; });
  // Like-for-like price inflation against the previous period of the same length.
  const infl = pf ? FHEntries.priceInflation(cg.purchases.concat(pf.cg.purchases), [from, to], [prev.from, prev.to]) : null;
  const poMatch = fePoMatch(from, to);
  // Turnover: cost of goods of the kitchens counted at both month-ends only.
  const turns = FHEntries.stockTurns(cg.foodCogsOf && cg.matchedLocs && cg.matchedLocs.length ? cg.foodCogsOf(cg.matchedLocs) : cg.foodCogs, cg.opening, cg.closingMatched != null ? cg.closingMatched : cg.closing, f.days);
  // Count coverage: share of the latest counts' items that carry a price.
  const sums = lastCount.map(x => { const d = x.m && FE.inv.months[x.m]; return d && d.counts && d.counts[x.k] ? FHEntries.inventorySummary(d.counts[x.k]) : null; }).filter(Boolean);
  const cItems = sums.reduce((a, x) => a + x.items, 0), cValued = sums.reduce((a, x) => a + x.valued, 0);
  const coverage = cItems ? { items: cItems, valued: cValued, pct: cValued / cItems } : null;
  return { cg, pf, split, bills, sup, top, top5, supTotal, pcBase, allReady, newSup, single, inflation, biggest, pcx, pos, live, late, oldest, pay, perDayInclVat, lastCount, today, prev, infl, poMatch, turns, coverage };
}
function feProcBoard(f, prev, only) {
  const D = feProcBoardData(f, prev), cg = D.cg, pf = D.pf;
  const sp = (fn, fmt) => (D.split ? D.split.map(x => { const v = fn(x.f); return `<span>${x.k === 'Motor City' ? 'MC' : 'JD'} ${v == null || !isFinite(v) ? '–' : fmt(v)}</span>`; }).join('<i>|</i>') : '');
  // Change vs the previous period, stating the earlier value. good: 'down' | 'up' | null (neutral).
  const vs = (now, was, fmt, good, isRate) => {
    if (!pf || was == null || now == null || !isFinite(was) || !isFinite(now)) return '';
    if (!isRate && was === 0) return '';
    const d = isRate ? now - was : (now - was) / Math.abs(was);
    if (Math.abs(d) < (isRate ? 0.0005 : 0.005)) return `<div class="pob-d flat">= ${fmt(was)} last period</div>`;
    const up = d > 0, cls = good == null ? 'neu' : (up === (good === 'up') ? 'ok' : 'bad');
    return `<div class="pob-d ${cls}">${up ? '▲' : '▼'} ${isRate ? '' : pc(Math.abs(d), 0) + ' · '}was ${fmt(was)}</div>`;
  };
  const M = v => (v == null || !isFinite(v) ? '–' : 'AED ' + money(v));
  const P1 = v => pc(v, 1);
  const est = cg.estimated ? ' <small class="pob-est">est.</small>' : '';
  const T = (k, v, o = {}) => ({ k, v, sub: o.sub || '', d: o.d || '', s: o.s || '', tone: o.tone || '', go: o.go || null, wide: o.wide });
  const has = cg.foodCogs > 0 || cg.purchases.length > 0;
  const tgt = f.target, gapAed = f.gapAed;
  const fcTone = f.vsTarget == null ? '' : feTargetKind(f.vsTarget);
  const groups = [];
  groups.push({ t: 'Sales by branch', note: 'gross and net sales in the dates, both kitchens', tiles: [
    T('Gross Sales', M(f.gross), { sub: `discounts AED ${money(f.discount || 0)} · incl. VAT, before discounts`, s: sp(x => x.gross, money) }),
    T('Net Sales', M(f.net), { sub: 'ex-VAT, after discounts', s: sp(x => x.net, money) }),
    T('Purchases % of Gross Sales', f.grossPct != null && cg.total ? P1(f.grossPct) : '–', { sub: `AED ${money(cg.total)} bought on AED ${money(f.gross || 0)} gross sales`, s: sp(x => x.grossPct, P1) }),
  ] });
  groups.push({ t: 'Cost of goods', note: 'food & beverage, ex-VAT', tiles: [
    T('Food Cost %', f.foodPct != null && has ? P1(f.foodPct) + est : '–', { sub: f.foodPct == null ? 'needs purchases and sales' : `${feVsWord(f.foodPct - tgt)} · target ${pc(tgt, 0)}${gapAed != null && f.vsTarget != null ? ` · ${gapAed > 0 ? 'AED ' + money(gapAed) + ' over' : 'AED ' + money(-gapAed) + ' under'}` : ''}`, d: vs(f.foodPct, pf && pf.foodPct, P1, 'down', true), s: sp(x => x.net >= FE_MIN_NET ? x.foodPct : null, P1), tone: fcTone, go: () => feDrillCogs(f) }),
    T('Cost of Goods', has ? M(cg.foodCogs) + est : '–', { sub: cg.basis === 'stock' ? 'opening + purchases − closing' : cg.basis === 'estimate' ? 'estimate at target' : cg.basis === 'mixed' ? 'counts where available, else purchases' : 'purchases basis (no count)', d: vs(cg.foodCogs, pf && pf.cg.foodCogs, M, 'down'), s: sp(x => x.cg.foodCogs, money), go: () => feDrillCogs(f) }),
    T('Packaging % of Sales', f.packPct != null && cg.packaging ? P1(f.packPct) : '–', { sub: `AED ${money(cg.packaging || 0)} packaging used`, d: vs(f.packPct, pf && pf.packPct, P1, 'down', true), s: sp(x => x.net >= FE_MIN_NET ? x.packPct : null, P1) }),
    T('Purchases % of Sales', f.purchPct != null && cg.total ? P1(f.purchPct) : '–', { sub: `AED ${money(cg.total)} bought on AED ${money(f.net)} net sales`, d: vs(f.purchPct, pf && pf.purchPct, P1, 'down', true), s: sp(x => x.net >= FE_MIN_NET ? x.purchPct : null, P1) }),
    T('Purchases per Order', f.perOrder != null && cg.total ? 'AED ' + f.perOrder.toFixed(2) : '–', { sub: `${cnt(f.orders)} orders`, d: vs(f.perOrder, pf && pf.perOrder, v => 'AED ' + v.toFixed(2), 'down'), s: sp(x => x.perOrder, v => v.toFixed(2)) })
  ] });
  const cats = Object.entries(cg.byCat).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  groups.push({ t: 'Spend', note: 'purchases in the dates, ex-VAT', tiles: [
    T('Total Purchases', M(cg.total), { sub: `${cnt(D.bills)} bills · ${cnt(cg.purchases.length)} lines`, d: vs(cg.total, pf && pf.cg.total, M, null), s: sp(x => x.cg.total, money), go: feOpenTab('purchases') }),
    T('Average per Day', M(cg.total / f.days), { sub: `over ${f.days} day${f.days === 1 ? '' : 's'}`, d: vs(cg.total / f.days, pf && pf.cg.total / pf.days, M, null), s: sp(x => x.cg.total / x.days, money) }),
    T('Average Bill', D.bills ? M(cg.total / D.bills) : '–', { sub: `${cnt(D.bills)} supplier bills`, s: sp(x => { const b = feBillCount(x.cg.purchases); return b ? x.cg.total / b : null; }, money) }),
    T('Food & Beverage Share', cg.total ? P1(cg.food / cg.total) : '–', { sub: `AED ${money(cg.food)} of AED ${money(cg.total)}`, d: vs(cg.total ? cg.food / cg.total : null, pf && pf.cg.total ? pf.cg.food / pf.cg.total : null, P1, null, true) }),
    T('Largest Category', cats.length ? esc(cats[0][0]) : '–', { sub: cats.length ? `AED ${money(cats[0][1])} · ${pc(cats[0][1] / cg.total, 0)} of spend${cats[1] ? ` · next ${esc(cats[1][0])} ${pc(cats[1][1] / cg.total, 0)}` : ''}` : '', go: cats.length ? () => feSelect('procsales', 'category', cats[0][0]) : null })
  ] });
  const topShare = D.top && D.supTotal ? D.top.v / D.supTotal : null, top5Share = D.supTotal ? D.top5 / D.supTotal : null;
  groups.push({ t: 'Suppliers', note: 'in the dates', tiles: [
    T('Active Suppliers', cnt(D.sup.length), { sub: D.newSup == null ? 'checking new suppliers…' : D.newSup.length ? `${D.newSup.length} new: ${esc(D.newSup.slice(0, 3).join(', '))}${D.newSup.length > 3 ? '…' : ''}` : 'no new suppliers', d: vs(D.sup.length, pf && pf.suppliers.length, cnt, null), s: sp(x => x.suppliers.length, cnt), go: feOpenTab('suppliers') }),
    T('Top Supplier', D.top ? esc(D.top.k) : '–', { sub: D.top ? `AED ${money(D.top.v)} · ${pc(topShare, 0)} of spend` : '', tone: topShare > 0.4 ? 'warn' : '', go: D.top ? () => feSelect('procsales', 'supplier', D.top.k) : null, wide: true }),
    T('Top-5 Concentration', top5Share != null ? pc(top5Share, 0) : '–', { sub: 'share of spend with the 5 largest suppliers', tone: top5Share > 0.8 ? 'warn' : '' }),
    T('Single-Source Items', D.single ? `${cnt(D.single.n)} of ${cnt(D.single.of)}` : '…', { sub: D.single ? `${D.single.all ? pc(D.single.spend / D.single.all, 0) : '–'} of item spend has only one supplier on record` : 'loading purchase history', tone: D.single && D.single.all && D.single.spend / D.single.all > 0.6 ? 'warn' : '' })
  ] });
  const pcx = D.pcx, noList = !pcx;
  groups.push({ t: 'Prices & compliance', note: 'vs earlier prices and the approved list', tiles: [
    T('Price Increases', cnt(f.rises.length), { sub: D.biggest ? `largest ${esc(D.biggest.item)} +${pc(D.biggest.change, 0)}` : `none over +${Math.round(FHEntries.PRICE_RISE * 100)}% vs start of range`, tone: f.rises.length ? 'warn' : 'ok', go: () => feDrillPrices(f), d: vs(f.rises.length, pf && pf.rises.length, cnt, 'down') }),
    T('Cost of Price Rises', D.inflation ? M(D.inflation) : 'AED 0.00', { sub: 'paid in the dates above each item\'s earlier price', tone: D.inflation > 0 ? 'warn' : 'ok', go: () => feDrillPrices(f) }),
    T('Paid Above Approved', noList ? '–' : M(pcx.above), { sub: noList ? 'upload the approved price list (Payables & Terms)' : `${cnt(pcx.aboveLines.length)} bill lines over the list price`, tone: noList ? '' : pcx.above > 0 ? 'bad' : 'ok', go: noList ? feOpenTab('payables') : () => feDrillPriceCheck('above') }),
    T('Off-list Supplier Spend', noList ? '–' : M(pcx.offList), { sub: noList ? '' : `${pcx.checked ? pc(pcx.offList / pcx.checked, 0) : '–'} of listed-item spend not with the recommended supplier`, tone: noList ? '' : pcx.offList > 0 ? 'warn' : 'ok', go: noList ? null : () => feDrillPriceCheck('off') }),
    T('Price Inflation (like-for-like)', D.infl && D.infl.pct != null ? (D.infl.pct > 0 ? '+' : '') + pc(D.infl.pct, 1) : '–', { sub: D.infl && D.infl.items ? `${cnt(D.infl.items)} items bought in both periods · AED ${money(D.infl.cost)} on this period's quantities` : pf ? 'no item bought in both periods' : 'loading the previous period', tone: D.infl && D.infl.pct != null ? (D.infl.pct > 0.02 ? 'bad' : D.infl.pct > 0 ? 'warn' : 'ok') : '', go: D.infl && D.infl.items ? () => feDrillInflation(D.infl) : null }),
    T('Purchase Price Variance', noList ? '–' : (pcx.ppv > 0 ? '+' : '') + M(pcx.ppv), { sub: noList ? 'needs the approved price list' : 'Σ (paid − approved) × qty, net of lines bought below the list', tone: noList ? '' : pcx.ppv > 0 ? 'bad' : 'ok', go: noList ? null : () => feDrillPriceCheck('above') }),
    T('Bought from Recommended Supplier', noList || pcx.recPct == null ? '–' : pc(pcx.recPct, 0), { sub: noList ? '' : `of AED ${money(pcx.withRec)} spent on items with a recommended supplier`, tone: noList || pcx.recPct == null ? '' : pcx.recPct < 0.7 ? 'warn' : 'ok', go: noList ? null : () => feDrillPriceCheck('off') }),
    T('Price-list Coverage', noList || !D.pcBase ? '–' : pc(pcx.checked / D.pcBase, 0), { sub: noList ? '' : `AED ${money(pcx.checked)} of AED ${money(D.pcBase)} food & packaging spend is on approved-list items`, tone: noList ? '' : pcx.checked / (D.pcBase || 1) < 0.5 ? 'warn' : '' })
  ] });
  const lateAed = D.late.reduce((a, p) => a + p.undelivered, 0), drafts = D.pos.filter(p => p.draft);
  const rnb = D.live.reduce((a, p) => a + (p.recvNotBilled || 0), 0);
  const ageDays = p => Math.max(0, Math.round((Date.parse(D.today) - Date.parse(p.date)) / 86400000));
  const poErr = FE.zoho.pos && FE.zoho.pos.error;
  groups.push({ t: 'Purchase orders', note: 'open in Zoho · today', tiles: [
    T('Open POs', FE.zoho.pos ? `${cnt(D.live.length)}` : '…', { sub: poErr ? esc(poErr) : `AED ${money(D.live.reduce((a, p) => a + p.total, 0))} ordered`, go: feOpenTab('pos') }),
    T('Not Yet Invoiced', FE.zoho.pos ? M(D.live.reduce((a, p) => a + p.unbilled, 0)) : '…', { sub: 'ordered, not billed yet', go: feOpenTab('pos') }),
    T('Late Deliveries', FE.zoho.pos ? cnt(D.late.length) : '…', { sub: D.late.length ? `AED ${money(lateAed)} not received or billed by the expected date` : 'none past expected delivery', tone: D.late.length ? 'bad' : 'ok', go: feOpenTab('pos') }),
    T('Received, Not Invoiced', FE.zoho.pos ? M(rnb) : '…', { sub: rnb > 0.005 ? 'goods received in Zoho, bill not booked yet' : 'nothing received without a bill', tone: rnb > 0.005 ? 'warn' : '', go: feOpenTab('pos') }),
    T('Oldest Open PO', D.oldest ? `${ageDays(D.oldest)} days` : '–', { sub: D.oldest ? `${esc(D.oldest.vendor || '')} · ${hrDate(D.oldest.date)}` : '', tone: D.oldest && ageDays(D.oldest) > 30 ? 'warn' : '', go: feOpenTab('pos') }),
    T('Drafts Not Sent', FE.zoho.pos ? cnt(drafts.length) : '…', { sub: drafts.length ? `AED ${money(drafts.reduce((a, p) => a + p.total, 0))} in drafts` : 'no drafts', tone: drafts.length ? 'warn' : '', go: feOpenTab('pos') })
  ] });
  const pm = D.poMatch;
  groups.push({ t: 'Invoices & PO matching', note: 'Zoho bills dated in the range', tiles: [
    T('PO Match %', pm && pm.pct != null ? pc(pm.pct, 0) : '–', { sub: pm ? `AED ${money(pm.matchedValue)} of AED ${money(pm.value)} billed matched a purchase order${pm.stated ? ` · ${cnt(pm.stated)} bills linked in the team's tracker` : ''}` : 'needs Zoho bills and the PO history', tone: pm && pm.pct != null ? (pm.pct < 0.5 ? 'bad' : pm.pct < 0.8 ? 'warn' : 'ok') : '', go: () => feScroll('poMatchPanel')() }),
    T('Bills in Range', pm ? cnt(pm.bills) : '–', { sub: pm ? `AED ${money(pm.value)} incl. VAT` : '' }),
    T('Bills Without a PO', pm ? cnt(pm.bills - pm.matched) : '–', { sub: pm ? `AED ${money(pm.value - pm.matchedValue)} · bought without a matching order` : '', tone: pm && pm.bills - pm.matched ? 'warn' : '', go: () => feScroll('poMatchPanel')() })
  ] });
  const pay = D.pay, dpoR = Array.isArray(S.zoho && S.zoho.bills) ? FHEntries.daysPayable(feBillsK(), D.today, feKitchens()) : null, dpo = dpoR ? dpoR.days : null;
  const overdueSup = pay ? pay.rows.filter(r => r.overdue > 0).sort((a, b) => b.overdue - a.overdue) : [];
  groups.push({ t: 'Payables', note: 'open Zoho bills · today', tiles: [
    T('Open Payables', pay ? M(pay.open) : '…', { sub: pay ? `${cnt(pay.bills)} bills · ${cnt(pay.rows.length)} suppliers` : 'loading Zoho bills', go: pay ? feOpenPayables : null }),
    T('Overdue', pay ? M(pay.overdue) : '…', { sub: pay ? `${pay.open ? pc(pay.overdue / pay.open, 0) : '–'} of open${overdueSup[0] ? ` · largest ${esc(overdueSup[0].name)} AED ${money(overdueSup[0].overdue)}` : ''}` : '', tone: pay && pay.overdue > 0 ? 'bad' : 'ok', go: pay ? feOpenPayables : null }),
    T('Due in 7 Days', pay ? M(pay.dueSoon) : '…', { sub: 'cash to plan this week', go: pay ? feOpenPayables : null }),
    T('Days Payable', dpo != null ? `${Math.round(dpo)} days` : '–', { sub: 'open payables ÷ bills a day, last 30 days (incl. VAT)' }),
    T('Over Credit Limit', pay && FE.ref.terms ? cnt(pay.overLimit.length) : '–', { sub: !FE.ref.terms ? 'upload the supplier terms sheet' : pay && pay.overLimit.length ? esc(pay.overLimit.slice(0, 2).map(r => `${r.name} ${pc(r.creditUsed, 0)}`).join(', ')) : 'all suppliers within limit', tone: pay && pay.overLimit.length ? 'bad' : '', go: feOpenPayables })
  ] });
  const doh = f.daysOnHand;
  groups.push({ t: 'Stock', note: 'from saved counts and month-end stock', tiles: [
    T('Closing Stock', cg.closing != null ? M(cg.closing) : '–', { sub: cg.closing != null ? `counted ${cg.closingMonth ? feMonthName(cg.closingMonth) : ''}` : 'no count for the range\'s last month', s: sp(x => x.cg.closing, money), go: cg.closing != null ? () => feDrillStock(f) : feOpenTab('inventory') }),
    T('Opening Stock', cg.opening != null ? M(cg.opening) : '–', { sub: cg.opening != null ? `counted ${feMonthName(FHEntries.addMonths(cg.closingMonth, -1))}${cg.stockPartial ? ' · partial: kitchens counted at both month-ends only' : ''}` : 'no count for the month before', tone: cg.stockPartial ? 'warn' : '', s: sp(x => x.cg.opening, money) }),
    T('Stock Turnover', D.turns ? `${D.turns.turns.toFixed(1)}×` : '–', { sub: D.turns ? `cost of goods ÷ ${D.turns.basis === 'average' ? 'average' : 'closing'} stock · ${D.turns.annual.toFixed(0)}× a year` : 'needs a closing count and cost of goods', tone: D.turns ? (D.turns.annual < 12 ? 'warn' : 'ok') : '' }),
    T('Count Coverage', D.coverage ? pc(D.coverage.pct, 0) : '–', { sub: D.coverage ? `${cnt(D.coverage.valued)} of ${cnt(D.coverage.items)} counted items priced (latest counts)` : 'no saved count', tone: D.coverage ? (D.coverage.pct < 0.8 ? 'warn' : 'ok') : '', go: feOpenTab('inventory') }),
    T('Stock Days on Hand', doh != null ? doh.toFixed(1) : '–', { sub: 'closing stock ÷ cost of goods per day', tone: doh == null ? '' : doh < 3 ? 'bad' : doh > 14 ? 'warn' : 'ok', s: sp(x => x.daysOnHand, v => v.toFixed(1)) }),
    T('Last Count', D.lastCount.map(x => `<span class="pob-cnt">${x.k === 'Motor City' ? 'MC' : 'JD'} ${x.m ? `${feMonthName(x.m)} · AED ${money(x.c.value || 0)} · ${cnt(x.c.items || 0)} items` : '<b class="fe-warn">not counted</b>'}</span>`).join(''), { sub: 'latest saved count per branch (Inventory tab)', wide: true, go: feOpenTab('inventory') })
  ] });
  const prevLbl = pf ? `${shortDay(prev.from)} – ${shortDay(prev.to)}` : '';
  const tile = (t, gi, ti) => `<div class="pob-tile${t.tone ? ' pob-' + t.tone : ''}${t.go ? ' pob-go' : ''}${t.wide ? ' pob-wide' : ''}"${t.go ? ` data-g="${gi}.${ti}" role="button" tabindex="0"` : ''}${FHMetrics.tip(t.k) ? ` title="${esc(FHMetrics.tip(t.k))}"` : ''}>
      <div class="pob-k">${t.k}</div><div class="pob-v">${t.v}</div>${t.d}${t.sub ? `<div class="pob-sub">${t.sub}</div>` : ''}${t.s ? `<div class="pob-s">${t.s}</div>` : ''}</div>`;
  const html = `<div class="pob-board">
    <div class="pob-legend muted small">${pf ? `▲▼ compare with the previous ${f.days} day${f.days === 1 ? '' : 's'} (${prevLbl}); green is better, red worse.` : 'Loading the previous period for comparison…'}${D.split ? ' MC | JD = Motor City | Jaddaf.' : ''} Click a figure for the detail behind it.</div>
    ${groups.map((g, gi) => (only && !only.includes(g.t) ? '' : `<section class="pob-group"><header class="pob-gh"><h3>${g.t}</h3><span>${g.note}</span></header><div class="pob-tiles">${g.tiles.map((t, ti) => tile(t, gi, ti)).join('')}</div></section>`)).join('')}
  </div>`;
  return { html, wire: el => $$('.pob-go', el).forEach(n => { const [gi, ti] = n.dataset.g.split('.').map(Number); const go = groups[gi].tiles[ti].go; n.onclick = () => go(); n.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }; }) };
}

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
  const groups = page === 'procpos' ? [FE.posView === 'inv' ? 'Invoices & PO matching' : 'Purchase orders'] : PROC_BOARD[page];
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
      t.innerHTML = `<thead><tr><th>Supplier</th><th class="num">Bills</th><th class="num">Billed (incl. VAT)</th><th class="num">Matched to a PO</th><th class="num">Match %</th><th class="num">Without a PO</th></tr></thead><tbody>${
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
    t.innerHTML = `<thead><tr><th>Branch</th><th>Category</th><th class="num">Opening</th><th class="num">+ Purchases</th><th class="num">− Closing</th><th class="num">= Cost of goods</th><th>Basis</th></tr></thead><tbody>${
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
      plugins: { legend: { display: true, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 10 } } }, tooltip: Object.assign({}, pbiTooltip, { callbacks: { label: c => `${c.dataset.label}: ${feAmt(c.raw)}`, footer: () => 'Click to show this day only' } }) },
      interaction: { mode: 'index', intersect: false },
      scales: { x: { ...gridless, ticks: { font: { size: 10 }, maxRotation: 0, autoSkip: true } }, y: { beginAtZero: true, ticks: { callback: money, maxTicksLimit: 5 }, grid: { color: '#eee' } } }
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
    pt.innerHTML = `<thead><tr><th>Item</th><th>Supplier</th><th class="num">Before</th><th class="num">Latest</th><th class="num">Change</th></tr></thead><tbody>${
      list.length ? list.map(p => `<tr class="proc-click${sel.item === p.item ? ' fe-on' : ''}" data-k="${esc(p.item)}" title="Open ${esc(p.item)}: every supplier, quantity and price"><td>${esc(p.item)} <span class="muted small">/${esc(p.unit)}</span></td><td>${esc(p.supplier)}</td><td class="num" title="${esc(p.prevDate)}">${feAmt(p.prevCost)}</td><td class="num" title="${esc(p.lastDate)}">${feAmt(p.lastCost)}</td><td class="num ${p.change > 1 ? 'fe-warn' : p.change > FHEntries.PRICE_RISE ? 'fe-bad' : p.change < 0 ? 'fe-ok' : ''}">${(p.change > 0 ? '+' : '') + pc(p.change, 1)}%</td></tr>`).join('')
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
    <div class="tbl-wrap"><table class="fe-table fe-sup" id="feSupT"><thead><tr><th>Supplier</th>${ks.map(k => `<th class="num">${esc(k)}</th>`).join('')}${ks.length > 1 ? '<th class="num">Total</th>' : ''}<th class="num">% of purchases</th><th class="num">Items</th><th>Last purchase</th></tr></thead><tbody>${rowsHtml}${tot}</tbody></table></div>`;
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
  const head = `<tr><th>Item</th><th>Unit</th>${ks.map(k => `<th class="num">${esc(k)} qty</th><th class="num">Avg price</th><th class="num">Latest</th>`).join('')}<th class="num">Spend</th></tr>`;
  const body = s.items.map(it => `<tr><td>${it.generic ? `<button type="button" class="fe-link muted" data-generic="${esc(s.key)}" title="Zoho bills that give a total without listing items. Click for each line, its bill and the food group it was counted under.">${esc(it.name)}</button>` : `<button type="button" class="fe-link" data-item="${esc(it.name)}" title="Every supplier and price for this item">${esc(it.name)}</button>`}</td><td class="small">${esc(it.unit)}</td>${ks.map(k => { const c = it.cells[k]; return c ? `<td class="num">${it.generic ? '' : esc(String(c.qty))}</td><td class="num">${it.generic ? '' : fePrice(c.avg)}</td><td class="num" title="${esc(hrDate(c.latestDate))}">${it.generic ? '' : fePrice(c.latest)}</td>` : '<td class="num muted">–</td><td></td><td></td>'; }).join('')}<td class="num">${feAmt(it.total)}</td></tr>`).join('');
  return `<div class="fe-sup-box"><div class="fe-sup-bar"><span class="small muted">${cnt(s.itemCount)} items from ${esc(s.name)}; prices ex-VAT per unit.</span><button type="button" class="fe-btn ghost hx-mini" data-only="${esc(s.key)}">Show only this supplier</button></div><div class="tbl-wrap"><table class="fe-table">${head}${body}</table></div></div>`;
}
// The bill lines behind one supplier × kitchen figure.
function feSupplierCell(m, key, k) {
  const s = m.suppliers.find(x => x.key === key);
  if (!s) return;
  const rows = m.rows.filter(p => p.location === k && FHEntries.supplierKey(p.supplier) === key).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const tot = rows.reduce((a, p) => a + (p.qty || 0) * (p.unitCost || 0), 0);
  feModal(`${s.name} · ${k}`, `${rows.length} lines · ${hrDate(m.from)} – ${hrDate(m.to)} · AED ${feAmt(tot)}`, `<div class="tbl-wrap"><table class="fe-table"><thead><tr><th>Date</th><th>Invoice</th><th>Item</th><th class="num">Qty</th><th>Unit</th><th class="num">Unit price</th><th class="num">Total</th><th></th></tr></thead><tbody>${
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
  const rowsOf = list => list.map(p => `<tr class="fe-click" data-po="${esc(p.id)}"><td><b>${esc(p.vendor)}</b></td><td>${esc(p.number)}</td><td>${hrDate(p.date)}</td><td class="${late(p) ? 'fe-bad' : ''}">${p.deliveryDate ? hrDate(p.deliveryDate) : '–'}${late(p) ? ' · late' : ''}</td><td>${st(p)}</td><td class="num">${feAmt(p.total)}</td><td class="num">${p.draft ? '–' : feAmt(p.unbilled)}</td></tr>${FE.poOpen === p.id ? `<tr class="fe-sup-items"><td colspan="7">${p.lines ? `<table class="fe-table"><thead><tr><th>Item</th><th class="num">Qty</th><th>Unit</th><th class="num">Rate</th><th class="num">Total</th><th class="num">Received</th><th class="num">Invoiced</th></tr></thead><tbody>${p.lines.map(l => `<tr><td>${esc(l.item)}</td><td class="num">${esc(String(l.qty))}</td><td>${esc(l.unit)}</td><td class="num">${fePrice(l.rate)}</td><td class="num">${feAmt(l.total)}</td><td class="num">${l.received == null ? '' : esc(String(l.received))}</td><td class="num">${l.billed == null ? '' : esc(String(l.billed))}</td></tr>`).join('')}</tbody></table>` : '<p class="muted small">Lines are read on the next Zoho sync.</p>'}</td></tr>` : ''}`).join('');
  const thead = '<thead><tr><th>Supplier</th><th>PO</th><th>Date</th><th>Expected</th><th>Status</th><th class="num">PO value</th><th class="num">Not yet invoiced</th></tr></thead>';
  const sort = L => L.slice().sort((a, b) => a.vendor.localeCompare(b.vendor) || String(a.date).localeCompare(String(b.date)));
  const table = ks.map(k => {
    const list = sort(byK[k]);
    if (!list.length) return `<div class="hr-h">${esc(k)}</div><p class="muted small">No open purchase orders.</p>`;
    return `<div class="hr-h">${esc(k)} · ${cnt(list.length)} open · AED ${feAmt(list.reduce((a, p) => a + p.total, 0))} ordered · AED ${feAmt(amt(list))} not yet invoiced</div><div class="tbl-wrap"><table class="fe-table fe-pos">${thead}<tbody>${rowsOf(list)}</tbody></table></div>`;
  }).join('') + (drafts.length ? `<div class="hr-h">Draft POs · ${cnt(drafts.length)} · not sent to the supplier, not counted above</div><div class="tbl-wrap"><table class="fe-table fe-pos">${thead}<tbody>${rowsOf(sort(drafts))}</tbody></table></div>` : '');
  el.innerHTML = `<p class="muted small">Every purchase order still open in Zoho Books (not billed, closed or cancelled), whatever the date filter; the Branch filter applies. Read-only, refreshed hourly (last ${new Date(d.checkedAt).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}).${d.error ? ` <span class="fe-bad">Last read failed: ${esc(d.error)}</span>` : ''}</p><p class="muted small"><b>Purchase orders are commitments; invoices (Zoho bills) are what count as purchases.</b> POs never add to Total Purchases, food cost or payables. "Not yet invoiced" leaves out the part of a PO already billed, so nothing is counted twice.</p>${head}${all.length || ks.length ? table : ''}`;
  $$('[data-po]', el).forEach(tr => { tr.onclick = () => { FE.poOpen = FE.poOpen === tr.dataset.po ? null : tr.dataset.po; feRenderPos(); }; });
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
function fePayables(locs) {
  feLoadRef('terms');
  if (!S.zoho || !Array.isArray(S.zoho.bills)) return null;
  return FHEntries.payables(feBillsK(), FE.ref.terms, feToday(), locs || feKitchens());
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
  const pay = fePayables(), terms = FE.ref.terms, prices = FE.ref.prices;
  const saved = d => (d && d.savedAt ? `${esc(d.fileName || 'sheet')}, saved ${hrDate(dkey(d.savedAt))}` : 'none uploaded');
  const head = `<div class="fe-sec-head"><p class="muted small">Open Zoho bills per supplier as of today (drafts and void left out; Branch filter applies), with each supplier's terms and credit limit from the procurement team's terms sheet. <b>Overdue</b> = past Zoho's due date. <b>Credit used</b> = open balance ÷ credit limit (amber from 80%, red over 100%). Click a supplier for its open bills.<br>Terms sheet: ${saved(terms)}${terms && terms.rows ? ` (${cnt(terms.rows.length)} suppliers)` : ''}. Approved price list: ${saved(prices)}${prices && prices.rows ? ` (${cnt(prices.rows.length)} items, ${cnt(prices.rows.filter(r => r.lowest > 0).length)} with a price)` : ''}.</p>
    <span class="fe-tools"><label class="fe-btn ghost" title="The Supplier Payment Tracker .xlsx: its Supplier Terms Master sheet">⤒ Terms sheet<input type="file" accept=".xlsx,.xls" hidden data-ref="terms"></label><label class="fe-btn ghost" title="The Master Price List .xlsx: its Price List sheet">⤒ Price list<input type="file" accept=".xlsx,.xls" hidden data-ref="prices"></label></span></div><p class="small" id="fe-ref-msg"></p>`;
  if (!pay) { el.innerHTML = head + '<p class="muted">Loading Zoho bills…</p>'; feWireRefUpload(el); return; }
  const used = r => (r.creditUsed == null ? '<span class="muted">–</span>' : `<span class="${r.creditUsed > 1 ? 'fe-bad' : r.creditUsed >= 0.8 ? 'fe-warn' : ''}">${pc(r.creditUsed, 0)}</span>`);
  const body = pay.rows.map((r, i) => `<tr class="fe-click" data-i="${i}" title="Open bills from ${esc(r.name)}"><td><b>${esc(r.name)}</b>${r.term && r.term.supplier !== r.name ? `<div class="small muted">Terms sheet: ${esc(r.term.supplier)}</div>` : ''}</td><td>${r.term ? esc(feTermsText(r.term)) : '<span class="muted">not on the sheet</span>'}</td><td class="num">${r.term && r.term.creditLimit ? feAmt(r.term.creditLimit) : '–'}</td><td class="num"><b>${feAmt(r.open)}</b><div class="small muted">${cnt(r.bills.length)} bill${r.bills.length === 1 ? '' : 's'}</div></td><td class="num${r.overdue ? ' fe-bad' : ''}">${r.overdue ? feAmt(r.overdue) : '–'}</td><td class="num">${r.dueSoon ? feAmt(r.dueSoon) : '–'}</td><td class="num">${used(r)}</td><td>${r.oldestDue ? hrDate(r.oldestDue) : ''}</td><td class="num">${r.term && r.term.security ? feAmt(r.term.security) : ''}</td></tr>`).join('');
  const tot = `<tr class="fe-total"><td>Total · ${cnt(pay.rows.length)} supplier${pay.rows.length === 1 ? '' : 's'}</td><td></td><td></td><td class="num">${feAmt(pay.open)}</td><td class="num">${feAmt(pay.overdue)}</td><td class="num">${feAmt(pay.dueSoon)}</td><td></td><td></td><td></td></tr>`;
  const unused = pay.unused.length ? `<p class="muted small">On the terms sheet with nothing open: ${pay.unused.map(t => `${esc(t.supplier)}${t.creditLimit ? ` (limit ${feAmt(t.creditLimit)})` : ''}`).join(' · ')}.</p>` : '';
  el.innerHTML = head + `<div class="tbl-wrap"><table class="fe-table fe-pay" id="fePayT"><thead><tr><th>Supplier</th><th>Terms</th><th class="num">Credit limit</th><th class="num">Open balance</th><th class="num">Overdue</th><th class="num">Due ≤ 7 days</th><th class="num">Credit used</th><th>Oldest due</th><th class="num">Security cheque</th></tr></thead><tbody>${pay.rows.length ? body + tot : '<tr><td colspan="9" class="fe-empty">No open bills in Zoho for this Branch.</td></tr>'}</tbody></table></div>${unused}`;
  $$('#fePayT tr.fe-click').forEach(tr => { tr.onclick = () => feDrillSupplierBills(pay.rows[+tr.dataset.i]); });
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
  feModal(title, sub, feTable([
    { label: 'Date', val: l => hrDate(l.p.date) },
    { label: 'Supplier', val: l => l.p.supplier },
    { label: 'Item on bill', html: l => `<a href="#" class="fe-ilink" data-item="${esc(l.p.item)}">${esc(l.p.item)}</a>` },
    { label: 'Price list item', val: l => l.approved.item + (l.approved.pack ? ` (${l.approved.pack})` : '') },
    { label: 'Qty', num: true, val: l => feQty(l.p.qty) },
    { label: 'Paid', num: true, val: l => fePrice(l.p.unitCost) },
    { label: 'Approved', num: true, val: l => fePrice(l.ref != null ? l.ref : l.approved.lowest) + (l.refFrom === 'supplier' ? ' <span class="muted small">its quote</span>' : '') },
    { label: 'Recommended', val: l => l.approved.recommended },
    { label: kind === 'above' ? 'Extra' : 'Spend', num: true, html: l => (kind === 'above' ? `<span class="fe-bad">${feAmt(l.extra)}</span>` : feAmt(l.spend)) }
  ], lines.slice(0, 500)));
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
// ---------- Purchase Orders and Supplier Invoices: two separate reports ----------
// Purchase orders (Zoho POs) and supplier invoices (Zoho bills) are different
// records (the user, 7 Dec 2026: "make the Invoice and Po separate"), so each
// has its own report: tiles, table, line-item detail and CSV. POs are as of
// today (open, not draft); invoices are those dated in the selected range,
// with outstanding and overdue as of today across all dates. Both follow the
// Branch filter.
function feCsvDownload(name, labels, rows) {
  const csv = [labels].concat(rows).map(r => r.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v)).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
  a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function feDocTiles(tiles) {
  return `<div class="fe-consolidated-kpis">${tiles.map(t => `
    <div class="fe-consolidated-kpi">
      <div class="ck-label">${t.k}</div>
      <div class="ck-value">${t.v}</div>
      <div class="ck-sub">${t.sub || ''}</div>
      ${t.badge ? `<div class="ck-badge ${t.tone || 'neutral'}">${t.badge}</div>` : ''}
    </div>`).join('')}</div>`;
}
function feDocSection(o) {
  return `<div class="fe-consolidated-wrap" id="${o.id}">
    <div class="fe-consolidated-head">
      <div class="fe-consolidated-head-left">
        <h2 class="fe-consolidated-title">${o.title}</h2>
        <p class="fe-consolidated-sub">${o.sub}</p>
      </div>
      <div class="fe-consolidated-head-act"><button type="button" class="btn-yellow" data-csv="${o.id}">⤓ Export CSV</button></div>
    </div>
    ${o.tiles}
    <div class="fe-consolidated-panel">
      <div class="fe-consolidated-panel-head"><div class="fe-consolidated-panel-title">${o.panel}</div><div class="fe-consolidated-panel-actions"></div></div>
      <div class="fe-consolidated-panel-body">${o.table}</div>
    </div>
  </div>`;
}
function feRenderProcConsolidated() {
  const el = $('#fe-consolidated-placeholder');
  if (!el) return;
  feLoadPos();
  const ks = feKitchens();
  const today = dkey(Date.now());
  const [from, to] = feRange();
  const plural = (n, w) => `${cnt(n)} ${w}${n === 1 ? '' : 's'}`;
  // Net Sales of the kitchens in view for the same dates (ex-VAT, after discounts).
  // PO and invoice values are VAT-inclusive, so they are divided by 1.05 before the ratio.
  const soldNet = FHEntries.salesByBranch(S.orders, o => dkey(o.receivedAt), from, to, FHEntries.BRANCHES);
  const netSel = sum(ks, k => (soldNet.byBranch[k] ? soldNet.byBranch[k].net : 0));
  const ofNet = v => (netSel > 0 ? pc(v / 1.05 / netSel, 1) : '–');
  // Open POs are not tied to dates (they are commitments from any day), so they are
  // set against the last 30 days of Net Sales, not the range above.
  const from30 = new Date(Date.parse(today + 'T00:00:00Z') - 29 * 864e5).toISOString().slice(0, 10);
  const net30 = FHEntries.salesByBranch(S.orders, o => dkey(o.receivedAt), from30, today, FHEntries.BRANCHES);
  const net30Sel = sum(ks, k => (net30.byBranch[k] ? net30.byBranch[k].net : 0));
  const poOfNet30 = () => (net30Sel > 0 ? pc(poTotal / 1.05 / net30Sel, 1) : '–');

  // ---- Purchase orders (today) ----
  const pos = feOpenPos().filter(p => !p.draft).map(p => ({
    id: `po-${p.id}`, ref: p.number, supplier: p.vendor, date: p.date, due: p.deliveryDate, branch: p.branch,
    total: +p.total || 0, unbilled: +p.unbilled || 0, status: (p.status || 'open').replace(/_/g, ' '),
    late: !!(p.deliveryDate && p.deliveryDate < today && p.unbilled > 0),
    lines: (p.lines || []).map(l => ({ name: l.item, qty: l.qty, unit: l.unit, rate: l.rate, total: l.total, received: l.received, billed: l.billed }))
  })).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  const drafts = feOpenPos().filter(p => p.draft);
  const poTotal = sum(pos, p => p.total), poUnbilled = sum(pos, p => p.unbilled);
  const poLate = pos.filter(p => p.late), poLateAmt = sum(poLate, p => p.unbilled);
  const poErr = FE.zoho.pos && FE.zoho.pos.error;

  // ---- Supplier invoices (Zoho bills) ----
  const linesOf = b => { const d = FE.zoho.proc[String(b.date || '').slice(0, 7)]; const x = d && d.bills && d.bills[String(b.bill_id)]; return x ? x.lines || [] : null; };
  const allInv = feBillsK().filter(b => b.status !== 'void' && b.status !== 'draft' && ks.includes(FHEntries.billBranch(b))).map(b => ({
    id: `inv-${b.bill_id}`, bill: b, ref: b.bill_number || '', supplier: b.vendor_name || '', date: b.date, due: b.due_date || b.date,
    branch: FHEntries.billBranch(b), total: +b.total || 0, balance: +b.balance || 0,
    status: b.status || 'open', late: (+b.balance || 0) > 0 && !!((b.due_date || b.date) && (b.due_date || b.date) < today)
  }));
  const invs = allInv.filter(i => i.date >= from && i.date <= to).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  const open = allInv.filter(i => i.balance > 0), overdue = open.filter(i => i.late);
  const invTotal = sum(invs, i => i.total), invBal = sum(invs, i => i.balance);

  const status = (late, s) => late ? '<span class="fe-cons-status overdue">Overdue</span>'
    : /paid|closed|billed/i.test(s) ? `<span class="fe-cons-status closed">${esc(s)}</span>` : `<span class="fe-cons-status open">${esc(s)}</span>`;

  const poTable = poErr === 'not-authorised' ? '<div class="fe-cons-empty"><p>Zoho has not authorised reading purchase orders (scope <code>ZohoBooks.purchaseorders.READ</code>).</p></div>'
    : pos.length ? `<div class="tbl-wrap"><table class="fe-cons-table">
      <thead><tr><th>PO Number</th><th>Supplier</th><th>PO Date</th><th>Expected Delivery</th><th>Branch</th><th class="num">PO Value (AED)</th><th class="num">Not Yet Invoiced (AED)</th><th>Status</th></tr></thead>
      <tbody>${pos.map(d => `<tr class="fe-click" tabindex="0" data-id="${esc(d.id)}" title="View the PO's lines">
        <td><b>${esc(d.ref || '(no number)')}</b></td><td>${esc(d.supplier)}</td><td>${hrDate(d.date)}</td>
        <td>${d.due ? hrDate(d.due) : '–'}${d.late ? ' <span class="fe-bad">late</span>' : ''}</td><td>${esc(d.branch)}</td>
        <td class="num">${feAmt(d.total)}</td><td class="num">${d.unbilled > 0 ? feAmt(d.unbilled) : '–'}</td><td>${status(d.late, d.status)}</td></tr>`).join('')}</tbody>
      <tr class="fe-total"><td colspan="5">Total · ${plural(pos.length, 'PO')}</td><td class="num">${money(poTotal)}</td><td class="num">${money(poUnbilled)}</td><td></td></tr>
    </table></div>` : '<div class="fe-cons-empty"><p>No open purchase orders for this branch.</p></div>';

  const invTable = invs.length ? `<div class="tbl-wrap"><table class="fe-cons-table">
      <thead><tr><th>Invoice Number</th><th>Supplier</th><th>Invoice Date</th><th>Due Date</th><th>Branch</th><th class="num">Amount (AED)</th><th class="num">Balance Due (AED)</th><th>Status</th></tr></thead>
      <tbody>${invs.map(d => `<tr class="fe-click" tabindex="0" data-id="${esc(d.id)}" title="View the invoice's lines">
        <td><b>${esc(d.ref || '(no number)')}</b></td><td>${esc(d.supplier)}</td><td>${hrDate(d.date)}</td>
        <td>${d.due ? hrDate(d.due) : '–'}${d.late ? ' <span class="fe-bad">overdue</span>' : ''}</td><td>${esc(d.branch)}</td>
        <td class="num">${feAmt(d.total)}</td><td class="num">${d.balance > 0 ? feAmt(d.balance) : '–'}</td><td>${status(d.late, d.status)}</td></tr>`).join('')}</tbody>
      <tr class="fe-total"><td colspan="5">Total · ${plural(invs.length, 'invoice')}</td><td class="num">${money(invTotal)}</td><td class="num">${money(invBal)}</td><td></td></tr>
    </table></div>` : '<div class="fe-cons-empty"><p>No supplier invoices dated in the selected range for this branch.</p></div>';

  const inv = FE.posView === 'inv';
  const poHtml = () => feDocSection({
    id: 'fe-po-report', title: 'Purchase Orders', panel: 'Open purchase orders',
    sub: 'Orders placed with suppliers and still open in Zoho, as of today (drafts left out). A PO is a commitment, not a purchase: it counts only once its invoice arrives.',
    tiles: feDocTiles([
      { k: 'Open POs', v: cnt(pos.length), sub: `AED ${money(poTotal)} ordered` },
      { k: 'Not Yet Invoiced', v: 'AED ' + money(poUnbilled), sub: 'ordered, no invoice yet' },
      { k: 'Open POs ÷ Net Sales', v: poOfNet30(), sub: `open POs AED ${money(poTotal / 1.05)} ex-VAT on AED ${money(net30Sel)} Net Sales, last 30 days` },
      { k: 'Late Deliveries', v: cnt(poLate.length), sub: `AED ${money(poLateAmt)} past expected delivery`, badge: poLate.length ? 'Follow up' : 'On schedule', tone: poLate.length ? 'bad' : 'ok' },
      { k: 'Drafts Not Sent', v: cnt(drafts.length), sub: `AED ${money(sum(drafts, p => +p.total || 0))} in drafts` }
    ]),
    table: poTable
  });
  const invHtml = () => feDocSection({
    id: 'fe-inv-report', title: 'Supplier Invoices', panel: `Invoices dated ${shortDay(from)}${from === to ? '' : ' – ' + shortDay(to)}`,
    sub: 'Supplier bills booked in Zoho. The table and the first two figures follow the dates; Outstanding and Overdue are every unpaid invoice as of today.',
    tiles: feDocTiles([
      { k: 'Invoices in Range', v: cnt(invs.length), sub: `from ${cnt(new Set(invs.map(i => FHEntries.supplierKey(i.supplier))).size)} suppliers` },
      { k: 'Invoiced Amount', v: 'AED ' + money(invTotal), sub: `AED ${money(invBal)} of it still unpaid` },
      { k: 'Invoices ÷ Net Sales', v: ofNet(invTotal), sub: `of AED ${money(netSel)} Net Sales in the dates, ex-VAT` },
      { k: 'Outstanding · today', v: 'AED ' + money(sum(open, i => i.balance)), sub: plural(open.length, 'unpaid invoice') },
      { k: 'Overdue · today', v: 'AED ' + money(sum(overdue, i => i.balance)), sub: plural(overdue.length, 'invoice') + ' past due', badge: overdue.length ? 'Action needed' : 'Current', tone: overdue.length ? 'bad' : 'ok' }
    ]),
    table: invTable
  });
  el.innerHTML = inv ? invHtml() : poHtml();

  const lineTable = (lines, po) => `<div class="tbl-wrap"><table class="fe-cons-detail-table">
    <thead><tr><th>Item</th><th class="num">Qty</th><th>Unit</th><th class="num">Rate</th><th class="num">Line total (AED, ex-VAT)</th>${po ? '<th class="num">Received</th><th class="num">Invoiced</th>' : ''}</tr></thead>
    <tbody>${lines.map(l => `<tr><td>${esc(l.name || '')}</td><td class="num">${esc(String(l.qty ?? ''))}</td><td>${esc(l.unit || '')}</td><td class="num">${fePrice(l.rate)}</td><td class="num">${feAmt(l.total)}</td>${po ? `<td class="num">${esc(String(l.received ?? ''))}</td><td class="num">${esc(String(l.billed ?? ''))}</td>` : ''}</tr>`).join('')}</tbody>
    <tr class="fe-total"><td colspan="4">Total of lines (ex-VAT; the document total includes VAT)</td><td class="num">${feAmt(sum(lines, l => +l.total || 0))}</td>${po ? '<td></td><td></td>' : ''}</tr>
  </table></div>`;
  const openPo = d => { feModal(`PO ${esc(d.ref || '(no number)')} · ${esc(d.supplier)}`, `${plural(d.lines.length, 'line')} · ordered ${hrDate(d.date)}${d.due ? ' · expected ' + hrDate(d.due) : ''} · AED ${feAmt(d.total)} · not yet invoiced AED ${feAmt(d.unbilled)}`, d.lines.length ? lineTable(d.lines, true) : '<p class="fe-muted">No lines on this PO.</p>'); $('#kpiModal').classList.add('fe-wide'); };
  const openInv = d => {
    const lines = linesOf(d.bill);
    if (lines == null) feLoadZoho([String(d.date || '').slice(0, 7)]);
    feModal(`Invoice ${esc(d.ref || '(no number)')} · ${esc(d.supplier)}`, `${hrDate(d.date)} · due ${hrDate(d.due)} · AED ${feAmt(d.total)} · balance AED ${feAmt(d.balance)}`,
      lines == null ? '<p class="fe-muted">This invoice\'s lines have not been read from Zoho yet (bill lines are read in the background); try again in a moment.</p>'
        : lines.length ? lineTable(lines, false) : '<p class="fe-muted">No lines on this invoice.</p>');
    $('#kpiModal').classList.add('fe-wide');
  };
  const wire = (secId, list, open) => {
    const sec = el.querySelector('#' + secId);
    sec.querySelectorAll('tr.fe-click').forEach(tr => {
      tr.onclick = () => { const d = list.find(x => x.id === tr.dataset.id); if (d) open(d); };
      tr.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tr.onclick(); } };
    });
  };
  const counts = { pos: poErr === 'not-authorised' ? null : pos.length, invs: invs.length };
  if (inv) {
    wire('fe-inv-report', invs, openInv);
    el.querySelector('[data-csv="fe-inv-report"]').onclick = () => feCsvDownload(`FoodHive-Supplier-Invoices-${from}-to-${to}.csv`,
      ['Invoice Number', 'Supplier', 'Invoice Date', 'Due Date', 'Branch', 'Amount (AED)', 'Balance Due (AED)', 'Status', 'Overdue'],
      invs.map(d => [d.ref || '', d.supplier, d.date || '', d.due || '', d.branch, d.total, d.balance, d.status, d.late ? 'yes' : '']));
    return counts;
  }
  wire('fe-po-report', pos, openPo);
  el.querySelector('[data-csv="fe-po-report"]').onclick = () => feCsvDownload(`FoodHive-Purchase-Orders-${today}.csv`,
    ['PO Number', 'Supplier', 'PO Date', 'Expected Delivery', 'Branch', 'PO Value (AED)', 'Not Yet Invoiced (AED)', 'Status', 'Late'],
    pos.map(d => [d.ref || '', d.supplier, d.date || '', d.due || '', d.branch, d.total, d.unbilled, d.status, d.late ? 'yes' : '']));
  return counts;
}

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
      table: sup.length ? `<div class="tbl-wrap"><table class="fe-table"><thead><tr><th>Supplier</th><th class="num">Lines</th><th class="num">Above PO (AED)</th><th class="num">Below PO (AED)</th><th class="num">Short</th><th class="num">Over</th><th class="num">Short value (AED)</th></tr></thead><tbody>${sup.map((r, i) => `<tr class="fe-click" data-gi="${i}" title="List this supplier's lines"><td>${esc(r.supplier)}</td><td class="num">${cnt(r.lines)}</td><td class="num ${r.above > 0 ? 'fe-bad' : ''}">${feAmt(r.above)}</td><td class="num">${feAmt(r.below)}</td><td class="num">${cnt(r.short)}</td><td class="num">${cnt(r.over)}</td><td class="num">${feAmt(r.shortValue)}</td></tr>`).join('')}</tbody><tr class="fe-total"><td>Total</td><td class="num">${cnt(v.compared)}</td><td class="num">${feAmt(v.above)}</td><td class="num">${feAmt(v.below)}</td><td class="num">${cnt(v.short)}</td><td class="num">${cnt(v.over)}</td><td class="num">${feAmt(v.shortValue)}</td></tr></table></div>`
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
      table: pos.length ? `<div class="tbl-wrap"><table class="fe-table"><thead><tr><th>PO</th><th>Date</th><th>Supplier</th><th>Branch</th><th>Status</th><th class="num">Lines</th><th class="num">PO value (AED)</th><th class="num">Invoiced (AED)</th><th class="num">Not invoiced (AED)</th><th>Invoices</th></tr></thead><tbody>${pos.slice(0, 1000).map((p, i) => `<tr class="fe-click" data-pi="${i}" title="Show this PO's lines"><td>${esc(p.number)}${p.inZoho ? ' <span class="fe-ro fe-ro-z" title="Also in Zoho">Zoho</span>' : ''}</td><td>${p.date ? hrDate(p.date) : '–'}</td><td>${esc(p.supplier)}</td><td>${esc(p.branch)}</td><td>${esc(p.status || (p.zoho && p.zoho.status) || '')}</td><td class="num">${cnt(p.lines.length)}</td><td class="num">${feAmt(p.poNet)}</td><td class="num">${feAmt(p.invNet)}</td><td class="num">${p.open > 0.5 ? feAmt(p.open) : '–'}</td><td>${esc(p.invoices.slice(0, 3).join(', '))}${p.invoices.length > 3 ? '…' : ''}</td></tr>`).join('')}</tbody><tr class="fe-total"><td colspan="6">Total · ${cnt(pos.length)} POs</td><td class="num">${feAmt(sumOf(p => p.poNet))}</td><td class="num">${feAmt(sumOf(p => p.invNet))}</td><td class="num">${feAmt(sumOf(p => p.open))}</td><td></td></tr></table></div>`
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
  const items = (feInvCatalog(loc) && feInvCatalog(loc).items || []).filter(it => (it.history || []).some(x => x.date <= end));
  const prevM = Object.keys(FE.inv.months).filter(m => m < month && FE.inv.months[m].counts && FE.inv.months[m].counts[loc]).sort().pop();
  const prev = prevM ? FE.inv.months[prevM].counts[loc].rows : [];
  const prevBy = new Map(prev.map(r => [FHEntries.itemKey(r.matched || r.item), r]));
  const catOrder = ['Meat & Poultry','Seafood','Dairy','Vegetables & Fruit','Dry Goods','Beverages','Other Food','Packaging','Cleaning & Disposables'];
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
    totalReceived += received;
  });
  const categories = Object.entries(byCat).map(([cat, rows]) => ({ cat, rows }))
    .sort((a, b) => catOrder.indexOf(a.cat) - catOrder.indexOf(b.cat) || a.cat.localeCompare(b.cat));
  return { categories, totalItems: items.length, totalReceived: Math.round(totalReceived * 1000) / 1000 };
}
const feInvBasis = r => r.basis === 'last' ? `last paid ${r.priceDate ? shortDay(r.priceDate) : ''}${r.supplier ? ' · ' + esc(r.supplier) : ''}` : r.basis === 'approved' ? 'approved price list' : r.basis === 'sheet' ? 'unit cost in the sheet' : '';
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
  const purchases = Object.values(feProcDocs()).flatMap(d => d.purchases || []).filter(r => r.location !== 'Group');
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
const IV = { q: '', cat: 'All', view: 'all', limit: 200 };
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
    <div class="tbl-wrap iv-tbl"><table class="fe-table"><thead><tr><th>SKU</th><th>Item</th><th>Category</th><th>Bought as</th><th>Count unit</th><th class="num">Qty / pack</th><th class="num">Last price / pack</th><th class="num">Cost / count unit</th><th>Last bought</th><th>Supplier</th>${brs.map(b => `<th class="num">${esc(b)} last count</th>`).join('')}<th>Flags</th></tr></thead><tbody>${
      list.slice(0, IV.limit).map((r, i) => `<tr class="fe-click${r.review ? ' iv-review' : ''}" data-ivi="${i}"><td class="small">${esc(r.sku)}</td><td><b>${esc(r.item)}</b></td><td class="small">${esc(r.cat)}</td><td class="small">${esc(r.purchaseUom || '')}${r.purchasePack ? ' · ' + esc(r.purchasePack) : ''}</td><td><b>${esc(r.countUnit)}</b></td><td class="num">${r.qtyPerPack != null ? feQty(r.qtyPerPack) : '–'}</td><td class="num">${r.pricePerPack != null ? fePrice(r.pricePerPack) : '–'}</td><td class="num">${r.pricePerCount != null ? fePrice(r.pricePerCount) : '–'}</td><td class="small">${r.lastPurchase ? hrDate(r.lastPurchase) : ''}</td><td class="small">${esc(r.supplier || '')}</td>${brs.map(b => `<td class="num small">${cnt1(r, b)}</td>`).join('')}<td class="small iv-flags" title="${esc(r.flags)}">${r.overrides.length ? '<span class="fe-ok">team</span> ' : ''}${esc(r.flags)}</td></tr>`).join('') || `<tr><td colspan="${11 + brs.length}" class="fe-empty-cell">No items match.</td></tr>`
    }</tbody></table></div>
    ${list.length > IV.limit ? `<p class="small muted">Showing ${cnt(IV.limit)} of ${cnt(list.length)}. <a href="#" id="iv-more">Show all</a> · the download has every item.</p>` : ''}
    <p class="small muted">To correct a pack: download the Inventory Valuation, change Count unit / Qty per pack in the yellow cells and upload it with ⤒ Item master above. Your values win from then on; new items keep being added.</p>`;
  $('#iv-cat', host).onchange = e => { IV.cat = e.target.value; feRenderInvValuation(host); };
  const qi = $('#iv-q', host);
  qi.oninput = () => { clearTimeout(IV.t); IV.t = setTimeout(() => { IV.q = qi.value; feRenderInvValuation(host); const n = $('#iv-q', host); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); };
  $$('[data-iv]', host).forEach(b => { b.onclick = () => { IV.view = b.dataset.iv; feRenderInvValuation(host); }; });
  const more = $('#iv-more', host); if (more) more.onclick = e => { e.preventDefault(); IV.limit = 5000; feRenderInvValuation(host); };
  $$('tr[data-ivi]', host).forEach(tr => { tr.onclick = () => { const r = list[+tr.dataset.ivi]; if (r && r.source !== 'team') feDrillItem(r.key); }; });
  $('#iv-dl', host).onclick = () => feInvValSheet();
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
    out += `<div class="tbl-wrap"><table class="fe-table"><thead><tr><th>Item</th><th class="num">Counted</th><th class="num">Used since</th><th class="num">Estimate now</th><th class="num">Variance at last count</th></tr></thead><tbody>${rows.map(r => `<tr><td>${esc(r.item)}</td><td class="num">${f(r.counted)}</td><td class="num">${f(r.used)}</td><td class="num">${f(r.estimate)}</td><td class="num${r.variance < 0 ? ' fe-bad' : ''}">${f(r.variance)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No counted items.</td></tr>'}</tbody></table></div>`;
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
      <div class="fe-inv-kpi"><span>Received this month</span><b>${plan.totalReceived ? feQty(plan.totalReceived) : '–'}</b><small>purchases in ${monLabel}</small></div>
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
            <tr><th>Category</th><th>Item</th><th class="num">Opening</th><th class="num">Received</th><th>UOM</th><th>Pack</th></tr>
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
    ${saved.length ? `<div class="hr-h">Saved counts</div><div class="tbl-wrap"><table class="fe-table" id="fe-inv-saved"><thead><tr><th>Month</th><th>Location</th><th>Counted on</th><th class="num">Items</th><th class="num">Closing value (AED)</th><th>Saved</th><th></th></tr></thead><tbody>${saved.map((x, i) => `<tr class="fe-click${x.month === I.month && x.loc === I.loc ? ' fe-on' : ''}" data-i="${i}"><td>${esc(feMonthName(x.month))}</td><td>${esc(x.loc)}</td><td>${x.countedOn ? hrDate(x.countedOn) : ''}</td><td class="num">${cnt(x.items || 0)}</td><td class="num">${feAmt(x.value || 0)}</td><td>${x.savedAt ? new Date(x.savedAt).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}</td><td class="fe-act"><button type="button" class="fe-ico" data-del="${i}" title="Delete this count">🗑</button></td></tr>`).join('')}</tbody></table></div>` : `<div class="fe-empty-box"><p><b>No inventory count uploaded yet${I.index ? '' : ' (loading…)'}.</b> Download the inventory sheet for a location, count it, and upload it here.</p></div>`}

    <!-- Current count detail -->
    ${cur ? `<div class="hr-h">${locLabel} · ${monLabel} · counted ${hrDate(cur.countedOn)} · ${esc(cur.fileName || '')}</div>
      <div class="fe-po-tiles">
        <div class="fe-po-tile"><span>Closing stock value</span><b>AED ${feAmt(sm.value)}</b><small>${cnt(sm.valued)} of ${cnt(sm.items)} items valued</small></div>
        <div class="fe-po-tile"><span>Needs a price</span><b>${cnt(sm.noMatch + sm.unit)}</b><small>${cnt(sm.noMatch)} not bought · ${cnt(sm.unit)} another unit</small></div>
        ${Object.entries(byCat).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([c, v]) => `<div class="fe-po-tile"><span>${esc(c)}</span><b>AED ${feAmt(v)}</b></div>`).join('')}
      </div>
      <div class="fe-subtabs">${[['all', 'All', sm.items], ['valued', 'Valued', sm.valued], ['need', 'Needs a price', sm.items - sm.valued]].map(([k, l, n]) => `<button type="button" class="fe-subtab${I.view === k ? ' on' : ''}" data-v="${k}">${l} <span class="fe-tab-n">${cnt(n)}</span></button>`).join('')}</div>
      ${sm.items - sm.valued ? `<p class="muted small">To price the rest: download the inventory sheet (it carries this count), fill <b>Unit cost (AED)</b> per counted unit, and upload it again.</p>` : ''}
      <div class="tbl-wrap"><table class="fe-table"><thead><tr><th>Item</th><th>Sheet</th><th>Stock category</th><th class="num">Count</th><th>Unit</th><th>Matched purchase</th><th class="num">Price</th><th>Price per</th><th>Priced from</th><th class="num">Value (AED)</th></tr></thead><tbody>${rows.slice(0, 1500).map(r => `<tr><td><b>${esc(r.item)}</b></td><td class="muted small">${esc(r.sheet || '')}</td><td>${esc(r.stockCategory)}</td><td class="num">${feQty(r.qty)}</td><td>${esc(r.uom || '')}</td><td>${esc(r.matched || '')}</td><td class="num">${r.price != null ? fePrice(r.price) : ''}</td><td>${esc(r.priceUnit || '')}</td><td class="small">${feInvBasis(r)}${feInvStatus(r)}</td><td class="num">${r.value != null ? feAmt(r.value) : '–'}</td></tr>`).join('')}</tbody></table></div>` : (I.index ? `<p class="muted small">No count saved for ${locLabel} in ${monLabel}.</p>` : '')}
  </div>`;
  $('#fe-inv-loc', el).onchange = e => { I.loc = e.target.value; feRenderInventory(); };
  $('#fe-inv-month', el).onchange = e => { if (/^\d{4}-\d{2}$/.test(e.target.value)) { I.month = e.target.value; I.monthPicked = true; feRenderInventory(); } };
  $('#fe-inv-dl', el).onclick = () => feInvSheet(I.loc, I.month);
  $('#fe-inv-file', el).onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) feInvUpload(f); };
  $('#fe-inv-master', el).onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) feUploadRef('items', f); };
  $('#fe-inv-recipes', el).onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) feUploadRef('recipes', f); };
  el.insertAdjacentHTML('beforeend', feLiveStockHtml());
  feRenderInvValuation($('#fe-iv', el));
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
        <div class="tbl-wrap" style="max-height:300px"><table class="fe-table"><thead><tr><th>Item</th><th class="num">Count</th><th>Unit</th><th>Matched purchase</th><th class="num">Price</th><th>Price per</th><th class="num">Value</th></tr></thead><tbody>${valued.slice().sort((a, b) => (b.value || 0) - (a.value || 0)).slice(0, 60).map(r => `<tr><td>${esc(r.item)}</td><td class="num">${feQty(r.qty)}</td><td>${esc(r.uom || '')}</td><td>${esc(r.matched || '')}${feInvStatus(r) ? ' ' + feInvStatus(r) : ''}</td><td class="num">${r.price != null ? fePrice(r.price) : ''}</td><td>${esc(r.priceUnit || '')}</td><td class="num">${r.value != null ? feAmt(r.value) : '–'}</td></tr>`).join('')}</tbody></table></div>` : ''}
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
const feQty = n => (n == null ? '' : Number(n).toLocaleString('en-US', { maximumFractionDigits: 3 }));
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
  feModal(title, `${cnt(list.length)} lines · AED ${feAmt(tot)} ex-VAT${sub ? ' · ' + sub : ''}`, `<div class="tbl-wrap"><table class="fe-table"><thead><tr><th>Date</th><th>Supplier</th><th>Invoice</th><th>Kitchen</th><th>Line on the bill</th><th class="num">Amount</th><th>Counted as</th></tr></thead><tbody>${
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
  panel.hidden = !rows.length;
  if (!rows.length) return;
  const lt = p => (p.qty || 0) * (p.unitCost || 0);
  const all = rows.reduce((a, p) => a + lt(p), 0);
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
  tb.innerHTML = `<thead><tr><th>Why it is in Other Food</th><th class="num">Amount</th><th class="num">Share</th><th class="num">Lines</th><th>Biggest suppliers</th><th>What it means</th></tr></thead><tbody>${
    groups.map((g, i) => `<tr data-key="${i}" class="fe-click" title="Click for its bill lines"><td>${esc(g.r)}</td><td class="num">${feAmt(g.amt)}</td><td class="num">${pc(g.amt / all, 1)}</td><td class="num">${cnt(g.rs.length)}</td><td class="small">${g.top.map(([k, v]) => `${esc(k)} ${feAmt(v)}`).join(' · ')}</td><td class="small muted">${esc(WHY[g.r] || '')}</td></tr>`).join('')
  }<tr class="fe-total"><td>Other Food</td><td class="num">${feAmt(all)}</td><td class="num">${pc(1, 0)}</td><td class="num">${cnt(rows.length)}</td><td colspan="2"></td></tr></tbody>`;
  tb.onclick = e => { const tr = e.target.closest('tr[data-key]'); if (!tr) return; const g = groups[+tr.dataset.key]; feLinesModal(`Other Food · ${g.r}`, WHY[g.r], g.rs); };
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
  const th = (key, label, num) => `<th class="fe-sort${num ? ' num' : ''}${k === key ? ' fe-sorted' : ''}" data-s="${key}" title="Sort">${label}${k === key ? (dir < 0 ? ' ▾' : ' ▴') : ''}</th>`;
  const shown = list.slice(0, 1000);
  const pix = fePriceIx();
  tb.innerHTML = `<thead><tr>${th('name', 'Item')}${th('category', 'Category')}${th('supplierCount', 'Suppliers', 1)}${th('qtyRange', 'Qty · selected dates', 1)}${th('qtyAll', 'Qty · all time', 1)}${th('spendAll', 'Spend · all time', 1)}${th('latest', 'Latest price', 1)}${th('change', 'First → latest', 1)}<th>Cheapest now</th>${pix ? '<th class="num" title="Lowest price on the approved price list, and its recommended supplier">Approved price</th>' : ''}</tr></thead><tbody>${
    shown.length ? shown.map(it => {
      const u = main(it);
      const multiUnit = it.units.length > 1 ? ` <span class="muted small" title="Bought in ${it.units.length} units or pack sizes, priced separately; this column shows ${esc(u.unit)}. Click for all of them.">+${it.units.length - 1} more</span>` : '';
      const cheap = u.cheapest && u.suppliersNow > 1 ? `${esc(u.cheapest.supplier)} · ${fePrice(u.cheapest.price)}` : '<span class="muted">one supplier</span>';
      return `<tr class="fe-click" data-key="${esc(it.key)}" title="Open ${esc(it.name)}"><td>${esc(it.name)}${it.names.length > 1 ? ` <span class="muted small" title="${esc(it.names.map(n => n.name).join(' / '))}">(${it.names.length} names)</span>` : ''}</td><td>${esc(it.category || '')}</td><td class="num">${it.supplierCount}</td><td class="num">${feQtyUnits(it.units, 'qtyRange')}</td><td class="num">${feQtyUnits(it.units, 'qtyAll')}</td><td class="num">${feAmt(it.spendAll)}</td><td class="num">${fePrice(u.latest.price)} <span class="muted small">/${esc(u.unit)}</span>${multiUnit}</td><td class="num">${feChg(u.change)}</td><td>${cheap}</td>${pix ? (() => { const ap = feApprovedOf(it, pix); return ap ? `<td class="num" title="${esc('Price list: ' + ap.item + (ap.pack ? ' (' + ap.pack + ')' : ''))}">${fePrice(ap.lowest)} ${feVsApproved(u.latest.price, ap)}<div class="small muted">${esc(ap.recommended)}</div></td>` : '<td class="num muted">–</td>'; })() : ''}</tr>`;
    }).join('') : `<tr><td colspan="${pix ? 10 : 9}" class="fe-empty">${q ? 'No item or supplier matches the search.' : 'No purchases with an item name yet.'}</td></tr>`
  }</tbody>`;
  if (list.length > shown.length) note.innerHTML += ` Showing the first ${shown.length}; search to find the rest.`;
  $$('th.fe-sort', tb).forEach(h => { h.onclick = () => { const s = h.dataset.s; FE.itemSort = { k: s, dir: FE.itemSort.k === s ? -FE.itemSort.dir : (s === 'name' || s === 'category' ? 1 : -1) }; feRenderItems(); }; });
  $$('tbody tr.fe-click', tb).forEach(tr => { tr.onclick = () => feDrillItem(tr.dataset.key); });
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
    <div class="tbl-wrap"><table class="fe-table"><thead><tr><th>Supplier</th><th>Unit</th><th class="num">Buys</th><th class="num">Qty · dates</th><th class="num">Qty · all time</th><th class="num">Spend · all time</th><th class="num">Avg price</th><th class="num">Lowest</th><th class="num">Highest</th><th class="num">First price</th><th class="num">Latest price</th><th class="num">Change</th></tr></thead><tbody>${supRows}</tbody></table></div>
    <h4 class="fe-it-h">Price history <span class="muted small">(newest first; each change is against the same supplier's previous buy in the same unit; greyed rows are outside the selected dates)</span></h4>
    <div class="tbl-wrap fe-it-hist"><table class="fe-table"><thead><tr><th>Date</th><th>Supplier</th><th>Invoice</th><th>Name on bill</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Line total</th><th class="num">Before → after</th><th class="num">Change</th><th>Branch</th></tr></thead><tbody>${histRows}</tbody></table></div>
    <h4 class="fe-it-h">Names matched as this item</h4>
    <ul class="fe-it-names">${names}</ul>
  </div>`;
  feModal(it.name, 'Item detail: every supplier, quantity and price', html);
  $('#kpiModal').classList.add('fe-wide');
  const body = $('#kpiModalBody');
  if (body) body.scrollTop = 0;
}

// ---------- entry tables, form and upload ----------
const FE_LIMIT = 300;
function feSection(book, section, rows, extra = [], { onRow, rowTitle, cells = {} } = {}) {
  const el = $(`#fe-sec-${book}-${section}`);
  if (!el) return;
  const spec = FHEntries.SECTIONS[book][section];
  const dk = spec.dateKey;
  const sorted = rows.slice().sort((a, b) => String(b[dk]).localeCompare(String(a[dk])) || (b.updatedAt || 0) - (a.updatedAt || 0));
  const shown = sorted.slice(0, FE_LIMIT);
  const head = l => l.replace(/ \(AED\)/, '').replace(/ ex-VAT/, '');
  const cell = (fd, r) => (cells[fd.key] ? cells[fd.key](r) : fd.key === 'category' && r.catBy === 'supplier' ? `<td title="A lump-sum Zoho line with no item: category taken from what this supplier usually sells">${esc(r.category)} <span class="muted small">(by supplier)</span></td>` : fd.type === 'num' ? `<td class="num">${feAmt(r[fd.key])}</td>` : `<td>${esc(r[fd.key] == null ? '' : r[fd.key])}</td>`);
  const total = spec.fields.filter(fd => fd.type === 'num' && fd.key !== 'qty' && fd.key !== 'unitCost');
  const page = book === 'acct' ? 'acctsales' : 'procsales';
  const narrowed = Object.keys(FE.sel[page]).length > 0;
  el.innerHTML = `<div class="ph fe-ph"><span>${esc(spec.label)} <span class="fe-count">${cnt(rows.length)} ${narrowed ? 'selected' : 'in range'}</span></span>
      <span class="fe-tools">
        <button type="button" class="fe-btn" data-act="add">+ Add</button>
        <button type="button" class="fe-btn" data-act="upload">Upload / paste</button>
        <button type="button" class="fe-btn ghost" data-act="template">Template</button>
        <button type="button" class="fe-btn ghost" data-act="export"${rows.length ? '' : ' disabled'}>Export CSV</button>
      </span></div>
    <p class="fe-help muted small">${esc(spec.help)}${onRow && rows.length ? ' ' + esc(rowTitle || '') + '.' : ''}</p>
    <div class="tbl-wrap fe-tw"><table class="fe-table">
      <thead><tr>${spec.fields.map(fd => `<th${fd.type === 'num' ? ' class="num"' : ''}>${esc(head(fd.label))}</th>`).join('')}${extra.map(x => `<th class="num">${esc(x.label)}</th>`).join('')}<th class="fe-act"></th></tr></thead>
      <tbody>${shown.length ? shown.map(r => `<tr data-id="${esc(r.id)}"${onRow ? ` class="fe-click" title="${esc(rowTitle || '')}"` : ''}>${spec.fields.map(fd => cell(fd, r)).join('')}${extra.map(x => `<td class="num">${x.val(r)}</td>`).join('')}<td class="fe-act">${r.readOnly ? (r.source === 'grpo' ? `<span class="fe-ro fe-ro-z" title="${esc('From the team\u2019s PO & invoice tracker (not booked in Zoho)' + (r.invoiceNo ? ': invoice ' + r.invoiceNo : ''))}">GRPO</span>` : r.source === 'zoho' ? `<span class="fe-ro fe-ro-z" title="${esc('From Zoho Books' + (r.invoiceNo ? ': bill ' + r.invoiceNo : r.account ? ': ' + r.account : ''))}">Zoho</span>` : r.source === 'inventory' ? `<span class="fe-ro" title="${esc('From the inventory count' + (r.fileName ? ' ' + r.fileName : '') + ' (Inventory tab)')}">count</span>` : r.source === 'email' ? `<span class="fe-ro fe-ro-z" title="${esc('From the platform\u2019s payment email (company mailbox)' + (r.ref ? ': ' + r.ref : ''))}">Email</span>` : r.source === 'portal' ? `<span class="fe-ro fe-ro-z" title="${esc('From the platform\u2019s partner portal' + (r.ref ? ': ' + r.ref : ''))}">Portal</span>` : r.source === 'bank' ? `<span class="fe-ro fe-ro-z" title="${esc('Bank (EIB) credit in the settlements workbook' + (r.ref ? ': ' + r.ref : ''))}">Bank</span>` : '<span class="fe-ro" title="Set under ⚙ Targets &amp; payroll">auto</span>') : '<button type="button" class="fe-ico" data-act="edit" title="Edit" aria-label="Edit">✎</button><button type="button" class="fe-ico" data-act="del" title="Delete" aria-label="Delete">✕</button>'}</td></tr>`).join('')
        + (rows.length > 1 && total.length ? `<tr class="fe-total">${spec.fields.map((fd, i) => (total.includes(fd) ? `<td class="num">${feAmt(sum(rows, x => x[fd.key] || 0))}</td>` : `<td>${i === 0 ? 'Total' : ''}</td>`)).join('')}${extra.map(x => (x.sum ? `<td class="num">${feAmt(sum(rows, x.sum))}</td>` : '<td></td>')).join('')}<td></td></tr>` : '')
        : `<tr><td colspan="${spec.fields.length + extra.length + 1}" class="fe-empty">${narrowed ? 'Nothing matches the selection. Clear it above the tiles.' : 'Nothing entered for this range yet. Use + Add, or Upload / paste from Excel.'}</td></tr>`}</tbody>
    </table>${rows.length > FE_LIMIT ? `<p class="muted small fe-more">Showing the latest ${FE_LIMIT} of ${cnt(rows.length)}. Export CSV for all of them.</p>` : ''}</div>`;
  const byId = new Map(rows.map(r => [r.id, r]));
  $$('.fe-ilink', el).forEach(a => { a.onclick = e => { e.preventDefault(); e.stopPropagation(); feDrillItem(a.dataset.item); }; });
  if (onRow) $$('tbody tr.fe-click', el).forEach(tr => { tr.onclick = e => { if (e.target.closest('.fe-act')) return; const r = byId.get(tr.dataset.id); if (r) onRow(r); }; });
  $$('.fe-btn', el).forEach(b => {
    b.onclick = () => {
      const a = b.dataset.act;
      if (a === 'add') feOpenForm(book, section, null);
      else if (a === 'upload') feOpenUpload(book, section);
      else if (a === 'template') downloadBlob(`foodhive-${section}-template.csv`, FHEntries.templateCsv(book, section), 'text/csv;charset=utf-8;');
      else if (a === 'export') {
        const [from, to] = feRange();
        const labels = spec.fields.map(fd => fd.label).concat(extra.map(x => x.label));
        const strip = h => String(h).replace(/<[^>]*>/g, '').replace(/,/g, '');
        downloadCSV(`foodhive-${section}-${from}-to-${to}.csv`, labels, sorted.map(r => Object.fromEntries(spec.fields.map(fd => [fd.label, r[fd.key] == null ? '' : r[fd.key]]).concat(extra.map(x => [x.label, strip(x.val(r))])))));
      }
    };
  });
  $$('.fe-ico', el).forEach(b => {
    b.onclick = async e => {
      e.stopPropagation();
      const r = byId.get(b.closest('tr').dataset.id);
      if (!r) return;
      if (b.dataset.act === 'edit') { feOpenForm(book, section, r); return; }
      // Delete takes a second click, so one stray click never removes a row.
      if (!b.classList.contains('confirm')) {
        b.classList.add('confirm'); b.textContent = 'Delete?';
        setTimeout(() => { if (b.isConnected) { b.classList.remove('confirm'); b.textContent = '✕'; } }, 4000);
        return;
      }
      b.disabled = true;
      try {
        await fePost({ book, section, month: FHEntries.monthOf(book, section, r), op: 'delete', ids: [r.id] });
        render();
      } catch (err) { b.disabled = false; b.textContent = '!'; b.title = 'Not deleted: ' + err.message; }
    };
  });
}

async function fePost(body) {
  const r = await pinFetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ok) throw new Error(j.error || 'HTTP ' + r.status);
  FE.docs[body.book][body.month] = j.doc;
  FE.ver++;
  if (j.index) FE.index = j.index;
  return j;
}

// Suggestions for typed fields, from what is already saved.
function feSuggest(book, section, key) {
  const vals = new Set();
  Object.values(FE.docs[book]).forEach(d => ((d && d[section]) || []).forEach(r => { if (r[key]) vals.add(r[key]); }));
  return [...vals].sort().slice(0, 300);
}
function feInput(book, section, fd, v) {
  const val = v == null ? '' : v;
  const req = fd.required ? ' required' : '';
  if (fd.type === 'date') return `<input type="date" name="${fd.key}" value="${esc(val)}"${req}>`;
  if (fd.type === 'branch' || fd.type === 'branchGroup' || fd.type === 'enum') {
    const opts = fd.type === 'branch' ? FHEntries.BRANCHES : fd.type === 'branchGroup' ? FHEntries.BRANCHES_GROUP : fd.options;
    return `<select name="${fd.key}"${req}><option value="">Choose…</option>${opts.map(o => `<option${o === val ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  }
  if (fd.type === 'num') return `<input type="number" name="${fd.key}" value="${esc(val)}" step="0.01" min="0" inputmode="decimal"${req}>`;
  const list = fd.type === 'unit' ? FHEntries.UNITS.concat(feSuggest(book, section, fd.key)) : ['supplier', 'item', 'vendor'].includes(fd.key) ? feSuggest(book, section, fd.key) : null;
  const lid = list ? `fe-dl-${fd.key}` : '';
  return `<input type="text" name="${fd.key}" value="${esc(val)}" maxlength="200"${lid ? ` list="${lid}" autocomplete="off"` : ''}${req}>${list ? `<datalist id="${lid}">${uniq(list).map(o => `<option value="${esc(o)}">`).join('')}</datalist>` : ''}`;
}
function feDefaults(book, section) {
  const [, to] = feRange();
  const day = to < feToday() ? to : feToday();
  const loc = typeof S.f.location === 'string' && S.f.location !== 'All' ? S.f.location : (Array.isArray(S.f.location) && S.f.location.length === 1 ? S.f.location[0] : '');
  const d = { location: loc };
  if (section === 'stock') d.countedOn = addDays(day.slice(0, 7) + '-01', -1);
  else if (section === 'payouts') d.receivedOn = day;
  else d.date = day;
  return d;
}

function feOpenForm(book, section, row, prefill) {
  const spec = FHEntries.SECTIONS[book][section];
  openKpiModal((row ? 'Edit: ' : 'Add: ') + spec.label, spec.help);
  const body = $('#kpiModalBody');
  const vals = row || Object.assign(feDefaults(book, section), prefill || {});
  body.innerHTML = `<form class="fe-form" id="feForm" novalidate>
      <div class="fe-fields">${spec.fields.map(fd => `<label class="fe-field${fd.key === 'note' || fd.key === 'item' ? ' wide' : ''}"><span>${esc(fd.label)}${fd.required ? ' <b>*</b>' : ''}</span>${feInput(book, section, fd, vals[fd.key])}</label>`).join('')}</div>
      <div class="fe-calc muted small" id="feCalc"></div>
      <div class="fe-form-foot">
        <span class="fe-msg" id="feMsg" role="status"></span>
        ${row ? '' : '<label class="fe-keep"><input type="checkbox" id="feKeep" checked> Add another after saving</label>'}
        <button type="submit" class="btn-yellow" id="feSave">${row ? 'Save changes' : 'Save'}</button>
      </div>
    </form>`;
  const form = $('#feForm');
  const msg = $('#feMsg');
  const read = () => {
    const raw = {};
    spec.fields.forEach(fd => {
      const v = form.elements[fd.key].value;
      raw[fd.key] = fd.type === 'num' ? (v === '' ? '' : Number(v)) : v;
    });
    return raw;
  };
  const calc = () => {
    if (section !== 'purchases') return;
    const r = read();
    $('#feCalc').textContent = r.qty && r.unitCost ? `Line total: AED ${feAmt(r.qty * r.unitCost)} ex-VAT` : '';
  };
  form.oninput = calc; calc();
  const first = form.querySelector('input,select'); if (first) first.focus();
  form.onsubmit = async e => {
    e.preventDefault();
    const raw = read();
    if (row) raw.id = row.id;
    const out = FHEntries.cleanRow(book, section, raw);
    if (out.error) { msg.className = 'fe-msg fe-bad'; msg.textContent = out.error; return; }
    const month = FHEntries.monthOf(book, section, out.row);
    const btn = $('#feSave'); btn.disabled = true;
    msg.className = 'fe-msg'; msg.textContent = 'Saving…';
    try {
      const oldMonth = row ? FHEntries.monthOf(book, section, row) : month;
      if (row && oldMonth !== month) {
        // Moved to another month: add it there, then remove the old copy.
        const moved = Object.assign({}, out.row); delete moved.id;
        await fePost({ book, section, month, op: 'upsert', rows: [moved] });
        await fePost({ book, section, month: oldMonth, op: 'delete', ids: [row.id] });
      } else {
        await fePost({ book, section, month, op: 'upsert', rows: [out.row] });
      }
      render();
      const keep = $('#feKeep');
      if (keep && keep.checked) {
        // Keep date, branch, supplier and category; clear the figures.
        spec.fields.forEach(fd => { if (fd.type === 'num' || ['item', 'note', 'ref', 'vendor'].includes(fd.key)) form.elements[fd.key].value = ''; });
        msg.className = 'fe-msg fe-ok'; msg.textContent = 'Saved. Add the next one.';
        btn.disabled = false; calc();
        const n = spec.fields.find(fd => fd.key === 'item' || fd.type === 'num');
        if (n) form.elements[n.key].focus();
      } else {
        $('#kpiModal').hidden = true;
      }
    } catch (err) {
      btn.disabled = false;
      msg.className = 'fe-msg fe-bad'; msg.textContent = 'Not saved: ' + err.message;
    }
  };
}

// ⚙ Targets & payroll: the food-cost target and the monthly payroll rows,
// saved for everyone (finance_settings.json). A pay change is a new row with
// its own "from" month, so earlier months keep their amount.
function feOpenSettings() {
  openKpiModal('Targets & payroll', 'Saved for everyone. The food-cost target is also the estimate used for any branch-month with no food purchases entered. Payroll is a company total per month, split between the kitchens by each month\'s Net Sales share.');
  const body = $('#kpiModalBody');
  const st = JSON.parse(JSON.stringify(FE.settings));
  const draw = msg => {
    body.innerHTML = `<form class="fe-form" id="feSetForm" novalidate>
      <div class="fe-fields">
        <label class="fe-field"><span>Food cost target (% of Net Sales) <b>*</b></span><input type="number" name="target" min="1" max="99" step="0.1" value="${esc((st.foodCostTarget * 100).toFixed(1))}" required></label>
      </div>
      <h4 class="fe-set-h">Monthly payroll (company total, AED)</h4>
      <table class="fe-table fe-pay"><thead><tr><th>From month</th><th class="num">Monthly payroll</th><th></th></tr></thead><tbody>
        ${st.payroll.map((r, i) => `<tr><td><input type="month" data-i="${i}" data-f="from" value="${esc(r.from)}" required></td><td class="num"><input type="number" data-i="${i}" data-f="monthly" min="0" step="0.01" value="${esc(r.monthly)}" required></td><td class="fe-act"><button type="button" class="fe-ico" data-rm="${i}" title="Remove this row" aria-label="Remove">✕</button></td></tr>`).join('')}
      </tbody></table>
      <button type="button" class="fe-btn ghost" id="feAddPay">+ Pay change from a month</button>
      <div class="fe-form-foot"><span class="fe-msg" id="feSetMsg" role="status">${msg || ''}</span><button type="submit" class="btn-yellow" id="feSetSave">Save</button></div>
    </form>`;
    const read = () => {
      st.foodCostTarget = (+body.querySelector('[name="target"]').value || 0) / 100;
      $$('[data-f]', body).forEach(inp => { st.payroll[+inp.dataset.i][inp.dataset.f] = inp.dataset.f === 'monthly' ? (inp.value === '' ? NaN : +inp.value) : inp.value; });
    };
    $$('[data-rm]', body).forEach(b => { b.onclick = () => { read(); st.payroll.splice(+b.dataset.rm, 1); draw(); }; });
    $('#feAddPay').onclick = () => { read(); st.payroll.push({ from: feMonthNow(), monthly: st.payroll.length ? st.payroll[st.payroll.length - 1].monthly : 0 }); draw(); };
    $('#feSetForm').onsubmit = async e => {
      e.preventDefault();
      read();
      const msgEl = $('#feSetMsg');
      const err = FHEntries.validateSettings(st);
      if (err) { msgEl.className = 'fe-msg fe-bad'; msgEl.textContent = err; return; }
      $('#feSetSave').disabled = true;
      msgEl.className = 'fe-msg'; msgEl.textContent = 'Saving…';
      try {
        const r = await pinFetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings: st }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ok) throw new Error(j.error || 'HTTP ' + r.status);
        FE.settings = Object.assign({}, j.settings, FE.settings.payrollActual ? { payrollActual: FE.settings.payrollActual, payrollActualAt: FE.settings.payrollActualAt } : {});
        render();
        $('#kpiModal').hidden = true;
      } catch (er) {
        $('#feSetSave').disabled = false;
        msgEl.className = 'fe-msg fe-bad'; msgEl.textContent = 'Not saved: ' + er.message;
      }
    };
  };
  draw();
}

function feOpenUpload(book, section) {
  const spec = FHEntries.SECTIONS[book][section];
  openKpiModal('Upload: ' + spec.label, 'Paste cells copied from Excel with the header row, or choose a .csv or .xlsx file. Columns are matched by header name; the Template button shows them.');
  const body = $('#kpiModalBody');
  body.innerHTML = `<div class="fe-up">
      <div class="fe-up-row">
        <label class="btn-yellow fe-file">Choose file<input type="file" id="feFile" accept=".csv,.tsv,.txt,.xlsx,.xls" hidden></label>
        <span class="muted small" id="feFileName">or paste below</span>
        <button type="button" class="fe-btn ghost" id="feTpl">Download template</button>
      </div>
      <textarea id="fePaste" rows="6" spellcheck="false" placeholder="${esc(spec.fields.map(fd => fd.label).join('\t'))}"></textarea>
      <div class="fe-up-row"><button type="button" class="btn-yellow" id="feCheck">Check rows</button></div>
      <div id="feUpOut"></div>
    </div>`;
  $('#feTpl').onclick = () => downloadBlob(`foodhive-${section}-template.csv`, FHEntries.templateCsv(book, section), 'text/csv;charset=utf-8;');
  $('#feCheck').onclick = () => fePreview(book, section, FHEntries.parseTable($('#fePaste').value));
  $('#feFile').onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    $('#feFileName').textContent = file.name;
    try {
      let table;
      if (/\.xlsx?$/i.test(file.name)) {
        if (typeof XLSX === 'undefined') throw new Error('The Excel reader did not load; save the sheet as CSV instead');
        const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
        table = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
      } else {
        table = FHEntries.parseTable(await file.text());
      }
      fePreview(book, section, table);
    } catch (err) {
      $('#feUpOut').innerHTML = `<p class="fe-bad">Could not read ${esc(file.name)}: ${esc(err.message)}</p>`;
    }
  };
}

async function fePreview(book, section, table) {
  const out = $('#feUpOut');
  const res = FHEntries.rowsFromTable(book, section, table);
  if (res.error) { out.innerHTML = `<p class="fe-bad">${esc(res.error)}</p>`; return; }
  if (!res.items.length) { out.innerHTML = '<p class="fe-bad">No rows under the header.</p>'; return; }
  out.innerHTML = '<p class="muted small">Checking against saved entries…</p>';
  const months = uniq(res.items.filter(i => i.row).map(i => FHEntries.monthOf(book, section, i.row)));
  try { await feFetch(book, months); } catch (e) { out.innerHTML = `<p class="fe-bad">Could not load saved entries to check duplicates: ${esc(e.message)}</p>`; return; }
  const saved = new Set();
  months.forEach(m => ((FE.docs[book][m] && FE.docs[book][m][section]) || []).forEach(r => saved.add(FHEntries.dupKey(section, r))));
  const seen = new Set();
  res.items.forEach(i => {
    if (!i.row) return;
    const k = FHEntries.dupKey(section, i.row);
    if (section === 'stock') { if (saved.has(k)) i.note = 'Replaces the saved count'; }
    else if (saved.has(k)) i.dup = 'Already saved';
    else if (seen.has(k)) i.dup = 'Repeated in this upload';
    seen.add(k);
  });
  const ok = res.items.filter(i => i.row && !i.dup), dups = res.items.filter(i => i.dup), bad = res.items.filter(i => i.error);
  const spec = FHEntries.SECTIONS[book][section];
  const show = res.items.slice(0, 200);
  out.innerHTML = `<p class="fe-up-sum"><b>${ok.length}</b> ready · <b>${dups.length}</b> duplicate${dups.length === 1 ? '' : 's'} · <b class="${bad.length ? 'fe-bad' : ''}">${bad.length}</b> with errors</p>
    ${dups.length ? '<label class="fe-keep"><input type="checkbox" id="feDupAlso"> Save duplicates too</label>' : ''}
    <div class="tbl-wrap fe-up-tw"><table class="fe-table"><thead><tr><th>Line</th><th>Check</th>${spec.fields.map(fd => `<th>${esc(fd.label.replace(/ \(AED\)/, ''))}</th>`).join('')}</tr></thead><tbody>${
      show.map(i => `<tr class="${i.error ? 'fe-row-bad' : i.dup ? 'fe-row-dup' : ''}"><td>${i.line}</td><td class="fe-chk">${i.error ? `<span class="fe-bad">${esc(i.error)}</span>` : i.dup ? `<span class="fe-warn">${esc(i.dup)}</span>` : `<span class="fe-ok">OK${i.note ? ' · ' + esc(i.note) : ''}</span>`}</td>${spec.fields.map(fd => `<td>${esc(i.raw[fd.key] == null ? '' : i.raw[fd.key])}</td>`).join('')}</tr>`).join('')
    }</tbody></table></div>
    ${res.items.length > 200 ? `<p class="muted small">Showing the first 200 of ${res.items.length} rows.</p>` : ''}
    <div class="fe-form-foot"><span class="fe-msg" id="feUpMsg" role="status"></span><button type="button" class="btn-yellow" id="feUpSave"${ok.length || dups.length ? '' : ' disabled'}>Save ${ok.length} row${ok.length === 1 ? '' : 's'}</button></div>`;
  const dupBox = $('#feDupAlso');
  const btn = $('#feUpSave');
  const pick = () => res.items.filter(i => i.row && (!i.dup || (dupBox && dupBox.checked)));
  if (dupBox) dupBox.onchange = () => { const n = pick().length; btn.textContent = `Save ${n} row${n === 1 ? '' : 's'}`; btn.disabled = !n; };
  btn.onclick = async () => {
    const rows = pick().map(i => i.row);
    if (!rows.length) return;
    btn.disabled = true;
    const msg = $('#feUpMsg');
    const byMonth = {};
    rows.forEach(r => { const m = FHEntries.monthOf(book, section, r); (byMonth[m] = byMonth[m] || []).push(r); });
    let done = 0;
    try {
      for (const [m, list] of Object.entries(byMonth)) {
        for (let i = 0; i < list.length; i += FHEntries.MAX_POST_ROWS) {
          const part = list.slice(i, i + FHEntries.MAX_POST_ROWS);
          msg.className = 'fe-msg'; msg.textContent = `Saving ${done + part.length} of ${rows.length}…`;
          await fePost({ book, section, month: m, op: 'upsert', rows: part });
          done += part.length;
        }
      }
      msg.className = 'fe-msg fe-ok'; msg.textContent = `Saved ${done} row${done === 1 ? '' : 's'}.`;
      btn.textContent = 'Saved';
      render();
    } catch (e) {
      msg.className = 'fe-msg fe-bad'; msg.textContent = `Saved ${done} of ${rows.length}; stopped: ${e.message}`;
      btn.disabled = false;
      render();
    }
  };
}

// ---------- HR (#hr): staff, pay and compliance from the salary sheet ----------
// Rules in public/hr.js (FHHR). The data is read and written only with the
// HR PIN (api/hr.js); the PIN is kept for this browser session only. The
// salary sheet is parsed here, in the browser, and only the cleaned roster
// is sent: bank, passport, Emirates ID, MOL and mobile numbers never leave
// the computer (each becomes "on file" + its last 4 characters).
const HR = { roster: null, state: 'locked', error: '', month: null, loading: false };
// The PIN is kept in this page's memory only (user, 5 Dec 2026): every
// refresh, new tab or Lock asks for it again. PINs older versions saved in
// the browser are wiped on load.
let hrPinMem = '';
try { localStorage.removeItem('fh_hr_pin_v2'); sessionStorage.removeItem('fh_hr_pin'); } catch (_) { /* storage blocked */ }
const hrPin = () => hrPinMem;
const hrSetPin = p => { hrPinMem = p ? String(p) : ''; };
// ---------- Dashboard PIN lock ----------
// Finance, HR (except Attendance & Salary), Reports and Data pages need the
// PIN (the HR PIN, env HR_PIN). One unlock opens them all until the page is
// refreshed or locked (hrPin, memory only). The APIs behind them (/api/entries, /api/accounting,
// /api/ops-review, /api/hr) check it too (api/_lib/pin.js), so the lock is
// not only on screen.
const PIN_PAGES = new Set(['finance', 'commission', 'ebitda', 'acctsales', 'expenses', 'procsales', 'procpos', 'payables', 'inventory', 'itemcost', 'hr', 'hrdocs', 'exec', 'weekly', 'hrdeck', 'pnlreport', 'sources', 'export', 'defs']);
const pinLocked = page => PIN_PAGES.has(page) && !hrPin();
// fetch with the PIN header. No PIN: rejects without a request. A 401 means
// the stored PIN is wrong (changed on the server): it is forgotten and the
// page locks.
function pinFetch(url, opts = {}) {
  const pin = hrPin();
  if (!pin) return Promise.reject(new Error('Locked: enter the PIN'));
  return fetch(url, Object.assign({}, opts, { headers: Object.assign({}, opts.headers || {}, { 'X-HR-Pin': pin }) })).then(r => {
    if (r.status === 401) { pinLock(); throw new Error('Wrong PIN'); }
    return r;
  });
}
function pinUi() {
  const locked = !hrPin();
  document.body.classList.toggle('pin-locked', locked);
  const b = $('#navLock');
  if (b) b.hidden = locked;
}
function pinLock() {
  hrSetPin('');
  HR.roster = null; HR.state = 'locked'; HR.error = '';
  S.zoho = null;
  pinUi();
  if (PIN_PAGES.has(S.page) || S.page === 'hrattend') show(S.page);
}
// After an unlock: drop anything a locked request cached as empty and load
// the Zoho figures the pages need.
function pinUnlocked() {
  feSettingsReq = null; feIndexReq = null; S.opsReview = null; wkLoading = null;
  if (FE.zoho.pos && FE.zoho.pos.error) FE.zoho.pos = null;
  pinFetch('/api/accounting').then(r => r.json()).then(z => { S.zoho = z; FE.ver++; if (PIN_PAGES.has(S.page)) render(); }).catch(() => {});
  pinUi();
  show(S.page);
}
const PIN_TITLES = { finance: 'Finance Overview', commission: 'Platform Costs', ebitda: 'Profit & Loss', acctsales: 'Cash & Receivables', expenses: 'Expenses & Budget', procsales: 'Purchasing', procpos: 'POs & Invoices', payables: 'Payables & Terms', inventory: 'Inventory & COGS', hr: 'Staff & Payroll', hrdocs: 'Staff Documents', exec: 'Executive Summary', weekly: 'Weekly Ops Metrics', hrdeck: 'HR Review', sources: 'Data Sources', export: 'Data Export', defs: 'Definitions' };
function renderPinGate() {
  const g = $('#pin-gate');
  if (!g) return;
  g.innerHTML = `<div class="pin-card"><div class="pin-ico" aria-hidden="true">🔒</div><h3>${esc(PIN_TITLES[S.page] || 'This page')} is locked</h3>
    <p class="muted small">Finance, HR, Reports and Data pages need the dashboard PIN. It is asked again after every refresh; <b>Lock</b> in the menu locks at once. Attendance &amp; Salary stays open.</p>
    <form class="hr-pin" id="pinForm"><input type="password" inputmode="numeric" autocomplete="off" placeholder="PIN" aria-label="PIN" required minlength="6"><button type="submit" class="btn-yellow">Unlock</button></form>
    <p class="small" id="pinMsg"></p></div>`;
  const f = $('#pinForm'), msg = $('#pinMsg');
  f.querySelector('input').focus();
  f.onsubmit = async e => {
    e.preventDefault();
    const pin = f.querySelector('input').value.trim(), btn = f.querySelector('button');
    btn.disabled = true; msg.textContent = 'Checking…'; msg.className = 'small muted';
    try {
      const r = await fetch('/api/hr?ping=1', { cache: 'no-store', headers: { 'X-HR-Pin': pin } });
      const j = await r.json().catch(() => ({}));
      if (r.ok) { hrSetPin(pin); pinUnlocked(); return; }
      msg.textContent = r.status === 401 ? 'Wrong PIN' : (j.error || 'Could not check the PIN (HTTP ' + r.status + ')');
    } catch (_) { msg.textContent = 'Could not reach the server'; }
    msg.className = 'small fe-bad'; btn.disabled = false; f.querySelector('input').select();
  };
}

async function hrFetch(method, body) {
  const r = await fetch('/api/hr', { method, cache: 'no-store', headers: Object.assign({ 'X-HR-Pin': hrPin() }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, j };
}
async function hrLoad() {
  if (HR.loading) return;
  HR.loading = true;
  try {
    const { status, j } = await hrFetch('GET');
    if (status === 200) { HR.roster = j.roster || null; HR.state = 'open'; HR.error = ''; }
    else { HR.state = status === 503 ? 'unset' : 'locked'; HR.error = j.error || 'HTTP ' + status; if (status === 401) hrSetPin(''); }
  } catch (e) { HR.error = e.message; }
  HR.loading = false;
  if (HR.state === 'open') { hxLoad(); haLoad(); }
  if (['hr', 'hrdeck', 'hrdocs', 'hrattend'].includes(S.page)) render();
}
// Staff are split by where they work (p.location: Motor City / Jaddaf, picked
// on the dashboard, else from the team sheet; FHHR.applyLocations). The Branch
// filter narrows by it; staff with no location show only under All.
const hrInTeam = p => eq(p.location || '', S.f.location);
function hrScoped() {
  const r = HR.roster;
  if (!r) return null;
  const all = (S.f.location || 'All') === 'All';
  return Object.assign({}, r, { staff: r.staff.filter(hrInTeam), unmatched: (r.unmatched || []).filter(u => eq(FHHR.teamLocation(u.team), S.f.location)), sheetTotals: all ? r.sheetTotals : null });
}
const HR_NOLOC = 'No location';
const hrLocName = p => p.location || HR_NOLOC;
// People in location order: Motor City, Jaddaf, then no location.
function hrByLocation(list, locOf = p => p.location || '') {
  return FHHR.LOCATIONS.concat('').map(loc => ({ loc, label: loc || HR_NOLOC, items: list.filter(x => (locOf(x) || '') === loc) })).filter(g => g.items.length);
}
async function hrSetLocation(staffIds, location) {
  const { status, j } = await hrFetch('POST', { setLocation: { staffIds, location } }).catch(e => ({ status: 0, j: { error: e.message } }));
  if (status === 401) { HR.state = 'locked'; hrSetPin(''); render(); }
  if (status !== 200) throw new Error(j.error || 'Not saved (' + status + ')');
  const m = j.locations || {};
  HR.roster.staff.forEach(p => { p.location = m[p.id] || FHHR.teamLocation(p.team); p.locationSet = !!m[p.id]; });
  HA.staff = (HA.staff || []).map(p => { const q = HR.roster.staff.find(x => x.id === p.id); return q ? Object.assign({}, p, { location: q.location }) : p; });
}
const hrLocOptions = cur => `<option value=""${cur ? '' : ' selected'}>${HR_NOLOC}</option>${FHHR.LOCATIONS.map(l => `<option${l === cur ? ' selected' : ''}>${l}</option>`).join('')}`;
// Pick a location for many people at once (opens on the staff with none).
function hrAssignLocations(onlyMissing = true) {
  const list = HR.roster.staff.filter(p => !onlyMissing || !p.location).sort((a, b) => FHHR.fullName(a).localeCompare(FHHR.fullName(b)));
  feModal('Assign location', `Where each person works. Saved for everyone; a new salary sheet keeps it.${onlyMissing ? ' Showing the staff with no location.' : ''}`, `<form class="hx-form hr-locform" id="hrLocForm">
    <table class="fe-table"><thead><tr><th>Employee</th><th>Team sheet</th><th>Location</th></tr></thead><tbody>${list.map(p => `<tr><td>${esc(FHHR.fullName(p))} <span class="muted small">${esc(p.id)}</span></td><td class="muted">${esc([p.team, p.station].filter(Boolean).join(' · ') || '–')}</td><td><select name="${esc(p.id)}">${hrLocOptions(p.location)}</select></td></tr>`).join('') || '<tr><td colspan="3" class="fe-empty">Everyone has a location.</td></tr>'}</tbody></table>
    <div class="hx-row"><button type="submit" class="btn-yellow">Save</button>${onlyMissing ? '<button type="button" class="fe-link" id="hrLocAll">Show everyone</button>' : ''}<span class="small" id="hrLocMsg"></span></div></form>`);
  const all = $('#hrLocAll'); if (all) all.onclick = () => hrAssignLocations(false);
  $('#hrLocForm').onsubmit = async e => {
    e.preventDefault();
    const msg = $('#hrLocMsg'), by = {};
    new FormData(e.target).forEach((v, id) => { const p = HR.roster.staff.find(x => x.id === id); if (p && (p.location || '') !== v) (by[v] = by[v] || []).push(id); });
    if (!Object.keys(by).length) { $('#kpiModal').hidden = true; return; }
    msg.className = 'small muted'; msg.textContent = 'Saving…';
    try { for (const [loc, ids] of Object.entries(by)) await hrSetLocation(ids, loc); } catch (err) { msg.className = 'small fe-bad'; msg.textContent = err.message; return; }
    $('#kpiModal').hidden = true; render();
  };
}
// Net Sales per month for the same branches (cancelled orders left out).
// A month the order history only partly covers (it starts 17 Aug 2026) has
// no figure: a full month's pay against half a month's sales read 559%.
function hrNetByMonth() {
  const out = {};
  let first = '9999';
  S.orders.forEach(o => { if (o.cancelled || !eq(o.location, S.f.location)) return; const d = dkey(o.receivedAt); if (d < first) first = d; const m = d.slice(0, 7); out[m] = (out[m] || 0) + (o.netSales || 0); });
  if (first.slice(8) > '02' && out[first.slice(0, 7)] != null) delete out[first.slice(0, 7)];
  return out;
}
const hrDoc = f => (f && f.onFile ? `<span class="fe-ok" title="On file">✓</span> <span class="muted small">••${esc(f.last4)}</span>` : '<span class="fe-bad">✗ missing</span>');
const hrDate = d => (d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '–');

// ---- HR page clicks: role/team selection, tile breakdowns, employee profile ----
// A role or team picked on a chart narrows tiles, checks and tables to those
// staff (HR.sel); the charts keep showing everyone with the rest dimmed.
// ---- Dashboard corrections: role, station, paid per month (POST /api/hr { edit }) ----
async function hrEdit(edit) {
  const { status, j } = await hrFetch('POST', { edit }).catch(e => ({ status: 0, j: { error: e.message } }));
  if (status === 401) { HR.state = 'locked'; hrSetPin(''); render(); }
  if (status !== 200) throw new Error(j.error || 'Not saved (' + status + ')');
  const i = HR.roster.staff.findIndex(x => x.id === edit.staffId);
  if (i >= 0 && j.person) HR.roster.staff[i] = Object.assign({}, j.person, { location: HR.roster.staff[i].location, locationSet: HR.roster.staff[i].locationSet });
  feRefresh().catch(() => {}); // finance pages read payroll from /api/entries?settings=1
}
// Every role / station in use, most used first (the roles chart's order).
function hrChoices(k) {
  const c = {};
  HR.roster.staff.forEach(p => { const v = p[k] || ''; if (v) c[v] = (c[v] || 0) + 1; });
  return Object.entries(c).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(x => x[0]);
}
const HR_NEW = '__new__';
function hrPickHtml(p, k) {
  const cur = p[k] || '', list = hrChoices(k);
  const tip = p.edited && p.edited[k] ? `Edited on the dashboard (sheet: ${p.sheet[k] || '–'})` : 'From the salary sheet';
  return `<select class="hr-pick${p.edited && p.edited[k] ? ' hr-edited' : ''}" data-pick="${esc(p.id)}|${k}" title="${esc(tip)}" aria-label="${k === 'role' ? 'Role' : 'Station'} of ${esc(FHHR.fullName(p))}">${k === 'station' ? `<option value=""${cur ? '' : ' selected'}>–</option>` : ''}${list.map(v => `<option${v === cur ? ' selected' : ''}>${esc(v)}</option>`).join('')}<option value="${HR_NEW}">+ New ${k}…</option></select>`;
}
function hrWirePicks(box) {
  $$('select.hr-pick', box).forEach(sel => {
    sel.onclick = e => e.stopPropagation();
    sel.onchange = async () => {
      const [id, k] = sel.dataset.pick.split('|');
      const p = HR.roster.staff.find(x => x.id === id);
      if (sel.value === HR_NEW) {
        // Inline text box instead of a browser prompt.
        const inp = document.createElement('input');
        inp.type = 'text'; inp.maxLength = k === 'role' ? 60 : 40; inp.className = 'hr-pick-new'; inp.placeholder = `New ${k}`;
        sel.replaceWith(inp); inp.focus();
        inp.onclick = e => e.stopPropagation();
        let done = false;
        const finish = async ok => { if (done) return; done = true; const v = inp.value.trim(); if (!ok || !v) { render(); return; } inp.disabled = true; try { await hrEdit({ staffId: id, [k]: v }); } catch (err) { inp.title = err.message; inp.classList.add('fe-bad'); done = false; inp.disabled = false; return; } render(); };
        inp.onkeydown = e => { if (e.key === 'Enter') finish(true); else if (e.key === 'Escape') finish(false); };
        inp.onblur = () => finish(true);
        return;
      }
      sel.disabled = true;
      try { await hrEdit({ staffId: id, [k]: sel.value }); render(); } catch (err) { sel.disabled = false; sel.title = err.message; sel.classList.add('fe-bad'); if (p) sel.value = p[k] || ''; }
    };
  });
}
// A Pay by Month cell turns into a number box: Enter or leaving saves, Esc
// cancels; empty goes back to the sheet's amount.
function hrEditPay(td) {
  if (td.querySelector('input')) return;
  const [id, m] = td.dataset.pay.split('|');
  const p = HR.roster.staff.find(x => x.id === id); if (!p) return;
  const inp = document.createElement('input');
  inp.type = 'number'; inp.step = '0.01'; inp.min = '0'; inp.className = 'hr-pay-in';
  inp.value = p.paid[m] == null ? '' : p.paid[m];
  inp.setAttribute('aria-label', `Paid to ${FHHR.fullName(p)} in ${FHHR.monthLabel(m)}`);
  td.textContent = ''; td.appendChild(inp); inp.focus(); inp.select();
  let done = false;
  const finish = async save => {
    if (done) return; done = true;
    const raw = inp.value.trim();
    const v = raw === '' ? null : Number(raw);
    if (!save || (v != null && (!isFinite(v) || v < 0)) || v === (p.paid[m] == null ? null : p.paid[m])) { render(); return; }
    inp.disabled = true;
    try { await hrEdit({ staffId: id, paid: { [m]: raw === '' ? null : Math.round(v * 100) / 100 } }); } catch (err) { done = false; inp.disabled = false; inp.title = err.message; inp.classList.add('fe-bad'); return; }
    render();
  };
  inp.onkeydown = e => { if (e.key === 'Enter') finish(true); else if (e.key === 'Escape') finish(false); };
  inp.onblur = () => finish(true);
}
const hrSelOk = p => !HR.sel || (HR.sel.kind === 'role' ? (p.role || '(no role)') === HR.sel.value : hrLocName(p) === HR.sel.value);
function hrSelect(kind, value) {
  HR.sel = HR.sel && HR.sel.kind === kind && HR.sel.value === value ? null : { kind, value };
  setTimeout(render, 0); // never inside Chart.js's own click handler
}
// Make a drawn chart clickable by label; dims the labels not picked.
function hrChartClick(id, kind, rows, palette) {
  const ch = charts[id]; if (!ch) return;
  const picked = HR.sel && HR.sel.kind === kind ? HR.sel.value : null;
  const ds = ch.data.datasets[0];
  ds.backgroundColor = rows.map((r, i) => (picked && r.k !== picked ? '#e6e6e6' : palette ? palette[i % palette.length] : picked ? K : Y));
  ch.options.onClick = (e, els) => { const el = els && els[0]; if (el) hrSelect(kind, rows[el.index].k); };
  ch.options.onHover = (e, els) => { if (e.native && e.native.target) e.native.target.style.cursor = els && els.length ? 'pointer' : 'default'; };
  ch.update('none');
}
// A people table in the modal; rows open the employee profile.
function hrPeopleModal(title, sub, people, cols, foot, open) {
  const html = `<div class="tbl-wrap hr-mw"><table class="fe-table"><thead><tr><th>Employee</th>${cols.map(c => `<th${c.num ? ' class="num"' : ''}>${c.label}</th>`).join('')}</tr></thead><tbody>${
    people.length ? people.map((p, i) => `<tr class="fe-click" data-i="${i}" title="Open ${esc(FHHR.fullName(p))}"><td><b>${esc(FHHR.fullName(p))}</b> <span class="muted small">${esc(p.id)}</span></td>${cols.map(c => `<td${c.num ? ' class="num"' : ''}>${c.val(p)}</td>`).join('')}</tr>`).join('')
      : `<tr><td colspan="${cols.length + 1}" class="fe-empty">Nobody.</td></tr>`}${foot ? `<tr class="fe-total"><td>Total</td>${cols.map(c => `<td${c.num ? ' class="num"' : ''}>${c.total ? c.total(people) : ''}</td>`).join('')}</tr>` : ''}</tbody></table></div>
    <p class="muted small">Click a person for ${open ? 'their month' : 'their profile'}.</p>`;
  feModal(title, sub, html, open || (p => hrPerson(p.id)), people);
}
// Tile breakdowns.
function hrDrill(kind, ctx) {
  const { m, staff, active, today, totals, net } = ctx;
  const ml = FHHR.monthLabel(m);
  const doc = d => (p => hrDoc(p.docs[d]));
  const pkgCols = [{ label: 'Role', val: p => esc(p.role) }, { label: 'Location', val: p => esc(hrLocName(p)) }, { label: 'Joined', val: p => hrDate(p.joiningDate) }, { label: 'Package', num: true, val: p => feAmt(p.total), total: L => feAmt(sum(L, p => p.total)) }];
  const byName = L => L.slice().sort((a, b) => FHHR.fullName(a).localeCompare(FHHR.fullName(b)));
  const paidCell = p => { const v = p.paid[m], e = FHHR.expectedPay(p, m); const ok = e.kind === 'before' ? !(v > 0) : v != null && e.amounts.some(a => Math.abs(a - v) <= 1); return `<span class="${ok ? '' : 'fe-bad'}">${v == null ? 'not recorded' : feAmt(v)}</span>`; };
  const expCell = p => { const e = FHHR.expectedPay(p, m); return e.kind === 'before' ? '–' : e.amounts.map(feAmt).join(' or ') + (e.kind === 'joiner' && e.amounts.some(a => a < p.total - 1) ? ' <span class="muted small">pro-rata</span>' : ''); };
  const D = {
    headcount: () => hrPeopleModal('Headcount', `${active.length} staff on board at the end of ${ml}`, byName(active), pkgCols, true),
    joiners: () => hrPeopleModal('New joiners', `Joined in ${ml}; joining-month pay is pro-rata`, active.filter(p => p.joiningDate >= m + '-01'), [{ label: 'Role', val: p => esc(p.role) }, { label: 'Joined', val: p => hrDate(p.joiningDate) }, { label: 'Package', num: true, val: p => feAmt(p.total) }, { label: 'Expected', num: true, val: expCell }, { label: 'Paid', num: true, val: paidCell }]),
    tenure: () => hrPeopleModal('Service', `As of ${hrDate(today)}, longest first`, active.slice().sort((a, b) => a.joiningDate.localeCompare(b.joiningDate)), [{ label: 'Joined', val: p => hrDate(p.joiningDate) }, { label: 'Service', num: true, val: p => (FHHR.serviceDays(p, today) / 30.4375).toFixed(1) + ' mo' }, { label: 'Probation ends', val: p => hrDate(FHHR.probationEnd(p)) }]),
    paid: () => hrPeopleModal(`Paid in ${ml}`, 'Each person against the package or the pro-rata joining month; red differs', byName(staff.filter(p => p.paid[m] != null || FHHR.activeIn(p, m))), [{ label: 'Package', num: true, val: p => feAmt(p.total), total: L => feAmt(sum(L, p => p.total)) }, { label: 'Expected', num: true, val: expCell }, { label: 'Paid', num: true, val: paidCell, total: L => feAmt(sum(L, p => +p.paid[m] || 0)) }], true),
    package: () => hrPeopleModal('Monthly package', `Staff on board at the end of ${ml}, highest first`, active.slice().sort((a, b) => b.total - a.total), [{ label: 'Basic', num: true, val: p => feAmt(p.basic), total: L => feAmt(sum(L, p => p.basic)) }, { label: 'Housing', num: true, val: p => feAmt(p.housing), total: L => feAmt(sum(L, p => p.housing)) }, { label: 'Travel', num: true, val: p => feAmt(p.travel), total: L => feAmt(sum(L, p => p.travel)) }, { label: 'Other', num: true, val: p => feAmt(p.other), total: L => feAmt(sum(L, p => p.other)) }, { label: 'Package', num: true, val: p => `<b>${feAmt(p.total)}</b>`, total: L => feAmt(sum(L, p => p.total)) }], true),
    pct: () => {
      const months = ctx.months;
      feModal('Payroll % of Net Sales', 'Pay recorded on the salary sheet against Net Sales of the same kitchens; click a month to show it', `<table class="fe-table"><thead><tr><th>Month</th><th class="num">Staff</th><th class="num">Paid</th><th class="num">Net Sales</th><th class="num">Payroll %</th></tr></thead><tbody>${months.map((mm, i) => `<tr class="fe-click" data-i="${i}"><td>${FHHR.monthLabel(mm)}${mm === m ? ' <span class="muted small">(shown)</span>' : ''}</td><td class="num">${staff.filter(p => FHHR.activeIn(p, mm)).length}</td><td class="num">${feAmt(totals[mm])}</td><td class="num">${net[mm] ? feAmt(net[mm]) : '–'}</td><td class="num">${net[mm] ? `<b class="${totals[mm] / net[mm] > 0.3 ? 'fe-bad' : ''}">${pc(totals[mm] / net[mm], 1)}</b>` : '<span class="muted">part month</span>'}</td></tr>`).join('')}</tbody></table><p class="muted small">Order history starts 17 Aug 2026, so a month it covers only in part has no %. Delivery kitchens usually run staff cost at 20–30% of net sales.</p>`, mm => { HR.month = mm; $('#kpiModal').hidden = true; render(); }, months);
    },
    iban: () => hrPeopleModal('Missing IBAN (WPS)', 'Salary cannot be paid through WPS without a bank IBAN', staff.filter(p => !p.docs.iban.onFile), [{ label: 'Joined', val: p => hrDate(p.joiningDate) }, { label: 'IBAN', val: doc('iban') }, { label: 'Visa', val: p => esc(p.visaStatus || '–') }]),
    visa: () => hrPeopleModal('Visa pending', 'Visa status other than "Done"', staff.filter(p => p.visaStatus && !/^done$/i.test(p.visaStatus)), [{ label: 'Joined', val: p => hrDate(p.joiningDate) }, { label: 'Visa', val: p => `<span class="fe-warn">${esc(p.visaStatus)}</span>` }, { label: 'Emirates ID', val: doc('eid') }, { label: 'MOL', val: doc('mol') }]),
    eid: () => hrPeopleModal('Missing Emirates ID', 'No Emirates ID number on the sheet', staff.filter(p => !p.docs.eid.onFile), [{ label: 'Joined', val: p => hrDate(p.joiningDate) }, { label: 'Visa', val: p => esc(p.visaStatus || '–') }, { label: 'Emirates ID', val: doc('eid') }]),
    mol: () => hrPeopleModal('Missing MOL', 'No MOL (work permit) number on the sheet', staff.filter(p => !p.docs.mol.onFile), [{ label: 'Joined', val: p => hrDate(p.joiningDate) }, { label: 'Visa', val: p => esc(p.visaStatus || '–') }, { label: 'MOL', val: doc('mol') }]),
    gratuity: () => hrPeopleModal('Gratuity accrued (estimate)', `Basic ÷ 30 × 21 days a year for the first 5 years, 30 days after, at most 2 years' pay; as of ${hrDate(today)}`, active.slice().sort((a, b) => FHHR.gratuity(b, today) - FHHR.gratuity(a, today)), [{ label: 'Basic', num: true, val: p => feAmt(p.basic) }, { label: 'Service', num: true, val: p => FHHR.serviceDays(p, today) + ' days' }, { label: 'Gratuity', num: true, val: p => `<b>${feAmt(FHHR.gratuity(p, today))}</b>`, total: L => feAmt(sum(L, p => FHHR.gratuity(p, today))) }], true),
    leave: () => hrPeopleModal('Leave accrued (estimate)', `30 days a year on basic + housing, none taken, as of ${hrDate(today)}`, active.slice().sort((a, b) => FHHR.leaveValue(b, today) - FHHR.leaveValue(a, today)), [{ label: 'Basic + housing', num: true, val: p => feAmt(p.basic + p.housing) }, { label: 'Days', num: true, val: p => FHHR.leaveDays(p, today).toFixed(1), total: L => sum(L, p => FHHR.leaveDays(p, today)).toFixed(1) }, { label: 'Value', num: true, val: p => `<b>${feAmt(FHHR.leaveValue(p, today))}</b>`, total: L => feAmt(sum(L, p => FHHR.leaveValue(p, today))) }], true),
    probation: () => hrPeopleModal('In probation', `6 months from joining; soonest first, as of ${hrDate(today)}`, active.filter(p => (FHHR.probationEnd(p) || '') > today).sort((a, b) => FHHR.probationEnd(a).localeCompare(FHHR.probationEnd(b))), [{ label: 'Joined', val: p => hrDate(p.joiningDate) }, { label: 'Probation ends', val: p => hrDate(FHHR.probationEnd(p)) }, { label: 'Days left', num: true, val: p => { const d = Math.round((Date.parse(FHHR.probationEnd(p)) - Date.parse(today)) / 864e5); return `<span class="${d <= 30 ? 'fe-warn' : ''}">${d}</span>`; } }])
  };
  return D[kind];
}
// One employee: profile, pay by month against what was expected, documents,
// estimates and every check about them.
function hrPerson(id) {
  const p = HR.roster && HR.roster.staff.find(x => x.id === id);
  if (!p) return;
  const today = dkey(Date.now());
  const months = HR.roster.months || [];
  const pe = FHHR.probationEnd(p);
  const split = k => (p.total ? pc(p[k] / p.total, 0) : '–');
  const std = p.total && !Object.keys(FHHR.SPLIT).some(k => Math.abs(p[k] - p.total * FHHR.SPLIT[k]) > 1);
  const ch = FHHR.checks(Object.assign({}, HR.roster, { staff: [p], unmatched: [], sheetTotals: null }), { asOf: today, docs: HX.docs, absence: HA.doc, absenceMonths: haMarkedMonths() });
  const sev = { error: 'Fix', warn: 'Follow up', info: 'Note' };
  const fact = (k, v) => `<div class="hr-fact"><span>${k}</span><b>${v}</b></div>`;
  const ds = HX.docs ? FHHR.docSummary({ staff: [p] }, HX.docs, today).people[0] : null;
  const html = `<div class="hr-prof">
    <div class="hx-prof-top">${hxAvatar(p, ds && ds.photo, 'hx-av-lg')}<div class="hx-prof-docs"><div class="hr-h">Documents ${ds ? `<span class="muted small">${ds.docs.length} file${ds.docs.length === 1 ? '' : 's'}</span>` : '<span class="muted small">loading…</span>'} <button type="button" class="fe-btn ghost hx-mini" id="hxProfAdd">+ Add</button> <a class="small" href="#hrdocs" id="hxProfAll">All staff documents</a></div>
      ${ds ? `<div class="hx-chips">${FHHR.DOC_TYPES.filter(t => t.key !== 'other' || ds.cells.other.doc).map(t => { const c = ds.cells[t.key]; return `<button type="button" class="hx-cell hx-st-${FHHR.DOC_STATUS[c.status].tone}" data-cell="${esc(p.id)}|${t.key}" title="${esc(FHHR.DOC_STATUS[c.status].label + (c.doc && c.doc.expiry ? ' · ' + c.doc.expiry : ''))}">${esc(t.label)}</button>`; }).join('')}</div>
      <div class="hx-strip">${ds.docs.map(hxThumb).join('') || '<span class="muted small">No scans uploaded yet.</span>'}</div>` : ''}</div></div>
    ${(() => { if (!HA.doc) return ''; const mm = haMonthNow(), a = FHHR.monthSalary(p, mm, haDays(p.id)); return `<div class="hx-ocr">Attendance ${FHHR.monthLabel(mm)}: ${a.marked ? `${a.days.A + 0.5 * a.days.H} absent, ${a.days.L} annual leave, ${a.days.S} sick · ${a.unpaid} unpaid day${a.unpaid === 1 ? '' : 's'}, deduction <b>${feAmt(a.deduction)}</b>` : 'no absences marked'} · annual leave balance ${a.leave.balance} days · <a href="#hrattend" class="small" data-close-modal>Attendance &amp; Salary</a></div>`; })()}
    ${p.edited ? `<div class="hx-ocr">Edited on the dashboard: ${[p.edited.role ? `role (sheet: ${esc(p.sheet.role || '–')})` : '', p.edited.station ? `station (sheet: ${esc(p.sheet.station || '–')})` : '', ...Object.keys(p.edited.paid).sort().map(mm => `${FHHR.monthLabel(mm)} paid (sheet: ${p.sheet.paid[mm] == null ? 'not recorded' : feAmt(p.sheet.paid[mm])})`)].filter(Boolean).join(' · ')} <button type="button" class="fe-link" id="hrProfReset">Reset to sheet</button></div>` : ''}
    ${p.scan ? `<div class="hx-ocr">From document scans: ${p.scan.map(x => `${esc(x.field)} ${esc(x.from)} → <b>${esc(x.to)}</b> <span class="muted small">(${hrDate(dkey(x.at))})</span>`).join(' · ')}</div>` : ''}
    <div class="hr-facts">
      ${fact('Role', esc(p.role || '–'))}${fact('Location', `<select id="hrProfLoc" aria-label="Location">${hrLocOptions(p.location)}</select> <span class="muted small" id="hrProfLocMsg">${p.locationSet ? 'picked here' : p.location ? 'from the team sheet' : ''}</span>`)}${fact('Team sheet', esc(p.team || 'Not on team sheet') + (p.station ? ` · ${esc(p.station)}` : ''))}
      ${fact('Joined', hrDate(p.joiningDate))}${fact('Service', `${(FHHR.serviceDays(p, today) / 30.4375).toFixed(1)} months`)}
      ${fact('Nationality', esc(p.nationality || '–'))}${fact('Visa', /^done$/i.test(p.visaStatus) ? '<span class="fe-ok">Done</span>' : `<span class="fe-warn">${esc(p.visaStatus || '–')}</span>`)}
      ${fact('Probation ends', pe ? hrDate(pe) + (pe <= today ? ' <span class="muted small">(passed)</span>' : '') : '–')}${fact('Package', `AED ${feAmt(p.total)} a month`)}
    </div>
    <div class="hr-prof-2">
      <div><div class="hr-h">Salary breakdown ${std ? '<span class="muted small">standard 40/30/20/10</span>' : '<span class="fe-warn small">non-standard split</span>'}</div>
        <table class="fe-table"><tbody>${['basic', 'housing', 'travel', 'other'].map(k => `<tr><td>${k[0].toUpperCase() + k.slice(1)}</td><td class="num">${feAmt(p[k])}</td><td class="num muted">${split(k)}</td></tr>`).join('')}<tr class="fe-total"><td>Total</td><td class="num">${feAmt(p.total)}</td><td></td></tr></tbody></table></div>
      <div><div class="hr-h">Documents <span class="muted small">numbers are not stored</span></div>
        <table class="fe-table"><tbody>${FHHR.DOCS.filter(d => d !== 'companyMol').map(d => `<tr><td>${esc(FHHR.DOC_LABEL[d] || d)}</td><td>${hrDoc(p.docs[d])}</td></tr>`).join('')}</tbody></table></div>
      <div><div class="hr-h">Estimates as of ${hrDate(today)}</div>
        <table class="fe-table"><tbody><tr><td>Gratuity accrued</td><td class="num">${feAmt(FHHR.gratuity(p, today))}</td></tr><tr><td>Leave accrued</td><td class="num">${FHHR.leaveDays(p, today).toFixed(1)} days · ${feAmt(FHHR.leaveValue(p, today))}</td></tr><tr><td>Paid to date</td><td class="num"><b>${feAmt(months.reduce((a, mm) => a + (+p.paid[mm] || 0), 0))}</b></td></tr></tbody></table></div>
    </div>
    <div class="hr-h">Pay by month</div>
    <table class="fe-table"><thead><tr><th>Month</th><th class="num">Expected</th><th class="num">Paid</th><th class="num">Difference</th><th></th></tr></thead><tbody>${months.map(mm => {
      const v = p.paid[mm], e = FHHR.expectedPay(p, mm);
      const ok = e.kind === 'before' ? !(v > 0) : v != null && e.amounts.some(a => Math.abs(a - v) <= 1);
      const diff = v == null ? null : v - (e.kind === 'before' ? 0 : e.amounts.reduce((b, a) => (Math.abs(a - v) < Math.abs(b - v) ? a : b), e.amounts[0]));
      return `<tr><td>${FHHR.monthLabel(mm)}</td><td class="num">${e.kind === 'before' ? '<span class="muted">before joining</span>' : e.amounts.map(feAmt).join(' or ')}${e.kind === 'joiner' && e.amounts.some(a => a < p.total - 1) ? ' <span class="muted small">pro-rata</span>' : ''}</td><td class="num">${v == null ? (e.kind === 'before' ? '–' : '<span class="fe-bad">not recorded</span>') : feAmt(v)}</td><td class="num">${diff == null || Math.abs(diff) <= 1 ? '' : `<span class="fe-bad">${diff > 0 ? '+' : ''}${feAmt(diff)}</span>`}</td><td>${ok ? '<span class="fe-ok">✓</span>' : '<span class="fe-bad">check</span>'}</td></tr>`;
    }).join('')}</tbody></table>
    <div class="hr-h">Checks</div>
    ${ch.length ? `<table class="fe-table"><tbody>${ch.map(c => `<tr><td><span class="hr-sev hr-sev-${c.severity}">${sev[c.severity]}</span></td><td class="hr-wrap">${esc(c.issue)}</td><td class="hr-wrap muted">${esc(c.action)}</td></tr>`).join('')}</tbody></table>` : '<p class="fe-ok">Nothing to fix.</p>'}
  </div>`;
  feModal(FHHR.fullName(p), `${p.id} · ${p.role || ''}`, html);
  $('#kpiModal').classList.add('fe-wide');
  const body = $('#kpiModalBody');
  hxWireThumbs(body);
  $$('[data-doc]', body).forEach(b => { b.onclick = () => hxView(b.dataset.doc); });
  $$('[data-cell]', body).forEach(b => { b.onclick = () => { const [sid, type] = b.dataset.cell.split('|'); const d = hxBest(sid, type); if (d) hxView(d.id); else hxUpload({ staffId: sid, type }); }; });
  const add = $('#hxProfAdd'); if (add) add.onclick = () => hxUpload({ staffId: p.id });
  const rs = $('#hrProfReset');
  if (rs) rs.onclick = async () => { rs.disabled = true; rs.textContent = 'Resetting…'; try { await hrEdit({ staffId: p.id, reset: true }); $('#kpiModal').hidden = true; render(); hrPerson(p.id); } catch (err) { rs.textContent = err.message; } };
  const ls = $('#hrProfLoc');
  if (ls) ls.onchange = async () => { const msg = $('#hrProfLocMsg'); ls.disabled = true; msg.className = 'muted small'; msg.textContent = 'Saving…'; try { await hrSetLocation([p.id], ls.value); msg.textContent = 'Saved ✓'; render(); } catch (err) { msg.className = 'fe-bad small'; msg.textContent = err.message; } ls.disabled = false; };
  const all = $('#hxProfAll'); if (all) all.onclick = () => { $('#kpiModal').hidden = true; };
  $$('[data-close-modal]', body).forEach(a => { a.onclick = () => { $('#kpiModal').hidden = true; HA.month = haMonthNow(); }; });
  if (!HX.docs) hxLoad().then(() => { if (!$('#kpiModal').hidden && $('#kpiModalTitle').textContent === FHHR.fullName(p)) hrPerson(id); });
}
// Table rows (roster, pay, checks) open the profile: one listener per table.
function hrWireRows(id) {
  const t = $('#' + id);
  if (!t || t._hrWired) return;
  t._hrWired = true;
  t.addEventListener('click', e => {
    const rm = e.target.closest('.hr-rm');
    if (rm) { hrMoveUnmatched('removeUnmatched', [rm.dataset.name], rm); return; }
    if (e.target.closest('[data-assign]')) { hrAssignLocations(true); return; }
    const pc = e.target.closest('td[data-pay]');
    if (pc) { hrEditPay(pc); return; }
    if (e.target.closest('input')) return;
    if (e.target.closest('select')) return;
    const tr = e.target.closest('tr[data-key]'); if (tr) hrPerson(tr.dataset.key);
  });
}
// Take team-sheet names off the list, or put them back (api/hr.js).
async function hrMoveUnmatched(op, names, btn) {
  if (btn) { btn.disabled = true; btn.textContent = op === 'removeUnmatched' ? 'Removing…' : 'Restoring…'; }
  const { status, j } = await hrFetch('POST', { [op]: names }).catch(e => ({ status: 0, j: { error: e.message } }));
  if (status !== 200) { if (btn) { btn.disabled = false; btn.textContent = 'Failed: ' + (j.error || status); } if (status === 401) { HR.state = 'locked'; hrSetPin(''); render(); } return; }
  await hrLoad();
}
// ---- Staff Documents (#hrdocs): photos and scans, by person, type and expiry ----
// Rules in public/hr.js (DOC_TYPES, docSummary); files through /api/hr?docs=
// with the HR PIN (api/_lib/hr-docs.js). Pictures are fetched with the PIN into
// object URLs kept for this tab only, never written to storage in the browser.
const HX = { docs: null, loading: false, error: '', view: 'person', status: null, type: '', q: '', month: null, urls: new Map(), pending: new Map() };
const HX_TONE = { bad: '#d32f2f', warn: '#f59e0b', ok: '#2e7d32', miss: '#9e9e9e', na: '#cfd8dc' };
const hxToday = () => dkey(Date.now());
async function hxApi(method, qs, body) {
  const r = await fetch('/api/hr' + (qs || ''), { method, cache: 'no-store', headers: Object.assign({ 'X-HR-Pin': hrPin() }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { HR.state = 'locked'; hrSetPin(''); }
  return { status: r.status, j };
}
async function hxLoad(force) {
  if (HX.loading || (HX.docs && !force) || HR.state !== 'open') return;
  HX.loading = true;
  try {
    const { status, j } = await hxApi('GET', '?docs=1');
    if (status === 200) { HX.docs = j.docs || []; HX.error = ''; } else HX.error = j.error || 'HTTP ' + status;
  } catch (e) { HX.error = e.message; }
  HX.loading = false;
  if (['hr', 'hrdocs', 'hrdeck', 'hrattend'].includes(S.page)) render();
}
const hxDoc = id => (HX.docs || []).find(d => d.id === id);
const hxIsPdf = d => d && d.mime === 'application/pdf';
// The file as an object URL (fetched once per tab).
function hxUrl(id, original) {
  const key = original ? id + ':orig' : id;
  if (HX.urls.has(key)) return Promise.resolve(HX.urls.get(key));
  if (HX.pending.has(key)) return HX.pending.get(key);
  const job = fetch('/api/hr?docs=file&id=' + encodeURIComponent(id) + (original ? '&original=1' : ''), { cache: 'no-store', headers: { 'X-HR-Pin': hrPin() } })
    .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })
    .then(b => { const u = URL.createObjectURL(b); HX.urls.set(key, u); HX.pending.delete(key); return u; })
    .catch(e => { HX.pending.delete(key); throw e; });
  HX.pending.set(key, job);
  return job;
}
function hxForget(id) { [id, id + ':orig'].forEach(k => { const u = HX.urls.get(k); if (u) URL.revokeObjectURL(u); HX.urls.delete(k); }); }
// Lazy pictures: <img data-hx="docId"> load when they scroll into view.
let hxObs = null;
function hxWireThumbs(root) {
  const imgs = $$('img[data-hx]', root || document);
  if (!imgs.length) return;
  const load = img => { const id = img.dataset.hx; img.removeAttribute('data-hx'); hxUrl(id).then(u => { img.src = u; img.classList.add('hx-loaded'); }).catch(() => img.classList.add('hx-broken')); };
  if (!('IntersectionObserver' in window)) { imgs.forEach(load); return; }
  if (!hxObs) hxObs = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { hxObs.unobserve(e.target); load(e.target); } }), { rootMargin: '200px' });
  imgs.forEach(i => hxObs.observe(i));
}
const hxInitials = p => esc(((p.firstName || '?')[0] + ((p.lastName || '')[0] || '')).toUpperCase());
const hxAvatar = (p, photo, cls = '') => (photo ? `<img class="hx-av ${cls}" data-hx="${esc(photo.id)}" alt="">` : `<span class="hx-av hx-av-none ${cls}">${hxInitials(p)}</span>`);
const hxChip = (st, txt) => `<span class="hx-st hx-st-${FHHR.DOC_STATUS[st].tone}">${esc(txt || FHHR.DOC_STATUS[st].label)}</span>`;
const hxLeft = c => (c.left == null ? '' : c.left < 0 ? `${-c.left} days ago` : `${c.left} days left`);
// One document as a small tile (picture or PDF mark), opening the viewer.
const hxThumb = d => `<button type="button" class="hx-th" data-doc="${esc(d.id)}" title="${esc(FHHR.DOC_TYPE[d.type].label + (d.expiry ? ' · expires ' + d.expiry : ''))}">${hxIsPdf(d) ? '<span class="hx-pdf">PDF</span>' : `<img data-hx="${esc(d.id)}" alt="">`}<span class="hx-th-l">${esc(FHHR.DOC_TYPE[d.type].label)}</span></button>`;

// Does a cell pass the page's filters (status tile, type, expiry month)?
function hxCellOk(c) {
  if (HX.type && c.type !== HX.type) return false;
  if (HX.status && c.status !== HX.status) return false;
  if (HX.month && !(c.doc && c.doc.expiry && (HX.month === 'expired' ? c.status === 'expired' : c.doc.expiry.slice(0, 7) === HX.month && c.status !== 'expired'))) return false;
  return true;
}
const hxFiltered = () => !!(HX.type || HX.status || HX.month);

function renderHrDocs() {
  const lock = $('#hx-lock'), body = $('#hx-body');
  if (!lock || !body) return;
  if (HR.state !== 'open') { body.hidden = true; hrLockInto(lock); return; }
  lock.hidden = true; body.hidden = false;
  const r = hrScoped();
  if (!r || !r.staff) {
    $('#hx-bar').innerHTML = ''; $('#kpi-hrdocs').innerHTML = '';
    $('#hx-view').innerHTML = `<div class="panel hx-empty"><p>No staff roster yet. Upload the salary sheet on <a href="#hr">HR → Staff &amp; Payroll</a> first; documents are filed against it.</p></div>`;
    return;
  }
  if (HX.docs == null) { $('#hx-view').innerHTML = `<div class="panel hx-empty"><p>${HX.error ? `<span class="fe-bad">${esc(HX.error)}</span>` : 'Loading documents…'}</p></div>`; hxLoad(); return; }
  const today = hxToday();
  const sm = FHHR.docSummary(r, HX.docs, today);
  const c = sm.counts, n = r.staff.length;
  const tile = (h, v, st, tip) => [h, v, false, () => { HX.status = HX.status === st ? null : st; HX.month = null; render(); }, HX.status === st, tip, 'filter'];
  kpis('kpi-hrdocs', [
    ['Staff Complete', `${c.complete} / ${n}`, false, () => hxPeopleList('Staff with every document in order', sm.people.filter(x => x.complete)), false, 'Everyone whose needed documents are all on file, dated and not expired.', 'drill'],
    tile('Expired', cnt(c.expired), 'expired', 'Documents past their expiry date. Click to show only these.'),
    tile('Expiring ≤ 30 Days', cnt(c.soon30), 'soon30', 'Renew now. Click to show only these.'),
    tile('Expiring ≤ 60 Days', cnt(c.soon60), 'soon60', 'Plan the renewal. Click to show only these.'),
    tile('Missing Scans', cnt(c.missing), 'missing', 'Documents each person should have (photo, passport and contract for everyone; visa, Emirates ID, labour card and insurance once the visa is done) with no scan uploaded.'),
    tile('No Expiry Date', cnt(c.nodate), 'nodate', 'Scans uploaded without their expiry date: add it so renewals are tracked.'),
    ['Photos on File', `${c.photos} / ${n}`, false, () => hxPeopleList('Staff without a photo', sm.people.filter(x => !x.photo)), false, 'Click for the staff still without a photo.', 'drill'],
    ['Files Stored', cnt(c.files), false, () => { HX.view = 'timeline'; HX.status = null; HX.month = null; render(); }, false, 'Every photo and scan uploaded (Branch filter applies). Click for the full list by expiry.', 'drill']
  ]);

  const types = FHHR.DOC_TYPES;
  const sel = [];
  if (HX.status) sel.push(['status', FHHR.DOC_STATUS[HX.status].label]);
  if (HX.type) sel.push(['type', FHHR.DOC_TYPE[HX.type].label]);
  if (HX.month) sel.push(['month', HX.month === 'expired' ? 'Already expired' : FHHR.monthLabel(HX.month)]);
  $('#hx-bar').innerHTML = `<div class="hx-views" role="tablist">${[['person', 'By person'], ['type', 'By document type'], ['timeline', 'Expiry timeline']].map(([k, l]) => `<button type="button" role="tab" class="fe-btn${HX.view === k ? '' : ' ghost'}" data-view="${k}" aria-selected="${HX.view === k}">${l}</button>`).join('')}</div>
    <label class="hx-f">Type <select id="hxType"><option value="">All types</option>${types.map(t => `<option value="${t.key}"${HX.type === t.key ? ' selected' : ''}>${esc(t.label)}</option>`).join('')}</select></label>
    <input id="hxQ" class="hx-q" type="search" placeholder="Search name or ID" value="${esc(HX.q)}" aria-label="Search staff">
    ${sel.map(([k, l]) => `<span class="hr-chip">${k === 'status' ? 'Status' : k === 'type' ? 'Type' : 'Expiry'}: <b>${esc(l)}</b> <button type="button" data-clear="${k}" aria-label="Clear ${k}">✕</button></span>`).join('')}
    <span class="hx-sp"></span>
    <button type="button" class="btn-yellow" id="hxAdd">+ Add documents</button>`;
  $$('#hx-bar [data-view]').forEach(b => { b.onclick = () => { HX.view = b.dataset.view; render(); }; });
  $('#hxType').onchange = e => { HX.type = e.target.value; render(); };
  const q = $('#hxQ');
  q.oninput = () => { HX.q = q.value; hxDrawView(sm); };
  $$('#hx-bar [data-clear]').forEach(b => { b.onclick = () => { HX[b.dataset.clear] = b.dataset.clear === 'type' ? '' : null; render(); }; });
  $('#hxAdd').onclick = () => hxUpload({});
  hxDrawView(sm);
}
function hxDrawView(sm) {
  const box = $('#hx-view');
  const ql = HX.q.trim().toLowerCase();
  const nameOk = x => !ql || FHHR.fullName(x.p).toLowerCase().includes(ql) || x.p.id.toLowerCase().includes(ql);
  const people = sm.people.filter(nameOk).filter(x => !hxFiltered() || FHHR.DOC_TYPES.some(t => hxCellOk(x.cells[t.key])))
    .sort((a, b) => FHHR.DOC_STATUS[a.worst].rank - FHHR.DOC_STATUS[b.worst].rank || FHHR.fullName(a.p).localeCompare(FHHR.fullName(b.p)));
  const types = FHHR.DOC_TYPES.filter(t => !HX.type || t.key === HX.type);
  if (HX.view === 'person') {
    const card = x => `<div class="hx-card hx-tone-${FHHR.DOC_STATUS[x.worst].tone}" data-person="${esc(x.p.id)}" tabindex="0" role="button" aria-label="Open ${esc(FHHR.fullName(x.p))}">
        <div class="hx-card-h">${hxAvatar(x.p, x.photo)}<div><b>${esc(FHHR.fullName(x.p))}</b><span class="muted small">${esc(x.p.id)} · ${esc(x.p.role || '')}</span><span class="muted small">${esc(hrLocName(x.p))}</span></div></div>
        <div class="hx-chips">${types.filter(t => t.key !== 'other' || x.cells.other.doc).map(t => { const c = x.cells[t.key]; const dim = hxFiltered() && !hxCellOk(c); return `<button type="button" class="hx-cell hx-st-${FHHR.DOC_STATUS[c.status].tone}${dim ? ' hx-dim' : ''}" data-cell="${esc(x.p.id)}|${t.key}" title="${esc(t.label + ': ' + FHHR.DOC_STATUS[c.status].label + (c.doc && c.doc.expiry ? ' · ' + c.doc.expiry + ' (' + hxLeft(c) + ')' : '') + (c.status === 'missing' && c.onSheet ? ' · number on the salary sheet, no scan' : ''))}">${esc(t.label)}${c.list.length > 1 ? ` <i>${c.list.length}</i>` : ''}</button>`; }).join('')}</div>
      </div>`;
    box.innerHTML = people.length ? hrByLocation(people, x => x.p.location).map(g => `<div class="hr-grp-h"><b>${esc(g.label)}</b> <span class="muted small">${g.items.length} ${g.items.length === 1 ? 'person' : 'people'}</span></div><div class="hx-grid">${g.items.map(card).join('')}</div>`).join('') : '<div class="panel hx-empty"><p>Nobody matches these filters.</p></div>';
  } else if (HX.view === 'type') {
    box.innerHTML = `<div class="hx-board">${types.map(t => {
      const rows = people.map(x => ({ x, c: x.cells[t.key] })).filter(({ c }) => c.status !== 'na' && hxCellOk(c) && (t.key !== 'other' || c.doc))
        .sort((a, b) => FHHR.DOC_STATUS[a.c.status].rank - FHHR.DOC_STATUS[b.c.status].rank || String(a.c.doc && a.c.doc.expiry || '9').localeCompare(String(b.c.doc && b.c.doc.expiry || '9')));
      const by = {}; rows.forEach(({ c }) => { by[c.status] = (by[c.status] || 0) + 1; });
      return `<div class="hx-col"><div class="hx-col-h"><b>${esc(t.label)}</b><span>${Object.entries(by).sort((a, b) => FHHR.DOC_STATUS[a[0]].rank - FHHR.DOC_STATUS[b[0]].rank).map(([k, v]) => `<span class="hx-dot" style="background:${HX_TONE[FHHR.DOC_STATUS[k].tone]}" title="${esc(FHHR.DOC_STATUS[k].label)}"></span>${v}`).join(' ')}</span></div>
        ${rows.length ? rows.map(({ x, c }) => `<button type="button" class="hx-item" data-cell="${esc(x.p.id)}|${t.key}">${c.doc && !hxIsPdf(c.doc) ? `<img class="hx-av hx-av-sm" data-hx="${esc(c.doc.id)}" alt="">` : c.doc ? '<span class="hx-av hx-av-sm hx-pdf">PDF</span>' : hxAvatar(x.p, x.photo, 'hx-av-sm')}<span class="hx-item-t"><b>${esc(FHHR.fullName(x.p))}</b><span class="muted small">${c.doc && c.doc.expiry ? 'Expires ' + hrDate(c.doc.expiry) + ' · ' + hxLeft(c) : c.status === 'missing' ? (c.onSheet ? 'Number on sheet, no scan' : 'No scan') : c.doc ? 'No expiry date' : ''}</span></span>${hxChip(c.status)}</button>`).join('') : '<p class="muted small hx-none">Nothing here.</p>'}
      </div>`;
    }).join('')}</div>`;
  } else {
    // Expiries by month for the next 12 months (plus already expired), by type.
    const today = hxToday();
    const months = []; for (let i = 0; i < 12; i++) { const d = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1 + i, 1)); months.push(d.toISOString().slice(0, 7)); }
    const keys = ['expired'].concat(months);
    const all = [];
    people.forEach(x => FHHR.DOC_TYPES.forEach(t => x.cells[t.key].list.forEach(d => all.push({ x, d, t, st: FHHR.docStatus(d, today), best: x.cells[t.key].doc === d }))));
    const dated = all.filter(e => e.best && e.d.expiry && (!HX.type || e.t.key === HX.type));
    const pal = ['#FCD258', '#1d1d1d', '#1e88e5', '#ff7043', '#8e24aa', '#26a69a', '#7cb342', '#795548'];
    const list = all.filter(e => (!HX.type || e.t.key === HX.type) && (!HX.status || e.st === HX.status) && (!HX.month || (e.d.expiry && (HX.month === 'expired' ? e.st === 'expired' : e.d.expiry.slice(0, 7) === HX.month && e.st !== 'expired'))))
      .sort((a, b) => String(a.d.expiry || '9999').localeCompare(String(b.d.expiry || '9999')));
    box.innerHTML = `<div class="panel fe-chart hx-tl"><div class="ph">Expiries by month <span class="muted small">(current copy of each document; click a bar to list it)</span></div><div class="pb"><canvas id="c-hx-exp"></canvas></div></div>
      <div class="panel fe-tblp"><div class="ph">Every file <span class="muted small">(${list.length}; click a row to open it)</span></div><div class="tbl-wrap hr-tw"><table class="fe-table" id="hx-list"><thead><tr><th></th><th>Employee</th><th>Type</th><th>Label</th><th>Issued</th><th>Expiry</th><th>Status</th><th class="num">Size</th><th>Uploaded</th></tr></thead><tbody>${
        list.length ? list.map(e => `<tr class="fe-click" data-doc="${esc(e.d.id)}"><td>${hxIsPdf(e.d) ? '<span class="hx-av hx-av-sm hx-pdf">PDF</span>' : `<img class="hx-av hx-av-sm" data-hx="${esc(e.d.id)}" alt="">`}</td><td><b>${esc(FHHR.fullName(e.x.p))}</b> <span class="muted small">${esc(e.x.p.id)}</span></td><td>${esc(e.t.label)}${e.best ? '' : ' <span class="muted small">(older copy)</span>'}</td><td>${esc(e.d.label || '')}</td><td>${e.d.issued ? hrDate(e.d.issued) : '–'}</td><td>${e.d.expiry ? hrDate(e.d.expiry) : '–'}</td><td>${hxChip(e.st)}${e.d.expiry ? ` <span class="muted small">${hxLeft({ left: FHHR.daysLeft(e.d, today) })}</span>` : ''}</td><td class="num">${(e.d.size / 1024).toFixed(0)} KB</td><td>${hrDate(dkey(e.d.uploadedAt))}</td></tr>`).join('')
          : '<tr><td colspan="9" class="fe-empty">No files match. Use “+ Add documents” to upload.</td></tr>'}</tbody></table></div></div>`;
    const stacks = FHHR.DOC_TYPES.filter(t => t.expiry).map((t, i) => ({
      label: t.label, stack: 's', backgroundColor: keys.map(k => (HX.month && HX.month !== k ? '#e6e6e6' : k === 'expired' ? HX_TONE.bad : pal[i % pal.length])),
      data: keys.map(k => dated.filter(e => e.t.key === t.key && (k === 'expired' ? e.st === 'expired' : e.st !== 'expired' && e.d.expiry.slice(0, 7) === k)).length),
      datalabels: { display: false }
    }));
    mk('c-hx-exp', dated.length ? {
      type: 'bar',
      data: { labels: keys.map(k => (k === 'expired' ? 'Expired' : FHHR.monthLabel(k))), datasets: stacks },
      options: baseOpts({
        plugins: { legend: { display: true, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 10 } } }, tooltip: Object.assign({}, pbiTooltip) },
        scales: { x: { stacked: true, ...gridless }, y: { stacked: true, beginAtZero: true, ticks: { precision: 0, maxTicksLimit: 5 }, grid: { color: '#eee' } } },
        onClick: (e, els) => { const el = els && els[0]; if (el) setTimeout(() => { const k = keys[el.index]; HX.month = HX.month === k ? null : k; HX.status = null; render(); }, 0); },
        onHover: (e, els) => { if (e.native && e.native.target) e.native.target.style.cursor = els && els.length ? 'pointer' : 'default'; }
      })
    } : { __empty: true, __emptyText: 'No expiry dates yet: add them when uploading passports, visas, Emirates IDs, labour cards and insurance.' });
  }
  hxWireView(box);
}
function hxWireView(box) {
  hxWireThumbs(box);
  if (box._hxWired) return;
  box._hxWired = true;
  box.addEventListener('click', e => {
    const doc = e.target.closest('[data-doc]');
    if (doc) { hxView(doc.dataset.doc); return; }
    const cell = e.target.closest('[data-cell]');
    if (cell) { const [id, type] = cell.dataset.cell.split('|'); const d = hxBest(id, type); if (d) hxView(d.id); else hxUpload({ staffId: id, type }); return; }
    const card = e.target.closest('[data-person]');
    if (card) hrPerson(card.dataset.person);
  });
  box.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-person]')) { e.preventDefault(); hrPerson(e.target.dataset.person); } });
}
function hxBest(staffId, type) {
  const p = HR.roster && HR.roster.staff.find(x => x.id === staffId);
  if (!p) return null;
  return FHHR.docSummary({ staff: [p] }, HX.docs || [], hxToday()).people[0].cells[type].doc;
}
function hxPeopleList(title, rows) {
  hrPeopleModal(title, `${rows.length} staff`, rows.map(x => x.p), [{ label: 'Role', val: p => esc(p.role) }, { label: 'Location', val: p => esc(hrLocName(p)) }]);
}

// The viewer: one document large, the person's others alongside; edit, download, delete.
async function hxView(id) {
  const d = hxDoc(id);
  if (!d) return;
  const p = HR.roster.staff.find(x => x.id === d.staffId) || { id: d.staffId, firstName: d.staffId, lastName: '' };
  const mine = (HX.docs || []).filter(x => x.staffId === d.staffId).sort((a, b) => FHHR.DOC_TYPES.findIndex(t => t.key === a.type) - FHHR.DOC_TYPES.findIndex(t => t.key === b.type) || (b.uploadedAt - a.uploadedAt));
  const i = mine.indexOf(d);
  const t = FHHR.DOC_TYPE[d.type];
  const st = FHHR.docStatus(d, hxToday());
  feModal(`${FHHR.fullName(p)} · ${t.label}`, `${p.id} · ${i + 1} of ${mine.length} documents`, `<div class="hx-viewer">
    <div class="hx-stage" id="hxStage"><span class="muted">Loading…</span></div>
    <div class="hx-side">
      <div class="hx-nav"><button type="button" class="fe-btn ghost" id="hxPrev" ${i > 0 ? '' : 'disabled'} aria-label="Previous document">‹</button><button type="button" class="fe-btn ghost" id="hxNext" ${i < mine.length - 1 ? '' : 'disabled'} aria-label="Next document">›</button><button type="button" class="fe-btn ghost" id="hxProfile">Profile</button></div>
      <div>${hxChip(st)}${d.expiry ? ` <span class="muted small">${hxLeft({ left: FHHR.daysLeft(d, hxToday()) })}</span>` : ''}</div>
      <form id="hxEdit" class="hx-form">
        <label>Type <select name="type">${FHHR.DOC_TYPES.filter(x => x.key !== 'photo' || !hxIsPdf(d)).map(x => `<option value="${x.key}"${x.key === d.type ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label>
        <label>Issued <input type="date" name="issued" value="${esc(d.issued || '')}"></label>
        <label>Expiry <input type="date" name="expiry" value="${esc(d.expiry || '')}"></label>
        <label>Label <input type="text" name="label" maxlength="80" value="${esc(d.label || '')}" placeholder="e.g. renewed copy"></label>
        <div class="hx-row"><button type="submit" class="btn-yellow">Save</button><button type="button" class="fe-btn ghost" id="hxReread" title="Read the document on this device and fill in the form">Read again</button><span class="small" id="hxMsg"></span></div>
        ${hxIsPdf(d) ? '' : `<div class="hx-row">${d.hasOriginal ? `<span class="hx-seg" role="group" aria-label="Show"><button type="button" class="fe-btn ghost hx-mini hx-on" data-show="crop">Cropped</button><button type="button" class="fe-btn ghost hx-mini" data-show="orig">Original</button></span>` : ''}<button type="button" class="fe-btn ghost hx-mini" id="hxRecrop">${d.hasOriginal ? 'Crop again' : 'Auto-crop'}</button><span class="small" id="hxCropMsg"></span></div>`}
      </form>
      <div id="hxRereadOut"></div>
      <div class="muted small">${esc(d.fileName)} · ${(d.size / 1024).toFixed(0)} KB · uploaded ${hrDate(dkey(d.uploadedAt))}</div>
      <div class="hx-row"><a class="fe-btn ghost" id="hxDl" download="${esc(d.fileName)}" href="#">⤓ Download</a><button type="button" class="fe-btn ghost hx-del" id="hxDel">Delete</button></div>
      <div class="hx-strip">${mine.map(x => `<button type="button" class="hx-th${x === d ? ' hx-on' : ''}" data-doc="${esc(x.id)}">${hxIsPdf(x) ? '<span class="hx-pdf">PDF</span>' : `<img data-hx="${esc(x.id)}" alt="">`}<span class="hx-th-l">${esc(FHHR.DOC_TYPE[x.type].label)}</span></button>`).join('')}</div>
      <button type="button" class="fe-btn ghost" id="hxAddFor">+ Add for ${esc(p.firstName || p.id)}</button>
    </div></div>`);
  $('#kpiModal').classList.add('fe-wide');
  const body = $('#kpiModalBody');
  hxWireThumbs(body);
  $$('.hx-strip [data-doc]', body).forEach(b => { b.onclick = () => hxView(b.dataset.doc); });
  if (i > 0) $('#hxPrev').onclick = () => hxView(mine[i - 1].id);
  if (i < mine.length - 1) $('#hxNext').onclick = () => hxView(mine[i + 1].id);
  $('#hxProfile').onclick = () => hrPerson(d.staffId);
  $('#hxAddFor').onclick = () => hxUpload({ staffId: d.staffId });
  $('#hxReread').onclick = () => hxReadAgain(d);
  const show = async orig => {
    $$('[data-show]', body).forEach(b => b.classList.toggle('hx-on', (b.dataset.show === 'orig') === orig));
    try { const u = await hxUrl(d.id, orig); const img = $('#hxStage img'); if (img) img.src = u; const dl = $('#hxDl'); if (dl) { dl.href = u; dl.download = orig ? d.fileName.replace(/(\.[^.]+)?$/, '-original$1') : d.fileName; } } catch (e) { $('#hxCropMsg').textContent = 'Could not load: ' + e.message; }
  };
  $$('[data-show]', body).forEach(b => { b.onclick = () => show(b.dataset.show === 'orig'); });
  const rc = $('#hxRecrop');
  if (rc) rc.onclick = async () => {
    const msg = $('#hxCropMsg');
    rc.disabled = true; msg.className = 'small muted'; msg.textContent = 'Cropping on this device…';
    try {
      const blob = await (await fetch(await hxUrl(d.id, d.hasOriginal))).blob();
      const file = new File([blob], d.fileName, { type: blob.type });
      const f = { file, type: d.type, n: 0 };
      await hxAutoCrop(f);
      if (!f.crop) throw new Error(f.cropErr || 'Could not crop');
      msg.textContent = '';
      let v = await hxCropEditor({ source: f.crop.source, kind: f.crop.kind, corners: f.crop.corners, box: f.crop.box });
      while (v && v.rotate) { f.rot = ((f.rot || 0) + 1) % 4; await hxAutoCrop(f); v = await hxCropEditor({ source: f.crop.source, kind: f.crop.kind, corners: f.crop.corners, box: f.crop.box }); }
      if (!v || v.original) { rc.disabled = false; return; }
      const out = await FHCrop.apply(f.crop.source, f.crop.kind, v.shape);
      msg.textContent = 'Saving…';
      const { status, j } = await hxApi('POST', '', { docs: 'recrop', id: d.id, data: await hxBlobUrl(await FHCrop.toBlob(out.canvas)) });
      if (status !== 200) throw new Error(j.error || 'HTTP ' + status);
      hxForget(d.id); HX.docs = HX.docs.map(x => (x.id === d.id ? j.doc : x));
      render(); hxView(d.id);
    } catch (e) { rc.disabled = false; msg.className = 'small fe-bad'; msg.textContent = e.message; }
  };
  const kd = e => { if ($('#kpiModal').hidden || !$('#hxStage')) { document.removeEventListener('keydown', kd); return; } if (e.target.closest('input,select,textarea')) return; if (e.key === 'ArrowLeft' && i > 0) { document.removeEventListener('keydown', kd); hxView(mine[i - 1].id); } if (e.key === 'ArrowRight' && i < mine.length - 1) { document.removeEventListener('keydown', kd); hxView(mine[i + 1].id); } };
  document.addEventListener('keydown', kd);
  $('#hxEdit').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target), msg = $('#hxMsg');
    const m = { docs: 'update', id: d.id, type: f.get('type'), issued: f.get('issued') || null, expiry: f.get('expiry') || null, label: f.get('label') };
    const err = FHHR.validateDocMeta(m);
    if (err) { msg.className = 'small fe-bad'; msg.textContent = err; return; }
    msg.className = 'small muted'; msg.textContent = 'Saving…';
    const { status, j } = await hxApi('POST', '', m);
    if (status !== 200) { msg.className = 'small fe-bad'; msg.textContent = j.error || 'HTTP ' + status; return; }
    HX.docs = HX.docs.map(x => (x.id === d.id ? j.doc : x));
    render(); hxView(d.id);
  };
  const del = $('#hxDel');
  del.onclick = async () => {
    if (!del.dataset.sure) { del.dataset.sure = '1'; del.textContent = 'Delete for good? Click again'; del.classList.add('hx-sure'); setTimeout(() => { if (del.isConnected) { delete del.dataset.sure; del.textContent = 'Delete'; del.classList.remove('hx-sure'); } }, 4000); return; }
    del.disabled = true; del.textContent = 'Deleting…';
    const { status, j } = await hxApi('POST', '', { docs: 'delete', id: d.id });
    if (status !== 200) { del.disabled = false; del.textContent = 'Failed: ' + (j.error || status); return; }
    HX.docs = HX.docs.filter(x => x.id !== d.id); hxForget(d.id);
    const next = mine[i + 1] || mine[i - 1];
    render();
    if (next) hxView(next.id); else $('#kpiModal').hidden = true;
  };
  try {
    const u = await hxUrl(d.id);
    const stage = $('#hxStage');
    if (!stage) return;
    stage.innerHTML = hxIsPdf(d) ? `<iframe title="${esc(d.fileName)}" src="${u}"></iframe>` : `<img src="${u}" alt="${esc(t.label)} of ${esc(FHHR.fullName(p))}">`;
    const dl = $('#hxDl'); if (dl) dl.href = u;
  } catch (e) { const stage = $('#hxStage'); if (stage) stage.innerHTML = `<span class="fe-bad">Could not load the file (${esc(e.message)}).</span>`; }
}

// Upload: one person, one or more files, each with its type and dates.
const HX_MAX = 3 * 1024 * 1024;
function hxShrink(file, max, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const cv = document.createElement('canvas'); cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
      const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0, cv.width, cv.height);
      resolve(cv.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Not a readable image')); };
    img.src = url;
  });
}
const hxRead = file => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => rej(fr.error); fr.readAsDataURL(file); });
function hxGuessType(name) {
  const n = name.toLowerCase();
  return /photo|face|selfie|pic/.test(n) ? 'photo' : /passport|pp\b/.test(n) ? 'passport' : /emirates|\beid\b|\bid card/.test(n) ? 'eid' : /visa|residen/.test(n) ? 'visa' : /labour|labor|\bmol\b|work permit/.test(n) ? 'labour' : /insur|medical/.test(n) ? 'insurance' : /contract|offer|agreement/.test(n) ? 'contract' : '';
}
// ---- Auto-crop (public/hr-crop.js, FHCrop): documents straightened and
// cleaned, staff photos cut to a 4:5 head-and-shoulders. Runs on the device.
const hxCropKind = type => (type === 'photo' ? 'photo' : 'document');
const hxThumb64 = (c, max = 140) => { const k = Math.min(1, max / Math.max(c.width, c.height)); const t = document.createElement('canvas'); t.width = Math.max(1, Math.round(c.width * k)); t.height = Math.max(1, Math.round(c.height * k)); t.getContext('2d').drawImage(c, 0, 0, t.width, t.height); return t.toDataURL('image/jpeg', 0.8); };
const hxBlobUrl = b => new Promise((ok, fail) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.onerror = () => fail(fr.error); fr.readAsDataURL(b); });
// The crop editor: four corners for a document, a 4:5 box for a photo.
// Resolves { shape } (corners or box), { rotate: true }, { original: true } or null.
function hxCropEditor({ source, kind, corners, box }) {
  return new Promise(resolve => {
    const ov = document.createElement('div');
    ov.className = 'hx-crop-ov';
    ov.innerHTML = `<div class="hx-crop-box" role="dialog" aria-label="Adjust the crop"><div class="hx-crop-h"><b>${kind === 'photo' ? 'Adjust the photo crop' : 'Adjust the document corners'}</b><span class="muted small">${kind === 'photo' ? 'Drag the box to move it, a corner to resize (4:5).' : 'Drag each corner onto the edge of the card or page.'}</span></div>
      <canvas class="hx-crop-cv"></canvas>
      <div class="hx-row"><button type="button" class="btn-yellow" data-a="ok">Apply crop</button><button type="button" class="fe-btn ghost" data-a="reset">Reset</button><button type="button" class="fe-btn ghost" data-a="rotate">Rotate 90°</button><button type="button" class="fe-btn ghost" data-a="original">Use original</button><button type="button" class="fe-btn ghost" data-a="cancel">Cancel</button></div></div>`;
    document.body.appendChild(ov);
    const cv = ov.querySelector('canvas'), g = cv.getContext('2d');
    const k = Math.min(1, Math.min(window.innerWidth * 0.86, 1100) / source.width, (window.innerHeight * 0.68) / source.height);
    cv.width = Math.round(source.width * k); cv.height = Math.round(source.height * k);
    const W = source.width, H = source.height;
    const start = () => (kind === 'photo' ? Object.assign({}, box || FHCrop.centreBox(W, H)) : (corners || [{ x: W * 0.05, y: H * 0.05 }, { x: W * 0.95, y: H * 0.05 }, { x: W * 0.95, y: H * 0.95 }, { x: W * 0.05, y: H * 0.95 }]).map(p => ({ x: p.x, y: p.y })));
    let shape = start();
    const pts = () => (kind === 'photo' ? [{ x: shape.x, y: shape.y }, { x: shape.x + shape.w, y: shape.y }, { x: shape.x + shape.w, y: shape.y + shape.h }, { x: shape.x, y: shape.y + shape.h }] : shape);
    const draw = () => {
      g.drawImage(source, 0, 0, cv.width, cv.height);
      const q = pts().map(p => ({ x: p.x * k, y: p.y * k }));
      g.save(); g.fillStyle = 'rgba(0,0,0,.45)'; g.beginPath(); g.rect(0, 0, cv.width, cv.height);
      g.moveTo(q[0].x, q[0].y); for (let i = 3; i >= 0; i--) g.lineTo(q[i].x, q[i].y); g.closePath(); g.fill('evenodd'); g.restore();
      g.strokeStyle = '#FDCB3C'; g.lineWidth = 2; g.beginPath(); q.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.closePath(); g.stroke();
      q.forEach(p => { g.fillStyle = '#FDCB3C'; g.strokeStyle = '#1d1d1d'; g.beginPath(); g.arc(p.x, p.y, 9, 0, 7); g.fill(); g.stroke(); });
    };
    let drag = null;
    const at = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) / k * (cv.width / r.width), y: (e.clientY - r.top) / k * (cv.height / r.height) }; };
    const clampP = p => ({ x: Math.max(0, Math.min(W, p.x)), y: Math.max(0, Math.min(H, p.y)) });
    cv.addEventListener('pointerdown', e => {
      const p = at(e), q = pts();
      const near = q.map((c, i) => [Math.hypot(c.x - p.x, c.y - p.y) * k, i]).sort((a, b) => a[0] - b[0])[0];
      if (near[0] < 22) drag = { corner: near[1], from: p, shape0: JSON.parse(JSON.stringify(shape)) };
      else if (kind === 'photo' && p.x > shape.x && p.x < shape.x + shape.w && p.y > shape.y && p.y < shape.y + shape.h) drag = { move: true, from: p, shape0: Object.assign({}, shape) };
      if (drag) { cv.setPointerCapture(e.pointerId); e.preventDefault(); }
    });
    cv.addEventListener('pointermove', e => {
      if (!drag) return;
      const p = clampP(at(e));
      if (kind !== 'photo') { shape[drag.corner] = p; draw(); return; }
      const s0 = drag.shape0;
      if (drag.move) { shape.x = Math.max(0, Math.min(W - s0.w, s0.x + p.x - drag.from.x)); shape.y = Math.max(0, Math.min(H - s0.h, s0.y + p.y - drag.from.y)); draw(); return; }
      // Resize from a corner, the opposite corner fixed, keeping 4:5.
      const opp = [{ x: s0.x + s0.w, y: s0.y + s0.h }, { x: s0.x, y: s0.y + s0.h }, { x: s0.x, y: s0.y }, { x: s0.x + s0.w, y: s0.y }][drag.corner];
      let w = Math.max(60, Math.abs(p.x - opp.x)); let h = w / FHCrop.PHOTO;
      if (Math.abs(p.y - opp.y) > h) { h = Math.max(75, Math.abs(p.y - opp.y)); w = h * FHCrop.PHOTO; }
      let x = p.x < opp.x ? opp.x - w : opp.x, y = p.y < opp.y ? opp.y - h : opp.y;
      if (x < 0 || y < 0 || x + w > W || y + h > H) return;
      shape = { x, y, w, h }; draw();
    });
    cv.addEventListener('pointerup', () => { drag = null; });
    const done = v => { ov.remove(); document.removeEventListener('keydown', esc); resolve(v); };
    const esc = e => { if (e.key === 'Escape') done(null); };
    document.addEventListener('keydown', esc);
    ov.querySelector('.hx-row').addEventListener('click', e => {
      const a = e.target.dataset && e.target.dataset.a; if (!a) return;
      if (a === 'ok') { if (kind !== 'photo' && !FHCrop.isPlausibleQuad(FHCrop.orderCorners(shape), W, H) && FHCrop.quadArea(FHCrop.orderCorners(shape)) < W * H * 0.05) return; done({ shape: kind === 'photo' ? shape : FHCrop.orderCorners(shape) }); }
      if (a === 'reset') { shape = start(); draw(); }
      if (a === 'rotate') done({ rotate: true });
      if (a === 'original') done({ original: true });
      if (a === 'cancel') done(null);
    });
    draw();
  });
}
// Run auto-crop for an upload row (f): sets f.crop, f.cropFile, thumbnails.
async function hxAutoCrop(f) {
  f.cropping = true;
  try {
    const r = await FHCrop.auto(f.file, hxCropKind(f.type), { rot: f.rot || 0 });
    f.crop = r; f.useOriginal = false; f.cropErr = '';
    f.cropFile = new File([await FHCrop.toBlob(r.canvas)], f.file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
    f.thumbs = { before: hxThumb64(r.source), after: hxThumb64(r.canvas) };
  } catch (e) { f.crop = null; f.cropFile = null; f.cropErr = e.message; }
  f.cropping = false;
}
async function hxAdjustCrop(f, redraw) {
  if (!f.crop) return;
  const v = await hxCropEditor({ source: f.crop.source, kind: f.crop.kind, corners: f.crop.corners, box: f.crop.box });
  if (!v) return;
  if (v.original) { f.useOriginal = true; redraw(); return; }
  if (v.rotate) { f.rot = ((f.rot || 0) + 1) % 4; await hxAutoCrop(f); redraw(); return hxAdjustCrop(f, redraw); }
  const out = await FHCrop.apply(f.crop.source, f.crop.kind, v.shape);
  if (f.crop.kind === 'photo') f.crop.box = v.shape; else f.crop.corners = v.shape;
  f.crop.canvas = out.canvas; f.crop.note = 'Crop adjusted by hand'; f.crop.confidence = 1; f.useOriginal = false;
  f.cropFile = new File([await FHCrop.toBlob(out.canvas)], f.file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  f.thumbs.after = hxThumb64(out.canvas);
  redraw();
}
function hxUpload({ staffId = '', type = '' }) {
  const staff = (HR.roster.staff || []).slice().sort((a, b) => FHHR.fullName(a).localeCompare(FHHR.fullName(b)));
  const files = [];
  const today = hxToday();
  feModal('Add documents', 'Each picture is auto-cropped (straightened, colours as taken) and read on this device as soon as it is added: type, dates and the person fill in for you to check. The crop is kept with the original as taken, privately, opened only with the HR PIN.', `<div class="hx-up">
    <label>Employee <select id="hxUpWho"><option value="">Pick a person, or add a file to recognise them…</option>${staff.map(p => `<option value="${esc(p.id)}"${p.id === staffId ? ' selected' : ''}>${esc(FHHR.fullName(p))} (${esc(p.id)})</option>`).join('')}</select></label>
    <label class="hx-drop" id="hxDrop" tabindex="0"><input type="file" id="hxUpFile" accept="image/*,application/pdf" multiple hidden><b>Drop files here</b> or click to choose (on a phone you can take a photo)</label>
    <table class="fe-table hx-up-t" id="hxUpList"><thead><tr><th>File</th><th>Type</th><th>Issued</th><th>Expiry</th><th>Label</th><th></th></tr></thead><tbody></tbody></table>
    <div class="hx-row"><button type="button" class="btn-yellow" id="hxUpGo" disabled>Save</button><span class="small" id="hxUpMsg"></span></div>
  </div>`);
  const list = $('#hxUpList tbody'), go = $('#hxUpGo'), msg = $('#hxUpMsg'), whoSel = $('#hxUpWho');
  const who = () => whoSel.value;
  const person = () => HR.roster.staff.find(p => p.id === who());
  // Roster changes this reading supports, for the chosen person.
  const proposals = f => {
    const r = f.read, p = person();
    if (!r || !p || f.state === 'done') return [];
    const out = [];
    const sure = r.confidence >= 0.6 && (r.checksOk !== false);
    const live = f.expiry && f.expiry > today;
    if ((f.type === 'visa' || f.type === 'eid') && live && !/^done$/i.test(p.visaStatus || '')) out.push({ key: 'visa', label: `Visa status: ${p.visaStatus || '–'} → Done`, set: { visaStatus: 'Done' }, on: sure });
    const mark = (k, last4) => {
      const had = p.docs && p.docs[k];
      if (had && had.onFile && (!last4 || had.last4 === last4)) return;
      out.push({ key: k, label: `${FHHR.DOC_LABEL[k]}: ${had && had.onFile ? '••' + had.last4 : 'missing'} → on file${last4 ? ' ••' + last4 : ''}`, set: { docs: { [k]: { onFile: true, last4: last4 || '' } } }, on: sure && !(had && had.onFile && last4 && had.last4 !== last4) });
    };
    if (f.type === 'passport') mark('passport', r.mrz && r.mrz.kind === 'passport' ? r.last4 : '');
    if (f.type === 'eid') mark('eid', r.mrz && r.mrz.kind === 'eid' ? r.last4 : '');
    if (f.type === 'labour') mark('mol', '');
    if (r.nationality && FHOcr.nationalityName(r.nationality) && !FHOcr.sameNationality(p.nationality || '', r.nationality)) {
      const name = FHOcr.nationalityName(r.nationality);
      out.push({ key: 'nat', label: `Nationality: ${p.nationality || '–'} → ${name}`, set: { nationality: name }, on: !p.nationality && sure });
    }
    return out.map(x => Object.assign(x, { on: f.picks && x.key in f.picks ? f.picks[x.key] : x.on }));
  };
  const readLine = f => {
    if (f.reading != null) return `<div class="hx-ocr"><span class="hx-ocr-bar"><i id="hxp-${f.n}" style="width:${Math.round(f.reading * 100)}%"></i></span> Reading the document on this device…</div>`;
    if (f.readErr) return `<div class="hx-ocr hx-ocr-warn">Could not read it (${esc(f.readErr)}): fill in the details.</div>`;
    const r = f.read; if (!r) return '';
    const bits = [];
    bits.push(`<b>${esc(FHHR.DOC_TYPE[r.type] ? FHHR.DOC_TYPE[r.type].label : r.type)}</b> ${Math.round(r.confidence * 100)}%`);
    if (r.name) bits.push('Name: ' + esc(r.name));
    if (r.person) { const p = HR.roster.staff.find(x => x.id === r.person.id); if (p) bits.push('Looks like <b>' + esc(FHHR.fullName(p)) + '</b>'); }
    if (r.nationality) bits.push('Nationality: ' + esc(FHOcr.nationalityName(r.nationality) || r.nationality));
    if (r.expiry) bits.push('Expiry ' + hrDate(r.expiry));
    if (r.checksOk != null) bits.push(r.checksOk ? '<span class="fe-ok">check digits ✓</span>' : '<span class="fe-bad">check digits ✗ — compare with the document</span>');
    const warn = r.person && who() && r.person.id !== who() ? `<div class="fe-bad small">The name on it looks like ${esc(FHHR.fullName(HR.roster.staff.find(x => x.id === r.person.id)))}, not the person picked above.</div>` : '';
    const low = r.confidence < 0.6 || r.checksOk === false;
    const props = proposals(f);
    return `<div class="hx-ocr${low ? ' hx-ocr-warn' : ''}">Read from the scan: ${bits.join(' · ')}${low ? ' · <b>please check</b>' : ''}${warn}
      ${props.length ? `<div class="hx-prop"><b>Also update the roster</b> ${props.map(x => `<label><input type="checkbox" data-pick="${x.key}"${x.on ? ' checked' : ''}> ${esc(x.label)}</label>`).join('')}</div>` : ''}</div>`;
  };
  const cropCell = f => {
    if (f.isPdf) return '';
    if (f.cropping) return '<div class="hx-crop-st muted small">Cropping on this device…</div>';
    if (f.cropErr) return `<div class="hx-crop-st small fe-warn">Not cropped (${esc(f.cropErr)}): kept as taken.</div>`;
    if (!f.crop) return '';
    const ok = f.crop.confidence > 0;
    return `<div class="hx-crop-row"><img class="hx-crop-th" src="${f.thumbs.before}" alt="As taken"><span aria-hidden="true">→</span><img class="hx-crop-th${f.useOriginal ? ' hx-crop-off' : ''}" src="${f.useOriginal ? f.thumbs.before : f.thumbs.after}" alt="Saved picture"></div>
      <div class="hx-crop-st small ${f.useOriginal ? 'muted' : ok ? 'fe-ok' : 'fe-warn'}">${f.useOriginal ? 'Original kept, not cropped' : (ok ? 'Auto-cropped ✓ ' : '') + esc(f.crop.note)}</div>
      <div class="hx-row hx-crop-btns"><button type="button" class="fe-btn ghost hx-mini" data-adjust="${f.n}">Adjust crop</button>${f.useOriginal ? `<button type="button" class="fe-btn ghost hx-mini" data-usecrop="${f.n}">Use the crop</button>` : `<button type="button" class="fe-btn ghost hx-mini" data-useorig="${f.n}">Use original</button>`}</div>`;
  };
  const auto = (f, k) => (f.auto && f.auto[k] && !(f.touched && f.touched[k]) ? ' hx-auto" title="Read from the scan' : '');
  const draw = () => {
    list.innerHTML = files.length ? files.map((f, i) => `<tr data-i="${i}"><td class="hr-wrap">${cropCell(f)}${esc(f.file.name)} <span class="muted small">${(f.file.size / 1024).toFixed(0)} KB</span>${f.state ? `<div class="small ${f.state === 'done' ? 'fe-ok' : f.state === 'busy' ? 'muted' : 'fe-bad'}">${esc(f.note || '')}</div>` : ''}</td>
      <td><select data-k="type" class="${auto(f, 'type')}"><option value="">Pick…</option>${FHHR.DOC_TYPES.map(t => `<option value="${t.key}"${f.type === t.key ? ' selected' : ''}>${esc(t.label)}</option>`).join('')}</select></td>
      <td><input type="date" data-k="issued" value="${esc(f.issued || '')}" class="${auto(f, 'issued')}"></td>
      <td><input type="date" data-k="expiry" value="${esc(f.expiry || '')}" class="${auto(f, 'expiry')}"${f.type && !FHHR.DOC_TYPE[f.type].expiry ? ' disabled title="Not needed for this type"' : ''}></td>
      <td><input type="text" data-k="label" maxlength="80" value="${esc(f.label || '')}"></td>
      <td><button type="button" class="fe-btn ghost" data-rm="${i}" aria-label="Remove ${esc(f.file.name)}">✕</button></td></tr>
      <tr class="hx-ocr-row" data-i="${i}"><td colspan="6">${readLine(f)}</td></tr>`).join('') : '<tr><td colspan="6" class="fe-empty">No files chosen yet.</td></tr>';
    go.disabled = !files.some(f => f.state !== 'done') || files.some(f => f.reading != null || f.cropping);
    go.textContent = files.some(f => f.cropping) ? 'Cropping…' : files.some(f => f.reading != null) ? 'Reading…' : 'Save';
  };
  // Read files one at a time (one OCR engine), as soon as they are added.
  let queue = Promise.resolve(), n = 0;
  const readFile = f => {
    f.reading = 0;
    queue = queue.then(async () => {
      if (!files.includes(f)) return;
      if (!f.isPdf) { draw(); await hxAutoCrop(f); if (list.isConnected) draw(); }
      try {
        const r = await FHOcr.read(f.cropFile || f.file, { staff: HR.roster.staff, asOf: today, onProgress: p => { f.reading = p; const bar = document.getElementById('hxp-' + f.n); if (bar) bar.style.width = Math.round(p * 100) + '%'; } });
        f.read = r; f.auto = {};
        const t = f.touched || {};
        if (!t.type && (r.confidence >= 0.5 || !f.type)) { f.type = r.type; f.auto.type = true; }
        if (!t.issued && r.issued) { f.issued = r.issued; f.auto.issued = true; }
        if (!t.expiry && r.expiry && FHHR.DOC_TYPE[f.type] && FHHR.DOC_TYPE[f.type].expiry) { f.expiry = r.expiry; f.auto.expiry = true; }
        if (!who() && r.person) whoSel.value = r.person.id;
        if (f.crop && hxCropKind(f.type) !== f.crop.kind) await hxAutoCrop(f); // the reader says it is a photo, or the other way round
      } catch (e) { f.readErr = e.message; }
      f.reading = null;
      if (list.isConnected) draw();
    });
  };
  const add = fl => {
    [...fl].forEach(file => { const f = { n: ++n, file, isPdf: file.type === 'application/pdf' || /\.pdf$/i.test(file.name), type: type || hxGuessType(file.name), issued: '', expiry: '', label: '', touched: type ? { type: true } : {} }; files.push(f); readFile(f); });
    type = ''; draw();
  };
  const inp = $('#hxUpFile'), drop = $('#hxDrop');
  inp.onchange = () => { add(inp.files); inp.value = ''; };
  drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inp.click(); } };
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('hx-over'); };
  drop.ondragleave = () => drop.classList.remove('hx-over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('hx-over'); add(e.dataTransfer.files); };
  whoSel.onchange = () => draw();
  list.addEventListener('input', e => {
    const tr = e.target.closest('tr[data-i]'); if (!tr) return;
    const f = files[+tr.dataset.i];
    if (e.target.dataset.pick) { f.picks = Object.assign({}, f.picks, { [e.target.dataset.pick]: e.target.checked }); return; }
    if (!e.target.dataset.k) return;
    f[e.target.dataset.k] = e.target.value; f.touched[e.target.dataset.k] = true;
    if (e.target.dataset.k === 'type' && f.crop && !f.cropping && hxCropKind(f.type) !== f.crop.kind) { hxAutoCrop(f).then(draw); draw(); return; }
    if (e.target.dataset.k === 'type' || e.target.dataset.k === 'expiry') draw();
  });
  list.addEventListener('click', e => {
    const b = e.target.closest('[data-rm]'); if (b) { files.splice(+b.dataset.rm, 1); draw(); return; }
    const byN = el => files.find(x => String(x.n) === el.dataset.adjust || String(x.n) === el.dataset.useorig || String(x.n) === el.dataset.usecrop);
    const a = e.target.closest('[data-adjust],[data-useorig],[data-usecrop]'); if (!a) return;
    const f = byN(a); if (!f) return;
    if (a.dataset.adjust) hxAdjustCrop(f, draw);
    else { f.useOriginal = !!a.dataset.useorig; draw(); }
  });
  go.onclick = async () => {
    const sid = who();
    if (!sid) { msg.className = 'small fe-bad'; msg.textContent = 'Pick the employee first.'; return; }
    const todo = files.filter(f => f.state !== 'done');
    for (const f of todo) {
      if (!f.type) { msg.className = 'small fe-bad'; msg.textContent = `Pick a type for ${f.file.name}.`; return; }
      const err = FHHR.validateDocMeta({ type: f.type, issued: f.issued || null, expiry: f.expiry || null, label: f.label });
      if (err) { msg.className = 'small fe-bad'; msg.textContent = `${f.file.name}: ${err}`; return; }
    }
    go.disabled = true; msg.className = 'small muted'; msg.textContent = 'Saving…';
    let ok = 0, changed = 0;
    for (const f of todo) {
      const picks = proposals(f).filter(x => x.on);
      f.state = 'busy'; f.note = 'Uploading…'; draw(); go.disabled = true;
      try {
        const isPdf = f.file.type === 'application/pdf' || /\.pdf$/i.test(f.file.name);
        if (isPdf && f.file.size > HX_MAX) throw new Error(`${(f.file.size / 1048576).toFixed(1)} MB: the limit is 3 MB. Scan at a lower resolution or split it.`);
        const cropped = !isPdf && f.crop && f.cropFile && !f.useOriginal;
        const data = isPdf ? await hxRead(f.file) : cropped ? await hxBlobUrl(f.cropFile) : await hxShrink(f.file, f.type === 'photo' ? 800 : 1600);
        let original;
        if (cropped) for (const q of [0.92, 0.85, 0.75]) { original = await hxShrink(f.file, 3000, q); if (original.length * 0.75 <= 2.8 * 1048576) break; } // stay under 3 MB
        const { status, j } = await hxApi('POST', '', { docs: 'upload', staffId: sid, type: f.type, issued: f.issued || null, expiry: FHHR.DOC_TYPE[f.type].expiry ? f.expiry || null : null, label: f.label, fileName: isPdf ? f.file.name : f.file.name.replace(/\.[^.]+$/, '') + '.jpg', data, original });
        if (status !== 200) throw new Error(j.error || 'HTTP ' + status);
        if (j.replaced) HX.docs.filter(x => x.staffId === sid && x.type === 'photo').forEach(x => hxForget(x.id));
        HX.docs = HX.docs.filter(x => !(j.replaced && x.staffId === sid && x.type === 'photo')).concat(j.doc);
        f.state = 'done'; f.note = 'Saved'; ok++;
        if (picks.length) {
          const upd = Object.assign({ staffId: sid, docId: j.doc.id }, ...picks.map(x => x.set));
          if (picks.filter(x => x.set.docs).length > 1) upd.docs = Object.assign({}, ...picks.filter(x => x.set.docs).map(x => x.set.docs));
          const res = await hxApi('POST', '', { scanUpdate: upd });
          if (res.status === 200) { hxPatchPerson(res.j.person); changed += picks.length; f.note = `Saved; roster updated (${picks.map(x => x.label.split(':')[0]).join(', ')})`; }
          else f.note = 'Saved, but the roster was not updated: ' + (res.j.error || res.status);
        }
      } catch (e) { f.state = 'fail'; f.note = e.message; }
      draw();
    }
    msg.className = 'small ' + (ok === todo.length ? 'fe-ok' : 'fe-bad');
    msg.textContent = (ok === todo.length ? `${ok} saved.` : `${ok} of ${todo.length} saved; see the errors above.`) + (changed ? ` ${changed} roster change${changed === 1 ? '' : 's'} applied.` : '');
    render();
  };
  draw();
  if (staffId && type) setTimeout(() => inp.click(), 0);
}
// A person's roster entry after a confirmed scan change (server's merged copy).
function hxPatchPerson(p) {
  if (!p || !HR.roster) return;
  HR.roster = Object.assign({}, HR.roster, { staff: HR.roster.staff.map(x => (x.id === p.id ? p : x)) });
}
// "Read again" for a stored document: fills the viewer's form for review and
// offers the same roster changes.
async function hxReadAgain(d) {
  const btn = $('#hxReread'), box = $('#hxRereadOut');
  if (!btn || !box) return;
  btn.disabled = true; btn.textContent = 'Reading…';
  try {
    const u = await hxUrl(d.id);
    const blob = await (await fetch(u)).blob();
    const r = await FHOcr.read(new File([blob], d.fileName, { type: d.mime }), { staff: HR.roster.staff, asOf: hxToday(), onProgress: p => { btn.textContent = `Reading… ${Math.round(p * 100)}%`; } });
    const ed = $('#hxEdit');
    if (!ed) return;
    const fill = (k, v) => { if (v && ed[k] && ed[k].value !== v) { ed[k].value = v; ed[k].classList.add('hx-auto'); } };
    if (r.confidence >= 0.5) fill('type', r.type);
    fill('issued', r.issued);
    if (FHHR.DOC_TYPE[ed.type.value].expiry) fill('expiry', r.expiry);
    const p = HR.roster.staff.find(x => x.id === d.staffId);
    const props = [];
    const t = ed.type.value, live = ed.expiry.value && ed.expiry.value > hxToday();
    if ((t === 'visa' || t === 'eid') && live && p && !/^done$/i.test(p.visaStatus || '')) props.push({ label: `Visa status → Done`, set: { visaStatus: 'Done' } });
    const k = t === 'passport' ? 'passport' : t === 'eid' ? 'eid' : t === 'labour' ? 'mol' : null;
    const last4 = r.mrz && ((k === 'passport' && r.mrz.kind === 'passport') || (k === 'eid' && r.mrz.kind === 'eid')) ? r.last4 : '';
    if (k && p && !(p.docs[k] && p.docs[k].onFile && (!last4 || p.docs[k].last4 === last4))) props.push({ label: `${FHHR.DOC_LABEL[k]} → on file${last4 ? ' ••' + last4 : ''}`, set: { docs: { [k]: { onFile: true, last4 } } } });
    if (r.nationality && p && FHOcr.nationalityName(r.nationality) && !FHOcr.sameNationality(p.nationality || '', r.nationality)) props.push({ label: `Nationality → ${FHOcr.nationalityName(r.nationality)}`, set: { nationality: FHOcr.nationalityName(r.nationality) }, off: !!p.nationality });
    box.innerHTML = `<div class="hx-ocr${r.confidence < 0.6 || r.checksOk === false ? ' hx-ocr-warn' : ''}">Read: <b>${esc(FHHR.DOC_TYPE[r.type].label)}</b> ${Math.round(r.confidence * 100)}%${r.expiry ? ' · expiry ' + hrDate(r.expiry) : ''}${r.checksOk != null ? (r.checksOk ? ' · <span class="fe-ok">check digits ✓</span>' : ' · <span class="fe-bad">check digits ✗</span>') : ''}${r.person && r.person.id !== d.staffId ? ' · <span class="fe-bad">the name looks like someone else</span>' : ''}. Changed fields are tinted: press Save to keep them.
      ${props.length ? `<div class="hx-prop"><b>Roster</b> ${props.map((x, i) => `<label><input type="checkbox" data-rp="${i}"${x.off ? '' : ' checked'}> ${esc(x.label)}</label>`).join('')}<button type="button" class="fe-btn ghost hx-mini" id="hxApplyRoster">Apply to roster</button></div>` : ''}</div>`;
    const ap = $('#hxApplyRoster');
    if (ap) ap.onclick = async () => {
      const picks = props.filter((x, i) => box.querySelector(`[data-rp="${i}"]`).checked);
      if (!picks.length) return;
      ap.disabled = true; ap.textContent = 'Applying…';
      const upd = Object.assign({ staffId: d.staffId, docId: d.id }, ...picks.map(x => x.set));
      const docs = picks.filter(x => x.set.docs); if (docs.length > 1) upd.docs = Object.assign({}, ...docs.map(x => x.set.docs));
      const res = await hxApi('POST', '', { scanUpdate: upd });
      if (res.status === 200) { hxPatchPerson(res.j.person); ap.textContent = 'Applied ✓'; render(); } else { ap.disabled = false; ap.textContent = 'Failed: ' + (res.j.error || res.status); }
    };
  } catch (e) { box.innerHTML = `<div class="hx-ocr hx-ocr-warn">Could not read it: ${esc(e.message)}</div>`; }
  if (btn.isConnected) { btn.disabled = false; btn.textContent = 'Read again'; }
}
// The HR PIN panel, shared by #hr and #hrdeck (one PIN per browser tab).
function hrLockInto(lock) {
  if (hrPin() && HR.state === 'locked' && !HR.loading && !HR.error) { hrLoad(); }
  lock.hidden = false;
  lock.innerHTML = HR.state === 'unset'
    ? `<h3>HR</h3><p>The HR PIN is not set on the server yet. In Vercel → Project → Settings → Environment Variables, add <b>HR_PIN</b> (at least 6 characters) and redeploy.</p>`
    : `<h3>HR · staff and payroll</h3><p class="muted small">Staff names and salaries. Enter the HR PIN to open. It is asked again after every refresh.</p>
      <form class="hr-pin"><input type="password" inputmode="numeric" autocomplete="off" placeholder="HR PIN" aria-label="HR PIN" required minlength="6"><button type="submit" class="btn-yellow">Open</button></form>
      ${HR.error ? `<p class="fe-bad small">${esc(HR.error)}</p>` : ''}`;
  const f = lock.querySelector('.hr-pin');
  if (f) f.onsubmit = e => { e.preventDefault(); hrSetPin(f.querySelector('input').value.trim()); HR.error = ''; lock.querySelector('button').disabled = true; hrLoad(); };
}
function renderHr() {
  const lock = $('#hr-lock'), body = $('#hr-body');
  if (!lock || !body) return;
  if (HR.state !== 'open') {
    body.hidden = true;
    hrLockInto(lock);
    return;
  }
  lock.hidden = true; body.hidden = false;
  const r = hrScoped();
  const bar = $('#hr-bar');
  if (!r || !r.staff) {
    bar.innerHTML = hrBarHtml(null);
    hrWireBar();
    $('#kpi-hr').innerHTML = '';
    ['hr-checks', 'hr-roster', 'hr-pay', 'hr-sal'].forEach(id => { const t = $('#' + id); if (t) t.innerHTML = `<tbody><tr><td class="fe-empty">No salary sheet uploaded yet. Use “Upload salary sheet” above.</td></tr></tbody>`; });
    ['c-hr-pay', 'c-hr-role', 'c-hr-team'].forEach(id => mk(id, { __empty: true, __emptyText: 'Upload the salary sheet to see this.' }));
    return;
  }
  const months = r.months || [];
  if (!HR.month || !months.includes(HR.month)) HR.month = months[months.length - 1];
  const m = HR.month;
  // A role or team picked on a chart narrows everything but the two charts.
  if (HR.sel && !r.staff.some(hrSelOk)) HR.sel = null;
  const rAll = r;
  const rs = HR.sel ? Object.assign({}, r, { staff: r.staff.filter(hrSelOk), unmatched: [], sheetTotals: null }) : r;
  bar.innerHTML = hrBarHtml(r);
  hrWireBar();
  const today = dkey(Date.now());
  const s = FHHR.summary(rs, m, { asOf: today });
  const net = hrNetByMonth();
  const totals = FHHR.monthlyTotals(rs);
  const payPct = net[m] && !HR.sel ? totals[m] / net[m] : null;
  const dctx = { m, months, staff: rs.staff, active: rs.staff.filter(p => FHHR.activeIn(p, m)), today, totals, net };
  renderHrSalary(rs);
  const dr = k => hrDrill(k, dctx);
  const asOfTxt = hrDate(s.asOf);
  kpis('kpi-hr', [
    ['Headcount', cnt(s.headcount), false, dr('headcount'), false, `Staff who had joined by the end of ${FHHR.monthLabel(m)}${(S.f.location || 'All') !== 'All' ? ' in the selected branch' : ''}.`, 'drill'],
    ['New Joiners', cnt(s.joiners), false, dr('joiners'), false, s.joinerNames.length ? 'Joined this month: ' + s.joinerNames.join(', ') : 'Nobody joined this month.', 'drill'],
    ['Avg Tenure', s.avgTenureMonths.toFixed(1) + ' mo', false, dr('tenure'), false, `Average service as of ${asOfTxt}.`, 'drill'],
    ['Paid in Month', money(s.paid), false, dr('paid'), false, `Salaries paid for ${FHHR.monthLabel(m)} as recorded on the sheet (joiners pro-rata). The finance pages use this as payroll for the month.`, 'drill'],
    ['Monthly Package', money(s.package), false, dr('package'), false, 'Sum of full monthly packages (basic + housing + travel + other) of staff on board.', 'drill'],
    ['Payroll % of Net Sales', payPct != null ? pc(payPct, 1) : '–', false, HR.sel ? null : dr('pct'), false, HR.sel ? 'Not split by role or team: clear the selection to see it.' : payPct != null ? `${money(totals[m])} paid ÷ ${money(net[m])} Net Sales in ${FHHR.monthLabel(m)}${(S.f.location || 'All') !== 'All' ? ' (branch staff and branch sales only; central kitchen and head office are left out)' : ''}.` : 'No full month of sales for this month (order history starts 17 Aug 2026).', HR.sel ? undefined : 'drill'],
    ['Avg Package', money(s.avgPackage), false, dr('package'), false, `Basic is ${s.basicShare != null ? pc(s.basicShare, 1) : '–'} of packages; basic drives gratuity and leave pay.`, 'drill'],
    ['Missing IBAN (WPS)', cnt(s.noIban), false, dr('iban'), false, 'Staff with no bank IBAN on the sheet: their salary cannot be paid through WPS.', 'drill'],
    ['Visa Pending', cnt(s.visaPending), false, dr('visa'), false, 'Visa status other than "Done".', 'drill'],
    ['Missing Emirates ID', cnt(s.noEid), false, dr('eid'), false, 'No Emirates ID number on the sheet.', 'drill'],
    ['Missing MOL', cnt(s.noMol), false, dr('mol'), false, 'No MOL (work permit) number on the sheet.', 'drill'],
    ['Gratuity Accrued', money(s.gratuity), false, dr('gratuity'), false, `Estimate as of ${asOfTxt}: basic ÷ 30 × 21 days × years of service, for each person (UAE rule for the first 5 years). Payable after one year of service; shown as the provision building up.`, 'drill'],
    ['Leave Accrued', money(s.leaveValue), false, dr('leave'), false, `Estimate as of ${asOfTxt}: 30 days a year of service, paid on basic + housing ÷ 30, assuming no leave taken yet.`, 'drill'],
    ['In Probation', cnt(s.inProbation), false, dr('probation'), false, `Staff within 6 months of joining as of ${asOfTxt}; ${s.probationSoon} end${s.probationSoon === 1 ? 's' : ''} within 30 days.`, 'drill']
  ]);

  // Paid vs package by month, with payroll % of Net Sales.
  const pkgBy = months.map(mm => rs.staff.filter(p => FHHR.activeIn(p, mm)).reduce((a, p) => a + p.total, 0));
  mk('c-hr-pay', {
    type: 'bar',
    data: { labels: months.map(FHHR.monthLabel), datasets: [
      { type: 'bar', label: 'Paid', data: months.map(mm => totals[mm]), backgroundColor: months.map(mm => (mm === m ? K : Y)), order: 2, datalabels: lbl(money, { align: 'end', anchor: 'end' }) },
      { type: 'line', label: 'Full package', data: pkgBy, borderColor: GREY, backgroundColor: GREY, borderDash: [5, 4], pointRadius: 3, order: 1, datalabels: { display: false } },
      { type: 'line', label: 'Payroll % of Net Sales', hidden: !!HR.sel, data: months.map(mm => (net[mm] && !HR.sel ? totals[mm] / net[mm] * 100 : null)), borderColor: BLUE, backgroundColor: BLUE, pointRadius: 3, yAxisID: 'y1', order: 0, datalabels: { display: true, color: BLUE, align: 'top', font: { size: 10, weight: 700 }, formatter: v => (v == null ? '' : v.toFixed(1) + '%') } }
    ] },
    options: baseOpts({
      plugins: { legend: { display: true, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 10 } } }, tooltip: Object.assign({}, pbiTooltip, { callbacks: { label: c => (c.dataset.yAxisID === 'y1' ? `${c.dataset.label}: ${c.raw == null ? '–' : c.raw.toFixed(1) + '%'}` : `${c.dataset.label}: ${feAmt(c.raw)}`) } }) },
      scales: { x: { ...gridless }, y: { beginAtZero: true, ticks: { callback: money, maxTicksLimit: 5 }, grid: { color: '#eee' } }, y1: { position: 'right', beginAtZero: true, grid: { display: false }, ticks: { callback: v => v + '%', maxTicksLimit: 5 } } },
      onClick: (e, els) => { const el = els && els[0]; if (el) setTimeout(() => { HR.month = months[el.index]; render(); }, 0); }
    })
  });
  const active = rAll.staff.filter(p => FHHR.activeIn(p, m));
  const byRole = {}, byTeam = {};
  active.forEach(p => { byRole[p.role || '(no role)'] = (byRole[p.role || '(no role)'] || 0) + 1; byTeam[hrLocName(p)] = (byTeam[hrLocName(p)] || 0) + 1; });
  const roleRows = Object.entries(byRole).map(([k, v]) => ({ k, v })).sort((a, b) => b.v - a.v);
  const teamRows = Object.entries(byTeam).map(([k, v]) => ({ k, v })).sort((a, b) => b.v - a.v);
  hbar('c-hr-role', roleRows, { fmt: v => String(v), name: 'Staff' });
  donut('c-hr-team', teamRows, { fmt: v => String(v) });
  hrChartClick('c-hr-role', 'role', roleRows);
  hrChartClick('c-hr-team', 'location', teamRows, ['#FCD258', '#3a3a3a', '#1e88e5', '#ff7043', '#8e24aa', '#ec407a', '#26a69a', '#7cb342', '#795548', '#9e9e9e']);

  // Checks.
  const ch = FHHR.checks(rs, { asOf: today, docs: HX.docs, absence: HA.doc, absenceMonths: haMarkedMonths() });
  const sev = { error: ['fe-bad', 'Fix'], warn: ['fe-warn', 'Follow up'], info: ['muted', 'Note'] };
  $('#hr-checks').innerHTML = `<thead><tr><th>Priority</th><th>Area</th><th>Employee</th><th>Issue</th><th>Action</th></tr></thead><tbody>${
    ch.length ? ch.map(c => `<tr${c.id ? ` class="fe-click" data-key="${esc(c.id)}" title="Open ${esc(c.who)}"` : ''}><td><span class="hr-sev hr-sev-${c.severity}">${sev[c.severity][1]}</span></td><td>${esc(c.area)}</td><td>${esc(c.who || '–')}${c.id ? ` <span class="muted small">${esc(c.id)}</span>` : ''}</td><td class="hr-wrap">${esc(c.issue)}</td><td class="hr-wrap muted">${esc(c.action)}${c.teamName ? ` <button type="button" class="fe-btn ghost hr-rm" data-name="${esc(c.teamName)}" title="Take ${esc(c.teamName)} off this list; stays off when the sheet is uploaded again">Remove</button>` : ''}</td></tr>`).join('')
      : '<tr><td colspan="5" class="fe-empty">Nothing to fix.</td></tr>'}</tbody>`;
  $('#hr-checks-count').textContent = `${ch.filter(c => c.severity === 'error').length} to fix · ${ch.filter(c => c.severity === 'warn').length} to follow up · ${ch.filter(c => c.severity === 'info').length} notes`;

  // Roster.
  const staff = rs.staff.slice().sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  const rosterRow = p => { const sd = FHHR.serviceDays(p, today), pe = FHHR.probationEnd(p); return `<tr data-key="${esc(p.id)}" class="fe-click${FHHR.activeIn(p, m) ? '' : ' fe-it-out'}" title="${FHHR.activeIn(p, m) ? 'Open ' + esc(FHHR.fullName(p)) : 'Joined after this month'}"><td>${esc(p.id)}</td><td class="hx-namecell">${hxAvatar(p, hxBest(p.id, 'photo'), 'hx-av-xs')}${esc(FHHR.fullName(p))}</td><td>${hrPickHtml(p, 'role')}</td><td><select class="hr-locsel" data-loc="${esc(p.id)}" aria-label="Location of ${esc(FHHR.fullName(p))}" title="${p.locationSet ? 'Picked on the dashboard' : p.location ? 'From the team sheet' : 'Not set: shows only under Branch All'}">${hrLocOptions(p.location)}</select></td><td>${hrPickHtml(p, 'station')}</td><td>${hrDate(p.joiningDate)}</td><td class="num">${sd ? (sd / 30.4375).toFixed(1) + ' mo' : '–'}</td><td>${esc(p.nationality)}</td><td class="num">${feAmt(p.basic)}</td><td class="num">${feAmt(p.housing)}</td><td class="num">${feAmt(p.travel)}</td><td class="num">${feAmt(p.other)}</td><td class="num"><b>${feAmt(p.total)}</b></td><td>${/^done$/i.test(p.visaStatus) ? '<span class="fe-ok">Done</span>' : `<span class="fe-warn">${esc(p.visaStatus || '–')}</span>`}</td><td>${hrDoc(p.docs.iban)}</td><td>${hrDoc(p.docs.eid)}</td><td>${hrDoc(p.docs.mol)}</td><td>${hrDoc(p.docs.passport)}</td><td${pe && pe > today ? '' : ' class="muted"'}>${pe ? hrDate(pe) + (pe <= today ? ' (passed)' : '') : '–'}</td><td class="num">${feAmt(FHHR.gratuity(p, today))}</td></tr>`; };
  const grpHead = g => { const act = g.items.filter(p => FHHR.activeIn(p, m)); const paid = act.reduce((a, p) => a + (+p.paid[m] || 0), 0); return `<tr class="hr-grp${g.loc ? '' : ' hr-grp-none'}"><td colspan="20"><b>${esc(g.label)}</b> <span class="muted small">${act.length} staff in ${FHHR.monthLabel(m)} · package AED ${feAmt(act.reduce((a, p) => a + p.total, 0))} a month · paid AED ${feAmt(paid)}${g.loc ? '' : ' · shows only under Branch: All'}</span>${g.loc ? '' : ' <button type="button" class="fe-link" data-assign="1">Assign</button>'}</td></tr>`; };
  $('#hr-roster').innerHTML = `<thead><tr><th>ID</th><th>Name</th><th>Role</th><th>Location</th><th>Station</th><th>Joined</th><th class="num">Service</th><th>Nationality</th><th class="num">Basic</th><th class="num">Housing</th><th class="num">Travel</th><th class="num">Other</th><th class="num">Package</th><th>Visa</th><th>IBAN</th><th>Emirates ID</th><th>MOL</th><th>Passport</th><th>Probation ends</th><th class="num">Gratuity est.</th></tr></thead><tbody>${
    hrByLocation(staff).map(g => grpHead(g) + g.items.map(rosterRow).join('')).join('')
  }<tr class="fe-total"><td></td><td>Total (${staff.length})</td><td colspan="6"></td><td class="num">${feAmt(sum(staff, p => p.basic))}</td><td class="num">${feAmt(sum(staff, p => p.housing))}</td><td class="num">${feAmt(sum(staff, p => p.travel))}</td><td class="num">${feAmt(sum(staff, p => p.other))}</td><td class="num">${feAmt(sum(staff, p => p.total))}</td><td colspan="6"></td><td class="num">${feAmt(sum(staff, p => FHHR.gratuity(p, today)))}</td></tr></tbody>`;

  // Pay by month against what was expected.
  $('#hr-pay').innerHTML = `<thead><tr><th>ID</th><th>Name</th><th>Joined</th><th class="num">Package</th>${months.map(mm => `<th class="num${mm === m ? ' fe-sorted' : ''}">${FHHR.monthLabel(mm)}</th>`).join('')}<th class="num">Total paid</th></tr></thead><tbody>${
    hrByLocation(staff).map(g => `<tr class="hr-grp${g.loc ? '' : ' hr-grp-none'}"><td colspan="${months.length + 5}"><b>${esc(g.label)}</b> <span class="muted small">${g.items.length} staff · paid AED ${feAmt(g.items.reduce((a, p) => a + months.reduce((b, mm) => b + (+p.paid[mm] || 0), 0), 0))} over ${months.length} month${months.length === 1 ? '' : 's'}</span></td></tr>` + g.items.map(p => `<tr class="fe-click" data-key="${esc(p.id)}"><td>${esc(p.id)}</td><td>${esc(FHHR.fullName(p))}</td><td>${hrDate(p.joiningDate)}</td><td class="num">${feAmt(p.total)}</td>${months.map(mm => {
      const v = p.paid[mm], e = FHHR.expectedPay(p, mm);
      const ok = e.kind === 'before' ? !(v > 0) : v != null && e.amounts.some(a => Math.abs(a - v) <= 1);
      const tip = e.kind === 'before' ? 'Before joining: nothing expected' : e.kind === 'joiner' ? `Joining month, pro-rata: ${e.amounts.map(feAmt).join(' or ')}` : `Full month: ${feAmt(e.amounts[0])}`;
      const txt = v == null ? (e.kind === 'before' ? '<span class="muted">–</span>' : 'not recorded') : feAmt(v);
      const ed = p.edited && p.edited.paid[mm];
      const etip = ed ? ` · Edited on the dashboard (sheet: ${p.sheet.paid[mm] == null ? 'not recorded' : feAmt(p.sheet.paid[mm])})` : '';
      return `<td class="num hr-paycell${ok ? '' : ' hr-bad'}${e.kind === 'joiner' && ok ? ' hr-joiner' : ''}${ed ? ' hr-edited' : ''}" data-pay="${esc(p.id)}|${mm}" title="${esc(tip + etip)} · Click to edit">${txt}</td>`;
    }).join('')}<td class="num"><b>${feAmt(months.reduce((a, mm) => a + (+p.paid[mm] || 0), 0))}</b></td></tr>`).join('')).join('')
  }<tr class="fe-total"><td></td><td>Total</td><td></td><td class="num">${feAmt(sum(staff, p => p.total))}</td>${months.map(mm => `<td class="num">${feAmt(totals[mm])}</td>`).join('')}<td class="num">${feAmt(months.reduce((a, mm) => a + totals[mm], 0))}</td></tr></tbody>`;
  ['hr-checks', 'hr-roster', 'hr-pay'].forEach(hrWireRows);
  hxWireThumbs($('#hr-roster'));
  hrWirePicks($('#hr-roster'));
  $$('#hr-roster select.hr-locsel').forEach(sel => {
    sel.onclick = e => e.stopPropagation();
    sel.onchange = async () => { sel.disabled = true; try { await hrSetLocation([sel.dataset.loc], sel.value); render(); } catch (err) { sel.disabled = false; sel.title = err.message; sel.classList.add('fe-bad'); } };
  });
}
const hrScrollChecks = () => { const el = $('#hr-checks-panel'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
function hrBarHtml(r) {
  const full = HR.roster;
  const months = (full && full.months) || [];
  return `<label class="hr-month">Month <select id="hrMonth">${months.map(mm => `<option value="${mm}"${mm === HR.month ? ' selected' : ''}>${FHHR.monthLabel(mm)}</option>`).join('')}</select></label>
    <label class="btn-yellow hr-up">Upload salary sheet<input type="file" id="hrFile" accept=".xlsx,.xls" hidden></label>
    <span class="muted small">${full && full.uploadedAt ? `From ${esc(full.fileName || 'the salary sheet')}, uploaded ${new Date(full.uploadedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}. ${cnt(full.staff.length)} staff, ${months.length} month${months.length === 1 ? '' : 's'}.` : 'No sheet uploaded yet.'} Bank, passport, Emirates ID, MOL and mobile numbers are never stored: only whether each is on file.</span>
    ${full && (full.removedUnmatched || []).length ? `<span class="muted small">${full.removedUnmatched.length} team-sheet name${full.removedUnmatched.length === 1 ? '' : 's'} removed (${esc(full.removedUnmatched.map(u => u.name).join(', '))}) · <button type="button" class="fe-link" id="hrRestore">Restore</button></span>` : ''}
    ${HR.sel ? `<span class="hr-chip">${HR.sel.kind === 'role' ? 'Role' : 'Location'}: <b>${esc(HR.sel.value)}</b> <button type="button" id="hrSelClear" aria-label="Clear selection" title="Show everyone">✕</button></span>` : '<span class="muted small hr-hint">Click a tile, a role bar or location slice, or a person for details.</span>'}
    ${full && full.staff.some(p => !p.location) ? `<button type="button" class="fe-btn hr-locbtn" id="hrLocMissing" title="Staff with no location show only under Branch: All">${full.staff.filter(p => !p.location).length} with no location · Assign</button>` : full ? '<button type="button" class="fe-btn ghost" id="hrLocEdit">Locations</button>' : ''}
    <button type="button" class="fe-btn ghost hr-lockbtn" id="hrLockBtn">Lock</button>`;
}
function hrWireBar() {
  const sel = $('#hrMonth');
  if (sel) sel.onchange = () => { HR.month = sel.value; render(); };
  const rst = $('#hrRestore');
  if (rst) rst.onclick = () => hrMoveUnmatched('restoreUnmatched', HR.roster.removedUnmatched.map(u => u.name), rst);
  const clr = $('#hrSelClear');
  if (clr) clr.onclick = () => { HR.sel = null; render(); };
  const lm = $('#hrLocMissing'); if (lm) lm.onclick = () => hrAssignLocations(true);
  const le = $('#hrLocEdit'); if (le) le.onclick = () => hrAssignLocations(false);
  const lockBtn = $('#hrLockBtn');
  if (lockBtn) lockBtn.onclick = () => { HX.docs = null; [...HX.urls.keys()].forEach(hxForget); destroyAllCharts(); pinLock(); };
  const f = $('#hrFile');
  if (f) f.onchange = async () => {
    const file = f.files && f.files[0];
    f.value = '';
    if (!file) return;
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const sheets = wb.SheetNames.map(n => ({ name: n, rows: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null }) }));
      const parsed = FHHR.parseWorkbook(sheets, { fileName: file.name });
      if (parsed.error) { feModal('Salary sheet', '', `<p class="fe-bad">${esc(parsed.error)}</p>`); return; }
      hrPreview(FHHR.cleanRoster(parsed), parsed.warnings || []);
    } catch (e) { feModal('Salary sheet', '', `<p class="fe-bad">Could not read the file: ${esc(e.message)}</p>`); }
  };
}
// What the upload will store, before saving.
function hrPreview(doc, warnings) {
  const t = FHHR.monthlyTotals(doc);
  const pk = doc.staff.reduce((a, p) => a + p.total, 0);
  const st = doc.sheetTotals;
  const rows = doc.months.map(mm => `<tr><td>${FHHR.monthLabel(mm)}</td><td class="num">${feAmt(t[mm])}</td><td class="num">${st && st.paid[mm] != null ? feAmt(st.paid[mm]) : '–'}</td><td>${st && st.paid[mm] != null ? (Math.abs(st.paid[mm] - t[mm]) <= 1 ? '<span class="fe-ok">matches</span>' : '<span class="fe-bad">differs</span>') : ''}</td></tr>`).join('');
  const prev = HR.roster;
  feModal('Upload salary sheet', doc.fileName, `<div class="hr-prev">
    <p><b>${doc.staff.length}</b> staff · package ${feAmt(pk)}${st && st.package != null ? ` (sheet total ${feAmt(st.package)} ${Math.abs(st.package - pk) <= 1 ? '<span class="fe-ok">matches</span>' : '<span class="fe-bad">differs</span>'})` : ''} · ${doc.unmatched.length} name${doc.unmatched.length === 1 ? '' : 's'} on the team sheet not on payroll.</p>
    <table class="fe-table"><thead><tr><th>Month</th><th class="num">Rows add up to</th><th class="num">Sheet total</th><th></th></tr></thead><tbody>${rows}</tbody></table>
    <p class="small"><b>Stored:</b> employee ID, name, role, team and station, joining date, nationality, salary breakdown, visa status and pay by month.<br><b>Not stored:</b> bank IBAN, passport, Emirates ID, MOL and mobile numbers. Only whether each is on file and its last 4 characters are kept.</p>
    <p class="small muted">Monthly pay totals (no names) become the payroll on Accounts & Sales, EBITDA and Accounting for ${doc.months.map(FHHR.monthLabel).join(', ')}.${prev && prev.staff ? ' This replaces the sheet uploaded before.' : ''}</p>
    ${warnings.length ? `<p class="fe-warn small">${warnings.map(esc).join('<br>')}</p>` : ''}
    <div class="fe-form-foot"><span class="fe-msg" id="hrUpMsg" role="status"></span><button type="button" class="btn-yellow" id="hrUpSave">Save for HR</button></div></div>`);
  $('#hrUpSave').onclick = async () => {
    const b = $('#hrUpSave'), msg = $('#hrUpMsg');
    b.disabled = true; msg.textContent = 'Saving…';
    const { status, j } = await hrFetch('POST', { roster: doc }).catch(e => ({ status: 0, j: { error: e.message } }));
    if (status !== 200) { msg.textContent = j.error || 'Could not save (HTTP ' + status + ')'; msg.className = 'fe-msg fe-bad'; b.disabled = false; if (status === 401) { HR.state = 'locked'; hrSetPin(''); } return; }
    msg.textContent = 'Saved.'; msg.className = 'fe-msg fe-ok';
    HR.month = null;
    // The finance pages pick up the new monthly payroll.
    if (typeof feSettingsReq !== 'undefined') { feSettingsReq = null; feLoadSettings(); }
    await hrLoad();
    setTimeout(() => { $('#kpiModal').hidden = true; }, 600);
  };
}

// ---- Attendance & Salary (#hrattend): absences per day and the month's pay ----
// Rules in public/hr.js (ABSENCE, monthSalary, sickBands, leaveEarned); data
// is hr_absence.json through /api/hr?absence= with the HR PIN. Marks are saved
// in the background, batched per person.
// Attendance is open without the HR PIN (the user asked, 5 Dec 2026): it reads
// /api/attendance, which sends names, teams and joining dates only. Pay
// (tiles, CSV, the salary in a person's month) shows only once HR is unlocked
// in this browser (haPay), taken from HR.roster.
const HA = { doc: null, staff: null, log: [], loading: false, error: '', month: null, code: 'A', q: '', state: {}, pending: {}, timers: {}, painting: false };
const haPay = () => HR.state === 'open' && !!HR.roster;
const haPerson = id => (haPay() && HR.roster.staff.find(x => x.id === id)) || (HA.staff || []).find(x => x.id === id) || null;
async function haApi(method, body) {
  const r = await fetch('/api/attendance', { method, cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, j: await r.json().catch(() => ({})) };
}
const HA_CODES = ['A', 'H', 'U', 'L', 'S', 'O'];
const haN = n => (Number.isInteger(n) ? cnt(n) : n.toFixed(1)); // day counts keep their half days
async function haLoad(force) {
  if (HA.loading || (HA.doc && !force)) return;
  HA.loading = true;
  try {
    const { status, j } = await haApi('GET');
    if (status === 200) { HA.byMonth = j.months || {}; HA.doc = FHHR.mergeAbsence(HA.byMonth); HA.staff = j.staff || []; HA.log = j.log || []; HA.error = ''; } else HA.error = j.error || 'HTTP ' + status;
  } catch (e) { HA.error = e.message; }
  HA.loading = false;
  if (['hr', 'hrattend'].includes(S.page)) render();
}
const haDays = id => (HA.doc && HA.doc.days[id]) || {};
// A save's answer: that person's days of that month, as the server holds them.
function haApply(id, j) {
  const m = j.month, mine = Object.assign({}, haDays(id));
  Object.keys(mine).forEach(d => { if (d.slice(0, 7) === m) delete mine[d]; });
  Object.assign(mine, j.days || {});
  const pend = HA.pending[id] || {};
  Object.entries(pend).forEach(([d, c]) => { if (c) mine[d] = c; else delete mine[d]; }); // marks made while saving stay
  HA.doc.days[id] = mine;
  const n = Object.assign({}, HA.doc.notes[id]); if (j.note) n[m] = j.note; else delete n[m]; HA.doc.notes[id] = n;
  HA.doc.updatedAt = j.updatedAt;
}
// Changes for one person, one POST per month (each month is its own record).
async function haSave(id, set, note) {
  const byM = {};
  Object.keys(set).forEach(d => { (byM[d.slice(0, 7)] = byM[d.slice(0, 7)] || {})[d] = set[d]; });
  if (note && !byM[note.month]) byM[note.month] = {};
  for (const m of Object.keys(byM).sort()) {
    const { status, j } = await haApi('POST', { absence: Object.assign({ month: m, staffId: id, set: byM[m] }, note && note.month === m ? { note } : {}) });
    if (status !== 200) throw new Error(j.error || 'HTTP ' + status);
    haApply(id, j);
    if (j.entry) HA.log = [j.entry].concat(HA.log).slice(0, 50);
  }
}
const haMonthNow = () => dkey(Date.now()).slice(0, 7);
function haMonths() {
  const ms = new Set((haPay() && HR.roster.months) || []);
  const now = haMonthNow();
  ms.add(now);
  const d = new Date(Date.UTC(+now.slice(0, 4), +now.slice(5, 7), 1)); ms.add(d.toISOString().slice(0, 7));
  Object.values((HA.doc && HA.doc.days) || {}).forEach(x => Object.keys(x).forEach(k => ms.add(k.slice(0, 7))));
  return [...ms].sort();
}
// Save a person's pending marks shortly after the last change.
function haQueue(id, date, code) {
  const p = HA.pending[id] = HA.pending[id] || {};
  p[date] = code;
  const mine = Object.assign({}, haDays(id));
  if (code) mine[date] = code; else delete mine[date];
  HA.doc.days[id] = mine;
  HA.state[id] = 'saving';
  clearTimeout(HA.timers[id]);
  HA.timers[id] = setTimeout(() => haFlush(id), 700);
}
async function haFlush(id) {
  const set = HA.pending[id];
  if (!set || !Object.keys(set).length) return;
  delete HA.pending[id];
  try {
    await haSave(id, set);
    HA.state[id] = 'saved';
  } catch (e) {
    HA.pending[id] = Object.assign({}, set, HA.pending[id]);
    HA.state[id] = 'error:' + e.message;
  }
  if (S.page === 'hrattend' && !HA.painting) render();
}
const haCell = c => (c ? `<span class="ha-c ha-${c}">${c}</span>` : '');
function renderHrAttend() {
  const lock = $('#ha-lock'), body = $('#ha-body');
  if (!lock || !body) return;
  body.hidden = false;
  if (hrPin() && HR.state === 'locked' && !HR.loading && !HR.error) hrLoad(); // a remembered PIN brings the pay figures
  if (HA.unlock && !haPay()) hrLockInto(lock); else { lock.hidden = true; HA.unlock = false; }
  if (!HA.doc) { $('#ha-bar').innerHTML = ''; $('#kpi-hrattend').innerHTML = ''; $('#ha-log').innerHTML = ''; $('#ha-grid').innerHTML = `<div class="panel hx-empty"><p>${HA.error ? `<span class="fe-bad">${esc(HA.error)}</span>` : 'Loading attendance…'}</p></div>`; haLoad(); return; }
  if (!HA.staff.length) { $('#ha-bar').innerHTML = ''; $('#kpi-hrattend').innerHTML = ''; $('#ha-log').innerHTML = ''; $('#ha-grid').innerHTML = `<div class="panel hx-empty"><p>No staff roster yet. HR uploads the salary sheet on <a href="#hr">HR → Staff &amp; Payroll</a> first.</p></div>`; return; }
  const pay = haPay();
  const r = { staff: HA.staff.map(p => haPerson(p.id)).filter(hrInTeam) };
  const months = haMonths();
  if (!HA.month || !months.includes(HA.month)) HA.month = months.includes(haMonthNow()) ? haMonthNow() : months[months.length - 1];
  const m = HA.month, end = FHHR.monthEnd(m), today = dkey(Date.now());
  const ql = HA.q.trim().toLowerCase();
  const staff = r.staff.filter(p => p.joiningDate && p.joiningDate <= end && (!ql || FHHR.fullName(p).toLowerCase().includes(ql) || p.id.toLowerCase().includes(ql)))
    .sort((a, b) => FHHR.fullName(a).localeCompare(FHHR.fullName(b)));
  const res = staff.map(p => ({ p, r: FHHR.monthSalary(p, m, haDays(p.id)) }));
  const sumBy = f => res.reduce((a, x) => a + f(x), 0);
  const differ = res.filter(x => x.r.marked && x.r.paidOnSheet != null && Math.abs(x.r.diff) > 1);
  const over = res.filter(x => x.r.leave.over > 0);
  const list = (title, rows, cols) => hrPeopleModal(title, `${rows.length} staff · ${FHHR.monthLabel(m)}`, rows.map(x => x.p), cols, false, p => haDrill(p.id));
  const rOf = p => res.find(x => x.p === p).r;
  const payTiles = ['Calculated Payroll', 'Deductions', 'Sheet vs Calculated'];
  kpis('kpi-hrattend', [
    ['Calculated Payroll', money(sumBy(x => x.r.salary)), false, () => list('Calculated salary', res, [{ label: 'Package', num: true, val: p => feAmt(p.total) }, { label: 'Unpaid days', num: true, val: p => rOf(p).unpaid || '' }, { label: 'Deduction', num: true, val: p => (rOf(p).deduction ? feAmt(rOf(p).deduction) : '') }, { label: 'Salary', num: true, val: p => `<b>${feAmt(rOf(p).salary)}</b>` }]), false, `Every salary for ${FHHR.monthLabel(m)} after deductions for unpaid days (package ÷ ${FHHR.monthDays(m).length} days × unpaid days).`, 'drill'],
    ['Deductions', money(sumBy(x => x.r.deduction)), false, () => list('Deductions', res.filter(x => x.r.deduction > 0), [{ label: 'Unpaid days', num: true, val: p => rOf(p).unpaid }, { label: 'Daily rate', num: true, val: p => feAmt(rOf(p).daily) }, { label: 'Deduction', num: true, val: p => `<b>${feAmt(rOf(p).deduction)}</b>` }]), false, 'Click for who was deducted and why.', 'drill'],
    ['Absent Days', haN(sumBy(x => x.r.days.A + 0.5 * x.r.days.H)), false, () => list('Absent without leave', res.filter(x => x.r.days.A || x.r.days.H), [{ label: 'Absent', num: true, val: p => rOf(p).days.A }, { label: 'Half days', num: true, val: p => rOf(p).days.H }]), false, 'Days absent without leave (half days count 0.5).', 'drill'],
    ['Unpaid Days', haN(sumBy(x => x.r.unpaid)), false, () => list('Unpaid days', res.filter(x => x.r.unpaid), [{ label: 'Absent', num: true, val: p => rOf(p).days.A + 0.5 * rOf(p).days.H }, { label: 'Unpaid leave', num: true, val: p => rOf(p).days.U }, { label: 'Sick unpaid / half', num: true, val: p => `${rOf(p).days.sickUnpaid} / ${rOf(p).days.sickHalf}` }, { label: 'Unpaid days', num: true, val: p => `<b>${rOf(p).unpaid}</b>` }]), false, 'Absent + unpaid leave + half days × 0.5 + unpaid sick + half-pay sick × 0.5.', 'drill'],
    ['Leave & Sick Days', cnt(sumBy(x => x.r.days.L + x.r.days.S)), false, () => list('Annual and sick leave', res.filter(x => x.r.days.L || x.r.days.S), [{ label: 'Annual leave', num: true, val: p => rOf(p).days.L }, { label: 'Leave balance', num: true, val: p => rOf(p).leave.balance }, { label: 'Sick full / half / unpaid', num: true, val: p => `${rOf(p).days.sickFull} / ${rOf(p).days.sickHalf} / ${rOf(p).days.sickUnpaid}` }]), false, 'Annual leave is paid; sick leave by the yearly bands (15 full, 30 half, then unpaid; unpaid in probation).', 'drill'],
    ['Sheet vs Calculated', differ.length ? `${differ.length} differ` : 'Match', false, () => list('Salary sheet vs attendance', differ, [{ label: 'Calculated', num: true, val: p => feAmt(rOf(p).salary) }, { label: 'Paid on sheet', num: true, val: p => feAmt(rOf(p).paidOnSheet) }, { label: 'Difference', num: true, val: p => `<b class="fe-bad">${rOf(p).diff > 0 ? '+' : ''}${feAmt(rOf(p).diff)}</b>` }]), false, 'People with absences this month whose salary-sheet pay differs from the calculated salary.', 'drill'],
    ['Leave Over Balance', cnt(over.length), false, () => list('Annual leave over balance', over, [{ label: 'Earned', num: true, val: p => rOf(p).leave.earned }, { label: 'Taken', num: true, val: p => rOf(p).leave.taken }, { label: 'Over by', num: true, val: p => `<b class="fe-warn">${rOf(p).leave.over}</b>` }]), false, 'Annual leave taken beyond what is earned (none before 6 months; 2 days a month to a year; 30 a year after).', 'drill']
  ].filter(t => pay || !payTiles.includes(t[0])));

  const saving = Object.values(HA.state).filter(s => s === 'saving').length, errs = Object.entries(HA.state).filter(([, s]) => s.startsWith('error:'));
  $('#ha-bar').innerHTML = `<label class="hx-f">Month <select id="haMonth">${months.map(x => `<option value="${x}"${x === m ? ' selected' : ''}>${FHHR.monthLabel(x)}</option>`).join('')}</select></label>
    <span class="ha-pal" role="radiogroup" aria-label="Mark as">Mark as ${HA_CODES.map(c => `<button type="button" role="radio" aria-checked="${HA.code === c}" class="ha-pb ha-${c}${HA.code === c ? ' ha-on' : ''}" data-code="${c}" title="${esc(FHHR.ABSENCE[c].long)}">${c} <small>${esc(FHHR.ABSENCE[c].label)}</small></button>`).join('')}<button type="button" role="radio" aria-checked="${HA.code === ''}" class="ha-pb${HA.code === '' ? ' ha-on' : ''}" data-code="" title="Clear the day">✕ <small>Clear</small></button></span>
    <input id="haQ" class="hx-q" type="search" placeholder="Search name or ID" value="${esc(HA.q)}" aria-label="Search staff">
    <span class="small ${errs.length ? 'fe-bad' : 'muted'}" id="haSave">${errs.length ? `Not saved for ${errs.length} ${errs.length === 1 ? 'person' : 'people'}: ${esc(errs[0][1].slice(6))} <button type="button" class="fe-btn ghost hx-mini" id="haRetry">Retry</button>` : saving ? 'Saving…' : HA.doc.updatedAt ? 'Saved ✓' : ''}</span>
    <span class="hx-sp"></span>
    ${pay ? `<button type="button" class="fe-btn ghost" id="haCsv" title="Each person's days, deduction and salary for ${FHHR.monthLabel(m)}">⤓ CSV</button>` : `<span class="small muted ha-paynote">Pay figures need the HR PIN · <button type="button" class="fe-link" id="haUnlock">Unlock</button></span>`}
    <button type="button" class="btn-yellow" id="haAdd">+ Add absence</button>`;
  const ul = $('#haUnlock'); if (ul) ul.onclick = () => { HA.unlock = true; render(); };
  $('#haMonth').onchange = e => { HA.month = e.target.value; render(); };
  $$('#ha-bar [data-code]').forEach(b => { b.onclick = () => { HA.code = b.dataset.code; render(); }; });
  const q = $('#haQ'); q.oninput = () => { HA.q = q.value; clearTimeout(HA.qt); HA.qt = setTimeout(() => { render(); const nq = $('#haQ'); if (nq) { nq.focus(); nq.setSelectionRange(nq.value.length, nq.value.length); } }, 250); };
  const rt = $('#haRetry'); if (rt) rt.onclick = () => Object.keys(HA.pending).forEach(haFlush);
  $('#haAdd').onclick = () => haQuickAdd({});

  // The grid.
  const days = FHHR.monthDays(m);
  const wd = d => new Date(d + 'T00:00:00Z').getUTCDay();
  $('#ha-grid').innerHTML = staff.length ? `<div class="tbl-wrap ha-wrap"><table class="ha-grid" id="haGrid"><thead><tr><th class="ha-name">Employee</th>${days.map(d => `<th class="${wd(d) === 5 ? 'ha-fri' : ''}${d === today ? ' ha-today' : ''}" title="${hrDate(d)}"><span>${'SMTWTFS'[wd(d)]}</span>${+d.slice(8)}</th>`).join('')}<th class="num">A</th><th class="num">H</th><th class="num">U</th><th class="num">L</th><th class="num">S</th></tr></thead><tbody>${
    hrByLocation(res, x => x.p.location).map(g => `<tr class="ha-grp"><th class="ha-name" colspan="${days.length + 6}"><b>${esc(g.label)}</b> <span class="muted small">${g.items.length} ${g.items.length === 1 ? 'person' : 'people'}</span></th></tr>` + g.items.map(({ p, r: x }) => { const dd = haDays(p.id); const st = HA.state[p.id] || ''; return `<tr data-staff="${esc(p.id)}"><th class="ha-name" data-person="${esc(p.id)}" title="Open ${pay ? 'the salary breakdown' : 'the month'}">${hxAvatar(p, pay ? hxBest(p.id, 'photo') : null, 'hx-av-xs')}<span>${esc(FHHR.fullName(p))}</span>${st.startsWith('error') ? ' <span class="fe-bad" title="Not saved">!</span>' : st === 'saving' ? ' <span class="muted">…</span>' : ''}</th>${days.map(d => d < p.joiningDate ? '<td class="ha-pre" title="Before joining"></td>' : `<td data-d="${d}" class="${wd(d) === 5 ? 'ha-fri' : ''}${d === today ? ' ha-today' : ''}">${haCell(dd[d])}</td>`).join('')}<td class="num">${x.days.A || ''}</td><td class="num">${x.days.H || ''}</td><td class="num">${x.days.U || ''}</td><td class="num">${x.days.L || ''}</td><td class="num">${x.days.S || ''}</td></tr>`; }).join('')).join('')
  }</tbody></table></div><p class="muted small">Pick a code above, then click a day or drag across days to mark them; ✕ clears. Fridays are shaded. Saved automatically.</p>` : '<div class="panel hx-empty"><p>Nobody on the roster for this month and branch.</p></div>';
  haWireGrid();
  if (pay) hxWireThumbs($('#ha-grid'));
  if (pay) $('#haCsv').onclick = () => haCsv(m, res);
  haRenderLog();
}
// Recent changes (anyone can mark days, so every change is listed and can be undone).
function haRenderLog() {
  const box = $('#ha-log'); if (!box) return;
  const undone = new Set(HA.log.map(e => e.undoOf).filter(Boolean));
  const name = id => { const p = haPerson(id); return p ? FHHR.fullName(p) : id; };
  const code = c => (c ? haCell(c) : '<span class="muted">–</span>');
  const what = e => {
    if (!e.changes.length) return 'Note changed';
    const tos = [...new Set(e.changes.map(c => c.to))];
    if (e.changes.length > 3) return `${e.changes.length} days, ${hrDate(e.changes[0].date)} – ${hrDate(e.changes[e.changes.length - 1].date)} → ${tos.map(code).join(' ')}`;
    return e.changes.map(c => `${hrDate(c.date)} ${code(c.from)} → ${code(c.to)}`).join(' · ');
  };
  const when = t => new Date(t).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  box.innerHTML = `<div class="panel ha-logp"><div class="hr-h">Recent changes</div>${HA.log.length ? `<div class="tbl-wrap"><table class="fe-table ha-logt" id="haLogT"><thead><tr><th>When</th><th>Employee</th><th>Change</th><th>Device</th><th></th></tr></thead><tbody>${
    HA.log.slice(0, 50).map(e => `<tr><td class="nowrap">${when(e.at)}</td><td>${esc(name(e.staffId))}</td><td>${e.undoOf ? '<span class="muted small">Undo:</span> ' : ''}${what(e)}${e.note ? ' <span class="muted small">+ note</span>' : ''}</td><td class="small muted">${esc(e.device || '')}</td><td>${e.changes.length && !e.undoOf && !undone.has(e.id) ? `<button type="button" class="fe-btn ghost hx-mini" data-undo="${esc(e.id)}">Undo</button>` : undone.has(e.id) ? '<span class="muted small">undone</span>' : ''}</td></tr>`).join('')
  }</tbody></table></div>` : '<p class="muted small">No changes yet.</p>'}<p class="muted small">Anyone with the link can mark days, so every change is kept here with its time and device (browser and a short code; no address is stored).</p><p class="small" id="haLogMsg"></p></div>`;
  const t = $('#haLogT');
  if (t) t.addEventListener('click', async ev => {
    const b = ev.target.closest('[data-undo]'); if (!b) return;
    b.disabled = true;
    const msg = $('#haLogMsg');
    const { status, j } = await haApi('POST', { undo: b.dataset.undo });
    if (status !== 200) { msg.className = 'small fe-bad'; msg.textContent = j.error || 'HTTP ' + status; b.disabled = false; return; }
    haApply(j.staffId, j);
    if (j.entry) HA.log = [j.entry].concat(HA.log).slice(0, 50);
    render();
  });
}
// Click or drag to paint days; works with mouse, pen and touch.
function haWireGrid() {
  const g = $('#haGrid');
  if (!g) return;
  const paint = td => {
    if (!td || !td.dataset.d) return;
    const tr = td.closest('tr[data-staff]'); if (!tr) return;
    const id = tr.dataset.staff, d = td.dataset.d, code = HA.code || null;
    if ((haDays(id)[d] || null) === code) return;
    td.innerHTML = haCell(code);
    haQueue(id, d, code);
  };
  let row = null;
  g.addEventListener('pointerdown', e => {
    const name = e.target.closest('[data-person]');
    if (name) { haDrill(name.dataset.person); return; }
    const td = e.target.closest('td[data-d]'); if (!td) return;
    e.preventDefault();
    HA.painting = true; row = td.closest('tr');
    paint(td);
  });
  g.addEventListener('pointermove', e => {
    if (!HA.painting) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const td = el && el.closest && el.closest('td[data-d]');
    if (td && td.closest('tr') === row) paint(td); // one person per drag
  });
  HA.stop = () => { if (!HA.painting) return; HA.painting = false; row = null; setTimeout(render, 0); };
  if (!HA.docWired) { HA.docWired = true; ['pointerup', 'pointercancel'].forEach(t => document.addEventListener(t, () => HA.stop && HA.stop())); }
  // Keyboard entry goes through "+ Add absence" (31 day columns are not practical to tab through).
}
// A date range for one person.
function haQuickAdd({ staffId = '' }) {
  const staff = (HA.staff || []).filter(hrInTeam).sort((a, b) => FHHR.fullName(a).localeCompare(FHHR.fullName(b)));
  const t = dkey(Date.now());
  feModal('Add absence', 'Marks every day in the range for one person (days before joining are skipped).', `<form class="hx-form ha-quick" id="haQuick">
    <label>Employee <select name="who" required><option value="">Pick a person…</option>${staff.map(p => `<option value="${esc(p.id)}"${p.id === staffId ? ' selected' : ''}>${esc(FHHR.fullName(p))} (${esc(p.id)})</option>`).join('')}</select></label>
    <label>Type <select name="code">${HA_CODES.map(c => `<option value="${c}">${c} · ${esc(FHHR.ABSENCE[c].long)}</option>`).join('')}<option value="">✕ Clear these days</option></select></label>
    <div class="hx-row"><label>From <input type="date" name="from" value="${t}" required></label><label>To <input type="date" name="to" value="${t}" required></label></div>
    <label>Note for the month (optional) <input type="text" name="note" maxlength="300" placeholder="e.g. sick note received"></label>
    <div class="hx-row"><button type="submit" class="btn-yellow">Save</button><span class="small" id="haQMsg"></span></div></form>`);
  $('#haQuick').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target), msg = $('#haQMsg');
    const p = haPerson(f.get('who'));
    const from = f.get('from'), to = f.get('to');
    if (!p) { msg.className = 'small fe-bad'; msg.textContent = 'Pick the employee.'; return; }
    if (!from || !to || from > to) { msg.className = 'small fe-bad'; msg.textContent = 'The range is not valid.'; return; }
    const set = {};
    for (let d = from; d <= to; d = new Date(Date.parse(d + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10)) { if (d >= p.joiningDate) set[d] = f.get('code') || null; if (Object.keys(set).length > 62) break; }
    if (Object.keys(set).length > 62) { msg.className = 'small fe-bad'; msg.textContent = 'At most 62 days at a time.'; return; }
    if (!Object.keys(set).length) { msg.className = 'small fe-bad'; msg.textContent = 'All these days are before joining.'; return; }
    const note = String(f.get('note') || '').trim();
    msg.className = 'small muted'; msg.textContent = 'Saving…';
    try { await haSave(p.id, set, note ? { month: from.slice(0, 7), text: note } : null); } catch (err) { msg.className = 'small fe-bad'; msg.textContent = err.message; return; }
    HA.month = from.slice(0, 7);
    $('#kpiModal').hidden = true; render();
  };
}
// One person's month: the days, the formula, leave and sick balances, a note.
function haDrill(id) {
  const p = haPerson(id);
  if (!p) return;
  const pay = haPay();
  const m = HA.month, dd = haDays(id), x = FHHR.monthSalary(p, m, dd);
  const bands = FHHR.sickBands(p, dd);
  const marked = FHHR.monthDays(m).filter(d => dd[d]);
  const sy = FHHR.serviceYearStart(p, FHHR.monthEnd(m) < dkey(Date.now()) ? FHHR.monthEnd(m) : dkey(Date.now()));
  const sickYear = Object.keys(dd).filter(d => dd[d] === 'S' && d >= sy).length;
  const note = ((HA.doc.notes || {})[id] || {})[m] || '';
  const e = pay ? FHHR.expectedPay(p, m) : {};
  feModal(`${FHHR.fullName(p)} · ${FHHR.monthLabel(m)}`, `${p.id} · ${pay ? p.role || '' : hrLocName(p)}`, `<div class="hr-prof">
    ${pay ? `<div class="hr-facts">
      <div class="hr-fact"><span>Package</span><b>AED ${feAmt(p.total)}</b></div>
      <div class="hr-fact"><span>${e.kind === 'joiner' ? 'Joining month (pro-rata)' : 'Base for the month'}</span><b>AED ${feAmt(x.base)}</b></div>
      <div class="hr-fact"><span>Daily rate (÷ ${x.dim} days)</span><b>AED ${feAmt(x.daily)}</b></div>
      <div class="hr-fact"><span>Salary</span><b>AED ${feAmt(x.salary)}</b></div>
    </div>
    <div class="hx-ocr">${feAmt(p.total)} ÷ ${x.dim} × ${x.unpaid} unpaid day${x.unpaid === 1 ? '' : 's'} = <b>${feAmt(x.deduction)}</b> deducted · ${feAmt(x.base)} − ${feAmt(x.deduction)} = <b>${feAmt(x.salary)}</b>${x.paidOnSheet != null ? ` · the salary sheet shows ${feAmt(x.paidOnSheet)}${Math.abs(x.diff) > 1 ? ` <b class="fe-bad">(${x.diff > 0 ? '+' : ''}${feAmt(x.diff)})</b>` : ' ✓'}` : ''}</div>` : `<div class="hx-ocr">${x.unpaid} unpaid day${x.unpaid === 1 ? '' : 's'} this month. Pay figures need the HR PIN.</div>`}
    <div class="hr-prof-2">
      <div><div class="hr-h">Days marked</div>${marked.length ? `<table class="fe-table"><tbody>${marked.map(d => `<tr><td>${hrDate(d)}</td><td>${haCell(dd[d])} ${esc(FHHR.ABSENCE[dd[d]].long)}${dd[d] === 'S' ? ` <span class="muted small">(${bands[d] === 'full' ? 'full pay' : bands[d] === 'half' ? 'half pay' : 'unpaid'})</span>` : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="muted small">No absences this month.</p>'}</div>
      <div><div class="hr-h">Annual leave</div><table class="fe-table"><tbody><tr><td>Earned by ${hrDate(FHHR.monthEnd(m))}</td><td class="num">${x.leave.earned}</td></tr><tr><td>Taken</td><td class="num">${x.leave.taken}</td></tr><tr class="fe-total"><td>Balance</td><td class="num${x.leave.balance < 0 ? ' fe-bad' : ''}">${x.leave.balance}</td></tr></tbody></table><p class="muted small">None before 6 months; 2 days a month to a year; 30 a year after.</p></div>
      <div><div class="hr-h">Sick leave this service year</div><table class="fe-table"><tbody><tr><td>Since ${hrDate(sy)}</td><td class="num">${sickYear} days</td></tr><tr><td>Full pay left</td><td class="num">${Math.max(0, 15 - sickYear)}</td></tr><tr><td>Half pay left</td><td class="num">${Math.max(0, 30 - Math.max(0, sickYear - 15))}</td></tr></tbody></table><p class="muted small">${FHHR.probationEnd(p) > dkey(Date.now()) ? `In probation until ${hrDate(FHHR.probationEnd(p))}: sick days are unpaid.` : '15 days full pay, 30 half pay, then unpaid.'}</p></div>
    </div>
    <form class="hx-row" id="haNote"><label class="ha-note">Note for ${FHHR.monthLabel(m)} <input type="text" name="text" maxlength="300" value="${esc(note)}" placeholder="e.g. sick note received, warning given"></label><button type="submit" class="fe-btn ghost">Save note</button><button type="button" class="fe-btn ghost" id="haAddFor">+ Add absence</button>${pay ? '<button type="button" class="fe-btn ghost" id="haProfile">Profile</button>' : ''}<span class="small" id="haNoteMsg"></span></form>
  </div>`);
  $('#kpiModal').classList.add('fe-wide');
  $('#haAddFor').onclick = () => haQuickAdd({ staffId: id });
  if (pay) $('#haProfile').onclick = () => hrPerson(id);
  $('#haNote').onsubmit = async e => {
    e.preventDefault();
    const text = new FormData(e.target).get('text') || '', msg = $('#haNoteMsg');
    try { await haSave(id, {}, { month: m, text }); } catch (err) { msg.className = 'small fe-bad'; msg.textContent = err.message; return; }
    msg.className = 'small fe-ok'; msg.textContent = 'Saved';
  };
}
function haCsv(m, res) {
  const q = v => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const head = ['Employee ID', 'Name', 'Location', 'Package', 'Days in month', 'Days on roll', 'Worked', 'Absent', 'Half days', 'Unpaid leave', 'Annual leave', 'Sick full pay', 'Sick half pay', 'Sick unpaid', 'Unpaid days', 'Daily rate', 'Deduction', 'Salary', 'Paid on sheet', 'Difference', 'Note'];
  const rows = res.map(({ p, r: x }) => [p.id, FHHR.fullName(p), p.location || '', p.total, x.dim, x.onRoll, x.worked, x.days.A, x.days.H, x.days.U, x.days.L, x.days.sickFull, x.days.sickHalf, x.days.sickUnpaid, x.unpaid, x.daily, x.deduction, x.salary, x.paidOnSheet == null ? '' : x.paidOnSheet, x.diff == null ? '' : x.diff, (((HA.doc.notes || {})[p.id] || {})[m] || '')]);
  const csv = [head].concat(rows).map(r => r.map(q).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
  a.download = `FoodHive-Salary-${m}.csv`;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
// Months with marks, up to this month: the ones the #hr checks look at.
const haMarkedMonths = () => { const now = haMonthNow(); const ms = new Set(); Object.values((HA.doc && HA.doc.days) || {}).forEach(x => Object.keys(x).forEach(k => { if (k.slice(0, 7) <= now) ms.add(k.slice(0, 7)); })); return [...ms].sort(); };

// Payroll page (#hr): each salary for a month after the absence amount
// (rules in FHHR.monthSalary; absences from the Attendance & Salary page).
function renderHrSalary(rs) {
  const t = $('#hr-sal'), sel = $('#hrSalMonth');
  if (!t || !sel) return;
  if (!HA.doc) { t.innerHTML = `<tbody><tr><td class="fe-empty">${HA.error ? esc(HA.error) : 'Loading attendance…'}</td></tr></tbody>`; haLoad(); return; }
  const months = haMonths();
  if (!HA.payMonth || !months.includes(HA.payMonth)) HA.payMonth = months.includes(haMonthNow()) ? haMonthNow() : months[months.length - 1];
  const m = HA.payMonth, end = FHHR.monthEnd(m);
  sel.innerHTML = months.map(x => `<option value="${x}"${x === m ? ' selected' : ''}>${FHHR.monthLabel(x)}</option>`).join('');
  sel.onchange = () => { HA.payMonth = sel.value; render(); };
  $('#hr-sal-title').textContent = `Salary after Absences · ${FHHR.monthLabel(m)}`;
  const res = rs.staff.filter(p => p.joiningDate && p.joiningDate <= end).sort((a, b) => FHHR.fullName(a).localeCompare(FHHR.fullName(b)))
    .map(p => ({ p, r: FHHR.monthSalary(p, m, haDays(p.id)) }));
  const sum = f => res.reduce((a, x) => a + (f(x) || 0), 0);
  const d = (v, k) => (v ? (Number.isInteger(v) ? v : v.toFixed(1)) : '');
  t.innerHTML = res.length ? `<thead><tr><th>Employee</th><th class="num">Package</th><th class="num">Days</th><th class="num">Absent</th><th class="num">Half day</th><th class="num">Unpaid leave</th><th class="num">Annual leave</th><th class="num">Sick F/H/U</th><th class="num">Unpaid days</th><th class="num">Daily rate</th><th class="num">Absent amount</th><th class="num">Salary payable</th><th class="num">Paid on sheet</th><th class="num">Difference</th></tr></thead><tbody>${
    res.map(({ p, r: x }) => `<tr class="fe-click" data-key="${esc(p.id)}"><td><b>${esc(FHHR.fullName(p))}</b> <span class="muted small">${esc(p.id)}</span></td><td class="num">${feAmt(p.total)}</td><td class="num">${x.onRoll < x.dim ? `${x.onRoll}/${x.dim}` : x.dim}</td><td class="num">${d(x.days.A)}</td><td class="num">${d(x.days.H)}</td><td class="num">${d(x.days.U)}</td><td class="num">${d(x.days.L)}</td><td class="num">${x.days.S ? `${x.days.sickFull}/${x.days.sickHalf}/${x.days.sickUnpaid}` : ''}</td><td class="num">${d(x.unpaid)}</td><td class="num">${feAmt(x.daily)}</td><td class="num">${x.deduction ? `<b class="fe-bad">−${feAmt(x.deduction)}</b>` : ''}</td><td class="num"><b>${feAmt(x.salary)}</b></td><td class="num">${x.paidOnSheet == null ? '<span class="muted">–</span>' : feAmt(x.paidOnSheet)}</td><td class="num">${x.diff == null || Math.abs(x.diff) <= 1 ? '' : `<span class="fe-bad">${x.diff > 0 ? '+' : ''}${feAmt(x.diff)}</span>`}</td></tr>`).join('')
  }<tr class="fe-total"><td>Total (${res.length})</td><td class="num">${feAmt(sum(x => x.p.total))}</td><td></td><td class="num">${d(sum(x => x.r.days.A))}</td><td class="num">${d(sum(x => x.r.days.H))}</td><td class="num">${d(sum(x => x.r.days.U))}</td><td class="num">${d(sum(x => x.r.days.L))}</td><td></td><td class="num">${d(sum(x => x.r.unpaid))}</td><td></td><td class="num">${sum(x => x.r.deduction) ? `−${feAmt(sum(x => x.r.deduction))}` : '0.00'}</td><td class="num">${feAmt(sum(x => x.r.salary))}</td><td class="num">${feAmt(sum(x => x.r.paidOnSheet))}</td><td></td></tr></tbody>`
    : '<tbody><tr><td class="fe-empty">Nobody on the roster for this month.</td></tr></tbody>';
  if (!t._wired) { t._wired = true; t.addEventListener('click', e => { const tr = e.target.closest('tr[data-key]'); if (tr) { HA.month = HA.payMonth; haDrill(tr.dataset.key); } }); }
  $('#hrSalCsv').onclick = () => haCsv(m, res);
}
// ---------- HR Review deck (#hrdeck, nav Reports) ----------
// The same slides as the PowerPoint (FHHRDeck in public/hr-deck.js builds the
// figures and words for both). Behind the HR PIN, like #hr: unlocking one
// unlocks both for this browser tab. Own viewer (hdScale/hdGo), as the
// Executive Summary and Weekly decks keep theirs.
const HD = { idx: 0, month: null, wired: false, pptxLib: null };
// Net Sales per month and the first sales day, for the Branch filter.
function hdSales() {
  const net = {};
  let first = null;
  S.orders.forEach(o => { if (o.cancelled || !eq(o.location, S.f.location)) return; const d = dkey(o.receivedAt); if (!first || d < first) first = d; const m = d.slice(0, 7); net[m] = (net[m] || 0) + (o.netSales || 0); });
  return { net, first };
}
function hdContext() {
  const sales = hdSales();
  return FHHRDeck.context(HR.roster, { month: HD.month, team: S.f.location || 'All', netByMonth: sales.net, firstSalesDay: sales.first, docs: HX.docs });
}
function hdBuild(c) {
  exChartN = 0; exChartPre = 'hdc';
  const T = FHHRDeck.text(c), s = c.s, D = FHHRDeck;
  const scope = c.all ? 'Motor City · Jaddaf · Central Kitchen · Head Office' : [].concat(c.team).join(' · ');
  const bullets = arr => `<div class="ex-notes hd-notes">${arr.filter(Boolean).map(t => `<div>${esc(t)}</div>`).join('')}</div>`;
  const ok = (f, txt = '✓') => (f ? `<span class="fe-ok">${txt}</span>` : '<span class="hd-miss">✗ missing</span>');
  const table = (head, rows, cls = '') => `<div class="ex-tablewrap"><table class="ex-table hd-table ${cls}"><thead><tr>${head.map((h, i) => `<th${i === 0 ? ' class="ex-tl"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('') || `<tr><td class="ex-tl" colspan="${head.length}">None</td></tr>`}</tbody></table></div>`;
  const tone = { red: 'hd-red', amber: 'hd-amber', green: 'hd-green' };
  const slides = [];
  slides.push({
    cls: 'ex-cover-slide', noFoot: true,
    body: `<div class="ex-cover"><img src="assets/logo.png" alt="FoodHive" class="ex-cover-logo">
      <div class="ex-cover-num" aria-hidden="true">${esc(c.mLabel.slice(0, 3).toUpperCase())}</div>
      <div class="ex-cover-k">People · Payroll · Compliance</div><div class="ex-cover-t">HR &amp; Payroll Review</div>
      <div class="ex-cover-m">${esc(c.mLabel)}</div>
      <div class="ex-cover-s">${esc(scope)} · ${c.r.staff.length} staff · ${esc(c.range)}</div>
      <div class="ex-cover-f">From ${esc(c.fileName)} · figures as of ${esc(D.dt(c.asOf))} · Confidential: names and salaries</div></div>`
  });
  slides.push({
    title: T.glanceTitle, kick: 'At a glance',
    body: `<div class="hd-cards">${T.cards.map(x => `<div class="ex-kc hd-kc"><div class="ex-kl">${esc(x.label)}</div><div class="ex-kv ${x.tone ? tone[x.tone] : ''}">${esc(x.value)}</div><div class="ex-kn">${esc(x.note)}</div></div>`).join('')}</div>`
  });
  {
    const a = exCid(), b = exCid();
    slides.push({
      title: 'Headcount by role and location', kick: 'People',
      body: `<div class="hd-3"><div class="hd-col">${exBox(a, 'By role', `${s.headcount} staff`)}</div><div class="hd-col">${exBox(b, 'By team')}${bullets(T.people)}</div>
        <div class="hd-col hd-narrow">${table(['Nationality', 'Staff'], c.nats.map(([k, v]) => `<tr><td class="ex-tl">${esc(k)}</td><td>${v}</td></tr>`))}</div></div>`,
      draw: () => { exChart(a, 'bar', c.roles.map(x => x[0]), [{ label: 'Staff', data: c.roles.map(x => x[1]) }], v => String(v), { horizontal: true }); exChart(b, 'bar', c.teams.map(x => x[0]), [{ label: 'Staff', data: c.teams.map(x => x[1]), color: K }], v => String(v), { horizontal: true }); }
    });
  }
  {
    const a = exCid();
    slides.push({
      title: 'Salary structure', kick: 'Pay',
      body: `<div class="hd-2"><div class="hd-col">${exBox(a, 'Monthly package by component', `AED ${D.fmt0(s.package)} a month`)}</div><div class="hd-col">
        <div class="hd-2 hd-tight hd-stacked">${table(['Package band (AED)', 'Staff', 'Monthly'], c.bands.map(b => `<tr><td class="ex-tl">${esc(b.label)}</td><td>${b.n}</td><td>${D.fmt0(b.total)}</td></tr>`))}
        ${table(['Not on 40/30/20/10', 'Basic %', 'Package'], c.odd.map(p => `<tr><td class="ex-tl">${esc(FHHR.fullName(p))}</td><td>${D.pct(p.basic / p.total, 0)}</td><td>${D.fmt0(p.total)}</td></tr>`))}</div>
        ${bullets(T.salary)}</div></div>`,
      draw: () => exChart(a, 'bar', ['Basic', 'Housing', 'Travel', 'Other'], [{ label: 'AED a month', data: c.comp.map(v => Math.round(v)) }], v => D.fmt0(v))
    });
  }
  {
    const a = exCid();
    slides.push({
      title: 'Paid vs package, and payroll as % of Net Sales', kick: 'Payroll',
      body: `<div class="hd-2"><div class="hd-col">${exBox(a, 'Paid vs full package', 'AED')}</div><div class="hd-col">
        ${table(['Month', 'Staff', 'Paid', 'Net Sales', 'Payroll %'], c.months3.map(x => `<tr${x.m === c.M ? ' class="ex-tot"' : ''}><td class="ex-tl">${esc(x.label)}</td><td>${x.staff}</td><td>${D.fmt(x.paid)}</td><td>${x.net ? D.fmt0(x.net) : '–'}</td><td class="${x.pct > 0.3 ? 'ex-bad' : ''}">${x.partial ? 'part month' : D.pct(x.pct)}</td></tr>`))}
        ${bullets(T.payroll)}</div></div>`,
      draw: () => exChart(a, 'bar', c.months3.map(x => x.label), [{ label: 'Paid', data: c.months3.map(x => x.paid) }, { label: 'Full package', data: c.months3.map(x => x.pkg), color: '#bfc6c9' }], v => D.k1(v))
    });
  }
  slides.push({
    title: 'New joiners and joining-month pay', kick: 'Joiners',
    body: `${table(['Name', 'Role', 'Joined', 'Package', 'Expected (pro-rata)', 'Paid', ''], c.joiners.slice(0, 15).map(j => `<tr><td class="ex-tl">${esc(j.name)}</td><td>${esc(j.p.role)}</td><td>${esc(D.dt(j.p.joiningDate))}</td><td>${D.fmt0(j.p.total)}</td><td>${j.expected.map(D.fmt).join(' / ')}</td><td class="${j.ok ? '' : 'ex-bad'}">${j.paid == null ? 'not recorded' : D.fmt(j.paid)}</td><td>${j.ok ? '<span class="fe-ok">✓</span>' : '<span class="hd-miss">Check</span>'}</td></tr>`))}
      <p class="hd-fine">${esc(T.joinerNote)}</p>`
  });
  slides.push({
    title: 'WPS, Emirates ID, work permit and visa', kick: 'Compliance',
    body: `${table(['Name', 'Joined', 'IBAN (WPS)', 'Emirates ID', 'MOL permit', 'Passport', 'Visa'], c.flagged.map(p => `<tr><td class="ex-tl">${esc(FHHR.fullName(p))}</td><td>${esc(D.dt(p.joiningDate))}</td><td>${ok(p.docs.iban.onFile)}</td><td>${ok(p.docs.eid.onFile)}</td><td>${ok(p.docs.mol.onFile)}</td><td>${ok(p.docs.passport.onFile)}</td><td class="${D.isDone(p.visaStatus) ? '' : 'hd-amber'}">${esc(p.visaStatus || '–')}</td></tr>`))}
      <div class="hd-row"><div class="ex-kc hd-kc hd-small"><div class="ex-kl">Fully documented</div><div class="ex-kv hd-green">${c.r.staff.length - c.flagged.length} / ${c.r.staff.length}</div><div class="ex-kn">IBAN, EID, MOL, passport and visa all in place.</div></div>${bullets(T.compliance)}</div>`
  });
  slides.push({
    title: 'Gratuity, leave and probation (estimates)', kick: 'Liabilities',
    body: `<div class="hd-side"><div class="hd-stack">
        <div class="ex-kc hd-kc"><div class="ex-kl">Gratuity accrued</div><div class="ex-kv">${D.fmt0(s.gratuity)}</div><div class="ex-kn">${esc(T.gratuityNote)}</div></div>
        <div class="ex-kc hd-kc"><div class="ex-kl">Leave accrued</div><div class="ex-kv">${D.fmt0(s.leaveValue)}</div><div class="ex-kn">${esc(T.leaveNote)}</div></div>
        <div class="ex-kc hd-kc"><div class="ex-kl">In probation</div><div class="ex-kv">${s.inProbation} / ${s.headcount}</div><div class="ex-kn">6 months from joining.</div></div></div>
      ${table(['Name', 'Joined', 'Probation ends', 'Gratuity est.', 'Leave est.'], c.liab.map(x => `<tr><td class="ex-tl">${esc(x.name)}</td><td>${esc(D.dt(x.p.joiningDate))}</td><td>${esc(D.dt(x.probationEnd))}</td><td>${D.fmt(x.gratuity)}</td><td>${D.fmt(x.leave)}</td></tr>`), c.liab.length > 16 ? 'hd-dense' : '')}</div>`
  });
  slides.push({
    title: 'Salary sheet: what to fix', kick: 'Data quality',
    body: `${table(['', 'Employee', 'Issue', 'Action'], c.issues.slice(0, 12).map(x => `<tr><td class="ex-tl ${x.severity === 'error' ? 'ex-bad' : 'hd-amber'}">${x.severity === 'error' ? 'Fix' : 'Follow up'}</td><td>${esc(x.who || 'Sheet')}</td><td class="hd-wrap">${esc(x.issue)}</td><td class="hd-wrap muted">${esc(x.action)}</td></tr>`), 'hd-left')}${bullets(T.sheet)}`
  });
  slides.push({
    title: 'Staffing gaps', kick: 'Rota vs payroll',
    body: `<div class="hd-2">${table(['On the team sheet, not on payroll', 'Team', 'Note'], c.unmatched.map(u => `<tr><td class="ex-tl">${esc(u.name)}</td><td>${esc(u.team + (u.station ? ' · ' + u.station : ''))}</td><td class="hd-wrap muted">${esc(u.note || '')}</td></tr>`), 'hd-left')}
      ${table(['On payroll, no team or station', 'Role'], c.noTeam.map(p => `<tr><td class="ex-tl">${esc(FHHR.fullName(p))}</td><td>${esc(p.role || '')}</td></tr>`), 'hd-left')}</div>${bullets(T.rota)}`
  });
  slides.push({
    title: 'Actions and owners', kick: 'Next steps',
    body: table(['Area', 'Action', 'Owner', 'By'], c.actions.map(a => `<tr><td class="ex-tl"><span class="hr-sev hr-sev-${a.sev}">${esc(a.area)}</span></td><td class="hd-wrap">${esc(a.action)}</td><td>${esc(a.owner)}</td><td>${esc(a.by)}</td></tr>`), 'hd-left hd-acts')
  });
  return slides;
}
function hdScale() {
  const deck = $('#hdDeck'); if (!deck) return;
  const present = deck.classList.contains('ex-present');
  $$('.ex-wrap', deck).forEach(w => {
    const W = w.clientWidth, H = w.clientHeight;
    const s = present ? Math.min(W / EX_W, H / EX_H) : W / EX_W;
    const sl = w.firstElementChild; if (!sl) return;
    sl.style.transform = `translate(${present ? (W - EX_W * s) / 2 : 0}px, ${present ? (H - EX_H * s) / 2 : 0}px) scale(${s})`;
  });
}
function hdGo(i, scroll = true, replay = true) {
  const deck = $('#hdDeck'), wraps = $$('#hdDeck .ex-wrap'), n = wraps.length; if (!n) return;
  HD.idx = Math.max(0, Math.min(n - 1, i));
  wraps.forEach((w, j) => w.classList.toggle('cur', j === HD.idx));
  const c = $('#hdCount'); if (c) c.textContent = `${HD.idx + 1} / ${n}`;
  if (replay) deckPresentGo(deck, HD.idx);
  else deck.style.setProperty('--prog', `${((HD.idx + 1) / n) * 100}%`);
  if (scroll && !deck.classList.contains('ex-present')) wraps[HD.idx].scrollIntoView({ behavior: 'smooth', block: 'start' });
  hdScale();
}
// PowerPoint in the browser: pptxgenjs loads on the first click only.
function hdLoadPptx() {
  if (window.PptxGenJS) return Promise.resolve(window.PptxGenJS);
  if (!HD.pptxLib) HD.pptxLib = new Promise((ok, fail) => {
    const el = document.createElement('script');
    el.src = 'https://cdn.jsdelivr.net/npm/pptxgenjs@4.0.1/dist/pptxgen.bundle.js';
    el.onload = () => (window.PptxGenJS ? ok(window.PptxGenJS) : fail(new Error('PowerPoint library did not load')));
    el.onerror = () => { HD.pptxLib = null; fail(new Error('Could not load the PowerPoint library')); };
    document.head.appendChild(el);
  });
  return HD.pptxLib;
}
function renderHrDeck() {
  const lock = $('#hd-lock'), deck = $('#hdDeck'), bar = $('#hdBar');
  if (!lock || !deck || !bar) return;
  if (HR.state !== 'open') { bar.innerHTML = ''; deck.innerHTML = ''; deck.hidden = true; hrLockInto(lock); return; }
  lock.hidden = true; deck.hidden = false;
  if (!HR.roster || !HR.roster.staff || !HR.roster.staff.length) {
    bar.innerHTML = '';
    deck.innerHTML = '<div class="panel hr-lock"><h3>No salary sheet yet</h3><p>Upload the month\'s salary sheet on <a href="#hr">HR → Staff &amp; Payroll</a>; the deck builds from it.</p></div>';
    return;
  }
  const c = hdContext();
  HD.month = c.M;
  const slides = hdBuild(c);
  const foot = `FoodHive · HR & Payroll · ${c.mLabel} · Confidential`;
  bar.innerHTML = `
    <label class="ex-sel">Month <select id="hdMonth">${c.months.slice().reverse().map(m => `<option value="${m}"${m === c.M ? ' selected' : ''}>${esc(FHHR.monthLabel(m))}</option>`).join('')}</select></label>
    <span class="ex-sp"></span>
    <button class="btn-dark" id="hdPrevBtn" title="Previous slide">‹</button><span id="hdCount" class="ex-count"></span><button class="btn-dark" id="hdNextBtn" title="Next slide">›</button>
    <button class="btn-yellow" id="hdPresent" title="Full screen, one slide at a time (arrow keys or click to move, Esc to leave)">▶ Present</button>
    <button class="btn-dark" id="hdPdf" title="Print or save as PDF, one slide per page">⤓ Save as PDF</button>
    <button class="btn-dark" id="hdPptx" title="Download as an editable PowerPoint file (made in this browser; nothing is uploaded)">⤓ PowerPoint</button>`;
  deck.innerHTML = slides.map((s, i) => `<div class="ex-wrap"><article class="ex-slide hd-slide ${s.cls || ''}">
    ${s.title ? `<header class="ex-top"><div><span class="ex-kick">${pad(i + 1)} · ${esc(s.kick)}</span><h2>${esc(s.title)}</h2></div><span class="ex-when">${esc(c.mLabel)}</span></header>` : ''}
    <div class="ex-body">${s.body}</div>
    ${s.noFoot ? '' : `<footer class="ex-foot"><img src="assets/logo.png" alt=""><span>${esc(foot)}</span><i class="ex-prog"><i style="width:${((i + 1) / slides.length * 100).toFixed(1)}%"></i></i><b>${i + 1}</b></footer>`}
  </article></div>`).join('');
  slides.forEach(s => s.draw && s.draw());
  deckReveal(deck, `${c.M}|${[].concat(S.f.location || 'All').join(',')}|${HR.roster.uploadedAt || ''}`);
  hdGo(HD.idx, false, false);
  $('#hdMonth').onchange = e => { HD.month = e.target.value; HD.idx = 0; render(); };
  $('#hdPrevBtn').onclick = () => hdGo(HD.idx - 1);
  $('#hdNextBtn').onclick = () => hdGo(HD.idx + 1);
  $('#hdPresent').onclick = () => {
    deck.classList.add('ex-present'); hdGo(HD.idx, false);
    (deck.requestFullscreen ? deck.requestFullscreen() : Promise.reject()).catch(() => { deck.classList.remove('ex-present'); hdScale(); });
  };
  $('#hdPdf').onclick = () => { deckFinish(deck); document.body.classList.add('hd-print'); hdScale(); setTimeout(() => window.print(), 50); };
  $('#hdPptx').onclick = async () => {
    const b = $('#hdPptx'), t = b.textContent;
    b.disabled = true; b.textContent = 'Building…';
    try {
      const Lib = await hdLoadPptx();
      const px = new Lib();
      const ctx = hdContext();
      FHHRDeck.pptx(px, ctx);
      await px.writeFile({ fileName: FHHRDeck.fileName(ctx) });
    } catch (e) { b.title = 'PowerPoint download failed: ' + e.message; b.textContent = '⚠ Failed'; await new Promise(r => setTimeout(r, 2500)); }
    b.disabled = false; b.textContent = t;
  };
  if (!HD.wired) {
    HD.wired = true;
    new ResizeObserver(() => hdScale()).observe(deck);
    document.addEventListener('fullscreenchange', () => { if (document.fullscreenElement !== deck) { deck.classList.remove('ex-present'); requestAnimationFrame(hdScale); } else hdScale(); });
    window.addEventListener('afterprint', () => { if (document.body.classList.contains('hd-print')) { document.body.classList.remove('hd-print'); hdScale(); } });
    deck.addEventListener('click', e => { if (deck.classList.contains('ex-present') && !e.target.closest('canvas')) hdGo(HD.idx + 1); });
    document.addEventListener('keydown', e => {
      if (S.page !== 'hrdeck' || !deck.classList.contains('ex-present') || /INPUT|SELECT|TEXTAREA/.test((e.target && e.target.tagName) || '')) return;
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); hdGo(HD.idx + 1); }
      if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); hdGo(HD.idx - 1); }
      if (e.key === 'Escape' && !document.fullscreenElement) { deck.classList.remove('ex-present'); hdScale(); }
    });
  }
}

// ---------- Definitions (#defs): every figure's formula, in one place ----------
// From public/metrics.js (FHMetrics) and public/pnl.js (FHPnl). Holds no
// figures, so it needs no PIN.
const DEFS = { q: '' };
// P&L Report (#pnlreport, nav Reports; the user asked, 8 Dec 2026, for the
// operator's JLT P&L layout on the dashboard). Group level, management
// accounts by month (FHPnlReport), plus the month after them as a flash
// estimate when picked. Gross Sales / Offers & Discounts split the accounts'
// net revenue by the orders' gross ÷ net ratio of that month.
const PR = { from: null, to: null, branch: 'All', edit: false, budget: false, doc: null, docReq: null, docErr: '', msg: '', armReset: false, showLog: false, saving: 0 };
try { PR.budget = localStorage.getItem('fh_pnl_budget_v1') === '1'; } catch (_) {}
function prOrderMonths() {
  const key = 'prm|' + S.orders.length;
  if (FIN.cache[key]) return FIN.cache[key];
  const m = {};
  S.orders.forEach(o => {
    if (o.cancelled) return;
    const k = dkey(o.receivedAt).slice(0, 7);
    [k, `${k}@${o.location}`].forEach(id => { const x = m[id] || (m[id] = { gross: 0, disc: 0, net: 0, n: 0 }); x.gross += (o.receiptTotal || 0) / 1.05; x.disc += (o.discount || 0) / 1.05; x.net += o.netSales || 0; x.n++; });
  });
  return (FIN.cache[key] = m);
}
function prFlash(stm) {
  const last = stm.lastMonth || Object.keys(stm.months).sort().pop();
  if (!last || !S.orders.length) return null;
  const y = +last.slice(0, 4), mo = +last.slice(5, 7);
  const m = mo === 12 ? `${y + 1}-01` : `${y}-${pad(mo + 1)}`;
  const today = feToday();
  if (today < m + '-01') return null;
  const end = `${m}-${pad(FHEntries.daysInMonth(m))}`;
  const through = today < end ? today : end;
  // Built only once that month's finance entries and Zoho bills are in.
  if (!feEnsureMonths([m])) return null;
  const f = FHBooks.flashMonth(stm, m, fbFlashInput(m, through));
  return f ? { month: m, data: f, through } : null;
}
// Saved edits (pnl_report.json): loaded once, reloaded when refsAt.pnl_report moves.
function prLoadDoc(force) {
  if ((PR.doc && !force) || PR.docReq) return;
  PR.docReq = pinFetch('/api/entries?pnl=1').then(r => r.json()).then(d => { PR.doc = d; PR.docErr = ''; }, e => { PR.docErr = e.message; })
    .then(() => { PR.docReq = null; if (S.page === 'pnlreport') render(); });
}
function prPost(op) {
  PR.saving++;
  PR.msg = '';
  return pinFetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pnl: Object.assign({ branch: PR.branch }, op) }) })
    .then(r => r.json().then(j => { if (!r.ok || !j.ok) throw new Error(j.error || 'Not saved'); PR.doc = j.doc; }))
    .catch(e => { PR.msg = 'Not saved: ' + e.message; })
    .then(() => { PR.saving--; if (S.page === 'pnlreport') render(); });
}
// Each branch's share of every line, from the dashboard's own build-up of
// that month (pnlStatement per kitchen; Head office = group − kitchens).
// null until the month's finance entries are loaded.
// Payroll for one month by where staff work, from the HR salary sheet
// (roster Location; no kitchen = Head office). null when the sheet lacks the month.
function prHrPay(m) {
  const R = HR.roster;
  if (!R || !(R.months || []).includes(m)) return null;
  const out = { 'Motor City': 0, Jaddaf: 0, 'Head office': 0 };
  (R.staff || []).forEach(p => { const v = +((p.paid || {})[m]) || 0; if (v) out[p.location === 'Motor City' || p.location === 'Jaddaf' ? p.location : 'Head office'] += v; });
  return out['Motor City'] + out.Jaddaf + out['Head office'] > 0 ? out : null;
}
function prShares(m, through) {
  const key = `prs|${m}|${through || ''}|${FE.ver}|${S.orders.length}|${HR.roster ? 'hr' : ''}`;
  if (FIN.cache[key]) return FIN.cache[key];
  if (!feEnsureMonths([m])) return null;
  const a = m + '-01', e = `${m}-${pad(FHEntries.daysInMonth(m))}`, b = through && through < e ? through : e;
  const st = { All: pnlStatement('All', a, b, null) };
  ['Motor City', 'Jaddaf'].forEach(k => { st[k] = pnlStatement(k, a, b, null); });
  const lines = ['net', 'food', 'packaging', 'platform', 'labour', 'occupancy', 'marketing', 'ga'];
  const amounts = {};
  lines.forEach(l => {
    const v = k => (st[k].lines[l] || 0) + (l === 'platform' ? st[k].lines.card || 0 : 0);
    amounts[l] = { 'Motor City': v('Motor City'), Jaddaf: v('Jaddaf'), 'Head office': v('All') - v('Motor City') - v('Jaddaf') };
  });
  const hr = prHrPay(m);
  if (hr) amounts.labour = hr;
  return (FIN.cache[key] = { shares: FHPnlReport.sharesFrom(amounts), amounts, payBy: hr ? 'hr' : 'sales' });
}
function prWhen(t) { const d = new Date(t); return `${d.getDate()} ${d.toLocaleString('en-GB', { month: 'short' })} ${pad(d.getHours())}:${pad(d.getMinutes())}`; }
// The month's HR estimate of gratuity and annual leave earned, from the saved
// roster (FHHR.provisionSplit summed over everyone). null without the roster.
function prProvision(m) {
  const R = HR.roster;
  if (!R || !R.staff) return null;
  let gratuity = 0, leave = 0;
  R.staff.forEach(p => { const v = FHHR.provisionSplit(p, m); gratuity += v.gratuity; leave += v.leave; });
  return { gratuity: Math.round(gratuity * 100) / 100, leave: Math.round(leave * 100) / 100 };
}
function renderPnlReport() {
  const bar = $('#prBar'), el = $('#prSheet');
  if (!bar || !el) return;
  prLoadDoc();
  const stm = fbDoc('statements');
  if (stm === null && FB.docs.statements === undefined) { bar.innerHTML = ''; el.innerHTML = '<div class="muted small">Loading the management accounts…</div>'; return; }
  if (!stm || !stm.months) { bar.innerHTML = ''; el.innerHTML = '<div class="panel"><div class="pb">No management accounts are saved yet. Upload the financial statements workbook on <a href="#sources">Data Sources → Finance workbooks</a>; this report is built from them.</div></div>'; return; }
  const official = Object.keys(stm.months).sort().filter(m => { const x = stm.months[m]; return x && ((x.revenue && x.revenue.total) || (x.opex && x.opex.total) || (x.cogs && x.cogs.total)); });
  const flash = prFlash(stm);
  const opts = official.concat(flash ? [flash.month] : []);
  if (!opts.length) { el.innerHTML = '<div class="muted">The management accounts hold no months with figures.</div>'; return; }
  if (!opts.includes(PR.to)) PR.to = official.length ? official[official.length - 1] : opts[opts.length - 1];
  if (!opts.includes(PR.from)) PR.from = opts[Math.max(0, opts.indexOf(PR.to) - 3)];
  if (PR.from > PR.to) [PR.from, PR.to] = [PR.to, PR.from];
  const picked = opts.filter(m => m >= PR.from && m <= PR.to);
  const lbl = FHPnlReport.monLabel;
  const isFlash = m => !!(flash && m === flash.month);
  const branch = PR.branch;
  if (!HR.roster && !HR.loading && hrPin() && !PR.hrTried) (PR.hrTried = true, hrLoad()).then(() => { if (S.page === 'pnlreport') render(); });
  const before = opts[opts.indexOf(picked[0]) - 1];
  const need = picked.concat(picked.length === 1 && before ? [before] : []);
  // Branch view: each month of the accounts split by the dashboard's own per-branch figures.
  let waiting = false;
  const dataOf = m => {
    const g = isFlash(m) ? flash.data : FHPnlReport.withProvision(stm.months[m], prProvision(m));
    if (branch === 'All') return g;
    const sh = prShares(m, isFlash(m) ? flash.through : null);
    if (!sh) { waiting = true; return null; }
    return FHPnlReport.splitMonth(g, sh.shares, branch);
  };
  const dataBy = {};
  need.forEach(m => { dataBy[m] = dataOf(m); });
  const branchSel = `<label>Branch <select id="prBranch">${['All'].concat(FHPnlReport.BRANCHES).map(b => `<option value="${esc(b)}"${b === branch ? ' selected' : ''}>${b === 'All' ? 'All (group)' : esc(b)}</option>`).join('')}</select></label>`;
  const sel = id => `<select id="${id}">${opts.map(m => `<option value="${m}"${(id === 'prFrom' ? PR.from : PR.to) === m ? ' selected' : ''}>${lbl(m)}${isFlash(m) ? ' (flash est.)' : ''}</option>`).join('')}</select>`;
  const doc = PR.doc || FHPnlReport.emptyDoc();
  const logN = (doc.log || []).filter(x => !x.undone && !x.undoOf).length;
  bar.innerHTML = `<div class="pr-ctl"><label>From ${sel('prFrom')}</label><label>To ${sel('prTo')}</label>${branchSel}
    <label class="pr-tog"><input type="checkbox" id="prBud"${PR.budget ? ' checked' : ''}> Show budget</label>
    <span class="pr-act"><button type="button" class="${PR.edit ? 'btn-yellow' : 'btn-dark'}" id="prEdit"${PR.doc ? '' : ' disabled title="Loading saved edits…"'}>${PR.edit ? '✓ Done editing' : '✎ Edit'}</button><button type="button" class="btn-dark" id="prLog">Changes (${logN})</button><button type="button" class="btn-dark" id="prXlsx">⤓ Excel</button><button type="button" class="btn-dark" id="prPdf">⤓ PDF / Print</button></span></div>
    ${PR.edit ? `<div class="pr-edhint small">Click an amount${PR.budget ? ' or budget' : ''} to type it (empty = back to the accounts), a line name to rename it, a Remarks cell to write a note for ${lbl(picked[picked.length - 1])}. Typed figures are saved for everyone and shown with a blue edge. ${picked.some(m => doc.values && doc.values[FHPnlReport.bookKey(m, branch)]) ? `<select id="prResetM">${picked.filter(m => doc.values[FHPnlReport.bookKey(m, branch)]).map(m => `<option value="${m}">${lbl(m)}</option>`).join('')}</select> <button type="button" class="pr-tool" id="prReset">${PR.armReset ? 'Click again to clear its typed amounts' : 'Reset month'}</button>` : ''}</div>` : ''}
    ${PR.msg ? `<div class="pr-warn">${esc(PR.msg)}</div>` : ''}${PR.docErr ? `<div class="pr-warn">Saved edits not loaded: ${esc(PR.docErr)}</div>` : ''}`;
  $('#prFrom').onchange = e => { PR.from = e.target.value; renderPnlReport(); };
  $('#prTo').onchange = e => { PR.to = e.target.value; renderPnlReport(); };
  $('#prBranch').onchange = e => { PR.branch = e.target.value; PR.armReset = false; renderPnlReport(); };
  $('#prBud').onchange = e => { PR.budget = e.target.checked; try { localStorage.setItem('fh_pnl_budget_v1', PR.budget ? '1' : '0'); } catch (_) {} renderPnlReport(); };
  $('#prEdit').onclick = () => { PR.edit = !PR.edit; PR.armReset = false; renderPnlReport(); };
  $('#prLog').onclick = () => { PR.showLog = !PR.showLog; renderPnlReport(); };
  if ($('#prReset')) $('#prReset').onclick = () => { if (!PR.armReset) { PR.armReset = true; renderPnlReport(); return; } PR.armReset = false; prPost({ op: 'resetMonth', month: $('#prResetM').value }); };
  $('#prXlsx').onclick = () => {};
  $('#prPdf').onclick = () => {};
  if (waiting) { el.innerHTML = '<div class="muted small">Loading each branch\'s figures (finance entries and Zoho bills) for the split…</div>'; return; }
  const cols = picked.map(m => ({ month: m, data: dataBy[m], est: isFlash(m), note: isFlash(m) ? (flash.data.partial ? `est. to ${+flash.through.slice(8)} ${lbl(m).slice(0, 3)}` : 'flash est.') : '' }));
  const om = prOrderMonths();
  const okey = m => (branch === 'All' ? m : `${m}@${branch === 'Head office' ? 'All' : branch}`);
  // The dashboard's orders per month (ex-VAT). A flash month scales its to-date
  // orders to the flash revenue, so its difference line is nil.
  const ordersBy = {};
  need.forEach(m => {
    const x = om[okey(m)] || om[m];
    if (!x) return;
    const k = isFlash(m) && x.net > 0 && flash.data.revenue ? flash.data.revenue.total / x.net : 1;
    ordersBy[m] = { gross: Math.round(x.gross * k * 100) / 100, disc: Math.round(x.disc * k * 100) / 100, net: Math.round(x.net * k * 100) / 100 };
  });
  const prev = picked.length === 1 && before ? { month: before, data: dataBy[before] } : null;
  const rep = FHPnlReport.build(cols, ordersBy, prev, doc, { branch });
  const showRem = PR.edit || rep.hasRemarks;
  const hopts = { budget: PR.budget, remarks: showRem, prior: true };
  // Notes: source, branch basis, the sales split, revenue gaps, the flash basis, typed changes.
  const notes = [`Source: FoodHive management accounts (financial statements workbook${FB.docs.statements && FB.docs.statements.savedAt ? `, saved ${new Date(FB.docs.statements.savedAt).toISOString().slice(0, 10)}` : ''}). The accounts' figures tie to their net revenue, EBITDA and net result.`];
  if (branch !== 'All') {
    const salesPay = need.filter(m => { const sh = FIN.cache[`prs|${m}|${isFlash(m) ? flash.through : ''}|${FE.ver}|${S.orders.length}|${HR.roster ? 'hr' : ''}`]; return sh && sh.payBy !== 'hr'; });
    notes.push(`${branch}: the management accounts are group-level, so each line is allocated by the dashboard's own figures for the month: sales from orders, food and packaging from bills and counts per branch, platform costs per kitchen, rent from the leases, other costs as booked${branch === 'Head office' ? ' (Head office = group costs no kitchen carries: total − Motor City − Jaddaf)' : ''}. Payroll follows where staff work (HR salary sheet; staff with no kitchen count as Head office)${salesPay.length ? `, except ${salesPay.map(lbl).join(', ')}, which ${HR.roster ? 'the sheet does not cover' : 'need the HR sheet (not loaded)'} and use the Net Sales split` : ''}. Depreciation follows the Net Sales split. Lines with no dashboard figure follow the Net Sales split. Motor City + Jaddaf + Head office = the group.`);
  }
  notes.push("Gross Sales and Offers & Discounts are the dashboard's orders (ex-VAT, cancelled orders left out" + (branch !== 'All' && branch !== 'Head office' ? `, ${branch} only` : '') + "). The difference to the accounts' net revenue is its own line, so the lines add up to the accounts' Net Sales.");
  // Sales reconciliation: the dashboard's orders by kitchen against the accounts.
  if (branch === 'All') picked.forEach(m => {
    if (isFlash(m)) return;
    const x = om[m], acc = stm.months[m].revenue.total, mc = om[m + '@Motor City'], jd = om[m + '@Jaddaf'];
    if (!x) return;
    const f = v => FHPnlReport.fmt(v);
    notes.push(`${lbl(m)} sales check: the accounts book net sales ${f(acc)} (${stm.months[m].orders || 0} orders); the dashboard's orders give ${f(x.net)} (${x.n} orders: Motor City ${f(mc ? mc.net : 0)}, Jaddaf ${f(jd ? jd.net : 0)}). The accounts' figure is the Net Sales; the difference is on its own line.`);
  });
  if (flash && picked.includes(flash.month)) { const b = flash.data.basis || {}; notes.push(`${lbl(flash.month)} (est.) is a flash estimate to ${flash.through}, until the management accounts cover it: revenue from orders; food ${b.food || ''}; packaging ${b.packaging || ''}; platform ${b.aggregator || ''}; salaries ${b.payroll || ''}; other costs ${(b.rent || '').replace(/,.*/, '')}; depreciation ${b.depreciation || ''}.`); }
  const withPv = picked.filter(m => dataBy[m] && prProvision(m));
  const noPv = picked.filter(m => dataBy[m] && !prProvision(m));
  if (withPv.length) notes.push(`Gratuity and annual leave earned are an HR estimate from the saved roster, not in the management accounts (${withPv.map(lbl).join(', ')}): Net Income and EBITDA include them and differ from the accounts by the amounts on the provision and leave lines.`);
  if (noPv.length) notes.push(`HR roster not loaded for ${noPv.map(lbl).join(', ')}: gratuity and annual leave earned are not included. Unlock HR to add them.`);
  rep.adjustments.forEach(a => notes.push('Typed: ' + a.text));
  if (PR.budget) notes.push('Budget: typed on this page' + (branch !== 'All' ? ` for ${branch}` : '') + '. Var A vs B = actual − budget; Var % = that ÷ the budget. Lines with no budget show none; subtotals add the budgeted lines; Gross Margin and the results below it need a sales budget.' + (rep.budgetPartial && picked.length > 1 ? ' The Total budget and variance show only for lines budgeted in every month shown.' : ''));
  notes.push('Electricity holds all utilities (one account in the books). Other MISC Cost includes government fees. Maintenance - Contracts holds all repairs and maintenance. Employee Benefits is visa and labour-card costs.');
  notes.push('Costs are positive; Offers & Discounts is negative. Lines FoodHive does not use are kept at "-" so the layout matches the P&L format.');
  rep.reportRemarks.forEach(r => notes.push(`Remark (${lbl(r.month)}): ${r.text}`));
  const sub = `Profit & Loss, AED · FoodHive ${branch === 'All' ? '(Motor City and Jaddaf)' : '· ' + branch + ' (allocated)'} · management accounts${cols.some(c => c.est) ? ' and flash estimate' : ''}`;
  const title = rep.title + (branch === 'All' ? '' : ' · ' + branch);
  const lastTyped = (k, m) => { const e = (doc.log || []).filter(x => x.op === 'value' && x.key === k && x.month === FHPnlReport.bookKey(m, branch) && !x.undone).pop(); return e ? ` · typed ${prWhen(e.at)} (${e.device || 'unknown device'})` : ''; };
  const cellTitle = (r, k) => `Accounts: ${FHPnlReport.fmt(r.accounts[k]) || '-'}${lastTyped(r.key, rep.cols[k].month)}`;
  const prz = Math.min(0.62, 0.62 * 13 / FHPnlReport.headers(rep, hopts).length).toFixed(3);
  const hiddenRows = rep.rows.filter(r => r.skip);
  const lastM = picked[picked.length - 1];
  const repRem = (doc.remarks[FHPnlReport.bookKey(lastM, branch)] || {})._report || '';
  const log = (doc.log || []).slice().reverse();
  const logHtml = !PR.showLog ? '' : `<div class="pr-log"><div class="pr-log-h">Changes (newest first; saved for everyone)</div>${log.length ? `<table class="pr-logt"><thead><tr><th>When</th><th>Device</th><th>Change</th><th>Month</th><th>Before</th><th>After</th><th></th></tr></thead><tbody>${log.map(x => {
    const v = y => (y == null ? '–' : typeof y === 'number' ? FHPnlReport.fmt(y) : typeof y === 'object' ? (x.op === 'resetMonth' ? Object.keys(y).length + ' typed' : '') : typeof y === 'boolean' ? (y ? 'hidden' : 'shown') : esc(String(y)).slice(0, 60));
    const what = { value: 'Amount', budget: 'Budget', remark: 'Remark', rename: 'Rename', add: 'Add line', remove: 'Remove line', hide: 'Hide/show', move: 'Move', resetMonth: 'Reset month' }[x.op] || x.op;
    const canUndo = !x.undone && !x.undoOf && ['value', 'budget', 'remark', 'rename', 'hide', 'move', 'resetMonth'].includes(x.op);
    return `<tr class="${x.undone ? 'pr-undone' : ''}"><td>${esc(prWhen(x.at))}</td><td>${esc(x.device || '')}</td><td>${esc(what)}${x.undoOf ? ' (undo)' : ''}: ${esc(x.label || x.key || '')}</td><td>${esc(x.month ? x.month.replace('@', ' · ') : '')}</td><td>${v(x.before)}</td><td>${v(x.after)}</td><td>${canUndo ? `<button type="button" class="pr-tool" data-undo="${esc(x.id)}">Undo</button>` : x.undone ? '<span class="muted">undone</span>' : ''}</td></tr>`;
  }).join('')}</tbody></table>` : '<div class="muted small">No changes yet.</div>'}</div>`;
  el.innerHTML = `${logHtml}<div class="pr-doc" style="--prz:${prz}"><h2 class="pr-title">${esc(title)}</h2><div class="pr-sub">${esc(sub)}</div>
    ${rep.problems.length ? `<div class="pr-warn">Check: ${esc(rep.problems.join('; '))}</div>` : ''}
    ${rep.adjustments.length ? `<div class="pr-adj">${rep.adjustments.map(a => `<div>✎ ${esc(a.text)}</div>`).join('')}</div>` : ''}
    <div class="pr-wrap">${FHPnlReport.html(rep, Object.assign({ edit: PR.edit, cellTitle }, hopts))}</div>
    ${PR.edit && hiddenRows.length ? `<div class="pr-hidden small">Hidden lines (${hiddenRows.length}) are listed in the table with Show.</div>` : ''}
    ${PR.edit ? `<div class="pr-reprem"><label class="small">Report remark for ${esc(lbl(lastM))}${branch !== 'All' ? ' · ' + esc(branch) : ''} <input type="text" id="prRepRem" maxlength="300" value="${esc(repRem)}" placeholder="e.g. Draft for the board, rent accrual to confirm"></label></div>` : ''}
    <div class="pr-notes">${notes.map(n => `<div>${esc(n)}</div>`).join('')}</div></div>`;
  // Exports carry the edits, budget and remarks as shown.
  $('#prXlsx').onclick = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, FHPnlReport.sheet(Object.assign({}, rep, { title }), notes, Object.assign({ subtitle: sub }, hopts, { remarks: rep.hasRemarks })), `P&L ${picked[0]}${picked.length > 1 ? ' to ' + picked[picked.length - 1] : ''}`.slice(0, 31));
    XLSX.writeFile(wb, `FoodHive-PnL-${picked[0]}${picked.length > 1 ? '-to-' + picked[picked.length - 1] : ''}${branch === 'All' ? '' : '-' + branch.replace(/\s+/g, '')}.xlsx`);
  };
  $('#prPdf').onclick = () => {
    const was = PR.edit;
    if (was) { PR.edit = false; renderPnlReport(); }
    document.body.classList.add('pr-print');
    window.addEventListener('afterprint', () => { document.body.classList.remove('pr-print'); if (was) { PR.edit = true; renderPnlReport(); } }, { once: true });
    setTimeout(() => window.print(), 50);
  };
  el.querySelectorAll('[data-undo]').forEach(b => { b.onclick = () => prPost({ op: 'undo', id: b.dataset.undo }); });
  if (!PR.edit) return;
  const rr = $('#prRepRem');
  if (rr) rr.onchange = () => prPost({ op: 'remark', month: lastM, key: '_report', text: rr.value.trim() || null });
  const table = el.querySelector('.pr-table');
  table.addEventListener('click', ev => {
    const tool = ev.target.closest('[data-act]');
    if (tool) {
      const k = tool.dataset.k, act = tool.dataset.act;
      if (act === 'up' || act === 'down') prPost({ op: 'move', key: k, dir: act === 'up' ? -1 : 1 });
      else if (act === 'hide' || act === 'show') prPost({ op: 'hide', key: k, hidden: act === 'hide' });
      else if (act === 'remove') prPost({ op: 'remove', key: k });
      else if (act === 'add') prInline(tool.parentNode, '', 'Name of the new line', v => v && prPost({ op: 'add', group: tool.dataset.g, label: v }));
      return;
    }
    const c = ev.target.closest('[data-f]');
    if (!c || c.querySelector('input')) return;
    const f = c.dataset.f, k = c.dataset.k, m = c.dataset.m;
    const row = rep.rows.find(r => r.key === k);
    if (f === 'label') {
      prInline(c, row ? row.label : '', row && row.renamed ? `Empty = back to "${row.baseLabel}"` : 'Line name', v => prPost({ op: 'rename', key: k, label: v || null }));
    } else if (f === 'value' || f === 'budget') {
      const ki = rep.cols.findIndex(x => x.month === m);
      const cur = f === 'value' ? (row.edited[ki] ? row.values[ki] : '') : row.budget[ki];
      prInline(c, cur == null ? '' : String(Math.round(cur * 100) / 100), f === 'value' ? `Accounts: ${FHPnlReport.fmt(row.accounts[ki]) || '-'}. Empty = back to the accounts` : 'Budget; empty = none', v => {
        if (v === '') return prPost({ op: f, month: m, key: k, value: null });
        const n = Number(v.replace(/[,\s]/g, '').replace(/^\((.*)\)$/, '-$1'));
        if (!isFinite(n)) { PR.msg = `"${v}" is not a number`; renderPnlReport(); return; }
        prPost({ op: f, month: m, key: k, value: n });
      });
    } else if (f === 'remark') {
      const cur = (doc.remarks[FHPnlReport.bookKey(m, branch)] || {})[k] || '';
      prInline(c, cur, `Remark for ${lbl(m)}`, v => prPost({ op: 'remark', month: m, key: k, text: v || null }), true);
    }
  });
}
// Inline box in a cell: Enter or leaving it saves, Esc cancels.
function prInline(cell, value, hint, done, wide) {
  const old = cell.innerHTML;
  cell.innerHTML = `<input type="text" class="pr-in${wide ? ' pr-in-w' : ''}" title="${esc(hint)}" placeholder="${esc(hint)}">`;
  const inp = cell.querySelector('input');
  inp.value = value;
  inp.focus(); inp.select();
  let over = false;
  const finish = save => {
    if (over) return;
    over = true;
    const v = inp.value.trim();
    if (!save || v === String(value)) { cell.innerHTML = old; return; }
    cell.innerHTML = '<span class="muted">saving…</span>';
    done(v);
  };
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') finish(false); });
  inp.addEventListener('blur', () => finish(true));
}
function renderDefs() {
  const el = $('#defsBody');
  if (!el) return;
  const q = DEFS.q.trim().toLowerCase();
  const hit = m => !q || [m.label, m.formula, m.source, m.area].join(' ').toLowerCase().includes(q);
  const pageName = p => { const a = $(`#nav a[data-page="${p}"] span`); return a ? a.textContent : p; };
  const better = b => (b > 0 ? '<span class="df-up" title="Higher is better">▲ higher</span>' : b < 0 ? '<span class="df-dn" title="Lower is better">▼ lower</span>' : '');
  const groups = FHMetrics.byArea().map(g => ({ area: g.area, items: g.items.filter(hit) })).filter(g => g.items.length);
  const plRows = FHPnl.LINES.map(l => `<tr class="${l.kind === 'sub' ? 'pl-sub' : l.kind === 'total' ? 'pl-total' : ''}"><td>${l.kind === 'cost' ? '(−) ' : l.kind === 'sub' || l.kind === 'total' ? '= ' : ''}${esc(l.label)}</td><td class="small">${esc(l.note || (l.k === 'gp' ? 'Net Sales − food & beverage − packaging' : l.k === 'contribution' ? 'Gross Profit − platform commission & fees − card fees' : l.k === 'ebitda' ? 'Contribution − labour − occupancy − marketing − G&A' : l.k === 'netResult' ? 'EBITDA − depreciation' : ''))}</td></tr>`).join('');
  const lineOf = Object.entries(FHPnl.CATEGORY_LINE).map(([c, k]) => `${esc(c)} → ${esc((FHPnl.LINES.find(l => l.k === k) || {}).label || k)}`).join(' · ');
  el.innerHTML = `<div class="panel df-panel"><div class="ph">Definitions <span class="muted small">(every figure on the dashboard: what it measures, its formula and where the numbers come from)</span></div>
    <div class="pb">
      <input type="search" id="defsQ" class="df-q" placeholder="Search a figure, formula or source…" value="${esc(DEFS.q)}">
      ${q ? '' : `<h4 class="mg-t">Profit &amp; loss statement (every finance page, deck and export)</h4>
      <div class="a-plwaterfall"><table><thead><tr><th>Line</th><th>How it is worked out</th></tr></thead><tbody>${plRows}</tbody></table></div>
      <p class="small muted">Expense categories: ${lineOf}. For whole months the management accounts cover (both kitchens, no brand or channel filter) their figures are official; otherwise the dashboard builds the statement from orders, bank settlements, Zoho bills and expenses and payroll.</p>
      <h4 class="mg-t">Words used the same way everywhere</h4>
      <dl class="df-gl">${FHMetrics.GLOSSARY.map(([t, d]) => `<dt>${esc(t)}</dt><dd>${esc(d)}</dd>`).join('')}</dl>`}
      ${groups.map(g => `<h4 class="mg-t">${esc(g.area)} <span class="muted small">(${g.items.length})</span></h4>
        <div class="tbl-wrap"><table class="fe-table df-tbl"><thead><tr><th>Figure</th><th>Formula</th><th>Unit</th><th>Better</th><th>Source</th><th>Page</th></tr></thead><tbody>${
          g.items.map(m => `<tr><td><b>${esc(m.label)}</b></td><td>${esc(m.formula)}</td><td class="muted">${esc(m.unit)}</td><td>${better(m.better)}</td><td class="small muted">${esc(m.source)}</td><td class="small">${m.pages.map(p => `<a href="#${HASH_OF[p] || p}" class="df-pg">${esc(pageName(p))}</a>`).join(', ')}</td></tr>`).join('')
        }</tbody></table></div>`).join('') || '<p class="muted">No figure matches.</p>'}
    </div></div>`;
  const inp = $('#defsQ', el);
  if (inp) inp.oninput = () => { DEFS.q = inp.value; const pos = inp.selectionStart; renderDefs(); const n = $('#defsQ'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } };
}
// Click a header of a Cost of Item table to sort it (numbers by value, text A–Z).
document.addEventListener('click', e => {
  const th = e.target.closest && e.target.closest('tr.ic-sort th');
  if (!th) return;
  const table = th.closest('table'), tb = table && table.tBodies[0];
  if (!tb) return;
  const i = [...th.parentNode.children].indexOf(th);
  const dir = th.dataset.dir === 'asc' ? 'desc' : 'asc';
  [...th.parentNode.children].forEach(c => delete c.dataset.dir);
  th.dataset.dir = dir;
  const key = tr => { const td = tr.children[i]; const v = td.dataset.v; return v === undefined ? td.textContent.trim().toLowerCase() : (v === '' ? null : +v); };
  const rows = [...tb.rows].sort((a, b) => {
    const x = key(a), y = key(b);
    if (x === y) return 0;
    if (x === null) return 1; if (y === null) return -1; // blanks always last
    const c = typeof x === 'number' ? x - y : (x < y ? -1 : 1);
    return dir === 'asc' ? c : -c;
  });
  rows.forEach(r => tb.appendChild(r));
});
// Cost of Item: each dish sold costed from its recipe (food cost % against its
// sales), and the cost of each recipe ingredient, at the last price paid per unit.
let icRetry = null, icTries = 0;
const icDay = ms => (ms ? new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dubai' }) : 'not saved');
function renderItemCost() {
  feEnsure(['proc']);
  feLoadRef('recipes');
  feLoadSettings(); // the saved food-cost target (default 25% until it loads)
  const { soldBase, revenueOf, modifiers } = itemSalesBase();
  const lines = soldBase.filter(x => dateOk(x.at)).map(x => ({ item: x.item, brand: x.brand, location: x.location, qty: x.qty, revenue: revenueOf(x) }));
  const modifierUnits = modifiers.filter(x => dateOk(x.at)).reduce((t, x) => t + (+x.qty || 0), 0);
  const hl = $('#ic-headline'), asof = $('#ic-asof'), dtbl = $('#ic-dishes'), tbl = $('#ic-table');
  const val = feInvValuation();
  const plan = FHErp.icRetryPlan(icTries, !!val);
  if (!val) {
    // Purchase months load in the background and do not redraw this page, so
    // retry a few times, then say what is wrong instead of re-rendering forever.
    if (plan.error) {
      if (hl) hl.textContent = 'The purchase data did not load, so no cost can be shown. Check Data Sources (Zoho Books) and reload this page.';
      kpis('kpi-itemcost', []); if (asof) asof.textContent = ''; if (dtbl) dtbl.innerHTML = ''; if (tbl) tbl.innerHTML = '';
      return;
    }
    if (hl) hl.textContent = 'Loading purchase prices…'; kpis('kpi-itemcost', []);
    if (asof) asof.textContent = '';
    if (dtbl) dtbl.innerHTML = ''; if (tbl) tbl.innerHTML = '';
    if (!FE.zoho.state && icTries === 0) feRefresh(); // the Zoho state arrives with the background refresh
    icTries++;
    if (plan.retry && !icRetry) icRetry = setTimeout(() => { icRetry = null; if (S.page === 'itemcost') render(); }, 1500);
    return;
  }
  icTries = 0;
  const recipes = (FE.ref.recipes && FE.ref.recipes.rows) || [];
  const priceOf = FHErp.priceOfFromValuation(val.rows);
  const target = FE.settings && FE.settings.foodCostTarget;
  const tgt = target == null ? null : target;
  const d = FHErp.dishCosts(lines, recipes, priceOf, tgt);
  const ing = FHErp.ingredientCosts(lines, recipes, priceOf);
  const dishes = d.rows, costed = dishes.filter(r => r.status === 'ok');
  const over = costed.filter(r => r.overTarget).length;
  const noRecipe = dishes.filter(r => r.status === 'no recipe').length;
  const missingIng = new Set(ing.rows.filter(r => r.status !== 'priced').map(r => r.ing));
  // Latest purchase in the dashboard: the prices are only as new as this.
  const purchases = Object.values(feProcDocs()).flatMap(x => x.purchases || []).filter(x => x.location !== 'Group' && x.date);
  const pricesAsOf = purchases.reduce((m, x) => (x.date > m ? x.date : m), '');
  if (asof) asof.textContent = `Recipe sheet saved ${icDay(recipes.length ? FE.ref.recipes.savedAt : 0)} · purchase prices to ${pricesAsOf || '–'}.`;
  const fmt = { pc, cnt, money };
  if (hl) hl.innerHTML = FHErp.costItemHeadline({
    hasRecipes: recipes.length > 0, dishCount: dishes.length, costedCount: costed.length,
    foodPct: d.foodPct, coverage: d.coverage, over, target: tgt, compUnits: d.compUnits,
    modifierUnits, unmatchedUnits: Math.round(ing.unmatchedUnits)
  }, fmt);
  kpis('kpi-itemcost', [
    ['Menu Food Cost %', pc(d.foodPct), false, null, false, FHMetrics.tip('Menu Food Cost %')],
    ['Recipe Coverage %', pc(d.coverage), false, null, false, FHMetrics.tip('Recipe Coverage %')],
    ['Dishes Above Target', tgt == null ? '–' : cnt(over), false, null, false, FHMetrics.tip('Dishes Above Target')],
    ['Dishes Without a Recipe', cnt(noRecipe), false, null, false, FHMetrics.tip('Dishes Without a Recipe')],
    ['Priced Ingredient Cost', ing.rows.length ? money(ing.total) : '–', false, null, false, FHMetrics.tip('Priced Ingredient Cost')],
    ['Ingredients Missing a Price', cnt(missingIng.size), false, null, false, FHMetrics.tip('Ingredients Missing a Price')]
  ]);
  if (dtbl) {
    if (!dishes.length) dtbl.innerHTML = '<p class="muted pad">No menu items sold in these dates.</p>';
    else {
      const list = xs => esc(xs.join(', '));
      dtbl.innerHTML = `<table class="fe-table"><thead><tr class="ic-sort"><th>Dish</th><th>Brand</th><th>Kitchen</th><th class="num">Units</th><th class="num">Sales (ex-VAT)</th><th class="num">Cost / unit</th><th class="num">Sale / unit</th><th class="num">Food cost %</th><th class="num">Margin / unit</th><th>Action</th></tr></thead><tbody>${dishes.map(r => `<tr>
    <td>${esc(r.item)}</td><td>${esc(r.brand)}</td><td>${esc(r.kitchen)}</td>
    <td class="num" data-v="${r.units}">${cnt(r.units)}</td><td class="num" data-v="${r.sales}">${money(r.sales)}</td>
    <td class="num" data-v="${r.costPerUnit == null ? '' : r.costPerUnit}">${r.costPerUnit == null ? '–' : money(r.costPerUnit)}</td>
    <td class="num" data-v="${r.salePerUnit == null ? '' : r.salePerUnit}">${r.salePerUnit == null ? '–' : money(r.salePerUnit)}</td>
    <td class="num${r.overTarget ? ' kv-neg' : ''}" data-v="${r.foodPct == null ? '' : r.foodPct}">${pc(r.foodPct)}</td>
    <td class="num" data-v="${r.marginPerUnit == null ? '' : r.marginPerUnit}">${r.marginPerUnit == null ? '–' : money(r.marginPerUnit)}</td>
    <td>${FHErp.dishAction(r, tgt, list)}</td></tr>`).join('')}</tbody></table>`;
    }
  }
  if (tbl) {
    if (!ing.rows.length) tbl.innerHTML = '<p class="muted pad">No recipe ingredients sold in these dates.</p>';
    else {
      const qty = r => `${+r.qtyUsed.toFixed(3)} ${r.unit}`;
      tbl.innerHTML = `<table class="fe-table"><thead><tr class="ic-sort"><th>Ingredient</th><th>Kitchen</th><th>Unit</th><th class="num">Last price / unit</th><th class="num">Quantity used</th><th class="num">Cost in dates</th><th class="num">Share</th><th class="num">Dishes using it</th><th>Status</th></tr></thead><tbody>${ing.rows.map(r => `<tr>
    <td>${esc(r.ingredient)}</td><td>${esc(r.kitchen)}</td><td>${r.unit}</td>
    <td class="num" data-v="${r.price == null ? '' : r.price}">${r.price == null ? '–' : money(r.price)}</td>
    <td class="num" data-v="${r.qtyUsed}">${qty(r)}</td>
    <td class="num" data-v="${r.cost == null ? '' : r.cost}">${r.cost == null ? '–' : money(r.cost)}</td>
    <td class="num" data-v="${r.share == null ? '' : r.share}">${pc(r.share)}</td>
    <td class="num" data-v="${r.dishes}">${cnt(r.dishes)}</td>
    <td${r.status === 'priced' ? '' : ' title="No purchase price for this name. It may be a prep item made in-house, or named differently on the card."'}>${r.status === 'priced' ? 'Priced' : 'No purchase price'}</td></tr>`).join('')}</tbody></table>`;
    }
  }
}
// Competitor menus: our dishes (sales under the filters) against the menus
// captured from delivery apps (public/competitors.js holds the rules).
let cpLoading = false;
function loadCompetitors() {
  if (S.competitors || cpLoading) return;
  cpLoading = true;
  fetch('/api/competitors', { cache: 'no-store' }).then(r => r.json())
    .then(j => { S.competitors = j && j.competitors ? j : FHCompetitors.empty(); })
    .catch(() => { S.competitors = FHCompetitors.empty(); })
    .finally(() => { cpLoading = false; if (S.page === 'competitors') render(); });
}
// Our dishes: units and the ex-VAT price per unit, shown VAT-inclusive for the comparison.
function competitorOurItems() {
  const { soldBase, revenueOf } = itemSalesBase();
  const m = new Map();
  soldBase.forEach(x => {
    const k = String(x.item || '').trim();
    if (!k) return;
    const r = m.get(k) || { item: k, units: 0, revenue: 0 };
    r.units += +x.qty || 0;
    r.revenue += revenueOf(x) || 0;
    m.set(k, r);
  });
  return [...m.values()].filter(r => r.units > 0)
    .map(r => ({ item: r.item, units: r.units, unitPrice: r.revenue / r.units * FHCompetitors.VAT }));
}
async function cpPost(body) {
  const res = await fetch('/api/competitors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.ok) throw new Error(j.error || `HTTP ${res.status}`);
  return j.doc;
}
function renderCompetitors() {
  loadCompetitors();
  const main = $('#cp-main'), hl = $('#cp-headline');
  if (!main) return;
  const doc = S.competitors;
  if (!doc) { if (hl) hl.textContent = 'Loading competitor menus…'; main.innerHTML = ''; kpis('kpi-competitors', []); return; }
  const names = Object.keys(doc.competitors || {});
  if (!names.length) {
    if (hl) hl.innerHTML = 'No competitor menu captured yet. Use <b>Update menu</b> to capture one from a delivery-app page you can see.';
    kpis('kpi-competitors', []);
    main.innerHTML = '<div class="row" style="gap:6px"><button class="btn-yellow" id="cpUpdate" style="padding:4px 12px;font-size:12px">Update menu</button></div>';
    $('#cpUpdate').onclick = openCompetitorModal;
    return;
  }
  if (!names.includes(S.cp)) S.cp = names[0];
  const cp = S.cp;
  const comp = doc.competitors[cp];
  const ours = competitorOurItems();
  const ourNames = ours.map(o => o.item);
  const matched = FHCompetitors.matchItems(doc, cp, ourNames);
  const prices = FHCompetitors.comparePrices(doc, cp, ours);
  const gap = prices.length ? prices.reduce((t, r) => t + r.gapPct, 0) / prices.length : null;
  const toConfirm = matched.filter(m => m.status === 'suggested').length;
  const g = FHCompetitors.gaps(doc, cp, ours);
  const pos = FHCompetitors.positioning(doc, ours);
  const cov = FHCompetitors.coverage(doc, ours);
  const capDate = comp.capturedAt ? new Date(comp.capturedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dubai' }) : '–';
  if (hl) hl.innerHTML = `<b>${esc(cp)}</b>${comp.platform ? ' on ' + esc(comp.platform) : ''}: ${comp.items.length} items, menu captured ${capDate}. ` +
    (prices.length
      ? `Across ${prices.length} confirmed matching dishes we are ${gap >= 0 ? pc(gap, 1) + ' dearer' : pc(-gap, 1) + ' cheaper'} (ex-VAT).`
      : 'No dish is confirmed as the same as one of ours yet, so no price gap is shown.') +
    (toConfirm ? ` ${toConfirm} suggested match${toConfirm > 1 ? 'es' : ''} to confirm.` : '');
  kpis('kpi-competitors', [
    ['Average Price Gap vs Competitor', gap == null ? '–' : (gap >= 0 ? '+' : '') + pc(gap, 1), false, null, false, FHMetrics.tip('Average Price Gap vs Competitor')],
    ['Dishes Priced Against Competitor', cnt(prices.length), false, null, false, FHMetrics.tip('Dishes Priced Against Competitor')],
    ['Matches to Confirm', cnt(toConfirm), false, null, false, FHMetrics.tip('Matches to Confirm')],
    ['Their Dishes We Lack', cnt(g.theirOnly.length), false, null, false, FHMetrics.tip('Their Dishes We Lack')],
    ['Our Top Sellers They Lack', cnt(g.weDoNot.length), false, null, false, FHMetrics.tip('Our Top Sellers They Lack')]
  ]);
  const chips = names.map(n => `<button class="btn-dark${n === cp ? ' on' : ''}" data-cp-act="pick" data-cp="${esc(n)}" style="padding:4px 10px;font-size:11px;margin:0 4px 4px 0">${esc(n)}</button>`).join('');
  const statusText = { confirmed: 'Same dish', suggested: 'Suggested', rejected: 'Not the same', none: 'No match' };
  const act = m => {
    const a = (act2, label) => `<button class="btn-dark" data-cp-act="${act2}" data-item="${esc(m.item)}" data-ours="${esc(m.ours || '')}" style="padding:2px 6px;font-size:10px">${label}</button>`;
    if (m.status === 'suggested') return a('same', 'Same dish') + ' ' + a('diff', 'Not the same');
    if (m.status === 'confirmed') return a('unlink', 'Unlink');
    return '';
  };
  const priceOf = new Map(prices.map(p => [p.item, p]));
  main.innerHTML = `
    <div class="row" style="gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:8px">${chips}
      <button class="btn-yellow" id="cpUpdate" style="padding:4px 12px;font-size:12px">Update menu</button></div>
    <div class="panel"><div class="ph">${esc(cp)} menu · matched to ours</div>
      <div class="tbl-wrap"><table class="fe-table"><thead><tr><th>Their dish</th><th>Their category</th><th class="num">Their price (incl. VAT)</th><th>Our dish</th><th class="num">Our price (incl. VAT)</th><th class="num">Gap</th><th>Match</th><th></th></tr></thead><tbody>
      ${matched.map(m => { const p = priceOf.get(m.item); const ourRow = ours.find(o => o.item === m.ours); return `<tr>
        <td>${esc(m.item)}</td><td>${esc(comp.items.find(i => i.item === m.item).category || '')}</td>
        <td class="num">${money(m.price)}</td>
        <td>${m.ours ? esc(m.ours) : '–'}</td>
        <td class="num">${ourRow ? money(ourRow.unitPrice) : '–'}</td>
        <td class="num${p && p.gapPct > 0 ? ' kv-neg' : ''}" data-v="${p ? p.gapPct : ''}">${p ? (p.gapPct >= 0 ? '+' : '') + pc(p.gapPct, 1) : '–'}</td>
        <td>${statusText[m.status]}</td><td>${act(m)}</td></tr>`; }).join('') || '<tr><td colspan="8" class="muted">No dishes in this menu.</td></tr>'}
      </tbody></table></div></div>
    <div class="panel"><div class="ph">Price positioning by category · average ex-VAT</div>
      <div class="tbl-wrap"><table class="fe-table"><thead><tr><th>Category</th><th class="num">Ours</th>${names.map(n => `<th class="num">${esc(n)}</th>`).join('')}<th>Our position</th></tr></thead><tbody>
      ${pos.map(r => `<tr><td>${esc(r.category)}</td><td class="num">${money(r.ourAvg)}</td>${names.map(n => { const x = r.rivals.find(v => v.who === n); return `<td class="num">${x ? money(x.avg) : '–'}</td>`; }).join('')}<td>${r.position === 'cheapest' ? 'Cheapest' : r.position === 'dearest' ? 'Dearest' : 'Middle'}</td></tr>`).join('') || `<tr><td colspan="${names.length + 3}" class="muted">Needs our sales and a competitor menu in the same categories.</td></tr>`}
      </tbody></table></div></div>
    <div class="panel"><div class="ph">Menu coverage · dishes per category</div>
      <div class="tbl-wrap"><table class="fe-table"><thead><tr><th>Category</th><th class="num">Ours</th>${names.map(n => `<th class="num">${esc(n)}</th>`).join('')}</tr></thead><tbody>
      ${cov.map(r => `<tr><td>${esc(r.category)}</td><td class="num">${cnt(r.us)}</td>${names.map(n => `<td class="num">${cnt(r.rivals[n] || 0)}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div></div>
    <div class="panel"><div class="ph">Gaps · ${esc(cp)}</div>
      <div class="tbl-wrap"><table class="fe-table"><thead><tr><th>Dishes ${esc(cp)} sells that we do not</th><th>Category</th><th class="num">Their price</th></tr></thead><tbody>
      ${g.theirOnly.map(x => `<tr><td>${esc(x.item)}</td><td>${esc(FHCompetitors.categoryOf(x.item))}</td><td class="num">${money(x.price)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">None: every dish they list has a match with ours.</td></tr>'}
      </tbody></table></div>
      <div class="tbl-wrap"><table class="fe-table"><thead><tr><th>Our top sellers ${esc(cp)} does not list</th><th>Category</th><th class="num">Units sold</th></tr></thead><tbody>
      ${g.weDoNot.map(x => `<tr><td>${esc(x.item)}</td><td>${esc(x.category)}</td><td class="num">${cnt(x.units)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">None in these dates.</td></tr>'}
      </tbody></table></div></div>`;
  $('#cpUpdate').onclick = openCompetitorModal;
}
// Clicks on the competitor page: pick a competitor, confirm or reject a match.
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-cp-act]');
  if (!b || S.page !== 'competitors') return;
  const act = b.dataset.cpAct;
  if (act === 'pick') { S.cp = b.dataset.cp; render(); return; }
  const cp = S.cp;
  // 'same' keeps the suggested dish; 'diff' and 'unlink' record that it is not ours.
  cpPost({ confirm: { competitor: cp, item: b.dataset.item, ours: act === 'same' ? b.dataset.ours : null } })
    .then(doc => { S.competitors = doc; render(); })
    .catch(err => alert('Could not save the match: ' + err.message));
});
function parseCompetitorPaste(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  if (t[0] === '{' || t[0] === '[') { const j = JSON.parse(t); return Array.isArray(j) ? { items: j } : j; }
  const items = t.split(/\r?\n/).map(l => l.split(',').map(c => c.trim())).filter(c => c.length >= 2)
    .map(c => ({ item: c[0], price: parseFloat(String(c[1]).replace(/[^\d.]/g, '')), category: c[2] || undefined }))
    .filter(r => r.item && isFinite(r.price));
  return { items };
}
function openCompetitorModal() {
  openKpiModal('Update competitor menu', 'Run the capture bookmarklet on a delivery-app menu page you can see, then paste the result here. Or paste lines like "Chicken Burger, 42, Burgers". Saving replaces that competitor\'s items; confirmed matches are kept.');
  const body = $('#kpiModalBody');
  body.innerHTML = `<div class="agg-form">
    <div>1. Drag <a class="agg-bm" id="cpBookmarklet" href="#" title="Drag me to your bookmarks bar">🍽 FoodHive competitor</a> to your bookmarks bar, open the competitor's menu page on the delivery app, click it, then paste the result below.</div>
    <div><label>Competitor <input id="cpName" placeholder="e.g. Shawarma Corner" style="width:200px"></label>
      <label style="margin-left:8px">Platform <input id="cpPlatform" placeholder="e.g. Talabat" style="width:120px"></label></div>
    <textarea id="cpPaste" style="width:100%;min-height:140px" placeholder='{"items":[{"item":"Chicken Burger","price":42,"category":"Burgers"}]}  or  Chicken Burger, 42, Burgers'></textarea>
    <div id="cpMsg" class="muted"></div>
    <div class="row" style="gap:6px"><button class="btn-yellow" id="cpSave" style="padding:4px 14px;font-size:12px">Save competitor menu</button></div>
  </div>`;
  fetch('competitor-capture.js', { cache: 'no-store' }).then(r => r.text()).then(src => { const a = $('#cpBookmarklet'); if (a) a.href = 'javascript:' + encodeURIComponent(src.replace(/\/\*[\s\S]*?\*\//g, '').trim()); }).catch(() => {});
  $('#cpBookmarklet').onclick = e => e.preventDefault();
  $('#cpSave').onclick = async () => {
    const msg = $('#cpMsg');
    try {
      const p = parseCompetitorPaste($('#cpPaste').value);
      const name = ($('#cpName').value || (p && p.competitor) || '').trim();
      if (!name) throw new Error('Type the competitor name.');
      if (!p || !p.items || !p.items.length) throw new Error('Nothing to read. Paste the capture or lines like "Item, price, category".');
      const payload = { competitor: name, platform: ($('#cpPlatform').value || p.platform || '').trim(), capturedAt: Date.now(), items: p.items };
      const err = FHCompetitors.validate(payload);
      if (err) throw new Error(err);
      S.competitors = await cpPost(payload);
      S.cp = name;
      $('#kpiModal').hidden = true;
      render();
    } catch (e) { msg.textContent = e.message; msg.style.color = '#b00020'; }
  };
}

const RENDER = { competitors: renderCompetitors, itemcost: renderItemCost, hr: renderHr, hrdocs: renderHrDocs, hrattend: renderHrAttend, hrdeck: renderHrDeck, sources: renderSources, sales: renderSales, cancel: renderCancel, prep: renderPrep, ratings: renderRatings, items: renderItemsPage, delayed: renderDelayed, commission: renderCommission, ebitda: renderEbitda, targets: renderTargets, finance: renderFinance, expenses: renderExpenses, procpos: renderProcPos, payables: renderPayablesPage, inventory: renderInventoryPage, acctsales: renderAcctSales, procsales: renderProcSales, export: renderExport, exec: renderExec, weekly: renderWeekly, pnlreport: renderPnlReport, defs: renderDefs };
// Public names in the address bar (#pnl) for pages whose internal id kept
// its old name; old links (#ebitda) still open them.
const HASH_OF = { ebitda: 'pnl', acctsales: 'cash', procsales: 'purchasing' };
// Retired pages: Accounting became Finance Overview + Cash & Receivables (Dec 2026).
const PAGE_OF_HASH = Object.assign({ accounting: 'finance', comparison: 'sales' }, Object.fromEntries(Object.entries(HASH_OF).map(([p, h]) => [h, p])));
const pageOfHash = h => PAGE_OF_HASH[h] || h;
function render() { if (pinLocked(S.page)) { renderPinGate(); return; } ensureLineItems(); RENDER[S.page](); }

function show(page) {
  S.page = page;
  // A drill-down belongs to the page it was opened on (Back or a hash link
  // used to leave it over the next page).
  if ($('#kpiModal')) $('#kpiModal').hidden = true;
  destroyAllCharts();
  try { const h = HASH_OF[page] || page; if (location.hash.slice(1) !== h) location.hash = h; } catch (_) {}
  const gate = pinLocked(page);
  $$('.page').forEach(p => p.classList.toggle('on', p.id === (gate ? 'page-pinlock' : 'page-' + page)));
  $$('#nav a').forEach(a => a.classList.toggle('on', a.dataset.page === page));
  pinUi();
  if (page === 'prep' && $('#rangeCol') && !$('#rangeCol').children.length) initRanges();
  buildFilters();
  // Finance pages open on their latest month; other pages get back the
  // range those pages replaced (feAutoRange / feRestoreRange).
  if (S.orders.length) { const r = feAutoRange(page); if (r) setDates(...r); else feRestoreRange(page); }
  buildToggles();
  requestAnimationFrame(render);
}
$$('#nav a[data-page]').forEach(a => { if (PIN_PAGES.has(a.dataset.page)) a.classList.add('pin-page'); a.onclick = () => show(a.dataset.page); });
{ const nl = $('#navLock'); if (nl) nl.onclick = e => { e.preventDefault(); pinLock(); }; }
window.addEventListener('hashchange', () => {
  const p = pageOfHash(location.hash.slice(1));
  if (RENDER[p] && p !== S.page) show(p);
});
$('#srchBrand').oninput = () => fillList('#lstBrand', '#srchBrand', uniq(S.orders.map(o => o.brand)).sort(), S.selBrands);
$('#srchLoc').oninput = () => fillList('#lstLoc', '#srchLoc', uniq(S.orders.map(o => o.location)).sort(), S.selLocs);

function setDates(from, to) {
  S.f.from = from; S.f.to = to;
  // Does NOT touch S.loadedRange -- that tracks what's actually been
  // fetched into S.orders (set by setData()/loadLive() below), which is a
  // separate concept from "what the user is currently filtering the view
  // to". Conflating the two here used to mean picking any narrower range
  // (e.g. "Month") silently shrank what the app believed was cached, so a
  // later "All" click would only reflect that narrow window instead of the
  // full history already sitting in memory.
  const targetId = S.page === 'prep' ? 'filters-prep' : 'filters-' + S.page;
  const root = $('#' + targetId) || document;
  const a = $('#fFrom', root) || $('#fFrom'), b = $('#fTo', root) || $('#fTo');
  if (a && b) { a.value = from; b.value = to; }
  initDateSlider();
}
function fullRange() {
  const ts = S.orders.map(o => o.receivedAt).concat(S.items.map(i => i.at));
  if (!ts.length) return ['', ''];
  return [dkey(minOf(ts)), dkey(maxOf(ts))];
}

// Sidebar Buttons
function resetFilters() {
  Object.keys(S.f).forEach(k => {
    if (k === 'ratingFilter') S.f[k] = 'all';
    else if (k === 'onlyDelayed') S.f[k] = false;
    else if (!['from', 'to'].includes(k)) S.f[k] = 'All';
  });
}

$('#btnAll').onclick = () => {
  resetFilters();
  S.selBrands.clear(); S.selLocs.clear();
  setDates(...fullRange());
  initRanges();
  buildFilters();
  render();
};
$('#btnPrev').onclick = () => {
  const [, hi] = fullRange();
  if (hi) {
    const k = addDays(hi, -1);
    setDates(k, k);
    render();
  }
};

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
  liFetch = fetch(`/api/order-items?from=${from}&to=${to}`).then(r => r.json()).then(j => {
    S.lineItems = alignLineBrands(mergeLineItemsByDay(S.lineItems, j));
    if (!S.liFrom || from < S.liFrom) S.liFrom = from;
    log(`Loaded ${j.count} item lines (${from} → ${to}).`);
    render();
  }).catch(e => log('✗ Item sales history: ' + e.message)).finally(() => { liFetch = null; });
}

// GrubCENTER line items sync in their own function call (api/sync-line-items),
// started in the background on load and refresh; the server runs it at most
// every 10 minutes. Nothing waits on it.
function kickLineItemSync() { fetch('/api/sync-line-items').catch(() => {}); }

async function loadLive(from, to) {
  log('Contacting GrubCENTER…');
  try {
    const q = from && to ? `?from=${from}&to=${to}` : '';
    kickLineItemSync();
    const [ordRes, availRes, oiRes] = await Promise.all([
      fetch('/api/orders' + q),
      fetch('/api/availability' + q),
      fetch('/api/order-items' + q)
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
      setData(mergedOrders, mergedItems, mergedLineItems, 'live', `● Live · GrubCENTER (${mergedOrders.length})`);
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
  const s = String(v);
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
    const isNumericCol = rows.length > 0 && typeof rows[0][h] === 'number';
    if (!isNumericCol) { ws[addr] = { t: 's', v: '', s: XLS_TOTAL_STYLE }; return; }
    const col = XLSX.utils.encode_col(c);
    ws[addr] = { t: 'n', f: `SUM(${col}2:${col}${rows.length + 1})`, s: XLS_TOTAL_STYLE, ...(moneySet.has(h) ? { z: XLS_MONEY_FMT } : {}) };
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
  const pct = r => ({ t: 'n', f: `B${r + 1}/$B$${NET_R + 1}`, z: XLS_PCT_FMT });
  pl.rows.forEach((x, i) => {
    const r = 2 + i;
    const st = x.kind === 'total' ? XLS_TOTAL_STYLE : x.kind === 'sub' || x.k === 'net' ? XLS_SUBTOTAL_STYLE : undefined;
    set(r, 0, { t: 's', v: x.label, s: st });
    set(r, 1, st ? { ...money(x.amount), s: st } : money(x.amount));
    set(r, 2, st ? { ...pct(r), s: st } : pct(r));
  });
  const last = 2 + pl.rows.length + 1;
  set(last, 0, { t: 's', v: 'Prime cost (food, packaging and labour)' }); set(last, 1, money(pl.primeCost)); set(last, 2, pct(last));
  ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: last, c: 2 } });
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
  const pl = computeExportPL();
  $('#expPLSummary').textContent = pl ? `Net Sales ${money(pl.net)} · EBITDA ${money(pl.eb)} in range` : 'No data for range';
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
    else if (c === '"') q = true;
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
$('#mDemo').onclick = () => { loadDemo(); log('Demo data loaded.'); };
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
    const before = await fetch('/api/status').then(r => r.json()).then(j => j.lastSync || 0).catch(() => 0);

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
    const res = await fetch('/api/refresh' + qs).then(r => r.json());
    // Jaddaf's result is final when /api/refresh answers; Motor City's
    // GrubCENTER pull keeps running and is polled below.
    const jd = atlasSyncText(res.atlas);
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

    const st = await fetch('/api/status').then(r => r.json()).catch(() => null);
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
function atlasSyncText(a) {
  if (!a) return { ok: false, text: 'Jaddaf: no answer from the UrbanPiper sync' };
  if (a.ok && a.via === 'webhook') {
    const at = a.lastWebhookAt ? new Date(a.lastWebhookAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null;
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
async function syncAccountingNow() {
  if (acctSyncPolling) return;
  const btn = $('#btnAcctSync'), msg = $('#acctSyncMsg');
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
        if (S.page === 'finance' || S.page === 'acctsales') render();
        done('✓ Synced', 'ok');
        return;
      }
      setTimeout(poll, 2500);
    })();
  } catch (e) {
    done('✗ ' + e.message, 'err');
  }
}
if ($('#btnAcctSync')) $('#btnAcctSync').onclick = syncAccountingNow;
$('#mClose').onclick = () => { $('#modal').hidden = true; };
if ($('#kpiModalClose')) $('#kpiModalClose').onclick = () => { $('#kpiModal').hidden = true; };
if ($('#kpiModalClose2')) $('#kpiModalClose2').onclick = () => { $('#kpiModal').hidden = true; };
if ($('#kpiModal')) {
  $('#kpiModal').onclick = e => {
    if (e.target === $('#kpiModal')) $('#kpiModal').hidden = true;
  };
}
if ($('#expOrdersCsv')) wireExportButtons();

async function loadCached() {
  log('Loading FoodHive decrypted exports…');
  try {
    const r = await fetch('/api/cached-exports');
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

// ---------------- demo data (FoodHive fallback) ----------------
function loadDemo() {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = (a, w) => { if (!w) return a[Math.floor(rnd() * a.length)]; let t = rnd() * w.reduce((x, y) => x + y, 0); for (let i = 0; i < a.length; i++) { t -= w[i]; if (t <= 0) return a[i]; } return a[a.length - 1]; };
  const brands = [['Manakeesh Corner Dine In', 'Arabic', 4], ['The Burger Company', 'Burger', 2], ['The Pasta Company', 'Pasta', 2], ['Alfredo Pasta', 'Pasta', 1.5], ['Firebox Pizza', 'Pizza', 1], ['Rukn Al Manakeesh', 'Arabic', 1], ['Dukkan Al-Mankoush', 'Arabic', .8], ['Simply Burgers', 'Burger', .8]];
  const locs = ['Motor City'];
  const lw = [1];
  const chans = ['Deliveroo', 'Careem', 'Take Away', 'Talabat', 'Noon', 'Pickup', 'Keeta 2.0', 'Dine-in'], cw = [10, 6, 5, 3, 2, 0.8, 0.5, 0.1];
  const reasons = ['Item Out of Stock', 'Kitchen Busy / Long Prep Time', 'Customer Changed Mind', 'Aggregator Rider Unavailable'];
  const hw = [1, .7, .5, .3, .3, .5, 1, 1.5, 2, 2.5, 3, 4, 5.5, 5, 3.5, 3, 3.2, 3.6, 4.2, 5, 5.5, 4.5, 3.5, 2];
  const bq = Object.fromEntries(brands.map(b => [b[0], rnd() * 1.2 - 0.9]));
  const orders = []; const now = new Date(); now.setHours(0, 0, 0, 0);
  const N = 2600;
  for (let i = 0; i < N; i++) {
    const [brand, cuisine] = pick(brands, brands.map(b => b[2]));
    const loc = pick(locs, lw); const day = Math.floor(rnd() * 60);
    const h = pick([...Array(24).keys()], hw);
    const t0 = new Date(now); t0.setDate(t0.getDate() - day); t0.setHours(h, Math.floor(rnd() * 60), Math.floor(rnd() * 60)); if (t0 > Date.now()) continue;
    const channel = pick(chans, cw); const gross = 25 + Math.exp(rnd() * 2.2) * 8; const dr = rnd() < .45 ? 0.1 + rnd() * .4 : 0; const disc = gross * dr;
    const cancelled = rnd() < .056; const accepted = t0.getTime() + (30 + rnd() * 150) * 1000; const m = 60000;
    const brandSlow = 1 + (bq[brand] < -.5 ? .5 : 0);
    const started = accepted + (0.2 + rnd() * 2) * m * brandSlow, prepared = started + (6 + rnd() * 16) * m * brandSlow, std = prepared + (0.3 + rnd() * 3) * m;
    const disp = std + (0.3 + rnd() * 2.5) * m, deliv = disp + (8 + rnd() * 18) * m;
    const r = rnd(); const base5 = 4.6 + bq[brand] + (rnd() - .5) * 1.4;
    orders.push({
      id: 'D' + (100000 + i), receivedAt: t0.getTime(), acceptedAt: accepted, startedAt: cancelled ? null : started, preparedAt: cancelled ? null : prepared, stdAt: cancelled ? null : std, dispatchedAt: cancelled ? null : disp, deliveredAt: cancelled ? null : deliv,
      brand, cuisine, location: loc, channel, payment: pick(['Online', 'Prepaid'], [6, 4]), partner: channel,
      netSales: +(gross - disc).toFixed(2), receiptTotal: +gross.toFixed(2), discount: +disc.toFixed(2), cancelled, postCancelled: cancelled && rnd() < .5, reason: cancelled ? pick(reasons) : '',
      rating: !cancelled && r < .55 ? Math.max(1, Math.min(5, Math.round(base5))) : null, estPrep: pick([12, 15, 18, 20], [1, 3, 3, 1])
    });
  }
  const itemNames = { Arabic: ['Zaatar Manakish', 'Cheese Manakish', 'Meat Fatayer'], Pasta: ['Alfredo Pasta', 'Arrabiata'], Burger: ['Classic Burger', 'Crispy Chicken'], Pizza: ['Margherita Pizza', 'Pepperoni'] };
  const items = [];
  for (let i = 0; i < 87; i++) {
    const [brand, cuisine] = pick(brands, brands.map(b => b[2])); const t = new Date(now); t.setDate(t.getDate() - Math.floor(rnd() * 30)); t.setHours(Math.floor(rnd() * 24));
    items.push({ item: pick(itemNames[cuisine] || ['Special Combo']), brand, cuisine, location: 'Motor City', type: 'Menu Item', source: pick(['Master GrubKDS', 'Master'], [8, 2]), at: t.getTime() });
  }
  const lineItems = [];
  orders.forEach(o => {
    if (o.cancelled) return;
    const names = itemNames[o.cuisine] || ['Special Combo'];
    const lineCount = pick([1, 2], [3, 1]);
    for (let n = 0; n < lineCount; n++) {
      const qty = pick([1, 1, 1, 2], null);
      lineItems.push({
        orderId: o.id, item: pick(names), itemId: '', modifier: '', modifierId: '', type: 'Menu Item',
        qty, unitPrice: o.receiptTotal / lineCount, lineTotal: (o.netSales / lineCount) * qty, discount: o.discount / lineCount,
        brand: o.brand, location: o.location, channel: o.channel, at: o.receivedAt
      });
    }
  });
  setData(orders, items, lineItems, 'demo', '◌ Demo data (not live)');
  setDates(...fullRange()); render();
}

// ---------------- live data refresh ----------------
// lastSync of the dataset currently in S.orders. Used to tell a real update
// from a no-op poll, and as the completion signal for background syncs.
let lastOrdersSync = 0;
let backgroundWaitActive = false;

async function fetchOrdersAndRender(opts = {}) {
  const { initial = false, force = false } = opts;
  kickLineItemSync();
  const [ordRes, availRes, oiRes] = await Promise.all([
    fetch('/api/orders'),
    fetch('/api/availability'),
    fetch('/api/order-items')
  ]);
  if (!ordRes.ok) throw new Error('orders HTTP ' + ordRes.status);
  const ordData = await ordRes.json();
  if (!ordData || !Array.isArray(ordData.orders) || !ordData.orders.length) return null;

  let items = S.items;
  try { const j = await availRes.json(); if (Array.isArray(j.items) && j.items.length) items = j.items; if (j.current) S.itemsNow = j.current; } catch (_) {}
  let lineItems = S.lineItems;
  try { lineItems = mergeLineItemsByDay(S.lineItems, await oiRes.json()); } catch (_) {}

  // Detect an "All"/"Today" view BEFORE swapping the dataset, so a refresh
  // that lands after midnight can move those ranges forward. Without this,
  // a dashboard left open overnight keeps S.f.to pinned to yesterday and
  // newly synced orders look like they never arrived.
  const oldRange = fullRange();
  const wasAll = !!(oldRange[0] && S.f.from === oldRange[0] && S.f.to === oldRange[1]);
  const wasToday = !!(oldRange[1] && S.f.from === oldRange[1] && S.f.to === oldRange[1]);

  const changed = force || initial || ordData.lastSync !== lastOrdersSync || ordData.orders.length !== S.orders.length;
  if (changed) {
    setData(ordData.orders, items, lineItems, 'live', `● Live · GrubCENTER (${ordData.orders.length})`, { preserveFilters: !initial });
    if (initial) {
      setDates(...getDefaultPeriod());
    } else if (wasAll || wasToday) {
      const nr = fullRange();
      if (nr[1] && nr[1] !== oldRange[1]) {
        setDates(...(wasAll ? nr : [nr[1], nr[1]]));
        buildFilters();
        render();
      }
    }
  }
  if (ordData.lastSync != null) {
    lastOrdersSync = ordData.lastSync;
    updateLastSyncIndicator(ordData.lastSync);
  }
  return ordData;
}

// A stale /api/orders response starts a sync in the background (waitUntil on
// Vercel, fire-and-forget locally) but still returns the OLD cache. Poll
// /api/status until lastSync moves past what we rendered, then repaint
// automatically -- otherwise the page keeps showing the previous totals
// until the user manually reloads. Vercel's /api/status does not expose a
// `syncing` flag, so lastSync advancing is the only reliable completion
// signal. Also used by the Sync Now button via syncNow().
async function pollForSync(since, opts = {}) {
  const deadline = Date.now() + (opts.timeoutMs || 4 * 60 * 1000);
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, opts.intervalMs || 5000));
    // The background/boot poll can stop when the tab is hidden; a manual
    // Sync Now must keep waiting even if the user switches tabs.
    if (!opts.allowHidden && document.visibilityState === 'hidden') return false;
    const st = await fetch('/api/status').then(r => r.json()).catch(() => null);
    if (st && st.lastSync > since) {
      try { await fetchOrdersAndRender({ force: true }); } catch (_) {}
      return true;
    }
  }
  return false;
}

async function waitForBackgroundSync(since, opts = {}) {
  if (backgroundWaitActive) return false;
  backgroundWaitActive = true;
  try {
    const done = await pollForSync(since, opts);
    // Repaint source health now, not on its next 60 s poll, so the
    // GrubCENTER card leaves "Stale" as soon as the fresh data is in.
    if (done) refreshSources();
    return done;
  }
  finally { backgroundWaitActive = false; }
}

// ---------------- instant parallel boot ----------------
(async function boot() {
  const initialPage = RENDER[pageOfHash(location.hash.slice(1))] ? pageOfHash(location.hash.slice(1)) : 'sales';

  // 1. Immediately fetch pre-warmed FoodHive master orders in parallel (<15ms)
  let first = null;
  try {
    first = await fetchOrdersAndRender({ initial: true });
  } catch (err) {
    console.warn('Fast boot error:', err);
  }

  // Fallback if needed
  if (!S.orders.length) {
    try { await loadCached(); } catch (_) { loadDemo(); }
  }
  show(initialPage);

  // 2. Accounting KPIs (Zoho Books) — independent of the orders fetch above, non-blocking
  const refreshAccounting = () => pinFetch('/api/accounting').then(r => r.json()).then(z => {
    if (!S.zoho || !z || S.zoho.lastSync !== z.lastSync) FE.ver++; // Zoho expenses feed cached statements
    S.zoho = z;
    if (FE_PAGES.includes(S.page)) render();
  }).catch(() => {});
  refreshAccounting();
  setInterval(refreshAccounting, 10 * 60 * 1000);

  // 2b. If the cache was stale on load, follow the background sync that the
  // orders request just kicked off and repaint when it lands.
  if (first && first.stale && first.lastSync != null) waitForBackgroundSync(first.lastSync);

  // 2c. Check live status non-blockingly in the background
  fetch('/api/status').then(r => r.json()).then(st => {
    if (st && st.connected) {
      const badge = $('#srcBadge');
      if (badge) {
        badge.textContent = `● Live · GrubCENTER (${S.orders.length})`;
        badge.className = 'src-badge live';
      }
      if (st.lastSync) updateLastSyncIndicator(st.lastSync);
    }
  }).catch(() => {});

  // 3. Client auto-refresh every 2 minutes. The server only does the real
  // GrubCENTER pull every 10 minutes, so most polls are cheap and simply
  // return the current cache; when the cache IS stale the response triggers
  // a background sync and the follow-up poll above paints its result.
  setInterval(async () => {
    if (document.visibilityState === 'hidden') return;
    try {
      const ordData = await fetchOrdersAndRender();
      if (ordData && ordData.stale && ordData.lastSync != null) waitForBackgroundSync(ordData.lastSync);
    } catch (_) {}
    // Finance pages: refetch only the months that changed (feRefresh).
    feRefresh().catch(() => {});
  }, 2 * 60 * 1000);
  // Record the finance change stamps once the page has its data.
  setTimeout(() => { feRefresh().catch(() => {}); }, 15 * 1000);

  // 4. Live view: every 10 s pull today's orders straight from GrubCENTER via
  // /api/live (shared and cached server-side for 10 s, never written to
  // storage) and merge them in. Fields the live feed lacks, such as prep
  // timings from the full sync, are kept. Repaints only when something
  // actually changed, so an idle dashboard does not redraw its charts.
  // Compared against the current S.orders every time (not the previous live
  // response): the 2-minute refresh can swap in an older stored copy, and
  // the next live poll must restore today's newer orders.
  let liveBusy = false;
  setInterval(async () => {
    if (liveBusy || document.visibilityState === 'hidden' || S.source !== 'live') return;
    liveBusy = true;
    try {
      const d = await fetch('/api/live').then(r => r.json());
      if (!d || !d.ok || !Array.isArray(d.orders) || !d.orders.length) return;
      const byId = new Map(S.orders.map(o => [String(o.id), o]));
      let changed = false;
      for (const o of d.orders) {
        const id = String(o.id), prev = byId.get(id);
        if (!prev) { byId.set(id, o); changed = true; continue; }
        const next = { ...prev };
        for (const k in o) if (o[k] != null && o[k] !== '') next[k] = o[k];
        if (next.netSales !== prev.netSales || next.cancelled !== prev.cancelled || next.reason !== prev.reason) changed = true;
        byId.set(id, next);
      }
      if (!changed) return;
      const orders = [...byId.values()];
      setData(orders, null, null, 'live', `● Live · GrubCENTER (${orders.length})`, { preserveFilters: true });
    } catch (_) {
    } finally { liveBusy = false; }
  }, 10000);

  window.S = S;
  window.show = show;
  window.render = render;
  window.charts = charts;
  window.timeRangeForGrain = timeRangeForGrain;
  window.syncFilterUI = syncFilterUI;
  window.FoodHive = { S, show, render, setData, base, syncFilterUI, charts, syncNow };
})();

// "Last synced Xm ago", independent of any particular data fetch so it
// stays accurate even between page interactions. Makes the inherent lag
// between a 10-minute sync cycle and GrubCENTER's own live totals visible
// instead of silently looking like a data mismatch -- the gap is expected
// and self-corrects every sync, but only if the user can see it's there.
function updateLastSyncIndicator(lastSync) {
  const el = $('#lastSyncAgo');
  if (!el) return;
  if (!lastSync) { el.textContent = 'Not synced yet'; el.classList.add('stale'); return; }
  const mins = Math.max(0, Math.round((Date.now() - lastSync) / 60000));
  el.textContent = mins < 1 ? 'Synced just now' : `Synced ${mins}m ago`;
  el.classList.toggle('stale', mins >= 10);
}
async function tickLastSync() {
  try { const st = await fetch('/api/status').then(r => r.json()); updateLastSyncIndicator(st.lastSync); } catch (_) {}
}
tickLastSync();
setInterval(tickLastSync, 20000);
})();
