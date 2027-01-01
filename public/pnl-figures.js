/* FoodHive profit figures (FHPnlFigures), shared by the browser, the server
 * and the tests. Pure: nothing here reads page state. The caller passes what
 * the figures need in a context object, so the same code runs in the dashboard
 * (public/app.js builds the context from its state) and on the server (the
 * monthly P&L build, when it is added).
 *
 * Context (ctx):
 *   settlements, rates  bank settlements and Rates documents (FHBooks), or null
 *   mail                mail index from mailIndex(doc, orders): { charges, base }
 *   dkey                Dubai day key of a timestamp: t => 'YYYY-MM-DD'
 *   filters             { location, channel, brand } as the page's filters (All or lists)
 *   today               'YYYY-MM-DD' (fees and payroll count only up to today)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./commission.js'), require('./fin-workbooks.js'));
  else root.FHPnlFigures = factory(root.FHCommission, root.FHBooks);
})(typeof self !== 'undefined' ? self : this, function (FHCommission, FHBooks) {
  const pcAll = v => !v || v === 'All' || (Array.isArray(v) && !v.length);
  const pcList = v => (pcAll(v) ? null : [].concat(v));
  const mailPaid = o => (o.receiptTotal || 0) - (o.discount || 0);

  // Platform tax invoices from the mailbox, by platform and month, with the
  // customer-paid value of that month's orders (both kitchens, every brand).
  function mailIndex(doc, orders, dkey) {
    const out = { key: '', charges: {}, base: {} };
    out.charges = doc && FHBooks ? FHBooks.mailCharges(doc) : {};
    if (Object.keys(out.charges).length) orders.forEach(o => {
      if (o.cancelled) return;
      const k = o.channel + '|' + dkey(o.receivedAt).slice(0, 7);
      if (out.charges[k]) out.base[k] = (out.base[k] || 0) + mailPaid(o);
    });
    // The month after each platform's last invoiced month is estimated at that
    // month's per-order invoiced rate (charges ÷ customer-paid), for orders no
    // bank settlement or portal payout covers (Jaddaf: the settlements are Motor
    // City's). shortcut: one month only, so an old statement month (Deliveroo
    // Sep 2026, 0% commission) never sets a later rate.
    out.next = {};
    Object.values(out.charges).forEach(c => {
      const b = out.base[c.channel + '|' + c.month], P = c.parts || {};
      const rate = b > 0 ? ((P.commission || 0) + (P.payment || 0) + (P.delivery || 0) + (P.marketing || 0) + (P.other || 0)) / b : 0;
      const prev = out.next[c.channel];
      if (rate > 0 && rate < 0.8 && (!prev || c.month > prev.from)) {
        const [y, m] = c.month.split('-').map(Number);
        out.next[c.channel] = { from: c.month, month: m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`, rate };
      }
    });
    return out;
  }

  // The invoiced share of one order: its platform's invoices for its month,
  // spread by customer-paid value. null when the month is not invoiced.
  function mailShareOf(mail, o, dkey) {
    if (o.cancelled || !FHBooks.PLATFORM_OF[o.channel]) return null;
    const k = o.channel + '|' + dkey(o.receivedAt).slice(0, 7);
    const c = mail.charges[k], b = mail.base[k];
    return c && b > 0 ? { c, f: mailPaid(o) / b, key: k } : null;
  }

  // Cost of one order for the sales figures: invoices, else the bank's cost,
  // else the contract model.
  function orderCost(o, ctx) {
    const m = mailShareOf(ctx.mail, o, ctx.dkey);
    if (m) { const P = m.c.parts || {}; return ((P.commission || 0) + (P.payment || 0) + (P.delivery || 0) + (P.marketing || 0) + (P.other || 0)) * m.f; }
    const b = estimateFor(o, ctx, ctx.settlements ? FHBooks.bankCost(o, ctx.settlements, ctx.rates) : null, portalRatesFor(ctx));
    return b ? b.cost : FHCommission.platformCostForOrder(o);
  }

  // Portal payouts are company-wide, so their rate is worked out over every
  // order (ctx.orders), never one kitchen's: on one kitchen the rate set the
  // whole company's payout against half the sales. Cached per data set.
  const PR_CACHE = new WeakMap();
  function portalRatesFor(ctx, fallback) {
    if (!ctx.settlements || !ctx.portal) return {};
    const all = ctx.orders || fallback || [];
    const hit = PR_CACHE.get(ctx.portal);
    if (hit && hit.o === all && hit.n === all.length && hit.s === ctx.settlements && hit.m === ctx.mailDoc) return hit.r;
    const r = portalRates(all, ctx);
    PR_CACHE.set(ctx.portal, { o: all, n: all.length, s: ctx.settlements, m: ctx.mailDoc, r });
    return r;
  }
  // The cost estimate for an order no invoice covers: the bank's actual cost;
  // else the portal rate inside the portal's paid periods; else the bank
  // estimate (Motor City after the last settlement); else, the month after
  // the last invoiced month, that month's invoiced rate. null = the contract.
  function estimateFor(o, ctx, b0, pr) {
    if (b0 && b0.actual) return b0;
    const d = ctx.dkey(o.receivedAt), paid = mailPaid(o);
    const po = pr && pr[o.channel];
    if (po && d >= po.from && d <= po.to) {
      const run = (po.runs || []).find(r => d >= r.from && d <= r.to);
      return { cost: (run ? run.rate : po.rate) * paid, actual: false, portal: true };
    }
    if (b0) return b0;
    const n = ctx.mail && ctx.mail.next && ctx.mail.next[o.channel];
    if (n && d.slice(0, 7) === n.month) return { cost: n.rate * paid, actual: false, invoiced: true };
    return null;
  }

  // Share of a month's net sales by kitchen (equal split when no sales).
  function shareOf(orders, month, dkey, branches) {
    const by = {};
    let tot = 0;
    orders.forEach(o => { if (!o.cancelled && dkey(o.receivedAt).slice(0, 7) === month) { by[o.location] = (by[o.location] || 0) + o.netSales; tot += o.netSales; } });
    const out = {};
    branches.forEach(b => { out[b] = tot > 0 ? (by[b] || 0) / tot : 1 / branches.length; });
    return out;
  }

  // Aggregator and payment costs for profit, the one place every page takes
  // them from. Parts (each ex-VAT; they add up to total):
  //  - commission, subsidy, marketing: the signed contracts, every order;
  //  - above: where a bank settlement covers the order, what the platform kept
  //    less the contract parts (marketing, ads, adjustments);
  //  - card: acquiring fee on own-channel card sales (1.62%, Rates sheet);
  //  - adjust: one-off deductions between runs (Talabat registration fees);
  //  - fixed: monthly fees not already netted from a settlement.
  // A platform month that was invoiced takes its invoices line by line instead.
  // Portal rate for orders after the last bank settlement. For each channel with
  // portal payouts, over the paid periods that start after the settlements end:
  // rate = (customer paid − paid out) ÷ 1.05 (VAT on fees) ÷ customer paid.
  // Only orders inside those periods take it; everything else keeps the bank estimate.
  const RATE_MAX = 0.7, RUN_MAX = 0.9;
  function portalRates(orders, ctx) {
    const out = {};
    // The platform's own credits after the settlements, each once (bank credit
    // advices from the mailbox first, then portal runs no bank credit covers).
    const payouts = FHBooks.mergePayouts([], ctx.settlements, ctx.mailDoc || null, ctx.portal)
      .filter(p => p.source === 'portal' || p.source === 'email')
      .map(p => ({ channel: p.channel, periodFrom: p.periodFrom, periodTo: p.periodTo, paid: p.received }));
    [...new Set(payouts.map(p => p.channel))].forEach(ch => {
      const cov = FHBooks.feeCoverage(ctx.settlements, ch);
      if (!cov || !cov.to) return;
      const mine = payouts.filter(p => p.channel === ch && p.periodFrom > cov.to);
      if (!mine.length) return;
      const from = mine.map(p => p.periodFrom).sort()[0], to = mine.map(p => p.periodTo).sort().slice(-1)[0];
      const O = orders.filter(o => { if (o.cancelled || o.channel !== ch) return false; const d = ctx.dkey(o.receivedAt); return d >= from && d <= to; });
      const paid = O.reduce((a, o) => a + (o.receiptTotal || 0) - (o.discount || 0), 0);
      if (paid <= 0) return;
      const out_ = mine.reduce((a, p) => a + (p.paid || 0), 0);
      const rate = (paid - out_) / 1.05 / paid;
      // A rate at or below 0 means the platform paid out more than our orders hold
      // (Noon, 16–30 Nov 2026), and one above RATE_MAX that payouts are missing:
      // the figure is not used, the bank estimate stays.
      if (!(rate > 0 && rate < RATE_MAX)) return;
      // Each run costs what that run kept: a platform's share moves run by run
      // (Talabat, Dec 2026: 49% to 70%), and one average made early runs look
      // over-paid (their excess went to older sales) and late ones short-paid.
      // A run outside 0–RUN_MAX (no sales in it, or paid more than they hold) keeps the average.
      const runs = mine.map(p => {
        const sold = O.reduce((a, o) => { const d = ctx.dkey(o.receivedAt); return a + (d >= p.periodFrom && d <= p.periodTo ? (o.receiptTotal || 0) - (o.discount || 0) : 0); }, 0);
        const r = sold > 0 ? (sold - (p.paid || 0)) / 1.05 / sold : NaN;
        return { from: p.periodFrom, to: p.periodTo, rate: r > 0 && r < RUN_MAX ? r : rate };
      });
      out[ch] = { from, to, rate, runs };
    });
    return out;
  }

  function platformCosts(orders, from, to, opts, ctx) {
    opts = opts || {};
    const st = ctx.settlements, rt = ctx.rates, mail = ctx.mail, F = ctx.filters || {};
    let commission = 0, subsidy = 0, marketing = 0, cancel = 0, above = 0, aboveEst = 0, card = 0, invoiced = 0, bankActual = 0, bankEst = 0, contractOfBank = 0, nActual = 0, nEst = 0;
    const byCh = {};
    const chOf = k => byCh[k] || (byCh[k] = { commission: 0, subsidy: 0, marketing: 0, cancel: 0, above: 0, aboveEst: 0, card: 0, adjust: 0, fixed: 0, invoiced: 0, contractInvoiced: 0, bankActual: 0, bankEst: 0, contractOfBank: 0, contractActual: 0, salesActual: 0, salesEst: 0, nActual: 0, nEst: 0 });
    const invMonths = {};
    const pr = portalRatesFor(ctx, orders);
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
      const ms = mailShareOf(mail, o, ctx.dkey);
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
      const b0 = st ? FHBooks.bankCost(o, st, rt) : null;
      // After the last settlement: the portal rate inside the portal's paid periods,
      // else the bank estimate, else the last invoiced month's rate (estimateFor).
      const b = estimateFor(o, ctx, b0, pr);
      if (b && b.invoiced) { aboveEst += b.cost - p.total; c.aboveEst += b.cost - p.total; }
      else if (b) {
        // Actual settlements only in 'above'; estimated days (after the last settlement) in aboveEst, still part of the total.
        if (b.actual) { above += b.cost - p.total; c.above += b.cost - p.total; } else { aboveEst += b.cost - p.total; c.aboveEst += b.cost - p.total; }
        contractOfBank += p.total; c.contractOfBank += p.total;
        const paid = (o.receiptTotal || 0) - (o.discount || 0);
        if (b.actual) { bankActual += b.cost; c.bankActual += b.cost; c.contractActual += p.total; c.salesActual += paid; c.nActual++; nActual++; } else { bankEst += b.cost; c.bankEst += b.cost; c.salesEst += paid; c.nEst++; nEst++; }
      }
      const cf = rt ? FHBooks.cardFeeFor(o, rt) : 0;
      if (cf) { card += cf; c.card += cf; }
    });
    const locs = 'locs' in opts ? opts.locs : pcList(F.location);
    const chans = 'channels' in opts ? opts.channels : pcList(F.channel);
    const noFixed = opts.noFixed || ('brand' in opts ? !pcAll(opts.brand) : !pcAll(F.brand));
    const inScope = ch => (!chans || chans.includes(ch)) && (!locs || locs.includes(FHBooks.SETTLED_LOCATION));
    // Monthly fees count only up to today, like payroll and Zoho expenses.
    const feeTo = to && to > ctx.today ? ctx.today : to;
    const mailInvoiced = (ch, day) => !!mail.charges[ch + '|' + String(day).slice(0, 7)];
    const fixed = from && to && !noFixed && from <= feeTo ? FHCommission.fixedFees(from, feeTo, locs, chans, FHBooks.feeList(FHCommission.FIXED_FEES, st), st ? ch => FHBooks.feeCoverage(st, ch) : null, mailInvoiced) : { total: 0, byChannel: {}, rows: [] };
    Object.entries(fixed.byChannel).forEach(([ch, v]) => { chOf(ch).fixed += v; });
    // One-off deductions are a platform's, not a brand's: left out under a
    // Brand filter. Bank-netted ones are left out for a platform whose
    // invoices cover that month or an earlier one (the invoices carry them).
    const firstInv = {};
    Object.values(mail.charges).forEach(x => { if (!firstInv[x.channel] || x.month < firstInv[x.channel]) firstInv[x.channel] = x.month; });
    const adjRows = st && from && to && !noFixed ? FHBooks.adjustmentsIn(st, rt, from, to).filter(a => inScope(a.channel) && !(firstInv[a.channel] && firstInv[a.channel] <= a.date.slice(0, 7))) : [];
    // Invoiced registration and subscription follow the orders' share (part of
    // the month, kitchen); under a Brand filter, like fixed fees, none.
    if (noFixed) { Object.values(byCh).forEach(c => { c.adjust = 0; c.fixed = 0; }); invAdjust = 0; invFixed = 0; }
    const adjust = adjRows.reduce((a, r) => a + r.amount, 0) + invAdjust;
    adjRows.forEach(r => { chOf(r.channel).adjust += r.amount; });
    fixed.total += invFixed;
    Object.entries(invFixedBy).forEach(([ch, v]) => { if (noFixed || !v) return; fixed.byChannel[ch] = (fixed.byChannel[ch] || 0) + v; fixed.rows.push({ channel: ch, label: 'Subscription (tax invoices)', location: 'Both kitchens', amount: Math.round(v * 100) / 100, perMonth: null, from: null, invoiced: true }); });
    const perOrder = commission + subsidy + marketing + cancel + above + aboveEst + card;
    const covered = st ? FHBooks.coveredTo(st) : {};
    return {
      commission, subsidy, marketing, cancel, above, aboveEst, card, adjust, adjRows, perOrder, fixed, fixedTotal: fixed.total,
      total: perOrder + adjust + fixed.total, byCh, invoiced, invMonths,
      bank: { on: !!st, actual: bankActual, est: bankEst, contract: contractOfBank, nActual, nEst, coveredTo: covered }
    };
  }

  return { pcAll, pcList, mailIndex, mailShareOf, orderCost, portalRatesFor, estimateFor, shareOf, platformCosts };
});
