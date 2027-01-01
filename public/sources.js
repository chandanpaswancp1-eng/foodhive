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
    { id: 'brandStatus', name: 'Brand live status (partner portals)', kitchen: 'Group', staleAfter: 6 * HOUR, what: 'Each brand\'s store online, offline or paused per aggregator, captured from the partner portals (Brand Status page)' },
    { id: 'competitors', name: 'Competitor menus', kitchen: 'Group', staleAfter: 30 * DAY, what: 'Competitors\' menus captured from delivery apps (Competitor Menus page); dish prices, confirmed matches only feed the price figures' },
    { id: 'acctEntries', name: 'Accounts entries', kitchen: 'Group', staleAfter: 0, what: 'Typed or uploaded: sales reconciliation, expenses, aggregator payouts and the refund register (Accounts & Sales page)' },
    { id: 'procEntries', name: 'Procurement entries', kitchen: 'Group', staleAfter: 0, what: 'Typed or uploaded: supplier purchases and month-end stock counts (Procurement & Sales page)' },
    { id: 'hrDocs', name: 'HR documents', kitchen: 'Group', staleAfter: 0, what: 'Staff photos and document scans (Staff Documents page; private, HR PIN only)' },
    { id: 'finStatements', name: 'Management accounts', kitchen: 'Group', staleAfter: 45 * DAY, what: 'Financial statements workbook: P&L by month, balance sheet, cash flow (official for the months it covers)' },
    { id: 'finSettlements', name: 'Aggregator settlements & contracts', kitchen: 'Group', staleAfter: 10 * DAY, what: 'Bank (EIB) credits per platform and the period each paid, contract dates, cancellation claims' },
    { id: 'finRates', name: 'Aggregator rates (verified)', kitchen: 'Group', staleAfter: 90 * DAY, what: 'Rates checked against the contracts, card acquiring fee, VAT on fees' },
    { id: 'finMail', name: 'Aggregator payouts & invoices (mailbox)', kitchen: 'Group', staleAfter: 14 * DAY, what: 'Talabat and noon payment notices and Talabat monthly tax invoices from growth@foodhive.ae (scripts/import-mailbox.js); invoices replace the contract model for the months they cover' },
    { id: 'mailSync', name: 'Bank & aggregator transactions (mailbox report)', kitchen: 'Group', staleAfter: 12 * HOUR, what: 'The transactions report growth@foodhive.ae sends itself, read from Gmail on Sync Now and by the scheduled sync (api/refresh.js, api/sync-mail.js): Talabat, noon, Deliveroo and Keeta payouts. Between two reports, Talabat payment notices that Emirates NBD has credited are read straight from the mailbox' },
    { id: 'finPortal', name: 'Aggregator payouts (partner portals)', kitchen: 'Group', staleAfter: 14 * DAY, what: 'Payouts read from the Deliveroo, noon and Keeta partner portals (scripts/import-portal.js); continue the bank settlements, ahead of the payment emails' },
    { id: 'grpo', name: 'PO & invoice trackers (GRPO)', kitchen: 'Group', staleAfter: 45 * DAY, what: 'The procurement team\'s monthly item-wise PO & invoice workbooks (POs & Invoices → Upload GRPO): PO lines, PO vs invoice prices, which PO each invoice settles; invoices Zoho lacks are added to purchases' },
    { id: 'zohoBills', name: 'Zoho bill lines & payouts', kitchen: 'Group', staleAfter: 2 * DAY, what: 'Bill items for Procurement & Sales, aggregator payouts for Accounts & Sales (read a few bills per Zoho sync)' },
    { id: 'zoho', name: 'Zoho Books', kitchen: 'Group', staleAfter: 30 * MIN, what: 'Accounting: income, expenses, bills, invoices' },
    { id: 'zohoBooks', name: 'Zoho books complete', kitchen: 'Group', staleAfter: 30 * MIN, what: 'Whether Zoho has the sales, aggregator transfers and bank balances the dashboard shows. Amber when it does not, so its profit and bank figures are read with care' },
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
      else if (f.gap) status = 'stale';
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

  // Order line items (li_meta.json) as a note on the GrubCENTER orders row:
  // the last day pulled, or why the last run failed, or that none has
  // succeeded for 2 hours during opening hours (11:00-02:00 Dubai). Orders
  // decide the row's status; the note makes line-item trouble visible.
  const LI_QUIET_MS = 2 * 3600e3;
  function lineItemsNote(li, now = Date.now()) {
    if (!li || li.__error) return null;
    const dubai = ms => new Date(ms).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    if (li.lastError && (li.lastAttempt || 0) >= (li.lastSync || 0)) return `Line items: last run failed (${dubai(li.lastAttempt)}): ${li.lastError}`;
    if (!li.lastSync) return 'Line items: not synced yet';
    const h = new Date(now + 4 * 3600e3).getUTCHours();
    const open = h >= 11 || h < 2;
    if (open && now - li.lastSync > LI_QUIET_MS) return `Line items: none synced since ${dubai(li.lastSync)}`;
    return `Line items: ${li.lastDay || 'last day'} synced ${dubai(li.lastSync)}` + (li.gap ? ` (${li.gap})` : '');
  }

  // A GrubCENTER sync that threw, or days it could not pull (meta.json
  // syncError / failedDays). Without it a partial pull showed as fine.
  function syncProblemNote(meta) {
    if (!meta) return null;
    if (meta.syncError && (meta.syncErrorAt || 0) > (meta.lastSync || 0)) return `Last sync failed: ${meta.syncError}`;
    const f = meta.failedDays;
    if (!f) return null;
    const parts = [['orders', f.orders], ['prep times', f.ops], ['cancellations', f.cancel]].filter(([, d]) => d && d.length).map(([k, d]) => `${k} ${d.slice(0, 3).join(', ')}${d.length > 3 ? ` +${d.length - 3}` : ''}`);
    return parts.length ? 'Not returned by GrubCENTER: ' + parts.join('; ') : null;
  }

  // GrubCENTER brands the sync left out because they are not on the official
  // brand list (data/official_foodhive_brands.json, document of the same
  // name): their orders are missing from every figure until it is added.
  function droppedBrandsNote(list) {
    if (!Array.isArray(list) || !list.length) return null;
    return 'Not on the brand list, left out: ' + list.slice(0, 5).map(x => `${x.brand} (${x.orders})`).join(', ') + (list.length > 5 ? ` +${list.length - 5} more` : '');
  }

  // Every connection the dashboard depends on, in one list (Data Sources →
  // Connections). Input holds only facts (set / not set, times, error text),
  // never a token or key, so nothing secret can reach the page.
  // state: ok | renew (ends within a day) | error | off (not set) | manual (a person captures it)
  const PORTALS = ['Talabat', 'Keeta 2.0', 'Deliveroo', 'Noon', 'Careem'];
  const NO_LIVE_STATUS = ['Noon'];
  function connections(c, now = Date.now()) {
    c = c || {};
    const when = ms => ms ? new Date(ms).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : null;
    const rows = [];
    const add = (id, name, kitchen, state, detail, fix, lastUsed) => rows.push({ id, name, kitchen, state, detail: detail || null, fix: state === 'ok' ? null : (fix || null), lastUsed: lastUsed || 0 });
    const g = c.grubcenter || {};
    add('grubcenter', 'GrubCENTER account', 'Motor City', !g.set ? 'off' : g.error ? 'error' : 'ok', g.error || (g.lastSync ? `Last sync ${when(g.lastSync)}` : 'Not synced yet'), 'Set the GrubCENTER sign-in in Vercel', g.lastSync);
    const a = c.atlas || {};
    // Connected but the last sync failed (a refusal the recheck did not confirm): amber.
    const aState = a.connected ? (a.expiresSoon || a.lastError ? 'renew' : 'ok') : 'error';
    const aDetail = a.connected ? `Connected until ${when(a.useUntil)}` + (a.lastError ? `. Last sync failed: ${a.lastError}` : '') : (a.error || (a.expired ? 'Session expired' : 'Not connected')) + '. Jaddaf orders still arrive by webhook; catalogue and cross-check wait for it.';
    add('atlas', 'Atlas session (UrbanPiper)', 'Jaddaf', aState, aDetail, 'Sign in to Atlas in Chrome, run the FoodHive Atlas bookmark and press Connect dashboard (about once a week)', a.connectedAt);
    const w = c.upWebhook || {};
    add('upWebhook', 'UrbanPiper webhook key', 'Jaddaf', !w.secretSet ? 'off' : 'ok', w.lastEventAt ? `Last order event ${when(w.lastEventAt)}` : 'No event yet', 'Set UP_WEBHOOK_SECRET in Vercel and the same header in Atlas → Settings → Webhooks', w.lastEventAt);
    const apiSet = c.upApi && c.upApi.set, apiRefused = apiSet && c.upApi.refused;
    add('upApi', 'UrbanPiper API key', 'Jaddaf', apiRefused ? 'error' : apiSet ? 'ok' : 'off', apiRefused ? 'Refused by UrbanPiper: missed webhook deliveries are not re-sent' : apiSet ? 'Missed webhook deliveries are re-sent daily' : 'Not set: missed webhook deliveries are not re-sent', apiRefused ? 'Copy the username and key again from Atlas → Settings → API Access into UP_API_USERNAME and UP_API_KEY in Vercel, then redeploy' : 'Create it in Atlas → Settings → API Access, then add UP_API_USERNAME and UP_API_KEY in Vercel');
    const m = c.gmail || {};
    add('gmail', 'Gmail (bank & aggregator report)', 'Group', !m.set ? 'off' : m.error ? 'error' : 'ok', m.error || (m.lastOk ? `Last report read ${when(m.lastOk)}` : 'Not read yet'), 'Run node scripts/gmail-auth.js as growth@foodhive.ae and update GMAIL_REFRESH_TOKEN', m.lastOk);
    const z = c.zoho || {};
    const scopes = [z.posError === 'not-authorised' && 'purchase orders', z.vcError === 'not-authorised' && 'vendor credits'].filter(Boolean);
    add('zoho', 'Zoho Books', 'Group', !z.set ? 'off' : z.error ? 'error' : scopes.length ? 'renew' : 'ok', z.error || (scopes.length ? `Missing access: ${scopes.join(', ')}` : z.lastSync ? `Last sync ${when(z.lastSync)}` : 'Not synced yet'), 'Re-authorise the Zoho Self Client with the missing scopes and update ZOHO_REFRESH_TOKEN', z.lastSync);
    const d = c.database || {};
    add('database', 'Database (Neon)', 'Group', d.ok === false ? 'error' : 'ok', d.ok === false ? (d.error || 'Unreachable') : 'Reachable', 'Check the Neon project (transfer or compute limits)');
    add('blob', 'File store (Vercel Blob)', 'Group', c.blob && c.blob.set ? 'ok' : 'off', c.blob && c.blob.set ? 'HR and kitchen documents, saved copy of the data' : 'Not set: documents cannot be stored', 'Set BLOB_READ_WRITE_TOKEN in Vercel');
    add('assistant', 'AI assistant (Ask AI)', 'Group', c.assistant && c.assistant.set ? 'ok' : 'off', c.assistant && c.assistant.set ? 'Anthropic key set' : 'Not set: the Ask AI button answers "not set up"', 'Create a key at console.anthropic.com and set ANTHROPIC_API_KEY in Vercel');
    const p = c.portals || {};
    for (const ch of PORTALS) {
      const x = p[ch] || {};
      const parts = [`Ratings ${x.ratingsAt ? when(x.ratingsAt) : 'never'}`, NO_LIVE_STATUS.includes(ch) ? 'no live status in the portal' : `status ${x.statusAt ? when(x.statusAt) : 'never'}`];
      const fix = ch === 'Careem' ? 'Needs your one-time-code sign-in at partners.careem.com, then capture' : 'Capture from the signed-in portal: Ratings → Update ratings, Brand Status → Update status';
      add('portal:' + ch, (ch === 'Keeta 2.0' ? 'Keeta' : ch) + ' partner portal', 'Both', 'manual', parts.join(' · '), fix, Math.max(x.ratingsAt || 0, x.statusAt || 0));
    }
    return rows;
  }

  return { SOURCES, describeSources, summarize, lineItemsNote, droppedBrandsNote, syncProblemNote, connections, PORTALS, NO_LIVE_STATUS };
});
