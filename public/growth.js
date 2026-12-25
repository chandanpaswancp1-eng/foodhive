/* Target split, channel promotion plans and Growth Playbook maths for the
   Targets page. Pure functions only (no DOM, no globals) so the same file
   runs in the browser like normalize.js / commission.js and can be unit-tested
   in Node via module.exports.

   Every impact is an ESTIMATE. Each rule returns an `assumption` string so
   the UI can show the working. Thresholds live in CONFIG. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHGrowth = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CONFIG = {
    ragOnTrack: 0.98,         // achieved / pro-rated target at or above this = On track
    ragAtRisk: 0.90,          // at or above this = At risk, below = Off track
    minOrders: 20,            // minimum sample before any rule fires
    statsDays: 30,            // window for channel profiles (weekday, hour, AOV, discount)
    weekdayDip: 0.85,         // weekday average below 85% of channel average = weak day
    weekdayLift: 0.90,        // deal aims to lift a weak day to 90% of the channel average
    channelCapture: 0.30,     // share of a channel's shortfall a visibility or steer promo wins back
    discountExcessPts: 5,     // channel discount % of receipt this many points above company = leakage
    discountRecovery: 0.5,    // share of excess discount assumed recoverable by tightening offers
    aovUplift: 1.2,           // spend-above offer threshold = AOV x 1.2
    aovAdoption: 0.15,        // share of forecast orders that take the spend-above offer
    daypartWindow: [8, 23],   // hours considered for quiet-hour combos (late-night hours are closed, not quiet)
    daypartLowShare: 0.25,    // an hour below 25% of the channel's median active hour = quiet
    daypartAdoption: 0.15,    // share of quiet-hour gap won back by a daypart combo
    cancelRecovery: 0.25,     // share of cancelled receipt value assumed recoverable by ops fixes
    cancelFlagMultiple: 1.5,  // channel cancel rate this many times company rate = fix first
    cancelFlagMin: 0.05,      // and at least this absolute rate
    // Rates are the channel's whole platform cost ÷ Net Sales (commission,
    // fees, subsidies, marketing; actual over 30 days where known), so the
    // bands sit above the contract commission alone.
    pushCommission: 0.25,     // platform cost at or below this = Push volume stance
    marginGuardCommission: 0.35, // platform cost at or above this = Protect margin stance
    variableCostRate: 0.30,   // food + packaging share of Net Sales when ctx.variableCostRate is not given
    promoBudgetShare: 0.35,   // share of incremental contribution a promotion may spend (assumption)
    tiltMin: 0.75,            // split clamp: channel target stays within 75%-125% of its plain-share amount
    tiltMax: 1.25,
    bundleMinPairs: 10,       // company menu: co-occurrences needed before suggesting a combo
    bundleAdoption: 0.10,
    comboDiscount: 0.10,
    ratingRisk: 4.0,          // brand average below this = fix before promoting
    volumeBuildShare: 0.03,       // channel share of orders below this = Volume Build campaign
    visibilityMaxCommission: 0.25, // commission at or below this qualifies for Funded Visibility
    assortmentMaxRatio: 0.25,     // channel brand count below 25% of the widest channel = Assortment Expansion
    assortmentRamp: 0.25,         // month-one share of added brands' sales (assumption)
    topBrandsToAdd: 5,            // brands listed for Assortment Expansion
    directDiscountTarget: 35,     // Direct Channel Upgrade discount depth target (%)
    minBasketGuard: 24,           // Keeta: AED 6 minimum ÷ 25% = AED 24 basket incl. VAT, below which the floor bites
    hotItemDays: 3            // 86 events on this many distinct days for a top seller = supply issue
  };

  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const dayOfKey = k => new Date(k + 'T00:00:00Z').getUTCDay();
  const addDaysKey = (k, n) => { const d = new Date(k + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const daysInMonth = mk => { const [y, m] = mk.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
  const sumBy = (arr, f) => arr.reduce((s, x) => s + (f(x) || 0), 0);
  const round = (n, d = 0) => { const p = Math.pow(10, d); return Math.round(n * p) / p; };
  const pad2 = n => String(n).padStart(2, '0');

  // ---------- target vs achievement ----------
  // Achieved is compared with the target pro-rated to today, so a month that
  // is 10/31 done with 10/31 of the target achieved reads as on pace.
  // partialDay: the last elapsed day is today and still trading. Pace and the
  // daily rate are then measured on complete days only (today's sales so far,
  // todaySoFar, still count in achieved), and today counts as a day still to
  // come. Counting a part-day as a full one read an on-pace month as At risk.
  // projected may be passed in (the weekday-seasonal projection the Sales
  // page uses) so both pages show the same month-end figure.
  function achievement({ achieved, target, elapsedDays, totalDays, partialDay = false, todaySoFar = 0, projected: projectedIn }) {
    const completeDays = Math.max(0, elapsedDays - (partialDay ? 1 : 0));
    const achievedComplete = achieved - (partialDay ? todaySoFar : 0);
    const expectedToDate = target * (completeDays / totalDays);
    const remainingDays = Math.max(0, totalDays - completeDays);
    const gap = target - achieved;
    const pct = target > 0 ? achieved / target : null;
    const paceRatio = expectedToDate > 0 ? achievedComplete / expectedToDate : null;
    const currentDaily = completeDays > 0 ? achievedComplete / completeDays : 0;
    // Still needed = target − everything achieved so far (today's part-day sales
    // included), spread over the days left (today counts as one of them).
    const requiredDaily = remainingDays > 0 ? Math.max(0, target - achieved) / remainingDays : 0;
    const flatProjected = achievedComplete + (partialDay ? Math.max(todaySoFar, currentDaily) : 0) + currentDaily * Math.max(0, totalDays - elapsedDays);
    const projected = projectedIn != null ? projectedIn : flatProjected;
    // What the month will still miss at the current pace: the part promotions
    // need to close (the gap to date also holds sales the run-rate brings in).
    const shortfall = Math.max(0, target - projected);
    // No complete day yet (the 1st while still trading): nothing to judge pace
    // on, so "early" rather than "No target".
    let rag = target > 0 ? 'early' : 'none';
    if (target > 0 && paceRatio != null) {
      rag = paceRatio >= CONFIG.ragOnTrack ? 'on' : paceRatio >= CONFIG.ragAtRisk ? 'risk' : 'off';
    }
    return { target, achieved, pct, gap, shortfall, expectedToDate, paceRatio, currentDaily, requiredDaily, projected, remainingDays, completeDays, rag };
  }

  // Projected RAG for a month that has not started (no pace to measure).
  function projectedRag(projected, target) {
    if (!(target > 0)) return 'none';
    const r = projected / target;
    return r >= CONFIG.ragOnTrack ? 'on' : r >= CONFIG.ragAtRisk ? 'risk' : 'off';
  }

  // ---------- channel target split ----------
  // Base weight = channel share of recent sales. Adjusted weight also scales
  // by (1 - commission), so a 0%-commission channel earns a little more of the
  // target than an equal-sales 28%-commission channel. Each channel is clamped
  // to [tiltMin, tiltMax] x its plain-share amount, so the tilt stays modest.
  // Orders are split by order share with no margin tilt.
  function splitTarget({ total = 0, orderTotal = 0, sales30 = {}, orders30 = {}, commissionRates = {} }) {
    const chans = Object.keys(sales30).filter(c => sales30[c] > 0);
    const plainSum = sumBy(chans, c => sales30[c]);
    if (!chans.length || plainSum <= 0) return {};
    const plain = {}, adj = {};
    chans.forEach(c => { plain[c] = sales30[c] / plainSum; adj[c] = plain[c] * (1 - (commissionRates[c] || 0)); });
    const adjSum = sumBy(chans, c => adj[c]) || 1;
    const lo = c => total * plain[c] * CONFIG.tiltMin;
    const hi = c => total * plain[c] * CONFIG.tiltMax;
    const out = {};
    chans.forEach(c => { out[c] = total * adj[c] / adjSum; });
    // Clamp, then push any residual onto channels still inside their band.
    for (let pass = 0; pass < 5; pass++) {
      chans.forEach(c => { out[c] = Math.min(hi(c), Math.max(lo(c), out[c])); });
      const residual = total - sumBy(chans, c => out[c]);
      const free = chans.filter(c => out[c] > lo(c) + 1e-9 && out[c] < hi(c) - 1e-9);
      if (Math.abs(residual) < 0.5 || !free.length) break;
      const fs = sumBy(free, c => out[c]);
      free.forEach(c => { out[c] += residual * out[c] / fs; });
    }
    const ordSum = sumBy(chans, c => orders30[c] || 0) || 1;
    const result = {};
    chans.forEach(c => {
      result[c] = {
        sales: round(out[c]),
        orders: round(orderTotal * (orders30[c] || 0) / ordSum),
        sharePct: round(plain[c] * 100, 1),
        commissionPct: round((commissionRates[c] || 0) * 100, 1)
      };
    });
    return result;
  }

  // ---------- channel profile helpers ----------
  // rows: { key (YYYY-MM-DD), netSales, receiptTotal, discount, cancelled, hour, receiptValue }
  function channelProfile(rows, days) {
    const live = rows.filter(r => !r.cancelled);
    const receipt = sumBy(live, r => r.receiptTotal);
    const discount = sumBy(live, r => r.discount);
    const net = sumBy(live, r => r.netSales);
    const cancelled = rows.filter(r => r.cancelled);
    const hourCounts = new Array(24).fill(0);
    live.forEach(r => { if (r.hour != null && r.hour >= 0 && r.hour < 24) hourCounts[r.hour]++; });
    const dayNet = new Map();
    live.forEach(r => dayNet.set(r.key, (dayNet.get(r.key) || 0) + r.netSales));
    const dow = Array.from({ length: 7 }, () => ({ net: 0, days: 0 }));
    dayNet.forEach((v, k) => { const d = dow[dayOfKey(k)]; d.net += v; d.days++; });
    return {
      orders: live.length, net, receipt, discount,
      aov: live.length ? net / live.length : 0,
      discPct: receipt > 0 ? discount / receipt * 100 : 0,
      cancelRate: rows.length ? cancelled.length / rows.length : 0,
      cancelledValue: sumBy(cancelled, r => r.receiptTotal),
      hourCounts, days,
      dowAvg: dow.map(d => (d.days ? d.net / d.days : 0)),
      dowDays: dow.map(d => d.days)
    };
  }

  // Weekdays whose average is well below the channel's own average, with the
  // uplift from lifting them to the target level for each remaining occurrence.
  function weakWeekdays(prof, remainingDows) {
    const seen = [0, 1, 2, 3, 4, 5, 6].filter(i => prof.dowDays[i] > 0);
    if (seen.length < 5) return [];
    const overall = sumBy(seen, i => prof.dowAvg[i]) / seen.length;
    return seen
      .filter(i => prof.dowDays[i] >= 2 && prof.dowAvg[i] < overall * CONFIG.weekdayDip)
      .map(i => {
        const occurrences = remainingDows.filter(d => d === i).length;
        const uplift = Math.max(0, overall * CONFIG.weekdayLift - prof.dowAvg[i]) * occurrences;
        return { name: DOW[i], avg: prof.dowAvg[i], uplift };
      })
      .filter(w => w.uplift > 0)
      .sort((a, b) => b.uplift - a.uplift)
      .slice(0, 2);
  }

  // Hours inside the channel's operating range that run well below its median active hour.
  function quietHours(prof) {
    const active = [];
    prof.hourCounts.forEach((c, h) => { if (c > 0) active.push(h); });
    if (active.length < 4 || prof.days <= 0) return null;
    const minH = active[0], maxH = active[active.length - 1];
    const daily = prof.hourCounts.map(c => c / prof.days);
    const levels = daily.slice(minH, maxH + 1).filter(v => v > 0).sort((a, b) => a - b);
    const median = levels[Math.floor(levels.length / 2)] || 0;
    if (median <= 0) return null;
    const low = [];
    const [wFrom, wTo] = CONFIG.daypartWindow;
    for (let h = Math.max(minH, wFrom); h <= Math.min(maxH, wTo); h++) {
      // Zero-order hours are closed, not quiet: only thin but trading hours qualify.
      if (daily[h] > 0 && daily[h] < median * CONFIG.daypartLowShare) low.push({ h, gap: median - daily[h] });
    }
    if (!low.length) return null;
    return { hours: low.map(x => x.h), gapDaily: sumBy(low, x => x.gap) };
  }

  const hourLabel = hs => hs.map(h => pad2(h) + ':00').join(', ');

  // ---------- per-channel promotion plans ----------
  // ctx: {
  //   history:  rows for the stats window (all channels, cancelled included), see channelProfile
  //   monthRows: { channel, cancelled, netSales } for the target month, all channels
  //   targets:  { [channel]: { sales, orders } }
  //   commissionRates: { [channel]: rate }   (0.26 = 26%)
  //   elapsedDays, totalDays, remainingDays, monthKey, asOfDay (0 if no data)
  // }
  function channelPlans(ctx) {
    const hist = ctx.history || [];
    const baseline = channelProfile(hist, CONFIG.statsDays);
    // Days the history actually covers (complete days with orders), so per-day
    // rates aren't understated when the window holds fewer than 30 days.
    const histDays = new Set(hist.map(r => r.key)).size || CONFIG.statsDays;
    const companyDisc = baseline.discPct;
    const companyCancel = baseline.cancelRate;

    // Dates still to come in the month, as weekday indexes.
    const remainingDows = [];
    for (let d = ctx.asOfDay + 1; d <= ctx.totalDays; d++) remainingDows.push(dayOfKey(ctx.monthKey + '-' + pad2(d)));

    const histChannels = [...new Set(hist.map(r => r.channel))];
    const channelSet = [...new Set([...Object.keys(ctx.targets || {}), ...histChannels])];

    const brandsByCh = ctx.brandsByCh || {};
    const maxBrands = Math.max(1, ...Object.values(brandsByCh).map(b => b.length));
    const reqByCh = Object.fromEntries(channelRequirements({ history: hist, commissionRates: ctx.commissionRates || {}, brandsByCh }).map(r => [r.channel, r]));
    const plans = channelSet.map(ch => {
      const rows = hist.filter(r => r.channel === ch);
      const prof = channelProfile(rows, CONFIG.statsDays);
      const t = (ctx.targets || {})[ch] || { sales: 0, orders: 0 };
      if (prof.orders < CONFIG.minOrders && !(t.sales > 0)) return null;

      // Planning mode (ctx.forecast given): the month has not started, so the
      // figure is a projection from the run-rate rather than sales to date.
      const planning = !!ctx.forecast;
      const monthLive = (ctx.monthRows || []).filter(r => r.channel === ch && !r.cancelled);
      const achieved = planning ? (ctx.forecast[ch] || 0) : sumBy(monthLive, r => r.netSales);
      const todaySoFar = ctx.partialDay ? sumBy(monthLive.filter(r => r.key === ctx.todayKey), r => r.netSales) : 0;
      const ach = achievement({ achieved, target: t.sales || 0, elapsedDays: ctx.elapsedDays, totalDays: ctx.totalDays, partialDay: !planning && !!ctx.partialDay, todaySoFar, projected: !planning && ctx.projected ? ctx.projected[ch] : undefined });
      // The amount promotions have to close. Planning: target minus forecast.
      // In progress: target minus the projection at the current pace, not
      // minus sales to date (that also holds sales the run-rate will bring).
      const need = planning ? Math.max(0, ach.gap) : ach.shortfall;
      const c = (ctx.commissionRates || {})[ch] || 0;
      // Contribution per AED of Net Sales: after platform cost, food and
      // packaging (promotion budgets are a share of it, never below 0).
      const contrib = Math.max(0, 1 - c - (ctx.variableCostRate != null ? ctx.variableCostRate : CONFIG.variableCostRate));
      const aov = prof.aov;
      const perDayWindow = histDays;

      const cancelFlag = prof.cancelRate >= Math.max(CONFIG.cancelFlagMin, companyCancel * CONFIG.cancelFlagMultiple);
      let stance = 'Balanced';
      if (cancelFlag) stance = 'Fix first';
      else if (c >= CONFIG.marginGuardCommission) stance = 'Protect margin';
      else if (c <= CONFIG.pushCommission) stance = 'Push volume';

      const promos = [];
      const remaining = ctx.remainingDays;
      const dailyOrders = prof.orders / perDayWindow;

      // 1. Spend-above offer: AOV below target AOV, or discount well above company.
      const tAov = t.orders ? t.sales / t.orders : null;
      const excessDiscDaily = Math.max(0, prof.discount - companyDisc / 100 * prof.receipt) / perDayWindow;
      if (prof.orders >= CONFIG.minOrders && remaining > 0 &&
          ((tAov != null && aov < tAov) || prof.discPct >= companyDisc + CONFIG.discountExcessPts)) {
        const forecast = dailyOrders * remaining;
        const uplift = forecast * aov * (CONFIG.aovUplift - 1) * CONFIG.aovAdoption
          + excessDiscDaily * remaining * CONFIG.discountRecovery;
        const threshold = Math.round(aov * CONFIG.aovUplift);
        promos.push({
          title: stance === 'Protect margin' ? 'Bundle and spend-above offer, no blanket discount' : `Spend AED ${threshold} or more to get the offer`,
          mechanic: `Replace the flat ${round(prof.discPct, 1)}% discount with a threshold offer`,
          when: 'All days', effort: 'Low', uplift, counts: true,
          assumption: `${round(forecast)} forecast orders x AOV ${round(aov, 2)} x ${round((CONFIG.aovUplift - 1) * 100)}% uplift x ${CONFIG.aovAdoption * 100}% adoption, plus ${CONFIG.discountRecovery * 100}% of excess discount`
        });
      }

      // 2. Weekday deal on this channel's own weak days.
      const weak = remaining > 0 ? weakWeekdays(prof, remainingDows) : [];
      if (weak.length) {
        promos.push({
          title: `Weekday deal on ${weak.map(w => w.name).join(' and ')}`,
          mechanic: 'Targeted day offer on the channel\'s weakest weekdays',
          when: weak.map(w => w.name).join(', '), effort: 'Low',
          uplift: sumBy(weak, w => w.uplift), counts: true,
          assumption: `Lift ${weak.map(w => w.name).join('/')} to ${CONFIG.weekdayLift * 100}% of the channel's average day, for the remaining occurrences`
        });
      }

      // 3. Quiet-hour combo.
      const quiet = remaining > 0 ? quietHours(prof) : null;
      if (quiet) {
        promos.push({
          title: `Lunch or happy-hour combo at ${hourLabel(quiet.hours)}`,
          mechanic: 'Combo or bundle offer scheduled only in the quiet hours',
          when: hourLabel(quiet.hours), effort: 'Low',
          uplift: quiet.gapDaily * remaining * aov * CONFIG.daypartAdoption, counts: true,
          assumption: `Close the gap to the channel's median hour on ${quiet.hours.length} quiet hours, ${CONFIG.daypartAdoption * 100}% adoption at AOV ${round(aov, 2)}`
        });
      }

      // 4. Visibility push for a behind-pace channel with a low commission.
      if (need > 0 && c > 0 && c <= 0.25 && stance !== 'Fix first') {
        const peak = prof.dowAvg.indexOf(Math.max(...prof.dowAvg));
        promos.push({
          title: 'Sponsored placement on the channel\'s peak days',
          mechanic: 'Boost visibility only where orders already come in',
          when: peak >= 0 ? DOW[peak] + ' and busiest days' : 'Peak days', effort: 'Medium',
          uplift: need * CONFIG.channelCapture, counts: true,
          assumption: `${CONFIG.channelCapture * 100}% of the AED ${round(need)} gap recovered`
        });
      }

      // 5. Self-pickup steer for 0%-commission channels.
      if (need > 0 && c === 0) {
        promos.push({
          title: 'Self-pickup incentive and reorder offer',
          mechanic: 'Reward pickup and repeat orders; no platform commission applies',
          when: 'All days', effort: 'Medium',
          uplift: need * CONFIG.channelCapture, counts: true,
          assumption: `${CONFIG.channelCapture * 100}% of the AED ${round(need)} gap recovered`
        });
      }

      // 6. Cancellations first: shown, but not counted towards the target.
      if (cancelFlag) {
        promos.push({
          title: 'Fix cancellations before promoting this channel',
          mechanic: 'Reduce preparation and acceptance misses on this channel',
          when: 'Before any promotion', effort: 'Medium',
          uplift: prof.cancelledValue / perDayWindow * remaining * CONFIG.cancelRecovery, counts: false,
          assumption: `Cancel rate ${round(prof.cancelRate * 100, 1)}% vs company ${round(companyCancel * 100, 1)}%; ${CONFIG.cancelRecovery * 100}% of cancelled value recoverable. Not counted in coverage`
        });
      }

      // Brand coverage: top company brands this channel does not sell yet.
      const brandsHere = brandsByCh[ch] || [];
      const missingBrands = Object.entries(ctx.brandNet || {})
        .filter(([b]) => !brandsHere.includes(b))
        .sort((a, b) => b[1] - a[1]).slice(0, CONFIG.topBrandsToAdd).map(([b]) => b);
      const brandRatio = brandsHere.length / maxBrands;
      if (missingBrands.length && brandRatio < CONFIG.assortmentMaxRatio && remaining > 0) {
        const avgNetPerBrand = prof.net / Math.max(1, brandsHere.length);
        promos.push({
          title: `Add ${missingBrands.length} top-selling brands`,
          mechanic: 'Bring brands that sell well on other channels onto this one',
          when: 'All days', effort: 'High',
          uplift: missingBrands.length * avgNetPerBrand * (remaining / histDays) * CONFIG.assortmentRamp,
          counts: true,
          assumption: `${missingBrands.length} brands x channel average net per brand AED ${round(avgNetPerBrand)} x ${remaining}/${histDays} days of history x ${CONFIG.assortmentRamp * 100}% month-one ramp (assumption)`
        });
      }

      // Budget: auto cap from promo margins; an override scales uplift down when below the cap.
      const shownAll = promos.sort((a, b) => b.uplift - a.uplift).slice(0, 5)
        .map(p => ({ ...p, uplift: round(p.uplift), budget: p.counts && p.uplift > 0 ? round(p.uplift * contrib * CONFIG.promoBudgetShare) : 0 }));
      // Counted uplift never exceeds the channel gap: scale all promotions down together first.
      const gapNow = need;
      const countedRaw = sumBy(shownAll.filter(p => p.counts), p => p.uplift);
      const gapCap = gapNow > 0 && countedRaw > gapNow ? gapNow / countedRaw : 1;
      const baseShown = shownAll.map(p => ({ ...p, uplift: round(p.uplift * gapCap, 2), budget: round(p.budget * gapCap, 2) }));
      // Auto cap is the budget after the gap cap. An override below it scales everything down proportionally.
      const autoBudget = sumBy(baseShown, p => p.budget);
      const override = ctx.budgets ? (+ctx.budgets[ch] || 0) : 0;
      const factor = override > 0 && autoBudget > 0 && override < autoBudget ? override / autoBudget : 1;
      const shown = baseShown.map(p => ({ ...p, uplift: round(p.uplift * factor, 2), budget: round(p.budget * factor, 2) }));
      const uplift = sumBy(shown.filter(p => p.counts), p => p.uplift);
      const promoBudget = sumBy(shown, p => p.budget);
      const effBudget = override > 0 ? override : autoBudget;
      const aboveCap = override > 0 && override > autoBudget;
      const gap = need;
      const campaign = campaignBrief({ channel: ch, stance, cancelFlag, gap, commissionPct: round(c * 100, 1), budget: round(effBudget), uplift: round(uplift) },
        reqByCh[ch] || { aovVsCompany: 0, orderSharePct: 100, discountGapPts: 0, brandRatio: 1, peakHours: [], weakDay: '–', floorSharePct: 0, p75Basket: 0 },
        { missingBrands, companyDisc, aboveCap, autoBudget: round(autoBudget) });

      return {
        channel: ch, stance, cancelFlag,
        target: t.sales || 0, targetOrders: t.orders || 0,
        achieved: round(achieved), planning, pct: ach.pct, rag: t.sales ? (planning ? projectedRag(achieved, t.sales) : ach.rag) : 'none',
        gap: round(gap), requiredDaily: round(ach.requiredDaily),
        commissionPct: round(c * 100, 1), discPct: round(prof.discPct, 1), aov: round(aov, 2),
        cancelRate: round(prof.cancelRate * 100, 1),
        guard: c >= CONFIG.marginGuardCommission ? `Commission ${round(c * 100)}%: cap the blanket discount at the company average (${round(companyDisc, 1)}%)` : '',
        promos: shown, campaign, aboveCap, autoBudget: round(autoBudget), promoBudget: round(promoBudget),
        uplift: round(uplift), budget: round(effBudget),
        coverage: gap > 0 ? round(Math.min(uplift, gap) / gap * 100) : null,
        stretch: round(Math.max(0, gap - uplift))
      };
    }).filter(Boolean);

    plans.sort((a, b) => b.gap - a.gap);
    return { plans, baseline: { discPct: round(companyDisc, 1), cancelRate: round(companyCancel * 100, 1) } };
  }

  // ---------- channel requirements and campaigns ----------
  // Contract facts from public/commission.js (signed contracts re-read 5 Dec 2026).
  // Facts that cannot be tracked per order are listed under notApplied.
  const CHANNEL_REQUIREMENTS = {
    'Talabat': { floorAED: 0, source: 'Letter of Agreement OQ-0010978599: 24% + 2% payment fee on the VAT-inclusive order value', notApplied: 'tPro AED 4/order at AED 30+ (Pro customers not marked on orders)', note: 'AED 250/month subscription counted as a fixed fee' },
    'Keeta 2.0': { floorAED: 6, floorRate: 0.25, source: 'Merchant Agreement AEWM-SE-E3-20028083: 25% (AED 6 minimum) + 2% bank fee', notApplied: 'AED 500/device one-time POS fee', note: 'AED 4 delivery subsidy on orders ≥ AED 25 is counted' },
    'Deliveroo': { floorAED: 0, source: 'Signed Service Pack: Core Services Fee on GMV incl. VAT', notApplied: '', note: 'Fee 10% until 23 Oct 2026, 28% from 24 Oct 2026; AED 50/site/month platform fee from 1 Dec 2026 counted as a fixed fee' },
    'Take Away': { floorAED: 0, source: 'No aggregator contract', notApplied: '' },
    'Careem': { floorAED: 0, source: 'Restaurant Enrollment Agreement: 23% + 2% processing', notApplied: 'Careem Plus AED 3/order (Plus customers not marked on orders)', note: '4% monthly marketing commitment counted as its own cost' },
    'Noon': { floorAED: 0, source: 'Noon Food Merchant Agreement + Annex: 19% + 2% processing on Item Revenue incl. VAT', notApplied: 'noon one AED 3/order; 2% cancellation fee; AED 4 over 15 km' }
  };

  // history: rows as in channelPlans (30 days, cancelled included).
  // commissionRates: { channel: rate }. brandsByCh: { channel: [brand names] }.
  function channelRequirements({ history = [], commissionRates = {}, brandsByCh = {} }) {
    const base = channelProfile(history, CONFIG.statsDays);
    const maxBrands = Math.max(1, ...Object.values(brandsByCh).map(b => b.length));
    const chans = [...new Set(history.map(r => r.channel))];
    return chans.map(ch => {
      const rows = history.filter(r => r.channel === ch);
      const prof = channelProfile(rows, CONFIG.statsDays);
      if (prof.orders < CONFIG.minOrders) return null;
      const live = rows.filter(r => !r.cancelled);
      const req = CHANNEL_REQUIREMENTS[ch] || { floorAED: 0, source: '', notApplied: '' };
      const c = commissionRates[ch] || 0;
      // The floor applies to the commission part (rate floorRate) of the
      // VAT-inclusive base: below floorAED ÷ floorRate (Keeta: AED 24) the
      // minimum bites. As ex-VAT Net Sales (what orders carry): ÷ 1.05.
      const threshold = req.floorAED > 0 && (req.floorRate || c) > 0 ? req.floorAED / (req.floorRate || c) / 1.05 : 0;
      const nets = live.map(r => r.netSales).sort((a, b) => a - b);
      const p75 = nets.length ? nets[Math.floor(nets.length * 0.75)] : 0;
      const topHours = prof.hourCounts.map((n, h) => [h, n]).filter(x => x[1] > 0)
        .sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]).sort((a, b) => a - b);
      const weakest = prof.dowAvg.map((v, i) => [i, v, prof.dowDays[i]]).filter(x => x[2] >= 2).sort((a, b) => a[1] - b[1]);
      const brands = (brandsByCh[ch] || []).length;
      return {
        channel: ch, commissionPct: round(c * 100, 1), floorAED: req.floorAED,
        floorThreshold: round(threshold, 2),
        floorSharePct: threshold > 0 && live.length ? round(live.filter(r => r.netSales < threshold).length / live.length * 100, 1) : 0,
        discountPct: round(prof.discPct, 1), discountGapPts: round(prof.discPct - base.discPct, 1),
        aov: round(prof.aov, 2), aovVsCompany: round(prof.aov - base.aov, 2), p75Basket: round(p75, 2),
        brands, brandRatio: round(brands / maxBrands, 2),
        orderSharePct: base.orders ? round(prof.orders / base.orders * 100, 1) : 0,
        peakHours: topHours, weakDay: weakest.length ? DOW[weakest[0][0]] : '–',
        source: req.source, notApplied: req.notApplied, note: req.note || ''
      };
    }).filter(Boolean).sort((a, b) => b.orderSharePct - a.orderSharePct);
  }

  // One headline campaign per channel, chosen by the first rule that fits.
  function pickCampaign(p, req, ctx) {
    if (p.cancelFlag) return 'Fix First';
    if (p.commissionPct === 0 && req.aovVsCompany < 0) return 'Direct Channel Upgrade';
    if (req.orderSharePct < CONFIG.volumeBuildShare * 100) return 'Volume Build';
    if (req.discountGapPts >= CONFIG.discountExcessPts) return 'Discount Reset';
    if (ctx.missingBrands.length && req.brandRatio < CONFIG.assortmentMaxRatio) return 'Assortment Expansion';
    if (p.commissionPct <= CONFIG.visibilityMaxCommission * 100 && p.gap > 0) return 'Funded Visibility';
    if (req.peakHours.length) return 'Peak-Hour Bundle';
    return null;
  }

  function campaignBrief(p, req, ctx) {
    const name = pickCampaign(p, req, ctx);
    if (!name) return null;
    const peak = req.peakHours.length ? hourLabel(req.peakHours) : 'channel peak hours';
    const weak = req.weakDay !== '–' ? req.weakDay : 'weakest weekday';
    const basket = req.p75Basket ? `AED ${round(req.p75Basket)}` : 'the channel basket';
    const T = {
      'Fix First': {
        objective: 'Bring cancellations back under the company line before spending on promotions',
        offer: 'No promotion on this channel until the cancel rate is under the flag',
        kpis: ['Cancel rate', 'Accepted-order rate'], effort: 'Medium',
        guardrails: ['Keep promotion budget at zero until the cancel rate is under the flag']
      },
      'Direct Channel Upgrade': {
        objective: 'Lift basket and reorders on a 0% commission channel',
        offer: `Combo that lifts the basket above AED 25, a pickup reorder offer, and discount toward ${CONFIG.directDiscountTarget}%`,
        kpis: ['AOV', 'Reorder rate', 'Discount %'], effort: 'Low',
        guardrails: ['Pause if orders fall more than 10% week on week']
      },
      'Volume Build': {
        objective: 'Grow a small channel from a low base',
        offer: `Visibility on ${weak} and peak hours (${peak}) with a higher budget cap`,
        kpis: ['Orders per week', 'Share of company orders'], effort: 'Medium',
        guardrails: ['Review after two weeks; pause if orders do not grow']
      },
      'Discount Reset': {
        objective: 'Bring discount depth to the company average without losing orders',
        offer: `Replace the flat discount with a spend-above offer at ${basket} (channel p75 basket)`,
        kpis: ['Discount % of receipt', 'Orders', 'Net per order'], effort: 'Low',
        guardrails: [`Cap discount at the company average (${round(ctx.companyDisc, 1)}%)`]
          .concat(req.floorSharePct > 0 ? [`Minimum basket AED ${CONFIG.minBasketGuard}: orders below the commission floor lose money`] : [])
      },
      'Assortment Expansion': {
        objective: 'Widen the menu across brands that sell well on other channels',
        offer: `Onboard ${ctx.missingBrands.slice(0, 3).join(', ')} and promote them in week one`,
        kpis: ['Brands live', 'Net per brand'], effort: 'High',
        guardrails: ['Review each brand after three weeks; drop brands below the channel average']
      },
      'Funded Visibility': {
        objective: 'Win share on a low-commission channel that is behind pace',
        offer: `Sponsored placement on ${weak} and peak hours (${peak})`,
        kpis: ['Orders', 'Share of channel orders'], effort: 'Medium',
        guardrails: ['Stop if the cost per order exceeds the channel gross margin per order']
      },
      'Peak-Hour Bundle': {
        objective: 'Grow the basket in the channel\'s busiest hours',
        offer: `Bundle at ${basket} during ${peak}`,
        kpis: ['Peak-hour orders', 'AOV'], effort: 'Low',
        guardrails: ['Run only in the peak window']
      }
    };
    const t = T[name];
    return {
      name, objective: t.objective, offer: t.offer, kpis: t.kpis, guardrails: t.guardrails, effort: t.effort,
      timing: `Peak: ${peak}. Weakest day: ${weak}.`,
      budget: p.budget, uplift: p.uplift,
      assumption: ctx.aboveCap
        ? `Budget override is above the auto cap of AED ${ctx.autoBudget}; the extra spend is not counted in uplift`
        : `Uplift comes from the promotions listed on the card; budget at ${round(CONFIG.promoBudgetShare * 100)}% of incremental contribution (after platform cost, food and packaging)`
    };
  }

  // ---------- promotion calendar ----------
  // Rest-of-month calendar, Monday-start weeks. Low-effort promotions start in
  // week 1; medium-effort ones start in week 2 when there are at least two
  // weeks left. Budget is spread evenly over the weeks each promotion runs.
  function promoCalendar(plans, { monthKey, totalDays, asOfDay }) {
    const first = asOfDay + 1;
    if (first > totalDays) return { weeks: [], rows: [], weekBudget: [], total: 0 };
    const monthName = new Date(monthKey + '-01T00:00:00Z').toLocaleString('en', { month: 'short', timeZone: 'UTC' });
    const keyOf = d => monthKey + '-' + pad2(d);
    const mondayOf = k => addDaysKey(k, -((dayOfKey(k) + 6) % 7));
    const weeks = [];
    for (let d = first; d <= totalDays; d++) {
      const m = mondayOf(keyOf(d));
      let w = weeks[weeks.length - 1];
      if (!w || w.monday !== m) { w = { monday: m, first: d, last: d }; weeks.push(w); }
      w.last = d;
    }
    const labels = weeks.map((w, i) => `Wk ${i + 1}: ${w.first}–${w.last} ${monthName}`);
    const rows = plans.map(p => {
      const cells = weeks.map(() => []);
      let budget = 0;
      p.promos.filter(x => x.counts && x.budget > 0).forEach(x => {
        const start = x.effort === 'Low' || weeks.length < 2 ? 0 : 1;
        const active = weeks.length - start;
        budget += x.budget;
        weeks.forEach((_, i) => {
          if (i >= start) cells[i].push({ title: i === start ? x.title : '↳ ' + x.title, budget: x.budget / active });
        });
      });
      return { channel: p.channel, stance: p.stance, cells, budget: round(budget) };
    });
    const weekBudget = weeks.map((_, i) => round(sumBy(rows, r => sumBy(r.cells[i], c => c.budget))));
    return { weeks: labels, rows, weekBudget, total: round(sumBy(rows, r => r.budget)) };
  }

  // ---------- company-wide actions ----------
  // Only cross-channel signals remain here: cancellations, rating risk, menu.
  function cancelRecs(ctx) {
    const cancelled = ctx.orders.filter(o => o.cancelled);
    const value = sumBy(cancelled, o => o.receiptTotal);
    if (cancelled.length < CONFIG.minOrders || value <= 0) return [];
    const byReason = {};
    cancelled.forEach(o => { const r = o.reason || 'Not given'; byReason[r] = (byReason[r] || 0) + 1; });
    const top = Object.entries(byReason).sort((a, b) => b[1] - a[1])[0];
    return [{
      id: 'cancel', group: 'Operations', type: 'Cancellation leakage',
      title: 'Cut cancellations, starting with the top reason',
      evidence: `${cancelled.length} cancelled orders worth AED ${round(value)}; top reason: ${top[0]} (${top[1]})`,
      impact: round(value * CONFIG.cancelRecovery), assumption: `${CONFIG.cancelRecovery * 100}% of cancelled receipt value recoverable`,
      effort: 'Medium', priority: 'High'
    }];
  }

  function ratingRecs(ctx) {
    const byBrand = {};
    ctx.orders.forEach(o => {
      if (o.cancelled || o.rating == null || o.rating <= 0) return;
      const b = byBrand[o.brand] || (byBrand[o.brand] = { s: 0, n: 0 });
      b.s += o.rating; b.n++;
    });
    return Object.entries(byBrand)
      .filter(([, b]) => b.n >= CONFIG.minOrders && b.s / b.n < CONFIG.ratingRisk)
      .map(([brand, b]) => ({
        id: 'rating-' + brand, group: 'Operations', type: 'Fix before promoting',
        title: `Fix ${brand} service quality before promoting it`,
        evidence: `${brand} averages ${round(b.s / b.n, 2)} stars over ${b.n} rated orders`,
        impact: 0, assumption: 'Promotion would amplify complaints; no uplift counted',
        effort: 'Medium', priority: 'High'
      }));
  }

  function menuRecs(ctx) {
    const recs = [];
    const lines = ctx.lineItems;
    if (!lines.length) return recs;
    const orderSet = new Map();
    lines.forEach(x => {
      if (!orderSet.has(x.orderId)) orderSet.set(x.orderId, new Set());
      orderSet.get(x.orderId).add(x.item);
    });
    const byItem = {};
    lines.forEach(x => {
      const it = byItem[x.item] || (byItem[x.item] = { rev: 0, qty: 0, orders: new Set(), disc: 0, gross: 0 });
      it.rev += x.lineTotal; it.qty += x.qty || 0; it.orders.add(x.orderId);
      it.disc += x.discount || 0; it.gross += (x.lineTotal || 0) + (x.discount || 0);
    });
    const totalRev = sumBy(Object.values(byItem), i => i.rev);
    const items = Object.entries(byItem).map(([name, i]) => ({ name, ...i, orderCount: i.orders.size }));
    if (totalRev <= 0) return recs;

    const top = items.slice().sort((a, b) => b.rev - a.rev)[0];
    if (top && top.orderCount >= CONFIG.minOrders) {
      recs.push({
        id: 'hero-' + top.name, group: 'Menu', type: 'Hero item',
        title: `Feature "${top.name}" in banners and bundle anchors`,
        evidence: `${round(top.rev / totalRev * 100, 1)}% of menu revenue from ${top.orderCount} orders`,
        impact: round(top.rev * 0.05), assumption: '5% lift in the hero item from in-app placement',
        effort: 'Low', priority: 'Medium'
      });
    }

    const pairs = new Map();
    orderSet.forEach(set => {
      const arr = [...set].sort();
      for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) {
        const key = arr[i] + ' + ' + arr[j];
        pairs.set(key, (pairs.get(key) || 0) + 1);
      }
    });
    const topPair = [...pairs.entries()].sort((a, b) => b[1] - a[1])[0];
    if (topPair && topPair[1] >= CONFIG.bundleMinPairs) {
      const [pairName, n] = topPair;
      const avgLine = sumBy(items, i => i.rev) / Math.max(1, sumBy(items, i => i.qty));
      recs.push({
        id: 'bundle-' + pairName, group: 'Menu', type: 'Bundle',
        title: `Sell "${pairName}" as a combo`,
        evidence: `Ordered together in ${n} orders`,
        impact: round(n * CONFIG.bundleAdoption * avgLine * 2 * (1 - CONFIG.comboDiscount)),
        assumption: `${CONFIG.bundleAdoption * 100}% of the ${n} paired orders convert to a combo at ${CONFIG.comboDiscount * 100}% off`,
        effort: 'Low', priority: 'Medium'
      });
    }

    const med = items.map(i => i.rev).sort((a, b) => a - b)[Math.floor(items.length / 2)] || 0;
    items.filter(i => i.orderCount >= CONFIG.minOrders && i.rev < med * 0.5)
      .sort((a, b) => a.rev - b.rev).slice(0, 3)
      .forEach(i => recs.push({
        id: 'tail-' + i.name, group: 'Menu', type: 'Long tail',
        title: `Review "${i.name}": remove, rework or re-price`,
        evidence: `AED ${round(i.rev)} from ${i.orderCount} orders, under half the menu median`,
        impact: 0, assumption: 'Menu simplification; no uplift counted',
        effort: 'Medium', priority: 'Low'
      }));

    items.filter(i => i.gross > 0 && i.disc / i.gross > 0.2 && i.orderCount >= CONFIG.minOrders)
      .sort((a, b) => b.disc - a.disc).slice(0, 2)
      .forEach(i => recs.push({
        id: 'price-' + i.name, group: 'Menu', type: 'Price discipline',
        title: `Reduce item-level discounts on "${i.name}"`,
        evidence: `${round(i.disc / i.gross * 100, 1)}% of list value given away (AED ${round(i.disc)})`,
        impact: round(i.disc * 0.3), assumption: 'Recover 30% of item discount through price or offer design',
        effort: 'Low', priority: 'Medium'
      }));

    const outDays = new Map();
    (ctx.events || []).forEach(e => {
      if (!outDays.has(e.item)) outDays.set(e.item, new Set());
      outDays.get(e.item).add(e.dayKey);
    });
    items.filter(i => outDays.has(i.name) && outDays.get(i.name).size >= CONFIG.hotItemDays && i.orderCount >= CONFIG.minOrders)
      .sort((a, b) => b.rev - a.rev).slice(0, 2)
      .forEach(i => {
        const days = outDays.get(i.name).size;
        const dailyRev = i.rev / Math.max(1, ctx.elapsedDays);
        recs.push({
          id: '86-' + i.name, group: 'Menu', type: 'Supply fix',
          title: `Fix supply for "${i.name}" before promoting it`,
          evidence: `Marked out of stock on ${days} days, and it is a top seller`,
          impact: round(dailyRev * days * 0.5), assumption: `Half of the average daily sales of AED ${round(dailyRev)} lost on ${days} out-of-stock days`,
          effort: 'Medium', priority: 'High'
        });
      });

    return recs;
  }

  const PRIORITY_SCORE = { High: 3, Medium: 2, Low: 1 };

  // Company-wide actions only. Channel-level promotions come from channelPlans().
  function playbook(ctx) {
    if (!ctx.orders.length) return { recs: [], gap: 0, estimated: 0, covered: 0 };
    const recs = [...cancelRecs(ctx), ...ratingRecs(ctx), ...menuRecs(ctx)]
      .sort((a, b) => (PRIORITY_SCORE[b.priority] - PRIORITY_SCORE[a.priority]) || (b.impact - a.impact));
    const gap = Math.max(0, ctx.target - ctx.achieved);
    const estimated = sumBy(recs, r => r.impact);
    return { recs, gap: round(gap), estimated: round(estimated), covered: round(Math.min(estimated, gap)) };
  }

  return { CONFIG, CHANNEL_REQUIREMENTS, channelRequirements, campaignBrief, achievement, projectedRag, splitTarget, channelProfile, channelPlans, promoCalendar, playbook, DOW, daysInMonth, addDaysKey, dayOfKey };
});
