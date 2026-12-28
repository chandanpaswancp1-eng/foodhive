/* Zoho Books auth + fetch + sync, adapted from server.js for stateless
 * serverless functions: the OAuth access token is persisted in the zoho
 * meta blob (via store.js) and passed in/out explicitly instead of living
 * in a module-level variable, since nothing here can rely on surviving
 * between invocations other than what's written to the Blob store. */
const { DUBAI_OFFSET_MS, dubaiDateKey, monthRange } = require('./dubai-calendar.js');
const { readZoho, writeZoho, zohoSummary, readZohoMeta, writeZohoMeta, readDoc, writeDoc, withLock } = require('./store');
const ZohoFinance = require('./zoho-finance');

const E = process.env;
const CFG = {
  clientId: E.ZOHO_CLIENT_ID,
  clientSecret: E.ZOHO_CLIENT_SECRET,
  refreshToken: E.ZOHO_REFRESH_TOKEN,
  accountsDomain: E.ZOHO_ACCOUNTS_DOMAIN || 'https://accounts.zoho.com',
  apiDomain: E.ZOHO_API_DOMAIN || 'https://www.zohoapis.com',
  orgId: E.ZOHO_ORG_ID
};

const configured = () => !!(CFG.clientId && CFG.clientSecret && CFG.refreshToken && CFG.orgId);

async function zohoLogin() {
  const r = await fetch(`${CFG.accountsDomain}/oauth/v2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: CFG.clientId,
      client_secret: CFG.clientSecret,
      refresh_token: CFG.refreshToken
    })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error('Zoho auth failed: ' + (j.error || r.status));
  return { accessToken: j.access_token, exp: Date.now() + (j.expires_in - 60) * 1000 };
}
const ensureSession = async cached => (cached && cached.exp > Date.now() ? cached : zohoLogin());

// Zoho answers 429 (or a body saying so) when a minute's request limit is hit.
// Wait and retry a few times, honouring Retry-After, capped so a sync stays
// inside Vercel's 60 s limit (waits: 2 s, 4 s, then give up).
const RETRY = { max: 2, baseMs: 2000, maxWaitMs: 10000 };
const isRateLimited = (status, j) => status === 429 || /maximum number of requests/i.test(String(j && j.message || ''));
async function zget(p, query, session, attempt = 0) {
  const qp = new URLSearchParams({ organization_id: CFG.orgId, ...(query || {}) });
  const url = `${CFG.apiDomain}/books/v3${p}?${qp}`;
  const r = await fetch(url, { headers: { Authorization: `Zoho-oauthtoken ${session.accessToken}` } });
  const j = await r.json().catch(() => ({}));
  if (isRateLimited(r.status, j) && attempt < RETRY.max) {
    const ra = Number(r.headers && r.headers.get && r.headers.get('retry-after'));
    const wait = Math.min(RETRY.maxWaitMs, ra > 0 ? ra * 1000 : RETRY.baseMs * 2 ** attempt);
    await new Promise(res => setTimeout(res, wait));
    return zget(p, query, session, attempt + 1);
  }
  if (!r.ok || (typeof j.code === 'number' && j.code !== 0)) {
    throw new Error(`Zoho ${r.status} ${p}: ${j.message || r.statusText}`);
  }
  return j;
}

// Zoho list endpoints (invoices/bills) cap at per_page=200 and flag more pages via page_context.has_more_page.
async function zGetAllPages(p, listKey, query, session) {
  const all = [];
  for (let page = 1; ; page++) {
    const j = await zget(p, { ...query, per_page: 200, page }, session);
    all.push(...(j[listKey] || []));
    if (!j.page_context || !j.page_context.has_more_page) break;
  }
  return all;
}

// Zoho's Profit & Loss report nests sections arbitrarily deep, so this
// recurses into a flat { "Operating Income": 12345, ... } name->total lookup
// instead of assuming a fixed depth. Mirrors server.js's flattenPL().
// First-occurrence-wins (not last) -- if a name were ever repeated at a
// deeper level, the authoritative top-level total (visited first in a
// top-down walk) must not be silently overwritten by a coincidentally
// same-named descendant.
function flattenPL(rows, map) {
  map = map || {};
  for (const r of (rows || [])) {
    if (!(r.name in map)) map[r.name] = +r.total || 0;
    if (r.account_transactions && r.account_transactions.length) flattenPL(r.account_transactions, map);
  }
  return map;
}

const dubaiToday = () => dubaiDateKey(Date.now());

async function fetchPLTotals(from, to, session) {
  const j = await zget('/reports/profitandloss', { from_date: from, to_date: to }, session);
  const m = flattenPL(j.profit_and_loss);
  const income = (m['Operating Income'] || 0) + (m['Non Operating Income'] || 0);
  const expenses = (m['Cost of Goods Sold'] || 0) + (m['Operating Expense'] || 0) + (m['Non Operating Expense'] || 0);
  const netProfit = m['Net Profit/Loss'] != null ? m['Net Profit/Loss'] : income - expenses;
  return { income, expenses, netProfit, rawTree: j.profit_and_loss };
}

// Finds a named section (not a same-named leaf -- see flattenPL's comment on
// why Zoho can repeat a section's own name as a leaf directly beneath it) by
// returning the first match found in a top-down walk, then maps that
// section's immediate children into { name, amount } leaf items. This has
// to recurse: verified against live data that 'Cost of Goods Sold' and
// 'Operating Expense' are NOT top-level rows here -- they're nested several
// levels under grouping rows like "Gross Profit"/"Operating Profit", so a
// top-level-only scan (tried and reverted) silently found nothing. Mirrors
// server.js's extractCategoryBreakdown()/findSection().
function findSection(rows, name) {
  for (const r of (rows || [])) {
    if (r.name === name) return r;
    if (r.account_transactions && r.account_transactions.length) {
      const found = findSection(r.account_transactions, name);
      if (found) return found;
    }
  }
  return null;
}
function extractCategoryBreakdown(tree) {
  const leafItems = section => ((section && section.account_transactions) || []).map(r => ({ name: r.name, amount: +r.total || 0 }));
  const cogs = findSection(tree, 'Cost of Goods Sold');
  const opex = findSection(tree, 'Operating Expense');
  return {
    cogs: { total: cogs ? +cogs.total || 0 : 0, items: leafItems(cogs) },
    operatingExpense: { total: opex ? +opex.total || 0 : 0, items: leafItems(opex) }
  };
}

async function fetchBalanceSheet(session) {
  const j = await zget('/reports/balancesheet', { as_of_date: dubaiToday() }, session);
  return j.balance_sheet || [];
}

// Zoho's Balance Sheet report is always exactly two top-level rows (Assets,
// then Liabilities & Equities), so this reads off that stable position
// rather than matching an exact label string that could vary by org/locale.
// Mirrors server.js's extractBalanceSheet().
function extractBalanceSheet(tree) {
  const assetsRow = (tree || [])[0] || null;
  const liabEquityRow = (tree || [])[1] || null;
  const findChild = (row, label) => ((row && row.account_transactions) || []).find(r => r.total_label === label || r.name === label) || null;
  const liabilitiesRow = findChild(liabEquityRow, 'Total Liabilities');
  const equityRow = findChild(liabEquityRow, 'Total Equities');
  const totalAssets = assetsRow ? +assetsRow.total || 0 : 0;
  const totalLiabilities = liabilitiesRow ? +liabilitiesRow.total || 0 : 0;
  const totalEquity = equityRow ? +equityRow.total || 0 : 0;
  return {
    totalAssets, totalLiabilities, totalEquity,
    // Sanity check on the accounting equation (Assets = Liabilities +
    // Equity), since totalEquity is read independently off Zoho's own
    // "Total Equities" row rather than computed as Assets - Liabilities --
    // a wrong two-row positional guess above or a Zoho-side reporting
    // quirk would otherwise pass through silently. 1 AED tolerance for
    // report rounding.
    balanced: Math.abs(totalAssets - (totalLiabilities + totalEquity)) < 1,
    tree: tree || []
  };
}

// One-time (first sync only): find the real start of this org's books by
// asking Zoho for its single earliest bill and earliest invoice, so the P&L
// trend can be backfilled from actual day one instead of a guessed window.
async function findEarliestBookDate(session) {
  let earliest = null;
  for (const [p, key] of [['/bills', 'bills'], ['/invoices', 'invoices']]) {
    try {
      const j = await zget(p, { sort_column: 'date', sort_order: 'A', per_page: 1 }, session);
      const d = j[key] && j[key][0] && j[key][0].date;
      if (d && (!earliest || d < earliest)) earliest = d;
    } catch (_) { /* endpoint unavailable or empty -- fall through */ }
  }
  return earliest; // 'YYYY-MM-DD' or null if the org has no bills/invoices yet
}

// How many whole months back `dateStr`'s month is from the current
// (Dubai-local) month -- e.g. last month = 1, this month = 0.
function monthsBack(dateStr) {
  const now = new Date(Date.now() + DUBAI_OFFSET_MS);
  const [y, m] = dateStr.split('-').map(Number);
  return (now.getUTCFullYear() - y) * 12 + (now.getUTCMonth() - (m - 1));
}

/** Pull live accounting KPIs and persist them to the Blob store. Mirrors
 * server.js's syncZoho(), but reads/writes the Blob store instead of an
 * in-memory STORE + local disk, and threads the OAuth session explicitly
 * instead of a module-level variable. */
// Best-effort guard against two syncs running at once within the SAME warm
// Lambda instance (e.g. a stale-triggered request landing while the daily
// cron or a manual refresh is still mid-backfill) -- a module-level flag
// doesn't survive across cold starts/instances, so this isn't a full
// cross-invocation lock, but it closes the common case server.js's
// STORE.zohoSyncing guard closes for the long-running process.
let zohoSyncInFlight = false;

// A run holds a cross-instance lock (store withLock): two overlapping syncs
// used to write older data over newer, last writer wins. A run that finds the
// lock held is skipped, not failed. A failed run is recorded in zoho_meta
// (lastError) so Data Sources can show it; the next good run clears it.
// opts.deadline (ms): the nightly cron's limit; slow optional parts (payouts,
// purchase orders, vendor credits) are skipped when it is near.
async function syncOnce(opts = {}) {
  if (!configured()) return { skipped: true, reason: 'not configured' };
  if (zohoSyncInFlight) return { skipped: true, reason: 'sync already in progress on this instance' };
  zohoSyncInFlight = true;
  try {
    return await withLock('zoho_sync', () => syncOnceInner(opts), { ttlMs: 120 * 1000, waitMs: 1000 });
  } catch (e) {
    if (/being updated by another request/.test(e.message)) return { skipped: true, reason: 'sync already running' };
    await recordFailure(e);
    throw e;
  } finally {
    zohoSyncInFlight = false;
  }
}

async function recordFailure(e) {
  const meta = await readZohoMeta().catch(() => ({}));
  await writeZohoMeta({ session: meta.session, syncedAt: meta.syncedAt, lastError: { message: String(e && e.message || e).slice(0, 300), at: Date.now() } }).catch(() => {});
}

async function syncOnceInner(opts = {}) {
  const startedAt = Date.now();
  const left = () => (opts.deadline ? opts.deadline - Date.now() : Infinity);
  const meta = await readZohoMeta();
  const session = await ensureSession(meta.session);

  const prevZoho = await readZoho();
  const prevByKey = new Map(((prevZoho && prevZoho.trend) || []).map(t => [t.key, t]));
  let offsetsToFetch;
  if (prevByKey.size === 0) {
    // First-ever sync: backfill every month since the org's actual first
    // bill/invoice, not a guessed window, so nothing is missed.
    const earliest = await findEarliestBookDate(session);
    const monthsOfHistory = earliest ? monthsBack(earliest) : 0;
    offsetsToFetch = Array.from({ length: monthsOfHistory + 1 }, (_, i) => i - monthsOfHistory);
  } else {
    // Closed months don't change -- only refresh current + previous month,
    // plus (a few per run) closed months saved before the per-account
    // breakdown was kept (finance pages read it: zoho-finance plAccounts).
    offsetsToFetch = [-1, 0];
    [...prevByKey.values()].filter(t => !t.accounts).map(t => -monthsBack(t.key + '-01')).filter(o => o < -1).slice(0, 4).forEach(o => offsetsToFetch.unshift(o));
    // Closed months whose bills changed since they were last read.
    ZohoFinance.staleTrendMonths([...prevByKey.values()], prevZoho && prevZoho.bills, [monthRange(-1).key, monthRange(0).key])
      .map(k => -monthsBack(k + '-01')).filter(o => !offsetsToFetch.includes(o)).forEach(o => offsetsToFetch.unshift(o));
  }

  // Sequential, not parallel: Zoho's reports endpoints enforce a fairly
  // tight per-minute request cap, and firing these calls concurrently
  // reliably triggers a 429 "exceeded the maximum number of requests per
  // minute" block that then takes several minutes to clear.
  const fetched = [];
  let currentMonthTree = null;
  for (const offset of offsetsToFetch) {
    const { key, label, from, to } = monthRange(offset);
    const { income, expenses, netProfit, rawTree } = await fetchPLTotals(from, to, session);
    const month = { key, label, income, expenses, netProfit, accounts: ZohoFinance.plAccounts(rawTree) };
    // Same figures as stored: keep the stored read time, so an unchanged sync
    // leaves zoho.json as it was (staleTrendMonths still sees the old stamp,
    // which at worst costs one more read of that month).
    const prev = prevByKey.get(key);
    const same = prev && prev.fetchedAt && sameZoho({ ...prev, fetchedAt: 0 }) === sameZoho({ ...month, fetchedAt: 0 });
    fetched.push({ ...month, fetchedAt: same ? prev.fetchedAt : Date.now() });
    if (offset === 0) currentMonthTree = rawTree;
  }
  fetched.forEach(f => prevByKey.set(f.key, f));

  // Unbounded and permanently cumulative -- once a month is fetched it stays
  // in the trend forever (sorted chronologically by key), instead of being
  // capped/sliced to a fixed trailing window.
  const trend = [...prevByKey.values()].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const current = trend[trend.length - 1];

  const toDate = dubaiToday();
  const bankResp = await zget('/bankaccounts', {}, session);
  const arAging = await zget('/reports/aragingsummary', { to_date: toDate }, session);
  const apAging = await zget('/reports/apagingsummary', { to_date: toDate }, session);
  const balanceSheetTree = await fetchBalanceSheet(session);
  // Full lists (all statuses), not just overdue -- these double as both the
  // overdue KPI source below and the raw data for Data Export.
  const allInvoices = await zGetAllPages('/invoices', 'invoices', {}, session);
  const allBills = await zGetAllPages('/bills', 'bills', {}, session);
  // Balance + due-date based, not status-based: Zoho relabels an invoice/bill
  // 'partially_paid' once any payment lands, even if it's still outstanding
  // and past due, so a status==='overdue' filter alone silently drops those
  // records.
  // Drafts and voids are not yet (or no longer) owed, so never overdue -- same rule as Total Procurement.
  const isOverdue = x => (+x.balance || 0) > 0 && (x.due_date || x.date) && (x.due_date || x.date) < toDate && x.status !== 'draft' && x.status !== 'void' && !/rejected|pending/i.test(x.status || '');
  const overdueInvoices = allInvoices.filter(isOverdue);
  const overdueBills = allBills.filter(isOverdue);

  const activeBankAccounts = (bankResp.bankaccounts || []).filter(a => a.is_active && (a.account_type === 'bank' || a.account_type === 'cash'));

  const toBuckets = intervals => (intervals || []).map(i => ({ label: i.interval_formatted, amount: +i.amount || 0 }));

  const zoho = {
    income: current.income,
    expenses: current.expenses,
    netProfit: current.netProfit,
    netMargin: current.income ? current.netProfit / current.income : 0,
    // The calendar month current.income/expenses/netProfit actually cover,
    // so the frontend can detect (and warn) when this is stale against its
    // own live-clock "current month" -- e.g. right after a month rollover,
    // before the next sync has re-fetched the new month's P&L.
    currentMonthKey: current.key,
    currentMonthExpenseBreakdown: extractCategoryBreakdown(currentMonthTree),
    balanceSheet: extractBalanceSheet(balanceSheetTree),
    bankAccounts: activeBankAccounts.map(a => ({ name: a.account_name, type: a.account_type, balance: +a.balance || 0, currency: a.currency_code })),
    ar: arAging.invoice ? +arAging.invoice.total || 0 : 0,
    ap: apAging.bills ? +apAging.bills.total || 0 : 0,
    arAging: toBuckets(arAging.invoice && arAging.invoice.intervals),
    apAging: toBuckets(apAging.bills && apAging.bills.intervals),
    overdueInvoices: { count: overdueInvoices.length, amount: overdueInvoices.reduce((s, i) => s + (+i.balance || 0), 0) },
    overdueBills: { count: overdueBills.length, amount: overdueBills.reduce((s, b) => s + (+b.balance || 0), 0) },
    invoices: allInvoices,
    bills: allBills,
    trend,
    currency: (bankResp.bankaccounts && bankResp.bankaccounts[0] && bankResp.bankaccounts[0].currency_code) || 'AED',
    lastSync: Date.now()
  };

  // Written only when something in it changed: every instance that reads
  // zoho.json downloads it again after a write (2.7 MB; Neon bills transfer).
  // The sync time itself lives in zoho_meta.json (syncedAt).
  const changed = !prevZoho || sameZoho(prevZoho) !== sameZoho(zoho);
  if (changed) await writeZoho(zoho);
  // Seed the small summary Data Sources reads once (zoho.json unchanged since).
  else if (!(await readDoc('zoho_summary.json', null))) await writeDoc('zoho_summary.json', zohoSummary(zoho));

  // Finance pages: bill line items (a few per run, newest first) and
  // aggregator payouts. Their own failures never undo the sync above.
  let finance;
  try {
    const io = { readDoc: k => readDoc(k, null), writeDoc: (k, d) => writeDoc(k, d), withLock };
    const zg = (p, q) => zget(p, q, session);
    const bills = await ZohoFinance.syncBillLines({ zget: zg, io, allBills, perRun: 25, deadline: Math.min(startedAt + 35 * 1000, opts.deadline || Infinity) });
    // Near the cron's limit these wait for the next run (the page-load sync
    // picks them up within the hour); a run killed mid-way saves nothing.
    const later = { skipped: true, reason: 'time' };
    let payouts = later;
    if (left() > 25 * 1000) { try { payouts = await ZohoFinance.syncPayouts({ zget: zg, io, bankAccounts: bankResp.bankaccounts }); } catch (e) { payouts = { error: e.message }; } }
    let pos = later;
    if (left() > 10 * 1000) { try { pos = await ZohoFinance.syncPurchaseOrders({ zget: zg, io }); } catch (e) { pos = { error: e.message }; } }
    let vendorCredits = later;
    if (left() > 10 * 1000) { try { vendorCredits = await ZohoFinance.syncVendorCredits({ zget: zg, io }); } catch (e) { vendorCredits = { error: e.message }; } }
    finance = { bills, payouts, pos, vendorCredits, error: payouts.error || null };
  } catch (e) {
    finance = { error: e.message };
  }
  // Written last: a good run clears the previous error (no lastError).
  await writeZohoMeta({ session, financeError: finance.error || null, syncedAt: zoho.lastSync });

  return { ok: true, written: changed, income: zoho.income, expenses: zoho.expenses, netProfit: zoho.netProfit, finance };
}

// zoho.json without its sync time (lastSync), keys sorted (jsonb
// stores keys in its own order), so an unchanged sync compares equal.
function sameZoho(z) {
  const canon = v => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object'
    ? Object.keys(v).sort().filter(k => k !== 'lastSync').reduce((o, k) => (o[k] = canon(v[k]), o), {}) : v);
  return JSON.stringify(canon(z));
}

module.exports = { CFG, configured, syncOnce, readZoho, zget, RETRY, sameZoho };
