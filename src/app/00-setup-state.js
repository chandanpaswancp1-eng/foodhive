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
// Date getters here would bucket every chart by whatever time zone the
// *viewer's browser* happens to be set to, not Dubai's -- two people
// looking at the same dashboard from different time zones would see
// different day/hour groupings. Shifting by the fixed Dubai offset and
// reading back with the UTC getters makes this viewer-time zone-independent.
const DUBAI_OFFSET_MS = 4 * 3600 * 1000;
const dubaiDate = t => new Date(new Date(t).getTime() + DUBAI_OFFSET_MS);
const dkey = t => { const d = dubaiDate(t); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
const dubaiHour = t => dubaiDate(t).getUTCHours();
// Calendar-day arithmetic on 'YYYY-MM-DD' keys, done in UTC so the result never
// depends on the viewer's time zone (local-midnight Date math shifted a day back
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
const money = n => { if (!isNum(n)) return '–'; n = +n; const a = Math.abs(n); const body = a >= 1e6 ? (a / 1e6).toFixed(2) + 'M' : a >= 1e3 ? (a / 1e3).toFixed(2) + 'K' : a.toFixed(2); return (n < 0 && +body.replace(/[MK]$/, '') !== 0 ? '-' : '') + body; };
// Counts: 8,964 (thousands separator up to 9,999), then 12.5K, 1.20M.
// One number format for every figure: AED amounts and counts read the same on each page.
const LOCALE = 'en-US';
// A missing count shows "–" like money() and pc(), never NaN.
const cnt = n => !isFinite(n) || n === null ? '–' : n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e4 ? (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K' : Math.round(n).toLocaleString(LOCALE);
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
    cmpChannelSort: { key: 'wowPct', dir: 'desc' }, cmpBrandSort: { key: 'pct', dir: 'desc' }, cmpBrandSearch: '', cmpMetric: 'sales',
    cmpDateSort: { key: 'pct', dir: 'desc' }, cmpDateA: '', cmpDateB: '', cmpDateDim: 'channel', cmpDateInited: false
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
  bodyFont: { size: 12 },
  borderColor: '#555',
  borderWidth: 1,
  padding: 8,
  cornerRadius: 3,
  displayColors: true,
  boxWidth: 8,
  boxHeight: 8
};

