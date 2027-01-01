// ================= PAGE 7: COMMISSION =================
// Shared by renderCommission() and the "Blended Commission %" drill-down
// modal, so the two can never drift apart -- both read FHCommission's
// contracted per-channel rates through this one place.
// Aggregator costs the signed contracts charge (public/commission.js): per
// order commission + Keeta delivery subsidy + Careem marketing commitment, and
// fixed monthly fees (Deliveroo platform fee, Talabat subscription) for the
// dates, kitchens and channels. Every profit figure uses this (one profit
// everywhere). Fixed fees cannot be split by brand: none under a brand filter.
const pcAll = v => !v || v === 'All' || (Array.isArray(v) && !v.length);
const pcList = v => (pcAll(v) ? null : [].concat(v));
// Aggregator and payment costs for profit, the one place every page takes
// them from. Parts (each ex-VAT; they add up to total):
//  - commission, subsidy, marketing: the signed contracts, every order;
//  - above: where a bank settlement covers the order (Motor City; Finance
//    workbooks), what the platform actually kept less the contract parts:
//    marketing (Talabat CPC / Super Saver / Pro), ads, adjustments. Days after
//    the last settlement use the platform's last three runs (bankEst);
//  - card: acquiring fee on own-channel card sales (1.62%, Rates sheet);
//  - adjust: one-off deductions between runs (Talabat registration fees);
//  - fixed: monthly fees not already netted from a settlement.
// Without the workbooks it is the contract model alone, as before.
// Platform tax invoices from the mailbox (FHBooks.mailCharges, document
// agg_mailbox.json): a platform's month is spread over that month's orders by
// customer-paid value across both kitchens and every brand, so a filter, a
// kitchen or part of a month takes its share. Cached per save and order count.
const MAILC = { key: '', charges: {}, base: {} };
const mailPaid = o => (o.receiptTotal || 0) - (o.discount || 0);
function mailChargeInfo() {
  const doc = fbDoc('mail');
  const key = [(FB.docs.mail && FB.docs.mail.savedAt) || 0, S.dataVer].join('|');
  if (MAILC.key !== key) Object.assign(MAILC, FHPnlFigures.mailIndex(doc, S.orders, dkey), { key });
  return MAILC;
}
// This order's share of its platform's invoiced month, or null.
function mailShare(o) {
  return FHPnlFigures.mailShareOf(mailChargeInfo(), o, dkey);
}
// Page context for the shared profit figures (public/pnl-figures.js).
function pcCtx() {
  return { settlements: fbDoc('settlements'), rates: fbDoc('rates'), mail: mailChargeInfo(), mailDoc: fbDoc('mail'), portal: fbDoc('portal'), orders: S.orders, dkey, filters: S.f, today: feToday() };
}
function platformCosts(orders, from, to, opts = {}) {
  return FHPnlFigures.platformCosts(orders, from, to, opts, pcCtx());
}
const pcRange = () => [S.f.from, S.f.to];
// Platform cost rate per channel for Targets & Growth: what each platform
// actually cost (platformCosts: invoices, bank settlements, contracts, fees)
// ÷ its Net Sales over the 30 days to `latest`. A channel with fewer than 20
// orders there keeps its contract rate. Cached per day and data version.
const GROWTH_RATES = {};
function growthCostRates(latest, channels) {
  const from = FHGrowth.addDaysKey(latest, -29);
  const key = [latest, S.dataVer, FE.ver, (FB.docs.mail && FB.docs.mail.savedAt) || 0, (FB.docs.settlements && FB.docs.settlements.savedAt) || 0].join('|');
  if (GROWTH_RATES.key !== key) {
    const A = S.orders.filter(o => { const d = dkey(o.receivedAt); return d >= from && d <= latest; });
    // Company-wide: Targets shows no Branch, Brand or Channel control.
    const pcs = platformCosts(A, from, latest, { locs: null, channels: null, brand: 'All' });
    const net = {}, n = {};
    A.filter(o => !o.cancelled).forEach(o => { net[o.channel] = (net[o.channel] || 0) + (o.netSales || 0); n[o.channel] = (n[o.channel] || 0) + 1; });
    const out = {};
    Object.keys(pcs.byCh || {}).forEach(ch => {
      const c = pcs.byCh[ch];
      const total = c.commission + c.subsidy + c.marketing + (c.cancel || 0) + (c.above || 0) + (c.aboveEst || 0) + (c.card || 0) + (c.adjust || 0) + (c.fixed || 0);
      if ((n[ch] || 0) >= 20 && net[ch] > 0) out[ch] = total / net[ch];
    });
    GROWTH_RATES.key = key; GROWTH_RATES.val = out;
  }
  const asOfMs = Date.parse(latest + 'T23:59:59+04:00');
  return Object.fromEntries((channels || []).map(ch => [ch, GROWTH_RATES.val[ch] != null ? GROWTH_RATES.val[ch] : FHCommission.rateForChannel(ch, asOfMs)]));
}
function commissionChannelAgg() {
  const A = base('commission'), O = A.filter(o => !o.cancelled);
  const net = sum(O, o => o.netSales);
  const gross = sum(O, o => o.receiptTotal);
  const pcs = platformCosts(A, ...pcRange());
  const groups = new Map(groupBy(O, o => o.channel).map(g => [g.k, g.rows]));
  Object.keys(pcs.byCh).forEach(k => { if (!groups.has(k)) groups.set(k, []); });
  const chanAgg = [...groups.entries()].map(([k, rows]) => {
    const cNet = sum(rows, o => o.netSales), c = pcs.byCh[k] || { commission: 0, subsidy: 0, marketing: 0, cancel: 0, above: 0, card: 0, adjust: 0, fixed: 0, bankActual: 0, bankEst: 0, contractOfBank: 0 };
    const total = c.commission + c.subsidy + c.marketing + (c.cancel || 0) + (c.above || 0) + (c.aboveEst || 0) + (c.card || 0) + (c.adjust || 0) + c.fixed;
    return { k, netSales: cNet, base: cNet * FHCommission.BASE_VAT, commission: c.commission, subsidy: c.subsidy, marketing: c.marketing, cancel: c.cancel || 0, above: c.above || 0, card: c.card || 0, adjust: c.adjust || 0, fixed: c.fixed, bankActual: c.bankActual || 0, bankEst: c.bankEst || 0, aboveEst: c.aboveEst || 0, contractOfBank: c.contractOfBank || 0, contractActual: c.contractActual || 0, salesActual: c.salesActual || 0, salesEst: c.salesEst || 0, nActual: c.nActual || 0, nEst: c.nEst || 0, invoiced: c.invoiced || 0, contractInvoiced: c.contractInvoiced || 0, total, orders: rows.length, effRate: cNet ? total / cNet : 0, commRate: cNet ? c.commission / cNet : 0 };
  });
  return { net, gross, commission: pcs.commission, pcs, total: pcs.total, chanAgg };
}

// Bank settlements vs contract, per platform (Motor City orders the
// settlements cover, for the dates and filters): sales, what the platform
// kept, the contract's figure for the same orders and the gap; days after the
// last settlement are estimated at the last three runs' rate.
// Invoiced charges vs contract, per platform and month a tax invoice covers
// (whole month, both kitchens and every brand, whatever the filters), so the
// contracts can be checked against what was actually charged.
function renderCommInvoices(pcs) {
  const el = $('#commInvTable'), panel = el && el.closest('.panel');
  if (!el) return;
  const months = Object.values(pcs.invMonths || {}).sort((a, b) => a.month.localeCompare(b.month) || a.channel.localeCompare(b.channel));
  if (panel) panel.hidden = !months.length;
  if (!months.length) return;
  const fees = FHBooks.feeList(FHCommission.FIXED_FEES, fbDoc('settlements'));
  const rows = months.map(m => {
    const O = S.orders.filter(o => !o.cancelled && o.channel === m.channel && dkey(o.receivedAt).slice(0, 7) === m.month);
    const c = { commission: 0, delivery: 0, marketing: 0 };
    O.forEach(o => { const p = FHCommission.platformParts(o); c.commission += p.commission; c.delivery += p.subsidy; c.marketing += p.marketing; });
    const [y, mo] = m.month.split('-').map(Number), last = new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
    c.subscription = FHCommission.fixedFees(m.month + '-01', last, null, [m.channel], fees).total;
    const P = m.parts, inv = { commission: (P.commission || 0) + (P.payment || 0), delivery: P.delivery || 0, marketing: P.marketing || 0, subscription: P.subscription || 0, oneoff: (P.registration || 0) + (P.compensation || 0) + (P.other || 0) };
    const ti = inv.commission + inv.delivery + inv.marketing + inv.subscription + inv.oneoff, tc = c.commission + c.delivery + c.marketing + c.subscription;
    return { m, n: O.length, paid: sum(O, mailPaid), net: sum(O, o => o.netSales), inv, c, ti, tc };
  });
  const pair = (i, c) => `<td class="num">${money(i)}</td><td class="num muted">${money(c)}</td>`;
  const flag = (i, c) => { const g = c ? (i - c) / c : null; return g == null ? '<span class="muted">–</span>' : Math.abs(g) > 0.05 ? `<span class="fe-badge ${g > 0 ? 'bad' : 'ok'}">${g > 0 ? '+' : ''}${pc(g, 1)}</span>` : '<span class="fe-badge ok">within 5%</span>'; };
  el.innerHTML = `<thead><tr><th scope="col">Month</th><th scope="col">Channel</th><th scope="col" class="num">Orders</th><th scope="col" class="num">Net Sales</th><th scope="col" class="num" title="Commission + card, cash-handling and credit charges, as invoiced">Commission &amp; payment</th><th scope="col" class="num muted">contract</th><th scope="col" class="num">Delivery</th><th scope="col" class="num muted">contract</th><th scope="col" class="num" title="Premium placement, Super Saver, sponsored deals, banners (Careem's 4% under contract)">Marketing</th><th scope="col" class="num muted">contract</th><th scope="col" class="num">Subscription</th><th scope="col" class="num muted">contract</th><th scope="col" class="num" title="Registration, customer compensation and any other invoice">One-off</th><th scope="col" class="num">Total invoiced</th><th scope="col" class="num muted">contract</th><th scope="col" class="num">% of Net Sales</th><th scope="col">Invoiced vs contract</th></tr></thead><tbody>` +
    rows.map(r => `<tr><td>${esc(r.m.month)}</td><td><b>${esc(r.m.channel)}</b></td><td class="num">${cnt(r.n)}</td><td class="num">${money(r.net)}</td>${pair(r.inv.commission, r.c.commission)}${pair(r.inv.delivery, r.c.delivery)}${pair(r.inv.marketing, r.c.marketing)}${pair(r.inv.subscription, r.c.subscription)}<td class="num">${money(r.inv.oneoff)}</td><td class="num"><b>${money(r.ti)}</b></td><td class="num muted">${money(r.tc)}</td><td class="num">${r.net ? pc(r.ti / r.net, 1) : '–'}</td><td>${flag(r.ti, r.tc)} <span class="muted small">commission ${flag(r.inv.commission, r.c.commission)}</span></td></tr>`).join('') +
    `</tbody><tfoot><tr><td colspan="17" class="muted small">Invoices are spread over each month's orders by amount paid; on this page the dates, Branch and other filters take their share. VAT on the invoices (5%) is recoverable and left out. Source: ${esc(FHBooks.LABELS.mail)}.</td></tr></tfoot>`;
}
function renderCommBank(chanAgg, pcs) {
  const el = $('#commBankTable'), panel = el && el.closest('.panel');
  if (!el) return;
  if (panel) panel.hidden = !pcs.bank.on;
  if (!pcs.bank.on) return;
  const rows = chanAgg.filter(r => r.nActual || r.nEst).sort((a, b) => (b.bankActual + b.bankEst) - (a.bankActual + a.bankEst));
  const cov = pcs.bank.coveredTo;
  const d = x => (x ? fmtDay(Date.parse(x + 'T12:00:00Z')) : '–');
  const body = rows.map(r => {
    const p = FHBooks.PLATFORM_OF[r.k];
    const gap = r.bankActual - r.contractActual, gp = r.contractActual ? gap / r.contractActual : 0;
    const flag = r.nActual ? (Math.abs(gp) > 0.05 ? `<span class="fe-badge ${gp > 0 ? 'bad' : 'ok'}">${gp > 0 ? '+' : ''}${pc(gp, 1)}</span>` : '<span class="fe-badge ok">within 5%</span>') : '';
    return `<tr><td><b>${esc(r.k)}</b></td><td class="num">${cnt(r.nActual)}</td><td class="num">${money(r.salesActual)}</td><td class="num">${money(r.bankActual)}</td><td class="num">${r.salesActual ? pc(r.bankActual / r.salesActual, 1) : '–'}</td><td class="num">${money(r.contractActual)}</td><td class="num">${money(gap)}</td><td>${flag}</td><td class="num">${cnt(r.nEst)}</td><td class="num">${r.nEst ? money(r.bankEst) : '–'}</td><td>${d(cov[p])}</td></tr>`;
  }).join('');
  const T = k => sum(rows, r => r[k]);
  el.innerHTML = rows.length ? `<thead><tr><th scope="col">Channel</th><th scope="col" class="num">Orders settled</th><th scope="col" class="num">Customer paid</th><th scope="col" class="num">Kept by platform</th><th scope="col" class="num" title="Kept by the platform ÷ what customers paid (receipt − discount, incl. VAT); VAT on Careem, Deliveroo and Noon fees is taken out of the kept figure">% of paid</th><th scope="col" class="num">Contract figure</th><th scope="col" class="num">Above contract</th><th scope="col">Bank vs contract</th><th scope="col" class="num" title="After the last settlement: estimated at the last three runs' rate">Orders after</th><th scope="col" class="num">Estimated</th><th scope="col">Settled to</th></tr></thead><tbody>${body}<tr class="fe-total"><td>Total</td><td class="num">${cnt(T('nActual'))}</td><td class="num">${money(T('salesActual'))}</td><td class="num">${money(T('bankActual'))}</td><td class="num">${T('salesActual') ? pc(T('bankActual') / T('salesActual'), 1) : '–'}</td><td class="num">${money(T('contractActual'))}</td><td class="num">${money(T('bankActual') - T('contractActual'))}</td><td></td><td class="num">${cnt(T('nEst'))}</td><td class="num">${money(T('bankEst'))}</td><td></td></tr></tbody>`
    : '<tbody><tr><td class="muted">No Motor City aggregator orders in these dates fall in or after a bank settlement.</td></tr></tbody>';
}
// Portal vs contract, per aggregator with portal payouts (fin workbooks'
// portal document: what each platform paid out, read from its partner portal).
// Portal deduction = customer paid (receipt − discount) − paid out over the
// portal's own period; contract = the signed rates on the same orders, incl.
// 5% VAT. All branches and every brand, whatever the page filters.
function renderCommPortal() {
  const el = $('#commPortalTable'), panel = el && el.closest('.panel');
  if (!el) return;
  const portal = fbDoc('portal');
  const pays = portal && Array.isArray(portal.payouts) ? portal.payouts : [];
  if (panel) panel.hidden = !pays.length;
  if (!pays.length) return;
  const VAT = 1.05;
  const d = x => (x ? fmtDay(Date.parse(x + 'T12:00:00Z')) : '–');
  const rows = [...new Set(pays.map(p => p.channel))].map(ch => {
    const mine = pays.filter(p => p.channel === ch);
    const from = mine.map(p => p.periodFrom).sort()[0], to = mine.map(p => p.periodTo).sort().slice(-1)[0];
    const paid = sum(mine, p => p.paid);
    const O = S.orders.filter(o => !o.cancelled && o.channel === ch && dkey(o.receivedAt) >= from && dkey(o.receivedAt) <= to);
    const cust = sum(O, o => (o.receiptTotal || 0) - (o.discount || 0));
    const deduction = cust - paid;
    const contract = sum(O, o => FHCommission.platformParts(o).total) * VAT;
    return { ch, from, to, n: O.length, cust, paid, deduction, contract, diff: deduction - contract };
  });
  const tot = k => sum(rows, r => r[k]);
  const cell = (v, fmt) => (v == null || !isFinite(v) ? '–' : fmt(v));
  const diffCell = r => (r.contract ? `${money(r.diff)} <span class="fe-badge ${r.diff > 0 ? 'bad' : 'ok'}">${r.diff > 0 ? '+' : ''}${pc(r.diff / r.contract, 1)}</span>` : money(r.diff));
  el.innerHTML = `<thead><tr><th scope="col">Channel</th><th scope="col">Portal period</th><th scope="col" class="num">Orders</th><th scope="col" class="num">Customer paid</th><th scope="col" class="num">Paid out</th><th scope="col" class="num" title="Customer paid less paid out: what the platform kept">Portal deduction</th><th scope="col" class="num" title="Contract platform cost on the same orders, incl. 5% VAT">Contract (incl. VAT)</th><th scope="col" class="num">Portal − Contract</th></tr></thead>` +
    `<tbody>${rows.map(r => `<tr><td><b>${esc(r.ch)}</b></td><td>${d(r.from)} – ${d(r.to)}</td><td class="num">${cnt(r.n)}</td><td class="num">${money(r.cust)}</td><td class="num">${money(r.paid)}</td><td class="num"><b>${money(r.deduction)}</b></td><td class="num">${money(r.contract)}</td><td class="num">${diffCell(r)}</td></tr>`).join('')}</tbody>` +
    `<tfoot><tr><td colspan="2"><b>Total</b></td><td class="num">${cnt(tot('n'))}</td><td class="num">${money(tot('cust'))}</td><td class="num">${money(tot('paid'))}</td><td class="num"><b>${money(tot('deduction'))}</b></td><td class="num">${money(tot('contract'))}</td><td class="num">${money(tot('diff'))}</td></tr></tfoot>`;
}
// Contract commission + fee on the base as of today (Motor City terms, the standard schedule).
const contractAt = () => Date.parse(feToday() + 'T12:00:00+04:00');
const contractLabel = t => (!t ? '–' : t.fee ? `${pc(t.commission, 0)} + ${pc(t.fee, 0)} = ${pc(t.total, 0)}` : pc(t.total, 0));
const contractTip = t => (t ? [t.base, t.note].filter(Boolean).join('. ') : '');
function renderCommission() {
  const { net, gross, commission, pcs, total, chanAgg } = commissionChannelAgg();
  const perOrderCost = pcs.perOrder; // per-order costs only (fixed fees and one-offs are not in it)
  // Highest-cost = the highest platform cost as a share of that channel's Net
  // Sales (the definition), not the largest AED: a big channel with a low rate
  // should not outrank a small one that costs more per dirham.
  const rated = chanAgg.filter(r => r.netSales > 0);
  const top = rated.slice().sort((a, b) => b.total / b.netSales - a.total / a.netSales)[0];
  const drill = () => openCommissionDrillModal();
  kpis('kpi-commission', [
    ['Net after Per-order Costs', money(net - perOrderCost), false, drill, false, 'Net Sales minus everything the aggregators and the card acquirer keep: what the business keeps before food and operating costs.' + (pcs.bank.on ? ' Motor City orders a bank settlement covers use what the platform actually kept.' : ''), 'drill'],
    ['Total Platform Cost', money(total), false, drill, false, 'Commission + Keeta delivery subsidy + Careem marketing commitment' + (pcs.cancel ? ` + Noon cancellation fees (2% on orders cancelled after acceptance: ${money(pcs.cancel)})` : '') + (pcs.bank.on ? ' + above contract (bank settlements) + card fees + one-off deductions' : '') + ' + fixed monthly fees, ex-VAT. Click for each channel.', 'drill'],
    ['Blended Cost % of Net Sales', net ? pc(total / net, 1) : '–', false, drill, false, 'Total Platform Cost ÷ Net Sales (ex-VAT).', 'drill'],
    ['Commission', money(commission), false, drill, false, 'Commission and payment / processing fees at the signed contract rates, charged on the VAT-inclusive order value after your discounts (net sales × 1.05): Talabat 24% + 2%, Deliveroo 0/10/28%, Careem 23% + 2%, Noon 19% + 2%, Keeta 25% (AED 6 minimum) + 2% (Keeta’s base keeps packaging fees; others leave out every charge). A month a platform’s tax invoices cover (Talabat Sep–Nov 2026) uses the invoiced commission and payment charges instead.', 'drill'],
    ['Delivery Subsidies', money(pcs.subsidy), false, drill, false, 'Keeta contract: AED 4 merchant-funded delivery subsidy on each order of AED 25 or more before vouchers, for the first 12 months of each shop (Motor City from 28 Sep 2026, Jaddaf from 16 Nov 2026). Months with Talabat tax invoices add Talabat\u2019s Pro delivery fee.', 'drill'],
    ['Marketing on Platforms', money(pcs.marketing), false, drill, false, 'Careem contract, Schedule 1: 4% of Net Sales a month must be spent on Careem marketing (shortfall is charged). Months with Talabat tax invoices add what Talabat invoiced for premium placement, Super Saver, sponsored deals and banners.', 'drill'],
    ...(pcs.invoiced ? [['Invoiced vs Contract', (() => { const ci = sum(chanAgg, r => r.contractInvoiced || 0), iv = pcs.invoiced; return ci ? (iv >= ci ? '+' : '') + pc((iv - ci) / ci, 1) : '–'; })(), false, () => { const el = $('#commInvTable'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, false, `Orders in months a platform's tax invoices cover (mailbox): commission, payment, delivery and marketing charges invoiced ${money(pcs.invoiced)} against ${money(sum(chanAgg, r => r.contractInvoiced || 0))} under the contracts for the same orders (subscription and one-off invoices left out). See Invoiced charges vs contract below.`, 'drill']] : []),
    // The parts add up to Total Platform Cost: estimates after the last
    // settlement and Noon cancellation fees have their own tiles.
    ...(pcs.cancel ? [['Cancellation Fees', money(pcs.cancel), false, drill, false, 'Noon Annex: 2% on orders cancelled after acceptance, where no bank settlement already covers the order.', 'drill']] : []),
    ...(pcs.aboveEst ? [['Estimated Bank Costs (not yet settled)', money(pcs.aboveEst), false, drill, false, 'Orders after a platform\'s last bank settlement, at the rate of its last three runs, beyond the contract parts. Replaced by the actual cost when the settlement arrives.', 'drill']] : []),
    ...(pcs.bank.on || pcs.above || pcs.card || pcs.adjust ? [
      ['Above Contract (bank)', money(pcs.above), false, drill, false, `What the platforms kept beyond the contract parts on Motor City orders (marketing such as Talabat CPC, Super Saver and Pro, ads, adjustments, VAT on fees taken out): bank cost ${money(pcs.bank.actual + pcs.bank.est)} − contract ${money(pcs.bank.contract)}, of which ${money(pcs.aboveEst)} is estimated (its own tile). ${cnt(pcs.bank.nActual)} orders covered by a bank settlement, ${cnt(pcs.bank.nEst)} after the last one at the rate of each platform's last three runs.`, 'drill'],
      ['Card Fees', money(pcs.card), false, drill, false, 'Card acquiring fee on own-channel card sales (Take Away, Dine In, Pickup): ' + pc(FHBooks.cardFee(fbDoc('rates')), 2) + ' of the amount paid (Rates workbook; VAT on it is recoverable).', 'drill'],
      ['One-off Deductions', money(pcs.adjust), false, drill, false, pcs.adjRows.length ? pcs.adjRows.map(r => `${r.platform} ${r.date}: ${r.label} ${money(r.amount)}`).join(' · ') : (pcAll(S.f.brand) ? 'Deductions outside the settlement runs (Talabat registration fees AED 2,625 on 30 Oct 2026); none in these dates.' : 'Not split by brand: clear the Brand filter to include them.'), 'drill']
    ] : []),
    ['Fixed Platform Fees', money(pcs.fixedTotal), false, drill, false, pcs.fixed.rows.length ? pcs.fixed.rows.map(r => `${r.channel} ${r.label}: ${money(r.amount)} for these dates`).join(' · ') + '. Prorated by day, ex-VAT.' : (pcAll(S.f.brand) ? (pcs.bank.on ? 'Monthly fees are netted from the payouts, so days a settlement covers (and fees already in the last runs) are inside the bank cost; only fees starting later count here (Deliveroo AED 50 × 86 sites from 1 Dec 2026).' : 'Deliveroo AED 50 per site a month from 1 Dec 2026 (86 sites) and Talabat AED 250 a month per brand LOA, Motor City; none in these dates or for this branch.') : 'Not split by brand: clear the Brand filter to include them.'), 'drill'],
    ['Commission % of Gross Sales', gross ? pc(commission / (gross / 1.05), 1) : '–', false, drill, false, 'Commission ÷ Gross Sales excluding VAT (receipt total ÷ 1.05, before discount).', 'drill'],
    ...(pcs.bank.on ? (() => {
      const ca = sum(chanAgg, r => r.contractActual), ba = sum(chanAgg, r => r.bankActual);
      const cov = Object.entries(pcs.bank.coveredTo).map(([p, d]) => `${p} ${fmtDay(Date.parse(d + 'T12:00:00Z'))}`).join(' · ');
      const last = Object.values(pcs.bank.coveredTo).sort();
      return [
        ['Bank vs Contract', ca ? (ba >= ca ? '+' : '') + pc((ba - ca) / ca, 1) : '–', false, () => { const el = $('#commBankTable'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, false, ca ? `On days a bank settlement covers: the platforms kept ${money(ba)} against ${money(ca)} under the contracts. See Bank settlements vs contract below.` : 'No order in these dates is covered by a bank settlement.', ''],
        ['Settlements Cover To', last.length ? (last[0] === last[last.length - 1] ? fmtDay(Date.parse(last[0] + 'T12:00:00Z')) : `${fmtDay(Date.parse(last[0] + 'T12:00:00Z'))} – ${fmtDay(Date.parse(last[last.length - 1] + 'T12:00:00Z'))}`) : '–', false, null, false, 'Last day each platform\'s bank settlements cover (Finance workbooks): ' + cov + '. Later days use the last three runs\' rate.', '']
      ];
    })() : []),
    ...(() => {
      const st = fbDoc('settlements');
      if (!st) return [];
      const reg = FHBooks.contractsRegister(st, feToday());
      const go = () => { const el = $('#contractsTable'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
      return [['Next Contract Expiry', reg.next ? `${esc(reg.next.platform)} · ${shortDay(reg.next.expiry)} ${reg.next.expiry.slice(0, 4)}` : '–', true, go, false, (reg.next ? `${reg.next.platform} ${reg.next.name} expires ${reg.next.expiry}; give renewal notice by ${reg.next.notice} (30 days before). ` : '') + (reg.missing.length ? `No contract on file for ${reg.missing.map(r => `${r.platform} ${r.name}`).join(', ')}. ` : '') + 'Click for the contracts register.', 'drill']];
    })(),
    ['Highest-Cost Channel', top && top.total ? `${esc(top.k)} · ${pc(top.total / top.netSales, 1)}` : '–', true, () => {
      if (!top) return;
      S.f.channel = isPick(S.f.channel, top.k) ? 'All' : top.k;
      syncFilterUI();
      render();
    }, top && isPick(S.f.channel, top.k), top ? `Click to filter the dashboard for "${top.k}" (click again to reset)` : '']
  ]);

  const dc = chanAgg.filter(r => r.total > 0).sort((a, b) => b.total - a.total).map(r => ({ k: r.k, v: r.total }));
  donut('c-commchan', dc, { legend: 'left', filterKey: 'channel' });
  $('#commTotal').textContent = money(total);

  // Own channels pay nothing: they are named in a note, not drawn as empty rows.
  const rateRows = chanAgg.filter(r => r.netSales > 0 && r.effRate > 0).sort((a, b) => b.effRate - a.effRate).map(r => ({ k: r.k, v: r.effRate * 100 }));
  hbar('c-commbar', rateRows, { fmt: v => v.toFixed(1) + '%', name: 'Platform cost % of Net Sales', filterKey: 'channel' });
  const freeCh = chanAgg.filter(r => r.netSales > 0 && !(r.effRate > 0)).map(r => r.k);
  const rh = $('#c-commbar') && $('#c-commbar').closest('.panel').querySelector('.ph');
  if (rh) rh.innerHTML = 'Platform Cost % of Net Sales by Channel' + (freeCh.length ? ` <span class="muted small">(none: ${esc(freeCh.join(', '))})</span>` : '');

  // Per-channel breakdown: aggregators ranked by platform cost % of net sales,
  // cost families as columns (a family with nothing in it is hidden), and the
  // own channels as one summary row so the total reconciles to the tiles.
  const ct = $('#commChanTable');
  if (ct) {
    const isAgg = k => FHEntries.AGGREGATORS.includes(k);
    const famOf = r => ({ commission: r.commission + r.subsidy, marketing: r.marketing + r.above + (r.aboveEst || 0), fees: r.card + r.adjust + r.fixed + r.cancel });
    const live = chanAgg.filter(r => r.total > 0 || r.netSales > 0);
    const aggRows = live.filter(r => isAgg(r.k)).sort((a, b) => b.effRate - a.effRate);
    const ownRows = live.filter(r => !isAgg(r.k));
    const sumRows = list => list.reduce((t, r) => {
      const f = famOf(r);
      ['orders', 'netSales', 'total'].forEach(k => { t[k] = (t[k] || 0) + (r[k] || 0); });
      t.commission = (t.commission || 0) + f.commission; t.marketing = (t.marketing || 0) + f.marketing; t.fees = (t.fees || 0) + f.fees;
      return t;
    }, { orders: 0, netSales: 0, total: 0, commission: 0, marketing: 0, fees: 0 });
    const ownSum = ownRows.length ? sumRows(ownRows) : null;
    const allTot = sumRows(aggRows.concat(ownRows));
    const show = { commission: allTot.commission > 0, marketing: allTot.marketing > 0, fees: allTot.fees > 0 };
    const hiddenFams = [!show.marketing && 'Marketing', !show.fees && 'Fees'].filter(Boolean);
    const cell = (v, title) => `<td class="num"${title ? ` title="${esc(title)}"` : ''}>${v ? money(v) : '<span class="muted">–</span>'}</td>`;
    const largest = f => { const e = Object.entries({ Commission: f.commission, Marketing: f.marketing, Fees: f.fees }).sort((a, b) => b[1] - a[1])[0]; return e && e[1] > 0 ? e[0] : '–'; };
    const rowHtml = (r, fam, isOwn) => {
      const pctW = Math.max(0, Math.min(100, (r.effRate || 0) * 100)).toFixed(1);
      const hover = { commission: `Commission ${money(r.commission)}, Keeta subsidy ${money(r.subsidy)}`, marketing: `Careem marketing ${money(r.marketing)}, above contract ${money(r.above + (r.aboveEst || 0))}`, fees: `Card fees ${money(r.card)}, one-off ${money(r.adjust)}, fixed ${money(r.fixed)}, cancellation fee ${money(r.cancel)}` };
      const attrs = isOwn ? 'class="fe-own"' : `class="fe-click${isPick(S.f.channel, r.k) ? ' fe-on' : ''}" data-ch="${esc(r.k)}" title="Filter the page to ${esc(r.k)}"`;
      return `<tr ${attrs}><td><b>${esc(r.k)}</b></td><td class="num">${cnt(r.orders)}</td><td class="num">${money(r.netSales)}</td><td class="num"><b>${money(r.total)}</b></td><td class="num" title="${esc(contractTip(FHCommission.contractTerms(r.k, contractAt(), null, 'Motor City')))}">${contractLabel(FHCommission.contractTerms(r.k, contractAt(), null, 'Motor City'))}</td><td class="pcb"><span class="pcb-track"><span class="pcb-fill" style="width:${pctW}%"></span></span><span class="num">${r.netSales ? pc(r.effRate, 1) : '–'}</span></td><td>${largest(fam)}</td>${cell(fam.commission, hover.commission)}${show.marketing ? cell(fam.marketing, hover.marketing) : ''}${show.fees ? cell(fam.fees, hover.fees) : ''}</tr>`;
    };
    const ownLabel = ownRows.length ? { k: 'Own channels (' + ownRows.map(r => r.k).join(', ') + ')', orders: ownSum.orders, netSales: ownSum.netSales, total: ownSum.total, effRate: ownSum.netSales ? ownSum.total / ownSum.netSales : 0, commission: 0, subsidy: 0, marketing: 0, above: 0, aboveEst: 0, card: 0, adjust: 0, fixed: 0, cancel: 0 } : null;
    const ownFam = ownRows.length ? { commission: ownSum.commission, marketing: ownSum.marketing, fees: ownSum.fees } : null;
    ct.innerHTML = `<thead><tr><th scope="col">Channel</th><th scope="col" class="num">Orders</th><th scope="col" class="num">Net Sales</th><th scope="col" class="num">Platform cost</th><th scope="col" class="num">Contract rate</th><th scope="col">% of Net Sales</th><th scope="col">Largest cost</th><th scope="col" class="num">Commission</th>${show.marketing ? '<th scope="col" class="num" title="Careem marketing plus what the platform kept above the contract (bank settlements, portal payouts, last invoiced month); below zero when it kept less">Marketing &amp; above contract</th>' : ''}${show.fees ? '<th scope="col" class="num">Fees</th>' : ''}</tr></thead><tbody>${
      aggRows.map(r => rowHtml(r, famOf(r), false)).join('')
    }${ownLabel ? rowHtml(Object.assign(ownLabel, { commission: ownFam.commission, marketing: ownFam.marketing, fees: ownFam.fees }), ownFam, true) : ''
    }<tr class="fe-total"><td>Total</td><td class="num">${cnt(allTot.orders)}</td><td class="num">${money(allTot.netSales)}</td><td class="num">${money(allTot.total)}</td><td></td><td class="num">${allTot.netSales ? pc(allTot.total / allTot.netSales, 1) : '–'}</td><td>${largest({ commission: allTot.commission, marketing: allTot.marketing, fees: allTot.fees })}</td><td class="num">${money(allTot.commission)}</td>${show.marketing ? `<td class="num">${money(allTot.marketing)}</td>` : ''}${show.fees ? `<td class="num">${money(allTot.fees)}</td>` : ''}</tr></tbody>`;
    const wrap = ct.closest('.tbl-wrap');
    if (wrap) {
      let note = wrap.parentElement.querySelector('.comm-chan-note');
      if (!note) { note = document.createElement('div'); note.className = 'comm-chan-note muted small'; wrap.after(note); }
      note.textContent = hiddenFams.length ? `Hidden: ${hiddenFams.join(', ')} (zero for every channel in these dates).` : '';
      note.style.display = hiddenFams.length ? '' : 'none';
    }
    $$('tr[data-ch]', ct).forEach(tr => { tr.onclick = () => { const ch = tr.dataset.ch; S.f.channel = isPick(S.f.channel, ch) ? 'All' : ch; syncFilterUI(); render(); }; });
  }

  renderCommBank(chanAgg, pcs);
  renderCommInvoices(pcs);
  renderCommPortal();
  const cpanel = $('#contractsTable') && $('#contractsTable').closest('.panel');
  const reg = fbDoc('settlements') ? FHBooks.contractsRegister(fbDoc('settlements'), feToday()) : null;
  if (cpanel) cpanel.hidden = !reg;
  if (reg) {
    const d = x => (x ? `${shortDay(x)} ${x.slice(0, 4)}` : '–');
    $('#contractsTable').innerHTML = `<thead><tr><th scope="col">Platform</th><th scope="col">Contract</th><th scope="col">Number</th><th scope="col">Signed</th><th scope="col">Starts</th><th scope="col">Term</th><th scope="col">Expires</th><th scope="col">Renewal notice by</th><th scope="col">Status</th></tr></thead><tbody>${
      reg.rows.map(r => `<tr><td><b>${esc(r.platform)}</b></td><td>${esc(r.name)}</td><td>${esc(r.ref || '–')}</td><td>${d(r.signed)}</td><td>${d(r.start)}</td><td>${esc(r.term || '–')}</td><td>${d(r.expiry)}</td><td>${d(r.notice)}</td><td><span class="fe-badge ${r.tone}">${esc(r.status)}</span></td></tr>`).join('')
    }</tbody>`;
  }

  const rc = $('#rateCardTable');
  if (rc) {
    rc.innerHTML = `<thead><tr><th scope="col">Portal</th><th scope="col" class="num">Contract rate on base</th><th scope="col">Contract terms (applied)</th><th scope="col">In the contract, not applied</th><th scope="col">Source</th></tr></thead><tbody>${
      FHCommission.RATE_CARD.map(r => { const t = FHCommission.contractTerms(r.channel, contractAt(), null, 'Motor City'); return `<tr><td><b>${esc(r.channel)}</b></td><td class="num" title="${esc(contractTip(t))}">${contractLabel(t)}</td><td>${esc(r.structure)}</td><td class="rc-note">${esc(r.note)}</td><td class="rc-note">${esc(r.verified || '')}</td></tr>`; }).join('')
    }</tbody>`;
  }
}

