/* Zoho Books -> finance pages (Accounts & Sales, Procurement & Sales).
 * Shared by the Vercel sync (api/_lib/zoho.js) and the local server
 * (server.js): both pass their own `zget(path, query)` and storage `io`.
 *
 *  - plAccounts(tree): a month's P&L by account (cost of goods, operating
 *    and non-operating expenses), kept on every trend month.
 *  - syncBillLines(): bill line items (item, qty, unit, rate, account), one
 *    /bills/{id} call per new or changed bill, at most PER_RUN per run and
 *    PER_DAY per Dubai day (Zoho counts calls per day), stopping on 429.
 *    Stored one document per month: zoho_proc_YYYY-MM.json.
 *  - syncPayouts(): aggregator payouts = transfers from each aggregator's
 *    Zoho bank account to the main bank, at most every PAYOUT_EVERY_MS.
 *    Stored in zoho_payouts.json.
 *  - syncPurchaseOrders(): open purchase orders (read-only), hourly, into
 *    zoho_pos.json (needs ZohoBooks.purchaseorders.READ).
 * Turning these into purchase, expense and payout rows is in
 * public/finance-entries.js (zohoLineToPurchase, zohoAccountCategory). */

const PER_RUN = 40;
// Bill-detail calls per Dubai day (raised from 400 on 4 Dec 2026 at the
// user's request). Zoho's own limit is per organisation per day and also
// covers the regular Accounting sync (~13 calls a run); a 429 from Zoho
// stops the reading for the run, so the sync is never starved silently.
const PER_DAY = 1000;
const PAYOUT_EVERY_MS = 6 * 3600 * 1000;
// Per aggregator account: up to 50,000 bank transactions (250 pages of 200). An account
// that still has more is reported as truncated, not dropped silently. The whole read
// must finish within PAYOUT_BUDGET_MS (the sync runs under Vercel's 60 s limit); if it
// does not, it throws and the previous payouts document is kept.
const PAYOUT_PAGE = 200, PAYOUT_MAX_TXNS = 50000;
const PAYOUT_MAX_PAGES = Math.ceil(PAYOUT_MAX_TXNS / PAYOUT_PAGE);
const PAYOUT_BUDGET_MS = 35000;
// After a full read, later runs read only the last PAYOUT_RECENT_DAYS before
// the previous check (Zoho edits to older transactions are rare) and keep the
// stored rows before that; a full read again once a week. The whole history
// grows every day, and a full read past the 35 s budget every 6 h would leave
// the payouts frozen.
const PAYOUT_RECENT_DAYS = 60;
const PAYOUT_FULL_EVERY_MS = 7 * 86400 * 1000;
const STATE_KEY = 'zoho_bills_state.json';
const PAYOUTS_KEY = 'zoho_payouts.json';
const monthDocKey = m => `zoho_proc_${m}.json`;
const { dubaiDateKey } = require('./dubai-calendar.js');
const dubaiDay = (t = Date.now()) => dubaiDateKey(t);

// ---------- P&L accounts ----------
function findSection(rows, name) {
  for (const r of (rows || [])) {
    if (r.name === name) return r;
    if (r.account_transactions && r.account_transactions.length) {
      const f = findSection(r.account_transactions, name);
      if (f) return f;
    }
  }
  return null;
}
// Leaf accounts of a section; a nested group contributes its own leaves.
function leaves(section) {
  const out = [];
  const walk = rows => (rows || []).forEach(r => {
    if (r.account_transactions && r.account_transactions.length) walk(r.account_transactions);
    else out.push({ name: r.name, amount: Math.round((+r.total || 0) * 100) / 100 });
  });
  walk(section && section.account_transactions);
  return out.filter(x => x.amount);
}
function plAccounts(tree) {
  return {
    cogs: leaves(findSection(tree, 'Cost of Goods Sold')),
    opex: leaves(findSection(tree, 'Operating Expense')),
    nonop: leaves(findSection(tree, 'Non Operating Expense'))
  };
}

// ---------- bill line items ----------
// What we keep of a bill: enough to make purchase rows and to link back.
function slimBill(b) {
  return {
    id: String(b.bill_id),
    modified: b.last_modified_time || '',
    date: b.date,
    vendor: b.vendor_name || '',
    number: b.bill_number || '',
    location: b.location_name || '',
    status: b.status || '',
    // Prices entered VAT-inclusive: line totals then include VAT
    // (FHEntries.zohoBillToPurchases takes it out with each line's tax %).
    inclusive: !!b.is_inclusive_tax,
    // Bill-level discount (ex-VAT when taken before tax, Zoho's default) and
    // adjustment: line totals are before them, so without the discount a
    // bill's purchases came out above the bill (Khorakiwala: lines 155,
    // bill 130 + VAT). zohoBillToPurchases adds the discount as a credit line.
    discount: Math.round((+b.discount_amount || 0) * 100) / 100,
    discountBeforeTax: b.is_discount_before_tax !== false,
    adjustment: Math.round((+b.adjustment || 0) * 100) / 100,
    subTotal: b.sub_total == null ? null : +b.sub_total,
    lines: (b.line_items || []).map(l => ({
      name: String(l.name || l.description || '').trim().slice(0, 160),
      qty: +l.quantity || 0,
      unit: String(l.unit || '').trim().slice(0, 20),
      rate: +l.rate || 0,
      total: Math.round((+l.item_total || 0) * 100) / 100,
      tax: l.tax_percentage == null ? null : +l.tax_percentage,
      account: l.account_name || ''
    }))
  };
}
// What slimBill keeps changed: 2 = discount, adjustment and sub-total (8 Dec
// 2026; bills read before carry no `inclusive`/`discount`). Bills stored at an
// older version are read again, after every new or changed bill, within the
// same per-run and daily caps.
const SLIM_V = 2;
const liveBill = b => b && b.status !== 'void' && b.status !== 'draft' && /^\d{4}-\d{2}-\d{2}$/.test(b.date || '');

// io: readDoc(key) / writeDoc(key, data). zget: (path, query) => json.
// allBills: the bill list the sync already fetched (no extra list call).
// perRun / deadline (ms timestamp) keep a run inside the caller's time limit.
// Two syncs (page-load refresh and cron) used to write the same month at
// once, and one lost the other's bills while the state said they were read
// (18 July 2026 bills, found 5 Dec 2026). So a run holds a lock (io.withLock,
// skipped when another run holds it) and a bill missing from its month
// document is read again whatever the state says.
async function syncBillLines(opts) {
  const { io, log = () => {} } = opts;
  if (!io.withLock) return syncBillLinesLocked(opts);
  try { return await io.withLock('zoho_bill_lines', () => syncBillLinesLocked(opts), { waitMs: 5000 }); } catch (e) {
    if (/another request/.test(e.message)) { log('[Zoho bill lines] another sync is running; skipped'); return { skipped: true }; }
    throw e;
  }
}
async function syncBillLinesLocked({ zget, io, allBills, log = () => {}, perRun = PER_RUN, deadline = Infinity }) {
  const state = (await io.readDoc(STATE_KEY)) || { bills: {}, day: '', calls: 0 };
  if (!state.bills) state.bills = {};
  const today = dubaiDay();
  if (state.day !== today) { state.day = today; state.calls = 0; }
  const live = (allBills || []).filter(liveBill);
  const liveIds = new Set(live.map(b => String(b.bill_id)));
  // Which months need their documents rewritten.
  const dirty = new Set();
  // A bill the state lists but its month document lacks is read again.
  const docs = new Map();
  const docOf = async m => { if (!docs.has(m)) docs.set(m, (await io.readDoc(monthDocKey(m))) || { month: m, bills: {} }); return docs.get(m); };
  let healed = 0;
  for (const m of new Set(live.map(b => b.date.slice(0, 7)))) {
    const doc = await docOf(m);
    for (const b of live) {
      const id = String(b.bill_id), s = state.bills[id];
      if (b.date.slice(0, 7) === m && s && s.month === m && !(doc.bills || {})[id]) { delete state.bills[id]; healed++; dirty.add(m); }
    }
  }
  // Bills gone (deleted, voided, drafted) leave their month.
  for (const [id, s] of Object.entries(state.bills)) {
    if (!liveIds.has(id)) { dirty.add(s.month); delete state.bills[id]; }
  }
  // Moved to another month (date changed): drop from the old one.
  const moved = new Map();
  for (const b of live) {
    const s = state.bills[String(b.bill_id)];
    if (s && s.month !== b.date.slice(0, 7)) { moved.set(String(b.bill_id), s.month); dirty.add(s.month); }
  }
  // New or changed since we read it; newest first so recent months fill first.
  const todo = live.filter(b => { const s = state.bills[String(b.bill_id)]; return !s || s.modified !== (b.last_modified_time || '') || moved.has(String(b.bill_id)); })
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const todoIds = new Set(todo.map(b => String(b.bill_id)));
  live.filter(b => { const s = state.bills[String(b.bill_id)]; return s && (s.v || 1) < SLIM_V && !todoIds.has(String(b.bill_id)); })
    .sort((a, b) => (b.date || '').localeCompare(a.date || '')).forEach(b => todo.push(b));
  const budget = Math.max(0, Math.min(perRun, PER_DAY - state.calls));
  const fetched = [];
  let stopped = null;
  for (const b of todo.slice(0, budget)) {
    if (Date.now() > deadline) break;
    try {
      const j = await zget('/bills/' + b.bill_id, {});
      state.calls++;
      // The list's modified time is the one compared next run, so keep it.
      if (j && j.bill) fetched.push(Object.assign(slimBill(j.bill), { modified: b.last_modified_time || '' }));
    } catch (e) {
      state.calls++;
      stopped = e.message;
      if (/429|maximum number of requests|limit/i.test(e.message)) break;
    }
  }
  // Write the months touched.
  const byMonth = new Map();
  fetched.forEach(b => { const m = b.date.slice(0, 7); dirty.add(m); if (!byMonth.has(m)) byMonth.set(m, []); byMonth.get(m).push(b); });
  for (const m of dirty) {
    const doc = await docOf(m);
    if (!doc.bills) doc.bills = {};
    for (const id of Object.keys(doc.bills)) {
      if (!liveIds.has(id) || (moved.has(id) && moved.get(id) === m)) delete doc.bills[id];
    }
    (byMonth.get(m) || []).forEach(b => { doc.bills[b.id] = b; });
    // Complete when every live bill dated in the month has its lines.
    const monthLive = live.filter(b => b.date.slice(0, 7) === m);
    doc.complete = monthLive.every(b => doc.bills[String(b.bill_id)] && doc.bills[String(b.bill_id)].modified === (b.last_modified_time || ''));
    doc.updatedAt = Date.now();
    await io.writeDoc(monthDocKey(m), doc);
    // When each month's document last changed: open pages refetch only those.
    if (!state.monthStamps) state.monthStamps = {};
    state.monthStamps[m] = doc.updatedAt;
  }
  fetched.forEach(b => { state.bills[b.id] = { modified: b.modified, month: b.date.slice(0, 7), v: SLIM_V }; });
  // Months whose completeness may have changed without a fetch (all done earlier).
  const pending = live.filter(b => { const s = state.bills[String(b.bill_id)]; return !s || s.modified !== (b.last_modified_time || ''); }).length;
  state.total = live.length;
  state.pending = pending;
  state.lastRun = Date.now();
  if (stopped) state.lastError = stopped; else delete state.lastError;
  await io.writeDoc(STATE_KEY, state);
  log(`[Zoho bill lines] fetched ${fetched.length}, ${pending} still to read${healed ? `, ${healed} missing from their month re-queued` : ''}, ${state.calls} calls today${stopped ? ' (stopped: ' + stopped + ')' : ''}`);
  return { fetched: fetched.length, pending, healed, total: live.length, callsToday: state.calls, error: stopped };
}

// ---------- aggregator payouts ----------
const PAYOUT_ACCOUNTS = [
  ['Talabat', /talabat|delivery hero/i], ['Keeta 2.0', /keeta/i], ['Deliveroo', /deliveroo/i], ['Careem', /careem/i], ['Noon', /\bnoon\b/i]
];
// bankAccounts: the /bankaccounts list the sync already fetched.
async function syncPayouts({ zget, io, bankAccounts, force = false, log = () => {}, budgetMs = PAYOUT_BUDGET_MS }) {
  const doc = (await io.readDoc(PAYOUTS_KEY)) || { transfers: [], checkedAt: 0, lastActivity: {} };
  if (!force && Date.now() - (doc.checkedAt || 0) < PAYOUT_EVERY_MS) return { skipped: true };
  const accounts = (bankAccounts || []).filter(a => a.account_type === 'bank');
  const started = Date.now();
  const stored = (doc.transfers || []).length || (doc.declared || []).length;
  const full = !stored || (started - (doc.fullAt || 0) > PAYOUT_FULL_EVERY_MS && started - (doc.fullTriedAt || 0) > PAYOUT_FULL_EVERY_MS);
  const cut = full ? null : new Date(Math.min(doc.checkedAt || started, started) - PAYOUT_RECENT_DAYS * 86400 * 1000).toISOString().slice(0, 10);
  const truncated = [];
  const transfers = [];
  const lastActivity = {};
  // Each day's sales as the bookkeeper recorded them ("customer payment" into
  // the aggregator's account, or the day's take-away cash into Cash A/c): the
  // declared side of the Accounts & Sales reconciliation. Summed per day.
  const declared = new Map();
  const addDeclared = (date, tender, amount) => {
    const k = date + '|' + tender;
    const d = declared.get(k) || { date, tender, amount: 0, n: 0 };
    d.amount += +amount || 0; d.n++;
    declared.set(k, d);
  };
  const cashAcc = accounts.find(a => /^cash a\/?c/i.test((a.account_name || '').trim()));
  const sources = PAYOUT_ACCOUNTS.map(([channel, re]) => [channel, accounts.find(a => re.test(a.account_name || ''))])
    .concat(cashAcc ? [['Cash', cashAcc]] : []);
  for (const [channel, acc] of sources) {
    if (!acc) continue;
    let more = false;
    for (let page = 1; page <= PAYOUT_MAX_PAGES; page++) {
      if (Date.now() - started >= budgetMs) {
        // A full read that cannot finish is not tried again for a week; the
        // recent read keeps the payouts current meanwhile.
        if (full && stored) await io.writeDoc(PAYOUTS_KEY, { ...doc, fullTriedAt: started });
        throw new Error(`Zoho payouts read passed ${Math.round(budgetMs / 1000)} s at ${channel}, page ${page}; the previous payouts are kept`);
      }
      const j = await zget('/banktransactions', { account_id: acc.account_id, per_page: PAYOUT_PAGE, page, sort_column: 'date', sort_order: 'A', ...(cut ? { date_start: cut } : {}) });
      const rows = j.banktransactions || [];
      rows.forEach(t => {
        if (!t.date) return;
        if (!lastActivity[channel] || t.date > lastActivity[channel]) lastActivity[channel] = t.date;
        // Zoho can ignore date_start and send the whole history: rows before the
        // cut-off are already stored, and adding them again stored each day once per run.
        if (cut && t.date < cut) return;
        if (t.transaction_type === 'customer_payment' && t.debit_or_credit === 'debit') addDeclared(t.date, channel, t.amount);
        // Money leaving the aggregator account for another bank account is the payout.
        if (channel !== 'Cash' && t.transaction_type === 'transfer_fund' && t.debit_or_credit === 'credit') {
          transfers.push({ id: String(t.transaction_id || t.imported_transaction_id || `${channel}-${t.date}-${t.amount}`), channel, date: t.date, amount: Math.round((+t.amount || 0) * 100) / 100, to: t.offset_account_name || '', account: acc.account_name });
        }
      });
      more = !!(j.page_context && j.page_context.has_more_page);
      if (!more) break;
    }
    if (more) { truncated.push(channel); log(`[Zoho payouts] ${channel}: more than ${PAYOUT_MAX_TXNS} transactions, read stopped at the cap`); }
  }
  let daily = [...declared.values()].map(d => ({ date: d.date, tender: d.tender, amount: Math.round(d.amount * 100) / 100, n: d.n }));
  let allTransfers = transfers;
  if (cut) {
    // Stored rows before the cut stay; from the cut on, this read replaces them.
    // One stored row per key: copies saved before the cut-off check are dropped here.
    const once = (rows, key) => [...new Map(rows.map(r => [key(r), r])).values()];
    allTransfers = once((doc.transfers || []).filter(t => t.date < cut), t => t.id).concat(transfers);
    daily = once((doc.declared || []).filter(d => d.date < cut), d => d.date + '|' + d.tender).concat(daily);
    Object.entries(doc.lastActivity || {}).forEach(([c, d]) => { if (!lastActivity[c] || d > lastActivity[c]) lastActivity[c] = d; });
  }
  allTransfers.sort((a, b) => a.date.localeCompare(b.date) || a.channel.localeCompare(b.channel));
  daily.sort((a, b) => a.date.localeCompare(b.date) || a.tender.localeCompare(b.tender));
  const now = Date.now();
  const out = { transfers: allTransfers, declared: daily, lastActivity, truncated, checkedAt: now, fullAt: full ? now : doc.fullAt || 0, readFrom: cut || null };
  await io.writeDoc(PAYOUTS_KEY, out);
  log(`[Zoho payouts] ${allTransfers.length} transfers, ${daily.length} daily sales records (${cut ? 'read from ' + cut : 'full read'}); last activity ${JSON.stringify(lastActivity)}`);
  return { transfers: allTransfers.length, declared: daily.length, readFrom: cut || null };
}

// ---------- vendor credits (read-only) ----------
// Supplier credit notes (returns, price adjustments) lower what FoodHive
// owes and what it spent. Needs the Zoho scope ZohoBooks.debitnotes.READ;
// without it Zoho answers code 57 and the document says 'not-authorised'.
// Stored as headers plus line items; nothing here is counted in purchases yet.
const VC_KEY = 'zoho_vendor_credits.json';
const VC_EVERY_MS = 3600 * 1000;
const VC_DETAIL_PER_RUN = 40;
const slimVc = (v, det) => {
  const d = det || {};
  return {
    id: String(v.vendor_credit_id || d.vendor_credit_id || ''), number: v.vendor_credit_number || d.vendor_credit_number || '',
    date: v.date || d.date || '', vendor: v.vendor_name || d.vendor_name || '', status: String(v.status || '').toLowerCase(),
    total: Math.round((+v.total || 0) * 100) / 100, balance: Math.round((+v.balance || 0) * 100) / 100,
    modified: v.last_modified_time || '',
    lines: (d.line_items || []).map(l => ({
      item: String(l.name || l.description || '(no description)').slice(0, 160), qty: +l.quantity || 0,
      rate: +l.rate || 0, total: Math.round((+l.item_total || (+l.quantity || 0) * (+l.rate || 0)) * 100) / 100,
      account: l.account_name || ''
    }))
  };
};
async function syncVendorCredits({ zget, io, force = false, log = () => {} }) {
  const doc = (await io.readDoc(VC_KEY)) || { credits: [], checkedAt: 0, error: null };
  if (!force && Date.now() - (doc.checkedAt || 0) < VC_EVERY_MS) return { skipped: true };
  let list = [];
  try {
    for (let page = 1; page <= 10; page++) {
      const j = await zget('/vendorcredits', { per_page: 200, page, sort_column: 'date', sort_order: 'D' });
      list = list.concat(j.vendor_credits || []);
      if (!j.page_context || !j.page_context.has_more_page) break;
    }
  } catch (e) {
    const error = isAuthError(e) ? 'not-authorised' : String(e.message || e).slice(0, 200);
    await io.writeDoc(VC_KEY, Object.assign({}, doc, { checkedAt: Date.now(), error }));
    log(`[Zoho vendor credits] ${error}`);
    return { error };
  }
  const prev = new Map((doc.credits || []).map(c => [c.id, c]));
  let used = 0, authLost = false;
  const credits = [];
  for (const v of list) {
    const id = String(v.vendor_credit_id);
    const old = prev.get(id);
    if (old && old.lines && old.modified === (v.last_modified_time || '')) { credits.push(Object.assign(slimVc(v, null), { lines: old.lines })); continue; }
    if (!authLost && used < VC_DETAIL_PER_RUN) {
      used++;
      try { const j = await zget('/vendorcredits/' + encodeURIComponent(id)); credits.push(slimVc(v, j.vendor_credit || j.vendorcredit || {})); continue; } catch (e) { if (isAuthError(e)) authLost = true; }
    }
    credits.push(old ? Object.assign(slimVc(v, null), { lines: old.lines }) : slimVc(v, null));
  }
  await io.writeDoc(VC_KEY, { credits, listed: list.length, checkedAt: Date.now(), error: authLost ? 'partial' : null });
  log(`[Zoho vendor credits] ${credits.length} credits, ${used} detail reads`);
  return { credits: credits.length };
}

// ---------- open purchase orders (read-only) ----------
// Procurement & Sales → Open POs. Needs the Zoho scope
// ZohoBooks.purchaseorders.READ; without it Zoho answers 401 (code 57) and
// the document says 'not-authorised', keeping any earlier list. Only the
// fields below are kept: never vendor contact details or addresses (the
// delivery address is read only to tell the branch).
const POS_KEY = 'zoho_pos.json';
const PO_EVERY_MS = 3600 * 1000;
const PO_DETAIL_PER_RUN = 40, PO_DETAIL_PER_DAY = 300;
const PO_CLOSED = new Set(['billed', 'closed', 'cancelled', 'void']);
const isAuthError = e => /Zoho 401|not authori[sz]ed|code 57|scope/i.test(String(e && e.message || e));
const addrText = a => (a && typeof a === 'object' ? Object.values(a).filter(v => typeof v === 'string').join(' ') : String(a || ''));
function slimPo(list, det) {
  const d = det || {};
  const lines = (d.line_items || []).map(l => ({
    item: String(l.name || l.description || '(no description)').slice(0, 160), qty: +l.quantity || 0, unit: l.unit || '',
    rate: +l.rate || 0, total: Math.round((+l.item_total || (+l.quantity || 0) * (+l.rate || 0)) * 100) / 100,
    received: l.quantity_received == null ? null : +l.quantity_received, billed: l.quantity_billed == null ? null : +l.quantity_billed,
    account: l.account_name || ''
  }));
  const where = [list.location_name, d.location_name, d.branch_name, list.branch_name, addrText(d.delivery_address), d.attention].join(' ');
  // Same rule as bills (FHEntries.zohoBranch): "Jaddaf" anywhere, or a Zoho location ending "- J".
  const jLoc = [list.location_name, d.location_name, d.branch_name, list.branch_name].some(x => /\s-\s*J$/i.test(String(x || '').trim()));
  const branch = jLoc || /jaddaf/i.test(where) || lines.some(l => /jaddaf/i.test(l.account)) ? 'Jaddaf' : 'Motor City';
  return {
    id: String(list.purchaseorder_id), number: list.purchaseorder_number || '', date: list.date || '', deliveryDate: list.delivery_date || d.delivery_date || '',
    vendor: list.vendor_name || '', status: list.status || '', received: list.received_status || d.received_status || '', billedStatus: list.billed_status || d.billed_status || '',
    total: Math.round((+list.total || +d.total || 0) * 100) / 100, currency: list.currency_code || d.currency_code || 'AED',
    branch, modified: list.last_modified_time || '', lines: det ? lines : null
  };
}
async function syncPurchaseOrders({ zget, io, force = false, log = () => {} }) {
  const doc = (await io.readDoc(POS_KEY)) || { pos: [], checkedAt: 0, error: null };
  if (!force && Date.now() - (doc.checkedAt || 0) < PO_EVERY_MS) return { skipped: true };
  const today = dubaiDay();
  const calls = doc.callsDay === today ? doc.calls || 0 : 0;
  let list = [];
  try {
    for (let page = 1; page <= 10; page++) {
      const j = await zget('/purchaseorders', { per_page: 200, page, sort_column: 'date', sort_order: 'D' });
      list = list.concat(j.purchaseorders || []);
      if (!j.page_context || !j.page_context.has_more_page) break;
    }
  } catch (e) {
    const error = isAuthError(e) ? 'not-authorised' : String(e.message || e).slice(0, 200);
    await io.writeDoc(POS_KEY, Object.assign({}, doc, { checkedAt: Date.now(), error }));
    log(`[Zoho POs] ${error}`);
    return { error };
  }
  const open = list.filter(p => !PO_CLOSED.has(String(p.status || '').toLowerCase()) && String(p.received_status || '').toLowerCase() !== 'received');
  const prev = new Map((doc.pos || []).map(p => [p.id, p]));
  let used = 0, authLost = false;
  const pos = [];
  for (const p of open) {
    const id = String(p.purchaseorder_id);
    const old = prev.get(id);
    if (old && old.lines && old.modified === (p.last_modified_time || '')) { pos.push(Object.assign(slimPo(p, null), { lines: old.lines, branch: old.branch === 'Jaddaf' ? 'Jaddaf' : slimPo(p, null).branch })); continue; }
    // An authorisation error stops the detail reads only: the loop goes on,
    // so every open PO is still listed (its earlier copy or header). A
    // `break` here used to drop every PO after it, saved with error null.
    if (!authLost && used < PO_DETAIL_PER_RUN && calls + used < PO_DETAIL_PER_DAY) {
      used++;
      try { const j = await zget('/purchaseorders/' + encodeURIComponent(id)); pos.push(slimPo(p, j.purchaseorder || {})); continue; } catch (e) { if (isAuthError(e)) authLost = true; }
    }
    pos.push(old ? Object.assign(slimPo(p, null), { lines: old.lines, branch: old.branch === 'Jaddaf' ? 'Jaddaf' : slimPo(p, null).branch }) : slimPo(p, null));
  }
  // Every PO of the last 400 days, header only (number, date, supplier,
  // status, total, branch): what bills are matched against (PO match %).
  const since = new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 10);
  const history = list.filter(p => (p.date || '') >= since).map(p => { const h = slimPo(p, null); return { number: h.number, date: h.date, vendor: h.vendor, status: h.status, billedStatus: h.billedStatus, total: h.total, branch: h.branch }; });
  const out = { pos, history, listed: list.length, checkedAt: Date.now(), error: authLost ? 'partial' : null, callsDay: today, calls: calls + used };
  await io.writeDoc(POS_KEY, out);
  log(`[Zoho POs] ${pos.length} open of ${list.length}; ${used} detail calls`);
  return { open: pos.length, details: used };
}


// Closed P&L months to read again: a bill dated in the month was created or
// changed after the month was last read (8 Dec 2026: nine October bills keyed
// in on 6 Dec never reached October's P&L, since only this month and last
// were refreshed). A month read before `fetchedAt` was kept counts as never
// read, so each is refreshed once. At most `max` a run, newest first.
const zohoTime = s => { const t = Date.parse(String(s || '').replace(/([+-]\d\d)(\d\d)$/, '$1:$2')); return isFinite(t) ? t : 0; };
function staleTrendMonths(trend, bills, skip, max = 2) {
  const changed = {};
  (bills || []).forEach(b => {
    const m = String(b.date || '').slice(0, 7);
    const t = Math.max(zohoTime(b.last_modified_time), zohoTime(b.created_time));
    if (m && t > (changed[m] || 0)) changed[m] = t;
  });
  return (trend || []).filter(t => !skip.includes(t.key) && (!t.fetchedAt || (changed[t.key] || 0) > t.fetchedAt))
    .map(t => t.key).sort().reverse().slice(0, max);
}

module.exports = { PAYOUT_MAX_TXNS, PAYOUT_BUDGET_MS, staleTrendMonths, plAccounts, syncBillLines, syncPayouts, syncPurchaseOrders, syncVendorCredits, VC_KEY, slimPo, slimBill, STATE_KEY, PAYOUTS_KEY, POS_KEY, monthDocKey, PER_RUN, PER_DAY };
