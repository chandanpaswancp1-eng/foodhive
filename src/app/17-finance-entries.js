// ================= FINANCE ENTRIES: Accounts & Sales, Procurement & Sales =================
// What the finance and procurement team types in or uploads (cash and card
// takings, aggregator reports and payouts, expenses, supplier purchases,
// month-end stock), set against the dashboard's own orders. Rules, validation
// and every formula live in public/finance-entries.js (FHEntries); entries
// are saved for everyone through /api/entries, one document per book per
// month. Only the date and Branch filters apply: reconciliation and food cost
// are whole-kitchen figures, so the orders used here ignore brand, channel
// and the other order filters.
const FE = { docs: { acct: {}, proc: {} }, pending: new Set(), error: null, failedAt: 0 };
// Procurement group (restructure part 3): Purchasing (page id procsales,
// address #purchasing), POs & Invoices, Payables & Terms, Inventory & COGS.
const PROC_PAGES = ['procsales', 'procpos', 'payables', 'inventory'];
const FE_PAGES = ['acctsales', 'ebitda', 'finance', 'expenses'].concat(PROC_PAGES);
const feToday = () => dkey(Date.now());
const feMonthNow = () => feToday().slice(0, 7);
const feAmt = n => (n == null || !isFinite(n) ? '–' : Number(n).toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const feDayCount = (from, to) => Math.max(1, Math.round((Date.parse((to < feToday() ? to : feToday()) + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000) + 1);

// The days the date filter covers; open ends fall back to the loaded orders.
function feRange() {
  let from = S.f.from, to = S.f.to;
  if (!from || !to) { const [a, b] = fullRange(); from = from || a || feToday(); to = to || b || feToday(); }
  return [from, to];
}
// Months a page needs: procurement also reads the month before (its closing
// count is the opening stock); accounts also the month after (a payout is
// filed under the end of the period it covers, often the next month).
function feMonths(book) {
  const [from, to] = feRange();
  let a = from.slice(0, 7), b = to.slice(0, 7);
  if (book === 'proc') a = FHEntries.addMonths(a, -1);
  if (book === 'acct') b = FHEntries.addMonths(b, 1);
  if (b > feMonthNow()) b = feMonthNow();
  if (a > b) a = b;
  return FHEntries.monthsBetween(a, b).slice(-37);
}
async function feFetch(book, months) {
  const need = months.filter(m => !(m in FE.docs[book]) && !FE.pending.has(book + m)).sort();
  if (!need.length) return;
  need.forEach(m => FE.pending.add(book + m));
  try {
    // Requests of at most 13 consecutive months (the API's limit).
    const chunks = [];
    need.forEach(m => {
      const c = chunks[chunks.length - 1];
      if (c && FHEntries.monthsBetween(c[0], m).length <= 13) c.push(m); else chunks.push([m]);
    });
    for (const c of chunks) {
      const r = await pinFetch(`/api/entries?book=${book}&from=${c[0]}&to=${c[c.length - 1]}`, { cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
      Object.entries(j.months || {}).forEach(([m, d]) => { FE.docs[book][m] = d || FHEntries.emptyDoc(book, m); });
      FE.ver++;
    }
    FE.error = null;
  } catch (e) {
    FE.error = e.message;
    FE.failedAt = Date.now();
    throw e;
  } finally {
    need.forEach(m => FE.pending.delete(book + m));
  }
}
// True when every month the page needs is loaded; otherwise starts loading
// and renders again when it arrives (a failure waits 30 s before retrying).
function feEnsure(books) {
  feLoadSettings();
  feLoadZoho(feMonths('proc'));
  const missing = books.filter(b => feMonths(b).some(m => !(m in FE.docs[b])));
  if (!missing.length) return true;
  if (Date.now() - FE.failedAt < 30000) return false;
  if (missing.every(b => feMonths(b).every(m => m in FE.docs[b] || FE.pending.has(b + m)))) return false;
  Promise.all(missing.map(b => feFetch(b, feMonths(b)))).then(
    () => { if (FE_PAGES.includes(S.page)) render(); },
    () => { if (FE_PAGES.includes(S.page)) render(); }
  );
  return false;
}
// Finance entries are monthly, but the dashboard opens on today, which
// showed these pages empty. A finance page opened on a single day shows the
// latest month that has entries (month to date for the current month); the
// range it replaced comes back when you leave for another page, unless you
// changed it meanwhile. A range picked by hand is never changed.
const FE_RANGE_PAGES = ['acctsales', 'finance', 'expenses', 'procsales', 'procpos', 'inventory'];
FE.index = null;
FE.auto = null; // { range: [from, to], prev: [from, to] }
let feIndexReq = null;
function feLoadIndex() {
  if (!feIndexReq) {
    feIndexReq = pinFetch('/api/entries?index=1', { cache: 'no-store' }).then(r => r.json()).then(j => {
      FE.index = j;
      // The month may differ from the guess made before the index arrived.
      const a = FE.auto;
      if (a && FE_RANGE_PAGES.includes(S.page) && S.f.from === a.range[0] && S.f.to === a.range[1]) {
        const r = feDefaultMonth(S.page);
        if (r[0] !== a.range[0] || r[1] !== a.range[1]) { setDates(...r); a.range = r; render(); }
      }
    }).catch(() => { feIndexReq = null; });
  }
  return feIndexReq;
}
function feDefaultMonth(page) {
  const book = PROC_PAGES.includes(page) ? 'proc' : 'acct';
  const today = feToday(), cur = today.slice(0, 7);
  // Finance Overview opens on the month to date.
  if (page === 'finance') return [cur + '-01', today];
  const months = Object.keys((FE.index && FE.index[book] && FE.index[book].months) || {}).filter(m => m <= cur).sort();
  const m = months.length ? months[months.length - 1] : cur;
  return [m + '-01', m === cur ? today : `${m}-${pad(FHEntries.daysInMonth(m))}`];
}
// The range a finance page should open on, or null to keep the current one.
function feAutoRange(page) {
  if (!FE_RANGE_PAGES.includes(page)) return null;
  feLoadIndex();
  if (S.f.from && S.f.to && S.f.from !== S.f.to) return null;
  const r = feDefaultMonth(page);
  FE.auto = { range: r, prev: FE.auto && FE.auto.prev ? FE.auto.prev : [S.f.from, S.f.to] };
  return r;
}
// Leaving the finance pages: give back the range they replaced if untouched.
// The Finance pages (Commission, EBITDA, Accounting) are read by month too,
// so they keep it.
const FE_KEEP_RANGE = ['commission', 'ebitda'];
function feRestoreRange(page) {
  const a = FE.auto;
  if (!a || FE_RANGE_PAGES.includes(page) || FE_KEEP_RANGE.includes(page)) return;
  if (S.f.from === a.range[0] && S.f.to === a.range[1] && a.prev[0]) setDates(a.prev[0], a.prev[1]);
  FE.auto = null;
}

// Orders for the finance pages: date range and kitchen only.
const feOrders = loc => S.orders.filter(o => dateOk(o.receivedAt) && eq(o.location, loc == null ? S.f.location : loc));
// Saved rows of one section, by its date field and Branch. "Group" rows
// (head-office expenses) count only when Branch is All.
// Zoho Books data for these pages (api/_lib/zoho-finance.js, read through
// /api/entries?zoho=...): bill lines by month become purchases, transfers
// from the aggregator accounts become payouts. Read-only on the pages.
FE.zoho = { proc: {}, payouts: null, state: null, pos: null, pending: new Set() };
// Open purchase orders from Zoho (zoho_pos.json), loaded once and again when
// the sync's checkedAt moves (feRefresh).
function feLoadPos() {
  if (FE.zoho.pos || FE.zoho.pending.has('pos')) return;
  FE.zoho.pending.add('pos');
  pinFetch('/api/entries?zoho=pos', { cache: 'no-store' }).then(r => r.json()).then(j => { FE.zoho.pos = j || { pos: [] }; })
    .catch(() => { FE.zoho.pos = { pos: [], error: 'Could not load open POs' }; })
    .finally(() => { FE.zoho.pending.delete('pos'); FE.ver++; if (PROC_PAGES.includes(S.page)) render(); });
}
FE.ver = 0;
function feLoadZoho(months) {
  const need = months.filter(m => !(m in FE.zoho.proc) && !FE.zoho.pending.has(m)).sort();
  const jobs = [];
  if (need.length) {
    need.forEach(m => FE.zoho.pending.add(m));
    const chunks = [];
    need.forEach(m => { const c = chunks[chunks.length - 1]; if (c && FHEntries.monthsBetween(c[0], m).length <= 13) c.push(m); else chunks.push([m]); });
    chunks.forEach(c => jobs.push(pinFetch(`/api/entries?zoho=proc&from=${c[0]}&to=${c[c.length - 1]}`, { cache: 'no-store' }).then(r => r.json()).then(j => {
      Object.entries((j && j.months) || {}).forEach(([m, d]) => { FE.zoho.proc[m] = d; });
    }).catch(() => {}).finally(() => c.forEach(m => FE.zoho.pending.delete(m)))));
  }
  if (FE.zoho.payouts == null && !FE.zoho.pending.has('payouts')) {
    FE.zoho.pending.add('payouts');
    jobs.push(Promise.all([
      // A procurement role is refused payouts (finance data): no transfers, not an error.
      pinFetch('/api/entries?zoho=payouts', { cache: 'no-store' }).then(r => (r.ok ? r.json() : { transfers: [] })),
      pinFetch('/api/entries?zoho=state', { cache: 'no-store' }).then(r => r.json())
    ]).then(([p, st]) => { FE.zoho.payouts = p || { transfers: [] }; FE.zoho.state = st; }).catch(() => { FE.zoho.payouts = { transfers: [] }; }).finally(() => FE.zoho.pending.delete('payouts')));
  }
  if (jobs.length) Promise.all(jobs).then(() => { FE.ver++; if (FE_PAGES.concat(['exec', 'pnlreport']).includes(S.page)) render(); });
}
// Keeping open pages current. Data is fetched per month and kept, so without
// this a page opened before a Zoho sync or someone else's entry kept the old
// figures until a reload (seen live: November showed no purchases after its
// bills were read). feRefresh reads three tiny status documents and drops
// only the months whose change stamp moved (entries_index.json stamps,
// zoho_bills_state.json monthStamps, payouts checkedAt, settings updatedAt);
// feEnsure then refetches just those. Runs on the 2-minute refresh, after
// Sync Now and when the tab becomes visible.
FE.seen = null;
let feRefreshing = false;
async function feRefresh() {
  if (feRefreshing) return;
  feRefreshing = true;
  try {
    const get = u => pinFetch(u, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
    const [ix, st, set] = await Promise.all([get('/api/entries?index=1'), get('/api/entries?zoho=state'), get('/api/entries?settings=1')]);
    if (!ix || !st) return;
    const now = { acct: (ix.acct && ix.acct.stamps) || {}, proc: (ix.proc && ix.proc.stamps) || {}, zoho: st.monthStamps || {}, payoutsAt: st.payoutsAt || 0, posAt: st.posAt || 0 };
    const prev = FE.seen;
    let changed = false;
    const drop = (obj, m) => { if (m in obj) { delete obj[m]; changed = true; } };
    if (prev) {
      ['acct', 'proc'].forEach(b => Object.keys(now[b]).forEach(m => { if (now[b][m] !== prev[b][m]) drop(FE.docs[b], m); }));
      Object.keys(now.zoho).forEach(m => { if (now.zoho[m] !== prev.zoho[m]) drop(FE.zoho.proc, m); });
      if (now.payoutsAt !== prev.payoutsAt && FE.zoho.payouts) { FE.zoho.payouts = null; changed = true; }
      if (now.posAt !== prev.posAt && FE.zoho.pos) { FE.zoho.pos = null; changed = true; }
    } else {
      // First check: a month held as empty that now has data was fetched
      // before it changed.
      ['acct', 'proc'].forEach(b => Object.keys(now[b]).forEach(m => { const d = FE.docs[b][m]; if (d && !FHEntries.rowCount(b, d)) drop(FE.docs[b], m); }));
      Object.keys(now.zoho).forEach(m => { if (m in FE.zoho.proc && !FE.zoho.proc[m]) drop(FE.zoho.proc, m); });
    }
    FE.seen = now;
    FE.index = ix;
    if (FE.zoho.state && FE.zoho.state.pending !== st.pending) changed = true;
    FE.zoho.state = st;
    if (set && set.refsAt) {
      ['terms', 'prices'].forEach(k => { if (FE.refsAt && (set.refsAt[k] || 0) !== (FE.refsAt[k] || 0) && FE.ref[k]) { FE.ref[k] = null; FE.priceIx = null; changed = true; } });
      if (FE.refsAt && (set.refsAt.inventory || 0) !== (FE.refsAt.inventory || 0) && FE.inv.index) { feInvReset(); changed = true; }
      if (FE.refsAt && (set.refsAt.grpo || 0) !== (FE.refsAt.grpo || 0) && FE.grpo.index) { feGrpoReset(); changed = true; }
      if (fbRefsChanged(set.refsAt, FE.refsAt)) changed = true;
      if (FE.refsAt && (set.refsAt.pnl_report || 0) !== (FE.refsAt.pnl_report || 0) && PR.doc && !PR.saving) { prLoadDoc(true); }
      FE.refsAt = set.refsAt;
    }
    if (set && Array.isArray(set.payroll) && JSON.stringify(set) !== JSON.stringify(FE.settings)) { FE.settings = set; changed = true; }
    if (changed) {
      FE.ver++;
      if (FE_PAGES.includes(S.page)) render();
    }
  } finally {
    feRefreshing = false;
  }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') feRefresh(); });

// Purchases and stock the pages read: typed entries plus Zoho bill lines.
// A typed purchase with the same supplier and invoice number as a Zoho bill
// is the same purchase, so only Zoho's copy counts (FE.dupTyped lists them).
let feMergedKey = '', feMerged = null;
FE.dupTyped = [];
function feProcDocs() {
  feLoadInv();
  // Tracker (GRPO) invoices Zoho does not have, as purchases by month.
  const gp = feGrpo();
  const key = FE.ver + '|' + Object.keys(FE.docs.proc).length + '|' + Object.keys(FE.zoho.proc).length + '|' + FE.inv.ver + '|' + FE.grpo.cacheKey;
  if (key === feMergedKey && feMerged) return feMerged;
  const norm = x => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const zohoKeys = new Set();
  const zrows = {};
  Object.entries(FE.zoho.proc).forEach(([m, d]) => {
    zrows[m] = [];
    Object.values((d && d.bills) || {}).forEach(b => {
      zohoKeys.add(norm(b.vendor) + '|' + norm(b.number));
      const k = gp.kitchens.get(String(b.id));
      FHEntries.zohoBillToPurchases(k ? Object.assign({}, b, { kitchen: k }) : b).forEach(r => zrows[m].push(r));
    });
  });
  // A tracker invoice counts only in a month whose Zoho bills are loaded
  // (the same months the page asked for).
  Object.keys(gp.purchases).forEach(m => { if (zrows[m]) gp.purchases[m].forEach(r => { zrows[m].push(r); zohoKeys.add(norm(r.supplier) + '|' + norm(r.invoiceNo)); }); });
  // Lump-sum "COGS" lines take their supplier's usual food category.
  const supCat = FHEntries.supplierCategories([].concat(...Object.values(zrows), ...Object.values(FE.docs.proc).map(d => (d && d.purchases) || [])));
  Object.keys(zrows).forEach(m => { zrows[m] = FHEntries.applySupplierCategory(zrows[m], supCat); });
  const out = {};
  FE.dupTyped = [];
  new Set(Object.keys(FE.docs.proc).concat(Object.keys(zrows))).forEach(m => {
    const d = FE.docs.proc[m] || {};
    const typed = (d.purchases || []).filter(p => {
      const dup = p.invoiceNo && zohoKeys.has(norm(p.supplier) + '|' + norm(p.invoiceNo));
      if (dup) FE.dupTyped.push(p);
      return !dup;
    });
    out[m] = { month: m, purchases: typed.concat(zrows[m] || []), stock: feStockWithInventory(m, d.stock || []) };
  });
  // Months with an uploaded inventory count but nothing else loaded.
  Object.keys(FE.inv.months).forEach(m => { if (!out[m]) out[m] = { month: m, purchases: [], stock: feStockWithInventory(m, []) }; });
  feMergedKey = key; feMerged = out;
  return out;
}
// Finance data for given months, for pages outside the finance group (the
// Executive Summary's Financial Snapshot): true when loaded; otherwise starts
// loading and redraws the page when it arrives.
// Only missing entry months are fetched, one request set at a time, and the
// redraw waits for the next tick. Zoho months load through feLoadZoho, which
// redraws by itself. (A first version re-requested while Zoho was still
// loading; the instantly-resolved request redrew and asked again in a
// microtask loop that froze the page.)
let feMonthsReq = null;
function feEnsureMonths(months) {
  feLoadSettings();
  const procMonths = uniq(months.concat(months.map(m => FHEntries.addMonths(m, -1))));
  feLoadZoho(procMonths);
  const needAcct = months.filter(m => !(m in FE.docs.acct)), needProc = procMonths.filter(m => !(m in FE.docs.proc));
  const zohoLoaded = procMonths.every(m => m in FE.zoho.proc);
  if (!needAcct.length && !needProc.length) return zohoLoaded;
  if (feMonthsReq || Date.now() - FE.failedAt < 30000) return false;
  feMonthsReq = Promise.all([feFetch('acct', needAcct), feFetch('proc', needProc)])
    .then(() => { feMonthsReq = null; if (S.page === 'exec' || S.page === 'pnlreport') setTimeout(render, 0); }, () => { feMonthsReq = null; });
  return false;
}
// Zoho transfers, with the bank settlements (Finance workbooks) and then the
// mailbox payment notices replacing them for each platform up to its last credit.
// Bank, portal and email payouts are company-wide credits; they are split
// per kitchen (FHEntries.splitPayouts: the platform's own split where it
// itemises one, else by expected payout) before receivables match them.
// Cached per data version, since the split reads every order.
const FE_PAYS = { key: '', rows: [] };
function feZohoPayouts() {
  const saved = k => (FB.docs[k] && FB.docs[k].savedAt) || 0;
  const key = [FE.ver, S.orders.length, FE.zoho.payouts ? FE.zoho.payouts.checkedAt || 1 : 0, saved('settlements'), saved('mail'), saved('portal')].join('|');
  if (FE_PAYS.key !== key) {
    const merged = FHBooks.mergePayouts(FE.zoho.payouts ? FHEntries.zohoPayoutRows(FE.zoho.payouts) : [], fbDoc('settlements'), fbDoc('mail'), fbDoc('portal'));
    FE_PAYS.rows = FHEntries.splitPayouts(merged, S.orders, dkey, feCostFor);
    FE_PAYS.key = key;
  }
  return FE_PAYS.rows;
}
// Platform cost per order for expected payouts: what the platform actually
// kept where a bank settlement covers the order (or its last runs' rate after
// the last one), else the contract. A settled run's expected payout then
// equals what the bank received.
// A month the platform's tax invoices cover uses its share of them.
// Expected payout cost per order. From an invoiced month only the per-order
// parts are spread over orders: registration, compensation and subscription
// are one-offs (their own lines in platformCosts); spread, they made a small
// month's expected payouts negative (Talabat Sep 2026: −4,288).
const feCostFor = o => FHPnlFigures.orderCost(o, pcCtx());
// Daily sales booked in Zoho as declared reconciliation lines; a typed line
// for the same day, branch and tender replaces Zoho's.
function feZohoRecon() {
  if (!FE.zoho.payouts) return [];
  const typed = new Set(Object.values(FE.docs.acct).flatMap(d => (d && d.recon) || []).map(r => `${r.date}|${r.location}|${r.tender}`));
  return FHEntries.zohoReconRows(FE.zoho.payouts).filter(r => !typed.has(`${r.date}|${r.location}|${r.tender}`));
}
function feRows(book, section, { from, to, loc } = {}) {
  const dk = FHEntries.SECTIONS[book][section].dateKey;
  const kitchen = loc == null ? S.f.location : loc;
  const out = [];
  const docs = book === 'proc' ? Object.values(feProcDocs()) : Object.values(FE.docs[book]).concat(section === 'payouts' ? [{ payouts: feZohoPayouts() }] : section === 'recon' ? [{ recon: feZohoRecon() }] : []);
  docs.forEach(d => ((d && d[section]) || []).forEach(r => {
    const day = String(r[dk] || '');
    if ((from && day < from) || (to && day > to)) return;
    if (r.location === 'Group') { if (kitchen !== 'All') return; } else if (!eq(r.location, kitchen)) return;
    out.push(r);
  }));
  return out;
}

// Food-cost target and monthly payroll (finance_settings.json via
// /api/entries?settings=1). The defaults (25%, AED 71,700 from Aug 2026)
// apply until the saved settings arrive, so figures never wait for them.
FE.settings = FHEntries.defaultSettings();
let feSettingsReq = null;
function feLoadSettings() {
  if (!feSettingsReq) {
    feSettingsReq = pinFetch('/api/entries?settings=1', { cache: 'no-store' }).then(r => r.json()).then(j => {
      if (j && Array.isArray(j.payroll)) {
        const changed = JSON.stringify(j) !== JSON.stringify(FE.settings);
        FE.settings = j;
        if (changed) FE.ver++; // payroll and budgets feed cached statements
        if (changed && FE_PAGES.includes(S.page)) render();
      }
    }).catch(() => { feSettingsReq = null; });
  }
  return feSettingsReq;
}
// A kitchen's share of a whole month's Net Sales (splits the payroll). A
// month with no sales splits evenly.
const feShareCache = new Map();
function feShareOf(month) {
  const key = month + '|' + S.orders.length;
  if (feShareCache.has(key)) return feShareCache.get(key);
  const out = FHPnlFigures.shareOf(S.orders, month, dkey, FHEntries.BRANCHES);
  feShareCache.set(key, out);
  return out;
}
const feSameSup = (a, b) => a === b || (FHEntries.supplierKey(a || '') && FHEntries.supplierKey(a || '') === FHEntries.supplierKey(b || ''));
const feLocs = kitchen => (kitchen === 'All' ? FHEntries.BRANCHES : FHEntries.BRANCHES.filter(k => eq(k, kitchen)));
// Payroll for the range (up to today: it accrues by day), per month and branch.
// Zoho expense accounts for the range and kitchen (FHEntries.zohoExpenseRows).
function feZohoExpenses(from, to, kitchen) {
  const z = S.zoho;
  if (!z || !z.trend) return [];
  // A month the HR salary sheet covers takes pay from it (fePayroll), not
  // from salary booked in Zoho, so that booking is left out here.
  const hr = (FE.settings && FE.settings.payrollActual) || {};
  return FHEntries.zohoExpenseRows(z.trend, from, to, feToday(), feLocs(kitchen)).filter(r => (r.location === 'Group' ? kitchen === 'All' : eq(r.location, kitchen)))
    .filter(r => !(r.category === 'Salaries & Staff' && hr[r.month] != null && isFinite(hr[r.month])));
}
function fePayroll(from, to, kitchen) {
  // Salary booked in Zoho, or typed, makes that month's payroll an actual.
  // (The HR salary sheet beats a Zoho booking: payrollCost, feZohoExpenses.)
  const zSalary = ((S.zoho && S.zoho.trend) || []).filter(t => t.accounts && (t.accounts.opex || []).concat(t.accounts.nonop || []).some(a => a.amount > 0 && FHEntries.zohoAccountCategory(a.name) === 'Salaries & Staff')).map(t => ({ category: 'Salaries & Staff', date: t.key + '-01', source: 'zoho' }));
  const allExp = Object.values(FE.docs.acct).flatMap(d => (d && d.expenses) || []).concat(zSalary);
  const end = to < feToday() ? to : feToday();
  return FHEntries.payrollCost(FE.settings, from, end, feShareOf, allExp, feLocs(kitchen));
}
// Gratuity and leave earned in the months of the range (through today), per
// kitchen from each person's location. Expensed as earned (hr.js provisionFor).
// Needs the HR roster: loaded once when the PIN is in memory.
function feProvisions(from, to, kitchen) {
  if (!HR.roster || !HR.roster.staff) {
    if (!FE.hrTried && hrAllowed() && !HR.loading) { FE.hrTried = true; hrLoad().then(() => { FE.ver++; render(); }); }
    return [];
  }
  const end = to < feToday() ? to : feToday();
  const locs = feLocs(kitchen), out = [];
  const next = k => { const [y, mo] = k.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; };
  for (let m = from.slice(0, 7); m <= end.slice(0, 7); m = next(m)) {
    const dim = FHEntries.daysInMonth(m);
    const a = from > m + '-01' ? from : m + '-01', b = end < `${m}-${String(dim).padStart(2, '0')}` ? end : `${m}-${String(dim).padStart(2, '0')}`;
    const days = periodDays(a, b);
    const byLoc = {};
    HR.roster.staff.forEach(p => {
      const loc = p.location === 'Motor City' || p.location === 'Jaddaf' ? p.location : 'Head office';
      if (loc === 'Head office' ? kitchen !== 'All' : !locs.includes(loc)) return;
      byLoc[loc] = (byLoc[loc] || 0) + FHHR.provisionFor(p, m);
    });
    Object.entries(byLoc).forEach(([loc, v]) => {
      const amount = Math.round(v * days / dim * 100) / 100;
      if (amount) out.push({ month: m, location: loc, amount, days, dim, share: 0, provision: true });
    });
  }
  return out;
}
// Cost of goods with the food-cost target as the estimate for branch-months
// that have nothing entered.
// flt narrows to a category, supplier or item (a selection): then only those
// purchases count, stock counts only for a category, and nothing is estimated.
function feCogs(from, to, kitchen, flt) {
  const net = {};
  S.orders.forEach(o => {
    if (o.cancelled || !eq(o.location, kitchen)) return;
    const d = dkey(o.receivedAt);
    if (d < from || d > to) return;
    const k = o.location + '|' + d.slice(0, 7);
    net[k] = (net[k] || 0) + o.netSales;
  });
  // Whole-month Net Sales per branch, for sharing a month's cost of goods
  // across part-month ranges (FHEntries.cogs).
  const whole = {};
  const months = new Set(FHEntries.monthsBetween(from.slice(0, 7), to.slice(0, 7)));
  S.orders.forEach(o => {
    if (o.cancelled || !eq(o.location, kitchen)) return;
    const m = dkey(o.receivedAt).slice(0, 7);
    if (!months.has(m)) return;
    const k = o.location + '|' + m;
    whole[k] = (whole[k] || 0) + o.netSales;
  });
  let docs = feProcDocs(), rate = FE.settings.foodCostTarget;
  if (flt && (flt.category || flt.supplier || flt.item)) {
    const keep = p => (!flt.category || p.category === flt.category) && (!flt.supplier || feSameSup(p.supplier, flt.supplier)) && (!flt.item || p.item === flt.item);
    docs = Object.fromEntries(Object.entries(docs).map(([m, d]) => [m, d && { purchases: (d.purchases || []).filter(keep), stock: flt.supplier || flt.item ? [] : (d.stock || []).filter(x => x.category === flt.category) }]));
    rate = 0;
  }
  return FHEntries.cogs(docs, from, to, kitchen, { estimateRate: rate, netByLocMonth: net, netWholeLocMonth: whole });
}
// Percentages on a kitchen with under AED 1,000 of Net Sales are not shown
// in split lines or the kitchen table (e.g. Jaddaf at 4252.9% expenses).
const FE_MIN_NET = 1000;

// Figures for Accounts & Sales. By default they follow the page's selection
// (FE.sel.acctsales): a day narrows everything to that day; a tender narrows
// orders, reconciliation and receivables (expenses and profit cannot be split
// by tender, so they are left out: f.byTender); a category narrows expenses.
// { sel: false } gives the whole range (charts and tables use that).
function acctFigures(loc, opts) {
  const kitchen = loc == null ? S.f.location : loc;
  const sel = opts && opts.sel === false ? {} : FE.sel.acctsales;
  let [from, to] = opts && opts.from ? [opts.from, opts.to] : feRange();
  if (sel.day) from = to = sel.day;
  const O = S.orders.filter(o => { const d = dkey(o.receivedAt); return d >= from && d <= to && eq(o.location, kitchen) && (!sel.tender || FHEntries.tenderOf(o) === sel.tender); });
  const live = O.filter(o => !o.cancelled);
  const net = sum(live, o => o.netSales);
  // Everything the aggregator contracts charge (platformCosts); a tender
  // selection keeps only that channel's fixed fee.
  const platform = platformCosts(O, from, to, { locs: feLocs(kitchen), channels: sel.tender ? [sel.tender] : null, brand: 'All' });
  const commission = platform.total;
  const reconRows = feRows('acct', 'recon', { from, to, loc: kitchen }).filter(r => !sel.tender || r.tender === sel.tender);
  const floatRows = sel.tender ? [] : feRows('acct', 'float', { from, to, loc: kitchen });
  const recon = FHEntries.reconcile(reconRows, O, dkey, floatRows);
  const typedExp = feRows('acct', 'expenses', { from, to, loc: kitchen }).filter(r => !sel.category || r.category === sel.category);
  // Zoho P&L expense accounts, spread by days (Group rows only under All).
  const zohoExp = feZohoExpenses(from, to, kitchen).filter(r => !sel.category || r.category === sel.category);
  const exp = typedExp.concat(zohoExp);
  const payroll = !sel.category || sel.category === 'Salaries & Staff' ? fePayroll(from, to, kitchen).concat(feProvisions(from, to, kitchen)) : [];
  const payrollTotal = sum(payroll, r => r.amount);
  const enteredExp = sum(typedExp, r => r.amount || 0);
  const zohoExpTotal = sum(zohoExp, r => r.amount || 0);
  const expTotal = enteredExp + zohoExpTotal + payrollTotal;
  const provisionTotal = sum(payroll.filter(r => r.provision), r => r.amount);
  const byCat = {};
  exp.forEach(r => { byCat[r.category] = (byCat[r.category] || 0) + (r.amount || 0); });
  if (payrollTotal) byCat['Salaries & Staff'] = (byCat['Salaries & Staff'] || 0) + payrollTotal;
  const pays = feRows('acct', 'payouts', { loc: kitchen }).filter(p => p.location !== 'Group' && (!sel.tender || p.channel === sel.tender));
  // Whole history for the kitchen: a payout crossing the range edge is split
  // by its sales on each side (FHEntries.receivables).
  const kitchenOrders = S.orders.filter(o => eq(o.location, kitchen) && (!sel.tender || o.channel === sel.tender));
  const recv = FHEntries.receivables(kitchenOrders, pays, dkey, feCostFor, from, to, feToday(), FHCommission.payoutDue);
  // Days Sales Outstanding is measured against a fixed trailing window of
  // expected payouts, not the date filter, so a short range cannot cap it.
  const trailFrom = dkey(Date.now() - (DSO_WINDOW_DAYS - 1) * 86400000);
  const recvTrail = FHEntries.receivables(kitchenOrders, pays, dkey, feCostFor, trailFrom, feToday(), feToday(), FHCommission.payoutDue);
  // Unpaid balance as of today over the whole history, also not the date filter.
  const firstSale = kitchenOrders.reduce((m, o) => { const d = dkey(o.receivedAt); return !m || d < m ? d : m; }, '') || feToday();
  const recvAll = FHEntries.receivables(kitchenOrders, pays, dkey, feCostFor, firstSale, feToday(), feToday(), FHCommission.payoutDue);
  const cg = feCogs(from, to, kitchen);
  const traded = new Set(live.map(o => dkey(o.receivedAt) + '|' + o.location));
  const branchDays = traded.size;
  // Declared branch-days that traded (a declaration for a closed day does not count).
  recon.daysReconciled = new Set(recon.lines.filter(l => !l.undeclared).map(l => l.date + '|' + l.location).filter(k => traded.has(k))).size;
  const goods = cg.foodCogs + cg.packaging;
  // Profit needs every cost: not shown for one tender or one expense category.
  const partial = !!(sel.tender || sel.category);
  const estExp = sum(zohoExp.filter(r => r.estimated), r => r.amount || 0);
  return { from, to, sel, net, commission, platform, reconRows, floatRows, recon, exp, typedExp, zohoExp, zohoExpTotal, estExp, payroll, payrollTotal, provisionTotal, enteredExp, expTotal, byCat, pays, recv, recvTrail, recvAll, cg, goods, branchDays, partial, byTender: !!sel.tender, opProfit: partial ? null : net - commission - goods - expTotal, orders: O };
}

// Figures for Procurement & Sales, following the page's selection
// (FE.sel.procsales: a day, category, supplier or item); { sel: false } gives
// the whole range for the charts and tables.
function procFigures(loc, opts) {
  const kitchen = loc == null ? S.f.location : loc;
  // opts.sel: false = whole range, an object = that selection, else the page's.
  const sel = opts && opts.sel === false ? {} : opts && opts.sel && typeof opts.sel === 'object' ? opts.sel : FE.sel.procsales;
  let [from, to] = (opts && opts.range) || feRange();
  if (sel.day) from = to = sel.day;
  const live = S.orders.filter(o => { const d = dkey(o.receivedAt); return !o.cancelled && d >= from && d <= to && eq(o.location, kitchen); });
  const net = sum(live, o => o.netSales);
  const narrowed = !!(sel.category || sel.supplier || sel.item);
  const cg = feCogs(from, to, kitchen, narrowed ? sel : null);
  const days = feDayCount(from, to);
  // One supplier however Zoho spells it (supplierKey); shown under its
  // most-used spelling.
  const supp = new Map();
  cg.purchases.forEach(p => {
    const key = FHEntries.supplierKey(p.supplier || '') || String(p.supplier || '');
    const x = supp.get(key) || { v: 0, names: {} };
    const lt = cg.lineTotal(p);
    x.v += lt; x.names[p.supplier] = (x.names[p.supplier] || 0) + lt;
    supp.set(key, x);
  });
  const suppliers = [...supp.values()].map(x => ({ k: Object.entries(x.names).sort((a, b) => b[1] - a[1])[0][0], v: x.v })).sort((a, b) => b.v - a.v);
  const allP = feRows('proc', 'purchases', { loc: kitchen }).filter(p => (!sel.category || p.category === sel.category) && (!sel.supplier || feSameSup(p.supplier, sel.supplier)) && (!sel.item || p.item === sel.item));
  const prices = FHEntries.priceChanges(allP, from, to);
  // Over +100% is almost always a different pack size under the same name,
  // not a price rise: listed with "check pack size", not counted.
  const rises = prices.filter(p => p.change > FHEntries.PRICE_RISE && p.change <= 1);
  const perDay = cg.foodCogs / days;
  const target = FE.settings.foodCostTarget;
  const foodPct = net && cg.foodCogs ? cg.foodCogs / net : null;
  // Gross and Net Sales of the same kitchen and dates (FHEntries.salesByBranch: the
  // definitions of the Order Details tiles). Branch 'All' is the total of both kitchens.
  const sales = FHEntries.salesByBranch(S.orders, o => dkey(o.receivedAt), from, to, FHEntries.BRANCHES);
  const sold = kitchen === 'All' || !kitchen ? sales.total : (sales.byBranch[kitchen] || { gross: 0, discount: 0, net: 0, orders: 0 });
  return {
    from, to, sel, narrowed, net, gross: sold.gross, discount: sold.discount, orders: live.length, cg, days, suppliers, prices, rises, target,
    foodPct, packPct: net ? cg.packaging / net : null, purchPct: net ? cg.total / net : null, grossPct: sold.gross && !narrowed ? cg.total / (sold.gross / 1.05) : null, // purchases are ex-VAT, so gross is taken ex-VAT too (÷ 1.05)
    // Only an estimate (equals the target by construction), or one category,
    // supplier or item (the target is for all food): no comparison.
    vsTarget: foodPct == null || cg.basis === 'estimate' || narrowed ? null : foodPct - target, gapAed: foodPct == null ? null : cg.foodCogs - target * net,
    perOrder: live.length ? cg.total / live.length : null,
    // Against the cost of goods of the kitchens the count covers only.
    daysOnHand: (() => { if (cg.closing == null) return null; const pd = (cg.foodCogsOf ? cg.foodCogsOf(cg.closingLocs) : cg.foodCogs) / days; return pd > 0 ? cg.closing / pd : null; })()
  };
}
// Food cost against target: green at or under, amber up to 2 points over, red beyond.
const feTargetKind = d => (d == null ? null : d <= 0 ? 'ok' : d <= 0.02 ? 'warn' : 'bad');
// Food cost against target in plain words (the user found "17.9 pts under"
// unclear, 5 Dec 2026): "Below target" with "7.1% vs 25%" under it. No
// "pts" and no minus sign (under target is good; a minus would show red).
const feVsWord = d => { const r = Math.round(d * 1000) / 10; return r === 0 ? 'On target' : r > 0 ? 'Above target' : 'Below target'; };
const feVsTarget = (actual, target) => `${feVsWord(actual - target)}<div class="kv-sub">${pc(actual, 1)} vs ${pc(target, 0)} target</div>`;
// Kitchen split line: "1.0% vs 25%".
const fePts = d => { const t = FE.settings.foodCostTarget; return `${pc(t + d, 1)} vs ${pc(t, 0)}`; };

KITCHEN_CALC.acctsales = loc => {
  const f = acctFigures(loc);
  const pct = v => (f.net >= FE_MIN_NET ? v : null);
  return {
    'Recon Variance': { v: f.recon.lines.length ? f.recon.variance : null, f: money, add: true },
    'Cash Short/Excess': { v: f.recon.cashVariance, f: money, add: true },
    'Expense % of Net Sales': { v: f.byTender ? null : pct(f.net && f.expTotal ? f.expTotal / f.net : null), f: x => pc(x, 1) },
    'Total Expenses': { v: f.byTender ? null : f.expTotal, f: money, add: true },
    'Payroll': { v: f.byTender ? null : (f.payrollTotal - f.provisionTotal) || null, f: money, add: true },
    'Staff Provisions': { v: f.byTender ? null : f.provisionTotal || null, f: money, add: true },
    'Aggregator Outstanding': { v: f.recv.expected ? f.recv.outstanding : null, f: money, add: true },
    'Next Aggregator Payout': { v: f.recv.nextDue ? f.recv.nextDue.amount : null, f: money },
    'Collection %': { v: f.recv.collection, f: x => pc(x, 1) },
    'Operating Profit': { v: f.opProfit, f: money, add: true },
    'Net Sales': { v: f.net, f: money, add: true }
  };
};
KITCHEN_CALC.procsales = loc => {
  const f = procFigures(loc);
  const has = f.cg.foodCogs > 0 || f.cg.purchases.length > 0;
  const pct = v => (has && f.net >= FE_MIN_NET ? v : null);
  return {
    'Actual Food Cost %': { v: pct(f.foodPct), f: x => pc(x, 1) },
    'Food Cost vs Target': { v: pct(f.vsTarget), f: fePts },
    'COGS': { v: has ? f.cg.foodCogs : null, f: money, add: true },
    'Packaging %': { v: pct(f.packPct), f: x => pc(x, 1) },
    'Purchases % of Sales': { v: pct(f.purchPct), f: x => pc(x, 1) },
    'Total Purchases': { v: f.cg.total, f: money, add: true },
    'Purchases / Order': { v: has && f.orders ? f.perOrder : null, f: x => x.toFixed(2) },
    'Closing Stock': { v: f.cg.closing, f: money, add: true },
    'Net Sales': { v: f.net, f: money, add: true },
    ...(() => {
      // 'All' is both kitchens (as a one-item list it matched no bill, so the
      // kitchen table's total read 0).
      const ks = loc === 'All' ? FHEntries.BRANCHES : [loc];
      const pay = fePayables(ks), pcx = fePriceCheck(ks);
      return {
        'Supplier Payables': { v: pay ? pay.open : null, f: money, add: true },
        'Overdue to Suppliers': { v: pay ? pay.overdue : null, f: money, add: true },
        'Paid Above Approved Price': { v: pcx ? pcx.above : null, f: money, add: true },
        'Off-list Supplier Buys': { v: pcx ? pcx.offList : null, f: money, add: true }
      };
    })()
  };
};

function feStatus(page, books, ready) {
  const el = $('#fe-status-' + page);
  if (!el) return;
  const [from, to] = feRange();
  const rows = books.reduce((n, b) => n + Object.keys(FHEntries.SECTIONS[b]).reduce((m, s) => m + feRows(b, s, { from, to, loc: 'All' }).length, 0), 0);
  const msg = FE.error && !ready ? `<span class="fe-err">Entries could not be loaded: ${esc(FE.error)}. Retrying shortly.</span>`
    : !ready ? 'Loading saved entries…'
    : `${cnt(rows)} entr${rows === 1 ? 'y' : 'ies'}, ${shortDay(from)} – ${shortDay(to)}`;
  el.title = 'Includes Zoho Books bills, expense accounts and payouts. Only the date and Branch filters apply. Click a chart, a table row or a tile to look closer.';
  // Zoho's aggregator accounts may not be booked up to date.
  const act = FE.zoho.payouts && FE.zoho.payouts.lastActivity;
  const lastPay = act && Object.values(act).sort().pop();
  const lastRecon = FHEntries.zohoReconLastDay(FE.zoho.payouts);
  const payFull = page === 'acctsales' && lastPay && lastPay < to ? `Zoho's bookkeeping stops on ${shortDay(lastPay)}: daily sales (the declared side of reconciliation${lastRecon ? `, booked up to ${shortDay(lastRecon)}` : ''}) and aggregator payouts after that are not in Zoho, so later days show as not reconciled, and aggregator sales after each channel's last booked payout are "not tracked" (left out of Outstanding, Overdue and Collection). Regular monthly costs Zoho has not booked (rent, depreciation, insurance, licences, software, utilities) are estimated from their last bookings (median of the last 3) and marked "est.". Type the missing days under Entries → Reconciliation or Aggregator payouts, or book them in Zoho.` : '';
  const payNote = payFull ? ` <span class="fe-warn" title="${esc(payFull)}">Zoho's books stop on ${shortDay(lastPay)}; later days are not reconciled. Hover for detail.</span>` : '';
  const st = FE.zoho.state;
  const billNote = PROC_PAGES.includes(page) && st && st.pending ? ` <span class="fe-warn">Reading Zoho bills: ${cnt(st.total - st.pending)} of ${cnt(st.total)} so far (newest first); older months fill in over the next syncs.</span>` : '';
  const nk = PROC_PAGES.includes(page) && S.zoho ? FHEntries.zohoNoKitchen(S.zoho.bills) : { count: 0 };
  const nkNote = nk.count ? ` <span class="fe-warn" title="${esc(nk.locations.join(', '))}">${cnt(nk.count)} Zoho bill${nk.count === 1 ? '' : 's'} (AED ${feAmt(nk.amount)}) name no kitchen in their location and count as Motor City; set "- MC" or "- J" in Zoho.</span>` : '';
  // Bills awaiting approval in Zoho are left out of purchases and payables.
  const pend = PROC_PAGES.includes(page) && S.zoho ? FHEntries.zohoPendingBills(feBillsK(), from, to, FHEntries.BRANCHES.filter(k => eq(k, S.f.location))) : { count: 0 };
  const pendNote = pend.count ? ` <span class="fe-warn">${cnt(pend.count)} Zoho bill${pend.count === 1 ? '' : 's'} pending approval (AED ${feAmt(pend.amount)} incl. VAT) ${pend.count === 1 ? 'is' : 'are'} counted as purchases and payables (the goods are received) but not as overdue until approved in Zoho.</span>` : '';
  el.innerHTML = msg + (ready ? payNote + billNote + nkNote + pendNote : '');
}
const feScroll = id => () => { const el = document.getElementById(id); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); };

// ---------- click-to-select ----------
// Clicking a chart bar or slice, or a summary-table row, selects that value
// (a day, tender, category, supplier, item). The entry tables below narrow
// to it, the charts dim everything else, and a chip bar shows what is
// selected with a ✕ to clear it. Tiles keep showing the whole range, like
// the date filter says. Selections are per page and kept until cleared.
FE.sel = { acctsales: {}, procsales: {} };
const FE_SEL_LABEL = { day: 'Day', tender: 'Tender', category: 'Category', supplier: 'Supplier', item: 'Item' };
function feSelect(page, key, val) {
  const s = FE.sel[page];
  if (val == null || s[key] === val) delete s[key]; else s[key] = val;
  const tab = FE_SEL_TAB[page] && FE_SEL_TAB[page][key];
  if (tab && s[key] != null) FE.tab[page === 'acctsales' ? 'acct' : 'proc'] = tab;
  render();
}
function feChips(page) {
  const el = $('#fe-sel-' + page);
  if (!el) return;
  const s = FE.sel[page];
  const keys = Object.keys(s);
  el.hidden = !keys.length;
  el.innerHTML = keys.length ? `<span class="fe-sel-h">Showing only:</span>${keys.map(k => `<button type="button" class="fe-chip" data-k="${k}" title="Clear this selection">${esc(FE_SEL_LABEL[k] || k)}: <b>${esc(k === 'day' ? shortDay(s[k]) : s[k])}</b> <span aria-hidden="true">✕</span></button>`).join('')}<button type="button" class="fe-chip ghost" data-k="*">Clear all</button>` : '';
  $$('.fe-chip', el).forEach(b => { b.onclick = () => { if (b.dataset.k === '*') FE.sel[page] = {}; else delete FE.sel[page][b.dataset.k]; render(); }; });
}
// Make a chart select on click; keys[i] is the value of point i.
function feClickChart(id, keys, page, selKey) {
  const ch = charts[id];
  if (!ch) return;
  const cur = FE.sel[page][selKey];
  // Redraw after Chart.js has finished handling the click: render() destroys
  // this chart, and doing it inside the handler threw inside Chart.js.
  ch.options.onClick = (e, els) => { if (els.length) { const k = keys[els[0].index]; setTimeout(() => feSelect(page, selKey, k), 0); } };
  ch.options.onHover = (e, els) => { const t = e.native && e.native.target; if (t) t.style.cursor = els.length ? 'pointer' : 'default'; };
  if (cur != null) {
    ch.data.datasets.forEach(ds => {
      if (ds.type === 'line') return;
      const base = Array.isArray(ds.backgroundColor) ? ds.backgroundColor : keys.map(() => ds.backgroundColor);
      ds.backgroundColor = base.map((c, i) => (keys[i] === cur ? c : '#e3e3e3'));
    });
  }
  ch.update('none');
}
// Drill-down tables in the shared KPI modal.
function feTable(head, rows, { total, onRow } = {}) {
  const th = head.map(h => `<th${h.num ? ' class="num"' : ''}>${esc(h.label)}</th>`).join('');
  const td = (h, r) => `<td${h.num ? ' class="num"' : ''}>${h.html ? h.html(r) : esc(h.val(r) == null ? '' : h.val(r))}</td>`;
  return `<table class="fe-table fe-drill"><thead><tr>${th}</tr></thead><tbody>${
    rows.length ? rows.map((r, i) => `<tr data-i="${i}"${onRow ? ' class="fe-click"' : ''}>${head.map(h => td(h, r)).join('')}</tr>`).join('') : `<tr><td colspan="${head.length}" class="fe-empty">Nothing to show.</td></tr>`
  }${total ? `<tr class="fe-total">${head.map(h => td(h, total)).join('')}</tr>` : ''}</tbody></table>`;
}
function feModal(title, subtitle, html, onRow, rows) {
  openKpiModal(title, subtitle);
  const body = $('#kpiModalBody');
  body.innerHTML = html;
  if (onRow) $$('tr.fe-click', body).forEach(tr => { tr.onclick = () => onRow(rows[+tr.dataset.i]); });
}
const feVar = v => `<span class="${v < -0.5 ? 'fe-bad' : v > 0.5 ? 'fe-warn' : 'fe-ok'}">${(v > 0 ? '+' : '') + feAmt(v)}</span>`;

// Orders behind one system figure (day, branch, tender).
function feDrillOrders(date, location, tender) {
  const O = S.orders.filter(o => !o.cancelled && dkey(o.receivedAt) === date && o.location === location && FHEntries.tenderOf(o) === tender)
    .sort((a, b) => a.receivedAt - b.receivedAt);
  const tot = { t: 'Total', paid: sum(O, FHEntries.paidOf), receiptTotal: sum(O, o => o.receiptTotal), discount: sum(O, o => o.discount) };
  feModal(`${tender} orders · ${location} · ${shortDay(date)}`, `${O.length} orders make up the system figure (customer-paid = receipt − discount, VAT-inclusive; cancelled orders excluded).`,
    feTable([
      { label: 'Time', val: o => o.t || fmtDubaiTs(o.receivedAt).slice(11, 16) },
      { label: 'Order', val: o => o.id || '' },
      { label: 'Brand', val: o => o.brand || '' },
      { label: 'Channel', val: o => o.channel || '' },
      { label: 'Payment', val: o => o.payment || '' },
      { label: 'Receipt', num: true, val: o => feAmt(o.receiptTotal) },
      { label: 'Discount', num: true, val: o => feAmt(o.discount) },
      { label: 'Paid', num: true, val: o => feAmt(o.paid != null ? o.paid : FHEntries.paidOf(o)) }
    ], O, { total: tot }));
}
function feDrillRecon(lines, title, subtitle) {
  const rows = lines.slice().sort((a, b) => Math.abs(b.variance) - Math.abs(a.variance) || a.date.localeCompare(b.date));
  feModal(title, subtitle + ' Click a line to see its orders.', feTable([
    { label: 'Date', val: l => l.date }, { label: 'Branch', val: l => l.location }, { label: 'Tender', val: l => l.tender },
    { label: 'Declared', num: true, val: l => feAmt(l.declared) }, { label: 'System', num: true, val: l => feAmt(l.system) }, { label: 'Status', val: l => l.status || '' },
    { label: 'Variance', num: true, html: l => (l.t ? `<b>${feVar(l.variance)}</b>` : feVar(l.variance)) }, { label: 'Note', val: l => (l.notes || []).join('; ') }
  ], rows, { total: { t: 1, date: 'Total', location: '', tender: '', declared: sum(rows, l => l.declared), system: sum(rows, l => l.system), variance: sum(rows, l => l.variance) }, onRow: l => feDrillOrders(l.date, l.location, l.tender) }), null);
  $$('#kpiModalBody tr.fe-click').forEach(tr => { tr.onclick = () => { const l = rows[+tr.dataset.i]; feDrillOrders(l.date, l.location, l.tender); }; });
}
// Till counts: expected till (opening float + cash sales) against the count.
function feDrillTills(tills) {
  const rows = tills.filter(t => t.variance != null).sort((a, b) => Math.abs(b.variance) - Math.abs(a.variance) || a.date.localeCompare(b.date));
  feModal('Till count', 'Counted till against opening float + cash sales. Positive = over, negative = short.', feTable([
    { label: 'Date', val: t => t.date }, { label: 'Branch', val: t => t.location }, { label: 'Opening float', num: true, val: t => feAmt(t.opening) },
    { label: 'Cash sales', num: true, val: t => feAmt(t.cashSales) }, { label: 'Expected', num: true, val: t => feAmt(t.expected) },
    { label: 'Counted', num: true, val: t => feAmt(t.closing) }, { label: 'Variance', num: true, html: t => feVar(t.variance) }, { label: 'Status', val: t => t.status }
  ], rows, { total: { t: 1, date: 'Total', location: '', opening: '', cashSales: '', expected: '', closing: '', variance: sum(rows, t => t.variance), status: '' } }));
}
// Orders cancelled after payment (own channels): check each for a refund.
function feRenderRefunds(list, total) {
  const el = $('#fe-refunds');
  if (!el) return;
  if (!list.length) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.innerHTML = `<div class="fe-refunds-head"><b>Cancelled after payment</b> <span class="muted">${list.reduce((s, c) => s + c.n, 0)} orders, ${money(total)} paid on orders now cancelled. Check each one was refunded.</span></div>`
    + `<div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Date</th><th scope="col">Branch</th><th scope="col">Tender</th><th scope="col" class="num">Orders</th><th scope="col" class="num">Paid (AED)</th></tr></thead><tbody>`
    + list.map(c => `<tr><td>${esc(shortDay(c.date))}</td><td>${esc(c.location)}</td><td>${esc(c.tender)}</td><td class="num">${c.n}</td><td class="num">${feAmt(c.amount)}</td></tr>`).join('')
    + `</tbody></table></div>`;
}
function feDrillUnreconciled(f) {
  const done = new Set(f.recon.lines.filter(l => !l.undeclared).map(l => l.date + '|' + l.location));
  const by = new Map();
  f.orders.filter(o => !o.cancelled).forEach(o => {
    const k = dkey(o.receivedAt) + '|' + o.location;
    if (done.has(k)) return;
    const g = by.get(k) || { date: dkey(o.receivedAt), location: o.location, orders: 0, paid: 0 };
    g.orders++; g.paid += FHEntries.paidOf(o); by.set(k, g);
  });
  const rows = [...by.values()].sort((a, b) => a.date.localeCompare(b.date));
  feModal('Branch-days not reconciled', `${rows.length} branch-day${rows.length === 1 ? '' : 's'} traded with nothing declared. Click one to declare it.`, feTable([
    { label: 'Date', val: r => r.date }, { label: 'Branch', val: r => r.location }, { label: 'Orders', num: true, val: r => r.orders }, { label: 'Customer-paid', num: true, val: r => feAmt(r.paid) }
  ], rows), r => feOpenForm('acct', 'recon', null, { date: r.date, location: r.location }), rows);
}
// One row per aggregator, branch and contract payout period
// (FHCommission.payoutDue), with its status. onlyOverdue: recorded periods
// more than PAYOUT_GRACE_DAYS past their due date that no payout covers.
// Bank settlements (Finance workbooks), Motor City: each EIB credit with the
// period it paid, the workbook's expected net against what arrived, the
// accrued period still to be paid, and cancellation claims to raise. Runs
// whose period touches the date range; Branch = Jaddaf alone hides it.
function feRenderSettlements(f) {
  const panel = $('#fe-settle-panel'), el = $('#fe-settle');
  if (!panel || !el) return;
  const st = fbDoc('settlements');
  const locs = feKitchens();
  panel.hidden = !st || !locs.includes(FHBooks.SETTLED_LOCATION);
  if (panel.hidden) return;
  const sel = FE.sel.acctsales || {};
  const d = x => (x ? shortDay(x) : '–');
  const rows = [];
  FHBooks.PLATFORMS.forEach(p => {
    const ch = FHBooks.CHANNEL[p];
    if (sel.tender && sel.tender !== ch) return;
    FHBooks.runsOf(st, p).filter(r => r.to >= f.from && r.from <= f.to).forEach(r => rows.push({ p, ch, r }));
  });
  rows.sort((a, b) => a.r.from.localeCompare(b.r.from) || a.p.localeCompare(b.p));
  const flag = (exp, rec) => {
    if (!exp) return '';
    const g = (rec - exp) / exp;
    return Math.abs(g) <= 0.05 ? '<span class="fe-badge ok">within 5%</span>' : `<span class="fe-badge ${g < 0 ? 'bad' : 'blue'}">${g > 0 ? '+' : ''}${pc(g, 1)}</span>`;
  };
  const T = k => sum(rows, x => x.r[k]);
  const accr = FHBooks.PLATFORMS.filter(p => !sel.tender || sel.tender === FHBooks.CHANNEL[p]).map(p => ({ p, a: st.platforms[p] && st.platforms[p].accrued })).filter(x => x.a && x.a.sales);
  // One row per credit: the contract's expected figure against what the bank
  // received. A credit can pay more than one period (the workbook notes Talabat's
  // 10-26 Nov credit); it counts as the payout for its own period in the receivables.
  const dash = '–';
  const lastSettled = Object.values(FHBooks.coveredTo(st)).sort().slice(-1)[0];
  el.innerHTML = `<thead><tr><th scope="col">Platform</th><th scope="col">Period</th><th scope="col">Paid on</th><th scope="col" class="num">Orders</th><th scope="col" class="num" title="Receipt less discount, incl. VAT, for the period's orders">Sales</th><th scope="col" class="num" title="What the contract says should be paid">Expected</th><th scope="col" class="num">Received</th><th scope="col" class="num">Difference</th></tr></thead><tbody>${
    rows.length ? rows.map(({ p, r }) => `<tr><td><b>${esc(p)}</b></td><td>${esc(r.label)}</td><td>${d(r.credit)}</td><td class="num">${cnt(r.orders)}</td><td class="num">${feAmt(r.sales)}</td><td class="num">${feAmt(r.expected)}</td><td class="num">${feAmt(r.received)}</td><td class="num">${feVar(r.received - r.expected)} ${flag(r.expected, r.received)}</td></tr>`).join('')
      + `<tr class="fe-total"><td>Total</td><td></td><td></td><td class="num">${cnt(T('orders'))}</td><td class="num">${feAmt(T('sales'))}</td><td class="num">${feAmt(T('expected'))}</td><td class="num">${feAmt(T('received'))}</td><td class="num">${feVar(T('received') - T('expected'))}</td></tr>`
      : `<tr><td colspan="8" class="fe-empty">No bank settlement covers these dates. The latest is settled to ${lastSettled ? `${shortDay(lastSettled)} ${lastSettled.slice(0, 4)}` : dash}.</td></tr>`
  }</tbody>`;
  const aw = $('#fe-accrued-wrap'), at = $('#fe-accrued');
  if (aw) aw.hidden = !accr.length;
  if (at) at.innerHTML = accr.length ? `<thead><tr><th scope="col">Platform</th><th scope="col">Period</th><th scope="col" class="num">Sales</th><th scope="col" class="num">Expected</th><th scope="col">Due</th></tr></thead><tbody>${
    accr.map(x => `<tr><td><b>${esc(x.p)}</b></td><td>${d(x.a.from)} – ${d(x.a.to)}</td><td class="num">${feAmt(x.a.sales)}</td><td class="num">${feAmt(x.a.expected)}</td><td>${x.a.due ? d(x.a.due) : dash}</td></tr>`).join('')
  }</tbody>` : '';
  const sn = $('#fe-settle-note');
  if (sn) sn.hidden = !rows.length && !accr.length;
  const cl = $('#fe-claims');
  const cn = st.cancels || {};
  const claims = (cn.claims || []).filter(c => c.claim > 0 && (!sel.tender || sel.tender === FHBooks.CHANNEL[c.platform]));
  if (cl) cl.innerHTML = claims.length ? `<div class="fe-claims"><b>Claims to raise</b> <span class="muted small">(commission and fees charged on cancelled orders, listed in the workbook as owed back)</span>: ${cn.claimTotal != null && !sel.tender ? `${feAmt(cn.claimTotal)} in all; ` : ''}${feAmt(sum(claims, c => c.claim))} itemised on ${cnt(claims.length)} order${claims.length === 1 ? '' : 's'}${cn.claimTotal != null && !sel.tender && cn.claimTotal - sum(claims, c => c.claim) > 0.5 ? ', the rest on later register lines in the workbook' : ''}
    <table class="fe-table"><thead><tr><th scope="col">Platform</th><th scope="col">Brand</th><th scope="col">Order</th><th scope="col">Date</th><th scope="col">Type</th><th scope="col">Cancelled by</th><th scope="col" class="num">Order value</th><th scope="col" class="num">Claim</th><th scope="col">Status</th></tr></thead><tbody>${claims.map(c => `<tr><td>${esc(c.platform)}</td><td>${esc(c.brand)}</td><td>${esc(c.order)}</td><td>${d(c.date)}</td><td>${esc(c.type)}</td><td>${esc(c.fault)}</td><td class="num">${feAmt(c.value)}</td><td class="num">${feAmt(c.claim)}</td><td class="small">${esc(c.status)}</td></tr>`).join('')}</tbody></table></div>` : '';
}
// The channel picked in Aggregator Receivables: its payouts received (Payouts
// tab) and its orders with the payout each is expected to bring (Orders tab),
// for the page's date range and branch. Totals match the table above it.
const FE_SRC_LABEL = { bank: 'Bank settlement', portal: 'Partner portal', email: 'Email', zoho: 'Zoho', typed: 'Typed' };
function feChannelTx(f, ch, expectedFor, periods, c) {
  const host = $('#fe-chan-tx');
  if (!host) return;
  if (!ch) { host.style.display = 'none'; host.innerHTML = ''; return; }
  host.style.display = '';
  const tab = FE.chanTab === 'orders' ? 'orders' : 'payouts';
  const tabs = [['payouts', 'Payouts received'], ['orders', 'Orders & expected payouts']]
    .map(([k, l]) => `<button type="button" class="fe-subtab${tab === k ? ' on' : ''}" role="tab" aria-selected="${tab === k}" data-t="${k}">${esc(l)}</button>`).join('');
  let body, foot = '', csv = null;
  if (tab === 'payouts') {
    const P = f.pays.filter(p => p.periodTo >= f.from && p.periodTo <= f.to)
      .sort((a, b) => String(b.receivedOn || b.periodTo).localeCompare(String(a.receivedOn || a.periodTo)));
    const statusOf = p => { const q = periods.find(x => x.channel === ch && x.location === p.location && x.from === p.periodFrom && x.to === p.periodTo); return q ? q.status : ''; };
    body = feTable([
      { label: 'Paid on', val: p => shortDay(p.receivedOn || p.periodTo) },
      { label: 'Period', val: p => `${shortDay(p.periodFrom)} – ${shortDay(p.periodTo)}` },
      { label: 'Branch', val: p => p.location },
      { label: 'Source', val: p => FE_SRC_LABEL[p.source] || 'Typed' },
      { label: 'Expected for period', num: true, val: p => feAmt(expectedFor(p)) },
      { label: 'Received', num: true, val: p => feAmt(p.received || 0) },
      { label: 'Difference', num: true, html: p => feVar(expectedFor(p) - (p.received || 0)) },
      { label: 'Status', val: statusOf }
    ], P);
    const rec = sum(P, p => p.received || 0), exp = sum(P, p => expectedFor(p));
    foot = `Received ${feAmt(rec)} · expected for these periods ${feAmt(exp)} · difference ${feAmt(exp - rec)}. Payouts whose period ends in the range are listed.`;
    csv = () => feCsvDownload(`FoodHive-${ch.replace(/\W+/g, '-')}-payouts.csv`, ['Paid on', 'Period from', 'Period to', 'Branch', 'Source', 'Expected for period', 'Received', 'Status'],
      P.map(p => [p.receivedOn || p.periodTo, p.periodFrom, p.periodTo, p.location, FE_SRC_LABEL[p.source] || 'Typed', expectedFor(p).toFixed(2), (p.received || 0).toFixed(2), statusOf(p)]));
  } else {
    const ctx = fePayoutCtx(f);
    const O = feOrders().filter(o => !o.cancelled && o.channel === ch).sort((a, b) => a.receivedAt - b.receivedAt);
    const exp = o => FHEntries.expectedPayout(o, feCostFor);
    const stat = o => { const r = feOrderPayout(o, f, ctx); return r ? r.status : ''; };
    body = feTable([
      { label: 'Date', val: o => shortDay(dkey(o.receivedAt)) },
      { label: 'Time', val: o => fmtDubaiTs(o.receivedAt).slice(11, 16) },
      { label: 'Order', val: o => o.id || '' },
      { label: 'Brand', val: o => o.brand || '' },
      { label: 'Branch', val: o => o.location || '' },
      { label: 'Receipt (incl. VAT)', num: true, val: o => feAmt(o.receiptTotal) },
      { label: 'Discount', num: true, val: o => feAmt(o.discount) },
      { label: 'Platform cost', num: true, val: o => feAmt(feCostFor(o)) },
      { label: 'Expected payout', num: true, val: o => feAmt(exp(o)) },
      { label: 'Payout status', val: stat }
    ], O.slice(0, 500));
    const total = sum(O, exp);
    const gap = c && c.expectedAll != null ? total - c.expectedAll : 0;
    foot = `${O.length} orders · expected payout ${feAmt(total)}` + (O.length > 500 ? ` · first 500 shown, the CSV has all ${O.length}` : '')
      + (Math.abs(gap) > 0.5 ? ` <span class="fe-warn">Differs from the table's Expected Amount ${feAmt(c.expectedAll)} by ${feAmt(gap)}.</span>` : ' · equals the table\'s Expected Amount.');
    csv = () => feCsvDownload(`FoodHive-${ch.replace(/\W+/g, '-')}-orders.csv`, ['Date', 'Time', 'Order', 'Brand', 'Branch', 'Receipt (incl. VAT)', 'Discount', 'Platform cost', 'Expected payout', 'Payout status'],
      O.map(o => [shortDay(dkey(o.receivedAt)), fmtDubaiTs(o.receivedAt).slice(11, 16), o.id || '', o.brand || '', o.location || '', (o.receiptTotal || 0).toFixed(2), (o.discount || 0).toFixed(2), feCostFor(o).toFixed(2), exp(o).toFixed(2), stat(o)]));
  }
  host.innerHTML = `<div class="ph">${esc(ch)} transactions <span class="muted small">(${hrDate(f.from)} – ${hrDate(f.to)}, the branch and filters on this page)</span></div>`
    + `<div class="pb"><div class="fe-subtabs" role="tablist">${tabs}<button type="button" class="fe-subtab" id="fe-chan-csv">⤓ CSV</button></div>`
    + `<div class="tbl-wrap">${body}</div><div class="small muted fe-recv-note">${foot}</div></div>`;
  $$('.fe-subtab[data-t]', host).forEach(b => { b.onclick = () => { FE.chanTab = b.dataset.t; render(); }; });
  const btn = $('#fe-chan-csv', host);
  if (btn && csv) btn.onclick = csv;
}

// Payout status of one aggregator order (the rule the drill-down, the periods
// table and the channel's Orders tab all use). ctx comes from fePayoutCtx(f).
// Returns null for a channel with no payout schedule.
function fePayoutCtx(f) {
  const known = new Map();
  f.pays.forEach(p => { const k = p.channel + '|' + p.location, d = String(p.receivedOn || p.periodTo || ''); if (d > (known.get(k) || '')) known.set(k, d); });
  return { known, today: feToday() };
}
function feOrderPayout(o, f, ctx) {
  const d = dkey(o.receivedAt);
  const due = FHCommission.payoutDue(o.channel, d);
  if (!due) return null;
  const kn = ctx.known.get(o.channel + '|' + o.location) || '';
  const today = ctx.today;
  const covered = f.pays.some(p => p.channel === o.channel && p.location === o.location && d >= p.periodFrom && d <= p.periodTo);
  const paid = covered || (kn && d <= kn && f.pays.some(p => p.fifo && p.channel === o.channel && p.location === o.location && String(p.periodTo) >= d));
  let status;
  if (paid) status = 'Payout recorded';
  else if (due.contracted === false) status = 'Expected';
  else if (due.dueOn > today) status = 'Not yet due';
  else if (!kn || d > kn) status = 'Due, not recorded';
  else status = addDays(due.dueOn, FHEntries.PAYOUT_GRACE_DAYS) < (kn < today ? kn : today) ? 'Overdue' : 'Due';
  return { d, due, status };
}
function feDrillReceivables(f, onlyOverdue) {
  const ctx = fePayoutCtx(f);
  const by = new Map();
  f.orders.filter(o => !o.cancelled && FHEntries.AGGREGATORS.includes(o.channel)).forEach(o => {
    const d = dkey(o.receivedAt);
    if ((f.from && d < f.from) || (f.to && d > f.to)) return;
    const r = feOrderPayout(o, f, ctx);
    if (!r) return;
    const { due, status } = r;
    if (onlyOverdue && status !== 'Overdue') return;
    const k = [o.channel, o.location, due.periodFrom].join('|');
    const g = by.get(k) || { channel: o.channel, location: o.location, from: due.periodFrom, to: due.periodEnd, dueOn: due.dueOn, orders: 0, expected: 0, statuses: new Map() };
    const e = FHEntries.expectedPayout(o, feCostFor);
    g.orders++; g.expected += e; g.statuses.set(status, (g.statuses.get(status) || 0) + e);
    by.set(k, g);
  });
  const rows = [...by.values()].map(g => Object.assign(g, { status: [...g.statuses.entries()].sort((a, b) => b[1] - a[1])[0][0] }))
    .sort((a, b) => b.dueOn.localeCompare(a.dueOn) || a.channel.localeCompare(b.channel));
  const T = FHCommission.PAYOUT_TERMS;
  feModal(onlyOverdue ? 'Overdue payouts' : 'Aggregator payouts by contract period', (onlyOverdue ? `Recorded sales more than ${FHEntries.PAYOUT_GRACE_DAYS} days past their contract payout date with no payout entered. ` : 'Each aggregator\'s payout periods for the range, with the date the contract says they are paid. ') + 'Talabat and Keeta are weekly, assumed (their agreements do not state it). Click a row to record its payout.', feTable([
    { label: 'Aggregator', val: r => r.channel }, { label: 'Branch', val: r => r.location }, { label: 'Period', val: r => (r.from ? `${shortDay(r.from)} – ${shortDay(r.to)}` : '') },
    { label: 'Due on', val: r => (r.dueOn ? shortDay(r.dueOn) + (T[r.channel] && T[r.channel].contracted === false ? ' (expected)' : '') : '') }, { label: 'Orders', num: true, val: r => r.orders },
    { label: 'Expected payout', num: true, val: r => feAmt(r.expected) }, { label: 'Status', val: r => r.status }
  ], rows, { total: { channel: 'Total', location: '', from: '', to: '', dueOn: '', orders: sum(rows, r => r.orders), expected: sum(rows, r => r.expected), status: '' } }),
  r => feOpenForm('acct', 'payouts', null, { channel: r.channel, location: r.location, periodFrom: r.from, periodTo: r.to, receivedOn: feToday() }), rows);
}
function feDrillProfit(f) {
  const lines = [{ k: 'Net Sales (orders, ex-VAT)', v: f.net }, { k: '− Aggregator commission (contract rates)', v: -f.platform.commission }, ...(f.platform.subsidy ? [{ k: '− Keeta delivery subsidy (AED 4 / order ≥ AED 25)', v: -f.platform.subsidy }] : []), ...(f.platform.marketing ? [{ k: '− Careem marketing commitment (4%)', v: -f.platform.marketing }] : []), ...(f.platform.above ? [{ k: '− Above contract (bank settlements: platform marketing, ads, adjustments)', v: -f.platform.above }] : []), ...(f.platform.card ? [{ k: '− Card acquiring fees (own channels)', v: -f.platform.card }] : []), ...(f.platform.adjust ? [{ k: '− One-off platform deductions', v: -f.platform.adjust }] : []), ...(f.platform.fixedTotal ? [{ k: '− Fixed platform fees (Deliveroo, Talabat)', v: -f.platform.fixedTotal }] : []), { k: '− Food & beverage COGS (' + f.cg.basis + ' basis)', v: -f.cg.foodCogs }, { k: '− Packaging', v: -f.cg.packaging }]
    .concat(Object.entries(f.byCat).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ k: '− ' + k + (k === 'Salaries & Staff' && f.payrollTotal ? ' (incl. monthly payroll ' + money(f.payrollTotal) + ')' : ''), v: -v, cat: k })));
  feModal('Operating Profit', 'How the figure is built for the range. Click an expense line to narrow the expense table to it.', feTable([
    { label: 'Line', val: r => r.k }, { label: 'AED', num: true, html: r => (r.t ? `<b>${feAmt(r.v)}</b>` : feAmt(r.v)) }, { label: '% of Net Sales', num: true, val: r => (f.net ? pc(r.v / f.net, 1) : '–') }
  ], lines, { total: { t: 1, k: '= Operating Profit', v: f.opProfit } }), r => { if (r.cat) { $('#kpiModal').hidden = true; FE.sel.acctsales.category = r.cat; render(); feScroll('fe-sec-acct-expenses')(); } }, lines);
}
function feDrillCogs(f) {
  const rows = f.cg.detail.filter(r => r.bought || r.counted || r.basis === 'estimate');
  const isCost = r => r.category !== 'Cleaning & Disposables';
  const target = pc(FE.settings.foodCostTarget, 0);
  const tot = (cats) => ({ location: 'Total', category: cats, bought: sum(rows.filter(isCost), r => r.bought), open: sum(rows.filter(isCost), r => r.open), close: sum(rows.filter(isCost), r => r.close), used: sum(rows.filter(isCost), r => r.used), basis: '' });
  feModal('Cost of goods: how it is built', 'Per branch and category. A category counted at the end of a full month and of the month before uses opening + purchases − closing; otherwise its purchases count as used. COGS is food & beverage; packaging is shown on its own; cleaning is not a cost of goods. Click a row to narrow the tables to that category.', feTable([
    { label: 'Branch', val: r => r.location }, { label: 'Category', val: r => r.category },
    { label: 'Opening stock', num: true, val: r => (r.counted ? feAmt(r.open) : '–') }, { label: '+ Purchases', num: true, val: r => (r.basis === 'estimate' ? '–' : feAmt(r.bought)) },
    { label: '− Closing stock', num: true, val: r => (r.counted ? feAmt(r.close) : '–') }, { label: '= Used', num: true, html: r => (r.basis === 'not in COGS' ? `<span class="muted">${feAmt(r.used)}</span>` : `<b>${feAmt(r.used)}</b>`) },
    { label: 'Basis', val: r => (r.basis === 'estimate' ? `estimate: ${target} of Net Sales (${uniq(r.estMonths || []).join(', ')}, no food purchases entered)` : r.basis) + (r.allocated ? '; the range\'s share of the month (by sales)' : '') }
  ], rows, { total: tot('food, beverage & packaging') }) + `<p class="muted small">COGS (food &amp; beverage) ${feAmt(f.cg.foodCogs)}${f.cg.estimated ? ` (of which ${feAmt(f.cg.estimated)} estimated)` : ''} · Packaging used ${feAmt(f.cg.packaging)} · Target food cost ${pc(FE.settings.foodCostTarget, 1)}.</p>`, r => { if (r.basis === 'estimate') return; $('#kpiModal').hidden = true; feSelect('procsales', 'category', r.category); }, rows);
}
function feDrillStock(f) {
  const m = f.cg.closingMonth;
  const prev = m ? FHEntries.addMonths(m, -1) : null;
  const val = (mm, loc, cat) => { const d = FE.docs.proc[mm]; const r = ((d && d.stock) || []).find(s => s.location === loc && s.category === cat); return r ? r.closingValue : null; };
  const rows = [];
  if (m) f.kitchenList.forEach(loc => FHEntries.PURCHASE_CATS.forEach(cat => { const c = val(m, loc, cat), o = val(prev, loc, cat); if (c != null || o != null) rows.push({ loc, cat, o, c, ch: c != null && o != null ? c - o : null }); }));
  feModal(m ? `Stock count · ${m}` : 'Stock count', m ? `Closing count for ${m} against ${prev}. Click a category to narrow the tables to it.` : 'No month-end count entered for the range.', feTable([
    { label: 'Branch', val: r => r.loc }, { label: 'Category', val: r => r.cat }, { label: prev ? 'Count ' + prev : 'Before', num: true, val: r => (r.o == null ? '–' : feAmt(r.o)) },
    { label: m ? 'Count ' + m : 'Count', num: true, val: r => (r.c == null ? '–' : feAmt(r.c)) }, { label: 'Change', num: true, html: r => (r.ch == null ? '–' : feVar(r.ch)) }
  ], rows), r => { $('#kpiModal').hidden = true; feSelect('procsales', 'category', r.cat); }, rows);
}
function feDrillPrices(f) {
  const rows = f.prices.filter(p => Math.abs(p.change) >= 0.005);
  feModal('Price changes', `Per supplier and item: the latest unit cost in the range against the price at its start (the last buy before the range, or the first buy in it). More than ${Math.round(FHEntries.PRICE_RISE * 100)}% up is flagged. Click an item to see its purchases.`, feTable([
    { label: 'Item', val: p => p.item + ' /' + p.unit }, { label: 'Supplier', val: p => p.supplier }, { label: 'Before', num: true, val: p => feAmt(p.prevCost) }, { label: 'On', val: p => p.prevDate },
    { label: 'Latest', num: true, val: p => feAmt(p.lastCost) }, { label: 'On', val: p => p.lastDate }, { label: 'Change', num: true, html: p => `<span class="${p.change > FHEntries.PRICE_RISE ? 'fe-bad' : p.change < 0 ? 'fe-ok' : ''}">${(p.change > 0 ? '+' : '') + pc(p.change, 1)}</span>` }
  ], rows), p => { $('#kpiModal').hidden = true; feSelect('procsales', 'item', p.item); feScroll('fe-sec-proc-purchases')(); }, rows);
}
function feDrillPayroll(f) {
  const rows = f.payroll.slice().sort((a, b) => a.month.localeCompare(b.month) || a.location.localeCompare(b.location));
  feModal('Payroll', 'Monthly payroll × days of the month in the range (up to today) ÷ days in the month × the kitchen\'s share of that month\'s Net Sales. A month with Salaries & Staff entries uses those instead. Change it under ⚙ Targets & payroll.', feTable([
    { label: 'Month', val: r => r.month }, { label: 'Branch', val: r => r.location }, { label: 'Monthly payroll', num: true, val: r => (r.t ? '' : feAmt(r.monthly)) }, { label: 'From', val: r => (r.t ? '' : FE.settings.payrollActual && FE.settings.payrollActual[r.month] != null ? 'HR salary sheet (paid)' : 'Targets & payroll') },
    { label: 'Days', num: true, val: r => (r.t ? '' : `${r.days} / ${r.dim}`) }, { label: 'Sales share', num: true, val: r => (r.t ? '' : pc(r.share, 1)) }, { label: 'Cost', num: true, html: r => `<b>${feAmt(r.amount)}</b>` }
  ], rows, { total: { t: 1, month: 'Total', location: '', amount: sum(rows, r => r.amount) } }));
}
// Entry tables sit in tabs, one section at a time (FE.tab per book).
FE.tab = { acct: 'recon', proc: 'purchases' };
function feTab(book, section, scroll) {
  FE.tab[book] = section;
  feShowTab(book);
  if (scroll) feScroll(`fe-entries-${book}`)();
}
// Report tabs after the entry tabs (Procurement & Sales): not entry sections.
const FE_EXTRA_TABS = { proc: { suppliers: 'Suppliers by Location' } };
// Entry sections shown on their own page rather than as a tab (Expenses & Budget).
const FE_TAB_OFF = { acct: ['expenses'], proc: ['stock'] };
// Procurement sections that live on their own page (restructure part 3).
const FE_SEC_PAGE = { stock: 'inventory', inventory: 'inventory', pos: 'procpos', payables: 'payables' };
const feTabSecs = book => Object.keys(FHEntries.SECTIONS[book]).filter(s => !(FE_TAB_OFF[book] || []).includes(s));
function feShowTab(book) {
  if ((FE_TAB_OFF[book] || []).includes(FE.tab[book])) FE.tab[book] = feTabSecs(book)[0];
  const secs = feTabSecs(book).concat(Object.keys(FE_EXTRA_TABS[book] || {}));
  secs.forEach(s => { const el = $(`#fe-sec-${book}-${s}`); if (el) el.hidden = s !== FE.tab[book]; });
  $$(`#fe-tabs-${book} .fe-tab`).forEach(b => { const on = b.dataset.s === FE.tab[book]; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
}
function feTabs(book, counts) {
  const el = $(`#fe-tabs-${book}`);
  if (!el) return;
  el.innerHTML = feTabSecs(book).map(s => `<button type="button" class="fe-tab" role="tab" data-s="${s}">${esc(FHEntries.SECTIONS[book][s].label)} <span class="fe-tab-n">${cnt(counts[s] || 0)}</span></button>`).join('')
    + Object.entries(FE_EXTRA_TABS[book] || {}).map(([s, label]) => `<button type="button" class="fe-tab fe-tab-rep" role="tab" data-s="${s}">${esc(label)}${counts[s] != null ? ` <span class="fe-tab-n">${cnt(counts[s])}</span>` : ''}</button>`).join('')
    + `<button type="button" class="fe-tab fe-settings-btn" title="Food-cost target and monthly payroll, saved for everyone">⚙ Targets &amp; payroll</button>`;
  $$('.fe-tab[data-s]', el).forEach(b => { b.onclick = () => feTab(book, b.dataset.s); });
  $('.fe-settings-btn', el).onclick = feOpenSettings;
  feShowTab(book);
}
const FE_SEL_TAB = { acctsales: { tender: 'recon' }, procsales: { category: 'purchases', supplier: 'purchases', item: 'purchases' } };

const feKitchens = () => (S.f.location === 'All' ? FHEntries.BRANCHES : FHEntries.BRANCHES.filter(k => eq(k, S.f.location)));

// Days Sales Outstanding for aggregator sales: what is still to come
// (outstanding + due, not recorded + not yet due) ÷ expected payouts per day.
const DSO_WINDOW_DAYS = 30;
function feDso(f) {
  const r = f.recvAll || f.recv || {};
  // Each sale once: outstanding holds the tracked ones (due or not), the
  // other two only sales after the last recorded payout.
  const balance = (r.outstanding || 0) + (r.dueUnrecorded || 0) + (r.notYetDueUntracked || 0);
  const flow = (f.recvTrail || {}).expectedAll || 0;
  return { days: FHEntries.daysOutstanding(balance, flow, DSO_WINDOW_DAYS), balance, perDay: flow / DSO_WINDOW_DAYS, daysN: DSO_WINDOW_DAYS };
}

