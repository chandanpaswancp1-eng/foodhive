/* Portal commission and platform costs from FoodHive's signed aggregator
   contracts (re-read 5 Dec 2026; files in ~/Documents/Work/Reports).
   Shared by the browser and Node.

   BASE. Every contract charges on the VAT-inclusive value of the items after
   FoodHive's own discounts:
     Deliveroo "GMV inclusive of VAT ... exclude Partner-Funded Discounts";
     Noon "Item Revenue ... including VAT, less discounts offered by you";
     Careem "each Order net of Restaurant promotions and discounts";
     Talabat / Keeta: the same order value (their T&Cs).
   In the order data receipt - discount = netSales x 1.05 on every channel, so
   base = netSales x 1.05 (BASE_VAT). rateForChannel() returns the effective
   rate on ex-VAT net sales (contract rate x 1.05) for callers that multiply
   by netSales (growth.js, Targets).

   RATES (on the base):
     Talabat   - LOA OQ-0010978599 (21 Sep 2026): TGO Basic 24% + one 2%
                 payment fee (credit card, cash handling or Talabat Credit; one
                 per order) = 26%. Monthly subscription AED 262.50 incl. VAT
                 (AED 250 ex-VAT) from 21 Oct 2026. Registration AED 525
                 (one-off, not applied). tPro AED 4/order >= AED 30 for Pro
                 customers: not applied (no loyalty flag on orders).
     Deliveroo - Service Pack (all 86 Sports City sites, same schedule):
                 Core Services Fee 0% 12 Aug-22 Sep 2026, 10% 23 Sep-23 Oct,
                 28% from 24 Oct. Platform Fee AED 50/site/month ex-VAT from
                 1 Dec 2026 (86 sites).
     Careem    - Restaurant Enrollment Agreement (21 Jul 2026): Standard
                 Commission 23% + Processing Fee 2%. Schedule 1 Marketing
                 Commitment 4% of Net Sales a month (merchant ad spend, kept as
                 its own line, careemMarketing). Careem Plus AED 3/order: not
                 applied (no loyalty flag).
     Noon      - Noon Food Merchant Agreement + Annex: 19% of Item Revenue +
                 2% Payment Processing Fee. Not applied (not on orders): noon
                 one AED 3/order, 2% cancellation fee, AED 4 over 15 km,
                 2.8% / 3.4% international / Amex cards.
     Keeta 2.0 - Merchant Agreement AEWM-SE-E3-20028083 (effective 6 Jul
                 2026): Commission 25% with a AED 6/order minimum, Bank Fee 2%
                 on top. Merchant-funded delivery subsidy AED 4 on orders with
                 a pre-voucher value >= AED 25 for the first 12 months after
                 each shop opened (keetaSubsidy; first Keeta orders: Motor City
                 28 Sep 2026, Jaddaf 16 Nov 2026). POS AED 500/device: not applied.
     Take Away / Pickup / Dine in / Phone Order - 0% (no aggregator).

   PLATFORM COST per order = commission + Keeta subsidy + Careem marketing
   (platformCostForOrder). Fixed monthly fees (FIXED_FEES, fixedFees()) are
   prorated by days and counted in profit alongside. Aggregator commission
   bills in Zoho are left out of expenses elsewhere, so nothing counts twice.
   Amounts are ex-VAT; FoodHive reclaims the 5% VAT on these fees. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHCommission = factory();
})(typeof self !== 'undefined' ? self : this, function () {

  const DAY = 86400000;
  // Dates below are UTC midnight boundaries for the Deliveroo rate tiers,
  // meant as Dubai-local (UTC+4) calendar-date cutovers -- rateForChannel()
  // shifts an order's raw receivedAt epoch ms by this same offset before
  // comparing, the same correction app.js/server.js apply everywhere else
  // for day-boundary logic (self-contained here rather than depending on
  // those files' helpers, since this module is also loaded standalone/in
  // Node). Without it, an order in the ~4-hour window after Dubai midnight
  // but before UTC midnight on a cutover date would be matched against the
  // wrong tier.
  const DUBAI_OFFSET_MS = 4 * 3600 * 1000;
  const D = (y, m, d) => Date.UTC(y, m - 1, d);

  const BASE_VAT = 1.05;
  const DELIVEROO_TIERS = [
    { from: -Infinity, to: D(2026, 9, 23), rate: 0.00 },
    { from: D(2026, 9, 23), to: D(2026, 10, 24), rate: 0.10 },
    { from: D(2026, 10, 24), to: Infinity, rate: 0.28 }
  ];

  // rate = commission, feeRate = payment / processing / bank fee, both on the base.
  const CHANNEL_RATES = {
    'Talabat': { rate: 0.24, feeRate: 0.02 },
    'Deliveroo': { tiers: DELIVEROO_TIERS },
    'Careem': { rate: 0.23, feeRate: 0.02 },
    'Noon': { rate: 0.19, feeRate: 0.02 },
    // AED 6 is the minimum for the 25% commission; the 2% bank fee is charged on top.
    'Keeta 2.0': { rate: 0.25, feeRate: 0.02, minFee: 6 }
  };
  const CAREEM_MARKETING = 0.04;
  const KEETA_SUBSIDY = { amount: 4, minValue: 25, months: 12, open: { 'Motor City': '2026-09-28', 'Jaddaf': '2026-11-16' } };
  // Monthly fees, ex-VAT, by kitchen (every contracted site is Motor City / Sports City).
  const FIXED_FEES = [
    { channel: 'Deliveroo', label: 'Platform fee (AED 50 × 86 sites)', location: 'Motor City', perMonth: 50 * 86, from: '2026-12-01' },
    { channel: 'Talabat', label: 'Monthly subscription (AED 262.50 incl. VAT)', location: 'Motor City', perMonth: 250, from: '2026-10-21' }
  ];

  const dubaiDay = ms => new Date(ms + DUBAI_OFFSET_MS).toISOString().slice(0, 10);
  const baseOf = o => (o.netSales || 0) * BASE_VAT;

  // Contract rate on the base (commission + fee).
  function contractRate(channel, atMs) {
    const cfg = CHANNEL_RATES[channel];
    if (!cfg) return 0;
    if (cfg.tiers) {
      const dubaiMs = atMs + DUBAI_OFFSET_MS;
      const t = cfg.tiers.find(t => dubaiMs >= t.from && dubaiMs < t.to);
      return t ? t.rate : 0;
    }
    return (cfg.rate || 0) + (cfg.feeRate || 0);
  }
  // Effective rate on ex-VAT net sales (what callers multiply netSales by).
  function rateForChannel(channel, atMs) { return contractRate(channel, atMs) * BASE_VAT; }

  function minFeeForChannel(channel) {
    const cfg = CHANNEL_RATES[channel];
    return (cfg && cfg.minFee) || 0;
  }

  function commissionForOrder(order) {
    const b = baseOf(order);
    if (b <= 0) return 0;
    const rate = contractRate(order.channel, order.receivedAt);
    if (rate <= 0) return 0;
    const cfg = CHANNEL_RATES[order.channel] || {};
    // A per-order minimum floors the commission part only; a separate
    // processing/bank fee (feeRate) is charged on top of it, not inside it.
    const feeRate = cfg.feeRate || 0;
    return Math.max((rate - feeRate) * b, minFeeForChannel(order.channel)) + feeRate * b;
  }
  // Keeta: AED 4 on orders with a pre-voucher value >= AED 25, for 12 months
  // from the shop's first trading day.
  function keetaSubsidy(o) {
    if (o.channel !== 'Keeta 2.0' || o.cancelled || !((o.receiptTotal || 0) >= KEETA_SUBSIDY.minValue)) return 0;
    const open = KEETA_SUBSIDY.open[o.location];
    if (!open) return 0;
    const d = dubaiDay(o.receivedAt);
    const end = new Date(Date.UTC(+open.slice(0, 4), +open.slice(5, 7) - 1 + KEETA_SUBSIDY.months, +open.slice(8, 10))).toISOString().slice(0, 10);
    return d >= open && d < end ? KEETA_SUBSIDY.amount : 0;
  }
  function careemMarketing(o) { return o.channel === 'Careem' ? Math.max(0, baseOf(o)) * CAREEM_MARKETING : 0; }
  function platformCostForOrder(o) { return commissionForOrder(o) + keetaSubsidy(o) + careemMarketing(o); }
  function platformParts(o) { const c = commissionForOrder(o), s = keetaSubsidy(o), m = careemMarketing(o); return { commission: c, subsidy: s, marketing: m, total: c + s + m }; }

  // Fixed monthly fees for the days from..to (inclusive, YYYY-MM-DD), prorated
  // by day. locs: kitchens to include (null = all); channels: likewise.
  function fixedFees(from, to, locs, channels) {
    const out = { total: 0, byChannel: {}, rows: [] };
    if (!from || !to || from > to) return out;
    FIXED_FEES.forEach(f => {
      if (locs && !locs.includes(f.location)) return;
      if (channels && !channels.includes(f.channel)) return;
      let amt = 0;
      for (let t = Date.parse(from + 'T00:00:00Z'), e = Date.parse(to + 'T00:00:00Z'); t <= e; t += DAY) {
        const d = new Date(t).toISOString().slice(0, 10);
        if (d < f.from) continue;
        const y = +d.slice(0, 4), m = +d.slice(5, 7);
        amt += f.perMonth / new Date(Date.UTC(y, m, 0)).getUTCDate();
      }
      amt = Math.round(amt * 100) / 100;
      if (!amt) return;
      out.total += amt; out.byChannel[f.channel] = (out.byChannel[f.channel] || 0) + amt;
      out.rows.push({ channel: f.channel, label: f.label, location: f.location, amount: amt, perMonth: f.perMonth, from: f.from });
    });
    out.total = Math.round(out.total * 100) / 100;
    return out;
  }

  function ebitda(netSales, commission, otherCosts) {
    return netSales - commission - (otherCosts || 0);
  }

  // Portal Rate Card panel (display only).
  const SRC = '~/Documents/Work/Reports, re-read 5 Dec 2026';
  const RATE_CARD = [
    { channel: 'Talabat', structure: '24% TGO Basic commission + 2% payment fee = 26% of the VAT-inclusive order value after your discount; AED 250 a month subscription (AED 262.50 incl. VAT) from 21 Oct 2026', note: 'tPro AED 4/order ≥ AED 30 (Pro customers not marked on orders); AED 525 registration (one-off)', verified: `LOA OQ-0010978599 (${SRC})` },
    { channel: 'Deliveroo', structure: 'Core Services Fee on GMV incl. VAT after your discounts: 0% to 22 Sep, 10% 23 Sep–23 Oct, 28% from 24 Oct 2026 (all 86 sites); Platform Fee AED 50 per site a month from 1 Dec 2026 (86 sites = AED 4,300)', note: 'Deliveroo-funded discounts stay in the base (orders carry your discount only)', verified: `Signed Service Pack (${SRC})` },
    { channel: 'Careem', structure: '23% commission + 2% processing = 25% of the order value after your promotions; plus a 4% monthly marketing commitment (shown as its own line)', note: 'Careem Plus AED 3/order (Plus customers not marked on orders)', verified: `Restaurant Enrollment Agreement + Schedule 1 (${SRC})` },
    { channel: 'Noon', structure: '19% Noon Food Fee + 2% payment processing = 21% of Item Revenue (incl. VAT, after your discounts)', note: 'noon one AED 3/order; 2% cancellation fee on orders you cancel after accepting; AED 4 over 15 km; 2.8% / 3.4% international / Amex cards (none of these on orders)', verified: `Noon Food Merchant Agreement + Annex (${SRC})` },
    { channel: 'Keeta 2.0', structure: '25% commission (AED 6 minimum per order) + 2% bank fee on top; AED 4 merchant-funded delivery subsidy on orders ≥ AED 25 before vouchers, first 12 months of each shop', note: 'POS AED 500 per device (one-off, if supplied)', verified: `Merchant Agreement AEWM-SE-E3-20028083 (${SRC})` },
    { channel: 'Take Away / Direct', structure: '0%: no aggregator', note: 'Pickup, Dine in, Phone Order and any other own channel', verified: 'No contract' }
  ];

  return { CHANNEL_RATES, BASE_VAT, FIXED_FEES, KEETA_SUBSIDY, CAREEM_MARKETING, contractRate, rateForChannel, minFeeForChannel, commissionForOrder, keetaSubsidy, careemMarketing, platformCostForOrder, platformParts, fixedFees, ebitda, RATE_CARD };
});
