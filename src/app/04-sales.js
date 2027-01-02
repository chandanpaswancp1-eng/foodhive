// ================= PAGE 1: SALES =================
const SLOTS = [['Breakfast', 6, 10], ['Lunch', 11, 14], ['Afternoon Snack', 15, 17], ['Dinner', 18, 21], ['Late Night', 22, 23], ['Overnight', 0, 5]];
const slotOf = h => (SLOTS.find(s => h >= s[1] && h <= s[2]) || SLOTS[5])[0];
const todOf = h => (h >= 5 && h < 12 ? 'Morning' : h >= 12 && h < 17 ? 'Afternoon' : h >= 17 && h < 21 ? 'Evening' : 'Night');
// All four grains must bucket by Dubai-local calendar date, not the viewer's
// own time zone (the same class of bug server.js's dubaiDateKey() comment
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
        <thead><tr><th scope="col">Channel</th><th scope="col" style="text-align:right">Orders</th><th scope="col" style="text-align:right">Net Sales</th><th scope="col" style="text-align:right">Commission</th><th scope="col" style="text-align:right">Eff. Rate</th><th scope="col" style="text-align:center">Cross-Filter</th></tr></thead>
        <tbody>
          <tr style="background:#1d1d1d;color:#FCD258;font-weight:700">
            <td>TOTAL</td><td style="text-align:right">${cnt(totOrders)}</td><td style="text-align:right">${money(net)}</td><td style="text-align:right">${money(commission)}</td><td style="text-align:right">${net ? pc(commission / net, 1) : '–'}</td><td style="text-align:center">–</td>
          </tr>
          ${rows.map(r => {
            const isActive = isPick(S.f.channel, r.k);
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
      S.f.channel = (isPick(S.f.channel, ch) ? 'All' : ch);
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
        <thead><tr><th scope="col">Line</th><th scope="col">AED</th><th scope="col">% of Net Sales</th></tr></thead>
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
        <thead><tr><th scope="col">Date</th><th scope="col" style="text-align:right">Items Sold</th><th scope="col" style="text-align:right">Items Net Sales</th><th scope="col" style="text-align:right">Orders</th><th scope="col" style="text-align:right">Avg Items/Order</th><th scope="col" style="text-align:center">Cross-Filter</th></tr></thead>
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
  const avg = avgBasis(O, tradingDayKeys(), 'sales');
  const days = avg.days;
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
  const effAvgDailyStr = stats && stats.projection.daysInMonth ? (stats.projection.value / stats.projection.daysInMonth).toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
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
        ? `Net Sales ≈${money(effAvgDaily)}/day · MTD to ${shortDay(stats.liveDate)}: ${money(stats.projection.mtdNet)}`
        : `≈${money(effAvgDaily)}/day · final total for ${feMonthName(stats.projection.viewMonthStart.slice(0, 7))}`)
    : '';
  const projTooltip = !stats
    ? 'Weekday-seasonal month-end Net Sales projection'
    : liveMonth
      ? `Weekday-seasonal projection: Month-to-date Net Sales (${money(stats.projection.mtdNet)}) through ${stats.liveDate} + ${stats.projection.remainingDays} remaining day${stats.projection.remainingDays === 1 ? '' : 's'} in ${stats.projection.daysInMonth}-day month, plus the rest of today, each projected from this month's complete days (weekday-adjusted) scaled by that weekday's historical share of the week (trailing 8 weeks), = ${money(stats.projection.value)} (~${effAvgDailyStr}/day avg). Not a true forecast.${monthTrendStr} Click to jump back to month-to-date (${stats.curMonthStart} → ${stats.latestDate}).`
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

    ['Avg Orders / Day', days ? (avg.n / days).toFixed(1) + (avg.recent ? ' <small class="kv-note">last 4 weeks</small>' : '') : '–', false, () => {
      S.ui.metric = 'orders';
      buildToggles();
      renderSales();
    }, false, `${cnt(avg.n)} orders over ${days} whole trading day${days === 1 ? '' : 's'}${avg.recent ? ` in the last ${AVG_RECENT_DAYS} days before today, with the same filters (only today is selected, and it is still trading)` : ' (days the kitchen took at least one order; today is left out while it is still trading)'}. Click to view Order Volume across all charts`],

    ['AOV', n ? (net / n).toFixed(2) : '–', false, () => {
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
      if (isPick(S.f.brand, top.k)) {
        S.f.brand = 'All';
      } else {
        S.f.brand = top.k;
      }
      syncFilterUI();
      render();
    }, top && isPick(S.f.brand, top.k), top ? `Click to filter dashboard for "${top.k}" (click again to reset)` : ''],

    [liveMonth ? 'Projected Gross Month-End' : 'Gross Month-End Total', stats ? `${money(stats.projection.grossValue)}<div class="kv-sub">${liveMonth ? `Gross ≈${money(stats.projection.grossValue / stats.projection.daysInMonth)}/day · MTD to ${shortDay(stats.liveDate)}: ${money(stats.projection.mtdGross)}` : `final total for ${feMonthName(stats.projection.viewMonthStart.slice(0, 7))}`}</div>` : '–', false, () => {
      if (!stats) return;
      setDates(stats.curMonthStart, stats.liveDate);
      dateChanged();
    }, false, !stats ? 'Weekday-seasonal month-end Gross Sales projection' : liveMonth
      ? `Month-to-date Gross Sales (receipt totals incl. VAT, before discounts) ${money(stats.projection.mtdGross)} through ${stats.liveDate}, plus the rest of today and the ${stats.projection.remainingDays} remaining day${stats.projection.remainingDays === 1 ? '' : 's'}, each projected from this month's complete days, weekday-adjusted (trailing 8 weeks) = ${money(stats.projection.grossValue)}. Same rule as Projected Month-End (Net Sales). Not a true forecast. Click to jump back to month-to-date.`
      : `${stats.projection.viewMonthStart.slice(0, 7)} is a completed month: actual Gross Sales for the whole month = ${money(stats.projection.grossValue)}. Click to jump back to month-to-date.`],

    [projLabel, stats ? `${money(stats.projection.value)}<div class="kv-sub">${projSubtitle}</div>` : '–', false, () => {
      if (!stats) return;
      setDates(stats.curMonthStart, stats.liveDate);
      dateChanged();
    }, !!stats && S.f.from === stats.curMonthStart && S.f.to === stats.liveDate, projTooltip]
  ]);

  const grpName = S.ui.group === 'brand' ? 'Brands' : 'Cuisines';
  $('#t-brand').textContent = `${grpName} by ${mname}`;
  const br = salesAgg(O, o => gk(o, S.ui.group)).map(r => ({ k: r.k, v: metricOf(r, m) })).sort((a, b) => b.v - a.v).slice(0, 14);
  
  const curBrand = S.f[S.ui.group === 'brand' ? 'brand' : 'cuisine'];
  const bColors = br.map(r => (curBrand !== 'All' ? (inPick(curBrand, r.k) ? '#1d1d1d' : '#FEEBB4') : Y));
  const bOpts = baseOpts({
    scales: { x: { ...gridless, ticks: { autoSkip: false, maxRotation: 0, font: { size: 12 }, callback(v) { return wrapLabel(this.getLabelForValue(v), br.length > 8 ? 10 : 14); } } }, y: { display: false, beginAtZero: true } }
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
      x: { ...gridless, ticks: { maxTicksLimit: 12, font: { size: 12 } } },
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
  const chanNetColors = chanRows.map(r => (curChan !== 'All' ? (inPick(curChan, r.k) ? '#1d1d1d' : '#FEEBB4') : Y));
  const chanOrdColors = chanRows.map(r => (curChan !== 'All' ? (inPick(curChan, r.k) ? '#1d1d1d' : '#FEEBB4') : BLUE));
  const chanOpts = baseOpts({
    indexAxis: 'y',
    layout: { padding: { right: 38, top: 2 } },
    plugins: { legend: { display: true, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 12 } } } },
    scales: {
      y: { ...gridless, ticks: { font: { size: 12 }, autoSkip: false, callback(v) { return trunc(this.getLabelForValue(v), 20); } } },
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
      options: baseOpts({ scales: { x: { ...gridless, ticks: { font: { size: 12 } } }, y: { beginAtZero: true, ticks: { callback: mf, maxTicksLimit: 5 }, grid: { color: '#eee' } } } })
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
    if (o.cancelled || !inDowWindow(d) || !eq(o.location, S.f.location)) return;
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
  $('#discTotal').innerHTML = `${money(disc)}<div style="font-size: 12.5px;font-weight:600;color:#555;margin-top:2px;">${discGrossPct} Gross · ${discNetPct} Net</div>`;
}

function patchPct(id, rows, totalOrders) {
  const c = charts[id]; if (!c || !c.data.datasets[1]) return;
  // A bar left empty (an hour not reached yet) keeps an empty % point too.
  c.data.datasets[1].data = rows.map((r, i) => (c.data.datasets[0].data[i] == null ? null : totalOrders ? (r.orders / totalOrders) * 100 : 0));
  c.update('none');
}

