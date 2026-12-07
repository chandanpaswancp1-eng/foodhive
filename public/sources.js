/* Data-source health rules, shared by the server (/api/sources on Vercel and
   in server.js) and the browser, exactly like normalize.js.

   Each source reports facts ({configured, lastSync, records, error, ...});
   a fact `staleAfter` overrides the source's limit (Jaddaf webhooks: 6 h
   during opening hours);
   describeSources() turns them into one status per source:
     ok       fresh data
     stale    data older than the source's limit
     renew    data is fresh, but the source stops soon unless the user acts
              (a `warn` fact: the Atlas session ends within a day)
     waiting  set up, but nothing has arrived yet (e.g. Jaddaf not live)
     error    the last attempt failed
     off      not configured */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHSources = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const MIN = 60 * 1000, HOUR = 60 * MIN, DAY = 24 * HOUR;

  const SOURCES = [
    { id: 'grubcenter', name: 'GrubCENTER orders', kitchen: 'Motor City', staleAfter: 30 * MIN, what: 'Orders, ops timings, cancellations, line items' },
    { id: 'items86', name: 'GrubCENTER 86 items', kitchen: 'Motor City', staleAfter: 2 * HOUR, what: 'Item availability snapshot' },
    { id: 'upOrders', name: 'UrbanPiper orders', kitchen: 'Jaddaf', staleAfter: DAY, what: 'Orders by UrbanPiper webhook, cross-checked with Atlas', atlas: true },
    { id: 'upCatalog', name: 'UrbanPiper catalogue', kitchen: 'Jaddaf', staleAfter: 7 * DAY, what: 'Items, prices, switched-off (86) items', atlas: true },
    { id: 'aggRatings', name: 'Aggregator ratings', kitchen: 'Group', staleAfter: 7 * DAY, what: 'Brand store ratings captured from partner portals' },
    { id: 'acctEntries', name: 'Accounts entries', kitchen: 'Group', staleAfter: 0, what: 'Typed or uploaded: sales reconciliation, expenses, aggregator payouts (Accounts & Sales page)' },
    { id: 'procEntries', name: 'Procurement entries', kitchen: 'Group', staleAfter: 0, what: 'Typed or uploaded: supplier purchases and month-end stock counts (Procurement & Sales page)' },
    { id: 'hrDocs', name: 'HR documents', kitchen: 'Group', staleAfter: 0, what: 'Staff photos and document scans (Staff Documents page; private, HR PIN only)' },
    { id: 'finStatements', name: 'Management accounts', kitchen: 'Group', staleAfter: 45 * DAY, what: 'Financial statements workbook: P&L by month, balance sheet, cash flow (official for the months it covers)' },
    { id: 'finSettlements', name: 'Aggregator settlements & contracts', kitchen: 'Group', staleAfter: 10 * DAY, what: 'Bank (EIB) credits per platform and the period each paid, contract dates, cancellation claims' },
    { id: 'finRates', name: 'Aggregator rates (verified)', kitchen: 'Group', staleAfter: 90 * DAY, what: 'Rates checked against the contracts, card acquiring fee, VAT on fees' },
    { id: 'zohoBills', name: 'Zoho bill lines & payouts', kitchen: 'Group', staleAfter: 2 * DAY, what: 'Bill items for Procurement & Sales, aggregator payouts for Accounts & Sales (read a few bills per Zoho sync)' },
    { id: 'zoho', name: 'Zoho Books', kitchen: 'Group', staleAfter: 30 * MIN, what: 'Accounting: income, expenses, bills, invoices' },
    { id: 'database', name: 'Database (Neon)', kitchen: 'Group', staleAfter: 0, what: 'Stores every source. While it is unreachable the dashboard shows a saved copy and nothing new is saved' }
  ];

  function describeSources(facts, now = Date.now()) {
    return SOURCES.map(def => {
      const f = facts[def.id] || {};
      const age = f.lastSync ? now - f.lastSync : null;
      let status;
      if (!f.configured) status = 'off';
      else if (f.error) status = 'error';
      else if (!f.lastSync) status = 'waiting';
      else if ((f.staleAfter || def.staleAfter) && age > (f.staleAfter || def.staleAfter)) status = 'stale';
      else if (f.warn) status = 'renew';
      else status = 'ok';
      return { ...def, configured: !!f.configured, lastSync: f.lastSync || 0, ageMs: age, records: f.records == null ? null : f.records, error: f.error || null, note: f.note || null, status };
    });
  }

  // Worst status wins for the summary pill. 'waiting' and 'off' are not
  // problems on their own (Jaddaf not live yet, optional sources).
  const RANK = { error: 3, stale: 2, renew: 2, ok: 0, waiting: 0, off: 0 };
  function summarize(list) {
    const worst = list.reduce((w, s) => (RANK[s.status] > RANK[w.status] ? s : w), { status: 'ok' });
    const problems = list.filter(s => RANK[s.status] > 0);
    return { status: worst.status, problems: problems.map(s => s.name) };
  }

  return { SOURCES, describeSources, summarize };
});
