/* Totals over orders, grouped, for the dashboard assistant (query_orders).
 * Pure: shared by the browser and scripts/test-orders-query.js.
 * Figures follow the dashboard: gross = receipt total (incl. VAT, before
 * discounts), net = (receipt − discount) ÷ 1.05, cancelled orders are counted
 * apart and never in sales. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHQuery = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const GROUPS = ['none', 'day', 'week', 'month', 'brand', 'channel', 'kitchen', 'hour', 'payment'];
  const MAX_GROUPS = 100;
  const r2 = n => Math.round(n * 100) / 100;
  // Monday of the day's week, as YYYY-MM-DD.
  const weekOf = day => { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
  const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

  // opts: { from, to, group_by, channel, brand, branch }; h: { dkey(ms), hour(ms) }.
  function run(orders, opts, h) {
    const o = opts || {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(o.from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(o.to || '') || o.from > o.to) return { error: 'from and to must be YYYY-MM-DD, from on or before to' };
    const by = o.group_by || 'none';
    if (!GROUPS.includes(by)) return { error: 'group_by must be one of ' + GROUPS.join(', ') };
    const keyOf = { none: () => 'All', day: (_x, d) => d, week: (_x, d) => weekOf(d), month: (_x, d) => d.slice(0, 7), brand: x => x.brand, channel: x => x.channel, kitchen: x => x.location, hour: x => String(h.hour(x.receivedAt)).padStart(2, '0') + ':00', payment: x => x.payment }[by];
    const groups = new Map();
    for (const x of orders || []) {
      const d = h.dkey(x.receivedAt);
      if (d < o.from || d > o.to) continue;
      if (o.channel && !same(x.channel, o.channel)) continue;
      if (o.brand && !same(x.brand, o.brand)) continue;
      if (o.branch && o.branch !== 'All' && x.location !== o.branch) continue;
      const k = keyOf(x, d) || '(none)';
      let g = groups.get(k);
      if (!g) groups.set(k, g = { group: k, orders: 0, gross: 0, discount: 0, net: 0, cancelled: 0, cancelledAmount: 0 });
      if (x.cancelled) { g.cancelled++; g.cancelledAmount += x.receiptTotal || 0; continue; }
      g.orders++; g.gross += x.receiptTotal || 0; g.discount += x.discount || 0;
      g.net += ((x.receiptTotal || 0) - (x.discount || 0)) / 1.05;
    }
    const timeKey = ['day', 'week', 'month', 'hour'].includes(by);
    let rows = [...groups.values()].sort((a, b) => (timeKey ? String(a.group).localeCompare(String(b.group)) : b.net - a.net));
    const total = rows.reduce((t, g) => { for (const k of ['orders', 'gross', 'discount', 'net', 'cancelled', 'cancelledAmount']) t[k] += g[k]; return t; }, { group: 'Total', orders: 0, gross: 0, discount: 0, net: 0, cancelled: 0, cancelledAmount: 0 });
    const more = Math.max(0, rows.length - MAX_GROUPS);
    rows = rows.slice(0, MAX_GROUPS);
    const fin = g => ({ group: g.group, orders: g.orders, gross: r2(g.gross), discount: r2(g.discount), net: r2(g.net), aov: g.orders ? r2(g.net / g.orders) : null, cancelled: g.cancelled, cancelledAmount: r2(g.cancelledAmount) });
    return { from: o.from, to: o.to, group_by: by, rows: rows.map(fin), total: fin(total), groupsNotShown: more, note: 'AED. gross incl. VAT before discounts; net ex-VAT after discounts; aov = net ÷ orders; cancelled orders are not in sales.' };
  }
  return { run, GROUPS, weekOf };
});
