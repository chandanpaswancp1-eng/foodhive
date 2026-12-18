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
    ['Net Sales vs Target', tgt && groupAll ? pc(L.net / tgt, 1) : '–', false, () => show('targets'), false, tgt && groupAll ? `${money(L.net)} of ${money(tgt)}: the company Net Sales target for these dates (monthly target × days ÷ days in month; Targets & Growth). Click to open Targets.` : 'No company Net Sales target for these months (set it on Targets & Growth), or a Branch filter is set (targets are company-wide).', 'nav'],
    ['Break-even Gap', be == null ? 'not reachable' : money(be - L.net) + badge, false, () => show('ebitda'), false, FHMetrics.tip('Break-even Gap') + (be == null ? ' Contribution is negative, so no sales level covers the fixed costs at this margin.' : ` Break-even ${money(be)} for these dates; ${be > L.net ? 'more' : 'less'} Net Sales than now.`), 'nav'],
    ['Cash at Bank', bank == null ? '–' : money(bank), false, zHas ? () => openAccountingCashDrillModal('bank') : null, false, FHMetrics.tip('Cash at Bank'), 'drill'],
    ['Aggregator Receivable', f.recv.expectedAll ? money(recvBal) : '–', false, () => show('acctsales'), false, FHMetrics.tip('Aggregator Receivable') + ' Click for Cash & Receivables.', 'nav'],
    ['Days Sales Outstanding', d.days == null ? '–' : `${d.days.toFixed(1)} days`, false, () => show('acctsales'), false, FHMetrics.tip('Days Sales Outstanding'), 'nav'],
    ['Overdue to Suppliers', pay ? money(pay.overdue) : '–', false, () => show('payables'), false, FHMetrics.tip('Overdue to Suppliers') + (pay ? ` ${money(pay.open)} open in all.` : ''), 'nav'],
    ['Stock on Hand', f.cg.closing != null ? money(f.cg.closing) + (f.cg.stockPartial ? '<div class="muted small">not every kitchen counted at both month-ends</div>' : '') : '–', false, () => show('inventory'), false, FHMetrics.tip('Stock on Hand') + (f.cg.closing != null ? '' : ' No month-end count in the dates yet.'), 'nav']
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
  const tie = fbRevenueTieOut();
  if (tie && !tie.ok) add('bad', `Management accounts revenue for ${feMonthName(tie.month)} is ${money(tie.statement)} but the orders give ${money(tie.orders)} (${pc(Math.abs(tie.pct), 1)} ${tie.gap > 0 ? 'lower' : 'higher'}). Check that the statement covers the whole month before relying on its EBITDA.`, 'sources');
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
    ct.innerHTML = `<thead><tr><th scope="col">Line</th><th scope="col" class="num">${esc(shortDay(from))} – ${esc(shortDay(to))}</th><th scope="col" class="num">%</th><th scope="col" class="num">${esc(feMonthName(lastClosed))}${lc.official ? ' ' + fbBadge : lc.flash ? ' ' + fbFlashBadge : ''}</th><th scope="col" class="num">%</th><th scope="col" class="num" title="Change in share of Net Sales, percentage points">Δ % pts</th></tr></thead><tbody>${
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
    ['Budget Variance', bva.budget ? (bva.variance > 0 ? '+' : '') + `<span>${money(bva.variance)}</span>` : '–', false, feScroll('exBudget'), false, FHMetrics.tip('Budget Variance') + ' ' + basisNote, 'nav'],
    ['Categories Over Budget', bva.budget ? `${over.length} / ${bva.rows.filter(r => r.budget != null).length}` : '–', false, feScroll('exBudget'), false, over.length ? 'Over: ' + over.map(r => `${r.category} ${money(r.variance)}`).join(', ') : 'No category is over its budget or baseline.', 'nav'],
    ['Total Expenses', money(f.expTotal) + (f.estExp ? ' <small class="kv-note">est.</small>' : ''), false, () => feDrillProfit(f), false, FHMetrics.tip('Total Expenses') + ` ${money(f.enteredExp)} typed${S.f.location === 'All' ? ' (Group / head-office rows included)' : ''}, ${money(f.zohoExpTotal)} from Zoho, ${money(f.payrollTotal)} payroll.`, 'drill'],
    ['Expense % of Net Sales', f.net ? pc(f.expTotal / f.net, 1) : '–', false, () => feDrillProfit(f), false, FHMetrics.tip('Expense % of Net Sales'), 'drill'],
    ['Payroll', f.payrollTotal ? money(f.payrollTotal - f.provisionTotal) : '–', false, () => feDrillPayroll(f), false, FHMetrics.tip('Payroll') + ' Click for each month.', 'drill'],
    ['Staff Provisions', f.provisionTotal ? money(f.provisionTotal) : '–', false, () => feDrillPayroll(f), false, FHMetrics.tip('Staff Provisions') + ' Gratuity and leave accrued in the dates, from the HR roster; included in Total Expenses and Operating Profit.', 'drill'],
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
    bt.innerHTML = `<thead><tr><th scope="col">Category</th><th scope="col">What's in it</th><th scope="col">P&amp;L line</th><th scope="col" class="num">Monthly</th><th scope="col" class="num">Budget (dates)</th><th scope="col" class="num">Actual</th><th scope="col" class="num">Variance</th><th scope="col" class="num">Var %</th><th scope="col" style="width:22%">Actual vs budget</th></tr></thead><tbody>${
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
    options: baseOpts({ plugins: { legend: { display: true, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 12 } } }, tooltip: Object.assign({}, pbiTooltip, { callbacks: { label: c => `${c.dataset.label}: ${feAmt(c.raw)}` } }) },
      scales: { x: { ...gridless, ticks: { font: { size: 12 } } }, y: { beginAtZero: true, ticks: { callback: money, maxTicksLimit: 5 }, grid: { color: '#eee' } } } })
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
  body.innerHTML = `<form class="fe-form" id="exBudForm" novalidate><table class="fe-table"><thead><tr><th scope="col">Category</th><th scope="col" class="num">Monthly budget (AED, ex-VAT)</th><th scope="col" class="num muted">Baseline</th></tr></thead><tbody>${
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
    ['Operating Profit', f.opProfit == null ? '–' : money(f.opProfit) + (f.cg.estimated || f.estExp ? ' <small class="kv-note">est.</small>' : ''), false, () => feDrillProfit(f.partial ? fAll : f), false, f.partial ? `Profit needs every cost, so it is not shown for one ${f.sel.tender ? 'tender' : 'expense category'}. Clear the selection to see it.` : `Net Sales ${money(f.net)} − aggregator costs ${money(f.commission)} (commission, Keeta subsidy, Careem marketing, fixed fees) − cost of goods ${money(f.goods)} (Procurement page, ${f.cg.basis} basis${f.cg.estimated ? `; ${money(f.cg.estimated)} estimated at ${pc(FE.settings.foodCostTarget, 0)} of sales where no purchases are entered` : ''}) − expenses ${money(f.expTotal)} (payroll included${f.estExp ? `; ${money(f.estExp)} of it estimated: regular monthly costs Zoho has not booked for the month, at the median of their last 3 bookings` : ''}) This is the dashboard build-up; Management Accounts (next tile) uses the accounts' own basis, so the two can differ..${(() => { const hq = sum(f.exp.filter(x => x.location === 'Group'), x => x.amount || 0); return hq && S.f.location === 'All' ? ` The MC | JD figures below leave out head-office (Group) costs of ${money(hq)}, which count only in the company total, so they do not add up to it.` : ''; })()} Click for the breakdown.`, 'drill'],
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
      plugins: { legend: { display: true, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 12 } } },
        tooltip: Object.assign({}, pbiTooltip, { callbacks: { label: c => `${c.dataset.label}: ${feAmt(c.raw)}`, footer: items => { const d = days[items[0].dataIndex]; return 'Variance: ' + feAmt(byDay[d].d - byDay[d].s) + '\nClick to show this day only'; } } }) },
      // Anywhere in a day's column hovers and clicks that day.
      interaction: { mode: 'index', intersect: false },
      scales: { x: { ...gridless, ticks: { font: { size: 12 }, maxRotation: 0, autoSkip: true } }, y: { beginAtZero: true, ticks: { callback: money, maxTicksLimit: 5 }, grid: { color: '#eee' } } }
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
    const recvCaption = `<caption class="fe-cap small muted">One column per aggregator for the sales in the range, ex-VAT. ${chkText}</caption>`;
    const T = FHCommission.PAYOUT_TERMS;
    const AG = ['Talabat', 'Deliveroo', 'Keeta 2.0', 'Careem', 'Noon'];
    // Gross and discount from the orders (receipt and discount are VAT-inclusive, so ÷ 1.05);
    // commission is the contract commission from platformCosts (ex-VAT); expected, received
    // and payout cycle come from FHEntries.receivables (fAll.recv).
    const agOrders = feOrders().filter(o => !o.cancelled && AG.includes(o.channel));
    const agCost = platformCosts(agOrders, S.f.from, S.f.to).byCh || {};
    const cols = AG.map(name => {
      const rs = agOrders.filter(o => o.channel === name);
      const c = ch.find(x => x.channel === name) || {};
      const gross = rs.reduce((a, o) => a + (+o.receiptTotal || 0), 0) / 1.05;
      const disc = rs.reduce((a, o) => a + (+o.discount || 0), 0) / 1.05;
      const commission = (agCost[name] && agCost[name].commission) || 0;
      const sum = FHEntries.receivableSummary(c);
      return { name, gross, disc, net: gross - disc, commission, cycle: T[name] ? T[name].label : '–', expected: sum.expected, received: sum.received, still: sum.stillToReceive, notTracked: sum.notTracked, next: sum.nextDue };
    });
    // The channel picked on this table (header click or the select) narrows it to one column.
    const chPick = AG.includes(sel.tender) ? sel.tender : null;
    const shown = chPick ? cols.filter(c => c.name === chPick) : cols;
    const sumOf = k => shown.reduce((a, c) => a + (c[k] || 0), 0);
    const money = v => (Math.abs(v) > 0.005 ? feAmt(v) : '–');
    const rowDef = [
      ['Gross Sales', 'gross', 'Receipt (VAT-inclusive) of non-cancelled orders ÷ 1.05'],
      ['Discount', 'disc', 'Discount of those orders ÷ 1.05'],
      ['Net Sales', 'net', 'Gross Sales − Discount'],
      ['Contract rate on base', 'rate', 'Commission plus payment fee the contract charges on the base (Platform Costs rate card)'],
      ['Commission as per contract', 'commission', 'Contract commission on Net Sales (Platform Costs, ex-VAT)'],
      ['Payout cycle as per contract', 'cycle', 'FHCommission.PAYOUT_TERMS: the contract payout cycle (observed where the contract gives no day count)'],
      ['Expected Amount', 'expected', 'Every sale in the range (ex-VAT): customer-paid − platform costs (bank-settled where known) − VAT on fees'],
      ['Amount Received', 'received', 'Payouts matched to these sales (Finance workbook settlements, mailbox, portal, Zoho or typed)'],
      ['Still to receive', 'still', 'Expected for sales with a tracked payout period − Amount Received: the Outstanding tile. Never negative'],
      ['Not tracked (no payout recorded yet)', 'notTracked', 'Sales after the platform\'s last recorded payout. They cannot be matched to a payout yet, so they are not counted as owed'],
      ['Next payout date', 'next', 'Earliest contract due date of the sales still to receive'],
    ];
    const cellOf = (c, k) => {
      if (k === 'cycle') return `<td class="small">${esc(c.cycle)}</td>`;
      if (k === 'rate') { const t = FHCommission.contractTerms(c.name, contractAt(), null, 'Motor City'); return `<td class="num" title="${esc(contractTip(t))}">${contractLabel(t)}</td>`; }
      if (k === 'next') return `<td class="num">${c.next ? shortDay(c.next.date) : '–'}</td>`;
      return `<td class="num">${money(c[k])}</td>`;
    };
    const nextDates = shown.map(c => c.next && c.next.date).filter(Boolean).sort();
    const earliestNext = nextDates[0] || null;
    const headCells = shown.map(c => `<th scope="col" class="num fe-click${sel.tender === c.name ? ' fe-on' : ''}" data-k="${esc(c.name)}" title="Show only ${esc(c.name)} in the tables below">${esc(c.name)}</th>`).join('');
    const bodyRows = rowDef.map(([label, k, tip]) => {
      const totalCell = k === 'cycle' || k === 'rate' ? '<td></td>' : k === 'next' ? `<td class="num"><b>${earliestNext ? shortDay(earliestNext) : '–'}</b></td>` : `<td class="num"><b>${money(sumOf(k))}</b></td>`;
      return `<tr><td title="${esc(tip)}">${esc(label)}</td>${shown.map(c => cellOf(c, k)).join('')}${totalCell}</tr>`;
    }).join('');
    // Still to receive must equal the Outstanding tile (checked on the whole table only, not one aggregator).
    const totalCheck = chPick || Math.abs(sumOf('still') - (fAll.recv.outstanding || 0)) <= 0.01 ? '' : ' <span class="fe-warn">Still to receive does not equal the Outstanding tile.</span>';
    rt.innerHTML = `${recvCaption}<thead><tr><th scope="col">Aggregator</th>${headCells}<th scope="col" class="num">Total</th></tr></thead><tbody>${bodyRows}`
      + `<tr><td colspan="${shown.length + 2}" class="small muted fe-recv-note">Payout dates follow the contracts: Deliveroo weekly (Mon–Sun), paid within 2 business days; Careem weekly; Noon fortnightly; Keeta for 1–7, 8–14, 15–21 and 22–month end, paid within 4 business days (General Terms). Talabat (not in its LOA) pays twice a week, Sat–Mon and Tue–Fri runs about 3 days later, as its payment emails show. Received counts payouts recorded in Zoho or typed under Entries → Aggregator payouts${ut ? `; Zoho's bookkeeping of aggregator transfers stopped on 7 Oct and Jaddaf's payouts were never booked, so later sales past their payout date show as "Due, not recorded" until the payouts are booked or typed` : ''}. Expected payouts are estimates: statements also carry refunds and adjustments.${totalCheck}</td></tr></tbody>`;
    $$('th.fe-click', rt).forEach(th => { th.onclick = () => feSelect('acctsales', 'tender', th.dataset.k); });
    const pick = $('#fe-recv-ch');
    if (pick) {
      pick.innerHTML = '<option value="">All aggregators</option>' + AG.map(n => `<option value="${esc(n)}"${chPick === n ? ' selected' : ''}>${esc(n)}</option>`).join('');
      pick.onchange = () => feSelect('acctsales', 'tender', pick.value || null);
    }
  }

  // Each contract payout period: what was received against its sales and what
  // is still to come, with the payout due date (FHEntries.receivables periods).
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
    pt.innerHTML = `${pCaption}<thead><tr><th scope="col">Aggregator</th><th scope="col">Branch</th><th scope="col">Sales period</th><th scope="col">Payout cycle</th><th scope="col">Payout due</th><th scope="col" class="num">Orders</th><th scope="col" class="num">Expected</th><th scope="col" class="num">Received</th><th scope="col" class="num">Still to come</th><th scope="col" class="num">Not tracked</th><th scope="col">Status</th></tr></thead><tbody>${rows || '<tr><td colspan="11" class="muted small">No aggregator sales in the range.</td></tr>'}${total}</tbody>`;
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
  // The channel picked in Aggregator Receivables: its transactions under the table.
  const chanPick = FHEntries.AGGREGATORS.includes(sel.tender) ? sel.tender : null;
  feChannelTx(fAll, chanPick, expectedFor, fAll.recv.periods || [], chanPick ? (fAll.recv.channels || []).find(x => x.channel === chanPick) || {} : null);
  // One tab per aggregator inside Aggregator payouts (user, 5 Dec 2026):
  // All, then each channel with its payouts in the range, plus that
  // channel's receivables (contract payout terms) above its table.
  const chans = FHEntries.AGGREGATORS;
  if (FE.payCh && !chans.includes(FE.payCh)) FE.payCh = null;
  const payShown = FE.payCh ? payRows.filter(p => p.channel === FE.payCh) : payRows;
  feSection('acct', 'payouts', payShown, [
    { label: 'Expected', val: p => feAmt(expectedFor(p)), tip: 'Expected payout for the sales period: sales after platform costs, ex-VAT' },
    { label: 'Difference', val: p => feVar(p.received - expectedFor(p)), tip: 'Received − Expected. Negative: less received than expected; positive: more' }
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
      box.innerHTML = `<b>${esc(FE.payCh)}</b>${t ? ` · ${esc(t.label)}` : ''}${t && t.basis ? ` <span class="small" title="${esc(t.basis)}">(${t.contracted === false ? 'not in the contract' : 'contract'})</span>` : ''} · ${hrDate(fAll.from)} – ${hrDate(fAll.to)}: ` + (c ? [
        `expected payout ${money(c.expectedAll)}`, `received ${money(sum(payShown, p => p.received || 0))}`,
        c.outstanding ? `outstanding ${money(c.outstanding)}` : '', c.dueUnrecorded ? `<span class="fe-warn">due, not recorded ${money(c.dueUnrecorded)}</span>` : '',
        c.notYetDue ? `not yet due ${money(c.notYetDue)}` : '', c.nextDue ? `next payout ${shortDay(c.nextDue.date)}: ${money(c.nextDue.amount)}` : '',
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

