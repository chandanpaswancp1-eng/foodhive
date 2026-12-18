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
  // A chart is an image to a screen reader: it is named after its panel title.
  const panelTitle = el.closest('.panel'), head = panelTitle && panelTitle.querySelector('.ph');
  el.setAttribute('role', 'img'); el.setAttribute('aria-label', head ? head.textContent.trim() : 'Chart');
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
const lbl = (fmt, o = {}) => Object.assign({ display: lblShow, anchor: 'end', align: 'end', font: { size: 12, weight: '600' }, color: K, formatter: fmt, clamp: true }, o);
const pctLbl = () => ({ display: lblShow, align: 'bottom', offset: 6, backgroundColor: 'rgba(255,255,255,.9)', borderRadius: 3, padding: 1, color: K, font: { size: 12, weight: '600' }, formatter: v => v.toFixed(1) + '%' });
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
  const py = sy1.getPixelForValue(+ctx.dataset.data[i] || 0);
  const yl = py + 13; // % label centre
  // A point at the foot of the plot (a tiny share) puts its label on the axis labels.
  if (ch.chartArea && py > ch.chartArea.bottom - 22) return false;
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
  const topV = rows.reduce((m, r) => Math.max(m, +r[vk] || 0), 0) || 1;
  const colors = rows.map(r => (curF !== 'All' ? (String(r.k) === String(curF) ? '#1d1d1d' : '#FEEBB4') : color));

  const ds = [{
    type: 'bar', label: name, data: rows.map(r => r[vk]), backgroundColor: colors, order: 2, yAxisID: 'y',
    // Value labels sit inside the top of each bar, so the % line's markers have the space above.
    // A bar too short to hold its label (under 12% of the tallest) puts the label above it instead,
    // clear of the axis labels.
    datalabels: many ? { display: false } : lbl(fmt, { align: ctx => ((+ctx.dataset.data[ctx.dataIndex] || 0) / topV < 0.12 ? 'end' : 'start') })
  }];
  const scales = {
    x: { ...gridless, ticks: { maxRotation: 55, minRotation: 0, autoSkip: false, font: { size: 12 }, callback(v) { return trunc(this.getLabelForValue(v), 16); } } },
    // Headroom above the tallest bar, so its value label and the legend never sit on the top edge.
    y: { beginAtZero: true, suggestedMax: rows.reduce((m, r) => Math.max(m, +r[vk] || 0), 0) * 1.18, ticks: { callback: fmt, maxTicksLimit: 5 }, grid: { color: '#eee' } }
  };
  if (!horizontal) {
    ds.push({
      type: 'line', label: pctName, data: rows.map(r => r[vk] / total * 100),
      borderColor: BLUE, backgroundColor: BLUE, borderWidth: 1.6, pointRadius: 2, cubicInterpolationMode: 'default', yAxisID: 'y1', order: 1,
      datalabels: many || busy ? { display: false } : Object.assign(pctLbl(), { display: pctClear })
    });
    scales.y1 = { position: 'right', beginAtZero: true, grid: { display: false }, ticks: { callback: v => v + '%', maxTicksLimit: 5 } };
  }
  const opts = baseOpts({
    indexAxis: horizontal ? 'y' : 'x',
    scales: horizontal ? { y: { ...gridless, ticks: { font: { size: 12 }, callback(v) { return trunc(this.getLabelForValue(v), 20); } } }, x: { beginAtZero: true, ticks: { callback: fmt, maxTicksLimit: 5 }, grid: { color: '#eee' } } } : scales,
    plugins: { legend: { display: !horizontal, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 12 } } } }
  });
  if (filterKey) addBarClick(opts, r => r.k, filterKey);
  mk(id, { type: 'bar', data: { labels: rows.map(r => r.k), datasets: ds }, options: opts });
}

const axisK = v => (Math.abs(v) >= 1e3 ? Math.round(v / 1e3) + 'K' : String(Math.round(v)));
function hbar(id, rows, { fmt = money, color = Y, name = 'Value', filterKey } = {}) {
  if (!rows.length) return mk(id, { __empty: true });
  const curF = filterKey ? S.f[filterKey] : 'All';
  const colors = rows.map(r => (curF !== 'All' ? (String(r.k) === String(curF) ? '#1d1d1d' : '#FEEBB4') : color));
  const opts = baseOpts({
    indexAxis: 'y', layout: { padding: { right: 38, top: 2 } },
    scales: { y: { ...gridless, ticks: { font: { size: 12 }, autoSkip: false, callback(v) { return trunc(this.getLabelForValue(v), 20); } } }, x: { beginAtZero: true, ticks: { callback: fmt === money ? axisK : fmt, maxTicksLimit: 5 }, grid: { color: '#eee' } } }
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
          boxWidth: 9, boxHeight: 9, font: { size: 12 },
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
          font: { size: 12, weight: '600' },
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
      plugins: { legend: { display: series.length > 1, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 12 } } } },
      scales: { x: { ...gridless, offset: labels.length < 3, ticks: { maxTicksLimit: 12, font: { size: 12 } } }, y: { beginAtZero: false, ticks: { callback: fmt, maxTicksLimit: 6 }, grid: { color: '#eee' } } }
    })
  });
}

function barsPlain(id, rows, { color = Y, fmt = v => v.toFixed(1), name = 'Value', filterKey } = {}) {
  if (!rows.length) return mk(id, { __empty: true });
  const curF = filterKey ? S.f[filterKey] : 'All';
  const colors = rows.map(r => (curF !== 'All' ? (String(r.k) === String(curF) ? '#1d1d1d' : '#FEEBB4') : color));
  const opts = baseOpts({
    scales: { x: { ...gridless, ticks: { maxRotation: 70, minRotation: 55, autoSkip: false, font: { size: 12 }, callback(v) { return trunc(this.getLabelForValue(v), 16); } } }, y: { display: false, beginAtZero: true } }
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
    paid: receipt - disc, // amount the customer was charged (receipt less discount)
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

