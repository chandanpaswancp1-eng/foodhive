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
  // A zero-minute prep (Started and Prepared stamped together, e.g. dine-in) is no
  // timing at all: it made a one-order outlet "best" at 0.0 min.
  const allPairs = groupBy(O.map(x => ({ ...x, p: prepOf(x.o) })).filter(x => x.p != null && x.p > 0), x => `${x.o.brand} - ${x.o.location}`).map(g => ({ k: g.k, brand: g.rows[0].o.brand, location: g.rows[0].o.location, v: avg(g.rows.map(x => x.p)), n: g.rows.length })).sort((a, b) => a.v - b.v);
  const qualified = allPairs.filter(p => p.n >= MIN_OUTLET_ORDERS);
  const pairs = qualified.length >= 2 ? qualified : allPairs;
  const best = pairs[0], worst = pairs[pairs.length - 1];

  const bBrand = best ? best.brand : "", wBrand = worst ? worst.brand : "";
  // An outlet is brand and branch together; a brand can run at both kitchens.
  const isAt = o => !!o && isPick(S.f.brand, o.brand) && isPick(S.f.location, o.location);
  const isBestActive = isAt(best), isWorstActive = isAt(worst);

  kp.push([
    'Best vs Worst Brand Location',
    best ? `🏆 Best outlet ${esc(best.k)} – ${best.v.toFixed(1)} min (${cnt(best.n)} order${best.n === 1 ? '' : 's'}) | 🚨 Underperforming: ${esc(worst.k)} – ${worst.v.toFixed(1)} min (${cnt(worst.n)} order${worst.n === 1 ? '' : 's'})` : '–',
    true,
    () => {
      if (!best) return;
      // Cycle: best outlet, then worst, then all (brand and branch set together).
      const set = o => { S.f.brand = o.brand; S.f.location = o.location; };
      if (isBestActive) set(worst);
      else if (isWorstActive) { S.f.brand = "All"; S.f.location = "All"; }
      else set(best);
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
        // A row with no timing for this stage (Jaddaf has no Started time) sorts last, not as 0.
        const ha = hasStage(a.rows, sortKey), hb = hasStage(b.rows, sortKey);
        if (ha !== hb) return ha ? -1 : 1;
        return avgOf(a.rows, sortKey) - avgOf(b.rows, sortKey);
      }
      return (a.k < b.k ? -1 : 1);
    });
    const rowFilterKey = g === 'brand' ? 'brand' : 'cuisine';
    t.innerHTML = `<thead><tr><th scope="col">${esc(gname)}</th>${STAGES.map(s => `<th scope="col" style="${S.ui.activeStage === s[0] ? 'background:#FCD258;color:#000;font-weight:700' : ''}">${s[1].replace(' → ', ' →<br>')}</th>`).join('')}</tr></thead><tbody>${sortedGrp.map(gr => {
      const isRowActive = isPick(S.f[rowFilterKey], gr.k);
      return `<tr data-key="${esc(gr.k)}" style="cursor:pointer;background:${isRowActive ? '#FFFDF2' : ''};outline:${isRowActive ? '2px solid #b38600' : ''}"><td><b>${esc(gr.k)}</b></td>${STAGES.map(([k]) => { const v = avgOf(gr.rows, k); return `<td style="${S.ui.activeStage === k ? 'background:rgba(253,203,60,0.2);font-weight:700' : ''}">${v ? v.toFixed(2) : ''}</td>`; }).join('')}</tr>`;
    }).join('')}</tbody>`;
    // Wired here, not inline: an inline handler built from the name broke on an apostrophe.
    $$('tbody tr[data-key]', t).forEach(tr => {
      tr.onclick = () => { const k = tr.dataset.key; S.f[rowFilterKey] = isPick(S.f[rowFilterKey], k) ? 'All' : k; syncFilterUI(); render(); };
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
  const n = R.length, neg = R.filter(o => Math.round(o.rating) <= 3).length, pos = n - neg;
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
  if (rf === 'neg') chartR = R.filter(o => Math.round(o.rating) <= 3);
  else if (rf === 'pos') chartR = R.filter(o => o.rating >= 4);

  const agg = kf => groupBy(chartR, kf).map(g => ({ k: g.k, n: g.rows.length, a: avg(g.rows.map(o => o.rating)) }));
  const rc = (id, rows, color, filterKey) => {
    if (!rows.length) return mk(id, { __empty: true });
    const opts = baseOpts({
      plugins: { legend: { display: true, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 12 } } } },
      scales: { x: { ...gridless, ticks: { autoSkip: false, maxRotation: 55, font: { size: 12 }, callback(v) { return trunc(this.getLabelForValue(v), 12); } } }, y: { display: false, beginAtZero: true }, y1: { display: false, min: 0, max: 5.5 } }
    });
    if (filterKey) addBarClick(opts, r => r.k, filterKey);
    mk(id, {
      type: 'bar',
      data: {
        labels: rows.map(r => r.k),
        datasets: [
          { type: 'bar', label: rf === 'neg' ? 'Negative Ratings (≤3★)' : rf === 'pos' ? 'Positive Ratings (4-5★)' : 'Total Ratings', data: rows.map(r => r.n), backgroundColor: rf === 'neg' ? '#ee2a5c' : color, yAxisID: 'y', order: 2, datalabels: lbl(v => v) },
          { type: 'line', label: S.ui.rmode === 'strict' ? 'Average Rating' : 'Avg Rating (ops estimate)', data: rows.map(r => +r.a.toFixed(1)), borderColor: K, backgroundColor: K, borderWidth: 1.6, pointRadius: 2, cubicInterpolationMode: 'monotone', yAxisID: 'y1', order: 1, datalabels: { display: rows.length < 26, align: 'top', backgroundColor: 'rgba(255,255,255,.85)', borderRadius: 3, padding: 1, font: { size: 12, weight: '600' }, color: K } }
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
  aggLoading = dataFetch('/api/brand-ratings', { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : FHRatings.empty()))
    .catch(() => FHRatings.empty())
    .then(d => { S.brandRatings = d; aggLoading = null; return d; });
  return aggLoading;
}
const aggChName = ch => (ch === 'Keeta 2.0' ? 'Keeta' : ch);
function aggRowFilter() {
  const loc = S.f.location || 'All';
  // Brand narrows the ratings only where a Brand control exists (the Ratings
  // page's own brand selectors). A brand picked on another page is ignored here,
  // so the Executive Summary and Weekly figures do not change silently.
  const onRatings = S.page === 'ratings';
  const brandCtl = (FILTERS[S.page] || []).some(x => x[0] === 'brand');
  const brand = brandCtl ? (S.f.brand || 'All') : 'All';
  const picked = onRatings ? S.selBrands : new Set();
  return r => (!picked.size || picked.has(r.brand))
    && eq(r.brand, brand)
    // A store whose kitchen is unknown stays under any pick, as in the page's own location list.
    && (loc === 'All' || !r.location || (Array.isArray(loc) ? loc.includes(r.location) : r.location === loc))
    && (!S.selLocs.size || !r.location || S.selLocs.has(r.location));
}
function aggMatrix() { return FHRatings.matrix(S.brandRatings, aggRowFilter()); }
const fmtDay = ms => (ms ? new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Dubai' }) : '–');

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
  el.innerHTML = `<thead><tr><th scope="col">Brand</th>${chs.map(c => `<th scope="col">${esc(aggChName(c))}</th>`).join('')}<th scope="col">All aggregators</th></tr></thead>
    <tbody>${rows.map(r => `<tr><td>${esc(r.brand)}</td>${chs.map(c => cell(r.per[c], r.brand, c)).join('')}${r.overall ? `<td class="${FHRatings.band(r.overall.rating)}"><span class="r">${r.overall.rating.toFixed(2)}★</span><span class="c">${r.overall.count ? cnt(r.overall.count) + ' ratings' : '&nbsp;'}</span></td>` : '<td>–</td>'}</tr>`).join('')}</tbody>
    <tfoot><tr><td>Average · captured</td>${chs.map(c => { const t = totals[c]; return t.avg ? `<td>${t.avg.rating.toFixed(2)}★<span class="c${t.stale ? ' stale' : ''}">${fmtDay(t.capturedAt)}${t.stale ? ' · stale' : ''}</span></td>` : '<td>–</td>'; }).join('')}<td></td></tr></tfoot>`;
  $$('td.agg-cell', el).forEach(td => { td.onclick = () => openAggCellModal(td.dataset.b, td.dataset.c); });
  pageRows(el);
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
      <thead><tr><th scope="col">Store (portal name)</th><th scope="col">Branch</th><th scope="col" style="text-align:right">Rating</th><th scope="col" style="text-align:right">Ratings</th></tr></thead>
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
  downloadCSV(`brand_ratings_by_aggregator_${dkey(Date.now())}.csv`, ['Brand', 'Aggregator', 'Branch', 'Portal store name', 'Rating', 'Ratings', 'Captured'], out);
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
    <table><thead><tr><th scope="col">Portal store name</th><th scope="col">Brand</th><th scope="col">Branch</th><th scope="col">Rating</th><th scope="col">Ratings</th><th scope="col"></th></tr></thead><tbody>
      ${aggForm.rows.map((r, i) => `<tr class="${r.brand ? '' : 'unmatched'}" data-i="${i}">
        <td><input data-f="store" value="${esc(r.store || '')}" style="width:150px"></td>
        <td><select data-f="brand"><option value="">Pick brand…</option>${brands.map(b => `<option${b === r.brand ? ' selected' : ''}>${esc(b)}</option>`).join('')}</select></td>
        <td><select data-f="location"><option value="">–</option>${FHRatings.LOCATIONS.map(l => `<option${l === r.location ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></td>
        <td><input data-f="rating" type="number" min="1" max="5" step="0.01" value="${r.rating == null || isNaN(r.rating) ? '' : r.rating}"></td>
        <td><input data-f="count" type="number" min="0" step="1" value="${r.count == null ? '' : r.count}"></td>
        <td><button class="btn-dark" data-del="${i}" style="padding:2px 6px;font-size:10px" title="Remove row" aria-label="Remove row">✕</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted">No rows yet for this aggregator.</td></tr>'}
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
    const res = await pinFetch('/api/brand-ratings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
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

