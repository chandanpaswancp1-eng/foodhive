const { readJsonBody } = require('./_lib/body.js');
const { guardPages } = require('./_lib/team-guard.js');
const { serverError } = require("./_lib/errors.js");
const { ipOf } = require('./_lib/pin.js');
const { ENDPOINT_PAGES, entriesNeed } = require('./_lib/team.js');
const FHEntries = require('../public/finance-entries.js');
const FHBooks = require('../public/fin-workbooks.js');
const FHPnlReport = require('../public/pnl-report.js');
const FHGrpo = require('../public/grpo.js');
const FHSheet = require('../public/aggregator-sheet.js');
const crypto = require('crypto');

// Grubtech vs aggregators sheet (public/aggregator-sheet.js). Google is asked at most every 10 minutes
// per instance; the document is written only when the sheet's content changed, so the dashboard shows
// a change within about 10 minutes without a scheduler. If Google fails, the stored copy is served, marked stale.
const SHEET_TTL = 10 * 60 * 1000, SHEET_KEY = 'aggregator_sheet.json';
let sheetChecked = 0, sheetMemo = null;
async function sheetDoc(io, force) {
  const now = Date.now();
  if (!force && sheetMemo && now - sheetChecked < SHEET_TTL) return sheetMemo;
  const cur = (await io.readDoc(SHEET_KEY)) || null;
  sheetChecked = now;
  try {
    const res = await fetch(FHSheet.CSV_URL, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`Google answered HTTP ${res.status}`);
    const text = await res.text();
    const hash = crypto.createHash('sha256').update(text).digest('hex');
    if (cur && cur.sourceHash === hash) { sheetMemo = cur; return cur; }
    const doc = { ...FHSheet.build(text), sourceHash: hash, fetchedAt: now };
    await io.writeDoc(SHEET_KEY, doc);
    sheetMemo = doc;
    return doc;
  } catch (e) {
    sheetMemo = null; sheetChecked = 0; // retry on the next request
    return cur ? { ...cur, stale: true, error: e.message } : { error: e.message, sales_and_payouts: [], bank_vs_statements: [] };
  }
}

// P&L Report edits: a device label (browser and OS, plus 6 hex of a hash of
// address + user-agent; neither is stored) and at most 120 writes per 10
// minutes per address, like attendance.
const PNL_WINDOW = 10 * 60 * 1000, PNL_MAX = 120;
const pnlHits = new Map();
function pnlDevice(meta) {
  const ua = (meta && meta.ua) || '', ip = (meta && meta.ip) || '';
  let label = 'Browser';
  try { label = require('../public/hr.js').deviceLabel(ua); } catch (_) {}
  return `${label} · ${crypto.createHash('sha256').update(`${ip}|${ua}`).digest('hex').slice(0, 6)}`;
}
function pnlLimited(ip) {
  const now = Date.now(), key = ip || '-';
  const list = (pnlHits.get(key) || []).filter(t => now - t < PNL_WINDOW);
  list.push(now);
  pnlHits.set(key, list);
  // Keys are never removed otherwise: once the map is large, drop addresses whose last write is over the window.
  if (pnlHits.size > 1000) for (const [k, v] of pnlHits) if (now - v[v.length - 1] >= PNL_WINDOW) pnlHits.delete(k);
  return list.length > PNL_MAX;
}

// Accounts & Sales and Procurement & Sales entries (public/finance-entries.js).
//   GET  ?book=acct|proc&from=YYYY-MM&to=YYYY-MM  -> { book, months: { 'YYYY-MM': doc|null } } (at most 13 months)
//   GET  ?index=1                                 -> { acct: { updatedAt, months }, proc: {...} }
//   POST { book, month, section, op: 'upsert', rows } | { ..., op: 'delete', ids } -> { ok, doc, index }
//   GET  ?settings=1 / POST { settings }          -> food-cost target and monthly payroll (+ refsAt)
//   GET  ?ref=terms|prices / POST { ref, rows, fileName } -> supplier terms / approved price list
//   GET  ?fin=statements|settlements|rates / POST { fin, data, fileName } -> finance workbooks (public/fin-workbooks.js)
//   GET  ?pnl=1 / POST { pnl: op }                    -> P&L Report edits (public/pnl-report.js validateEdit / applyEdit)
//   GET  ?grpo=index|YYYY-MM / POST { grpo: { month, fileName, lines } | { month, delete } } -> PO & invoice trackers (public/grpo.js)
//   GET  ?inv=index|YYYY-MM / POST { inv: { month, location, countedOn, fileName, rows } | { month, location, delete } } -> inventory counts
// Each month is its own document, so a read only carries the months asked
// for. Writes take one lock so two people saving at once never overwrite each
// other. server.js reuses handle() with its data/ files.
const MAX_MONTHS = 13;

async function handle({ method, query, body, meta }, io) {
  if (method === 'GET') {
    if (query.pnl) return { status: 200, json: FHPnlReport.publicDoc(await io.readDoc(FHPnlReport.DOC_KEY)) };
    if (query.index) return { status: 200, json: (await io.readIndex()) || FHEntries.emptyIndex() };
    if (query.settings) {
      // Actual monthly pay from the HR salary sheet (totals only, no names)
      // replaces the flat payroll for the months it covers.
      const [st, hr] = await Promise.all([io.readSettings(), io.readHrPayroll ? io.readHrPayroll() : null]);
      const out = Object.assign({}, st || FHEntries.defaultSettings());
      if (hr && hr.months) { out.payrollActual = hr.months; out.payrollActualAt = hr.updatedAt || 0; }
      // Save times of the supplier terms and price list, so open pages refetch them.
      out.refsAt = ((io.readDoc && (await io.readDoc(FHEntries.REF_INDEX_KEY))) || {});
      return { status: 200, json: out };
    }
    // Finance workbooks (management accounts, bank settlements, verified rates).
    if (query.fin) {
      if (!FHBooks.DOC_KEYS[query.fin]) return { status: 400, json: { ok: false, error: 'fin must be ' + Object.keys(FHBooks.DOC_KEYS).join(', ') } };
      if (query.fin === 'portal') {
        // Monthly documents; until the first monthly save, the old single document.
        const ix = await io.readDoc(FHBooks.PORTAL_INDEX_KEY);
        if (!ix) return { status: 200, json: (await io.readDoc(FHBooks.DOC_KEYS.portal)) || { data: null, savedAt: 0 } };
        const docs = {};
        for (const m of ix.months || []) docs[m] = ((await io.readDoc(FHBooks.portalMonthKey(m))) || {}).data || null;
        return { status: 200, json: { data: FHBooks.joinPortal(docs, ix), savedAt: ix.savedAt || 0, fileName: 'agg_portal (' + (ix.months || []).length + ' months)' } };
      }
      return { status: 200, json: (await io.readDoc(FHBooks.DOC_KEYS[query.fin])) || { data: null, savedAt: 0 } };
    }
    // PO & invoice trackers (GRPO workbooks): ?grpo=index or ?grpo=YYYY-MM.
    if (query.grpo) {
      if (query.grpo === 'index') return { status: 200, json: (await io.readDoc(FHGrpo.INDEX_KEY)) || { months: {}, updatedAt: 0 } };
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(query.grpo)) return { status: 400, json: { ok: false, error: 'grpo must be index or YYYY-MM' } };
      return { status: 200, json: (await io.readDoc(FHGrpo.docKey(query.grpo))) || { month: query.grpo, lines: [] } };
    }
    // Inventory counts (Procurement & Sales → Inventory): ?inv=index or ?inv=YYYY-MM.
    if (query.inv) {
      if (query.inv === 'index') return { status: 200, json: (await io.readDoc(FHEntries.INV_INDEX_KEY)) || { months: {}, updatedAt: 0 } };
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(query.inv)) return { status: 400, json: { ok: false, error: 'inv must be index or YYYY-MM' } };
      return { status: 200, json: (await io.readDoc(FHEntries.invDocKey(query.inv))) || { month: query.inv, counts: {} } };
    }
    // Supplier terms and the approved price list (uploaded on Procurement & Sales).
    if (query.ref) {
      if (!FHEntries.REF_KEYS[query.ref]) return { status: 400, json: { ok: false, error: 'ref must be terms, prices, items, recipes or menu_costs' } };
      return { status: 200, json: (await io.readDoc(FHEntries.REF_KEYS[query.ref])) || { rows: [], savedAt: 0 } };
    }
    // Grubtech vs aggregators sheet (refreshed from Google, see sheetDoc above).
    if (query.sheet) return { status: 200, json: await sheetDoc(io, query.force === '1') };
    // Zoho Books data for the finance pages (written by the Zoho sync,
    // api/_lib/zoho-finance.js): bill lines by month, payouts, progress.
    if (query.zoho === 'payouts') return { status: 200, json: (await io.readZoho('zoho_payouts.json')) || { transfers: [], checkedAt: 0, lastActivity: {} } };
    if (query.zoho === 'credits') return { status: 200, json: (await io.readZoho('zoho_vendor_credits.json')) || { credits: [], checkedAt: 0, error: null } };
    if (query.zoho === 'pos') return { status: 200, json: (await io.readZoho('zoho_pos.json')) || { pos: [], checkedAt: 0, error: null } };
    if (query.zoho === 'state') {
      const [st, pay, pos] = await Promise.all([io.readZoho('zoho_bills_state.json'), io.readZoho('zoho_payouts.json'), io.readZoho('zoho_pos.json')]);
      const s = st || {};
      // monthStamps / payoutsAt let open pages refetch only what changed.
      return { status: 200, json: { total: s.total || 0, pending: s.pending == null ? null : s.pending, lastRun: s.lastRun || 0, callsToday: s.calls || 0, lastError: s.lastError || null, monthStamps: s.monthStamps || {}, firstMonth: Object.values(s.bills || {}).map(b => b.month).filter(Boolean).sort()[0] || null, payoutsAt: (pay && pay.checkedAt) || 0, posAt: (pos && pos.checkedAt) || 0, posError: (pos && pos.error) || null, posOpen: pos && pos.pos ? pos.pos.length : null } };
    }
    if (query.zoho === 'proc') {
      const zf = query.from, zt = query.to || query.from;
      if (!FHEntries.isMonth(zf) || !FHEntries.isMonth(zt) || zf > zt) return { status: 400, json: { ok: false, error: 'from and to must be YYYY-MM' } };
      const ms = FHEntries.monthsBetween(zf, zt);
      if (ms.length > MAX_MONTHS) return { status: 400, json: { ok: false, error: `At most ${MAX_MONTHS} months per request` } };
      const docs = await Promise.all(ms.map(m => io.readZoho(`zoho_proc_${m}.json`)));
      return { status: 200, json: { months: Object.fromEntries(ms.map((m, i) => [m, docs[i] || null])) } };
    }
    const book = query.book;
    if (!FHEntries.BOOKS.includes(book)) return { status: 400, json: { ok: false, error: 'book must be acct or proc' } };
    const from = query.from, to = query.to || query.from;
    if (!FHEntries.isMonth(from) || !FHEntries.isMonth(to) || from > to) return { status: 400, json: { ok: false, error: 'from and to must be YYYY-MM, from not after to' } };
    const months = FHEntries.monthsBetween(from, to);
    if (months.length > MAX_MONTHS) return { status: 400, json: { ok: false, error: `At most ${MAX_MONTHS} months per request` } };
    const docs = await Promise.all(months.map(m => io.read(book, m)));
    return { status: 200, json: { book, months: Object.fromEntries(months.map((m, i) => [m, docs[i] || null])) } };
  }
  if (method !== 'POST') return { status: 405, json: { ok: false, error: 'Method not allowed' }, allow: 'GET, POST' };
  // Food-cost target and monthly payroll (FHEntries settings).
  if (body && body.settings) {
    const e = FHEntries.validateSettings(body.settings);
    if (e) return { status: 400, json: { ok: false, error: e } };
    return io.withLock('entries', async () => {
      const doc = FHEntries.cleanSettings(body.settings, Date.now());
      await io.writeSettings(doc);
      return { status: 200, json: { ok: true, settings: doc } };
    });
  }
  if (body && body.pnl) {
    if (pnlLimited(meta && meta.ip)) return { status: 429, json: { ok: false, error: 'Too many changes; wait a few minutes' } };
    return io.withLock('entries', async () => {
      const doc = await io.readDoc(FHPnlReport.DOC_KEY);
      const now = Date.now();
      const out = FHPnlReport.applyEdit(doc, body.pnl, { now, device: pnlDevice(meta) });
      if (out.error) return { status: out.status || 400, json: { ok: false, error: out.error } };
      await io.writeDoc(FHPnlReport.DOC_KEY, out.doc);
      const ix = Object.assign({}, (await io.readDoc(FHEntries.REF_INDEX_KEY)) || {}, { pnl_report: now });
      await io.writeDoc(FHEntries.REF_INDEX_KEY, ix);
      return { status: 200, json: { ok: true, doc: FHPnlReport.publicDoc(out.doc) } };
    });
  }
  if (body && body.grpo) {
    const e = FHGrpo.validate(body);
    if (e) return { status: 400, json: { ok: false, error: e } };
    const v = body.grpo;
    return io.withLock('entries', async () => {
      const now = Date.now();
      const ix = (await io.readDoc(FHGrpo.INDEX_KEY)) || { months: {} };
      if (!ix.months) ix.months = {};
      let sum = null;
      if (v.delete) { await io.writeDoc(FHGrpo.docKey(v.month), null); delete ix.months[v.month]; }
      else {
        // Uploading a month again replaces it.
        const doc = FHGrpo.clean(v, now);
        await io.writeDoc(FHGrpo.docKey(v.month), doc);
        sum = FHGrpo.summary(doc);
        ix.months[v.month] = sum;
      }
      ix.updatedAt = now;
      await io.writeDoc(FHGrpo.INDEX_KEY, ix);
      // Open pages refetch when this stamp moves (settings refsAt).
      // grpoInfo: what Data Sources shows, without reading the index.
      const months = Object.keys(ix.months).sort();
      const grpoInfo = { months: months.length, first: months[0] || null, last: months[months.length - 1] || null, lines: months.reduce((n, m) => n + (ix.months[m].lines || 0), 0), invoices: months.reduce((n, m) => n + (ix.months[m].invoices || 0), 0), pos: months.reduce((n, m) => n + (ix.months[m].pos || 0), 0), savedAt: now };
      const rx = Object.assign({}, (await io.readDoc(FHEntries.REF_INDEX_KEY)) || {}, { grpo: now, grpoInfo });
      await io.writeDoc(FHEntries.REF_INDEX_KEY, rx);
      return { status: 200, json: { ok: true, month: v.month, deleted: !!v.delete, summary: sum, savedAt: now } };
    });
  }
  if (body && body.inv) {
    const e = FHEntries.validateInventory(body);
    if (e) return { status: 400, json: { ok: false, error: e } };
    const v = body.inv;
    return io.withLock('entries', async () => {
      const now = Date.now();
      const doc = (await io.readDoc(FHEntries.invDocKey(v.month))) || { month: v.month, counts: {} };
      if (!doc.counts) doc.counts = {};
      if (v.delete) delete doc.counts[v.location]; else doc.counts[v.location] = FHEntries.cleanInventory(v, now);
      doc.month = v.month; doc.updatedAt = now;
      await io.writeDoc(FHEntries.invDocKey(v.month), doc);
      const ix = (await io.readDoc(FHEntries.INV_INDEX_KEY)) || { months: {} };
      if (!ix.months) ix.months = {};
      const m = Object.assign({}, ix.months[v.month] || {});
      if (v.delete) delete m[v.location]; else m[v.location] = { savedAt: now, items: doc.counts[v.location].rows.length, value: FHEntries.inventorySummary(doc.counts[v.location]).value, countedOn: v.countedOn };
      if (Object.keys(m).length) ix.months[v.month] = m; else delete ix.months[v.month];
      ix.updatedAt = now;
      await io.writeDoc(FHEntries.INV_INDEX_KEY, ix);
      // Open pages refetch when this stamp moves (settings refsAt).
      const rx = Object.assign({}, (await io.readDoc(FHEntries.REF_INDEX_KEY)) || {}, { inventory: now });
      await io.writeDoc(FHEntries.REF_INDEX_KEY, rx);
      return { status: 200, json: { ok: true, month: v.month, location: v.location, deleted: !!v.delete, summary: v.delete ? null : FHEntries.inventorySummary(doc.counts[v.location]), savedAt: now } };
    });
  }
  if (body && body.fin) {
    const e = FHBooks.validate(body);
    if (e) return { status: 400, json: { ok: false, error: e } };
    return io.withLock('entries', async () => {
      const now = Date.now();
      const data = FHBooks.clean(body.fin, body.data);
      let shown = data;
      if (body.fin === 'portal') {
        // Each month of payment is its own document; only months in this
        // import are rewritten, the others stay as they are.
        const parts = FHBooks.splitPortal(data);
        const old = (await io.readDoc(FHBooks.PORTAL_INDEX_KEY)) || { months: [] };
        for (const [m, part] of Object.entries(parts)) await io.writeDoc(FHBooks.portalMonthKey(m), { data: part, savedAt: now });
        const months = [...new Set([...(old.months || []), ...Object.keys(parts)])].sort();
        await io.writeDoc(FHBooks.PORTAL_INDEX_KEY, { months, asOf: data.asOf, portals: data.portals, savedAt: now });
        const docs = {};
        for (const m of months) docs[m] = ((await io.readDoc(FHBooks.portalMonthKey(m))) || {}).data || null;
        shown = FHBooks.joinPortal(docs, { asOf: data.asOf, portals: data.portals });
      } else {
        await io.writeDoc(FHBooks.DOC_KEYS[body.fin], { data, fileName: String(body.fileName || '').slice(0, 120), savedAt: now });
      }
      const ix = Object.assign({}, (await io.readDoc(FHEntries.REF_INDEX_KEY)) || {}, { ['fin_' + body.fin]: now });
      ix.finInfo = Object.assign({}, ix.finInfo || {}, { [body.fin]: { asOf: FHBooks.asOfOf(body.fin, shown), summary: FHBooks.summaryOf(body.fin, shown), savedAt: now } });
      await io.writeDoc(FHEntries.REF_INDEX_KEY, ix);
      return { status: 200, json: { ok: true, savedAt: now } };
    });
  }
  if (body && body.ref) {
    const e = FHEntries.validateRef(body);
    if (e) return { status: 400, json: { ok: false, error: e } };
    return io.withLock('entries', async () => {
      const now = Date.now();
      const doc = FHEntries.cleanRef(body, now);
      await io.writeDoc(FHEntries.REF_KEYS[body.ref], doc);
      const ix = Object.assign({}, (await io.readDoc(FHEntries.REF_INDEX_KEY)) || {}, { [body.ref]: now });
      await io.writeDoc(FHEntries.REF_INDEX_KEY, ix);
      return { status: 200, json: { ok: true, rows: doc.rows.length, savedAt: now } };
    });
  }
  const err = FHEntries.validate(body);
  if (err) return { status: 400, json: { ok: false, error: err } };
  return io.withLock('entries', async () => {
    const now = Date.now();
    const doc = FHEntries.merge(await io.read(body.book, body.month), body, now, FHEntries.newId);
    await io.write(body.book, body.month, doc);
    const index = FHEntries.touchIndex(await io.readIndex(), body.book, body.month, doc, now);
    await io.writeIndex(index);
    return { status: 200, json: { ok: true, doc, index } };
  });
}


module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  // Finance pages are behind the dashboard PIN (api/_lib/pin.js).
  if (!(await guardPages(req, res, ENDPOINT_PAGES.entries))) return;
  const store = require('./_lib/store');
  const io = {
    read: (book, month) => store.readEntries(book, month),
    write: (book, month, doc) => store.writeEntries(book, month, doc),
    readIndex: () => store.readEntriesIndex(),
    writeIndex: doc => store.writeEntriesIndex(doc),
    readZoho: k => store.readDoc(k, null),
    readSettings: () => store.readDoc(FHEntries.SETTINGS_KEY, null),
    readHrPayroll: () => store.readDoc('hr_payroll.json', null),
    writeSettings: doc => store.writeDoc(FHEntries.SETTINGS_KEY, doc),
    readDoc: k => store.readDoc(k, null),
    writeDoc: (k, d) => store.writeDoc(k, d),
    withLock: (name, fn) => store.withLock(name, fn)
  };
  try {
    let body = null;
    if (req.method === 'POST') {
      try { body = await readJsonBody(req); } catch (_) { res.status(400).json({ ok: false, error: 'Body is not valid JSON' }); return; }
    }
    const ip = ipOf(req);
    // The page this request serves decides who may read or save it.
    if (!(await guardPages(req, res, entriesNeed(req.method, req.query || {}, body)))) return;
    const out = await handle({ method: req.method, query: req.query || {}, body, meta: { ip, ua: req.headers['user-agent'] || '' } }, io);
    if (out.allow) res.setHeader('Allow', out.allow);
    res.status(out.status).json(out.json);
  } catch (e) {
    const msg = /being updated by another request/.test(e.message) ? "Someone else is saving entries; try again in a minute" : serverError(e, "entries");
    res.status(500).json({ ok: false, error: msg });
  }
};
module.exports.handle = handle;
