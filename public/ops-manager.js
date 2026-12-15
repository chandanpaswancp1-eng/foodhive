/* AI Operations Manager (#opsmanager), shared by the browser and the server
   (api/ops-manager.js on Vercel and server.js), like ops-review.js.

   Six specialists turn figures the dashboard already holds into proposals.
   Nothing here calls a model or executes anything: a proposal is text plus a
   manager decision (approve, reject with a fix, or escalate to the owner).
   The manager's rules, targets and log are fixed in this file so the same
   input always gives the same decision.

   Every number in a proposal comes from the caller (the browser builds the
   context from the dashboard's own figures). Blank facts stay null and never
   become a guess. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHOpsManager = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const AGENTS = ['Inventory', 'Staff', 'Order Desk', 'Reviews', 'Marketing', 'Finance'];
  const DEFAULT_SETTINGS = { foodCostTarget: 30, labourTarget: 25, spendLimit: 500, ownerName: '', ownerWhatsApp: '' };
  const LOG_MAX = 500;
  const TEXT_MAX = 300;
  const DECISIONS = ['approve', 'reject', 'escalate'];
  // Words in a review text that mean an illness or hygiene complaint. The
  // Reviews agent escalates these to the owner; they are never auto-handled.
  const HYGIENE_WORDS = /\b(sick|ill|illness|vomit\w*|food ?poison\w*|diarrh\w*|hair|insect|cockroach|roach|mould|mold|hygiene|dirty|raw|stomach|hospital)\b/i;

  const empty = () => ({ updatedAt: 0, settings: { ...DEFAULT_SETTINGS }, decisions: {}, log: [] });
  const round1 = n => Math.round(n * 10) / 10;

  function settingsOf(doc) {
    return { ...DEFAULT_SETTINGS, ...((doc && doc.settings) || {}) };
  }

  // ---- proposals -------------------------------------------------------------
  // ctx: { day, foodCostPct, labourPct, net, offNow: [name], delayedPct,
  //        cancelRate, lateOrders: [{supplier, amount, daysLate}],
  //        lowRated: [{brand, rating, count}], promos: [{channel, title, budget,
  //        foodCostAfter}], shiftSavingPct, reviewTexts: [{text, brand}] }
  // Each proposal: { id, agent, kind, title, detail, spend, foodCostAfter,
  //   labourAfter, flags, fix }.
  function propose(ctx, settings) {
    const s = { ...DEFAULT_SETTINGS, ...(settings || {}) };
    const day = ctx.day || 'undated';
    const out = [];
    const add = (agent, kind, key, p) => out.push({
      id: `${agent}:${kind}:${key}:${day}`, agent, kind, spend: 0, foodCostAfter: null, labourAfter: null,
      flags: {}, fix: '', ...p,
    });

    // Inventory: late supplier deliveries and items switched off right now.
    (ctx.lateOrders || []).forEach(o => add('Inventory', 'late-delivery', o.supplier, {
      title: `Chase ${o.supplier}: AED ${Math.round(o.amount)} is ${o.daysLate} days late`,
      detail: 'Ask the supplier for a delivery date in writing. Check the stock on hand before the next service.',
    }));
    (ctx.offNow || []).forEach(name => add('Inventory', 'off-now', name, {
      title: `${name} is switched off (86)`,
      detail: 'Re-stock it, or confirm it stays off and take it off the menu page.',
    }));

    // Staff: labour over target. The proposal is to remove one shift.
    if (ctx.labourPct != null && ctx.labourPct > s.labourTarget) {
      const after = ctx.shiftSavingPct != null ? round1(ctx.labourPct - ctx.shiftSavingPct) : null;
      add('Staff', 'labour', 'shift', {
        title: `Labour is ${round1(ctx.labourPct)}% of sales, over the ${s.labourTarget}% target`,
        detail: 'Move one shift from the quietest hours to the busiest, rather than cutting staff.',
        labourAfter: after,
        flags: { unquantified: after == null },
        fix: `Move one shift so labour is at most ${s.labourTarget}% of sales.`,
      });
    }

    // Order Desk: delayed orders and cancellations.
    if (ctx.delayedPct != null && ctx.delayedPct > 10) add('Order Desk', 'delays', 'prep', {
      title: `${round1(ctx.delayedPct)}% of orders run late in prep`,
      detail: 'Check the busiest hour and the slowest brand. Look for one dish that holds the line.',
    });
    if (ctx.cancelRate != null && ctx.cancelRate > 5) add('Order Desk', 'cancels', 'rate', {
      title: `Cancel rate is ${round1(ctx.cancelRate)}%`,
      detail: 'Group the cancellations by reason and fix the top one first.',
    });

    // Reviews: low ratings to answer, and hygiene or illness words to escalate.
    (ctx.lowRated || []).forEach(r => add('Reviews', 'low-rating', r.brand, {
      title: `${r.brand} is rated ${r.rating.toFixed(1)} stars (${r.count} ratings)`,
      detail: 'Reply to the recent low ratings with the fix. Check the three most-ordered dishes for that brand.',
    }));
    (ctx.reviewTexts || []).forEach((t, i) => {
      if (!HYGIENE_WORDS.test(t.text || '')) return;
      add('Reviews', 'hygiene-review', String(i), {
        title: `Review for ${t.brand || 'a brand'} mentions illness or hygiene`,
        detail: 'Show the review to the owner. Do not reply until they have read it.',
        flags: { illnessOrHygiene: true },
      });
    });

    // Marketing: promotions from the channel plans, each with its budget.
    (ctx.promos || []).forEach(p => add('Marketing', 'promotion', p.channel, {
      title: p.title,
      detail: `Budget AED ${Math.round(p.budget)} for the promotion period.`,
      spend: p.budget,
      foodCostAfter: p.foodCostAfter != null ? p.foodCostAfter : null,
      fix: `Cut the discount so food cost stays at most ${s.foodCostTarget}% of sales.`,
    }));

    // Finance: food cost over target. This proposal changes no cost, so it
    // is a review task for the owner's kitchen, not a spend.
    if (ctx.foodCostPct != null && ctx.foodCostPct > s.foodCostTarget) add('Finance', 'food-cost', 'review', {
      title: `Food cost is ${round1(ctx.foodCostPct)}% of sales, over the ${s.foodCostTarget}% target`,
      detail: 'Compare the highest-cost dishes with their menu price. Check the last supplier price changes.',
    });
    (ctx.overdue || []).forEach(o => add('Finance', 'overdue-payout', o.channel, {
      title: `${o.channel} payout of AED ${Math.round(o.amount)} is overdue`,
      detail: 'Check the aggregator portal, then raise it with them.',
    }));

    return out;
  }

  // ---- the manager's decision ----------------------------------------------
  // approve | reject (with a one-line reason and a fixed version) | escalate
  // (to the owner). Order: owner triggers first, then the reject rules.
  function review(p, settings) {
    const s = { ...DEFAULT_SETTINGS, ...(settings || {}) };
    const f = p.flags || {};
    if (p.spend > s.spendLimit) return { decision: 'escalate', reason: `Spend AED ${Math.round(p.spend)} is over the AED ${s.spendLimit} limit.` };
    if (f.legal) return { decision: 'escalate', reason: 'Anything legal goes to the owner.' };
    if (f.unquantified) return { decision: 'escalate', reason: 'Labour is over target and this change has no saving figure, so the manager cannot confirm it fixes the problem. The owner decides.' };
    if (f.staffConflict) return { decision: 'escalate', reason: 'A staff conflict goes to the owner.' };
    if (f.illnessOrHygiene) return { decision: 'escalate', reason: 'A review about illness or hygiene goes to the owner.' };
    const fix = p.fix || 'Keep the change within the target, or ask the owner.';
    if (f.foodSafety) return { decision: 'reject', reason: 'Breaks food-safety rules.', fix };
    if (f.labourRule) return { decision: 'reject', reason: 'Breaks labour rules.', fix };
    if (f.offBrand) return { decision: 'reject', reason: 'Off-brand.', fix };
    if (p.foodCostAfter != null && p.foodCostAfter > s.foodCostTarget) return { decision: 'reject', reason: `Pushes food cost to ${round1(p.foodCostAfter)}%, over the ${s.foodCostTarget}% target.`, fix };
    if (p.labourAfter != null && p.labourAfter > s.labourTarget) return { decision: 'reject', reason: `Leaves labour at ${round1(p.labourAfter)}%, over the ${s.labourTarget}% target.`, fix };
    return { decision: 'approve', reason: 'Within the rules and targets.' };
  }

  // ---- stored document ------------------------------------------------------
  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
  const num = (v, lo, hi) => typeof v === 'number' && isFinite(v) && v >= lo && v <= hi;
  const text = (v, max) => typeof v === 'string' && v.length <= max;

  // A body is one change: { op: 'settings', settings } or
  // { op: 'decide', id, agent, action, decision, reason, overridden, by }.
  function validate(b) {
    if (!isObj(b)) return 'Body must be an object';
    if (b.op === 'settings') {
      if (!isObj(b.settings)) return 'settings must be an object';
      const ok = ['foodCostTarget', 'labourTarget', 'spendLimit', 'ownerName', 'ownerWhatsApp'];
      const extra = Object.keys(b.settings).filter(k => !ok.includes(k));
      if (extra.length) return `Unknown setting: ${extra[0]}`;
      const st = b.settings;
      if (st.foodCostTarget !== undefined && !num(st.foodCostTarget, 0, 100)) return 'foodCostTarget must be 0-100';
      if (st.labourTarget !== undefined && !num(st.labourTarget, 0, 100)) return 'labourTarget must be 0-100';
      if (st.spendLimit !== undefined && !num(st.spendLimit, 0, 1e7)) return 'spendLimit must be 0 or more';
      if (st.ownerName !== undefined && !text(st.ownerName, 80)) return 'ownerName is too long';
      if (st.ownerWhatsApp !== undefined && !(typeof st.ownerWhatsApp === 'string' && /^\+?[0-9 ]{0,20}$/.test(st.ownerWhatsApp))) return 'ownerWhatsApp must be digits, optionally with a leading +';
      return null;
    }
    if (b.op === 'decide') {
      const ok = ['op', 'id', 'agent', 'action', 'decision', 'reason', 'overridden', 'by'];
      const extra = Object.keys(b).filter(k => !ok.includes(k));
      if (extra.length) return `Unknown field: ${extra[0]}`;
      if (!text(b.id, 200) || !b.id) return 'id is required';
      if (!AGENTS.includes(b.agent)) return 'Unknown agent';
      if (!text(b.action, TEXT_MAX) || !b.action) return 'action is required';
      if (!DECISIONS.includes(b.decision)) return 'decision must be approve, reject or escalate';
      if (!text(b.reason, TEXT_MAX)) return 'reason is too long';
      if (b.overridden !== undefined && typeof b.overridden !== 'boolean') return 'overridden must be true or false';
      if (!text(b.by, 80)) return 'by is too long';
      return null;
    }
    return 'Unknown op';
  }

  // Returns a new document with one change applied. `now` is for tests.
  function merge(doc, b, now) {
    const d = JSON.parse(JSON.stringify(doc || empty()));
    d.settings = { ...DEFAULT_SETTINGS, ...(d.settings || {}) };
    d.decisions = d.decisions || {};
    d.log = d.log || [];
    const at = now != null ? now : Date.now();
    if (b.op === 'settings') {
      d.settings = { ...d.settings, ...b.settings };
      d.log.push({ at, agent: 'Manager', action: 'Changed settings', decision: 'settings', reason: Object.keys(b.settings).join(', '), by: b.by || '' });
    } else if (b.op === 'decide') {
      d.decisions[b.id] = { decision: b.decision, reason: b.reason || '', overridden: !!b.overridden, at, by: b.by || '' };
      d.log.push({ at, agent: b.agent, action: b.action, decision: b.decision, reason: b.reason || '', overridden: !!b.overridden, by: b.by || '' });
    }
    if (d.log.length > LOG_MAX) d.log = d.log.slice(d.log.length - LOG_MAX);
    d.updatedAt = at;
    return d;
  }

  return { AGENTS, DEFAULT_SETTINGS, LOG_MAX, HYGIENE_WORDS, empty, settingsOf, propose, review, validate, merge };
});
