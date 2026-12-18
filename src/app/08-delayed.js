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
      plugins: { legend: { display: true, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 12 } } } },
      // grace: the tallest bar otherwise reaches the very top of the plot
      // area, so its value label is painted above it into the legend row
      // (the "768" / ">10 Min %" overlap). 10% headroom keeps the label
      // inside the plot.
      scales: { x: { ...gridless, ticks: { autoSkip: false, maxRotation: 0, font: { size: 12 }, callback(v) { return trunc(this.getLabelForValue(v), 11); } } }, y: { display: false, beginAtZero: true, grace: '10%' }, y1: { display: false, beginAtZero: true, grace: '10%' } }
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
          { type: 'line', label: '>10 Minutes %', data: rows.map(r => r.c ? r.d / r.c * 100 : 0), borderColor: K, backgroundColor: K, borderWidth: 1.6, pointRadius: 2, tension: 0, yAxisID: 'y1', order: 1, datalabels: { display: rows.length < 20, align: 'top', backgroundColor: 'rgba(255,255,255,.85)', borderRadius: 3, padding: 1, font: { size: 12, weight: '600' }, color: K, formatter: v => v.toFixed(0) + '%' } }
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
    plugins: { legend: { display: true, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 12 } } } },
    scales: { x: { ...gridless, ticks: { autoSkip: false, font: { size: 12 }, callback(v) { return trunc(this.getLabelForValue(v), 11); } } }, y: { display: false, beginAtZero: true } }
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
  $('#delayTable').innerHTML = `<thead><tr><th scope="col" style="text-align:left">${thPrefix}</th><th scope="col">Orders</th><th scope="col">Delayed</th><th scope="col">Avg Delay (min)</th></tr></thead><tbody>${rk.map((r, i) => {
    const t = r.d <= 0 ? 0 : Math.min(1, r.d / maxPositive);
    const heat = r.d <= 0 ? '#eef7ee' : `hsl(4,85%,${Math.max(40, 94 - t * 40)}%)`;
    const isRowActive = curTargetKey === r.targetKey;
    // No delayed order: no average delay ("–"), not 0.00.
    return `<tr data-key="${esc(r.targetKey)}" style="cursor:pointer;background:${isRowActive ? '#FFFDF2' : (i % 2 ? '#f6f8f8' : '#fff')};color:#111;outline:${isRowActive ? '2px solid #b38600' : 'none'}"><td>${isRowActive ? '✓ ' : ''}${esc(r.name)}</td><td>${r.count}</td><td>${r.late}</td><td style="background:${r.late ? heat : '#f4f6f6'};color:#111;font-weight:700">${r.late ? r.d.toFixed(2) : '–'}</td></tr>`;
  }).join('')}</tbody>`;
  // Clicks are wired here: the inline handler built JS from the brand name and
  // broke on an apostrophe (D'leon Burger).
  $$('#delayTable tbody tr[data-key]').forEach(tr => {
    tr.onclick = () => { const k = tr.dataset.key; S.f[filterField] = S.f[filterField] === k ? 'All' : k; syncFilterUI(); render(); };
  });
}

