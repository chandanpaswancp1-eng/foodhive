// ================= PAGE: TARGETS & GROWTH =================
// Company and channel monthly targets. There are no brand targets. Targets are
// entered by the user and kept per browser, keyed by YYYY-MM. Channel targets
// are auto-split from the company target by margin-weighted sales share; any
// channel the user edits is locked as manual. Rules live in growth.js (FHGrowth).
const TARGETS_KEY = 'fh_targets_v1';
const EMPTY_MONTH_TARGETS = () => ({ company: { sales: 0, orders: 0 }, channels: {} });
const RAG_LABEL = { on: 'On track', risk: 'At risk', off: 'Off track', none: 'No target', early: 'Too early' };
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
const detTable = rows => `<table class="det-table"><tbody>${rows.map(([k, v]) => `<tr><th scope="col">${esc(k)}</th><td>${esc(String(v))}</td></tr>`).join('')}</tbody></table>`;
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
  const last = latestKey();
  if (!last) return;
  // Last 30 complete days, as the run-rate below: today's part-day left out.
  const latest = last === dkey(Date.now()) ? FHGrowth.addDaysKey(last, -1) : last;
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
  $('#tgtSetupTable').innerHTML = `<thead><tr><th scope="col">Scope</th><th scope="col" class="num">Net Sales target (AED)</th><th scope="col" class="num">Orders target</th><th scope="col" class="num">Implied AOV</th><th scope="col" class="num">Marketing budget (AED)</th><th scope="col">Split basis</th><th scope="col">Mode</th></tr></thead><tbody>${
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
  return `<thead><tr><th scope="col">Channel</th><th scope="col" class="num">Target</th><th scope="col" class="num">${head}</th><th scope="col" class="num">%</th><th scope="col" class="num">Gap</th><th scope="col" class="num">Need / day</th><th scope="col" class="num">Commission</th><th scope="col">Status</th></tr></thead><tbody>${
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
  const head = `<tr><th scope="col">Channel</th>${cal.weeks.map(w => `<th scope="col">${esc(w)}</th>`).join('')}<th scope="col" class="num">Budget</th></tr>`;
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
  if (!tgtMonth) tgtMonth = latest ? nextMonthKey(latest.slice(0, 7)) : dkey(Date.now()).slice(0, 7);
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
  const lowTarget = hasTarget && ach.projected > 0 && tgt.sales < 0.1 * ach.projected;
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
  const targetCell = ['Net Sales Target', hasTarget ? money(tgt.sales) + (lowTarget ? ' <small class="kv-note">check</small>' : '') : '<span class="tgt-set">Set target →</span>', false, goSetup, false, hasTarget ? 'Monthly Net Sales target for the current selection. Click to edit targets in Target Setup.' : 'No target set for this month. Click to set one in Target Setup.', 'nav'];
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
    ['Target Achieved To Date', hasTarget && ach.paceRatio != null ? pc(ach.paceRatio, 1) : '–', false, noop, false, 'Net Sales achieved to date / the part of the target that should be reached by now (pro-rated by complete days). Above 100% means ahead of pace.', ''],
    ['Gap to Target', gapTxt, false, noop, false, 'Target minus achieved. Negative means the target is already beaten.', ''],
    ['Need / Day vs Current / Day', `${hasTarget && ach.remainingDays ? money(ach.requiredDaily) : '–'} / ${ach.completeDays ? money(ach.currentDaily) : '–'}`, true, noop, false, 'Net Sales per day still needed to hit target (from today, today included), against the average of the complete days so far.', ''],
    ['Projected Month-End', money(ach.projected) + (hasTarget ? `<div class="muted small">(${pc(ach.projected / tgt.sales, 0)} of target)</div>` : ''), false, noop, false, 'Same weekday-seasonal projection as Order Details: this month\'s complete days, weekday-adjusted, carried over the rest of today and the remaining days.', ''],
    ['Orders vs Target', ordAch.paceRatio != null ? `${pc(ordAch.paceRatio, 1)}<div class="muted small">${cnt(live.length)} of ${cnt(Math.round(ordAch.expectedToDate))} expected by now</div>` : cnt(live.length), false, noop, false, 'Non-cancelled orders so far against the orders target pro-rated to the same complete days (100% = on pace).', ''],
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
    ['Run-rate per day (AED)', planning ? money(achievedSel / totalDays) : ach.completeDays ? money(ach.currentDaily) : '–'],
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
    // Each channel's month-end on the same weekday projection as the company
    // figure, scaled so the channels add up to the company projection (each
    // channel's own weekday pattern made their sum drift from it).
    projected: liveMonthOfData ? (() => { const P = Object.fromEntries([...new Set(scoped.map(o => o.channel))].map(ch => [ch, weekdayProjection(scoped.filter(o => o.channel === ch), asOf).value])); const t = Object.values(P).reduce((a, v) => a + v, 0); const k = t > 0 ? projSales / t : 1; return Object.fromEntries(Object.entries(P).map(([ch, v]) => [ch, v * k])); })() : undefined,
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
  t.innerHTML = `<thead><tr><th scope="col">Channel</th><th scope="col" class="num">Commission</th><th scope="col" class="num">Floor</th><th scope="col" class="num">Orders below floor</th><th scope="col" class="num">Discount</th><th scope="col" class="num">AOV (AED)</th><th scope="col" class="num">p75 basket (AED)</th><th scope="col" class="num">Brands</th><th scope="col">Peak hours</th><th scope="col">Weakest day</th><th scope="col" class="num">Share of orders</th></tr></thead><tbody>${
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

