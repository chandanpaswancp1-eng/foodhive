// Break-even (#breakeven, nav Finance; user 24 Dec 2026: "add the KPI how can
// we achieve the break even"). The same statement as Finance Overview (the
// management accounts for whole months they cover, else the build-up), and
// what has to change to reach break-even: sales, orders, order value, food
// cost, platform cost, fixed costs, each alone, and one mixed plan.
// Rules: FHPnl.breakEvenPlan (public/pnl.js).
function beDays(from, to) {
  const today = feToday(), end = to < today ? to : today;
  if (end < from) return 0;
  return Math.round((Date.parse(end + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 864e5) + 1;
}
function renderBreakEven() {
  const ready = feEnsure(['acct', 'proc']);
  feStatus('breakeven', ['acct'], ready);
  const [from, rangeTo] = feRange();
  // Today is still trading: its sales are part of a day but its fixed costs a
  // whole one, so a range that reaches today stops at yesterday (complete
  // days). A range of today alone is shown as it is, with a warning.
  const { to, cut, hl, offE, st, H } = beStatement(from, rangeTo);
  const today = feToday();
  const days = beDays(from, to);
  // The statements' own order count goes with their sales (orders before 17 Aug 2026 are not in the dashboard).
  const P = FHPnl.breakEvenPlan(H, { days, orders: H.orders || st.orders, foodTarget: FE.settings.foodCostTarget });
  const pcv = (v, d = 1) => (v == null || !isFinite(v) ? '–' : pc(v, d));
  const num = (v, d = 1) => (v == null || !isFinite(v) ? '–' : v.toLocaleString(LOCALE, { maximumFractionDigits: d, minimumFractionDigits: d }));
  const tip = k => FHMetrics.tip(k);
  const basis = offE ? (hl.flash ? 'flash estimate' : 'management accounts') : 'dashboard build-up';
  const NR = 'not reachable';
  const none = !P;
  const above = P && P.above;
  const toPl = () => show('ebitda');
  kpis('kpi-breakeven', [
    ['Break-even Sales', none ? '–' : P.breakEven == null ? NR : money(P.breakEven), false, toPl, false, tip('Break-even Sales') + (P ? ` Fixed costs ${money(P.fixed)} ÷ contribution margin ${pcv(P.cm)}.` : ''), 'nav'],
    ['Break-even Gap', none || P.gap == null ? (P && !P.reach ? NR : '–') : money(P.gap), false, toPl, false, tip('Break-even Gap') + (P && P.gap != null ? ` Net Sales ${money(P.net)}.` : ''), 'nav'],
    ['Safety Margin %', none ? '–' : !above ? 'below break-even' : P.safety != null ? pcv(P.safety) : '–', false, null, false, tip('Safety Margin %') + ' How far sales can fall before EBITDA turns negative.'],
    ['Break-even Sales / Day', none || P.bePerDay == null ? (P && !P.reach ? NR : '–') : `${money(P.bePerDay)} <small class="kv-note">now ${money(P.netPerDay)}</small>`, false, null, false, tip('Break-even Sales / Day') + ` ${days} day${days === 1 ? '' : 's'} in the dates${cut ? ', up to yesterday (today is still trading)' : ''}.`],
    ['Sales Increase Needed %', none ? '–' : !P.reach ? NR : above ? 'none' : pcv(P.salesUpPct), false, null, false, tip('Sales Increase Needed %')],
    ['Break-even Orders / Day', none || P.beOrdersPerDay == null ? (P && !P.reach ? NR : '–') : `${num(P.beOrdersPerDay)} <small class="kv-note">now ${num(P.ordersPerDay)}</small>`, false, null, false, tip('Break-even Orders / Day') + (P && P.aov ? ` Net Sales per order ${money(P.aov)}.` : '')],
    ['Extra Orders / Day', none || P.extraOrdersPerDay == null ? (P && !P.reach ? NR : '–') : above ? 'none' : num(P.extraOrdersPerDay), false, null, false, tip('Extra Orders / Day')],
    ['AOV Needed', none || P.aovNeeded == null ? (P && !P.reach ? NR : '–') : `${money(P.aovNeeded)} <small class="kv-note">now ${money(P.aov)}</small>`, false, null, false, tip('AOV Needed') + ' Ex-VAT, after discounts, with the same cost ratios.'],
    ['Fixed Cost Cut Needed', none ? '–' : above ? 'none' : `${money(P.fixedCut)} <small class="kv-note">${pcv(P.fixedCutPct)} of fixed</small>`, false, toPl, false, tip('Fixed Cost Cut Needed') + (P ? ` Fixed costs ${money(P.fixed)} for the dates.` : ''), 'nav'],
    ['Contribution Margin Needed', none ? '–' : `${pcv(P.cmNeeded)} <small class="kv-note">now ${pcv(P.cm)}</small>`, false, toPl, false, tip('Contribution Margin Needed') + ' Contribution = Net Sales − food, packaging, platform costs and card fees.', 'nav']
  ]);

  const note = $('#be-note');
  if (note) note.innerHTML = none ? 'No Net Sales in these dates.'
    : `Basis: ${basis} for ${esc(shortDay(from))} – ${esc(shortDay(to))}, ${days} day${days === 1 ? '' : 's'}${cut ? ', complete days only (today is still trading)' : from >= today ? '. Today is still trading: a whole day of fixed costs is set against part of a day\'s sales, so pick complete days' : ''}. Each lever alone closes the whole gap with every other figure as today; volume levers keep today's order value and cost ratios. `
      + (pcAll(S.f.location) ? 'Head-office costs are included.' : 'A single kitchen carries only its own fixed costs; head-office costs show under Branch All.')
      + (offE ? esc(fbTieNote(hl.months)) : '')
      + (offE ? (() => { const B = FHPnl.breakEvenPlan(st, { days, orders: st.orders }); return B ? ` On the dashboard build-up instead (orders, bills, payroll, Zoho): contribution margin ${pcv(B.cm)}, fixed costs ${money(B.fixed)}, break-even ${B.breakEven == null ? NR : money(B.breakEven)} (${B.bePerDay == null ? '–' : money(B.bePerDay)} a day).` : ''; })() : '');

  // Ways to break even.
  const rows = [];
  if (P) {
    const ok = alone => (above ? '<span class="muted">Above break-even</span>' : alone == null ? '–' : alone ? '<b>Yes</b>' : 'No');
    const reachTxt = v => (P.reach ? v : NR);
    rows.push(['More sales', `${money(P.netPerDay)} a day`, reachTxt(P.bePerDay == null ? '–' : `${money(P.bePerDay)} a day`), reachTxt(above ? '–' : `+${pcv(P.salesUpPct)}`), P.reach ? ok(true) : ok(false)]);
    rows.push(['More orders', `${num(P.ordersPerDay)} a day`, reachTxt(P.beOrdersPerDay == null ? '–' : `${num(P.beOrdersPerDay)} a day`), reachTxt(above || P.extraOrdersPerDay == null ? '–' : `+${num(P.extraOrdersPerDay)} a day`), P.reach ? ok(P.beOrdersPerDay != null) : ok(false)]);
    rows.push(['Higher order value', money(P.aov), reachTxt(P.aovNeeded == null ? '–' : money(P.aovNeeded)), reachTxt(above || P.aov == null || P.aovNeeded == null ? '–' : `+${money(P.aovNeeded - P.aov)}`), P.reach ? ok(P.aovNeeded != null) : ok(false)]);
    if (P.foodTarget) rows.push(['Food cost to target', pcv(P.foodPct), pcv(P.foodTarget, 0), P.foodSaving ? `saves ${money(P.foodSaving)}` : 'already at target', ok(P.foodAlone)]);
    rows.push(['Lower platform costs', pcv(P.platformPct), P.platformNeededPct < 0 ? 'not enough alone' : pcv(P.platformNeededPct), above ? '–' : `−${pcv(P.platformPct - Math.max(0, P.platformNeededPct))} pts`, ok(P.platformNeededPct >= 0)]);
    rows.push(['Lower variable costs (food, packaging, platform, card)', pcv(P.variablePct), pcv(Math.max(0, P.variableNeededPct)), above ? '–' : `−${money(P.deficit)}`, ok(P.variableNeededPct >= 0)]);
    rows.push(['Cut fixed costs', money(P.fixed), money(Math.max(0, P.fixed - P.deficit)), above ? '–' : `−${money(P.fixedCut)} (${pcv(P.fixedCutPct)})`, ok(P.fixedCut <= P.fixed)]);
    if (P.mix && !above) rows.push(['Mixed plan: food cost to target, then more sales', '', P.mix.sales == null ? NR : `${money(P.net + P.mix.sales)} Net Sales`, P.mix.sales == null ? '–' : `saves ${money(P.mix.saving)}, then +${pcv(P.mix.salesUpPct)} sales`, P.mix.sales == null ? 'No' : '<b>Yes</b>']);
  }
  const strip = h => String(h).replace(/<[^>]*>/g, '');
  const tb = $('#be-levers');
  if (tb) tb.innerHTML = rows.length
    ? `<table class="fe-table" id="be-levers-t"><thead><tr><th scope="col">Lever</th><th scope="col" class="num">Today</th><th scope="col" class="num">Needed</th><th scope="col" class="num">Change</th><th scope="col">Closes the gap alone?</th></tr></thead><tbody>${rows.map(r => `<tr><td>${esc(r[0])}</td><td class="num">${r[1]}</td><td class="num">${r[2]}</td><td class="num">${r[3]}</td><td>${r[4]}</td></tr>`).join('')}</tbody></table>`
      + `<p class="muted small">EBITDA for the dates: ${money(P.ebitda)}. ${above ? `Sales could fall ${pcv(P.safety)} before break-even.` : `The gap to close: ${money(P.deficit)} of EBITDA.`}</p>`
    : '<p class="muted small">No Net Sales in these dates.</p>';
  const csvBtn = document.querySelector('#page-breakeven [data-csv="levers"]');
  if (csvBtn) csvBtn.onclick = () => feCsvDownload(`break-even-levers-${from}-${to}.csv`, ['Lever', 'Today', 'Needed', 'Change', 'Closes the gap alone'], rows.map(r => r.map(strip)));

  // Last 6 months, group level: Net Sales a day vs break-even a day.
  const months = FHEntries.monthsBetween(FHEntries.addMonths(feToday().slice(0, 7), -5), feToday().slice(0, 7)).filter(m => m >= '2026-08');
  // The month in progress counts complete days only, as the tiles do (its
  // last bar set a whole day of fixed costs against part of today's sales).
  const T = feEnsureMonths(months) ? months.filter(m => m !== feToday().slice(0, 7) || feToday().slice(8) !== '01').map(m => {
    const cur = m === feToday().slice(0, 7);
    const s = cur ? Object.assign(beStatement(m + '-01', feToday(), 'All').H, { partial: true }) : finMonthStatement(m);
    const d = cur ? +feToday().slice(8) - 1 : FHEntries.daysInMonth(m);
    const p = FHPnl.breakEvenPlan(s, { days: d });
    return { label: feMonthName(m) + (s.partial ? ' (to date)' : '') + (s.official ? ' (mgmt)' : s.flash ? ' (flash est.)' : ''), net: p ? p.netPerDay : null, be: p ? p.bePerDay : null };
  }) : [];
  if (!T.length) mk('c-be-trend', { __empty: true, __emptyText: 'Loading the finance months…' });
  else lineChart('c-be-trend', T.map(t => t.label), [
    { name: 'Net Sales a day', color: Y, data: T.map(t => t.net) },
    { name: 'Break-even a day', color: '#e53935', data: T.map(t => t.be) }
  ], { fmt: money });
}

// The statement break-even works from: complete days only, so a range that
// reaches today stops at yesterday (shared with Finance Overview's gap tile).
function beStatement(from, rangeTo, loc = S.f.location) {
  const today = feToday();
  const cut = rangeTo >= today && from < today;
  const to = cut ? addDays(today, -1) : rangeTo;
  // 'All' (the trend's group-level bars) must not read the Branch pick.
  const hl = fbHeadline(from, to, { completeDays: cut, group: pcAll(loc) });
  const offE = hl ? hl.m : null;
  const st = pnlStatement(loc, from, to, offE ? offE.depreciation : null);
  return { to, cut, hl, offE, st, H: offE ? FHPnl.fromStatements(offE) : st };
}
