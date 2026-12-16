/* FoodHive order KPI rules (FHKpi), shared by the browser and the tests. Pure:
 * nothing here reads page state. The page passes its orders, the Dubai day
 * function and today's day key.
 *
 * Whole days: while today is still trading, its part-day is not a full trading
 * day. Avg Orders / Day and the other daily averages leave today's orders and
 * day out, but only while another day is in range (a lone today still counts).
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
  function avgBasis(orders, keys, dayOf, today) {
    const partial = keys.size > 1 && keys.has(today);
    const kept = partial ? orders.filter(o => dayOf(o) !== today) : orders;
    return { n: kept.length, days: keys.size - (partial ? 1 : 0), partial, kept };
  }

  return { paidOf, avgBasis };
});
