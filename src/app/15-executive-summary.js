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
// dropDay: the part-day left out of the daily average (today while it trades,
// or last month's day cut at the current time of day).
function exFig(all, perOrderCost, dropDay = dkey(Date.now())) {
  const O = all.filter(o => !o.cancelled);
  const C = all.filter(o => o.cancelled && !isDupCancel(o));
  const rateBase = all.length - all.filter(isDupCancel).length;
  const net = sum(O, o => o.netSales), gross = sum(O, o => o.receiptTotal), disc = sum(O, o => o.discount);
  // Per-order platform cost (Platform Costs' Net after Per-order Costs): invoices,
  // bank settlements, contracts and card fees, for every subset the deck shows.
  const comm = perOrderCost != null ? perOrderCost : (all.length ? platformCosts(all, null, null, {}).perOrder : 0);
  const dayKeys = new Set(O.map(oDay)); // a day counts when it had an order that was not cancelled (as the Sales tile)
  // Whole days only, as Avg Orders / Day: today is left out while it is still trading.
  const partialToday = !!dropDay && dayKeys.size > 1 && dayKeys.has(dropDay);
  if (partialToday) dayKeys.delete(dropDay);
  const wholeNet = partialToday ? sum(O.filter(o => oDay(o) !== dropDay), o => o.netSales) : net;
  const days = dayKeys.size;
  const timed = [];
  O.forEach(o => { const p = prepOf(o); if (p != null) timed.push({ o, p, d: p - (o.estPrep != null ? o.estPrep : EST_DEFAULT) }); });
  const late = timed.filter(x => x.d > DELAY_LIMIT);
  const deliv = O.map(o => mins(o.acceptedAt || o.receivedAt, o.deliveredAt)).filter(v => v != null);
  const rated = O.map(orderRating).filter(v => v != null);
  return {
    all, O, C, timed, late, net, gross, disc, comm, orders: O.length, days,
    aov: O.length ? net / O.length : null,
    daily: days ? wholeNet / days : null,
    discPct: gross ? disc / gross : null,
    commPct: net ? comm / net : null,
    afterComm: net - comm,
    cancels: C.length, cancelRate: rateBase ? C.length / rateBase : null,
    cancelAmt: sum(C, FHKpi.paidOf),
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
  // A partial live month is compared with the same elapsed time of the last
  // month (as the Sales page does), not with that whole day, or every
  // month-on-month figure is biased down by up to a day of sales.
  const cutMs = partial && cur[1] === dkey(Date.now()) && cur[1].slice(8) === prev[1].slice(8) ? Date.parse(prev[1] + 'T00:00:00Z') - DUBAI_OFFSET_MS + ((Date.now() + DUBAI_OFFSET_MS) % 86400000) : null;
  const curAll = scope(cur), prevAll = noCompare ? [] : scope(prev).filter(o => cutMs == null || oDay(o) < prev[1] || o.receivedAt <= cutMs);
  return {
    M, P, loc, latest, months, cur, prev, partial, trend, noCompare, firstDay, cutDay: cutMs != null ? prev[1] : '',
    c: exFig(curAll, platformCosts(curAll, cur[0], cur[1], {}).perOrder),
    p: exFig(prevAll, noCompare ? undefined : platformCosts(prevAll, prev[0], prev[1], {}).perOrder, cutMs != null ? prev[1] : ''),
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
const exSent = (name, c, p, fmt, X) => `${name} ${exVerb(c, X.noCompare ? null : p)} <b>${fmt(c)}</b>${exFrom(c, p, fmt, X)}`;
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
  const cat = { grid: { display: false }, ticks: { font: { size: 12 }, color: '#333', autoSkip: false, callback: function (v) { const l = this.getLabelForValue(v); return Array.isArray(l) ? l : trunc(l, horizontal ? 22 : 14); } } };
  const val = { display: false, beginAtZero: true, grace: horizontal ? '28%' : '18%' };
  mk(id, {
    type, data: { labels, datasets: ds },
    options: baseOpts({
      devicePixelRatio: 2,
      indexAxis: horizontal ? 'y' : 'x',
      layout: { padding: { top: type === 'line' ? 26 : 16, right: horizontal ? 40 : 14, left: 4 } },
      plugins: {
        legend: { display: datasets.length > 1, position: 'top', align: 'end', labels: { boxWidth: 9, boxHeight: 9, font: { size: 12 } } },
        tooltip: { ...pbiTooltip, callbacks: { label: c => ` ${c.dataset.label}: ${fmt(c.raw)}` } },
        datalabels: { display: ctx => (ctx.dataset.data[ctx.dataIndex] == null ? false : 'auto'), anchor: 'end', align: horizontal ? 'end' : 'top', offset: 2, font: { size: 12.5, weight: '700' }, color: K, formatter: v => fmt(v), clamp: true }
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
  // Whole days only, as the other daily averages: today's part-day is left out
  // (orders and day) while another day is in range, and cancelled orders are not counted.
  const exToday = dkey(Date.now()), exDays = new Set(c.O.map(oDay));
  const exPartial = exDays.size > 1 && exDays.has(exToday);
  const exWhole = o => !(exPartial && oDay(o) === exToday);
  const dowRows = DOW.map(d => { const rows = c.O.filter(o => exWhole(o) && dowOf(o.receivedAt) === d); const n = new Set(rows.map(oDay)).size; return { d, v: n ? sum(rows, o => o.netSales) / n : null }; });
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
  if (dear && dear.f.commPct > 0.2) focus.push(exB('Protect Margin', `${esc(aggChName(dear.k))} costs ${pc(dear.f.commPct, 1)} of its net sales in platform charges (commission, fees and promotions); steer repeat customers to cheaper channels.`));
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
  hi.push(exB('Value Lost', `cancelled orders were worth ${aed(c.cancelAmt)} paid${p.cancelAmt ? ` vs ${aed(p.cancelAmt)}` : ''}.`));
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
    body: `<div class="ex-tablewrap"><table class="ex-table"><thead><tr><th scope="col" class="ex-tl">Channel</th><th scope="col">Net Sales</th><th scope="col">Share</th><th scope="col">vs ${esc(X.pShort)}</th><th scope="col">Net after Comm.</th><th scope="col">Orders</th><th scope="col">AOV</th><th scope="col">Cancel %</th><th scope="col">Delayed</th><th scope="col">Avg Prep</th><th scope="col">Discount</th><th scope="col">Commission</th></tr></thead><tbody>${rows}${tot}</tbody></table></div>
      <div class="ex-notes">${notes.map(n => `<div>${n}</div>`).join('')}</div>
      <div class="ex-fine">Commission is each channel's platform cost as on Platform Costs: tax invoices and bank settlements where they cover the month, else the contract; card fees on own channels. Discount is a share of gross; cancel rate leaves out duplicated orders.</div>`,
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
    body: `<div class="ex-brands"><div class="ex-tablewrap"><table class="ex-table"><thead><tr><th scope="col">#</th><th scope="col" class="ex-tl">Brand</th><th scope="col">Net Sales</th><th scope="col">vs ${esc(X.pShort)}</th><th scope="col">Orders</th><th scope="col">AOV</th><th scope="col">Cancel %</th><th scope="col">Delayed</th><th scope="col">Avg Prep</th></tr></thead><tbody>${rows}</tbody></table></div>
      <div class="ex-side">${list('Biggest Gains', gain, 'up')}${list('Biggest Drops', drop, 'down')}
      <div class="ex-mv"><div class="ex-hf-h">Concentration</div><p>The top 3 brands make ${pc(share3, 0)} of net sales; ${br.length} brands sold this month.</p></div></div></div>`,
    focus: drop[0] ? [exB(`Recover ${drop[0].k}`, `down ${aed(-drop[0].d)} on ${esc(X.pShort)}; check availability, ratings and promotions.`)] : []
  };
}

function exKitchens(X) {
  if (X.loc !== 'All') return null;
  // A kitchen whose first order day falls inside last month after the 1st
  // (Jaddaf from 10 Nov 2026) has no full month to compare against.
  const firstOf = k => S.orders.reduce((m, o) => { if (o.location !== k) return m; const d = oDay(o); return !m || d < m ? d : m; }, '');
  const late = k => { const d = firstOf(k); return d.slice(0, 7) >= X.P && d > X.P + '-01'; };
  const kc = KITCHENS.map(k => ({ k, c: exFig(X.c.all.filter(o => o.location === k)), p: late(k) ? exFig([]) : exFig(X.p.all.filter(o => o.location === k), undefined, X.cutDay) }));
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
    body: `<div class="ex-kit"><div class="ex-tablewrap"><table class="ex-table"><thead><tr><th scope="col" class="ex-tl">${esc(shortMonth(X.M))}</th>${kc.map(x => `<th scope="col">${x.k}</th><th scope="col">vs ${esc(X.pShort)}</th>`).join('')}</tr></thead><tbody>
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
          <table class="ex-table ex-compact"><thead><tr><th scope="col" class="ex-tl">Brand</th><th scope="col" class="ex-tl">Aggregator</th><th scope="col">Rating</th><th scope="col">Ratings</th></tr></thead><tbody>${low.map(x => `<tr><td class="ex-tl">${esc(x.brand)}${x.location ? ` <span class="muted">(${esc(x.location)})</span>` : ''}</td><td class="ex-tl">${esc(aggChName(x.ch))}</td><td class="${band(x.rating)}"><b>${x.rating.toFixed(2)}★</b></td><td>${x.count ? cnt(x.count) : '–'}</td></tr>`).join('')}</tbody></table></div>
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
    return { k: t.k, label: t.label, inc: x.net, comm: x.platform + x.card, contribution: x.contribution, cm: s.ratios.cmPct, prime: s.ratios.primePct, costs: x.food + x.packaging + x.labour + x.occupancy + x.marketing + x.ga, np: x.ebitda, net: x.netResult, zohoNp: sum(O, o => o.netSales) - zexp, est: !off && pf.cg.estimated > 0, off: !!off, flash: !!(hl && hl.flash), dash: pf.opProfit };
  });
  // Chips only against a whole earlier month: not for a month to date, a
  // first part-month, or a month missing from the trend.
  const cur = rows[rows.length - 1], prv = !X.noCompare && !X.partial && rows.length > 1 && rows[rows.length - 2].k === X.P ? rows[rows.length - 2] : null;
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
  const fmt = v => { const s = v.toFixed(dp); return comma ? Number(s).toLocaleString(LOCALE, { minimumFractionDigits: dp, maximumFractionDigits: dp }) : s; };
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
    <button class="btn-dark" id="exPrevBtn" title="Previous slide" aria-label="Previous slide">‹</button><span id="exCount" class="ex-count"></span><button class="btn-dark" id="exNextBtn" title="Next slide" aria-label="Next slide">›</button>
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

