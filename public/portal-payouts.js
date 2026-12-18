/* FoodHive partner-portal payouts (FHPortal), shared by the browser, the import
   and the tests. Reads the response the noon Payments page gets from
   POST /_food-restaurant/finance/wallet ({ entryType: 'payment' }).

   noonPayouts(json) -> { ok, error, payouts }
     Only payment lines become payouts: paid = -amount, periodFrom/periodTo from
     periodStart/periodEnd, paidOn = date. Bank references (referenceNr) are
     never returned, so they cannot reach storage.
   replaceChannel(existing, channel, payouts) -> rows
     Drops the stored rows of that channel paid in the months the new rows cover,
     then adds the new rows. Other channels and other months are kept, so pasting
     one portal never wipes another. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHPortal = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  const n2 = v => Math.round(v * 100) / 100;

  function noonPayouts(json) {
    if (!json || json.status !== 'success' || !json.data || !Array.isArray(json.data.lines)) {
      return { ok: false, error: 'Not a noon payments response', payouts: [] };
    }
    const payouts = [];
    for (const l of json.data.lines) {
      if (l.entryType !== 'payment') continue;
      const paid = -Number(l.amount);
      if (!(paid > 0) || !DAY.test(l.date) || !DAY.test(l.periodStart) || !DAY.test(l.periodEnd)) {
        return { ok: false, error: 'A payment line is unreadable', payouts: [] };
      }
      payouts.push({ channel: 'Noon', periodFrom: l.periodStart, periodTo: l.periodEnd, paidOn: l.date, paid: n2(paid), ref: null, note: 'noon Payments', split: null });
    }
    if (!payouts.length) return { ok: false, error: 'No payment lines', payouts: [] };
    return { ok: true, error: null, payouts };
  }

  function replaceChannel(existing, channel, payouts) {
    const months = new Set(payouts.map(r => r.paidOn.slice(0, 7)));
    const kept = (existing || []).filter(r => !(r.channel === channel && months.has(r.paidOn.slice(0, 7))));
    return kept.concat(payouts).sort((a, b) => a.channel.localeCompare(b.channel) || a.paidOn.localeCompare(b.paidOn));
  }

  return { noonPayouts, replaceChannel };
});
