/* Portal commission and platform costs from FoodHive's signed aggregator
   contracts (re-read 5 Dec 2026; files in ~/Documents/Work/Reports).
   Shared by the browser and Node.

   BASE. Every contract charges on the VAT-inclusive value of the items after
   FoodHive's own discounts:
     Deliveroo "GMV inclusive of VAT ... exclude Partner-Funded Discounts";
     Noon "Item Revenue ... including VAT, less discounts offered by you";
     Careem "each Order net of Restaurant promotions and discounts";
     Talabat / Keeta: their contracts do not say; the same value is assumed.
   In the order data receipt - discount = netSales x 1.05 on every channel, so
   base = netSales x 1.05 (BASE_VAT) less any delivery / packaging charges the
   order carries (o.charges, Jaddaf only): Noon and Deliveroo charge on menu
   items only. rateForChannel() returns the effective rate on ex-VAT net sales
   (contract rate x 1.05) for callers that multiply by netSales (growth.js,
   Targets).

   SCOPE. Talabat's LOA names Bagel Bloom (Motor City) only; Careem's Annex A
   lists an older brand list; the Deliveroo contracts list Sports City sites
   (86, Aug) and 12 brands at Sports City + Al Wasl (Jul). Every other brand
   and the Jaddaf stores are charged on the same terms (no separate contract
   in the folder).

   RATES (on the base):
     Talabat   - LOA OQ-0010978599 (21 Sep 2026): TGO Basic 24% + one 2%
                 payment fee (credit card, cash handling or Talabat Credit; one
                 per order) = 26%. Monthly subscription AED 262.50 incl. VAT
                 (AED 250 ex-VAT) from 21 Oct 2026. Registration AED 525
                 (one-off, not applied). tPro AED 4/order >= AED 30 for Pro
                 customers: not applied (no loyalty flag on orders).
     Deliveroo - Service Pack 12 Aug 2026 (86 Sports City sites, same schedule):
                 Core Services Fee 0% 12 Aug-22 Sep 2026, 10% 23 Sep-23 Oct,
                 28% from 24 Oct. Platform Fee AED 50/site/month ex-VAT from
                 1 Dec 2026 (86 sites). Service Pack 6 Jul 2026 (12 brands at
                 Sports City + Al Wasl, DELIVEROO_JULY_BRANDS): 0% to 13 Aug,
                 10% 14 Aug-15 Sep, 28% from 16 Sep. The 12 Aug pack lists all
                 12 brands' Sports City sites with its own dates and is later,
                 so it governs Motor City; the July dates apply only to orders
                 from another kitchen (Al Wasl = Jaddaf, from 28% anyway). Its AED 50/site from
                 1 Nov 2026 (24 sites) is not applied: 10 of the 12 brands have
                 never traded, so the sites are taken as not live.
     Careem    - Restaurant Enrollment Agreement (21 Jul 2026): Standard
                 Commission 23% + Processing Fee 2%. Schedule 1 Marketing
                 Commitment 4% of Net Sales a month (merchant ad spend, kept as
                 its own line, careemMarketing). Careem Plus orders pay
                 AED 3 instead of the 23% (no Plus flag on orders, so every
                 order is charged 23%: overstated for Plus orders). Marketing
                 from the second month (Sep 2026).
     Noon      - Noon Food Merchant Agreement + Annex: 19% of Item Revenue +
                 2% Payment Processing Fee; 2% Cancellation Fee on orders
                 cancelled after acceptance (cancelFee). Not applied (not on
                 orders): noon one AED 3/order, AED 4 over 15 km,
                 2.8% / 3.4% international / Amex cards.
     Keeta 2.0 - Merchant Agreement AEWM-SE-E3-20028083 (effective 6 Jul
                 2026): Commission 25% with a AED 6/order minimum, Bank Fee 2%
                 on top. Merchant-funded delivery subsidy AED 4 on orders with
                 a pre-voucher value >= AED 25 for the first 12 months after
                 each shop opened (keetaSubsidy; first Keeta orders: Motor City
                 28 Sep 2026, Jaddaf 16 Nov 2026). POS AED 500/device: not applied.
                 General Terms (Version 2025 Nov. 14): the base is Merchant
                 Revenue (menu items + packaging fees, after merchant-funded
                 discounts; delivery charges excluded); fees are VAT-inclusive
                 (no VAT added); payout cycles 1-7 / 8-14 / 15-21 / 22-end,
                 remitted within 4 business days. Registration AED 0 per shop.
     Take Away / Pickup / Dine in / Phone Order - 0% (no aggregator).

   PLATFORM COST per order = commission + Keeta subsidy + Careem marketing
   (platformCostForOrder); a Noon order cancelled after acceptance costs its
   2% cancellation fee (cancelFee). Fixed monthly fees (FIXED_FEES, fixedFees()) are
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

  // The earlier Deliveroo Service Pack (DocuSign 73692704..., commencement
  // 6 Jul 2026; Deliveroo.pdf, scanned) covers 12 brands at Sports City and Al
  // Wasl with its own dates. The later 12 Aug pack lists the same brands'
  // Sports City sites with its own schedule, so Motor City orders follow the
  // 12 Aug dates; the July dates apply to the brands' other sites only.
  const DELIVEROO_JULY_BRANDS = ['crepe house', 'bun yard', 'health bowl kitchen', 'highway burger', 'bakeman bakery', 'acai district', 'bagel bloom', 'breakfast garden', 'alley pasta', 'aria pizza', 'garden bowl co', 'akaber tabkha', 'akbar tabkha'];
  const DELIVEROO_JULY_TIERS = [
    { from: -Infinity, to: D(2026, 8, 14), rate: 0.00 },
    { from: D(2026, 8, 14), to: D(2026, 9, 16), rate: 0.10 },
    { from: D(2026, 9, 16), to: Infinity, rate: 0.28 }
  ];
  const brandKey = b => String(b || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();

  // rate = commission, feeRate = payment / processing / bank fee, both on the base.
  const CHANNEL_RATES = {
    'Talabat': { rate: 0.24, feeRate: 0.02 },
    'Deliveroo': { tiers: DELIVEROO_TIERS, brandTiers: { brands: DELIVEROO_JULY_BRANDS, tiers: DELIVEROO_JULY_TIERS } },
    'Careem': { rate: 0.23, feeRate: 0.02 },
    'Noon': { rate: 0.19, feeRate: 0.02 },
    // AED 6 is the minimum for the 25% commission; the 2% bank fee is charged on top.
    'Keeta 2.0': { rate: 0.25, feeRate: 0.02, minFee: 6 }
  };
  const CAREEM_MARKETING = 0.04;
  // Schedule 1: "the first Spending Interval shall commence in the second month
  // of this Agreement" (signed 21 Jul 2026, first Careem order 23 Aug 2026).
  const CAREEM_MARKETING_FROM = '2026-09-01';
  const KEETA_SUBSIDY = { amount: 4, minValue: 25, months: 12, open: { 'Motor City': '2026-09-28', 'Jaddaf': '2026-11-16' } };
  // Monthly fees, ex-VAT, by kitchen (every contracted site is Motor City / Sports City).
  const FIXED_FEES = [
    { channel: 'Deliveroo', label: 'Platform fee (AED 50 × 86 sites)', location: 'Motor City', perMonth: 50 * 86, from: '2026-12-01' },
    { channel: 'Talabat', label: 'Monthly subscription (AED 262.50 incl. VAT)', location: 'Motor City', perMonth: 250, from: '2026-10-21' }
  ];

  const dubaiDay = ms => new Date(ms + DUBAI_OFFSET_MS).toISOString().slice(0, 10);
  // Menu items only: Noon's Item Revenue excludes "packaging, delivery and any
  // other charges", Deliveroo's GMV is of "the Menu Items". Jaddaf (UrbanPiper)
  // orders carry those charges in o.charges (VAT-inclusive, inside net sales);
  // GrubCENTER orders have no such field.
  const chargesOf = o => Math.max(0, +o.charges || 0);
  // Keeta GTC 6.1: "Merchant Revenue" = menu item prices + packaging fees +
  // Difference to Minimum Order Value, less merchant-funded discounts. So a
  // Keeta order keeps its packaging in the base and leaves out only delivery
  // charges (o.deliveryCharges; when the order does not split its charges,
  // all of them are left out, as before).
  const deliveryOf = o => (o.deliveryCharges != null && isFinite(+o.deliveryCharges) ? Math.min(chargesOf(o), Math.max(0, +o.deliveryCharges)) : chargesOf(o));
  // Careem's processing fee is on "the total value of each Order net of Restaurant
  // promotions and discounts" (Careem agreement, Restaurant Charges), so its base
  // keeps delivery and packaging charges. Keeta leaves out delivery charges only.
  const baseOf = o => {
    const gross = (o.netSales || 0) * BASE_VAT;
    if (o.channel === 'Careem') return Math.max(0, gross);
    return Math.max(0, gross - (o.channel === 'Keeta 2.0' ? deliveryOf(o) : chargesOf(o)));
  };

  // Contract rate on the base (commission + fee).
  function tiersFor(cfg, brand, location) {
    return cfg.brandTiers && brand && location && location !== 'Motor City' && cfg.brandTiers.brands.includes(brandKey(brand)) ? cfg.brandTiers.tiers : cfg.tiers;
  }
  function contractRate(channel, atMs, brand, location) {
    const cfg = CHANNEL_RATES[channel];
    if (!cfg) return 0;
    if (cfg.tiers) {
      const dubaiMs = atMs + DUBAI_OFFSET_MS;
      const t = tiersFor(cfg, brand, location).find(t => dubaiMs >= t.from && dubaiMs < t.to);
      return t ? t.rate : 0;
    }
    return (cfg.rate || 0) + (cfg.feeRate || 0);
  }
  // What each platform's contract charges on the base, as shown on the dashboard.
  // Same base as baseOf(); figures come from CHANNEL_RATES, not retyped.
  const BASE_TEXT = {
    'Talabat': 'Menu value after discounts, excluding delivery and packaging charges',
    'Deliveroo': 'Menu item value after partner-funded discounts, excluding charges',
    'Careem': 'Order value after restaurant discounts, including delivery and packaging',
    'Noon': 'Item revenue, excluding packaging, delivery and other charges',
    'Keeta 2.0': 'Menu items and packaging, excluding delivery charges'
  };
  function contractTerms(channel, atMs, brand, location) {
    const cfg = CHANNEL_RATES[channel];
    if (!cfg) return null;
    const total = contractRate(channel, atMs, brand, location);
    const fee = cfg.tiers ? 0 : (cfg.feeRate || 0);
    const parts = { commission: Math.round((total - fee) * 1e6) / 1e6, fee, total, base: BASE_TEXT[channel] || '', note: '' };
    if (cfg.tiers) {
      const dubaiMs = atMs + DUBAI_OFFSET_MS;
      const t = tiersFor(cfg, brand, location).find(t => dubaiMs >= t.from && dubaiMs < t.to);
      if (t && isFinite(t.to)) parts.note = `Rate changes on ${dubaiDay(t.to)}`;
    }
    if (channel === 'Keeta 2.0') parts.note = `AED ${cfg.minFee} minimum on the ${Math.round(cfg.rate * 100)}% commission; the 2% fee is on top`;
    if (channel === 'Careem') parts.note = `Plus a ${Math.round(CAREEM_MARKETING * 100)}% marketing commitment on Net Sales, not in this rate`;
    return parts;
  }
  // Effective rate on ex-VAT net sales (what callers multiply netSales by).
  // (Keeta's fees include VAT, so its ex-VAT cost on the base is rate ÷ 1.05.)
  function rateForChannel(channel, atMs) { return contractRate(channel, atMs) * (channel === 'Keeta 2.0' ? 1 : BASE_VAT); }

  function minFeeForChannel(channel) {
    const cfg = CHANNEL_RATES[channel];
    return (cfg && cfg.minFee) || 0;
  }

  function commissionForOrder(order) {
    const b = baseOf(order);
    if (b <= 0) return 0;
    const rate = contractRate(order.channel, order.receivedAt, order.brand, order.location);
    if (rate <= 0) return 0;
    const cfg = CHANNEL_RATES[order.channel] || {};
    // A per-order minimum floors the commission part only; a separate
    // processing/bank fee (feeRate) is charged on top of it, not inside it.
    const feeRate = cfg.feeRate || 0;
    const fee = Math.max((rate - feeRate) * b, minFeeForChannel(order.channel)) + feeRate * b;
    // Keeta's fees include VAT (General Terms 6.5): the cost here is ex-VAT
    // like every other platform's, and payouts add the VAT back (VAT_ON_FEES).
    return order.channel === 'Keeta 2.0' ? fee / BASE_VAT : fee;
  }
  // Keeta: AED 4 on orders with a pre-voucher value >= AED 25, for 12 months
  // from the shop's first trading day.
  function keetaSubsidy(o) {
    if (o.channel !== 'Keeta 2.0' || o.cancelled || !(((o.receiptTotal || 0) - chargesOf(o)) >= KEETA_SUBSIDY.minValue)) return 0;
    const open = KEETA_SUBSIDY.open[o.location];
    if (!open) return 0;
    const d = dubaiDay(o.receivedAt);
    const end = new Date(Date.UTC(+open.slice(0, 4), +open.slice(5, 7) - 1 + KEETA_SUBSIDY.months, +open.slice(8, 10))).toISOString().slice(0, 10);
    return d >= open && d < end ? KEETA_SUBSIDY.amount / BASE_VAT : 0; // VAT-inclusive (GTC 6.5)
  }
  // Schedule 1: 4% of Net Sales, i.e. ex-VAT (the base ÷ 1.05).
  // Schedule 1: "Net Sales" is the value of Goods sold through Careem, excluding
  // Careem's commission, service fees, delivery fees, pick-up and small-order
  // fees. Packaging is not excluded, so only the delivery part of the charges comes off.
  function careemMarketing(o) {
    if (o.channel !== 'Careem' || dubaiDay(o.receivedAt) < CAREEM_MARKETING_FROM) return 0;
    const goods = Math.max(0, (o.netSales || 0) * BASE_VAT - deliveryOf(o));
    return (goods / BASE_VAT) * CAREEM_MARKETING;
  }
  // Noon Annex: "Cancellation Fees equal to 2% of Item Revenue" on an order
  // the merchant cancels after accepting it (cl. 5.a(c)). Only cancelled
  // orders carry it; everything else on them is nil.
  const NOON_CANCEL_FEE = 0.02;
  function cancelFee(o) { return o.channel === 'Noon' && o.cancelled && o.postCancelled ? baseOf(o) * NOON_CANCEL_FEE : 0; }
  function platformCostForOrder(o) { return commissionForOrder(o) + keetaSubsidy(o) + careemMarketing(o); }
  function platformParts(o) { const c = commissionForOrder(o), s = keetaSubsidy(o), m = careemMarketing(o); return { commission: c, subsidy: s, marketing: m, total: c + s + m }; }

  // Fixed monthly fees for the days from..to (inclusive, YYYY-MM-DD), prorated
  // by day. locs: kitchens to include (null = all); channels: likewise.
  // fees: the fee list to use (default FIXED_FEES; FHBooks.feeList adds one
  // Talabat subscription per brand LOA). countsFrom(channel) -> a day: only
  // fees starting after it count, and only on days after it (bank
  // settlements already carry the rest; FHBooks.feeCountsFrom).
  // skipDay(channel, day): a day the platform's own invoices already carry
  // the fee (mailbox tax invoices), so it is not prorated again.
  // countsFrom may also return { from, to }: the first and last day the
  // settlements cover. A fee that started before `to` then still counts on
  // days before `from`, which no settlement carries.
  function fixedFees(from, to, locs, channels, fees, countsFrom, skipDay) {
    const out = { total: 0, byChannel: {}, rows: [] };
    if (!from || !to || from > to) return out;
    (fees || FIXED_FEES).forEach(f => {
      const cov = countsFrom ? countsFrom(f.channel) : null;
      const after = cov && typeof cov === 'object' ? cov.to : cov;
      const before = cov && typeof cov === 'object' ? cov.from : null;
      // Started before the last settlement: inside the bank cost, except on
      // days before the first one.
      const onlyBefore = !!(after && f.from <= after);
      if (onlyBefore && !(before && f.from < before)) return;
      if (locs && !locs.includes(f.location)) return;
      if (channels && !channels.includes(f.channel)) return;
      let amt = 0;
      for (let t = Date.parse(from + 'T00:00:00Z'), e = Date.parse(to + 'T00:00:00Z'); t <= e; t += DAY) {
        const d = new Date(t).toISOString().slice(0, 10);
        if (d < f.from || (onlyBefore ? d >= before : after && d <= after) || (skipDay && skipDay(f.channel, d))) continue;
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

  // When each aggregator pays for a day's sales, from the contracts (re-read
  // 5 Dec 2026) and checked against Zoho's transfers to 7 Oct 2026.
  //  - Deliveroo Service Pack 11.3-11.5: weekly periods ending each Sunday,
  //    paid within 2 business days (Zoho: every Wednesday).
  //  - Careem Enrollment Agreement, Restaurant Payments: settled weekly; lag
  //    not stated (Zoho: mostly Wednesday after the week).
  //  - Noon Merchant Agreement 6.c: balance remitted fortnightly; Zoho
  //    transfers 7 Sep, 22 Sep, 7 Oct = 8-10 days after fortnights ending on
  //    Sundays 30 Aug, 13 Sep, 27 Sep.
  //  - Keeta General Terms 6.6-6.7: billing cycles 1st-7th, 8th-14th,
  //    15th-21st and 22nd-month end; Net Merchant Revenue remitted within 4
  //    Business Days (banks open; not Sat, Sun or public holidays) after each.
  //  - Talabat's LOA does not state payout timing (in its online T&Cs):
  //    weekly assumed, as the user chose.
  // Weekly periods run Monday-Sunday; due = the period's last day + lag days.
  const PAYOUT_TERMS = {
    Deliveroo: { cycle: 'weekly', lagBusinessDays: 2, contracted: true, label: 'Weekly (Mon–Sun), paid within 2 business days', basis: 'Deliveroo Service Pack cl. 11.3–11.5' },
    Careem: { cycle: 'weekly', lagDays: 3, contracted: false, label: 'Weekly; paid about 3 days after each week (observed)', basis: 'Careem Restaurant Enrollment Agreement: settled "on a weekly basis", no day count. Observed bank credits Aug–Dec 2026: 2–4 days after the week (median 3)' },
    Noon: { cycle: 'fortnightly', anchor: '2026-08-30', lagDays: 7, contracted: false, label: 'Fortnightly; paid about 7 days after each period (observed)', basis: 'Noon Food Merchant Agreement cl. 6.c: remitted fortnightly, no day count. Observed bank credits: 5–8 days after period end (median 7)' },
    Talabat: { cycle: 'twiceWeekly', lagDays: 4, contracted: false, label: 'Twice a week (Sat–Mon, Tue–Fri), paid about 4 days later (observed)', basis: 'Talabat LOA sets no payout frequency (cl. 1.7–1.9). Observed bank credits: 2–5 days after each run (median 4)' },
    'Keeta 2.0': { cycle: 'quarterMonth', lagBusinessDays: 4, contracted: true, label: '1–7, 8–14, 15–21, 22–month end; paid within 4 business days', basis: 'Keeta General Terms (2025-11-14) cl. 6.6–6.7' }
  };
  const DAY_MS = 86400000;
  const isoAdd = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10);
  // Payout period and due date for a sale on `day` (YYYY-MM-DD, Dubai).
  // null for channels without a payout (own channels).
  function payoutDue(channel, day) {
    const t = PAYOUT_TERMS[channel];
    if (!t || !day) return null;
    const dow = new Date(Date.parse(day + 'T00:00:00Z')).getUTCDay(); // 0 Sun
    let periodEnd, periodFrom;
    if (t.cycle === 'quarterMonth') {
      const dd = +day.slice(8, 10), ym = day.slice(0, 8);
      const last = new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7), 0)).getUTCDate();
      const start = dd <= 7 ? 1 : dd <= 14 ? 8 : dd <= 21 ? 15 : 22, end = start === 22 ? last : start + 6;
      periodFrom = ym + String(start).padStart(2, '0'); periodEnd = ym + String(end).padStart(2, '0');
    } else if (t.cycle === 'fortnightly') {
      const n = Math.round((Date.parse(day + 'T00:00:00Z') - Date.parse(t.anchor + 'T00:00:00Z')) / DAY_MS);
      periodEnd = isoAdd(t.anchor, Math.ceil(n / 14) * 14);
    } else if (t.cycle === 'twiceWeekly') {
      // Sat–Mon and Tue–Fri (Talabat's "Balance Net Online sales till …" runs).
      const toEnd = dow === 6 ? 2 : dow === 0 ? 1 : dow === 1 ? 0 : 5 - dow;
      periodEnd = isoAdd(day, toEnd);
      periodFrom = isoAdd(periodEnd, dow === 6 || dow === 0 || dow === 1 ? -2 : -3);
    } else periodEnd = isoAdd(day, (7 - dow) % 7);
    if (!periodFrom) periodFrom = isoAdd(periodEnd, t.cycle === 'fortnightly' ? -13 : -6);
    let dueOn;
    if (t.lagBusinessDays) {
      dueOn = periodEnd;
      for (let k = 0; k < t.lagBusinessDays;) { dueOn = isoAdd(dueOn, 1); const w = new Date(Date.parse(dueOn + 'T00:00:00Z')).getUTCDay(); if (w !== 0 && w !== 6) k++; }
    } else dueOn = isoAdd(periodEnd, t.lagDays);
    // contracted: the due date is a contract term (overdue is judged on it);
    // otherwise it is the observed payment timing, shown as expected.
    return { periodFrom, periodEnd, dueOn, contracted: !!t.contracted };
  }

  function ebitda(netSales, commission, otherCosts) {
    return netSales - commission - (otherCosts || 0);
  }

  // Portal Rate Card panel (display only).
  const SRC = '~/Documents/Work/Reports and Downloads, re-read 8 Dec 2026';
  const RATE_CARD = [
    { channel: 'Talabat', structure: '24% TGO Basic commission + 2% payment fee = 26% of the VAT-inclusive order value after your discount; AED 250 a month subscription (AED 262.50 incl. VAT) from 21 Oct 2026', note: 'tPro AED 4/order ≥ AED 30 (Pro customers not marked on orders); AED 525 registration (one-off). The LOA names Bagel Bloom only; other brands charged the same. It does not state whether the % is on the price with or without VAT (Talabat\'s online T&Cs): taken as with VAT', verified: `LOA OQ-0010978599 (${SRC})` },
    { channel: 'Deliveroo', structure: 'Core Services Fee on menu items incl. VAT after your discounts: 0% to 22 Sep, 10% 23 Sep–23 Oct, 28% from 24 Oct 2026 (86 Sports City sites, 12 Aug contract); Platform Fee AED 50 per site a month from 1 Dec 2026 (86 sites = AED 4,300). The 6 Jul contract\'s 12 brands (Highway Burger, Bagel Bloom…) follow the 12 Aug dates at Sports City (the later contract); its own dates (0% to 13 Aug, 10% to 15 Sep, 28% from 16 Sep) apply only at their other sites', note: 'The 6 Jul contract\'s AED 50 per site from 1 Nov (24 sites): 10 of its 12 brands have never traded, taken as not live. Jaddaf stores: no contract in the folder, charged as above. Deliveroo-funded discounts stay in the base (orders carry your discount only)', verified: `Signed Service Pack (${SRC})` },
    { channel: 'Careem', structure: '23% commission + 2% processing = 25% of the order value after your promotions; plus a 4% monthly marketing commitment (shown as its own line)', note: 'Careem Plus orders pay AED 3 instead of the 23% (Plus not marked on orders, so 23% is charged on all: overstated for Plus orders). Marketing commitment from the second month (Sep 2026). Brands not in Annex A charged the same', verified: `Restaurant Enrollment Agreement + Schedule 1 (${SRC})` },
    { channel: 'Noon', structure: '19% Noon Food Fee + 2% payment processing = 21% of Item Revenue (incl. VAT, after your discounts, excluding packaging and delivery charges)', note: '2% cancellation fee on orders you cancel after accepting (applied); not on orders: noon one AED 3/order; AED 4 over 15 km; 2.8% / 3.4% international / Amex cards (none of these on orders)', verified: `Noon Food Merchant Agreement + Annex (${SRC})` },
    { channel: 'Keeta 2.0', structure: '25% commission (AED 6 minimum per order) + 2% bank fee on top, on Merchant Revenue (menu items + packaging fees after your discounts; delivery charges excluded); AED 4 merchant-funded delivery subsidy on orders ≥ AED 25 before vouchers, first 12 months of each shop; paid for 1–7, 8–14, 15–21 and 22–month end within 4 business days', note: 'Fees are VAT-inclusive (no VAT added). Registration AED 0; POS AED 500 per device (one-off, if supplied). Term to 31 Jul 2027, then yearly; 30 days notice', verified: `Merchant Agreement AEWM-SE-E3-20028083 + General Terms 2025-11-14 (${SRC})` },
    { channel: 'Take Away / Direct', structure: '0%: no aggregator', note: 'Pickup, Dine in, Phone Order and any other own channel', verified: 'No contract' }
  ];

  return { PAYOUT_TERMS, payoutDue, NOON_CANCEL_FEE, cancelFee, CHANNEL_RATES, BASE_VAT, contractTerms, FIXED_FEES, KEETA_SUBSIDY, CAREEM_MARKETING, CAREEM_MARKETING_FROM, DELIVEROO_JULY_BRANDS, baseOf, contractRate, rateForChannel, minFeeForChannel, commissionForOrder, keetaSubsidy, careemMarketing, platformCostForOrder, platformParts, fixedFees, ebitda, RATE_CARD };
});
