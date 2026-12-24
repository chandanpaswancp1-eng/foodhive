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
// UrbanPiper (Jaddaf) sends the same reason as the code DUPLICATE_ORDER.
const isDupReason = r => r === DUP_REASON || /^DUPLICATE_?ORDER$/i.test(String(r || ''));
const isDupCancel = o => o.cancelled && isDupReason(o.reason);
const dupPicked = () => { const r = S.f.reason; return r !== 'All' && (Array.isArray(r) ? r.some(isDupReason) : isDupReason(r)); };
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
  // Refunds are what the customer was charged: receipt less discount.
  const paid = FHKpi.paidOf;
  const amt = sum(C, paid), n = C.length;
  const chanAgg = groupBy(C, o => o.channel).map(g => ({ k: g.k, amount: sum(g.rows, paid), orders: g.rows.length }));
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
        <thead><tr><th scope="col">Channel</th><th scope="col" style="text-align:right">Orders</th><th scope="col" style="text-align:right">Refund Amount</th><th scope="col" style="text-align:center">Cross-Filter</th></tr></thead>
        <tbody>
          <tr style="background:#1d1d1d;color:#FCD258;font-weight:700">
            <td>TOTAL</td><td style="text-align:right">${cnt(totOrders)}</td><td style="text-align:right">${money(amt)}</td><td style="text-align:center">–</td>
          </tr>
          ${rows.map(r => {
            const isActive = isPick(S.f.channel, r.k);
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
      S.f.channel = (isPick(S.f.channel, ch) ? 'All' : ch);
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
        <thead><tr><th scope="col">Channel</th><th scope="col" style="text-align:right">Orders</th><th scope="col" style="text-align:right">Reverted Amount</th><th scope="col" style="text-align:center">Cross-Filter</th></tr></thead>
        <tbody>
          <tr style="background:#1d1d1d;color:#FCD258;font-weight:700">
            <td>TOTAL</td><td style="text-align:right">${cnt(totOrders)}</td><td style="text-align:right">${money(amt)}</td><td style="text-align:center">–</td>
          </tr>
          ${rows.map(r => {
            const isActive = isPick(S.f.channel, r.k);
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
      S.f.channel = (isPick(S.f.channel, ch) ? 'All' : ch);
      syncFilterUI();
      renderCancel();
      renderAggregatorRevertDrillBody();
    };
  });
}

function renderCancel() {
  const { C, dupsExcluded, rateBase } = cancelFigures();
  const paid = FHKpi.paidOf;
  const amt = sum(C, paid), n = C.length;
  const val = S.ui.cmetric === 'value';
  const mv = r => (val ? r.paid : r.orders);
  const lbf = val ? money : cnt;
  const refund = refundChannelAgg();
  const reverted = aggregatorRevertChannelAgg();
  kpis('kpi-cancel', [
    ['Cancelled Orders Amount', money(amt), false, () => { S.ui.cmetric = 'value'; buildToggles(); renderCancel(); }, val, 'Amount paid (receipt less discount, VAT-inclusive) on cancelled orders, duplicated orders excluded. Click to view Cancelled Orders Value in AED across all charts'],
    ['Total Cancelled Orders', cnt(n) + (dupsExcluded ? `<div class="muted small">${cnt(dupsExcluded)} duplicate${dupsExcluded === 1 ? '' : 's'} excluded</div>` : ''), false, () => { S.ui.cmetric = 'orders'; buildToggles(); renderCancel(); }, !val, 'Cancelled orders, excluding "Duplicated order" (the same order entered twice and voided, not a lost sale); pick that reason in the Reason filter to see them. Click to view Cancelled Orders Count volume across all charts'],
    ['Cancel Rate %', rateBase ? pc(n / rateBase, 2) : '–', false, null, false, 'Cancelled orders / all orders for the same date, brand, branch and channel (the Reason and Post Cancelled filters narrow the cancellations only, not the order base). Duplicated orders are not counted as orders.'],
    ['Cancelled AOV', n ? (amt / n).toFixed(2) : '–', false, null, false, 'Gross (VAT-inclusive) value per cancelled order: Cancelled Orders Amount / Total Cancelled Orders. Not comparable to the Net Sales AOV on Order Details. Use the "Post Cancelled" filter above to isolate direct kitchen food waste.'],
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

  const post = groupBy(C, o => (o.postCancelled ? 'Yes' : 'No')).map(g => ({ k: g.k, v: val ? sum(g.rows, paid) : g.rows.length }));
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
    plugins: { legend: { display: true, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 12 } } } },
    scales: {
      x: { ...gridless, ticks: { maxTicksLimit: 31, font: { size: 12 } } },
      y: { beginAtZero: true, ticks: { callback: lbf, maxTicksLimit: 5 }, grid: { color: '#eee' } },
      y1: { position: 'right', beginAtZero: true, grid: { display: false }, ticks: { callback: v => v + '%', maxTicksLimit: 5 } }
    }
  });

  mk('c-ctrend', tr.length ? {
    type: 'bar',
    data: {
      labels: tr.map(r => r.k.slice(5)),
      datasets: [
        { type: 'bar', label: val ? 'Orders Value' : 'Cancelled Orders', data: tr.map(mv), backgroundColor: cBarColors, yAxisID: 'y', order: 2,
          // White box behind each value, so the % line crossing a peak does not hide the number.
          datalabels: tr.length > 32 ? { display: false } : lbl(lbf, { backgroundColor: 'rgba(255,255,255,.9)', borderRadius: 3, padding: 1 }) },
        { type: 'line', label: '%GT Cancelled Orders', data: tr.map(r => r.orders / tot * 100), borderColor: BLUE, backgroundColor: BLUE, borderWidth: 1.6, pointRadius: 2, cubicInterpolationMode: 'default', yAxisID: 'y1', order: 1, datalabels: tr.length > 12 ? { display: false } : pctLbl() }
      ]
    },
    options: cTrendOpts
  } : { __empty: true });
}

