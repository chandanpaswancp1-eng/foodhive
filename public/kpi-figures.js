/* FoodHive order KPI rules (FHKpi), shared by the browser and the tests. Pure:
 * nothing here reads page state. The page passes its orders, the Dubai day
 * function and today's day key.
 *
 * Whole days: while today is still trading, its part-day is not a full trading
 * day. Avg Orders / Day and the other daily averages leave today's orders and
 * day out while another day is in range. Today alone has no whole day, so the
 * average comes from `recent()` (the last complete days, same filters) when given.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHKpi = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // Amount the customer was charged: receipt total less discount (VAT-inclusive).
  // Refunds and cancelled amounts use this, not the receipt before discount.
  const paidOf = o => (o.receiptTotal || 0) - (o.discount || 0);

  // keys: Set of day keys with orders in the range; dayOf: order -> day key; today: day key.
  // Returns the orders kept and the day count, and whether today was left out.
  // recent: optional () => { orders, keys } for the last complete days, used when only today is in range.
  function avgBasis(orders, keys, dayOf, today, recent) {
    if (recent && keys.size === 1 && keys.has(today)) {
      const r = recent();
      if (r.keys.size) return { n: r.orders.length, days: r.keys.size, partial: true, recent: true, kept: r.orders };
    }
    const partial = keys.size > 1 && keys.has(today);
    const kept = partial ? orders.filter(o => dayOf(o) !== today) : orders;
    return { n: kept.length, days: keys.size - (partial ? 1 : 0), partial, kept };
  }

  return { paidOf, avgBasis };
});
