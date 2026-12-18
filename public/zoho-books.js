/* Are Zoho Books complete enough to trust its totals? Pure, shared by the
   server (Data Sources, api/sources.js) and tests.

   The dashboard shows Zoho's own figures faithfully. When the books are
   incomplete (sales not booked, aggregator transfers not recorded, bank
   accounts below zero), those figures look wrong without being wrong. This
   module says so, month by month, instead of leaving it to be spotted.

   Inputs (stored documents):
   - zoho.json: trend[] { key: 'YYYY-MM', income }, bankAccounts[] { name, type, balance }
   - zoho_payouts.json: lastActivity { channel: 'YYYY-MM-DD' }
   - orderNet: { 'YYYY-MM': net sales of the kitchen orders that month } (from the orders) */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHZohoBooks = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const MIN_RATIO = 0.8;     // booked income must be at least this share of order net sales
  const STALE_DAYS = 14;     // an aggregator with no transfer for this long is flagged

  // Bank and cash accounts (not card or other types) that sit below zero.
  function negativeBanks(accounts) {
    return (accounts || [])
      .filter(a => (a.type === 'bank' || a.type === 'cash') && a.balance < 0)
      .map(a => ({ name: a.name, balance: a.balance }));
  }

  // Channels whose last recorded transfer is older than STALE_DAYS (or none at all).
  // 'Cash' is the Cash A/c (take-away cash), not an aggregator: its last movement is
  // a deposit, not a transfer, so it is left out here.
  function staleChannels(lastActivity, today, days = STALE_DAYS) {
    const from = new Date(Date.parse(today + 'T00:00:00Z') - days * 864e5).toISOString().slice(0, 10);
    return Object.keys(lastActivity || {})
      .filter(ch => ch !== 'Cash' && (!lastActivity[ch] || lastActivity[ch] < from))
      .map(ch => ({ channel: ch, last: lastActivity[ch] || null }));
  }

  // Each closed month with order sales: booked income vs order net sales.
  // The month still trading (current) is left out.
  function monthChecks(trend, orderNet, current) {
    const out = [];
    for (const t of trend || []) {
      if (!t.key || t.key === current) continue;
      const net = orderNet ? orderNet[t.key] : undefined;
      if (!net || net <= 0) continue;
      const income = t.income || 0;
      const ratio = income / net;
      out.push({ month: t.key, income, orderNet: net, ratio, booked: ratio >= MIN_RATIO });
    }
    return out.sort((a, b) => (a.month < b.month ? -1 : 1));
  }

  // The whole picture. status is 'complete' or 'incomplete'; gaps lists each reason in words.
  function check({ trend, bankAccounts, lastActivity, orderNet, today, current, truncated }) {
    const months = monthChecks(trend, orderNet, current);
    const unbooked = months.filter(m => !m.booked);
    const banks = negativeBanks(bankAccounts);
    const stale = staleChannels(lastActivity, today);
    const gaps = [];
    if (unbooked.length) gaps.push(`income not booked for ${unbooked.map(m => m.month).join(', ')}`);
    if (banks.length) gaps.push(`bank below zero: ${banks.map(b => b.name).join(', ')}`);
    if (stale.length) gaps.push(`no transfer since ${stale.map(s => s.channel + (s.last ? ' ' + s.last : '')).join(', ')}`);
    // A payout read stopped at its transaction cap: the newest transfers are not in the books view.
    if (truncated && truncated.length) gaps.push(`payout history cut off for ${truncated.join(', ')}`);
    const lastOk = months.filter(m => m.booked).map(m => m.month).pop() || null;
    return {
      status: gaps.length ? 'incomplete' : 'complete',
      gaps,
      months,
      unbooked: unbooked.map(m => m.month),
      negativeBanks: banks,
      staleChannels: stale,
      booksCompleteThrough: lastOk,
      note: gaps.length ? 'Zoho books incomplete: ' + gaps.join('; ') + '. Zoho totals (profit, bank, receivables) are not complete for these periods.' : null
    };
  }

  return { MIN_RATIO, STALE_DAYS, negativeBanks, staleChannels, monthChecks, check };
});
