// Snapshot of the platform cost code as it was in public/app.js before it moved to
// public/pnl-figures.js (commit 97b77e5). Used only by scripts/test-pnl-figures.js as
// the reference for the parity check. Do not edit; it is history.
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
  const key = [(FB.docs.mail && FB.docs.mail.savedAt) || 0, S.orders.length].join('|');
  if (MAILC.key !== key) {
    MAILC.key = key; MAILC.charges = doc ? FHBooks.mailCharges(doc) : {}; MAILC.base = {};
    if (Object.keys(MAILC.charges).length) S.orders.forEach(o => {
      if (o.cancelled) return;
      const k = o.channel + '|' + dkey(o.receivedAt).slice(0, 7);
      if (MAILC.charges[k]) MAILC.base[k] = (MAILC.base[k] || 0) + mailPaid(o);
    });
  }
  return MAILC;
}
// This order's share of its platform's invoiced month, or null.
function mailShare(o) {
  if (o.cancelled || !FHBooks.PLATFORM_OF[o.channel]) return null;
  const M = mailChargeInfo(), k = o.channel + '|' + dkey(o.receivedAt).slice(0, 7);
  const c = M.charges[k], b = M.base[k];
  return c && b > 0 ? { c, f: mailPaid(o) / b, key: k } : null;
}
const mailInvoiced = (ch, day) => !!mailChargeInfo().charges[ch + '|' + String(day).slice(0, 7)];
function platformCosts(orders, from, to, opts = {}) {
  const st = fbDoc('settlements'), rt = fbDoc('rates');
  let commission = 0, subsidy = 0, marketing = 0, cancel = 0, above = 0, card = 0, invoiced = 0, bankActual = 0, bankEst = 0, contractOfBank = 0, nActual = 0, nEst = 0;
  const byCh = {};
  const chOf = k => byCh[k] || (byCh[k] = { commission: 0, subsidy: 0, marketing: 0, cancel: 0, above: 0, card: 0, adjust: 0, fixed: 0, invoiced: 0, contractInvoiced: 0, bankActual: 0, bankEst: 0, contractOfBank: 0, contractActual: 0, salesActual: 0, salesEst: 0, nActual: 0, nEst: 0 });
  const invMonths = {};
  let invAdjust = 0, invFixed = 0; const invFixedBy = {};
  orders.forEach(o => {
    // Cancelled orders cost nothing except Noon's 2% fee on a cancellation
    // after acceptance (FHCommission.cancelFee); callers pass them in. Where
    // a bank settlement rate applies, what Noon kept already includes it.
    if (o.cancelled) {
      const f = FHCommission.cancelFee(o);
      if (f && !(st && FHBooks.bankCost(Object.assign({}, o, { cancelled: false }), st, rt))) { cancel += f; chOf(o.channel).cancel += f; }
      return;
    }
    const p = FHCommission.platformParts(o);
    const c = chOf(o.channel);
    // A month the platform invoiced: its invoices, line by line (accrual),
    // instead of the contract and the bank-netted figures.
    const ms = mailShare(o);
    if (ms) {
      const P = ms.c.parts, f = ms.f;
      const add = (k, v) => { v *= f; if (!v) return; c[k] += v; if (k === 'commission') commission += v; else if (k === 'subsidy') subsidy += v; else if (k === 'marketing') marketing += v; else if (k === 'adjust') { invAdjust += v; } else if (k === 'fixed') { invFixed += v; invFixedBy[o.channel] = (invFixedBy[o.channel] || 0) + v; } else above += v; };
      add('commission', (P.commission || 0) + (P.payment || 0));
      add('subsidy', P.delivery || 0);
      add('marketing', P.marketing || 0);
      add('adjust', (P.registration || 0) + (P.compensation || 0));
      add('fixed', P.subscription || 0);
      add('above', P.other || 0);
      // Like for like with the contract's per-order parts (subscription and
      // one-off invoices have their own lines).
      const perOrderInv = ((P.commission || 0) + (P.payment || 0) + (P.delivery || 0) + (P.marketing || 0) + (P.other || 0)) * f;
      invoiced += perOrderInv; c.invoiced += perOrderInv; c.contractInvoiced += p.total;
      invMonths[ms.key] = ms.c;
      return;
    }
    commission += p.commission; subsidy += p.subsidy; marketing += p.marketing;
    c.commission += p.commission; c.subsidy += p.subsidy; c.marketing += p.marketing;
    const b = st ? FHBooks.bankCost(o, st, rt) : null;
    if (b) {
      above += b.cost - p.total; c.above += b.cost - p.total;
      contractOfBank += p.total; c.contractOfBank += p.total;
      const paid = (o.receiptTotal || 0) - (o.discount || 0);
      if (b.actual) { bankActual += b.cost; c.bankActual += b.cost; c.contractActual += p.total; c.salesActual += paid; c.nActual++; nActual++; } else { bankEst += b.cost; c.bankEst += b.cost; c.salesEst += paid; c.nEst++; nEst++; }
    }
    const cf = rt ? FHBooks.cardFeeFor(o, rt) : 0;
    if (cf) { card += cf; c.card += cf; }
  });
  const locs = 'locs' in opts ? opts.locs : pcList(S.f.location);
  const chans = 'channels' in opts ? opts.channels : pcList(S.f.channel);
  const noFixed = opts.noFixed || ('brand' in opts ? !pcAll(opts.brand) : !pcAll(S.f.brand));
  const inScope = ch => (!chans || chans.includes(ch)) && (!locs || locs.includes(FHBooks.SETTLED_LOCATION));
  // Monthly fees count only up to today, like payroll and Zoho expenses (a
  // whole-month range viewed on the 8th used to carry the full month's fees).
  const feeTo = to && to > feToday() ? feToday() : to;
  const fixed = from && to && !noFixed && from <= feeTo ? FHCommission.fixedFees(from, feeTo, locs, chans, FHBooks.feeList(FHCommission.FIXED_FEES, st), st ? ch => FHBooks.feeCoverage(st, ch) : null, mailInvoiced) : { total: 0, byChannel: {}, rows: [] };
  Object.entries(fixed.byChannel).forEach(([ch, v]) => { chOf(ch).fixed += v; });
  // One-off deductions are a platform's, not a brand's: like fixed fees, left out under a Brand filter.
  // Bank-netted one-off deductions are left out for a platform whose
  // invoices cover that month or an earlier one (the invoices carry them).
  const firstInv = {};
  Object.values(mailChargeInfo().charges).forEach(x => { if (!firstInv[x.channel] || x.month < firstInv[x.channel]) firstInv[x.channel] = x.month; });
  const adjRows = st && from && to && !noFixed ? FHBooks.adjustmentsIn(st, rt, from, to).filter(a => inScope(a.channel) && !(firstInv[a.channel] && firstInv[a.channel] <= a.date.slice(0, 7))) : [];
  // Invoiced registration and subscription follow the orders' share (part of
  // the month, kitchen); under a Brand filter, like fixed fees, none.
  if (noFixed) { Object.values(byCh).forEach(c => { c.adjust = 0; c.fixed = 0; }); invAdjust = 0; invFixed = 0; }
  const adjust = adjRows.reduce((a, r) => a + r.amount, 0) + invAdjust;
  adjRows.forEach(r => { chOf(r.channel).adjust += r.amount; });
  fixed.total += invFixed;
  Object.entries(invFixedBy).forEach(([ch, v]) => { if (noFixed || !v) return; fixed.byChannel[ch] = (fixed.byChannel[ch] || 0) + v; fixed.rows.push({ channel: ch, label: 'Subscription (tax invoices)', location: 'Both kitchens', amount: Math.round(v * 100) / 100, perMonth: null, from: null, invoiced: true }); });
  const perOrder = commission + subsidy + marketing + cancel + above + card;
  const covered = st ? FHBooks.coveredTo(st) : {};
  return {
    commission, subsidy, marketing, cancel, above, card, adjust, adjRows, perOrder, fixed, fixedTotal: fixed.total,
    total: perOrder + adjust + fixed.total, byCh, invoiced, invMonths,
    bank: { on: !!st, actual: bankActual, est: bankEst, contract: contractOfBank, nActual, nEst, coveredTo: covered }
  };
}
