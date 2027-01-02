// ---------- Finance Overview (#finance) ----------
// The landing page of Finance: the same statement as Profit & Loss (FHPnl)
// for the dates, cash and working capital as of today, and everything that
// needs attention, each opening its page.
const FIN = { cache: {} };
function finMonthStatement(m, loc) {
  // A whole month (to today for the current one): management accounts where
  // they cover it, else the dashboard build-up. Cached per data version.
  const grp = loc == null || loc === 'All';
  const key = [m, grp ? 'All' : JSON.stringify(loc), FE.ver, S.dataVer, (FB.docs.statements && FB.docs.statements.savedAt) || 0, JSON.stringify(prProvision(m))].join('|');
  if (FIN.cache[key]) return FIN.cache[key];
  const today = feToday(), end = `${m}-${pad(FHEntries.daysInMonth(m))}`;
  const to = end < today ? end : today;
  // A Branch pick has no management accounts: that kitchen's own build-up.
  const hl = grp ? fbHeadline(m + '-01', to, { group: true }) : null;
  const st = hl ? FHPnl.fromStatements(hl.m) : pnlStatement(grp ? 'All' : loc, m + '-01', to, null);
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
  // Same complete-days statement as the Break-even page, so both show one gap.
  const beS = (to >= feToday() && from < feToday()) ? beStatement(from, to).H : H;
  const be = beS.ratios.breakEven, beNet = beS.lines.net;
  kpis('kpi-finance', [
    ['EBITDA', money(L.ebitda) + badge, false, () => show('ebitda'), false, FHMetrics.tip('EBITDA') + fw + ' Click for the full statement.', 'nav'],
    ['EBITDA Margin %', pcv(R.ebitdaPct) + badge, false, () => show('ebitda'), false, FHMetrics.tip('EBITDA Margin %') + fw, 'nav'],
    ...(meS ? [['Projected Month-End EBITDA', money(meS.lines.ebitda), false, () => show('ebitda'), false, FHMetrics.tip('Projected Month-End EBITDA') + ` Net Sales projected by weekday: ${money(meS.lines.net)}.`, 'nav']] : []),
    ['Net Sales', money(L.net) + badge, false, () => show('ebitda'), false, FHMetrics.tip('Net Sales'), 'nav'],
    ['Gross Profit %', pcv(R.gpPct) + badge, false, () => show('ebitda'), false, FHMetrics.tip('Gross Profit %'), 'nav'],
    ['Contribution %', pcv(R.cmPct) + badge, false, () => show('ebitda'), false, FHMetrics.tip('Contribution %'), 'nav'],
    ['Prime Cost %', pcv(R.primePct) + badge, false, () => show('ebitda'), false, FHMetrics.tip('Prime Cost %'), 'nav'],
    ['Net Sales vs Target', tgt && groupAll ? pc(st.lines.net / tgt, 1) : '–', false, () => show('targets'), false, tgt && groupAll ? `${money(st.lines.net)} (orders, as on Targets) of ${money(tgt)}: the company Net Sales target for these dates (monthly target × days ÷ days in month; Targets & Growth). Click to open Targets.` : 'No company Net Sales target for these months (set it on Targets & Growth), or a Branch filter is set (targets are company-wide).', 'nav'],
    ['Break-even Gap', be == null ? 'not reachable' : money(be - beNet) + badge, false, () => show('ebitda'), false, FHMetrics.tip('Break-even Gap') + (be == null ? ' Contribution is negative, so no sales level covers the fixed costs at this margin.' : ` Break-even ${money(be)} for these dates (complete days); ${be > beNet ? 'more' : 'less'} Net Sales than now.`), 'nav'],
    ['Cash at Bank', bank == null ? '–' : money(bank), false, zHas ? () => openAccountingCashDrillModal() : null, false, FHMetrics.tip('Cash at Bank'), 'drill'],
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
  const two = fbTwoFigures(hl, H, st);
  if (two) add('warn', two.trim(), 'ebitda');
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

  // This period vs the last closed month, line by line; a period that is that
  // month (or earlier) is set against the month before it, not against itself.
  const cmpM = from.slice(0, 7) <= lastClosed ? FHEntries.addMonths(from.slice(0, 7), -1) : lastClosed;
  const lc = finMonthStatement(cmpM, S.f.location);
  const ct = $('#finCompare');
  if (ct) {
    const cur = FHPnl.rows(H), prev = FHPnl.rows(lc);
    const sign = r => (r.kind === 'cost' ? '(−) ' : r.kind === 'sub' || r.kind === 'total' ? '= ' : '');
    ct.innerHTML = `<thead><tr><th scope="col">Line</th><th scope="col" class="num">${esc(shortDay(from))} – ${esc(shortDay(to))}</th><th scope="col" class="num">%</th><th scope="col" class="num">${esc(feMonthName(cmpM))}${lc.official ? ' ' + fbBadge : lc.flash ? ' ' + fbFlashBadge : ''}</th><th scope="col" class="num">%</th><th scope="col" class="num" title="Change in share of Net Sales, percentage points">Δ % pts</th></tr></thead><tbody>${
      cur.filter(r => r.value != null || prev.find(p => p.k === r.k).value != null).map(r => { const p = prev.find(x => x.k === r.k); const dp = r.pct != null && p.pct != null && r.k !== 'net' ? (r.pct - p.pct) * 100 : null; const good = dp == null ? '' : (r.kind === 'cost' ? dp <= 0 : dp >= 0) ? 'fe-ok' : 'fe-bad'; return `<tr class="${r.kind === 'sub' || r.kind === 'total' ? 'fe-total' : ''}"><td>${sign(r)}${esc(r.label)}</td><td class="num">${r.value == null ? '–' : money(r.value)}</td><td class="num muted">${r.pct == null ? '' : pc(r.pct, 1)}</td><td class="num">${p.value == null ? '–' : money(p.value)}</td><td class="num muted">${p.pct == null ? '' : pc(p.pct, 1)}</td><td class="num ${Math.abs(dp || 0) >= 0.05 ? good : ''}">${dp == null ? '' : (dp > 0 ? '+' : '') + dp.toFixed(1)}</td></tr>`; }).join('')
    }</tbody>`;
  }
  // Last 6 months: Net Sales, contribution and EBITDA.
  const months = FHEntries.monthsBetween(FHEntries.addMonths(feToday().slice(0, 7), -5), feToday().slice(0, 7)).filter(m => m >= '2026-08');
  const ready2 = feEnsureMonths(months);
  const T = ready2 ? months.map(m => finMonthStatement(m, S.f.location)) : [];
  if (!T.length) mk('c-fin-trend', { __empty: true, __emptyText: 'Loading the finance months…' });
  else lineChart('c-fin-trend', T.map(t => feMonthName(t.month) + (t.partial ? ' (to date)' : '') + (t.official ? ' (mgmt)' : t.flash ? ' (flash est.)' : '')), [
    { name: 'Net Sales', color: Y, data: T.map(t => t.lines.net) },
    { name: 'Contribution', color: '#43a047', data: T.map(t => t.lines.contribution) },
    { name: 'EBITDA', color: BLUE, data: T.map(t => t.lines.ebitda) }
  ], { fmt: money });
}

