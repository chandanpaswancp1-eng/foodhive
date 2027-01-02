/* Finance entries typed in by the team: the Accounts & Sales page (#acctsales)
   and the Procurement & Sales page (#procsales). Shared by the server
   (/api/entries on Vercel and in server.js) and the browser, like
   ops-review.js and ratings.js.

   Two books, each saved as one document per month so a read only carries the
   months asked for (Neon bills data sent out; see CLAUDE.md):
     acct_YYYY-MM.json  { month, updatedAt, recon: [], expenses: [], payouts: [] }
     proc_YYYY-MM.json  { month, updatedAt, purchases: [], stock: [] }
   plus entries_index.json { acct: { updatedAt, months: { 'YYYY-MM': rows } }, proc: {...} }.

   Every row has an id, createdAt and updatedAt. A row belongs to the month of
   its date (payouts: periodTo; stock: countedOn). Figures are computed in the
   browser against the dashboard's own orders, with the functions below. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHEntries = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const ERP = typeof require === 'function' ? require('./erp.js') : globalThis.FHErp;
  const DAY = 86400000;
  const VAT = 0.05;
  const BRANCHES = ['Motor City', 'Jaddaf'];
  // IBANs (any country, spaces allowed, any case) and Emirates IDs.
  const ID_SHAPES = [/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]){11,30}\b/i, /\b784[-\s]?\d{4}[-\s]?\d{7}[-\s]?\d\b/];
  const BRANCHES_GROUP = BRANCHES.concat(['Group']);
  // Aggregators settle by payout; their sales are reconciled against their own
  // reports. Everything else is the kitchen's own till (cash or card).
  const AGGREGATORS = ['Talabat', 'Keeta 2.0', 'Deliveroo', 'Careem', 'Noon'];
  // Payout sources Payouts Received counts (bank, mailbox, portal); Zoho and typed rows are not on it.
  const PAID_SOURCES = ['bank', 'email', 'portal'];
  const TENDERS = ['Cash', 'Card', 'Online'].concat(AGGREGATORS);
  // 'Other' holds only what no other category names (8 Dec 2026, the user asked
  // that "Other" say what is in it: software, professional fees, insurance,
  // office supplies and vehicles used to sit there unnamed).
  const EXPENSE_CATS = ['Rent', 'Salaries & Staff', 'Visa & Staff Costs', 'Utilities', 'Marketing', 'Repairs & Maintenance', 'IT & Software', 'Professional & Legal', 'Insurance', 'Office & Supplies', 'Vehicle', 'Petty Cash', 'Licences & Fees', 'Other'];
  // Food cost covers food and beverage only; packaging has its own ratio and
  // cleaning is an operating supply (in Total Purchases, not in COGS).
  const FOOD_CATS = ['Meat & Poultry', 'Seafood', 'Vegetables & Fruit', 'Dairy', 'Dry Goods', 'Beverages', 'Other Food'];
  // Uniforms, equipment and services Zoho booked to a cost-of-goods account:
  // in Total Purchases, never in cost of goods; Operating Profit counts them as
  // an Office & Supplies expense (nonFoodExpenseRows), so no cost is lost.
  const NONFOOD_CAT = 'Non-food (booked to COGS)';
  const PURCHASE_CATS = FOOD_CATS.concat(['Packaging', 'Cleaning & Disposables', NONFOOD_CAT]);
  const notCogs = cat => cat === 'Cleaning & Disposables' || cat === NONFOOD_CAT;
  // Detail row for food cost estimated from the target (cogs opts).
  const ESTIMATE_CAT = 'Food (estimate)';
  const CAT_ORDER = FOOD_CATS.concat([ESTIMATE_CAT, 'Packaging', 'Cleaning & Disposables', NONFOOD_CAT]);
  const UNITS = ['kg', 'g', 'L', 'ml', 'pcs', 'box', 'carton', 'pack', 'tray', 'bag', 'bottle', 'can', 'dozen'];
  const PAYOUT_DUE_DAYS = 14;
  // With contract payout dates (receivables' dueFor), a payout is overdue
  // this many days after its contract due date.
  const PAYOUT_GRACE_DAYS = 7;
  const addDaysIso = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const PRICE_RISE = 0.05;
  const MAX_POST_ROWS = 500;
  const MAX_DOC_ROWS = 5000;
  const TEXT_MAX = 200;

  // Field specs drive the forms, the CSV template, upload mapping and
  // validation. `aliases` are header names accepted on upload.
  const F = (key, label, type, extra) => Object.assign({ key, label, type, required: false, aliases: [] }, extra || {});
  // Refund register: what money is owed, to or from whom, and where it stands.
  const REFUND_KINDS = ['Customer', 'Aggregator owes us', 'We owe aggregator', 'Supplier'];
  const REFUND_STATUS = ['Due', 'Requested', 'Refunded', 'Rejected'];
  const SECTIONS = {
    acct: {
      recon: {
        label: 'Sales reconciliation', dateKey: 'date',
        help: 'What was actually collected or reported per day, branch and tender: Cash and Card from the till, each aggregator from its daily sales report (customer-paid, VAT-inclusive).',
        fields: [
          F('date', 'Date', 'date', { required: true, aliases: ['day', 'business date'] }),
          F('location', 'Branch', 'branch', { required: true, aliases: ['kitchen', 'location', 'outlet'] }),
          F('tender', 'Tender', 'enum', { required: true, options: TENDERS, aliases: ['channel', 'payment', 'payment method', 'aggregator'] }),
          F('declared', 'Declared amount (AED)', 'num', { required: true, aliases: ['amount', 'declared', 'collected', 'actual', 'reported'] }),
          F('note', 'Note', 'text', { aliases: ['remarks', 'comment'] })
        ]
      },
      float: {
        label: 'Till float', dateKey: 'date',
        help: 'The cash put in the till at opening, and the till count at close if counted. Expected till = opening float + cash sales (system). Leave the closing count blank until it is counted.',
        fields: [
          F('date', 'Date', 'date', { required: true, aliases: ['day', 'business date'] }),
          F('location', 'Branch', 'branch', { required: true, aliases: ['kitchen', 'location', 'outlet'] }),
          F('opening', 'Opening float (AED)', 'num', { required: true, aliases: ['float', 'opening float', 'start float', 'opening'] }),
          F('closing', 'Closing till count (AED)', 'num', { aliases: ['till count', 'closing count', 'counted', 'closing'] }),
          F('note', 'Note', 'text', { aliases: ['remarks', 'comment'] })
        ]
      },
      expenses: {
        label: 'Expenses', dateKey: 'date',
        help: 'Operating expenses paid or incurred, ex-VAT. Branch "Group" for head-office costs (shown only when Branch is All).',
        fields: [
          F('date', 'Date', 'date', { required: true, aliases: ['bill date', 'invoice date'] }),
          F('location', 'Branch', 'branchGroup', { required: true, aliases: ['kitchen', 'location', 'outlet'] }),
          F('category', 'Category', 'enum', { required: true, options: EXPENSE_CATS, aliases: ['type', 'account'] }),
          F('vendor', 'Vendor / payee', 'text', { aliases: ['supplier', 'payee', 'paid to'] }),
          F('amount', 'Amount ex-VAT (AED)', 'num', { required: true, aliases: ['amount', 'net amount', 'value'] }),
          F('vat', 'VAT (AED)', 'num', { aliases: ['tax', 'vat amount'] }),
          F('note', 'Note', 'text', { aliases: ['remarks', 'description', 'comment'] })
        ]
      },
      payouts: {
        label: 'Aggregator payouts', dateKey: 'periodTo',
        help: 'Settlements received from aggregators, for the sales period they cover.',
        fields: [
          F('channel', 'Aggregator', 'enum', { required: true, options: AGGREGATORS, aliases: ['aggregator', 'platform', 'portal'] }),
          F('location', 'Branch', 'branch', { required: true, aliases: ['kitchen', 'location', 'outlet'] }),
          F('periodFrom', 'Sales from', 'date', { required: true, aliases: ['from', 'period from', 'start'] }),
          F('periodTo', 'Sales to', 'date', { required: true, aliases: ['to', 'period to', 'end'] }),
          F('received', 'Amount received (AED)', 'num', { required: true, aliases: ['amount', 'payout', 'settled', 'net payout'] }),
          F('receivedOn', 'Received on', 'date', { aliases: ['payment date', 'paid on', 'settlement date'] }),
          F('ref', 'Reference', 'text', { aliases: ['reference', 'statement', 'utr'] })
        ]
      },
      refunds: {
        label: 'Refunds', dateKey: 'date',
        help: 'Money to be refunded: to a customer, owed by an aggregator or a supplier, or owed to an aggregator. Record it when it arises, then set its status and what was refunded. Suggested items come from the dashboard and are added only when you choose them.',
        fields: [
          F('date', 'Date raised', 'date', { required: true, aliases: ['date', 'day', 'order date'] }),
          F('location', 'Branch', 'branch', { required: true, aliases: ['kitchen', 'location', 'outlet'] }),
          F('kind', 'Kind', 'enum', { required: true, options: REFUND_KINDS, aliases: ['type', 'owed by', 'owed to'] }),
          F('party', 'Party', 'text', { required: true, aliases: ['customer', 'supplier', 'aggregator', 'channel', 'vendor'] }),
          F('ref', 'Reference', 'text', { aliases: ['order', 'order id', 'claim', 'credit note', 'invoice', 'number'] }),
          F('amount', 'Amount (AED)', 'num', { required: true, aliases: ['amount', 'value', 'due'] }),
          F('status', 'Status', 'enum', { required: true, options: REFUND_STATUS, aliases: ['state'] }),
          F('refundedOn', 'Refunded on', 'date', { aliases: ['paid on', 'settled on'] }),
          F('refunded', 'Refunded amount (AED)', 'num', { aliases: ['paid', 'settled', 'refunded amount'] }),
          F('note', 'Note', 'text', { aliases: ['remarks', 'comment'] })
        ]
      }
    },
    proc: {
      purchases: {
        label: 'Purchases', dateKey: 'date',
        help: 'One line per item on a supplier invoice. Unit cost ex-VAT; line total = qty × unit cost.',
        fields: [
          F('date', 'Date', 'date', { required: true, aliases: ['invoice date', 'delivery date'] }),
          F('location', 'Branch', 'branch', { required: true, aliases: ['kitchen', 'location', 'outlet'] }),
          F('supplier', 'Supplier', 'text', { required: true, aliases: ['vendor'] }),
          F('invoiceNo', 'Invoice no.', 'text', { aliases: ['invoice', 'invoice number', 'bill no', 'lpo'] }),
          F('category', 'Category', 'enum', { required: true, options: PURCHASE_CATS, aliases: ['type', 'group'] }),
          F('item', 'Item', 'text', { required: true, aliases: ['description', 'product', 'item name'] }),
          F('qty', 'Qty', 'num', { required: true, aliases: ['quantity'] }),
          F('unit', 'Unit', 'unit', { required: true, aliases: ['uom'] }),
          // Negative = a supplier credit note (return or discount): kept as a
          // credit line, in totals only, never as an item price.
          F('unitCost', 'Unit cost ex-VAT (AED)', 'num', { required: true, neg: true, aliases: ['rate', 'price', 'unit price', 'cost'] }),
          F('vat', 'VAT (AED)', 'num', { neg: true, aliases: ['tax', 'vat amount'] })
        ]
      },
      stock: {
        label: 'Month-end stock count', dateKey: 'countedOn',
        help: 'Closing stock value per branch and category, counted at month end (at cost, ex-VAT). It becomes next month\'s opening stock.',
        fields: [
          F('countedOn', 'Counted on', 'date', { required: true, aliases: ['date', 'count date'] }),
          F('location', 'Branch', 'branch', { required: true, aliases: ['kitchen', 'location', 'outlet'] }),
          F('category', 'Category', 'enum', { required: true, options: PURCHASE_CATS, aliases: ['type', 'group'] }),
          F('closingValue', 'Closing value (AED)', 'num', { required: true, aliases: ['value', 'amount', 'closing stock', 'stock value'] })
        ]
      }
    }
  };
  const BOOKS = Object.keys(SECTIONS);

  const isMonth = v => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
  const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
  const docKey = (book, month) => `${book}_${month}.json`;
  const INDEX_KEY = 'entries_index.json';
  const monthOf = (book, section, row) => String(row[SECTIONS[book][section].dateKey] || '').slice(0, 7);
  const addMonths = (m, n) => { const [y, mo] = m.split('-').map(Number); const d = new Date(Date.UTC(y, mo - 1 + n, 1)); return d.toISOString().slice(0, 7); };
  const monthsBetween = (a, b) => { const out = []; for (let m = a; m <= b && out.length < 240; m = addMonths(m, 1)) out.push(m); return out; };
  const daysInMonth = m => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).getUTCDate(); };
  // The period a range is compared with, as a month-end review does: whole
  // months against the same number of months before, a month to date against
  // the same days of the month before (clipped to its last day), anything else
  // against the same number of days before. kind: 'months' | 'mtd' | 'days'.
  function prevPeriod(from, to) {
    const iso = t => new Date(t).toISOString().slice(0, 10);
    if (from.slice(8) === '01') {
      const f = from.slice(0, 7), l = to.slice(0, 7);
      const n = monthsBetween(f, l).length;
      const pf = addMonths(f, -n), pl = addMonths(l, -n);
      if (to === `${l}-${String(daysInMonth(l)).padStart(2, '0')}`) return { from: pf + '-01', to: `${pl}-${String(daysInMonth(pl)).padStart(2, '0')}`, kind: 'months' };
      if (n === 1) return { from: pf + '-01', to: `${pf}-${String(Math.min(+to.slice(8), daysInMonth(pf))).padStart(2, '0')}`, kind: 'mtd' };
    }
    const days = Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / DAY) + 1;
    return { from: iso(Date.parse(from + 'T00:00:00Z') - days * DAY), to: iso(Date.parse(from + 'T00:00:00Z') - DAY), kind: 'days' };
  }
  const round2 = n => Math.round(n * 100) / 100;

  function emptyDoc(book, month) {
    const d = { month, updatedAt: 0 };
    Object.keys(SECTIONS[book]).forEach(s => { d[s] = []; });
    return d;
  }
  const emptyIndex = () => ({ acct: { updatedAt: 0, months: {} }, proc: { updatedAt: 0, months: {} } });

  // Clean one row against its section's fields. Returns { row } or { error }.
  function cleanRow(book, section, raw) {
    const spec = SECTIONS[book] && SECTIONS[book][section];
    if (!spec) return { error: 'Unknown section' };
    if (!raw || typeof raw !== 'object') return { error: 'Row is not an object' };
    const row = {};
    for (const f of spec.fields) {
      let v = raw[f.key];
      if (v === undefined || v === null || v === '') {
        if (f.required) return { error: `${f.label} is required` };
        continue;
      }
      if (f.type === 'num') {
        if (typeof v !== 'number' || !isFinite(v)) return { error: `${f.label} must be a number` };
        if (v < 0 && !f.neg) return { error: `${f.label} cannot be negative` };
        if (v < -1e8) return { error: `${f.label} is too large` };
        if (v > 1e8) return { error: `${f.label} is too large` };
        v = round2(v);
        if (f.key === 'qty' && v === 0) return { error: 'Qty must be more than 0' };
      } else if (f.type === 'date') {
        if (!isDate(v)) return { error: `${f.label} must be a date (YYYY-MM-DD)` };
      } else if (f.type === 'branch') {
        if (!BRANCHES.includes(v)) return { error: `${f.label} must be ${BRANCHES.join(' or ')}` };
      } else if (f.type === 'branchGroup') {
        if (!BRANCHES_GROUP.includes(v)) return { error: `${f.label} must be ${BRANCHES_GROUP.join(', ')}` };
      } else if (f.type === 'enum') {
        if (!f.options.includes(v)) return { error: `${f.label} "${String(v).slice(0, 40)}" is not one of: ${f.options.join(', ')}` };
      } else if (f.type === 'unit') {
        if (typeof v !== 'string' || !v.trim() || v.length > 20) return { error: `${f.label} must be short text` };
        v = v.trim();
      } else {
        if (typeof v !== 'string') return { error: `${f.label} must be text` };
        v = v.trim();
        if (v.length > TEXT_MAX) return { error: `${f.label} is longer than ${TEXT_MAX} characters` };
        if (!v) { if (f.required) return { error: `${f.label} is required` }; continue; }
        // Bank account and ID numbers stay in the source papers (long invoice
        // numbers such as Keeta's 22 digits are allowed).
        if (ID_SHAPES.some(re => re.test(v))) return { error: `${f.label} looks like an IBAN or Emirates ID; keep those out of the dashboard` };
      }
      row[f.key] = v;
    }
    if (section === 'payouts' && row.periodFrom > row.periodTo) return { error: 'Sales from is after Sales to' };
    if (section === 'purchases' && row.unitCost < 0) row.credit = true;
    if (typeof raw.id === 'string' && /^[a-z0-9_-]{4,40}$/i.test(raw.id)) row.id = raw.id;
    return { row };
  }

  // POST body: { book, month, section, op: 'upsert', rows: [...] } or
  // { book, month, section, op: 'delete', ids: [...] }.
  function validate(body) {
    if (!body || typeof body !== 'object') return 'Body must be an object';
    if (!BOOKS.includes(body.book)) return 'book must be acct or proc';
    if (!isMonth(body.month)) return 'month must be YYYY-MM';
    if (!SECTIONS[body.book][body.section]) return 'Unknown section for this book';
    if (body.op === 'delete') {
      if (!Array.isArray(body.ids) || !body.ids.length || body.ids.length > MAX_POST_ROWS || !body.ids.every(i => typeof i === 'string' && i.length <= 40)) return 'ids must be a list of row ids';
      return null;
    }
    if (body.op !== 'upsert') return 'op must be upsert or delete';
    if (!Array.isArray(body.rows) || !body.rows.length) return 'rows must be a non-empty list';
    if (body.rows.length > MAX_POST_ROWS) return `At most ${MAX_POST_ROWS} rows per save`;
    const seen = new Set();
    for (let i = 0; i < body.rows.length; i++) {
      const r = cleanRow(body.book, body.section, body.rows[i]);
      if (r.error) return `Row ${i + 1}: ${r.error}`;
      if (monthOf(body.book, body.section, r.row) !== body.month) return `Row ${i + 1}: ${SECTIONS[body.book][body.section].dateKey} is not in ${body.month}`;
      if (body.book === 'acct' && body.section === 'recon') {
        const k = [r.row.date, r.row.location, r.row.tender].join('|');
        if (seen.has(k)) return `Row ${i + 1}: ${k.replace(/\|/g, ', ')} is declared twice in this save; one declared amount per day, branch and tender`;
        seen.add(k);
      }
      if (body.book === 'acct' && body.section === 'float') {
        const k = [r.row.date, r.row.location].join('|');
        if (seen.has(k)) return `Row ${i + 1}: ${k.replace(/\|/g, ', ')} has a till float twice in this save; one per day and branch`;
        seen.add(k);
      }
    }
    return null;
  }

  // Apply a validated body to a month document. Stock counts are one per
  // branch and category: saving one replaces the earlier count.
  const HISTORY_MAX = 20;
  // Fields whose value differs, as { key: [before, after] }; missing counts as null.
  function changedFields(spec, before, after) {
    const out = {};
    for (const f of spec.fields) {
      const a = before[f.key] == null ? null : before[f.key], b = after[f.key] == null ? null : after[f.key];
      if (JSON.stringify(a) !== JSON.stringify(b)) out[f.key] = [a, b];
    }
    return out;
  }
  function merge(doc, body, now, newId) {
    const d = doc && typeof doc === 'object' ? structuredClone(doc) : emptyDoc(body.book, body.month);
    Object.keys(SECTIONS[body.book]).forEach(s => { if (!Array.isArray(d[s])) d[s] = []; });
    d.month = body.month;
    const list = d[body.section];
    const spec = SECTIONS[body.book][body.section];
    if (body.op === 'delete') {
      const ids = new Set(body.ids);
      // Audit: deleted rows stay in the month's log (capped), so a removal can be traced.
      const gone = list.filter(r => ids.has(r.id)).map(r => ({ at: now, section: body.section, row: Object.assign({}, r, { history: undefined }) }));
      d.deleted = ((d.deleted || []).concat(gone)).slice(-HISTORY_MAX);
      d[body.section] = list.filter(r => !ids.has(r.id));
    } else {
      for (const raw of body.rows) {
        const { row } = cleanRow(body.book, body.section, raw);
        let i = row.id ? list.findIndex(r => r.id === row.id) : -1;
        if (i < 0 && body.section === 'stock') i = list.findIndex(r => r.location === row.location && r.category === row.category);
        if (i >= 0) {
          // Audit: each edit adds the fields it changed (before and after) to the row's history.
          const old = list[i], changed = changedFields(spec, old, row);
          const history = (old.history || []).concat(Object.keys(changed).length ? [{ at: now, changed }] : []).slice(-HISTORY_MAX);
          list[i] = Object.assign({}, row, { id: old.id, createdAt: old.createdAt || now, updatedAt: now }, history.length ? { history } : {});
        } else {
          list.push(Object.assign({}, row, { id: newId(), createdAt: now, updatedAt: now }));
        }
      }
      const total = Object.keys(SECTIONS[body.book]).reduce((n, s) => n + d[s].length, 0);
      if (total > MAX_DOC_ROWS) throw new Error(`A month holds at most ${MAX_DOC_ROWS} rows`);
    }
    const dk = SECTIONS[body.book][body.section].dateKey;
    d[body.section].sort((a, b) => String(a[dk]).localeCompare(String(b[dk])) || (a.createdAt || 0) - (b.createdAt || 0));
    d.updatedAt = now;
    return d;
  }
  const rowCount = (book, doc) => Object.keys(SECTIONS[book]).reduce((n, s) => n + ((doc && doc[s]) || []).length, 0);
  function touchIndex(index, book, month, doc, now) {
    const ix = index && typeof index === 'object' ? structuredClone(index) : emptyIndex();
    if (!ix[book]) ix[book] = { updatedAt: 0, months: {} };
    const n = rowCount(book, doc);
    if (n) ix[book].months[month] = n; else delete ix[book].months[month];
    // When each month last changed: open pages refetch only those (app.js feRefresh).
    if (!ix[book].stamps) ix[book].stamps = {};
    ix[book].stamps[month] = now;
    ix[book].updatedAt = now;
    return ix;
  }
  const newId = () => 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  // ---------- upload: CSV / TSV text or a sheet's rows ----------
  // Pasting a range from Excel gives tab-separated text; a .csv file gives
  // commas. Quotes follow RFC 4180.
  function parseTable(text) {
    text = String(text || '').replace(/^﻿/, '');
    const first = text.split(/\r?\n/, 1)[0] || '';
    const sep = (first.match(/\t/g) || []).length >= (first.match(/,/g) || []).length && first.includes('\t') ? '\t' : (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
    const rows = [];
    let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
      } else if (c === '"' && cell === '') q = true;
      else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(r => r.some(c => String(c).trim() !== ''));
  }

  const norm = s => String(s == null ? '' : s).toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
  // Dates as typed in the UAE: day first. Excel serial numbers come from .xlsx.
  function parseDate(v) {
    if (v == null || v === '') return '';
    if (typeof v === 'number' || /^\d{5}(\.\d+)?$/.test(String(v).trim())) {
      const n = +v;
      if (n > 20000 && n < 80000) return new Date(Date.UTC(1899, 11, 30) + Math.round(n) * DAY).toISOString().slice(0, 10);
    }
    const s = String(v).trim();
    let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
    if (m) return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
    m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(s);
    if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`; }
    m = /^(\d{1,2})[\s-]+([A-Za-z]{3,9})[\s,-]+(\d{2,4})$/.exec(s);
    if (m) {
      const mo = MONTHS[m[2].slice(0, 4).toLowerCase()] || MONTHS[m[2].slice(0, 3).toLowerCase()];
      const y = m[3].length === 2 ? '20' + m[3] : m[3];
      if (mo) return `${y}-${String(mo).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
    }
    return s;
  }
  function parseNum(v) {
    if (typeof v === 'number') return v;
    const s = String(v == null ? '' : v).replace(/aed|dhs?|,|\s/gi, '');
    if (s === '') return '';
    const neg = /^\(.*\)$/.test(s);
    const n = Number(s.replace(/[()]/g, ''));
    return isFinite(n) ? (neg ? -n : n) : String(v);
  }
  // Case-insensitive match to an option list ("talabat" -> "Talabat",
  // "motor city" -> "Motor City", "keeta" -> "Keeta 2.0").
  function matchOption(v, options) {
    const n = norm(v);
    if (!n) return '';
    const exact = options.find(o => norm(o) === n);
    if (exact) return exact;
    const starts = options.filter(o => norm(o).startsWith(n) || n.startsWith(norm(o)));
    if (starts.length === 1) return starts[0];
    const firstWord = options.filter(o => norm(o).split(' ')[0] === n.split(' ')[0]);
    return firstWord.length === 1 ? firstWord[0] : String(v).trim();
  }
  function coerce(f, v) {
    if (f.type === 'num') return parseNum(v);
    if (f.type === 'date') return parseDate(v);
    if (f.type === 'branch') return matchOption(v, BRANCHES);
    if (f.type === 'branchGroup') return matchOption(v, BRANCHES_GROUP);
    if (f.type === 'enum') return matchOption(v, f.options);
    return v == null ? '' : String(v).trim();
  }
  // Map a header row to fields. Returns { map: [fieldKey|null per column], missing: [labels] }.
  function mapHeaders(book, section, header) {
    const spec = SECTIONS[book][section];
    const used = new Set();
    // "Unit cost", "Unit Cost (AED)" and "Unit cost ex-VAT" all name the same
    // column: the loose form drops currency and VAT wording (never to nothing,
    // so a plain "VAT" column still matches the VAT field).
    const loose = s => { const l = norm(s).replace(/\b(ex|excl|incl|inc|vat|aed)\b/g, ' ').replace(/\s+/g, ' ').trim(); return l || norm(s); };
    const map = header.map(h => {
      const n = norm(h);
      if (!n) return null;
      const f = spec.fields.find(f => !used.has(f.key) && (norm(f.label) === n || norm(f.key) === n))
        || spec.fields.find(f => !used.has(f.key) && f.aliases.some(a => norm(a) === n))
        || spec.fields.find(f => !used.has(f.key) && (loose(f.label) === loose(h) || f.aliases.some(a => loose(a) === loose(h))));
      if (f) { used.add(f.key); return f.key; }
      return null;
    });
    const missing = spec.fields.filter(f => f.required && !used.has(f.key)).map(f => f.label);
    return { map, missing };
  }
  // Rows (array of arrays, first row = headers) -> [{ row, error, line }].
  function rowsFromTable(book, section, table) {
    if (!table.length) return { error: 'Nothing to read: the sheet is empty', items: [] };
    const { map, missing } = mapHeaders(book, section, table[0]);
    if (missing.length) return { error: `Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Download the template to see the expected headers.`, items: [] };
    const spec = SECTIONS[book][section];
    const items = table.slice(1).map((cells, i) => {
      const raw = {};
      map.forEach((k, c) => { if (k) raw[k] = coerce(spec.fields.find(f => f.key === k), cells[c]); });
      const out = cleanRow(book, section, raw);
      return { line: i + 2, raw, row: out.row || null, error: out.error || null };
    });
    return { error: null, items };
  }
  function templateCsv(book, section) {
    const fields = SECTIONS[book][section].fields;
    const ex = {
      recon: ['2026-12-01', 'Motor City', 'Cash', '1250.50', ''],
      float: ['2026-12-01', 'Motor City', '500', '', ''],
      expenses: ['2026-12-01', 'Motor City', 'Utilities', 'DEWA', '2400', '120', 'November bill'],
      payouts: ['Talabat', 'Motor City', '2026-11-16', '2026-11-30', '18500', '2026-12-05', 'TLB-1130'],
      refunds: ['2026-12-01', 'Motor City', 'Customer', 'Talabat', 'TLB-88213', '85.50', 'Requested', '', '', 'Cancelled before prep'],
      purchases: ['2026-12-01', 'Motor City', 'Al Ain Farms', 'INV-1042', 'Dairy', 'Fresh milk', '24', 'L', '4.75', '5.70'],
      stock: ['2026-11-30', 'Motor City', 'Meat & Poultry', '6400']
    }[section];
    const q = s => (/[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);
    return [fields.map(f => q(f.label)).join(','), ex.map(q).join(',')].join('\r\n') + '\r\n';
  }
  // Same supplier, invoice and item (or for recon: day, branch, tender) as a
  // row already saved: shown as a duplicate in the upload preview.
  function dupKey(section, r) {
    if (section === 'purchases') return [r.supplier, r.invoiceNo || '', r.item, r.date, r.location].map(norm).join('|');
    if (section === 'recon') return [r.date, r.location, r.tender].join('|');
    if (section === 'payouts') return [r.channel, r.location, r.periodFrom, r.periodTo].join('|');
    if (section === 'stock') return [r.location, r.category, String(r.countedOn).slice(0, 7)].join('|');
    if (section === 'refunds') return [r.kind, norm(r.party), r.ref || '', r.amount].join('|');
    return [r.date, r.location, r.category, norm(r.vendor), r.amount].join('|');
  }

  // ---------- figures ----------
  // Orders are the dashboard's normalised orders (receivedAt ms, location,
  // channel, payment, receiptTotal, discount, netSales, cancelled); dayOf
  // turns receivedAt into a Dubai 'YYYY-MM-DD'.
  const paidOf = o => (o.receiptTotal || 0) - (o.discount || 0);
  function tenderOf(o) {
    if (AGGREGATORS.includes(o.channel)) return o.channel;
    const p = String(o.payment || '').toUpperCase();
    if (p === 'CASH') return 'Cash';
    if (p === 'CARD') return 'Card';
    if (p === 'PREPAID' || p === 'ONLINE') return 'Online'; // gateway-settled, not the till terminal
    return null; // FOC and unknown: nothing to collect
  }
  // The till's day: the kitchen trades past midnight (to about 02:00), and the
  // cashier closes the till after the last order, so an own-channel sale before
  // TILL_DAY_START_H (Dubai) belongs to the day before. Aggregator sales stay on
  // the calendar day, as the platforms pay by it.
  const TILL_DAY_START_H = 4;
  const tillDay = ms => new Date(ms + (4 - TILL_DAY_START_H) * 3600e3).toISOString().slice(0, 10);
  const reconDay = (o, dayOf, ownDayOf) => (AGGREGATORS.includes(o.channel) ? dayOf : ownDayOf || dayOf)(o.receivedAt);
  // System amount per day|branch|tender, customer-paid (VAT-inclusive).
  function systemByTender(orders, dayOf, ownDayOf) {
    const m = new Map();
    for (const o of orders) {
      if (o.cancelled) continue;
      const t = tenderOf(o);
      if (!t) continue;
      const k = `${reconDay(o, dayOf, ownDayOf)}|${o.location}|${t}`;
      m.set(k, (m.get(k) || 0) + paidOf(o));
    }
    return m;
  }
  // Declared rows against the system, per day, branch and tender.
  // variance = declared − system (negative = short). A system amount with no
  // declared line is shown as "Not declared" and kept out of the variance (it is
  // the Not Declared figure). Two declared lines for one key are flagged as duplicates.
  // Cancelled orders that carry a receipt are listed apart: they are not sales,
  // but the money may have been taken and refunded.
  function reconcile(reconRows, orders, dayOf, floatRows = [], ownDayOf) {
    const sys = systemByTender(orders, dayOf, ownDayOf);
    const decl = new Map();
    for (const r of reconRows) {
      const k = `${r.date}|${r.location}|${r.tender}`;
      const g = decl.get(k) || { date: r.date, location: r.location, tender: r.tender, declared: 0, notes: [], entries: 0 };
      g.declared += r.declared || 0;
      g.entries++;
      if (r.note) g.notes.push(r.note);
      decl.set(k, g);
    }
    for (const k of sys.keys()) {
      if (decl.has(k)) continue;
      const [date, location, tender] = k.split('|');
      decl.set(k, { date, location, tender, declared: 0, notes: [], entries: 0, undeclared: true });
    }
    const lines = [...decl.entries()].map(([k, g]) => {
      const system = round2(sys.get(k) || 0), declared = round2(g.declared), variance = round2(declared - system);
      const status = g.undeclared ? 'Not declared'
        : g.tender === 'Cash' ? (Math.abs(variance) < 0.005 ? 'Balanced' : variance > 0 ? 'Over' : 'Short') : null;
      return Object.assign(g, { declared, system, variance, status, duplicate: g.entries > 1 });
    }).sort((a, b) => a.date.localeCompare(b.date) || a.location.localeCompare(b.location) || TENDERS.indexOf(a.tender) - TENDERS.indexOf(b.tender));
    const tot = (f, ls = lines) => round2(ls.reduce((s, l) => s + f(l), 0));
    const cash = lines.filter(l => l.tender === 'Cash');
    const declaredLines = lines.filter(l => !l.undeclared);
    const cancelled = cancelledPaid(orders, ownDayOf || dayOf);
    // Till check: expected till = opening float + cash sales; the count, when
    // taken, is compared with it. A day with no count stays "No count".
    const tm = new Map();
    for (const f of floatRows || []) {
      const k = `${f.date}|${f.location}`;
      const t = tm.get(k) || { date: f.date, location: f.location, opening: 0, closing: null };
      t.opening += f.opening || 0;
      if (f.closing != null) t.closing = (t.closing || 0) + f.closing;
      tm.set(k, t);
    }
    const tills = [...tm.values()].map(t => {
      const opening = round2(t.opening), cashSales = round2(sys.get(`${t.date}|${t.location}|Cash`) || 0);
      const expected = round2(opening + cashSales);
      const closing = t.closing == null ? null : round2(t.closing);
      const variance = closing == null ? null : round2(closing - expected);
      const status = variance == null ? 'No count' : Math.abs(variance) < 0.005 ? 'Balanced' : variance > 0 ? 'Over' : 'Short';
      return { date: t.date, location: t.location, opening, cashSales, expected, closing, variance, status };
    }).sort((a, b) => a.date.localeCompare(b.date) || a.location.localeCompare(b.location));
    const counted = tills.filter(t => t.variance != null);
    return {
      lines,
      // Variance is over declared lines only: a sale nobody declared is a gap in
      // the record (undeclaredAmount), not a short till. System covers every line.
      declared: tot(l => l.declared, declaredLines), system: tot(l => l.system), variance: tot(l => l.variance, declaredLines),
      absVariance: tot(l => Math.abs(l.variance), declaredLines),
      cashVariance: cash.some(l => !l.undeclared) ? tot(l => l.variance, cash.filter(l => !l.undeclared)) : null,
      undeclared: lines.filter(l => l.undeclared).length, undeclaredAmount: tot(l => l.system, lines.filter(l => l.undeclared)),
      duplicates: lines.filter(l => l.duplicate),
      cancelled, cancelledTotal: round2(cancelled.reduce((s, c) => s + c.amount, 0)),
      tills, tillVariance: counted.length ? round2(counted.reduce((s, t) => s + t.variance, 0)) : null,
      tillsNotCounted: tills.filter(t => t.variance == null).length,
      daysReconciled: new Set(declaredLines.map(l => `${l.date}|${l.location}`)).size
    };
  }
  // Orders cancelled after payment, own channels only: the amount that was
  // paid and may need refunding, by day, branch and tender.
  // Refund register suggestions, from data already on the dashboard. A
  // suggestion is not saved: it becomes a row only when added, and drops out
  // once a row with the same kind and reference exists.
  //   orders: normalised orders in the range; dayOf: receivedAt -> 'YYYY-MM-DD'.
  //   claims: settlement claims (fbDoc('settlements').cancels.claims), kitchen
  //   claimsBranch (the workbook covers Motor City only).
  //   credits: Zoho vendor credits (zoho_vendor_credits.json credits).
  function refundKey(r) { return `${r.kind}|${String(r.ref || '').trim().toLowerCase()}`; }
  function refundSuggestions({ orders = [], dayOf, claims = [], credits = [], claimsBranch = 'Motor City', register = [] }) {
    const out = [];
    for (const o of orders) {
      if (!o.cancelled || AGGREGATORS.includes(o.channel) || o.reason === 'Duplicated order') continue;
      if (o.payment !== 'PREPAID' && o.payment !== 'CARD') continue;
      const amount = round2(paidOf(o));
      if (!(amount > 0) || o.id == null) continue;
      out.push({ kind: 'Customer', date: dayOf(o.receivedAt), location: o.location, party: o.channel, ref: String(o.id), amount, status: 'Due', suggested: true });
    }
    for (const c of claims) {
      if (!(c.claim > 0) || !c.order) continue;
      out.push({ kind: 'Aggregator owes us', date: c.date, location: claimsBranch, party: c.platform, ref: String(c.order), amount: round2(c.claim), status: 'Due', suggested: true });
    }
    for (const v of credits) {
      if (!(v.balance > 0) || !(v.number || v.id)) continue;
      out.push({ kind: 'Supplier', date: v.date, location: null, party: v.vendor, ref: String(v.number || v.id), amount: round2(v.balance), status: 'Due', suggested: true });
    }
    const have = new Set(register.map(refundKey));
    return out.filter(s => !have.has(refundKey(s)));
  }
  // Totals per kind. open: still to be refunded (Due, Requested, and what a
  // Refunded row has not yet returned); refunded; rejected; suggested: not
  // yet recorded. Suggestions are never counted as recorded debts.
  function refundSummary(register = [], suggested = []) {
    const kinds = {};
    REFUND_KINDS.forEach(k => { kinds[k] = { n: 0, recorded: 0, open: 0, refunded: 0, rejected: 0, suggested: 0, oldestOpen: null }; });
    for (const r of register) {
      const k = kinds[r.kind];
      if (!k) continue;
      const amt = +r.amount || 0;
      k.n++; k.recorded += amt;
      if (r.status === 'Rejected') { k.rejected += amt; continue; }
      const back = r.status === 'Refunded' ? Math.min(+r.refunded > 0 ? +r.refunded : amt, amt) : 0;
      k.refunded += back;
      const still = amt - back;
      k.open += still;
      if (still > 0 && (!k.oldestOpen || r.date < k.oldestOpen)) k.oldestOpen = r.date;
    }
    for (const s of suggested) { const k = kinds[s.kind]; if (k) k.suggested += +s.amount || 0; }
    const totals = { open: 0, refunded: 0, rejected: 0, suggested: 0 };
    for (const k of REFUND_KINDS) {
      for (const f of ['recorded', 'open', 'refunded', 'rejected', 'suggested']) kinds[k][f] = round2(kinds[k][f]);
      totals.open += kinds[k].open; totals.refunded += kinds[k].refunded; totals.rejected += kinds[k].rejected; totals.suggested += kinds[k].suggested;
    }
    for (const f of Object.keys(totals)) totals[f] = round2(totals[f]);
    return { kinds, totals };
  }
  function cancelledPaid(orders, dayOf) {
    const m = new Map();
    for (const o of orders) {
      if (!o.cancelled || AGGREGATORS.includes(o.channel)) continue;
      const t = tenderOf(o);
      if (!t) continue;
      const amount = paidOf(o);
      if (!amount) continue;
      const k = `${dayOf(o.receivedAt)}|${o.location}|${t}`;
      const c = m.get(k) || { date: dayOf(o.receivedAt), location: o.location, tender: t, amount: 0, n: 0 };
      c.amount += amount; c.n++;
      m.set(k, c);
    }
    return [...m.values()].map(c => Object.assign(c, { amount: round2(c.amount) }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.location.localeCompare(b.location));
  }

  // Expected payout per order: what the customer paid less the aggregator's
  // costs and the VAT the aggregator adds on its fees. VAT on fees per the
  // verified rates (Finance workbooks, 15 Nov 2026): Careem, Deliveroo and
  // Noon add 5%, and so does Talabat (its tax invoices); Keeta's fees are tax-inclusive. An
  // estimate unless commissionFor gives the bank-settled cost.
  const VAT_ON_FEES = { Careem: VAT, Deliveroo: VAT, Noon: VAT, Talabat: VAT, 'Keeta 2.0': VAT }; // Talabat: its tax invoices add 5% (Sep–Nov 2026); Keeta: fees VAT-inclusive (GTC 6.5), costs are ex-VAT
  function expectedPayout(o, commissionFor) {
    const c = commissionFor(o);
    return paidOf(o) - c * (1 + (VAT_ON_FEES[o.channel] || 0));
  }
  // Aggregator receivables for a window of sales days [from, to]. orders
  // must be the kitchen's whole history (not only the window), because a
  // payout is matched to the sales it pays for, wherever they fall:
  //  - each sales day's expected payout (per channel and branch) can be paid
  //    off once, never more, so a channel's outstanding never goes below zero;
  //  - a payout with a stated period (typed from a statement) pays its own
  //    period's sales first, oldest first, then any older unpaid sales;
  //  - a Zoho transfer (fifo: true) has no real period, because aggregators
  //    pay a week or more late: it pays the oldest unpaid sales up to its
  //    date, as the money left the aggregator's clearing account.
  //  - money beyond every expected payout up to its date (our commission
  //    estimate is a little high, or a statement adjustment) is reported as
  //    `extra`, not set against later sales.
  // Received for the window = what payouts paid towards the window's sales.
  // Overdue = expected for sales older than PAYOUT_DUE_DAYS that no payout
  // has reached at all.
  // dueFor(channel, day) -> { periodFrom, periodEnd, dueOn } (FHCommission.payoutDue):
  // when the contract says the day's sales are paid. With it, every sale in
  // the window is placed as due now / not yet due, sales after the last
  // recorded payout show as `dueUnrecorded` (due by contract, no payout
  // recorded; not Overdue, since the payout may simply not be booked), and
  // Overdue is judged from the contract due date + PAYOUT_GRACE_DAYS.
  // A platform pays both kitchens in one credit (bank settlements, partner
  // portals and payment emails are company-wide), but receivables match
  // payouts per channel and kitchen. Each row marked `companyWide` becomes
  // one row per kitchen:
  //  - by `split` ({ kitchen: amount }) where the platform itemises it (Keeta
  //    Statement of Account, per shop), scaled to the row's total;
  //  - else by each kitchen's expected payout for that channel over the row's
  //    period (`allocated: 'expected'`); a period only one kitchen sold in
  //    goes wholly to it. A row with no sales in its period stays as it is.
  // orders: every kitchen's orders (whole history).
  function splitPayouts(rows, orders, dayOf, commissionFor) {
    const exp = new Map(); // channel -> [{ d, loc, e }]
    for (const o of orders || []) {
      if (o.cancelled || !AGGREGATORS.includes(o.channel)) continue;
      if (!exp.has(o.channel)) exp.set(o.channel, []);
      exp.get(o.channel).push({ d: dayOf(o.receivedAt), loc: o.location, e: expectedPayout(o, commissionFor) });
    }
    const out = [];
    for (const r of rows || []) {
      if (!r.companyWide) { out.push(r); continue; }
      let shares = null, how = 'expected';
      if (r.split && Object.values(r.split).some(v => v > 0)) {
        shares = { ...r.split }; how = 'statement';
      } else {
        const from = r.periodFrom || r.periodTo, to = r.periodTo || r.periodFrom;
        shares = {};
        (exp.get(r.channel) || []).forEach(x => { if (x.d >= from && x.d <= to && x.e > 0) shares[x.loc] = (shares[x.loc] || 0) + x.e; });
      }
      const locs = Object.keys(shares).filter(k => shares[k] > 0);
      const tot = locs.reduce((a, k) => a + shares[k], 0);
      if (!locs.length) { out.push(r); continue; }
      if (locs.length === 1) { out.push({ ...r, location: locs[0], allocated: how }); continue; }
      let left = Math.round((r.received || 0) * 100);
      locs.sort().forEach((k, i) => {
        const cents = i === locs.length - 1 ? left : Math.round((r.received || 0) * 100 * shares[k] / tot);
        left -= cents;
        out.push({ ...r, id: `${r.id}-${k.replace(/\s+/g, '')}`, location: k, received: cents / 100, allocated: how, splitOf: r.received,
          ref: `${r.ref || ''} · ${k} ${shares[k] / tot < 0.01 ? '<1' : Math.round(shares[k] / tot * 100)}% ${how === 'statement' ? 'per the platform statement' : 'by expected payout'}`.trim() });
      });
    }
    return out;
  }
  function receivables(orders, payoutRows, dayOf, commissionFor, from, to, today, dueFor) {
    const inWin = d => (!from || d >= from) && (!to || d <= to);
    const days = new Map(); // channel|location -> [{ d, e, paid }] by date
    for (const o of orders) {
      if (o.cancelled || !AGGREGATORS.includes(o.channel)) continue;
      const k = o.channel + '|' + o.location;
      if (!days.has(k)) days.set(k, new Map());
      const m = days.get(k), d = dayOf(o.receivedAt);
      const x = m.get(d) || { d, e: 0, paid: 0, n: 0 };
      x.e += expectedPayout(o, commissionFor); x.n += 1;
      m.set(d, x);
    }
    const lists = new Map([...days.entries()].map(([k, m]) => [k, [...m.values()].sort((a, b) => a.d.localeCompare(b.d))]));
    const extraBy = new Map();
    // Where each payout's money went, by sales day against [from, to], so money
    // paid in the dates (Payouts Received) ties to money for these sales (Received).
    const paidBy = new Map();
    const prow = ch => paidBy.get(ch) || paidBy.set(ch, { inDates: 0, forThese: 0, forEarlier: 0, forLater: 0, extra: 0, forTheseOutside: 0, other: 0 }).get(ch);
    const bucket = d => (from && d < from ? 'forEarlier' : to && d > to ? 'forLater' : 'forThese');
    const pays = (payoutRows || []).slice().sort((a, b) => String(a.periodTo).localeCompare(String(b.periodTo)) || String(a.receivedOn || '').localeCompare(String(b.receivedOn || '')));
    for (const p of pays) {
      let left = +p.received || 0;
      const list = lists.get(p.channel + '|' + p.location) || [];
      const P = prow(p.channel), paidIn = inWin(String(p.receivedOn || p.periodTo || ''));
      if (paidIn) { P.inDates += left; if (!PAID_SOURCES.includes(p.source)) P.other += left; }
      const note = (d, a) => { const b = bucket(d); if (paidIn) P[b] += a; else if (b === 'forThese') P.forTheseOutside += a; };
      // A negative payout is a clawback: it undoes the newest matched payments, so
      // those sales are owed again. Any part with nothing to undo is kept as extra.
      if (left < 0) {
        for (const x of [...list].reverse()) { if (left >= -0.005) break; const a = Math.min(-left, x.paid); if (a > 0) { x.paid -= a; left += a; x.settled = false; note(x.d, -a); } }
        if (paidIn) P.extra += left;
        if (left < -0.005) extraBy.set(p.channel, (extraBy.get(p.channel) || 0) + left);
        continue;
      }
      const take = ok => { for (const x of list) { if (left <= 0.005) break; if (!ok(x)) continue; const a = Math.min(left, x.e - x.paid); if (a > 0) { x.paid += a; left -= a; note(x.d, a); } } };
      // A platform's own credit for a stated period (bank, mailbox, portal) settles
      // that run: whatever it left unpaid is short-paid (our cost estimate was
      // low), not money still to come. Typed and Zoho payouts may be partial.
      if (!p.fifo && p.received > 0 && PAID_SOURCES.includes(p.source)) list.forEach(x => { if (x.d >= p.periodFrom && x.d <= p.periodTo) x.settled = true; });
      if (!p.fifo) take(x => x.d >= p.periodFrom && x.d <= p.periodTo);
      take(x => x.d <= p.periodTo);
      if (paidIn) P.extra += left;
      if (left > 0.005) extraBy.set(p.channel, (extraBy.get(p.channel) || 0) + left);
    }
    // Payouts are only known up to each channel's (and kitchen's) last
    // recorded payout: Zoho's bookkeeping stopped on 7 Oct 2026 and Jaddaf's
    // payouts were never in Zoho. Sales after that day are "not tracked"
    // (left out of expected, outstanding, overdue and collection), and
    // overdue is judged as of that day, not today: a sale paid by a transfer
    // nobody booked is not overdue.
    const lastPay = new Map();
    for (const p of pays) { const k = p.channel + '|' + p.location, d = String(p.receivedOn || p.periodTo || ''); if (d > (lastPay.get(k) || '')) lastPay.set(k, d); }
    const cutOf = d => (d ? new Date(Date.parse(d + 'T00:00:00Z') - PAYOUT_DUE_DAYS * DAY).toISOString().slice(0, 10) : '');
    const byChannel = new Map();
    const row = ch => byChannel.get(ch) || byChannel.set(ch, { channel: ch, expected: 0, received: 0, short: 0, unsettled: 0, overdue: 0, extra: 0, untracked: 0, trackedTo: null, dueUnrecorded: 0, notYetDue: 0, notYetDueUntracked: 0, next: new Map() }).get(ch);
    let expected = 0, overdue = 0, received = 0, short = 0, untracked = 0, dueUnrecorded = 0, notYetDue = 0, notYetDueUntracked = 0;
    const nextAll = new Map();
    // Each contract payout period (per channel and kitchen) adds up its own
    // sales and the payouts matched to them above, so the table can show
    // what was received for each period and what is still to come.
    const periodBy = new Map();
    for (const [k, list] of lists) {
      const ch = k.split('|')[0];
      const known = lastPay.get(k) || '';
      const asOf = known && today && today < known ? today : known;
      const dueCut = cutOf(asOf);
      for (const x of list) {
        if (!inWin(x.d)) continue;
        const c = row(ch);
        if (known && (!c.trackedTo || known > c.trackedTo)) c.trackedTo = known;
        const due = dueFor ? dueFor(ch, x.d) : null;
        const tracked = !(!known || (x.d > known && x.paid <= 0.005));
        if (due) {
          const loc = k.split('|')[1], pk = [ch, loc, due.periodFrom].join('|');
          const P = periodBy.get(pk) || periodBy.set(pk, { channel: ch, location: loc, from: due.periodFrom, to: due.periodEnd, dueOn: due.dueOn, judged: due.contracted !== false, expected: 0, received: 0, short: 0, untracked: 0, orders: 0, asOf, today }).get(pk);
          P.orders += x.n;
          if (tracked) { P.expected += x.e; P.received += x.paid; if (x.settled) P.short += Math.max(0, x.e - x.paid); } else P.untracked += x.e;
        }
        if (due && today && due.dueOn > today && x.paid <= 0.005 && !x.settled) {
          // Not due yet under the contract, tracked or not.
          // A tracked sale is also in outstanding; only the untracked part
          // adds to the balance (notYetDueUntracked, used by DSO).
          c.notYetDue += x.e; notYetDue += x.e;
          if (!tracked) { c.notYetDueUntracked += x.e; notYetDueUntracked += x.e; }
          c.next.set(due.dueOn, (c.next.get(due.dueOn) || 0) + x.e);
          nextAll.set(due.dueOn, (nextAll.get(due.dueOn) || 0) + x.e);
        }
        if (!tracked) {
          c.untracked += x.e; untracked += x.e;
          if (due && due.contracted !== false && today && due.dueOn <= today) { c.dueUnrecorded += x.e; dueUnrecorded += x.e; }
          continue;
        }
        expected += x.e; c.expected += x.e;
        received += x.paid; c.received += x.paid;
        if (x.settled) { const s = Math.max(0, x.e - x.paid); short += s; c.short += s; continue; }
        if (x.paid <= 0.005) {
          c.unsettled += x.e;
          const late = due ? (due.contracted !== false && asOf && addDaysIso(due.dueOn, PAYOUT_GRACE_DAYS) < asOf) : (dueCut && x.d < dueCut);
          if (late) { c.overdue += x.e; overdue += x.e; }
        }
      }
    }
    const firstOf = m => { const d = [...m.keys()].sort()[0]; return d ? { date: d, amount: round2(m.get(d)) } : null; };
    for (const [ch, P] of paidBy) if (Math.abs(P.inDates) > 0.005 || Math.abs(P.forTheseOutside) > 0.005) row(ch);
    const paidOf = P => Object.fromEntries(Object.entries(P || {}).map(([k, v]) => [k, round2(v)]));
    const paidAll = {};
    for (const P of paidBy.values()) for (const [k, v] of Object.entries(P)) paidAll[k] = (paidAll[k] || 0) + v;
    // Extra money shows with the channel when the window reaches its payouts.
    for (const p of pays) if (extraBy.has(p.channel) && inWin(p.periodTo)) { row(p.channel).extra = extraBy.get(p.channel); }
    const channels = [...byChannel.values()].map(c => ({ channel: c.channel, expected: round2(c.expected), received: round2(c.received), outstanding: round2(Math.max(0, c.expected - c.received - c.short)), short: round2(c.short), unsettled: round2(c.unsettled), overdue: round2(c.overdue), extra: round2(c.extra), untracked: round2(c.untracked), trackedTo: c.trackedTo, expectedAll: round2(c.expected + c.untracked), dueUnrecorded: round2(c.dueUnrecorded), notYetDue: round2(c.notYetDue), notYetDueUntracked: round2(c.notYetDueUntracked), nextDue: firstOf(c.next), paid: paidOf(paidBy.get(c.channel) || prow(c.channel)) }))
      .sort((a, b) => b.expectedAll - a.expectedAll);
    const tracked = [...lastPay.values()].sort();
    // Status per period, from what was matched to its sales.
    const periods = [...periodBy.values()].map(P => {
      const remaining = Math.max(0, P.expected - P.received - P.short);
      const late = !!(P.asOf && addDaysIso(P.dueOn, PAYOUT_GRACE_DAYS) < P.asOf);
      let status;
      if (P.expected <= 0.005 && P.untracked > 0) status = !P.judged ? 'Not tracked' : (P.today && P.dueOn <= P.today ? 'Due, not recorded' : 'Not yet due');
      else if (remaining <= 0.005) status = P.short > 0.005 ? 'Short-paid' : 'Received';
      else if (!P.judged) status = P.received > 0.005 ? 'Part received' : 'Expected';
      else if (P.today && P.dueOn > P.today) status = P.received > 0.005 ? 'Part received' : 'Not yet due';
      else status = late ? 'Overdue' : (P.received > 0.005 ? 'Part received' : 'Due');
      return { channel: P.channel, location: P.location, from: P.from, to: P.to, dueOn: P.dueOn, orders: P.orders, expected: round2(P.expected), received: round2(Math.min(P.received, P.expected)), short: round2(P.short), remaining: round2(remaining), untracked: round2(P.untracked), status, judged: P.judged };
    }).sort((a, b) => String(b.dueOn).localeCompare(String(a.dueOn)) || a.channel.localeCompare(b.channel) || a.location.localeCompare(b.location));
    return { periods, expected: round2(expected), received: round2(received), outstanding: round2(Math.max(0, expected - received - short)), short: round2(short), overdue: round2(overdue), collection: expected ? received / expected : null, untracked: round2(untracked), trackedTo: tracked.length ? tracked[tracked.length - 1] : null, expectedAll: round2(expected + untracked), dueUnrecorded: round2(dueUnrecorded), notYetDue: round2(notYetDue), notYetDueUntracked: round2(notYetDueUntracked), nextDue: firstOf(nextAll), channels, paid: paidOf(paidAll) };
  }

  // Cost of goods for [from, to], per branch and category. For a calendar
  // month fully inside the window, a category counted at the end of that
  // month AND at the end of the month before uses
  //   used = opening (last month's count) + purchases − closing (this month's count);
  // any other category or month counts its purchases as used ("purchases
  // basis"). Food & beverage make COGS; packaging is worked out the same way
  // and reported on its own; cleaning is only in Total Purchases.
  // docs: { 'YYYY-MM': procDoc }.
  // opts.estimateRate with opts.netByLocMonth ({ 'Branch|YYYY-MM': Net Sales
  // in the window }): a branch-month in the window with no food purchases and
  // no food counts is estimated as rate × its Net Sales (row "Food (estimate)",
  // basis "estimate"), so cost of goods is never silently zero. Packaging is
  // not estimated.
  // Part of a month: deliveries are lumpy (nothing bought on most days), so
  // with opts.netWholeLocMonth ({ 'Branch|YYYY-MM': that month's whole Net
  // Sales }) a part-month window gets the WHOLE month's cost of goods shared
  // out by its share of the month's sales: a day carries the month's food
  // cost %. Total Purchases and the purchase list stay what was bought in
  // the window. Full months in the window are worked out as they are.
  // Purchases that are not a cost of goods (cleaning supplies, and non-food
  // Zoho booked to cost of goods), as read-only Office & Supplies expense rows
  // for Operating Profit and the P&L (G&A), one per line. Without them these
  // costs were in neither cost of goods nor expenses (AED 3–4K a month).
  function nonFoodExpenseRows(purchases, from, to, locs) {
    return (purchases || []).filter(p => notCogs(p.category) && (!from || p.date >= from) && (!to || p.date <= to) && (!locs || locs.includes(p.location)))
      .map(p => ({ id: 'nf-' + p.id, source: 'zoho', readOnly: true, nonFood: true, date: p.date, location: p.location, month: String(p.date).slice(0, 7), category: 'Office & Supplies', vendor: p.supplier,
        account: p.category === NONFOOD_CAT ? 'Cost of goods (non-food)' : 'Cleaning supplies (purchases)',
        note: (p.item || '') + (p.category === NONFOOD_CAT ? ': booked to cost of goods in Zoho, not food' : ': cleaning supplies, not a cost of goods'), amount: round2((p.qty || 0) * (p.unitCost || 0)) }));
  }
  function cogs(docs, from, to, location, opts) {
    const whole = opts && opts.netWholeLocMonth;
    if (!whole || !from || !to) return cogsCore(docs, from, to, location, opts);
    const locs = location && location !== 'All' ? (Array.isArray(location) ? location : [location]) : BRANCHES;
    const actual = cogsCore(docs, from, to, location, null); // purchases bought in the window
    const rows = new Map();
    const add = (r, f, allocated) => {
      const k = r.location + '|' + r.category;
      const c = rows.get(k) || { location: r.location, category: r.category, bought: 0, open: 0, close: 0, used: 0, counted: 0, uncounted: 0, kinds: new Set(), estMonths: [], allocated: false };
      c.bought += r.bought * f; c.open += r.open * f; c.close += r.close * f; c.used += r.used * f;
      c.counted += r.counted || 0; c.uncounted += (r.uncounted || 0) * f; c.kinds.add(r.basis);
      if (r.estMonths) c.estMonths = c.estMonths.concat(r.estMonths);
      if (allocated) c.allocated = true;
      rows.set(k, c);
    };
    for (const m of monthsBetween(from.slice(0, 7), to.slice(0, 7))) {
      const mStart = m + '-01', mEnd = `${m}-${String(daysInMonth(m)).padStart(2, '0')}`;
      const a = from > mStart ? from : mStart, b = to < mEnd ? to : mEnd;
      if (a === mStart && b === mEnd) {
        cogsCore(docs, a, b, locs, opts).detail.forEach(r => add(r, 1, false));
        continue;
      }
      // Whole month, then each branch's share of it by Net Sales (by days if no sales).
      const monthOpts = Object.assign({}, opts, { netByLocMonth: Object.fromEntries(locs.map(l => [l + '|' + m, whole[l + '|' + m] || 0])) });
      const full = cogsCore(docs, mStart, mEnd, locs, monthOpts);
      const days = (Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY + 1;
      const share = {};
      locs.forEach(l => {
        const w = whole[l + '|' + m] || 0, part = (opts.netByLocMonth || {})[l + '|' + m] || 0;
        share[l] = w > 0 ? Math.min(1, part / w) : days / daysInMonth(m);
      });
      full.detail.forEach(r => add(r, share[r.location] || 0, share[r.location] < 1));
    }
    const detail = [...rows.values()].map(c => ({
      location: c.location, category: c.category, bought: round2(c.bought), open: round2(c.open), close: round2(c.close), used: round2(c.used),
      counted: c.counted, uncounted: c.uncounted, estMonths: c.estMonths, allocated: c.allocated,
      basis: c.kinds.size === 1 ? [...c.kinds][0] : 'mixed'
    })).filter(r => r.used || r.bought || r.counted)
      .sort((a, b) => a.location.localeCompare(b.location) || CAT_ORDER.indexOf(a.category) - CAT_ORDER.indexOf(b.category));
    const usedOf = cats => round2(detail.filter(r => cats.includes(r.category)).reduce((t, r) => t + r.used, 0));
    const scope = detail.filter(r => !notCogs(r.category));
    const kinds = new Set(scope.map(r => r.basis));
    return Object.assign({}, actual, {
      detail, foodCogs: usedOf(FOOD_CATS.concat([ESTIMATE_CAT])), packaging: usedOf(['Packaging']), estimated: usedOf([ESTIMATE_CAT]),
      // Food cost of goods of the given kitchens only: stock days and turnover
      // set a count against the cost of the kitchens that count covers.
      foodCogsOf: ls => round2(detail.filter(r => (ls || []).includes(r.location) && FOOD_CATS.concat([ESTIMATE_CAT]).includes(r.category)).reduce((t, r) => t + r.used, 0)),
      basis: kinds.size === 1 ? [...kinds][0] : kinds.size ? 'mixed' : 'purchases',
      allocated: detail.some(r => r.allocated)
    });
  }
  function cogsCore(docs, from, to, location, opts) {
    const locs = location && location !== 'All' ? (Array.isArray(location) ? location : [location]) : BRANCHES;
    const inRange = d => (!from || d >= from) && (!to || d <= to);
    const lineTotal = p => round2((p.qty || 0) * (p.unitCost || 0));
    const purchases = [];
    Object.values(docs || {}).forEach(doc => ((doc && doc.purchases) || []).forEach(p => { if (locs.includes(p.location) && inRange(p.date)) purchases.push(p); }));
    const byCat = {};
    PURCHASE_CATS.forEach(c => { byCat[c] = 0; });
    purchases.forEach(p => { byCat[p.category] = (byCat[p.category] || 0) + lineTotal(p); });
    const countOf = (m, loc, cat) => {
      const r = ((docs[m] && docs[m].stock) || []).filter(s => s.location === loc && s.category === cat);
      return r.length ? r.reduce((s, x) => s + x.closingValue, 0) : null;
    };
    // Per branch|category: purchases, stock change (opening − closing) over
    // counted months, and whether any of its purchases stay on purchases basis.
    const detail = new Map();
    const cell = (loc, cat) => detail.get(loc + '|' + cat) || detail.set(loc + '|' + cat, { location: loc, category: cat, bought: 0, open: 0, close: 0, counted: 0, uncounted: 0 }).get(loc + '|' + cat);
    purchases.forEach(p => { cell(p.location, p.category).bought += lineTotal(p); });
    const counted = new Set();
    const months = from && to ? monthsBetween(from.slice(0, 7), to.slice(0, 7)) : [];
    for (const m of months) {
      const full = from <= m + '-01' && to >= `${m}-${String(daysInMonth(m)).padStart(2, '0')}`;
      if (!full) continue;
      for (const loc of locs) for (const cat of FOOD_CATS.concat(['Packaging'])) {
        const close = countOf(m, loc, cat), open = countOf(addMonths(m, -1), loc, cat);
        if (close == null || open == null) continue;
        const c = cell(loc, cat);
        c.open += open; c.close += close; c.counted++;
        counted.add(m + '|' + loc + '|' + cat);
      }
    }
    purchases.forEach(p => { if (!counted.has(p.date.slice(0, 7) + '|' + p.location + '|' + p.category)) cell(p.location, p.category).uncounted += lineTotal(p); });
    // Estimates for branch-months with nothing entered.
    const rate = opts && opts.estimateRate, net = (opts && opts.netByLocMonth) || {};
    if (rate > 0) {
      const hasFood = new Set();
      purchases.forEach(p => { if (FOOD_CATS.includes(p.category)) hasFood.add(p.location + '|' + p.date.slice(0, 7)); });
      counted.forEach(k => { const [m, loc, cat] = k.split('|'); if (FOOD_CATS.includes(cat)) hasFood.add(loc + '|' + m); });
      for (const m of months) for (const loc of locs) {
        const sales = net[loc + '|' + m] || 0;
        if (hasFood.has(loc + '|' + m) || sales <= 0) continue;
        const c = cell(loc, ESTIMATE_CAT);
        c.estimated = (c.estimated || 0) + rate * sales;
        c.estMonths = (c.estMonths || []).concat([m]);
      }
    }
    const rows = [...detail.values()].map(c => c.category === ESTIMATE_CAT ? Object.assign(c, { used: round2(c.estimated), basis: 'estimate' }) : Object.assign(c, {
      bought: round2(c.bought), open: round2(c.open), close: round2(c.close),
      used: round2(c.bought + c.open - c.close),
      basis: notCogs(c.category) ? 'not in COGS' : c.counted && c.uncounted > 0.004 ? 'mixed' : c.counted ? 'stock' : 'purchases'
    })).sort((a, b) => a.location.localeCompare(b.location) || CAT_ORDER.indexOf(a.category) - CAT_ORDER.indexOf(b.category));
    const usedOf = cats => round2(rows.filter(r => cats.includes(r.category)).reduce((s, r) => s + r.used, 0));
    const scope = rows.filter(r => !notCogs(r.category) && (r.bought || r.counted || r.basis === 'estimate'));
    const kinds = new Set(scope.map(r => r.basis));
    const estimated = usedOf([ESTIMATE_CAT]);
    // Closing stock: food & beverage in the latest month in the window with a count.
    // Closing stock is every kitchen counted. Opening, and closingMatched
    // beside it, cover only kitchens counted at both ends (stockPartial when
    // one was counted at one end only), so turnover never sets one kitchen's
    // opening against two kitchens' closing.
    // Only counts taken by the range's end: a month-end inside the range, or
    // the one just before it (Nov 1–15 shows the 31 Oct count, not 30 Nov's).
    let closing = null, closingMonth = null, opening = null, closingMatched = null, stockPartial = false;
    let closingLocs = [], matchedLocs = [];
    const sumAt = (m, l) => { let t = null; FOOD_CATS.forEach(c => { const v = countOf(m, l, c); if (v != null) t = (t || 0) + v; }); return t; };
    const endKey = m => `${m}-${String(daysInMonth(m)).padStart(2, '0')}`;
    const stockMonths = (from ? [addMonths(from.slice(0, 7), -1)] : []).concat(months.filter(m => !to || endKey(m) <= to));
    for (const m of stockMonths.slice().reverse()) {
      const vals = locs.map(l => sumAt(m, l));
      if (vals.some(v => v != null)) { closing = round2(vals.reduce((a, v) => a + (v || 0), 0)); closingMonth = m; closingLocs = locs.filter((l, i) => vals[i] != null); break; }
    }
    if (closingMonth) {
      const prevM = addMonths(closingMonth, -1);
      const both = locs.filter(l => sumAt(closingMonth, l) != null && sumAt(prevM, l) != null);
      const counted = locs.filter(l => sumAt(closingMonth, l) != null || sumAt(prevM, l) != null);
      matchedLocs = both;
      if (both.length) {
        opening = round2(both.reduce((a, l) => a + sumAt(prevM, l), 0));
        closingMatched = round2(both.reduce((a, l) => a + sumAt(closingMonth, l), 0));
        stockPartial = both.length < counted.length;
      }
    }
    return {
      purchases, lineTotal, detail: rows,
      total: round2(PURCHASE_CATS.reduce((s, c) => s + byCat[c], 0)),
      food: round2(FOOD_CATS.reduce((s, c) => s + byCat[c], 0)),
      cleaning: round2(byCat['Cleaning & Disposables']),
      byCat: Object.fromEntries(Object.entries(byCat).map(([k, v]) => [k, round2(v)])),
      foodCogs: usedOf(FOOD_CATS.concat([ESTIMATE_CAT])), packaging: usedOf(['Packaging']), estimated,
      basis: kinds.size === 1 ? [...kinds][0] : kinds.size ? 'mixed' : 'purchases',
      closing, closingMonth, opening, closingMatched, stockPartial, closingLocs, matchedLocs,
      foodCogsOf: ls => round2(rows.filter(r => (ls || []).includes(r.location) && FOOD_CATS.concat([ESTIMATE_CAT]).includes(r.category)).reduce((t, r) => t + r.used, 0))
    };
  }

  // ---------- items: the same product across suppliers ----------
  // Zoho keeps each supplier's product as its own item, so "the same item" is
  // matched by name, strictly: only case, punctuation, brackets, pack sizes and
  // counts ("400GM", "5KG", "x20", "1X6") and plural endings are ignored.
  // Similar names are never merged ("Cherry Tomato" stays apart from "Tomato").
  function itemKey(name) {
    return String(name || '').toLowerCase()
      .replace(/\(.*?\)/g, ' ')
      .replace(/\b\d+(\.\d+)?\s*(kgs?|grms?|gms?|gr|g|ltrs?|lt|liters?|litres?|l|ml|oz|pcs|pc|pkts?|x|cm|mm|inch)\b/g, ' ')
      .replace(/\b\d+\s*x\s*\d+\b|\bx\s*\d+\b|\b\d+(\.\d+)?\b/g, ' ')
      .replace(/[^a-z ]+/g, ' ')
      .split(/\s+/).filter(Boolean)
      .map(w => (w.length > 3 ? w.replace(/oes$/, 'o').replace(/([^s])es$/, '$1').replace(/([^s])s$/, '$1') : w))
      .join(' ');
  }
  // Lump-sum lines with no real item name ("COGS", "Packaging", "Cost of
  // Goods Sold", no description): kept in every total, never an item.
  const GENERIC_KEYS = new Set(['', 'cog', 'cogs', 'packaging', 'packaging material', 'cost of good sold', 'cost of goods sold', 'no description', 'food', 'item', 'item', 'purchase', 'material']);
  // Supplier summary lines name no items either ("FOODSTUFF SUPPLY (SEE
  // SOURCE INVOICE)", "… PER VENDOR SOA (PO-362)", "BALANCE OF INVOICE LINES").
  const SUMMARY_LINE = /foodstuff supply|see (source |mnm |safco )?(invoice|statement)|per vendor soa|statement of a(ccount)?|balance of invoice lines|invoice image/i;
  const isGenericLine = row => !!(row && row.credit) || GENERIC_KEYS.has(itemKey(row && row.item)) || /^\(no description\)$/i.test(String(row && row.item || '').trim()) || SUMMARY_LINE.test(String(row && row.item || ''));
  // Why a line is still in Other Food (it stays there, so cost of goods
  // matches Zoho): a lump sum whose supplier has no itemised history, freight
  // or an invoice adjustment, something that is not food but was booked to a
  // cost-of-goods account, or a food name the word list does not know.
  const OTHER_FOOD_REASONS = ['No item names on the bill', 'Freight & invoice adjustments', 'Not food, booked to cost of goods', 'Item name not recognised'];
  // Not food by its name (services, equipment) or its supplier (uniforms, testing labs).
  const isNonFood = row => /\bamc\b|equipment|maintenance|service|repair|installation|rental|calibration|printer/i.test(String(row && row.item || '')) ||
    /uniform|security|safety|equipment|fixing|stationer|printing|laborator|testing/i.test(String(row && row.supplier || ''));
  function otherFoodReason(row) {
    const n = String(row && row.item || '');
    if (row && row.credit) return OTHER_FOOD_REASONS[1];
    if (/freight|transport|delivery charge|adjustment|round(ing)? ?off|discount/i.test(n)) return OTHER_FOOD_REASONS[1];
    if (isNonFood(row)) return OTHER_FOOD_REASONS[2];
    if (isGenericLine(row)) return OTHER_FOOD_REASONS[0];
    return OTHER_FOOD_REASONS[3];
  }
  const unitKey = u => String(u || 'unit').trim().toLowerCase() || 'unit';
  // The pack size written in a name ("400GM", "5 LITER", "20*30", "(x20)"),
  // normalised: "400g", "5l", "20x30", "x20"; '' when the name has none.
  // Matching ignores it, but prices and quantities are kept per unit AND pack
  // size, so a 20x30 bag is never priced against a 40x50 one, nor a 400 g
  // pack against an unsized one.
  const SIZE_UNIT = { kg: 'kg', kgs: 'kg', g: 'g', gm: 'g', gms: 'g', gr: 'g', grm: 'g', grms: 'g', l: 'l', lt: 'l', ltr: 'l', ltrs: 'l', liter: 'l', liters: 'l', litre: 'l', litres: 'l', ml: 'ml', oz: 'oz', cm: 'cm', mm: 'mm', inch: 'in' };
  function packOf(name) {
    const s = String(name || '').toLowerCase();
    const re = /(\d+(?:\.\d+)?\s*(?:[*x\u00d7]\s*\d+(?:\.\d+)?)+(?:\s*(?:kgs?|grms?|gms?|gr|g|ltrs?|lt|liters?|litres?|l|ml)\b)?)|(\d+(?:\.\d+)?)\s*(kgs?|grms?|gms?|gr|g|ltrs?|lt|liters?|litres?|l|ml|oz|cm|mm|inch)\b|\bx\s*(\d+)\b/g;
    const out = [];
    let m;
    while ((m = re.exec(s))) {
      if (m[1]) out.push(m[1].replace(/\s+/g, '').replace(/[*\u00d7]/g, 'x'));
      // "6/1 KGS" is six packs of 1 kg: never read as a 1 kg pack.
      // Kept as "6/1kg" (not "6x1kg") so the size reader still refuses it as too loose to read.
      else if (m[3]) { const per = /(\d+(?:\.\d+)?)\s*\/\s*$/.exec(s.slice(0, m.index)); out.push((per ? per[1] + '/' : '') + (+m[2]) + SIZE_UNIT[m[3]]); }
      else if (m[4]) out.push('x' + m[4]);
    }
    return out.join(' ');
  }
  const unitPack = p => { const pk = packOf(p.item); return unitKey(p.unit) + (pk ? ' \u00b7 ' + pk : ''); };
  // ---------- suppliers by location (Procurement & Sales) ----------
  // Purchase lines already narrowed to the dates and branches -> one row per
  // supplier with spend, bills (distinct invoice numbers), lines and last
  // purchase per kitchen, and the items bought from it per kitchen. Supplier
  // spellings are merged on case and punctuation only ("AL AIN FARMS" =
  // "Al Ain Farms."); the name shown is the spelling with the most spend.
  // Items group like Items Bought (itemKey + unit and pack size); lump-sum
  // lines stay in the totals under "Other lines".
  const supplierKey = n => String(n || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  function supplierMatrix(purchases, kitchens) {
    const ks = (kitchens && kitchens.length ? kitchens : BRANCHES).slice();
    const lineTotal = p => round2((p.qty || 0) * (p.unitCost || 0));
    const blank = () => ({ spend: 0, bills: new Set(), lines: 0, last: '' });
    const sup = new Map();
    const byKitchen = Object.fromEntries(ks.map(k => [k, 0]));
    let total = 0;
    // Credit lines (returns, discounts: negative, `credit`) are in the totals,
    // so the matrix adds up to Total Purchases; they never set an item's price.
    const sorted = (purchases || []).filter(p => ks.includes(p.location) && p.qty > 0 && (p.unitCost >= 0 || p.credit))
      .slice().sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.id).localeCompare(String(b.id)));
    for (const p of sorted) {
      const key = supplierKey(p.supplier) || '(none)', spend = lineTotal(p), k = p.location;
      let s = sup.get(key);
      if (!s) { s = { key, names: {}, total: 0, cells: Object.fromEntries(ks.map(x => [x, blank()])), items: new Map(), last: '' }; sup.set(key, s); }
      s.names[p.supplier || '(no supplier)'] = (s.names[p.supplier || '(no supplier)'] || 0) + spend;
      s.total += spend; total += spend; byKitchen[k] += spend;
      const c = s.cells[k];
      c.spend += spend; c.lines++; c.bills.add(String(p.invoiceNo || p.billId || p.date)); if (p.date > c.last) c.last = p.date;
      if (p.date > s.last) s.last = p.date;
      const generic = isGenericLine(p);
      const ik = generic ? '~other' : itemKey(p.item) + '|' + unitPack(p);
      let it = s.items.get(ik);
      if (!it) { it = { key: ik, generic, names: {}, unit: generic ? '' : unitPack(p), total: 0, cells: {} }; s.items.set(ik, it); }
      it.names[p.item] = (it.names[p.item] || 0) + spend;
      it.total += spend;
      const ic = it.cells[k] = it.cells[k] || { qty: 0, spend: 0, latest: null, latestDate: '' };
      ic.spend += spend;
      if (!p.credit) { ic.qty += p.qty; if (p.date >= ic.latestDate) { ic.latest = p.unitCost; ic.latestDate = p.date; } }
    }
    const top = o => Object.entries(o).sort((a, b) => b[1] - a[1])[0][0];
    const suppliers = [...sup.values()].map(s => ({
      key: s.key, name: top(s.names), names: Object.keys(s.names), total: round2(s.total), share: total ? s.total / total : 0, last: s.last,
      cells: Object.fromEntries(ks.map(k => [k, { spend: round2(s.cells[k].spend), bills: s.cells[k].bills.size, lines: s.cells[k].lines, last: s.cells[k].last }])),
      items: [...s.items.values()].map(it => ({
        key: it.key, generic: it.generic, name: it.generic ? 'Bill lines with no item name' : top(it.names), unit: it.unit, total: round2(it.total),
        cells: Object.fromEntries(Object.entries(it.cells).map(([k, c]) => [k, { qty: Math.round(c.qty * 1000) / 1000, spend: round2(c.spend), avg: c.qty ? Math.round((c.spend / c.qty) * 10000) / 10000 : null, latest: c.latest, latestDate: c.latestDate }]))
      })).sort((a, b) => (a.generic - b.generic) || b.total - a.total)
    })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
    suppliers.forEach(s => { s.itemCount = s.items.filter(i => !i.generic).length; });
    return { kitchens: ks, total: round2(total), byKitchen: Object.fromEntries(ks.map(k => [k, round2(byKitchen[k])])), suppliers };
  }
  // ---------- supplier terms and the approved price list ----------
  // Two reference sheets from the procurement team (Drive, read 5 Dec 2026):
  // the Supplier Payment Tracker's "Supplier Terms Master" (credit limit,
  // terms, security cheque) and the Master Price List (each item's quotes
  // from up to 3 suppliers). Uploaded on Procurement & Sales; stored as
  // supplier_terms.json / price_list.json (REF_KEYS), with ref_index.json
  // holding their save times. Cheque numbers are never kept: only the
  // security cheque's amount and whether a PDC was given.
  const REF_KEYS = { terms: 'supplier_terms.json', prices: 'price_list.json', items: 'inventory_master.json', recipes: 'recipes.json', menu_costs: 'menu_costs.json' };
  const REF_INDEX_KEY = 'ref_index.json';
  const REF_MAX = { terms: 500, prices: 3000, items: 1000, recipes: 5000, menu_costs: 500 };
  // Supplier names differ between Zoho, the tracker and the price list
  // ("M.H. ENTERPRISES (L.L.C.)", "MH Enterprises L.L.C", "MH"): dots are
  // dropped, then legal and trade words, then plurals.
  const PARTY_NOISE = new Set(['llc', 'pjsc', 'psc', 'fz', 'fze', 'fzco', 'fzc', 'llp', 'co', 'company', 'trading', 'tr', 'general', 'gen', 'est', 'establishment', 'the', 'and', 'sp', 'dmcc', 'international', 'intl', 'industry', 'industries', 'foodstuff', 'foodstuffs', 'food', 'foods', 'store', 'stores', 'department']);
  function partyKey(name) {
    return String(name || '').toLowerCase().replace(/\./g, '').replace(/&/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/)
      .filter(w => w && !PARTY_NOISE.has(w)).map(w => (w.length > 3 ? w.replace(/([^s])s$/, '$1') : w)).join(' ');
  }
  // Same supplier: same key, or one key is the other's first words ("mh" = "mh enterprise").
  function sameParty(a, b) {
    const x = partyKey(a), y = partyKey(b);
    if (!x || !y) return false;
    if (x === y) return true;
    const [s, l] = x.length <= y.length ? [x, y] : [y, x];
    return s.length >= 2 && (l + ' ').startsWith(s + ' ');
  }
  // A Date from SheetJS (cellDates) is built in the reader's own time zone and
  // can sit a few seconds before midnight (29 Nov 23:59:48 for 30 Nov), so
  // round to the minute and read the local date; toISOString gave the day
  // before in Dubai.
  const localDay = d => { const t = new Date(Math.round(d.getTime() / 60e3) * 60e3); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
  const cellText = v => (v == null ? '' : v instanceof Date ? localDay(v) : String(v)).replace(/\s+/g, ' ').trim();
  const cellNum = v => { if (typeof v === 'number') return isFinite(v) ? v : null; const n = parseFloat(String(v == null ? '' : v).replace(/,/g, '')); return isFinite(n) ? n : null; };
  // A count must be a plain number: "2x6" or "12 pcs" is not counted (null), never read as 2 or 12.
  const countQty = v => { if (typeof v === "number") return isFinite(v) ? v : null; const s = String(v == null ? "" : v).replace(/,/g, "").trim(); return /^-?\d+(\.\d+)?$/.test(s) ? +s : null; };
  // The header row (the first holding every test) and a column finder.
  function headerOf(rows, tests) {
    const at = (rows || []).findIndex(r => Array.isArray(r) && tests.every(t => r.some(c => t.test(cellText(c)))));
    if (at < 0) return null;
    const h = rows[at].map(cellText);
    return { at, col: re => h.findIndex(c => re.test(c)) };
  }
  // Rows of the "Supplier Terms Master" sheet (array of arrays) -> terms.
  function parseSupplierTerms(rows) {
    const h = headerOf(rows, [/^supplier name$/i, /credit limit/i, /terms/i]);
    if (!h) return { error: 'No header row with Supplier Name, Credit Limit and Payment Terms' };
    const c = { name: h.col(/^supplier name$/i), limit: h.col(/credit limit/i), terms: h.col(/terms/i), sc: h.col(/security cheque|sc \/ pdc/i), pdc: h.col(/pdc cheque|sc \/ pdc/i), status: h.col(/status/i) };
    const out = [];
    rows.slice(h.at + 1).forEach(r => {
      const supplier = cellText(r[c.name]);
      if (!supplier || /^total/i.test(supplier)) return;
      const terms = c.terms >= 0 ? cellText(r[c.terms]) : '';
      const creditLimit = c.limit >= 0 ? cellNum(r[c.limit]) : null;
      if (!terms && !creditLimit) return;
      const days = /(\d+)\s*-?\s*days?/i.exec(terms);
      const sc = c.sc >= 0 ? cellText(r[c.sc]) : '';
      const scAmt = /AED\s*([\d,]+(?:\.\d+)?)\s*security/i.exec(sc);
      const pdc = c.pdc >= 0 ? cellText(r[c.pdc]) : '';
      out.push({
        supplier: supplier.slice(0, 120), terms: terms.slice(0, 80), creditLimit: creditLimit > 0 ? creditLimit : null,
        creditDays: days ? +days[1] : null, basis: /soa/i.test(terms) ? 'soa' : /end of (the )?month|month.?end/i.test(terms) ? 'month-end' : /deliver/i.test(terms) ? 'delivery' : terms ? 'invoice' : null,
        security: scAmt ? cellNum(scAmt[1]) : null, pdc: /chq|cheque|pdc/i.test(pdc), status: c.status >= 0 ? cellText(r[c.status]).slice(0, 40) : ''
      });
    });
    return out.length ? { rows: out } : { error: 'No suppliers with terms or a credit limit under the header' };
  }
  // Rows of a price-list sheet -> items with up to 3 supplier quotes. The
  // lowest price and recommended supplier are worked out from the quotes
  // (in the master file those columns are formulas without saved values).
  function parsePriceList(rows) {
    const h = headerOf(rows, [/^item description$/i, /^1st supplier/i]);
    if (!h) return { error: 'No header row with ITEM DESCRIPTION and 1st SUPPLIER' };
    const c = { cat: h.col(/^category$/i), code: h.col(/item code/i), item: h.col(/^item description$/i), pack: h.col(/spec|packing/i), status: h.col(/status|remarks/i), rec: h.col(/recommended supplier/i) };
    const q = [[h.col(/^1st supplier/i), h.col(/^price 1/i)], [h.col(/^2nd supplier/i), h.col(/^price 2/i)], [h.col(/^3rd supplier/i), h.col(/^price 3/i)]].filter(([s, p]) => s >= 0 && p >= 0);
    const out = [];
    rows.slice(h.at + 1).forEach(r => {
      const item = cellText(r[c.item]);
      if (!item) return;
      const quotes = q.map(([s, p]) => ({ supplier: cellText(r[s]).slice(0, 80), price: cellNum(r[p]) })).filter(x => x.supplier && x.price > 0 && !/no quote/i.test(x.supplier));
      const low = quotes.length ? quotes.reduce((a, b) => (b.price < a.price ? b : a)) : null;
      const rec = c.rec >= 0 ? cellText(r[c.rec]) : '';
      out.push({
        code: c.code >= 0 ? cellText(r[c.code]).slice(0, 30) : '', item: item.slice(0, 160), pack: c.pack >= 0 ? cellText(r[c.pack]).slice(0, 60) : '',
        category: c.cat >= 0 ? cellText(r[c.cat]).slice(0, 40) : '', quotes, lowest: low ? low.price : null,
        recommended: (rec && !/no quote/i.test(rec) ? rec : low ? low.supplier : '').slice(0, 80), status: c.status >= 0 ? cellText(r[c.status]).slice(0, 60) : ''
      });
    });
    return out.length ? { rows: out } : { error: 'No items under the header' };
  }
  // The procurement team's Inventory Valuation workbook ("Item Purchase
  // Master"): one row per item as purchased, with the SKU, category, purchase
  // UOM and pack, the count unit (KG / LTR / PCS), how many count units one
  // purchase pack holds, and the ex-VAT price of the pack and of the count
  // unit. The pack numbers are typed by hand and some are the capacity of one
  // piece instead of the pack, so inventoryMasterPack() verifies them against
  // the pack written in the item name before the count sheet uses them.
  const invCountUnit = u => {
    const s = String(u || '').toUpperCase().replace(/[^A-Z]/g, '');
    if (/^(KG|KGS|KILO|KILOS|KILOGRAM|KILOGRAMS)$/.test(s)) return 'KG';
    if (/^(L|LT|LTR|LTRS|LITRE|LITER|LITRES|LITERS)$/.test(s)) return 'LTR';
    if (/^(PC|PCS|PIECE|PIECES|EA|EACH|NOS|UNIT|UNITS)$/.test(s)) return 'PCS';
    // A pack of unknown size is counted as packs (the dashboard's own valuation marks it for review).
    if (/^(BOX|BOXES)$/.test(s)) return 'BOX';
    if (/^(PACK|PACKS|PKT|PKTS|PACKET|PACKETS)$/.test(s)) return 'PACK';
    if (/^(BAG|BAGS)$/.test(s)) return 'BAG';
    if (/^(CTN|CTNS|CARTON|CARTONS|CASE|CASES)$/.test(s)) return 'CTN';
    return '';
  };
  function parseInventoryMaster(rows) {
    const h = headerOf(rows, [/item \(as purchased\)/i, /sku/i, /count unit/i]) || headerOf(rows, [/^item/i, /qty per pack/i, /count unit/i]);
    if (!h) return { error: 'No header row with Item (as purchased), SKU and Count unit' };
    const c = {
      item: h.col(/item \(as purchased\)|^item$/i), code: h.col(/^code$/i), cls: h.col(/^class$/i), cat: h.col(/^category$/i), sub: h.col(/^sub-?category$/i),
      sku: h.col(/^sku(?! status)/i), skuStatus: h.col(/sku status/i), supplier: h.col(/^supplier$/i),
      purchaseUom: h.col(/purchase uom/i), purchasePack: h.col(/purchase pack/i), countUnit: h.col(/count unit/i),
      qtyPerPack: h.col(/qty per pack/i), pricePerPack: h.col(/unit price per pack/i), pricePerCount: h.col(/unit price per count/i),
      avg: h.col(/weighted avg pack price/i), firstLast: h.col(/first[\s\/]*last|first purchase|last purchase/i), lines: h.col(/^lines$/i), packs: h.col(/packs bought/i), spend: h.col(/spend ex-vat/i), suppliers: h.col(/^suppliers$/i), branches: h.col(/^branches$/i),
      flags: h.col(/flags/i), novQty: h.col(/nov-26 count qty/i), novValue: h.col(/nov-26 stock value/i)
    };
    if (c.item < 0) return { error: 'No Item (as purchased) column under the header' };
    const out = [];
    rows.slice(h.at + 1).forEach(r => {
      const item = cellText(r[c.item]);
      if (!item || /^(total|grand total|filtered)/i.test(item) || /^total \(/i.test(item)) return;
      if (!/[a-z]/i.test(item)) return;
      const g = k => (c[k] >= 0 ? cellText(r[c[k]]) : '');
      const n = k => (c[k] >= 0 ? cellNum(r[c[k]]) : null);
      const countUnit = invCountUnit(g('countUnit'));
      const qtyPerPack = n('qtyPerPack');
      const pricePerPack = n('pricePerPack');
      const pricePerCount = n('pricePerCount');
      out.push({
        item: item.slice(0, 160), code: g('code').slice(0, 20), cls: g('cls').slice(0, 30), cat: g('cat').slice(0, 60), sub: g('sub').slice(0, 60),
        sku: g('sku').slice(0, 40), skuStatus: g('skuStatus').slice(0, 60), supplier: g('supplier').slice(0, 120),
        purchaseUom: g('purchaseUom').slice(0, 30), purchasePack: g('purchasePack').slice(0, 80), countUnit,
        qtyPerPack: qtyPerPack > 0 ? qtyPerPack : null, pricePerPack: pricePerPack > 0 ? pricePerPack : null,
        pricePerCount: pricePerCount > 0 ? pricePerCount : null, avgPackPrice: n('avg') > 0 ? n('avg') : null,
        // "2026-08-17 / 2026-11-30" (the dashboard's sheet) or one date.
        firstPurchase: g('firstLast').split('/')[0].trim().slice(0, 10), lastPurchase: (g('firstLast').split(' / ')[1] || g('firstLast')).trim().slice(0, 10), lines: n('lines'), packsBought: n('packs'),
        spend: n('spend'), suppliers: n('suppliers'), branches: g('branches').slice(0, 120), flags: g('flags').slice(0, 200),
        novQty: n('novQty'), novValue: n('novValue')
      });
    });
    return out.length ? { rows: out } : { error: 'No items under the header' };
  }
  // POST { ref: 'terms'|'prices'|'items', rows, fileName } -> error text or null.
  const REF_ROW = { terms: ['supplier', 'supplier'], prices: ['item', 'item'], items: ['item', 'item'], recipes: ['item', 'menu item'], menu_costs: ['item', 'menu item'] };
  function validateRef(body) {
    if (!body || !Object.hasOwn(REF_KEYS, body.ref)) return 'ref must be ' + Object.keys(REF_KEYS).join(', ');
    if (!Array.isArray(body.rows) || !body.rows.length) return 'No rows';
    if (body.rows.length > REF_MAX[body.ref]) return `At most ${REF_MAX[body.ref]} rows`;
    const [field, label] = REF_ROW[body.ref];
    const bad = body.rows.findIndex(r => !r || typeof r !== 'object' || !String(r[field] || '').trim());
    if (bad >= 0) return `Row ${bad + 1} has no ${label}`;
    if (body.ref === 'recipes') {
      const badR = body.rows.findIndex(r => !ERP.validRecipeRow(r));
      if (badR >= 0) return `Row ${badR + 1} needs an ingredient, a qty above zero and a known unit`;
    }
    return null;
  }
  // Whitelisted fields only (a cheque number never gets stored).
  const num = v => (typeof v === 'number' && isFinite(v) ? Math.round(v * 10000) / 10000 : null);
  const str = (v, n) => String(v == null ? '' : v).slice(0, n);
  const cleanItemMaster = r => ({
    item: str(r.item, 160).trim(), code: str(r.code, 20), cls: str(r.cls, 30), cat: str(r.cat, 60), sub: str(r.sub, 60),
    sku: str(r.sku, 40), skuStatus: str(r.skuStatus, 60), supplier: str(r.supplier, 120),
    purchaseUom: str(r.purchaseUom, 30), purchasePack: str(r.purchasePack, 80), countUnit: invCountUnit(r.countUnit),
    qtyPerPack: num(r.qtyPerPack), pricePerPack: num(r.pricePerPack), pricePerCount: num(r.pricePerCount), avgPackPrice: num(r.avgPackPrice),
    firstPurchase: str(r.firstPurchase, 10), lastPurchase: str(r.lastPurchase, 10), lines: num(r.lines), packsBought: num(r.packsBought),
    spend: num(r.spend), suppliers: num(r.suppliers), branches: str(r.branches, 120), flags: str(r.flags, 200),
    novQty: num(r.novQty), novValue: num(r.novValue)
  });
  function cleanRef(body, now) {
    const rows = body.ref === 'terms'
      ? body.rows.map(r => ({ supplier: str(r.supplier, 120).trim(), terms: str(r.terms, 80), creditLimit: num(r.creditLimit), creditDays: num(r.creditDays), basis: ['soa', 'month-end', 'delivery', 'invoice'].includes(r.basis) ? r.basis : null, security: num(r.security), pdc: !!r.pdc, status: str(r.status, 40) }))
      : body.ref === 'items'
        ? body.rows.map(cleanItemMaster)
        : body.ref === 'recipes'
          ? body.rows.map(r => ({ item: str(r.item, 160).trim(), ingredient: str(r.ingredient, 160).trim(), qty: num(r.qty), unit: str(r.unit, 20).trim() }))
        : body.ref === 'menu_costs'
          ? body.rows.map(r => ({ item: str(r.item, 160).trim(), brand: str(r.brand, 80).trim(), category: str(r.category, 60), food: num(r.food), packaging: num(r.packaging), cost: num(r.cost), price: num(r.price), cogsPct: num(r.cogsPct) }))
        : body.rows.map(r => ({ code: str(r.code, 30), item: str(r.item, 160).trim(), pack: str(r.pack, 60), category: str(r.category, 40), quotes: (Array.isArray(r.quotes) ? r.quotes : []).slice(0, 3).map(x => ({ supplier: str(x && x.supplier, 80), price: num(x && x.price) })).filter(x => x.supplier && x.price > 0), lowest: num(r.lowest), recommended: str(r.recommended, 80), status: str(r.status, 60) }));
    return { rows, fileName: str(body.fileName, 120), savedAt: now };
  }

  // Open Zoho bills (S.zoho.bills) per supplier, as of today: balance, past
  // due (Zoho's due date), due within 7 days, and the supplier's terms and
  // credit limit when the terms sheet names it. Drafts and void bills are
  // left out; the branch comes from the bill's Zoho location.
  // One rule for a live bill (not void, draft or rejected) and for overdue: a
  // bill pending approval is goods received, never overdue. Payables, the
  // supplier invoice report and the Zoho tiles all use these.
  const liveBill = b => !/draft|void|rejected/i.test((b && b.status) || '');
  const billLate = (b, today) => liveBill(b) && (+b.balance || 0) > 0 && !!(b.due_date || b.date) && (b.due_date || b.date) < today && !isPendingBill(b);
  // range: optional { from, to } on the bill date; credit limits still count every open bill.
  // credits: Zoho vendor credits; each supplier's unapplied balance is shown
  // beside its bills (as Zoho's AP ageing does) and netted off for credit used.
  function payables(bills, terms, today, locs, range, credits) {
    const soon = addDays(today, 7);
    const inRange = b => !range || ((!range.from || (b.date || '') >= range.from) && (!range.to || (b.date || '') <= range.to));
    const bySup = new Map();
    const t = (terms && terms.rows) || [];
    // A credit limit is per supplier, not per kitchen: credit used counts the
    // open balance of both kitchens whatever the Branch filter.
    const openAll = new Map();
    const credit = new Map();
    (credits || []).forEach(c => {
      const bal = +c.balance || 0;
      if (bal <= 0 || /draft|void/i.test(c.status || '')) return;
      const k = partyKey(c.vendor || '(no supplier)') || String(c.vendor || '(no supplier)').toLowerCase();
      credit.set(k, (credit.get(k) || 0) + bal);
    });
    (bills || []).forEach(b => {
      const bal = +b.balance || 0;
      if (bal <= 0 || /draft|void|rejected/i.test(b.status || '')) return;
      const k = partyKey(b.vendor_name || '(no supplier)') || String(b.vendor_name || '(no supplier)').toLowerCase();
      openAll.set(k, (openAll.get(k) || 0) + bal);
    });
    (bills || []).forEach(b => {
      const bal = +b.balance || 0;
      if (bal <= 0 || /draft|void|rejected/i.test(b.status || '')) return;
      const branch = billBranch(b);
      if (locs && !locs.includes(branch)) return;
      if (!inRange(b)) return;
      const name = b.vendor_name || '(no supplier)';
      const key = partyKey(name) || name.toLowerCase();
      let s = bySup.get(key);
      if (!s) { s = { key, name, open: 0, overdue: 0, dueSoon: 0, bills: [], oldestDue: null }; bySup.set(key, s); }
      const due = b.due_date || b.date || '';
      const late = due && due < today && !isPendingBill(b);
      s.open += bal;
      if (late) s.overdue += bal; else if (due && due >= today && due <= soon) s.dueSoon += bal;
      if (due && (!s.oldestDue || due < s.oldestDue)) s.oldestDue = due;
      s.bills.push({ number: b.bill_number || '', date: b.date || '', due, total: +b.total || 0, balance: bal, branch, late: !!late, daysLate: late ? Math.round((Date.parse(today) - Date.parse(due)) / DAY) : 0 });
    });
    const rows = [...bySup.values()].map(s => {
      const term = t.find(x => sameParty(x.supplier, s.name)) || null;
      return Object.assign(s, { open: round2(s.open), overdue: round2(s.overdue), dueSoon: round2(s.dueSoon), term, openAll: round2(openAll.get(s.key) || s.open), credit: round2(credit.get(s.key) || 0), creditUsed: term && term.creditLimit ? Math.max(0, (openAll.get(s.key) || s.open) - (credit.get(s.key) || 0)) / term.creditLimit : null, bills: s.bills.sort((a, b) => a.due.localeCompare(b.due)) });
    }).sort((a, b) => b.overdue - a.overdue || b.open - a.open);
    const total = k => round2(rows.reduce((a, r) => a + r[k], 0));
    // Terms on the sheet with no open bill still show (credit available).
    const unused = t.filter(x => !rows.some(r => r.term === x));
    return { rows, open: total('open'), overdue: total('overdue'), dueSoon: total('dueSoon'), overLimit: rows.filter(r => r.creditUsed != null && r.creditUsed > 1), credits: total('credit'), unused, bills: rows.reduce((a, r) => a + r.bills.length, 0) };
  }

  // Days payable outstanding: open supplier balances ÷ what bills averaged a
  // day over the last `days` days (bill totals incl. VAT, the same bills as
  // the balances: every live bill, not only cost of goods), so numerator and
  // denominator cover the same purchases on credit.
  function daysPayable(bills, today, locs, days) {
    const n = days || 30, from = addDays(today, -(n - 1));
    let open = 0, billed = 0;
    (bills || []).forEach(b => {
      if (/draft|void|rejected/i.test(b.status || '')) return;
      if (locs && !locs.includes(billBranch(b))) return;
      if ((+b.balance || 0) > 0) open += +b.balance;
      if (b.date && b.date >= from && b.date <= today) billed += +b.total || 0;
    });
    return { open: round2(open), perDay: round2(billed / n), days: billed > 0 ? round2(open / (billed / n)) : null, window: n };
  }
  // Approved price for a bill line's item name: the same itemKey, else the
  // list item whose words all appear in the bill's name (or the other way
  // round) and make up at least half of the longer name. A one-word name must
  // match exactly; a tie matches nothing, so similar names are never guessed.
  const words = s => itemKey(s).split(' ').filter(w => w.length >= 2);
  function priceIndex(list) {
    const rows = ((list && list.rows) || []).filter(r => r.lowest > 0);
    const exact = new Map();
    rows.forEach(r => { const k = itemKey(r.item); exact.set(k, exact.has(k) ? null : r); });
    return { rows, exact, words: rows.map(r => new Set(words(r.item))), cache: new Map() };
  }
  function approvedFor(name, ix) {
    if (!ix || !ix.rows.length) return null;
    const k = itemKey(name);
    if (ix.cache.has(k)) return ix.cache.get(k);
    let hit = ix.exact.get(k) || null;
    if (!hit && !ix.exact.has(k)) {
      const a = new Set(words(name));
      let best = 0, tie = false;
      if (a.size >= 2) ix.rows.forEach((r, i) => {
        const b = ix.words[i];
        if (b.size < 2) return;
        const inter = [...a].filter(w => b.has(w)).length;
        if (inter !== Math.min(a.size, b.size)) return;
        const score = inter / Math.max(a.size, b.size);
        if (score < 0.5) return;
        if (score > best) { best = score; hit = r; tie = false; } else if (score === best) tie = true;
      });
      if (tie) hit = null;
    }
    ix.cache.set(k, hit);
    return hit;
  }
  // Purchase lines against the approved list. A unit price under half or
  // over twice the approved one is a different pack size ("pack", not
  // counted, like Price Changes); more than 2% over is "above" with the extra
  // cost (paid − approved) × qty; a supplier other than the recommended one
  // is "offList" (its spend).
  const ABOVE_TOL = 0.02;
  function priceCheck(purchases, list) {
    const ix = list && list.rows ? priceIndex(list) : list;
    const lines = [];
    let above = 0, offList = 0, checked = 0, covered = 0, ppv = 0, withRec = 0, onRec = 0;
    (purchases || []).forEach(p => {
      if (!(p.qty > 0) || !(p.unitCost > 0) || isGenericLine(p)) return;
      const a = approvedFor(p.item, ix);
      if (!a) return;
      // The price agreed for this purchase: the quote of the supplier it was
      // bought from, else the recommended supplier's, else the lowest. Buying
      // from another supplier is off-list spend, not "paid above".
      const own = (a.quotes || []).find(q => sameParty(q.supplier, p.supplier));
      const recQ = a.recommended ? (a.quotes || []).find(q => sameParty(q.supplier, a.recommended)) : null;
      const ref = own ? own.price : recQ ? recQ.price : a.lowest;
      if (!(ref > 0)) return;
      const ratio = p.unitCost / ref;
      const spend = round2(p.qty * p.unitCost);
      // A pack written on both sides that differs ("5 KG" vs "1 KG") is a
      // pack-size difference, as is a price outside 0.5–2×.
      const pb = packOf(p.item), pl = packOf(a.pack || a.item);
      const packDiff = !!(pb && pl && pb !== pl);
      const pack = packDiff || ratio < 0.5 || ratio > 2;
      const extra = !pack && ratio > 1 + ABOVE_TOL ? round2((p.unitCost - ref) * p.qty) : 0;
      const off = !!a.recommended && !sameParty(p.supplier, a.recommended);
      checked += spend;
      // Coverage's denominator (Price-list Coverage) leaves cleaning out, so the
      // numerator must too, or coverage can exceed 100%.
      if (!/clean/i.test(p.category || '')) covered += spend;
      above += extra;
      if (off) offList += spend;
      // Purchase price variance: (paid − approved) × qty, signed; pack-size mismatches left out.
      if (!pack) ppv += (p.unitCost - ref) * p.qty;
      if (a.recommended) { withRec += spend; if (!off) onRec += spend; }
      lines.push({ p, approved: a, ref, refFrom: own ? 'supplier' : recQ ? 'recommended' : 'lowest', ratio, spend, pack, extra, off });
    });
    return { lines, above: round2(above), offList: round2(offList), checked: round2(checked), covered: round2(covered), ppv: round2(ppv), withRec: round2(withRec), onRec: round2(onRec), recPct: withRec > 0 ? onRec / withRec : null, aboveLines: lines.filter(l => l.extra > 0), offLines: lines.filter(l => l.off), packLines: lines.filter(l => l.pack) };
  }

  // Every item bought, with all-time figures and those for [from, to].
  // Quantities and prices are kept per unit and never mixed across units; a
  // price change compares consecutive buys from the same supplier in the
  // same unit. Unit price = line total ÷ qty (ex-VAT).
  function itemCatalog(purchases, from, to) {
    const inR = d => (!from || d >= from) && (!to || d <= to);
    const lineTotal = p => round2((p.qty || 0) * (p.unitCost || 0));
    const groups = new Map();
    const generic = { lines: 0, spendAll: 0, spendRange: 0 };
    const sorted = (purchases || []).slice().sort((a, b) => String(a.date).localeCompare(String(b.date)) || (a.createdAt || 0) - (b.createdAt || 0) || String(a.id).localeCompare(String(b.id)));
    for (const p of sorted) {
      if (!(p.qty > 0) || !(p.unitCost >= 0)) continue;
      const spend = lineTotal(p);
      if (isGenericLine(p)) { generic.lines++; generic.spendAll += spend; if (inR(p.date)) generic.spendRange += spend; continue; }
      const k = itemKey(p.item);
      if (!groups.has(k)) groups.set(k, { key: k, rows: [] });
      groups.get(k).rows.push({ date: p.date, supplier: p.supplier || '(no supplier)', invoiceNo: p.invoiceNo || '', item: p.item, unit: unitPack(p), qty: p.qty, price: p.unitCost, spend, category: p.category, location: p.location, source: p.source || 'typed', inRange: inR(p.date) });
    }
    const most = arr => { const c = new Map(); arr.forEach(v => c.set(v, (c.get(v) || 0) + 1)); return [...c.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0][0]; };
    const items = [...groups.values()].map(g => {
      const rows = g.rows;
      // History with the change vs the same supplier's previous buy in the same unit.
      const lastBy = new Map();
      const history = rows.map(r => {
        const sk = r.supplier + '|' + r.unit;
        const prev = lastBy.get(sk);
        lastBy.set(sk, r);
        return Object.assign({}, r, { prevPrice: prev ? prev.price : null, prevDate: prev ? prev.date : null, change: prev && prev.price ? (r.price - prev.price) / prev.price : null });
      });
      const units = {};
      rows.forEach(r => {
        const u = units[r.unit] || (units[r.unit] = { unit: r.unit, qtyAll: 0, spendAll: 0, qtyRange: 0, spendRange: 0, first: null, latest: null, bySupplier: new Map() });
        u.qtyAll += r.qty; u.spendAll += r.spend;
        if (r.inRange) { u.qtyRange += r.qty; u.spendRange += r.spend; }
        if (!u.first) u.first = r;
        u.latest = r;
        u.bySupplier.set(r.supplier, r); // latest buy per supplier (rows are in date order)
      });
      Object.values(units).forEach(u => {
        const latestBySup = [...u.bySupplier.values()].sort((a, b) => a.price - b.price || a.supplier.localeCompare(b.supplier));
        u.cheapest = latestBySup[0] ? { supplier: latestBySup[0].supplier, price: latestBySup[0].price, date: latestBySup[0].date } : null;
        const d = latestBySup[latestBySup.length - 1];
        u.dearest = d ? { supplier: d.supplier, price: d.price, date: d.date } : null;
        u.suppliersNow = latestBySup.length;
        u.change = u.first && u.first.price ? (u.latest.price - u.first.price) / u.first.price : null;
        u.first = { date: u.first.date, price: u.first.price, supplier: u.first.supplier };
        u.latest = { date: u.latest.date, price: u.latest.price, supplier: u.latest.supplier };
        ['qtyAll', 'spendAll', 'qtyRange', 'spendRange'].forEach(k => { u[k] = round2(u[k]); });
        delete u.bySupplier;
      });
      // Per supplier and unit.
      const sup = new Map();
      rows.forEach(r => {
        const sk = r.supplier + '|' + r.unit;
        const s = sup.get(sk) || { supplier: r.supplier, unit: r.unit, buys: 0, qtyAll: 0, qtyRange: 0, spendAll: 0, spendRange: 0, min: Infinity, max: -Infinity, first: null, latest: null };
        s.buys++; s.qtyAll += r.qty; s.spendAll += r.spend;
        if (r.inRange) { s.qtyRange += r.qty; s.spendRange += r.spend; }
        s.min = Math.min(s.min, r.price); s.max = Math.max(s.max, r.price);
        if (!s.first) s.first = { date: r.date, price: r.price };
        s.latest = { date: r.date, price: r.price };
        sup.set(sk, s);
      });
      const suppliers = [...sup.values()].map(s => Object.assign(s, {
        qtyAll: round2(s.qtyAll), qtyRange: round2(s.qtyRange), spendAll: round2(s.spendAll), spendRange: round2(s.spendRange),
        avg: s.qtyAll ? s.spendAll / s.qtyAll : null, change: s.first.price ? (s.latest.price - s.first.price) / s.first.price : null
      })).sort((a, b) => b.spendAll - a.spendAll);
      const nameSup = new Map();
      rows.forEach(r => { if (!nameSup.has(r.item)) nameSup.set(r.item, new Set()); nameSup.get(r.item).add(r.supplier); });
      const unitList = Object.values(units).sort((a, b) => b.spendAll - a.spendAll);
      return {
        key: g.key, name: most(rows.map(r => r.item)), category: most(rows.map(r => r.category)),
        names: [...nameSup.entries()].map(([name, s]) => ({ name, suppliers: [...s].sort() })),
        suppliers, supplierCount: new Set(rows.map(r => r.supplier)).size,
        units: unitList, mainUnit: unitList[0] ? unitList[0].unit : null,
        spendAll: round2(rows.reduce((t, r) => t + r.spend, 0)), spendRange: round2(rows.filter(r => r.inRange).reduce((t, r) => t + r.spend, 0)),
        buys: rows.length, buysRange: rows.filter(r => r.inRange).length,
        history: history.reverse()
      };
    }).sort((a, b) => b.spendAll - a.spendAll || a.name.localeCompare(b.name));
    generic.spendAll = round2(generic.spendAll); generic.spendRange = round2(generic.spendRange);
    return { items, generic };
  }

  // Price change per supplier and item over the window: the latest unit cost
  // in the window against the price at its start (the last buy before the
  // window, or else the first buy in it). Needs two buys.
  function priceChanges(allPurchases, from, to) {
    const by = new Map();
    allPurchases.filter(p => !isGenericLine(p)).sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt || 0) - (b.createdAt || 0)).forEach(p => {
      const k = norm(p.supplier) + '|' + norm(p.item) + '|' + norm(p.unit);
      if (!by.has(k)) by.set(k, []);
      by.get(k).push(p);
    });
    const out = [];
    for (const list of by.values()) {
      const inWin = list.filter(p => (!from || p.date >= from) && (!to || p.date <= to));
      if (!inWin.length) continue;
      const last = inWin[inWin.length - 1];
      const before = from ? list.filter(p => p.date < from).pop() : null;
      const base = before || inWin[0];
      if (base === last || !base.unitCost) continue;
      const change = (last.unitCost - base.unitCost) / base.unitCost;
      const ratio = last.unitCost / base.unitCost;
      // Over 2x or under half: a different pack size bought under one name, not a price change.
      out.push({ item: last.item, unit: last.unit, supplier: last.supplier, category: last.category, prevCost: base.unitCost, prevDate: base.date, lastCost: last.unitCost, lastDate: last.date, change, pack: ratio > 2 || ratio < 0.5 });
    }
    return out.sort((a, b) => b.change - a.change);
  }

  // ---------- inventory counts (Procurement & Sales → Inventory) ----------
  // The team counts stock in Excel (item, unit, physical count; no prices).
  // An upload is read in the browser: location and month from the file name,
  // title row or sheet names (confirmed before saving), every counted item
  // matched to what the dashboard bought (itemCatalog) and valued at the last
  // price paid on or before the count date, else the approved price list.
  // The valued count is saved per month and location (inventory_YYYY-MM.json)
  // and becomes that month's closing stock per category (inventoryStock).
  const INV_INDEX_KEY = 'inventory_index.json';
  const invDocKey = month => `inventory_${month}.json`;
  const INV_MAX = 5000;
  const MONTHS_RE = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s_\-.,]*(20\d\d)\b/i;
  const MON_IX = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  function invLocationOf(texts) {
    const t = (texts || []).filter(Boolean).join(' | ');
    const j = /jaddaf|\bjd\b|\s-\s*j\b/i.test(t), m = /motor\s*city|\bmc\b|\bdmc\b/i.test(t);
    return j && !m ? 'Jaddaf' : m && !j ? 'Motor City' : null;
  }
  function invMonthOf(texts) {
    for (const t of (texts || []).filter(Boolean)) {
      const m = MONTHS_RE.exec(String(t));
      if (m) return `${m[2]}-${String(MON_IX[m[1].slice(0, 3).toLowerCase()]).padStart(2, '0')}`;
      const d = /\b(20\d\d)-(0[1-9]|1[0-2])\b/.exec(String(t));
      if (d) return `${d[1]}-${d[2]}`;
    }
    return null;
  }
  // sheets: [{ name, rows (arrays) }]. Sheets without an item and a count
  // column, and waste sheets, are skipped; a blank count is "not counted".
  // The count sheet's Physical Count is a formula (recount, else store + line).
  // A file saved without recalculating has no value there: work it out the same way.
  const invCountOf = (total, recount, store, line) => total != null ? total : recount != null ? recount : store == null && line == null ? null : (store || 0) + (line || 0);
  function parseInventory(sheets, fileName) {
    const ITEM = /^(item( name)?|item description|description|product( name)?|name)$/i;
    const COUNT = /physical\s*count|closing\s*(stock|qty|count)|^count(ed)?( qty)?$|^qty$|^quantity$|stock\s*count/i;
    const out = [], used = [], skipped = [];
    const titles = [fileName];
    for (const sh of sheets || []) {
      if (/waste/i.test(sh.name)) { skipped.push(sh.name + ' (waste)'); continue; }
      // The count sheet's Blind Count and Variance sheets list the same items again.
      if (/blind|variance/i.test(sh.name)) { skipped.push(sh.name); continue; }
      const rows = sh.rows || [];
      let h = -1, cols = null;
      for (let i = 0; i < Math.min(rows.length, 15); i++) {
        const r = rows[i].map(cellText);
        const iItem = r.findIndex(c => ITEM.test(c)), iCount = r.findIndex(c => COUNT.test(c));
        if (iItem >= 0 && iCount >= 0) {
          h = i;
          const find = re => r.findIndex(c => re.test(c));
          cols = { item: iItem, count: iCount, sku: find(/^sku$|item code|^code$/i), main: find(/main code|account code/i), cat: find(/^category$|^group$|^type$/i),
            uom: find(/^uom$|^unit$|unit of measure/i), pack: find(/^pack( size)?$|^packing$/i), opening: find(/opening/i), note: find(/^note|remark/i),
          cost: find(/^unit cost|^cost per|^unit price|^cost \(aed\)/i),
          store: find(/^store( qty)?$/i), line: find(/^(kitchen )?line( qty)?$/i), recount: find(/^recount( qty)?$/i) };
          break;
        }
      }
      if (h < 0) { skipped.push(sh.name); continue; }
      rows.slice(0, h).forEach(r => titles.push(r.map(cellText).filter(Boolean).join(' ')));
      titles.push(sh.name);
      used.push(sh.name);
      for (const r of rows.slice(h + 1)) {
        const item = cellText(r[cols.item]);
        const qty = invCountOf(countQty(r[cols.count]), cols.recount >= 0 ? countQty(r[cols.recount]) : null, cols.store >= 0 ? countQty(r[cols.store]) : null, cols.line >= 0 ? countQty(r[cols.line]) : null);
        if (!item || qty == null) continue;
        out.push({
          sheet: String(sh.name).slice(0, 60), item: item.slice(0, 160), qty,
          sku: cols.sku >= 0 ? cellText(r[cols.sku]).slice(0, 40) : '', code: cols.main >= 0 ? cellText(r[cols.main]).slice(0, 20) : '',
          category: cols.cat >= 0 ? cellText(r[cols.cat]).slice(0, 60) : '', uom: cols.uom >= 0 ? cellText(r[cols.uom]).slice(0, 20) : '', pack: cols.pack >= 0 ? cellText(r[cols.pack]).slice(0, 40) : '',
          opening: cols.opening >= 0 ? cellNum(r[cols.opening]) : null,
          cost: cols.cost >= 0 ? cellNum(r[cols.cost]) : null
        });
      }
    }
    if (!used.length) return { error: 'No sheet with an item column and a count column (e.g. "Item Name" and "Physical Count")' };
    if (!out.length) return { error: 'The count column is empty: nothing was counted in this file' };
    return { rows: out, sheets: used, skipped, location: invLocationOf([fileName].concat(used, titles.slice(1))), month: invMonthOf(titles) };
  }
  // Units: mass in kg, volume in litres, count in pieces.
  function invUnit(u) {
    const s = String(u || '').toLowerCase().replace(/[^a-z]/g, '');
    if (/^(g|gm|gms|gr|grm|grms|gram|grams)$/.test(s)) return { dim: 'mass', f: 0.001 };
    if (/^(kg|kgs|kilo|kilos|kilogram|kilograms)$/.test(s)) return { dim: 'mass', f: 1 };
    if (/^(ml|mls|millilitre|milliliter)$/.test(s)) return { dim: 'vol', f: 0.001 };
    if (/^(l|lt|ltr|ltrs|litre|liter|litres|liters)$/.test(s)) return { dim: 'vol', f: 1 };
    if (/^(pc|pcs|piece|pieces|ea|each|nos)$/.test(s)) return { dim: 'count', f: 1 };
    if (/^(oz|ounce|ounces)$/.test(s)) return { dim: 'mass', f: 0.0283495 };
    if (/^(lb|lbs|pound|pounds)$/.test(s)) return { dim: 'mass', f: 0.45359237 };
    if (/^(gal|gals|gallon|gallons|gln)$/.test(s)) return { dim: 'vol', f: 3.785411784 };
    if (/^(cc)$/.test(s)) return { dim: 'vol', f: 0.001 };
    return null; // "unit", "box", "ctn", "pack": size unknown, compared only by the same name
  }
  // Pack arithmetic for the pack written in an item name or purchase pack:
  // "12 x 1 ltr", "24/500 GMS", "5kg*4", "10PKTS X 100PCS", "300 PCS/CTN",
  // "1.3 kg 1X6", "80MMX80MTS (65GMS)(50 ROLLS/CTN)". Returns the total mass
  // (kg), volume (litres) and pieces in one pack, or null where unknown.
  // A bare capacity in a container name ("7UP CASE 300ML", "12 OZ CUP") is the
  // size of one piece, not the pack: consumers must check `cont` before
  // multiplying it by the piece count. Dimensions ("20x30", "80MM x 80MTS")
  // are never pack sizes.
  const PACK_UNIT = {
    g: ['mass', 0.001], gm: ['mass', 0.001], gms: ['mass', 0.001], gr: ['mass', 0.001], grm: ['mass', 0.001], grms: ['mass', 0.001], gram: ['mass', 0.001], grams: ['mass', 0.001],
    kg: ['mass', 1], kgs: ['mass', 1], kilo: ['mass', 1], kilos: ['mass', 1], kilogram: ['mass', 1], kilograms: ['mass', 1],
    ml: ['vol', 0.001], mls: ['vol', 0.001], millilitre: ['vol', 0.001], milliliter: ['vol', 0.001],
    l: ['vol', 1], lt: ['vol', 1], ltr: ['vol', 1], ltrs: ['vol', 1], litre: ['vol', 1], liter: ['vol', 1], litres: ['vol', 1], liters: ['vol', 1],
    oz: ['mass', 0.0283495], ounce: ['mass', 0.0283495], ounces: ['mass', 0.0283495],
    lb: ['mass', 0.45359237], lbs: ['mass', 0.45359237], pound: ['mass', 0.45359237], pounds: ['mass', 0.45359237],
    gal: ['vol', 3.785411784], gals: ['vol', 3.785411784], gallon: ['vol', 3.785411784], gallons: ['vol', 3.785411784], gln: ['vol', 3.785411784], cc: ['vol', 0.001]
  };
  const PACK_PIECE = new Set(['pc', 'pcs', 'piece', 'pieces', 'ea', 'each', 'nos', 'no', 'roll', 'rolls', 'tab', 'tabs', 'tablet', 'tablets', 'can', 'cans', 'bottle', 'bottles', 'jar', 'jars', 'tin', 'tins']);
  const PACK_BOX = new Set(['pkt', 'pkts', 'pack', 'packs', 'packet', 'packets', 'box', 'boxes', 'case', 'cases', 'ctn', 'ctns', 'carton', 'cartons', 'bag', 'bags']);
  const PACK_CONT = /container|cup|bowl|jar|bottle|can\b|lid|tray|\btub\b|sleeve|pizza box/i;
  const PACK_BULK = /roll|film|foil|paper|sheet|wrap|liner|glove|napkin|tissue|straw|cutlery/i;
  const packAlt = o => Object.keys(o).sort((a, b) => b.length - a.length).map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const PACK_ALT = packAlt(PACK_UNIT);
  const PACK_COUNT_ALT = [...PACK_PIECE].concat([...PACK_BOX]).sort((a, b) => b.length - a.length).join('|');
  function invPackMath(text) {
    const s = String(text || '').toLowerCase().replace(/,/g, '').replace(/[×✕✖]/g, 'x').replace(/\*/g, 'x')
      .replace(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/g, '$1 x $2')
      .replace(/([a-z])x(?=\d)/g, '$1 x ')
      .replace(/\s+/g, ' ').trim();
    const toks = [];
    const re = new RegExp('(\\d+(?:\\.\\d+)?)\\s*(' + PACK_ALT + ')(?![a-z])|(\\d+(?:\\.\\d+)?)\\s*(mm|cm|mts|mt|m|inch|in|ft)(?![a-z])|(\\d+(?:\\.\\d+)?)\\s*(' + PACK_COUNT_ALT + ')(?![a-z])|(\\d+(?:\\.\\d+)?)|(x|/)', 'g');
    let m;
    while ((m = re.exec(s))) {
      if (m[1] != null) toks.push({ t: 'size', n: +m[1], u: m[2], dim: PACK_UNIT[m[2]][0], f: PACK_UNIT[m[2]][1] });
      else if (m[3] != null) toks.push({ t: 'dim', n: +m[3], u: m[4] });
      else if (m[5] != null) toks.push({ t: 'cnt', n: +m[5], u: m[6], piece: PACK_PIECE.has(m[6]), box: PACK_BOX.has(m[6]) });
      else if (m[7] != null) toks.push({ t: 'num', n: +m[7] });
      else if (m[8]) toks.push({ t: m[8] });
    }
    const bulk = PACK_BULK.test(s);
    const cont = PACK_CONT.test(s) || (!bulk && /\bbox\b|\bcase\b|\bctn\b|carton|\bbag\b|packaging/i.test(s));
    const sep = (i) => i >= 0 && i < toks.length && (toks[i].t === 'x' || toks[i].t === '/');
    const numAt = i => (i >= 0 && i < toks.length && toks[i].t === 'num' ? toks[i].n : null);
    const cntAt = i => (i >= 0 && i < toks.length && toks[i].t === 'cnt' ? toks[i] : null);
    let pieces = null, boxes = null;
    for (let i = 0; i < toks.length; i++) {
      const c = cntAt(i); if (!c) continue;
      let n = c.n, j = i + 1, chained = false;
      while (j < toks.length) {
        if (toks[j].t === 'x') {
          if (numAt(j + 1) != null) { n *= numAt(j + 1); j += 2; chained = true; continue; }
          const c2 = cntAt(j + 1); if (c2) { n *= c2.n; j += 2; chained = true; continue; }
        }
        break;
      }
      if (i >= 2 && toks[i - 1].t === 'x' && toks[i - 2].t === 'num') { n *= toks[i - 2].n; chained = true; }
      if (c.piece) pieces = pieces == null ? n : Math.max(pieces, n);
      else if (c.box && (chained || pieces == null)) { if (chained && pieces == null) pieces = n; boxes = boxes == null ? c.n : Math.max(boxes, c.n); }
    }
    const sizes = [];
    for (let i = 0; i < toks.length; i++) {
      const z = toks[i]; if (z.t !== 'size') continue;
      let mult = 1, how = 'one';
      if (i >= 2 && sep(i - 1) && toks[i - 2].t === 'num') { mult *= toks[i - 2].n; how = 'before'; }
      const j = i + 1;
      if (j < toks.length && toks[j].t === 'x' && numAt(j + 1) != null) { mult *= numAt(j + 1); how = 'after'; }
      else if (j < toks.length && toks[j].t === 'x' && cntAt(j + 1)) {
        const c = cntAt(j + 1);
        let n = c.n, k = j + 2, more = false;
        while (k < toks.length && toks[k].t === 'x' && numAt(k + 1) != null) { n *= numAt(k + 1); k += 2; more = true; }
        mult *= n; how = more ? 'after' : 'count';
      } else if (j < toks.length && toks[j].t === 'num' && toks[j + 1] && toks[j + 1].t === 'x' && numAt(j + 2) != null) {
        // "1.3 kg 1x6": the count after the size is the case count.
        if (!cont) { mult *= numAt(j + 2); how = 'after'; }
      } else if (j < toks.length && cntAt(j) && !cont) {
        // "65 g 50 rolls": a size followed by a piece count, only for bulk goods.
        mult *= cntAt(j).n; how = 'count';
      }
      sizes.push({ dim: z.dim, f: z.n * z.f * mult, mult, how, size: z.n * z.f, u: z.u });
    }
    if (pieces == null && !toks.some(x => x.t === 'size')) {
      for (let i = 0; i < toks.length; i++) {
        if (toks[i].t !== 'x') continue;
        const a = numAt(i - 1), b = numAt(i + 1);
        if (b != null && (a == null || a === 1)) { pieces = b; break; }
      }
    }
    const pick = dim => sizes.filter(x => x.dim === dim).sort((a, b) => b.f - a.f || (b.how !== 'one') - (a.how !== 'one'))[0] || null;
    return {
      mass: pick('mass') ? pick('mass').f : null, vol: pick('vol') ? pick('vol').f : null,
      count: pieces, boxes, cont, bulk, sizes
    };
  }
  // ---------- Inventory Valuation master (item master) ----------
  // One row per item as purchased. itemKey strips sizes/counts/plurals; compact
  // matching removes noise words so "BRAZIL BEEF TOPSIDE" matches "BEEF TOPSIDE".
  const MASTER_NOISE = new Set(['the','and','of','with','sliced','sliced','whole','fresh','frozen','chilled','frzn','choice','prime','regular','plain','standard','original','natural','extra','premium','brand']);
  const masterKey = (s, compact) => {
    const k = itemKey(s);
    if (!compact) return k;
    return k.split(/\s+/).filter(w => !MASTER_NOISE.has(w)).join(' ');
  };
  function inventoryMasterIndex(rows) {
    const exact = new Map(), compact = new Map(), bySku = new Map();
    (rows || []).forEach(r => { if (!r.item) return;
      const k = masterKey(r.item, false);
      if (!exact.has(k) || !exact.get(k).sku) exact.set(k, r);
      const ck = masterKey(r.item, true);
      if (ck && ck !== k && !compact.has(ck)) compact.set(ck, r);
      if (r.sku && !bySku.has(r.sku)) bySku.set(r.sku, r);
    });
    return { exact, compact, bySku, count: rows.length };
  }
  // Find the master row for a catalog/bill name: exact, then compact (noise-word
  // ignoring), then by SKU when the name is a code. Null when nothing matches.
  function inventoryMasterFor(name, ix) {
    if (!ix || !name) return null;
    const exact = ix.exact.get(itemKey(name));
    if (exact) return exact;
    const ck = masterKey(name, true);
    if (ck) {
      const hit = ix.compact.get(ck);
      if (hit) return hit;
    }
    return null;
  }
  // Verify/correct the master's qty per pack against the pack written in the
  // item/purchase names. Returns { qtyPerPack, countUnit, cost, note } where
  // qtyPerPack is in count units, countUnit is KG/LTR/PCS, cost per count unit,
  // and a human note for the sheet remarks.
  //   row: master row { purchasePack, countUnit, qtyPerPack, pricePerPack, pricePerCount, item, sku }
  //   packTexts: pack strings seen in bill/name (e.g. '12/510 GMS', '50 ROLLS/CTN')
  function inventoryMasterPack(row, packTexts) {
    const note = [];
    let qpp = row.qtyPerPack, cu = row.countUnit || '', cost = row.pricePerPack && qpp > 0 ? row.pricePerPack / qpp : row.pricePerCount;
    if (!cu || qpp == null) qpp = null;
    const perPiece = /^(pc|pcs|piece|pieces|ea|each|nos|unit|units)$/i.test(String(row.purchaseUom || '').toLowerCase().replace(/[^a-z]/g, ''));
    // Is any pack string a container? If so, only a piece count is a reliable
    // pack total; a bare capacity ("300ML case", "12 oz cup") is one piece's
    // size and must never be adopted as the pack total.
    const isContainer = (packTexts || []).some(pt => { const p = invPackMath(pt); return p && p.cont; });
    // Compute a reliable pack total from every pack string seen.
    let total = null, totalDim = '', tnote = '', bestNonContainer = null;
    for (const pt of packTexts || []) {
      const p = invPackMath(pt);
      if (!p) continue;
      if (isContainer) {
        if (p.count != null) { total = p.count; totalDim = 'count'; cu = 'PCS'; tnote = `pack total from "${pt}"`; break; }
      } else {
        const v = p.mass != null ? p.mass : p.vol != null ? p.vol : p.count;
        if (v != null && (bestNonContainer == null || v > bestNonContainer.v)) bestNonContainer = { v, dim: p.mass != null ? 'mass' : p.vol != null ? 'vol' : 'count', pt };
      }
    }
    if (total == null && bestNonContainer) { total = bestNonContainer.v; totalDim = bestNonContainer.dim; tnote = `pack total from "${bestNonContainer.pt}"`; cu = cu || (totalDim === 'mass' ? 'KG' : totalDim === 'vol' ? 'LTR' : 'PCS'); }
    if (isContainer && total == null && qpp != null) note.push(`pack is a container capacity only ("${packTexts.join(', ')}"): master ${qpp} ${cu} not verified`);
    // A per-piece purchase (UOM = PC/PCS/ea) is one piece per pack: do not
    // inflate to the carton count written on the container.
    if (perPiece && totalDim === 'count' && total > 1) { total = 1; totalDim = 'count'; cu = 'PCS'; tnote = `purchase is per piece: 1 ${cu} per pack`; }
    if (!cu && total != null) cu = totalDim === 'mass' ? 'KG' : totalDim === 'vol' ? 'LTR' : 'PCS';
    if (total != null && qpp != null && Math.abs(total - qpp) / Math.max(total, qpp) > 0.05) {
      note.push(`master pack ${qpp} ${cu} vs ${total} ${cu} on ${packTexts.join(', ')}: using computed total`);
      qpp = total; cost = row.pricePerPack && qpp > 0 ? row.pricePerPack / qpp : null;
    }
    if (!qpp && total != null) {
      note.push(`master qty/pack missing; computed ${total} ${cu} from ${packTexts.join(', ')}`);
      qpp = total; cost = row.pricePerPack && qpp > 0 ? row.pricePerPack / qpp : null;
    }
    if (!qpp) cost = null;
    if (!qpp && !note.length) note.push(`master pack not verified for ${row.item}`);
    return { qtyPerPack: qpp && round2(qpp * 1000) / 1000, countUnit: cu, cost: cost && round2(cost * 100) / 100, note: note.join('; ') };
  }
  // ---------- Inventory Valuation built from the dashboard's own data ----------
  // UOM and pack for an item, from the dashboard's own records:
  //  1. the bill line's unit and the pack in the item name;
  //  2. a purchase order line for the same item (matched by name like the
  //     approved price list) whose rate is within 25% of the price paid, so
  //     the unit cost stays per that UOM; its name gives the pack;
  //  3. the approved price list's pack (typed by hand, so marked).
  const INV_GENERIC = /^(unit|units|nos|no|each|ea|)$/i;
  const invPackText = name => {
    const pk = packOf(name);
    if (pk) return pk;
    const c = /(\d+)\s*(pcs|pieces|pc)\b/i.exec(String(name || ''));
    return c ? c[1] + ' pcs' : '';
  };
  function invUomPack(it, last, poIx, listIx) {
    const [u0, pk0] = String(it.mainUnit || 'unit').split(' · ');
    let uom = u0, pack = pk0 || '';
    const from = { uom: 'bill', pack: pk0 ? 'name' : '' };
    const po = poIx && approvedFor(it.name, poIx);
    const agrees = po && last && last.price > 0 && Math.abs(po.lowest - last.price) / last.price <= 0.25;
    if (agrees) {
      const pu = String(po.unit || '').trim().toLowerCase();
      if (INV_GENERIC.test(uom) && pu && !INV_GENERIC.test(pu)) { uom = pu; from.uom = 'po'; from.poItem = po.item; }
      if (!pack && (from.uom === 'po' || pu === uom)) { const pp = invPackText(po.item); if (pp) { pack = pp; from.pack = 'po'; from.poItem = po.item; } }
    }
    if (!pack && listIx) {
      const a = approvedFor(it.name, listIx);
      if (a && a.pack) { pack = String(a.pack).trim(); from.pack = 'list'; from.listItem = a.item; from.listCode = a.code || ''; }
    }
    return { uom, pack, from };
  }
  // Name index over purchase-order lines or the approved price list (every row, priced or not).
  function invNameIndex(rows) {
    const seen = new Set();
    const uniq = (rows || []).filter(r => r && r.item && !seen.has(itemKey(r.item)) && seen.add(itemKey(r.item)));
    return uniq.length ? priceIndex({ rows: uniq.map(r => Object.assign({}, r, { lowest: r.lowest > 0 ? r.lowest : 1 })) }) : null;
  }
  // Category codes for dashboard SKUs ("5010-007").
  const INV_CAT_CODE = { 'Meat & Poultry': '5010', Seafood: '5020', Dairy: '5030', 'Vegetables & Fruit': '5040', 'Dry Goods': '5050', Beverages: '5060', 'Other Food': '5070', Packaging: '5080', 'Cleaning & Disposables': '5090', [NONFOOD_CAT]: '5095' };
  const INV_CAT_ORDER = Object.keys(INV_CAT_CODE);
  // Count unit and count units per purchase pack, from the purchase unit and
  // every pack written for the item (its UOM pack, its names). A container
  // capacity ("300ML CASE", "12 OZ CUP") is one piece's size, never the pack:
  // only a piece count is taken from a container. Unknown: the purchase unit
  // itself, one per pack, flagged.
  function invCountPack(uom, texts) {
    const base = invUnit(uom);
    if (base && base.dim === 'mass') return { countUnit: 'KG', qtyPerPack: base.f, verified: true, how: `bought by ${uom}` };
    if (base && base.dim === 'vol') return { countUnit: 'LTR', qtyPerPack: base.f, verified: true, how: `bought by ${uom}` };
    if (base && base.dim === 'count') return { countUnit: 'PCS', qtyPerPack: 1, verified: true, how: `bought by the piece` };
    const seen = [];
    const isCont = texts.some(t => { const p = invPackMath(t); return p && p.cont; });
    for (const t of texts) {
      if (!t) continue;
      const p = invPackMath(t);
      if (!p) continue;
      let v = null, cu = '';
      if (isCont) { if (p.count != null) { v = p.count; cu = 'PCS'; } }
      else if (p.mass != null) { v = p.mass; cu = 'KG'; }
      else if (p.vol != null) { v = p.vol; cu = 'LTR'; }
      else if (p.count != null) { v = p.count; cu = 'PCS'; }
      if (v > 0) seen.push({ v, cu, t });
    }
    if (seen.length) {
      const first = seen[0];
      // "60G" on a unit or box bought for AED 800 is one piece's size, not the
      // pack's (like "box · 9g" in invPurchaseUnit): not taken as the pack.
      if ((first.cu === 'KG' || first.cu === 'LTR') && first.v < 0.25 && !/x|\*|\//i.test(first.t.replace(/[^x*\/0-9]/gi, '').replace(/\d/g, ''))) {
        return { countUnit: invCountUnit(uom) || 'PCS', qtyPerPack: 1, verified: false, how: `"${first.t}" is one piece's size, not the pack's` };
      }
      const clash = seen.find(x => x.cu === first.cu && Math.abs(x.v - first.v) / Math.max(x.v, first.v) > 0.05);
      const other = seen.find(x => x.cu !== first.cu);
      return { countUnit: first.cu, qtyPerPack: Math.round(first.v * 1000) / 1000, verified: !clash, how: `from "${first.t}"`, conflict: clash ? `"${clash.t}" gives ${clash.v} ${clash.cu}` : other && !isCont ? '' : '' };
    }
    const cu = invCountUnit(uom) || 'PCS';
    return { countUnit: cu, qtyPerPack: 1, verified: false, how: isCont ? 'container: piece count not written' : 'pack size not written' };
  }
  const INV_MASTER_FIELDS = ['sku', 'code', 'cat', 'sub', 'purchaseUom', 'purchasePack', 'countUnit', 'qtyPerPack'];
  const INV_PACK_FIELDS = ['purchaseUom', 'purchasePack', 'countUnit', 'qtyPerPack'];
  // One row per item as purchased (both kitchens), in the same fields as
  // parseInventoryMaster, so the generated and the uploaded master are
  // interchangeable and the downloaded sheet uploads back unchanged.
  //   purchases: purchase rows (Zoho bill lines + typed), Group excluded
  //   poLines, priceList: for UOM and pack (invUomPack) and the approved-price flag
  //   counts: { [branch]: { month, rows } } latest saved count per branch
  //   uploaded: parseInventoryMaster rows (team corrections; they win field by field)
  // Prices are ex-VAT, the last price paid in the item's main unit (the
  // user's choice, 7 Dec 2026); the weighted average is for reference only.
  function inventoryValuation({ purchases, poLines, priceList, counts, uploaded, today }) {
    today = today || new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10); // Dubai day
    const items = itemCatalog(purchases || []).items;
    const poIx = invNameIndex((poLines || []).filter(l => l.unit && l.rate > 0).map(l => ({ item: l.item, unit: l.unit, lowest: l.rate })));
    const listIx = invNameIndex(priceList || []);
    const apIx = priceList && priceList.length ? priceIndex({ rows: priceList.filter(r => r.lowest > 0) }) : null;
    const upIx = uploaded && uploaded.length ? inventoryMasterIndex(uploaded) : null;
    const six = new Date(Date.parse(today + 'T00:00:00Z') - 183 * DAY).toISOString().slice(0, 10);
    const d90 = new Date(Date.parse(today + 'T00:00:00Z') - 90 * DAY).toISOString().slice(0, 10);
    // SKUs on saved counts, by the purchase they were matched to.
    const countSku = new Map();
    Object.values(counts || {}).forEach(c => (c.rows || []).forEach(r => { if (r.sku) { countSku.set(itemKey(r.matched || r.item), r.sku); countSku.set(itemKey(r.item), r.sku); } }));
    const usedUp = new Set();
    const rows = items.map(it => {
      const main = (it.units || [])[0] || null;
      const hist = it.history || []; // newest first
      const last = hist.find(h => h.unit === it.mainUnit) || hist[0] || null;
      const first = hist.length ? hist[hist.length - 1] : null;
      const up = invUomPack(it, last, poIx, listIx);
      const texts = [];
      const add = t => { if (t && !texts.includes(t)) texts.push(t); };
      add(it.name); (it.names || []).forEach(n => add(n.name)); add(up.pack);
      const cp = invCountPack(up.uom, texts);
      const flags = [];
      if (!cp.verified) flags.push(cp.conflict ? `pack sizes differ: ${cp.conflict}` : `${cp.how} – check`);
      if ((it.units || []).length > 1) flags.push(`also bought as ${it.units.slice(1).map(u => u.unit).join(', ')}`);
      const recent = hist.filter(h => h.unit === it.mainUnit && h.date >= d90).map(h => h.price).filter(x => x > 0);
      if (recent.length > 1 && recent.reduce((a, b) => Math.max(a, b)) > recent.reduce((a, b) => Math.min(a, b)) * 1.2) flags.push('price moved over 20% in 90 days');
      if (last && last.date < six) flags.push('not bought in 6 months');
      const ap = apIx ? approvedFor(it.name, apIx) : null;
      const ratio = ap && last ? last.price / ap.lowest : null;
      const aboveApproved = ratio != null && ratio >= 0.5 && ratio <= 2 && ratio > 1 + ABOVE_TOL;
      if (aboveApproved) flags.push(`above approved price ${round2(ap.lowest)}`);
      const cat = invCategory('', it.category, it.name);
      const branches = [...new Set(hist.map(h => h.location).filter(Boolean))].sort();
      const row = {
        item: it.name, key: it.key, code: INV_CAT_CODE[cat] || '5070', cls: 'Inventory', cat, sub: it.category && it.category !== cat ? it.category : '',
        sku: '', skuStatus: 'dashboard', supplier: last ? last.supplier : '',
        purchaseUom: up.uom, purchasePack: up.pack, countUnit: cp.countUnit, qtyPerPack: cp.qtyPerPack,
        pricePerPack: last ? round2(last.price) : null, pricePerCount: null,
        avgPackPrice: main && main.qtyAll ? round2(main.spendAll / main.qtyAll) : null,
        firstPurchase: first ? first.date : '', lastPurchase: last ? last.date : '',
        lines: it.buys, packsBought: main ? round2(main.qtyAll) : null, spend: round2(it.spendAll), suppliers: it.supplierCount, branches: branches.join(', '),
        verified: cp.verified, packHow: cp.how, packFrom: up.from, aboveApproved, approved: aboveApproved ? round2(ap.lowest) : null,
        flags: flags.join('; '), review: !cp.verified, overrides: [], source: 'dashboard'
      };
      const u = upIx ? inventoryMasterFor(it.name, upIx) : null;
      if (u) {
        usedUp.add(u);
        // A row the dashboard wrote (SKU status "dashboard") and the team left
        // at one per pack does not override a pack the dashboard now knows.
        const fromDash = /^dashboard$/i.test(String(u.skuStatus || ''));
        const keepPack = fromDash && row.verified && !(u.qtyPerPack > 0 && u.qtyPerPack !== 1 && (u.countUnit !== row.countUnit || Math.abs(u.qtyPerPack - row.qtyPerPack) > 1e-6));
        INV_MASTER_FIELDS.forEach(f => {
          const v = u[f];
          if (v == null || v === '' || (f === 'qtyPerPack' && !(v > 0))) return;
          if (keepPack && INV_PACK_FIELDS.includes(f)) return;
          if (f === 'sku') { row.sku = v; return; } // keeping a SKU is not a correction
          if (f === 'cat') { const c = invCategory(v, null, it.name); if (c !== row.cat) { row.cat = c; row.code = u.code || INV_CAT_CODE[c] || row.code; row.overrides.push('cat'); } return; }
          if (f === 'code' && String(v) === String(INV_CAT_CODE[row.cat])) return;
          const same = typeof row[f] === 'number' ? Math.abs(+v - row[f]) < 1e-6 : String(v) === String(row[f]);
          if (!same) { row[f] = v; row.overrides.push(f); }
        });
        row.skuStatus = row.overrides.length ? (fromDash ? 'team' : u.skuStatus || 'team') : (u.skuStatus || 'dashboard');
        if (row.overrides.some(f => f === 'countUnit' || f === 'qtyPerPack')) { row.verified = true; row.review = false; row.packHow = 'team master'; row.flags = row.flags.replace(/(pack size not written|container: piece count not written) – check;? ?|pack sizes differ: [^;]*;? ?/g, '').trim(); }
      }
      if (!row.sku) row.sku = countSku.get(it.key) || '';
      row.pricePerCount = row.pricePerPack != null && row.qtyPerPack > 0 ? Math.round(row.pricePerPack / row.qtyPerPack * 10000) / 10000 : null;
      return row;
    });
    // Team rows for items the dashboard never bought: kept as uploaded.
    (uploaded || []).forEach(u => {
      if (usedUp.has(u) || !u.item) return;
      const cat = invCategory(u.cat || u.sub, null, u.item);
      rows.push({
        item: u.item, key: itemKey(u.item), code: u.code || INV_CAT_CODE[cat] || '5070', cls: u.cls || 'Inventory', cat, sub: u.sub || '', sku: u.sku || '', skuStatus: u.skuStatus || 'team', supplier: u.supplier || '',
        purchaseUom: u.purchaseUom || '', purchasePack: u.purchasePack || '', countUnit: u.countUnit || '', qtyPerPack: u.qtyPerPack, pricePerPack: u.pricePerPack, pricePerCount: u.pricePerCount || (u.pricePerPack && u.qtyPerPack ? u.pricePerPack / u.qtyPerPack : null),
        avgPackPrice: u.avgPackPrice, firstPurchase: u.firstPurchase || '', lastPurchase: u.lastPurchase || '', lines: u.lines, packsBought: u.packsBought, spend: u.spend, suppliers: u.suppliers, branches: u.branches || '',
        verified: !!(u.countUnit && u.qtyPerPack), packHow: 'team master', aboveApproved: false, flags: ['not bought on the dashboard', u.flags].filter(Boolean).join('; '), review: false, overrides: [], source: 'team'
      });
    });
    // A cost per count unit far from the category's usual one means the pack
    // read from the name is wrong (a bulk line, "1l" on a 12-litre case).
    const med = new Map();
    rows.forEach(r => { if (r.verified && r.pricePerCount > 0) { const k = r.cat + '|' + r.countUnit; (med.get(k) || med.set(k, []).get(k)).push(r.pricePerCount); } });
    rows.forEach(r => {
      const v = med.get(r.cat + '|' + r.countUnit);
      // Weight and volume only (piece prices range from a glove to a tray), and only 15x off (flour at 0.80/kg is real).
      if (!r.verified || !(r.pricePerCount > 0) || r.overrides.length || !/^from /.test(r.packHow) || !/^(KG|LTR)$/.test(r.countUnit) || !v || v.length < 5) return;
      const m = v.slice().sort((a, b) => a - b)[v.length >> 1];
      if (r.pricePerCount > m * 15 || r.pricePerCount < m / 15) {
        r.verified = false; r.review = true;
        r.flags = [`AED ${r.pricePerCount.toFixed(2)} per ${r.countUnit} is far from the usual ${m.toFixed(2)} for ${r.cat}: check the pack`, r.flags].filter(Boolean).join('; ');
      }
    });
    // Dashboard SKUs: <code>-<nnn>, numbered by first purchase within the
    // category, skipping numbers a kept SKU already uses, so an item keeps its
    // number when new items arrive.
    const taken = new Set(rows.filter(r => r.sku).map(r => r.sku));
    const next = {};
    rows.filter(r => !r.sku).sort((a, b) => String(a.firstPurchase).localeCompare(String(b.firstPurchase)) || a.item.localeCompare(b.item)).forEach(r => {
      let n = next[r.code] || 1, sku;
      do { sku = `${r.code}-${String(n).padStart(3, '0')}`; n++; } while (taken.has(sku));
      next[r.code] = n; taken.add(sku); r.sku = sku;
    });
    // Latest count per branch on its item (value as saved: last price paid at the count date).
    const byKey = new Map(rows.map(r => [r.key, r]));
    const stock = [];
    Object.entries(counts || {}).forEach(([branch, c]) => (c.rows || []).forEach(cr => {
      const r = byKey.get(itemKey(cr.matched || cr.item)) || byKey.get(itemKey(cr.item));
      const cat = r ? r.cat : invCategory(cr.stockCategory || cr.category, null, cr.item);
      const line = { branch, month: c.month, sku: (r && r.sku) || cr.sku || '', item: cr.item, matched: r ? r.item : '', cat, uom: cr.uom || (r && r.countUnit) || '', qty: +cr.qty || 0, cost: cr.value != null && cr.qty ? Math.round(cr.value / cr.qty * 10000) / 10000 : null, value: cr.value != null ? round2(cr.value) : null, basis: cr.basis || '', status: cr.status || '' };
      stock.push(line);
      if (r) { r.count = r.count || {}; const x = r.count[branch] || (r.count[branch] = { month: c.month, qty: 0, value: 0, uom: line.uom }); x.qty = round2(x.qty + line.qty); x.value = round2(x.value + (line.value || 0)); }
    }));
    rows.sort((a, b) => INV_CAT_ORDER.indexOf(a.cat) - INV_CAT_ORDER.indexOf(b.cat) || a.item.localeCompare(b.item));
    const stockValue = {};
    stock.forEach(l => { stockValue[l.branch] = round2((stockValue[l.branch] || 0) + (l.value || 0)); });
    return {
      today, rows, stock, stockValue,
      summary: { items: rows.length, verified: rows.filter(r => r.verified).length, review: rows.filter(r => r.review).length, team: rows.filter(r => r.overrides.length || r.source === 'team').length, aboveApproved: rows.filter(r => r.aboveApproved).length, stockTotal: round2(Object.values(stockValue).reduce((a, v) => a + v, 0)) }
    };
  }
  // Size of one pack from packOf tokens: "500g" / "5l" (mass, volume) or
  // "1x500" / "x500" (pieces). "20x30" is a bag size, not a count: ignored.
  // "1X10 KG" reads as 1x10 then kg: the unit after it decides.
  function invPackSize(text) {
    const t0 = String(text || '');
    if (/\d\s*\/\s*\d/.test(t0)) return null; // "24/500 GMS": 24 packs of 500 g, too loose to read
    const kgPack = /\b1\s*[x×*]\s*(\d+(?:\.\d+)?)\s*(kgs?|g|gms?|grams?|l|ltrs?|litres?|liters?|ml)\b/i.exec(t0);
    if (kgPack) { const pu = invUnit(kgPack[2]); if (pu) return { dim: pu.dim, f: +kgPack[1] * pu.f }; }
    let mass = null, n = 1;
    for (const t of packOf(t0).split(' ').filter(Boolean)) {
      const m = /^(\d+(?:\.\d+)?)(kg|g|l|ml)$/.exec(t);
      if (m && !mass) { const pu = invUnit(m[2]); mass = { dim: pu.dim, f: +m[1] * pu.f }; continue; }
      // "12x500g" = twelve 500 g packs; "6x1l" = six litres
      const mm = /^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)(kg|g|l|ml)$/.exec(t);
      if (mm && !mass) { const pu = invUnit(mm[3]); mass = { dim: pu.dim, f: +mm[1] * +mm[2] * pu.f }; continue; }
      const c = /^(?:1x|x)(\d+)$/.exec(t);
      if (c && +c[1] > 1) n *= +c[1];
    }
    if (mass) return { dim: mass.dim, f: mass.f * n };   // "5l x2" = 10 l
    if (n > 1) return { dim: 'count', f: n };            // "1x500" = 500 pieces
    return null;
  }
  function invPurchaseUnit(unitLabel) {
    const [u, pack] = String(unitLabel || '').split(' · ');
    const base = invUnit(u);
    if (base && base.dim !== 'count') return base;
    const ps = pack ? invPackSize(pack) : null;
    // "box · 9g": the size of one piece inside a box, not of the box.
    if (ps && ps.dim !== 'count' && ps.f < 0.1 && /^(box|boxes|ctn|carton|case|pack|pkt)$/i.test(String(u).trim())) return null;
    return ps || base;
  }
  const INV_CAT_RULES = [
    ['Packaging', /packag|container|disposable cup|\bbags?\b/i], ['Cleaning & Disposables', /clean|chemical|hygiene|sanit/i],
    ['Meat & Poultry', /meat|poultry|chicken|beef|lamb/i], ['Seafood', /sea ?food|fish/i], ['Dairy', /dairy|egg|cheese/i],
    ['Vegetables & Fruit', /produce|vegetable|fruit|herb/i], ['Beverages', /beverage|drink|juice/i],
    ['Dry Goods', /dry|bakery|bread|flour|sauce|spice|condiment|frozen|grocer|oil/i]
  ];
  function invCategory(countCat, matchedCat, item) {
    const hit = INV_CAT_RULES.find(([, re]) => re.test(countCat || ''));
    if (hit) return hit[0];
    if (matchedCat && PURCHASE_CATS.includes(matchedCat)) return matchedCat;
    return foodCategoryOf(item) || 'Other Food';
  }
  // Value counted rows at the dashboard's prices.
  //   items: itemCatalog(...).items (all purchases for the location)
  //   prices: approved price list document (optional)
  // Each row: matched item, price per purchase unit and its date/supplier,
  // value = qty in the purchase unit x price, status valued | no-match |
  // unit (count unit cannot be turned into the purchase unit).
  function valueInventory(rows, items, countedOn, prices, master) {
    const mix = master && master.length ? inventoryMasterIndex(master) : null;
    const ix = priceIndex({ rows: (items || []).flatMap(it => (it.names || [{ name: it.name }]).map(n => ({ item: n.name, lowest: 1, it }))) });
    const pix = prices ? priceIndex(prices) : null;
    const lastBy = (it, unit) => (it.history || []).filter(h => h.unit === unit && (!countedOn || h.date <= countedOn))[0] || null; // history is newest first
    return (rows || []).map(r => {
      const m = approvedFor(r.item, ix);
      const cu = invUnit(r.uom);
      const out = Object.assign({}, r, { matched: null, price: null, priceUnit: '', priceDate: '', supplier: '', basis: '', value: null, status: 'no-match' });
      if (m) {
        const it = m.it;
        out.matched = it.name;
        // The purchase unit the count unit converts to; else the main unit when the count has none.
        const units = (it.units || []).map(u => u.unit);
        let pick = null, factor = 1, last = null;
        // A "unit" or "box" bought is a pack of unknown size: a count is
        // priced from it only in the same unit name.
        const same = a => String(a || '').toLowerCase().replace(/[^a-z]/g, '').replace(/s$/, '');
        // The first purchase unit that converts AND has a price on or before the count;
        // a unit bought in a different size with no price must not hide a priced one.
        for (const u of units) {
          const pu = invPurchaseUnit(u);
          let f = null;
          if (cu && pu && pu.dim === cu.dim) f = cu.f / pu.f;
          else if (r.uom && same(u.split(' \u00b7 ')[0]) === same(r.uom) && !u.includes(' \u00b7 ')) f = 1;
          if (f == null) continue;
          if (!pick) { pick = u; factor = f; }
          const l = lastBy(it, u);
          if (l) { pick = u; factor = f; last = l; break; }
        }
        if (last) Object.assign(out, { price: last.price, priceUnit: pick, priceDate: last.date, supplier: last.supplier, basis: 'last', value: round2(r.qty * factor * last.price), status: 'valued', qtyInUnit: round2(r.qty * factor * 1000) / 1000, catalogCategory: it.category });
        else Object.assign(out, { status: 'unit', catalogCategory: it.category, unitsBought: units.join(', ') });
      }
      if (out.status !== 'valued' && pix) {
        const a = approvedFor(r.item, pix);
        // The list quotes per pack ("1X1000PCS", "1X10 KG"): priced only when
        // the pack size is known in the count's own dimension.
        const ps = a ? invPackSize(a.pack + ' ' + a.item) : null;
        if (a && cu && ps && ps.dim === cu.dim) {
          const factor = cu.f / ps.f;
          Object.assign(out, { matched: out.matched || a.item, price: a.lowest, priceUnit: a.pack || 'pack', priceDate: '', supplier: a.recommended || '', basis: 'approved', value: round2(r.qty * factor * a.lowest), status: 'valued', qtyInUnit: round2(r.qty * factor * 1000) / 1000 });
        }
      }
      // The Inventory Valuation knows the pack: a count in its count unit (or
      // one convertible to it) is priced at the last price paid per count unit.
      if (out.status !== 'valued' && mix && cu) {
        const mr = inventoryMasterFor(r.item, mix) || (out.matched ? inventoryMasterFor(out.matched, mix) : null);
        const mu = mr && invUnit(mr.countUnit === 'LTR' ? 'l' : mr.countUnit);
        const cost = mr && (mr.pricePerCount > 0 ? mr.pricePerCount : mr.pricePerPack > 0 && mr.qtyPerPack > 0 ? mr.pricePerPack / mr.qtyPerPack : null);
        if (mu && cost && mu.dim === cu.dim) {
          const factor = cu.f / mu.f;
          Object.assign(out, { matched: out.matched || mr.item, price: round2(cost * 10000) / 10000, priceUnit: mr.countUnit, priceDate: mr.lastPurchase || '', supplier: mr.supplier || '', basis: 'master', value: round2(r.qty * factor * cost), status: 'valued', qtyInUnit: round2(r.qty * factor * 1000) / 1000 });
        }
      }
      // A unit cost in the sheet (per counted unit; the dashboard's sheet
      // prefills the last price) wins when it differs: the team knows the pack.
      if (r.cost > 0 && !(out.status === 'valued' && Math.abs(out.value - r.qty * r.cost) < 0.01)) {
        Object.assign(out, { price: r.cost, priceUnit: r.uom || 'unit', priceDate: '', supplier: '', basis: 'sheet', value: round2(r.qty * r.cost), status: 'valued', qtyInUnit: r.qty });
      }
      out.stockCategory = invCategory(r.category, out.catalogCategory, r.item);
      return out;
    });
  }
  function validateInventory(b) {
    const v = b && b.inv;
    if (!v || typeof v !== 'object') return 'inv required';
    if (!isMonth(v.month)) return 'month must be YYYY-MM';
    if (!BRANCHES.includes(v.location)) return 'location must be ' + BRANCHES.join(' or ');
    if (v.delete) return null;
    if (!isDate(v.countedOn)) return 'countedOn must be YYYY-MM-DD';
    if (!Array.isArray(v.rows) || !v.rows.length) return 'rows required';
    if (v.rows.length > INV_MAX) return `at most ${INV_MAX} rows`;
    for (const r of v.rows) {
      if (!r || typeof r.item !== 'string' || !r.item.trim()) return 'every row needs an item';
      if (!Number.isFinite(r.qty)) return `count for "${String(r.item).slice(0, 40)}" is not a number`;
      if (r.value != null && !(Number.isFinite(r.value) && r.value >= 0)) return `value for "${String(r.item).slice(0, 40)}" is not valid`;
      if (r.stockCategory && !PURCHASE_CATS.includes(r.stockCategory)) return 'unknown stock category';
    }
    return null;
  }
  const INV_FIELDS = { sheet: 60, item: 160, sku: 40, code: 20, category: 60, uom: 20, pack: 40, matched: 160, priceUnit: 40, priceDate: 10, supplier: 120, basis: 10, status: 10, stockCategory: 40 };
  function cleanInventory(v, now) {
    const rows = v.rows.map(r => {
      const o = {};
      Object.entries(INV_FIELDS).forEach(([k, n]) => { if (r[k] != null && r[k] !== '') o[k] = String(r[k]).slice(0, n); });
      o.qty = +r.qty;
      ['value', 'price', 'opening', 'qtyInUnit', 'cost'].forEach(k => { if (Number.isFinite(r[k])) o[k] = +r[k]; });
      if (!o.stockCategory) o.stockCategory = invCategory(o.category, null, o.item);
      return o;
    });
    return { location: v.location, countedOn: v.countedOn, fileName: String(v.fileName || '').slice(0, 160), savedAt: now, rows };
  }
  // Saved counts of one month -> closing stock rows per location and category
  // (read-only, source 'inventory'); unvalued items add nothing.
  function inventoryStock(doc) {
    const out = [];
    Object.entries((doc && doc.counts) || {}).forEach(([loc, c]) => {
      const by = {};
      (c.rows || []).forEach(r => { if (r.value > 0) by[r.stockCategory] = (by[r.stockCategory] || 0) + r.value; });
      Object.entries(by).forEach(([cat, v]) => out.push({ id: `inv-${doc.month}-${loc}-${cat}`, source: 'inventory', readOnly: true, countedOn: c.countedOn, location: loc, category: cat, closingValue: round2(v), fileName: c.fileName }));
    });
    return out;
  }
  function inventorySummary(c) {
    const rows = (c && c.rows) || [];
    const v = rows.filter(r => r.status === 'valued');
    return { items: rows.length, valued: v.length, noMatch: rows.filter(r => r.status === 'no-match').length, unit: rows.filter(r => r.status === 'unit').length, value: round2(v.reduce((a, r) => a + (r.value || 0), 0)) };
  }

  // ---------- Zoho Books -> rows (api/_lib/zoho-finance.js stores the raw data) ----------
  // A bill line is a purchase when its account is a cost of goods, packaging
  // or stock (Inventory Asset) account; equipment, services and other
  // accounts are not purchases. Food lines are sorted by item name; what no
  // word matches goes to Other Food.
  const FOOD_WORDS = [
    ['Meat & Poultry', /chicken|beef|\blamb\b|mutton|meat|mince|burger patt|patty|steak|turkey|sausage|bacon|wing|breast|thigh|kofta|shawarma|liver/i],
    ['Seafood', /shrimp|prawn|fish|salmon|tuna|calamari|squid|seafood|crab|hammour|sea ?bass/i],
    ['Dairy', /milk|chee?se|chhese|parmesan|mozzarella|cheddar|labneh|laban|yogh?urt|butter|cream|halloumi|feta|ghee|\beggs?\b|kashkaval|akkawi|emmental|gouda|ricotta|mascarpone|whip/i],
    ['Vegetables & Fruit', /kiwi|melon|edamame|tomato|onion|potato|lettuce|cabb?a?ge|cabge|spi?a?nach|capc?i?cum|avacado|pomm?o?granate|chives|rosemar+y|lolo|lollo|iceberg|romaine|cucumber|pepper|capsicum|carrot|garlic|ginger|lemon|lime|apple|banana|orange|berr|avocado|mushroom|cabbage|spinach|pars[le]+y|mint|coriander|herb|thyme|basil|rosemary|dill leaves|broccoli|cauliflower|zucchini|eggplant|radish|beetroot|celery|leek|corn|veg|fruit|salad leaves|rocket|rocca|arugula|mango|(?:green|garden) peas|jalape|olive|pomegranate(?! molasses)/i],
    ['Beverages', /\bwater\b|juice|soda|cola|pepsi|7 ?up|sprite|drink|beverage|coffee|tea\b|syrup|\bcan\b|energy|fizz/i],
    ['Dry Goods', /sause|snack|dessert|tart shell|shell sweet|rice|flour|oil|sugar|salt|spice|chill?(i|y)|cardamom|quin[oa]+|bulgh?u[rl]|burghul|bran\b|zat?h?a+r|masala|bicarbonate|almond|sauce|mayo|ketchup|mustard|vinegar|pasta|noodle|bread|bun|roll\b|bagel|begal|tortilla|wrap|pita|seed|nut|bean|lentil|chick ?peas?|tahin|honey|powder|saffron|cashew|\bpaste\b|papdi|crumb|starch|stock|seasoning|dough|frozen|fries|wedges|zaatar|za'atar|molasses|semolina|pickle|dill chips|chile|chili|paprika|cumin|sumac|oregano|yeast|vanilla|chocolate|syrup|jam|dates/i]
  ];
  // Words that outrank a produce or meat word in the same name: "MIRINDA ORANGE
  // 300ML" is a drink, "OLIVE OIL" and "POTATO BUN" are dry goods. Dry Goods first:
  // "PERI-PERI SAUCE 250 ML" is a sauce, not a drink.
  const FOOD_PRIORITY = [
    ['Dry Goods', /\boil\b|flour|powder|\bbuns?\b|\bbread\b|sauce|\bfries\b|wedges/i],
    ['Beverages', /mirinda|mountain dew|pepsi|7 ?up|\bcola\b|sprite|\bsoda\b|juice|\d+ ?ml\b/i]
  ];
  const foodCategoryOf = name => { const hit = FOOD_PRIORITY.find(([, re]) => re.test(name || '')) || FOOD_WORDS.find(([, re]) => re.test(name || '')); return hit ? hit[0] : null; };
  const CLEANING_WORDS = /baking (sheet|paper)|hair ?net|glove|tissue|napkin|wip(?:e|es|s)\b|broom|dustpan|detergent|sanitiz(?:er|ing)\b|soap|bleach|apron|garbage|trash bag|cling|foil|cleaning|mop|sponge|microfib|towel|pot wash|dish ?wash|thermal roll|maxi roll|kitchen roll/i;
  // Packaging booked to a cost-of-goods account is still packaging.
  const PACKAGING_WORDS = /ctlry|\bbox\b|boxes|\bbag\b|bags|\btub\b|container|\bcont\b|\blid\b|lids|\bcups?\b|cutlery|liner|grease ?proof|kraft|bagasse|pet bottle|pizza stand|straw|sleeve|sticker|label|takeaway|take away/i;
  const isFoodAccount = a => /^cost of goods sold$|^cogs\b|inventory asset|food cost|raw material/i.test(a || '');
  const isPackagingAccount = a => /packag/i.test(a || '');
  // Zoho locations end in "- MC" (Motor City) or "- J" (Jaddaf, e.g.
  // "Smash & Stack - J"); a Jaddaf account ("COGS-Al Jaddaf") also counts.
  // Anything else is Motor City and is listed by zohoNoKitchen.
  const JADDAF_LOC = /\s-\s*J$/i, MC_LOC = /\s-\s*MC$/i;
  const zohoBranch = (account, location) => (/jaddaf/i.test(account || '') || /jaddaf/i.test(location || '') || JADDAF_LOC.test(String(location || '').trim()) ? 'Jaddaf' : 'Motor City');
  // A Zoho bill's kitchen. When the team's PO & invoice tracker has the invoice
  // (public/grpo.js), the tracker's branch is set on a copy as bill.kitchen:
  // Zoho often books Jaddaf food under Motor City's location. Else Zoho's location.
  const billBranch = b => (b && b.kitchen) || zohoBranch('', (b && (b.location_name || b.location)) || '');
  // Live Zoho bills whose location names no kitchen (user, 5 Dec 2026: it
  // depends on the bill, so they stay Motor City and are flagged to fix in Zoho).
  function zohoNoKitchen(bills) {
    const list = (bills || []).filter(b => b && b.status !== 'void' && b.status !== 'draft' && b.location_name &&
      !JADDAF_LOC.test(b.location_name.trim()) && !MC_LOC.test(b.location_name.trim()) && !/jaddaf/i.test(b.location_name));
    return { count: list.length, amount: Math.round(list.reduce((a, b) => a + (+b.total || 0), 0) * 100) / 100, locations: [...new Set(list.map(b => b.location_name))], bills: list };
  }
  // A purchase order is a commitment, an invoice (Zoho bill) is the purchase
  // (user, 5 Dec 2026: keep the two records apart). What a PO still has to be
  // invoiced = its total x the share of line value not yet billed; a PO
  // without lines counts whole. Drafts were never sent to the supplier.
  function poUnbilled(p) {
    const total = +(p && p.total) || 0;
    const lines = (p && p.lines) || null;
    if (!lines || !lines.length) return total;
    const all = lines.reduce((a, l) => a + (+l.qty || 0) * (+l.rate || 0), 0);
    if (!(all > 0)) return total;
    const left = lines.reduce((a, l) => a + Math.max(0, (+l.qty || 0) - (+l.billed || 0)) * (+l.rate || 0), 0);
    return Math.round(total * left / all * 100) / 100;
  }
  // Value still to be delivered: lines neither received nor billed in Zoho
  // (a bill is evidence of delivery: the team rarely marks POs received). A
  // PO marked received in full has nothing left.
  function poUndelivered(p) {
    if (/^received$/i.test(String(p && p.received || ''))) return 0;
    const total = +(p && p.total) || 0;
    const lines = (p && p.lines) || null;
    if (!lines || !lines.length) return poUnbilled(p);
    const all = lines.reduce((a, l) => a + (+l.qty || 0) * (+l.rate || 0), 0);
    if (!(all > 0)) return poUnbilled(p);
    const left = lines.reduce((a, l) => a + Math.max(0, (+l.qty || 0) - Math.max(+l.received || 0, +l.billed || 0)) * (+l.rate || 0), 0);
    return Math.round(total * left / all * 100) / 100;
  }
  // Received (or billed) but not yet invoiced in full: goods in, bill missing.
  function poReceivedNotBilled(p) {
    const lines = (p && p.lines) || null;
    if (!lines || !lines.length) return 0;
    const all = lines.reduce((a, l) => a + (+l.qty || 0) * (+l.rate || 0), 0);
    if (!(all > 0)) return 0;
    const v = lines.reduce((a, l) => a + Math.max(0, Math.min(+l.qty || 0, +l.received || 0) - (+l.billed || 0)) * (+l.rate || 0), 0);
    return Math.round((+p.total || 0) * v / all * 100) / 100;
  }
  const poIsDraft = p => String(p && p.status || '').toLowerCase() === 'draft';
  // Lump-sum bill lines ("COGS", no item) take the supplier's usual food
  // category: the one with most of its itemised spend in the rows given.
  // Totals never change; only the category split does (catBy 'supplier').
  function supplierCategories(rows) {
    const by = new Map();
    (rows || []).forEach(r => {
      if (!r || isGenericLine(r) || !FOOD_CATS.includes(r.category) || r.category === 'Other Food') return;
      const k = supplierKey(r.supplier); if (!k) return;
      const m = by.get(k) || by.set(k, {}).get(k);
      m[r.category] = (m[r.category] || 0) + (+r.qty || 0) * (+r.unitCost || 0);
    });
    const out = new Map();
    by.forEach((m, k) => { const top = Object.entries(m).sort((a, b) => b[1] - a[1])[0]; if (top) out.set(k, top[0]); });
    return out;
  }
  function applySupplierCategory(rows, map) {
    return (rows || []).map(r => {
      if (!r || r.category !== 'Other Food' || !isGenericLine(r)) return r;
      const c = map.get(supplierKey(r.supplier));
      return c ? Object.assign({}, r, { category: c, catBy: 'supplier' }) : r;
    });
  }
  function zohoLineCategory(line) {
    const name = line.name || '';
    if (isPackagingAccount(line.account)) return CLEANING_WORDS.test(name) ? 'Cleaning & Disposables' : 'Packaging';
    if (!isFoodAccount(line.account)) return null;
    if (CLEANING_WORDS.test(name)) return 'Cleaning & Disposables';
    if (PACKAGING_WORDS.test(name)) return 'Packaging';
    return foodCategoryOf(name) || 'Other Food';
  }
  // One stored bill (zoho-finance slimBill) -> purchase rows (read-only, source 'zoho').
  // A bill awaiting approval in Zoho is goods already received: on an accrual
  // basis it is a purchase, cost of goods and an open payable, as before.
  // It is never overdue (nobody can pay it before it is approved), and
  // Purchasing lists such bills apart (zohoPendingBills). Leaving them out of
  // purchases (tried 8 Dec 2026, 81% of December's food purchases) put the
  // month's gross profit at 98%.
  const isPendingBill = b => /pending/i.test(String((b && b.status) || ''));
  function zohoPendingBills(bills, from, to, locs) {
    const list = (bills || []).filter(b => isPendingBill(b) && (!from || (b.date || '') >= from) && (!to || (b.date || '') <= to) &&
      (!locs || locs.includes(billBranch(b))));
    return { count: list.length, amount: list.reduce((n, b) => n + (+b.total || 0), 0) };
  }
  // A line's ex-VAT amount. On a VAT-inclusive bill Zoho's line totals are
  // usually already ex-VAT (the rate carries the VAT): 49 of 49 stored
  // inclusive bills had sub-total equal to their line totals, so dividing
  // again cut purchases by 5%. Lines that do carry VAT sum to the sub-total
  // times 1.05 and are divided as before.
  function billLineNet(bill, l) {
    if (!bill || !bill.inclusive) return l.total;
    const sum = (bill.lines || []).reduce((s, x) => s + (+x.total || 0), 0);
    if (bill.subTotal != null && Math.abs(sum - bill.subTotal) <= 0.05 + Math.abs(bill.subTotal) * 0.0005) return l.total;
    return l.total / (1 + (l.tax != null && isFinite(l.tax) ? l.tax : 5) / 100);
  }
  function zohoBillToPurchases(bill) {
    // A rejected bill is not a purchase: Zoho's P&L leaves it out, and the
    // payables rule (liveBill) already drops it, so purchases must too.
    if (/rejected/i.test((bill && bill.status) || '')) return [];
    const out = [];
    (bill.lines || []).forEach((l, i) => {
      const cat0 = zohoLineCategory(l);
      if (!cat0 || !l.total) return;
      const category = cat0 === 'Other Food' && isNonFood({ item: l.name, supplier: bill.vendor }) ? NONFOOD_CAT : cat0;
      // A bill entered VAT-inclusive carries VAT in its line totals: take it
      // out (the line's tax %, else 5%) so every purchase is ex-VAT.
      const net = billLineNet(bill, l);
      // A negative line (a return or discount) lowers cost of goods; it is
      // kept as one credit line, never as an item price.
      if (net < 0) {
        out.push({ id: `z${bill.id}-${i}`, source: 'zoho', readOnly: true, billId: bill.id, credit: true, date: bill.date, location: bill.kitchen || zohoBranch(l.account, bill.location), supplier: bill.vendor, invoiceNo: bill.number, category, item: `(credit) ${l.name || 'discount or return'}`, qty: 1, unit: 'unit', unitCost: Math.round(net * 10000) / 10000, account: l.account });
        return;
      }
      const qty = l.qty > 0 ? l.qty : 1;
      out.push({
        id: `z${bill.id}-${i}`, source: 'zoho', readOnly: true, billId: bill.id,
        date: bill.date, location: bill.kitchen || zohoBranch(l.account, bill.location), supplier: bill.vendor, invoiceNo: bill.number,
        category, item: l.name || '(no description)', qty, unit: l.unit || 'unit',
        // Unit cost such that qty x unitCost is Zoho's own line total (ex-VAT).
        unitCost: Math.round((net / qty) * 10000) / 10000, account: l.account
      });
    });
    // A bill-level discount lowers what the bill cost: one credit line under
    // the category of the bill's largest purchase line, so the bill's
    // purchases equal its sub-total after discount.
    const disc = +bill.discount || 0;
    const top = out.filter(x => !x.credit).sort((x, y) => y.qty * y.unitCost - x.qty * x.unitCost)[0];
    if (disc > 0 && top) {
      // Only the share on purchase lines (a bill may also carry equipment or
      // services, which are not purchases).
      const allLines = (bill.lines || []).reduce((n, l) => n + Math.max(+l.total || 0, 0), 0);
      const bought = out.filter(x => !x.credit).reduce((n, x) => n + x.qty * x.unitCost, 0);
      const d = (bill.discountBeforeTax === false ? disc / 1.05 : disc) * (allLines > 0 ? Math.min(1, bought / allLines) : 1);
      out.push({ id: `z${bill.id}-disc`, source: 'zoho', readOnly: true, billId: bill.id, credit: true, date: bill.date, location: top.location, supplier: bill.vendor, invoiceNo: bill.number, category: top.category, item: '(credit) bill discount', qty: 1, unit: 'unit', unitCost: -Math.round(d * 10000) / 10000, account: top.account });
    }
    // The bill's adjustment (rounding, a shipping charge) is part of Zoho's
    // total: one line under the largest purchase line's category, ex-VAT.
    // A bill with no purchase lines carries no purchase adjustment.
    const adj = +bill.adjustment || 0;
    if (adj && top) {
      const net = bill.inclusive ? adj / 1.05 : adj;
      out.push({ id: `z${bill.id}-adj`, source: 'zoho', readOnly: true, billId: bill.id, credit: net < 0 || undefined, date: bill.date, location: top.location, supplier: bill.vendor, invoiceNo: bill.number, category: top.category, item: 'Bill adjustment', qty: 1, unit: 'unit', unitCost: Math.round(net * 10000) / 10000, account: 'Bill adjustment' });
    }
    return out;
  }
  // A Zoho P&L expense account -> an expense category; null = not an
  // expense here (aggregator commission comes from the orders).
  function zohoAccountCategory(name) {
    const n = String(name || '');
    // Platform charges (commission, marketing, fees booked against an
    // aggregator, card or merchant fees) come from the orders, invoices and
    // bank settlements (platformCosts); counting the Zoho account too would
    // charge them twice.
    if (/talabat|deliveroo|careem|keeta|\bnoon\b|aggregat|delivery hero|merchant (fee|charge|discount)|card (fee|charge)|payment gateway|acquir/i.test(n)) return null;
    if (/commission/i.test(n) && /portal/i.test(n)) return null;
    // Bill discounts already lower cost of goods (a credit line per bill in
    // zohoBillToPurchases); Zoho's "Purchase Discounts" account is the same money
    // (Sep–Nov 2026: 280.00, 55.01, 110.07), so it is not a negative expense too.
    if (/purchase discount/i.test(n)) return null;
    // Gratuity and leave pay are provisions, which come from the HR estimate
    // (feProvisions); as salary they would also replace the month's payroll.
    if (/gratuity|leave pay|leave salary|end of service/i.test(n)) return null;
    if (/rent|lease/i.test(n)) return 'Rent';
    // Only real pay: a booked salary replaces the monthly payroll setting for
    // that month, so staff welfare, gratuity or freelance stay under Other.
    if (/salar|wage|payroll/i.test(n)) return 'Salaries & Staff';
    // Depreciation is below EBITDA (the management accounts give it); it is
    // never an operating expense here (it used to fall into Other).
    if (/deprec|amorti[sz]/i.test(n)) return null;
    // Visa, labour card and work permits are staff costs (the management
    // accounts put them under payroll & visa), not a booked salary: they do
    // not replace the payroll setting.
    if (/\bvisa\b|labou?r card|work permit|\bmohre\b|emirates id/i.test(n)) return 'Visa & Staff Costs';
    if (/utilit|dewa|electric|water|internet|telephone|etisalat|\bdu\b|\bgas\b/i.test(n)) return 'Utilities';
    if (/market|advert|promotion|social media|influencer/i.test(n)) return 'Marketing';
    if (/repair|maintenance/i.test(n)) return 'Repairs & Maintenance';
    if (/licen|government|permit|municipal|registration|bank (fee|charge)/i.test(n)) return 'Licences & Fees';
    if (/petty/i.test(n)) return 'Petty Cash';
    if (/software|subscription|\bsaas\b|licen[cs]e fee.*software/i.test(n)) return 'IT & Software';
    if (/professional|legal|audit|accounting fee|consult|freelance|administrative/i.test(n)) return 'Professional & Legal';
    if (/insurance/i.test(n)) return 'Insurance';
    if (/office|printing|stationer|cleaning|sanitiz|sanitis|uniform|supplies/i.test(n)) return 'Office & Supplies';
    if (/automobile|vehicle|fuel|petrol|gasoline|parking|salik|car /i.test(n)) return 'Vehicle';
    return 'Other';
  }
  // Zoho expense accounts for [from, to], from each month's P&L accounts
  // (trend[].accounts: opex + nonop): spread by days like payroll (a month
  // still running counts its days up to today). Rows carry the Zoho account.
  // Regular monthly costs (rent, depreciation, insurance, licences, software,
  // utilities, internet, bank fees). Zoho's bookkeeping of these stopped after
  // Sep 2026 while bills went on (user asked, 5 Dec 2026): a month that has
  // not booked one of them gets an estimate, the median of its last (up to
  // 3) bookings within the 6 months before, marked estimated, until Zoho books
  // the real figure. Salaries are not here: the payroll setting / HR sheet
  // already fills months with no booked salary.
  const RECURRING = /rent|lease|deprec|insurance|licen[cs]e|software|subscription|utilit|dewa|electric|water|internet|\bit and\b|bank (fee|charge)/i;
  const isRecurringAccount = n => RECURRING.test(n || '') && !!zohoAccountCategory(n) && !/salar|wage|payroll/i.test(n || '');
  // Signed contracts for regular costs (Drive folder, read 5 Dec 2026). A
  // month Zoho has not booked the account for takes the contract's monthly
  // amount instead of the median. Motor City rent: Ejari 0220260427002232,
  // Joud West shop 11, AED 200,000 a year (600,000 over 3 years), matching
  // Zoho's 16,666.67 a month. Not here: the fire AMC (invoiced once a year,
  // already a Zoho bill) and Jaddaf rent (no lease in the folder; the median
  // of its bookings stays).
  const CONTRACT_COSTS = [
    { account: 'Rent Expense', location: 'Motor City', monthly: 16666.67, from: '2026-05', to: '2029-04', source: 'Ejari 0220260427002232 (AED 200,000 a year, 1 May 2026 – 30 Apr 2029)' },
    // Management accounts, Site View (Finance workbooks, 7 Dec 2026): AED 120,000 a year from 8 Jul 2026;
    // Zoho booked 10,000 a month Jul–Sep. No lease in the Drive folder, so the first year only.
    { account: 'Rent Expense-Al Jaddaf', location: 'Jaddaf', monthly: 10000, from: '2026-07', to: '2027-06', source: 'Management accounts, Site View (AED 120,000 a year from 8 Jul 2026)' }
  ];
  const contractFor = (name, key) => CONTRACT_COSTS.find(c => c.account === name && key >= c.from && key <= c.to) || null;
  function recurringEstimates(trend, key) {
    const prior = (trend || []).filter(t => t.accounts && t.key < key).sort((a, b) => a.key.localeCompare(b.key)).filter(t => monthsBetween(t.key, key).length <= 7);
    const cur = (trend || []).find(t => t.key === key);
    const booked = new Set(((cur && cur.accounts && cur.accounts.opex) || []).concat((cur && cur.accounts && cur.accounts.nonop) || []).filter(a => a.amount).map(a => a.name));
    const hist = new Map();
    prior.forEach(t => (t.accounts.opex || []).concat(t.accounts.nonop || []).forEach(a => { if (a.amount && isRecurringAccount(a.name)) (hist.get(a.name) || hist.set(a.name, []).get(a.name)).push({ m: t.key, v: a.amount }); }));
    const out = [];
    CONTRACT_COSTS.forEach(c => {
      if (booked.has(c.account) || !contractFor(c.account, key)) return;
      out.push({ name: c.account, amount: c.monthly, estimated: true, contract: c.source, location: c.location, basis: [] });
    });
    hist.forEach((list, name) => {
      if (booked.has(name) || out.some(o => o.name === name)) return;
      // Median, not mean: one-off bills (a yearly software licence of 42K in
      // Jul 2026, a 13.8K utilities bill in Sep) must not set the month.
      const last = list.slice(-3), v = last.map(x => x.v).sort((a, b) => a - b), h = v.length >> 1;
      const mid = round2(v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2);
      if (mid) out.push({ name, amount: mid, estimated: true, basis: last.map(x => x.m) });
    });
    return out;
  }
  function zohoExpenseRows(trend, from, to, today, locs) {
    const out = [];
    if (!from || !to) return out;
    const end = today && to > today ? today : to;
    (trend || []).forEach(t => {
      if (!t.accounts || t.key < from.slice(0, 7) || t.key > end.slice(0, 7)) return;
      const mStart = t.key + '-01', mEndFull = `${t.key}-${String(daysInMonth(t.key)).padStart(2, '0')}`;
      const mEnd = today && today < mEndFull && today.slice(0, 7) === t.key ? today : mEndFull;
      const a = from > mStart ? from : mStart, b = end < mEnd ? end : mEnd;
      if (a > b) return;
      const span = (Date.parse(mEnd + 'T00:00:00Z') - Date.parse(mStart + 'T00:00:00Z')) / DAY + 1;
      // An estimate or contract amount is a whole month's cost, so it spreads
      // over every day of the month. So does a booked recurring cost (rent,
      // utilities…): spread over the days to date, booking December's rent
      // moved 1–8 Dec profit by a whole month's rent. Other booked amounts
      // cover the days to date.
      const spanFull = daysInMonth(t.key);
      const days = (Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY + 1;
      (t.accounts.opex || []).concat(t.accounts.nonop || []).concat(recurringEstimates(trend, t.key)).forEach(acc => {
        const category = zohoAccountCategory(acc.name);
        if (!category || !acc.amount) return;
        // A contract names its kitchen (Motor City rent); else the account.
        const ct = CONTRACT_COSTS.find(c => c.account === acc.name);
        const location = acc.location || (ct && ct.location) || zohoAccountLocation(acc.name);
        if (location !== 'Group' && locs && !locs.includes(location)) return;
        const row = { id: `za-${t.key}-${acc.name}${acc.estimated ? '-est' : ''}`, source: 'zoho', readOnly: true, month: t.key, date: t.key, location, category, vendor: acc.estimated ? `${acc.name} (est.)` : acc.name, account: acc.name, amount: round2(acc.amount * days / (acc.estimated || isRecurringAccount(acc.name) ? spanFull : span)), monthAmount: acc.amount, days, span: acc.estimated || isRecurringAccount(acc.name) ? spanFull : span };
        if (acc.estimated) Object.assign(row, { estimated: true, basis: acc.basis, note: acc.contract ? `Not booked in Zoho for ${t.key}: per contract, ${acc.contract}` : `Not booked in Zoho for ${t.key}: median of ${acc.basis.join(', ')}` });
        if (acc.contract) Object.assign(row, { contract: acc.contract, vendor: `${acc.name} (contract)` });
        out.push(row);
      });
    });
    return out;
  }
  // Aggregator payouts from Zoho transfers: each one pays the sales since the
  // channel's previous transfer (the first: from its own date).
  function zohoPayoutRows(doc) {
    const out = [];
    const last = {};
    ((doc && doc.transfers) || []).slice().sort((a, b) => a.date.localeCompare(b.date)).forEach(t => {
      const prev = last[t.channel];
      const periodFrom = prev ? addDays(prev, 1) : t.date;
      out.push({ id: 'zp-' + t.id, source: 'zoho', readOnly: true, fifo: true, channel: t.channel, location: 'Motor City', periodFrom: periodFrom <= t.date ? periodFrom : t.date, periodTo: t.date, received: t.amount, receivedOn: t.date, ref: 'Zoho transfer to ' + (t.to || 'bank') });
      last[t.channel] = t.date;
    });
    return out;
  }
  // Daily sales booked in Zoho (zoho-finance syncPayouts `declared`): the
  // declared side of the reconciliation, read-only. Motor City only: Jaddaf
  // opened on UrbanPiper after Zoho's daily bookings stopped.
  function zohoReconRows(doc) {
    return ((doc && doc.declared) || []).filter(d => TENDERS.includes(d.tender) && d.amount > 0).map(d => ({
      id: `zr-${d.date}-${d.tender}`, source: 'zoho', readOnly: true, date: d.date, location: 'Motor City', tender: d.tender,
      declared: round2(d.amount), note: `Booked in Zoho${d.n > 1 ? ` (${d.n} entries)` : ''}`
    }));
  }
  // The last day Zoho has daily sales booked for.
  const zohoReconLastDay = doc => ((doc && doc.declared) || []).reduce((m, d) => (d.date > m ? d.date : m), '');
  const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);

  // ---------- settings: food-cost target and monthly payroll ----------
  // finance_settings.json: { foodCostTarget, payroll: [{ from: 'YYYY-MM', monthly }], updatedAt }.
  // A pay change is a new row with its own "from" month, so earlier months
  // keep the amount they had.
  const SETTINGS_KEY = 'finance_settings.json';
  const defaultSettings = () => ({ foodCostTarget: 0.25, payroll: [{ from: '2026-08', monthly: 71700 }], updatedAt: 0 });
  function validateSettings(x) {
    if (!x || typeof x !== 'object') return 'settings must be an object';
    if (typeof x.foodCostTarget !== 'number' || !(x.foodCostTarget > 0 && x.foodCostTarget < 1)) return 'Food cost target must be between 0% and 100%';
    if (!Array.isArray(x.payroll) || x.payroll.length > 60) return 'payroll must be a list of at most 60 rows';
    const seen = new Set();
    for (const r of x.payroll) {
      if (!r || !isMonth(r.from)) return 'Each payroll row needs a "from" month (YYYY-MM)';
      if (typeof r.monthly !== 'number' || !isFinite(r.monthly) || r.monthly < 0 || r.monthly > 1e8) return 'Monthly payroll must be a number from 0';
      if (seen.has(r.from)) return `Two payroll rows start in ${r.from}`;
      seen.add(r.from);
    }
    // Optional monthly expense budget per category (Expenses & Budget).
    if (x.budget != null) {
      if (typeof x.budget !== 'object' || Array.isArray(x.budget)) return 'budget must be an object of category: monthly amount';
      for (const [c, v] of Object.entries(x.budget)) {
        if (!EXPENSE_CATS.includes(c)) return `Unknown budget category: ${String(c).slice(0, 40)}`;
        if (typeof v !== 'number' || !isFinite(v) || v < 0 || v > 1e8) return `Budget for ${c} must be a number from 0`;
      }
    }
    return null;
  }
  const cleanSettings = (x, now) => ({
    foodCostTarget: Math.round(x.foodCostTarget * 10000) / 10000,
    payroll: x.payroll.map(r => ({ from: r.from, monthly: round2(r.monthly) })).sort((a, b) => a.from.localeCompare(b.from)),
    ...(x.budget ? { budget: Object.fromEntries(Object.entries(x.budget).filter(([c]) => EXPENSE_CATS.includes(c)).map(([c, v]) => [c, round2(v)])) } : {}),
    updatedAt: now
  });
  // Days a balance represents of a flow over `days` days (DSO: receivables ÷
  // credit sales per day; DPO: payables ÷ purchases per day). null without a flow.
  const daysOutstanding = (balance, flow, days) => (flow > 0 && days > 0 ? round2(balance / (flow / days)) : null);
  // ---------- Expense budget vs actual (Expenses & Budget) ----------
  // A monthly amount over from..to: each month's amount × its days in the
  // range ÷ its days (a whole month gets the whole amount).
  function budgetFor(monthly, from, to) {
    if (!monthly || !from || !to || from > to) return 0;
    let total = 0;
    monthsBetween(from.slice(0, 7), to.slice(0, 7)).forEach(m => {
      const dim = daysInMonth(m), a = from > m + '-01' ? from : m + '-01', e = `${m}-${String(dim).padStart(2, '0')}`, b = to < e ? to : e;
      const days = Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000) + 1;
      total += monthly * days / dim;
    });
    return round2(total);
  }
  const median = a => { const v = a.filter(x => x != null && isFinite(x)).sort((x, y) => x - y); if (!v.length) return null; const m = Math.floor(v.length / 2); return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
  // Per category: budget for the range (the setting, else the baseline = the
  // median of the last whole months' actuals, prorated the same way), actual,
  // variance (actual − budget; positive = over) and variance %.
  // actual: { cat: amount }; history: [{ cat: amount }, …] for the months before.
  const sum0 = a => a.reduce((x, y) => x + y, 0);
  function budgetVsActual(actual, settingsBudget, history, from, to) {
    const cats = Array.from(new Set(EXPENSE_CATS.concat(Object.keys(actual || {})))).filter(c => (actual && actual[c]) || (settingsBudget && settingsBudget[c] != null) || (history || []).some(h => h[c]));
    const rows = cats.map(c => {
      const set = settingsBudget && settingsBudget[c] != null;
      const base = set ? settingsBudget[c] : median((history || []).map(h => h[c] || 0));
      const budget = base == null ? null : budgetFor(base, from, to);
      const act = round2((actual && actual[c]) || 0);
      const variance = budget == null ? null : round2(act - budget);
      return { category: c, monthly: base == null ? null : round2(base), basis: set ? 'budget' : base == null ? 'none' : 'baseline', budget, actual: act, variance, variancePct: budget ? variance / budget : null, over: variance != null && variance > 0.5 };
    }).sort((a, b) => b.actual - a.actual);
    // A category with no budget and no baseline (no history yet) is left out of
    // the totals, so budget and actual cover the same categories; it is counted apart.
    const budgeted = rows.filter(r => r.budget != null);
    const t = budgeted.reduce((s, r) => ({ budget: s.budget + r.budget, actual: s.actual + r.actual }), { budget: 0, actual: 0 });
    const unb = rows.filter(r => r.budget == null);
    return { rows, budget: round2(t.budget), actual: round2(t.actual), unbudgeted: { count: unb.length, actual: round2(sum0(unb.map(r => r.actual))) }, variance: round2(t.actual - t.budget), variancePct: t.budget ? (t.actual - t.budget) / t.budget : null, anyBudget: rows.some(r => r.basis === 'budget') };
  }
  // Monthly payroll in force for a month (0 before the first row). A month
  // the HR salary sheet covers uses what was actually paid
  // (settings.payrollActual, from hr_payroll.json via /api/entries?settings=1).
  function payrollFor(settings, month) {
    const act = settings && settings.payrollActual;
    if (act && act[month] != null && isFinite(act[month])) return +act[month];
    let amt = 0;
    ((settings && settings.payroll) || []).slice().sort((a, b) => a.from.localeCompare(b.from)).forEach(r => { if (r.from <= month) amt = r.monthly; });
    return amt;
  }
  // Payroll cost for [from, to] per month and branch: the month's payroll ×
  // the days of it inside the window ÷ its days, split by each branch's share
  // of that whole month's Net Sales (shareOf(month) -> { Branch: share }).
  // Sources, first that has the month: the HR salary sheet (payrollActual),
  // then salary entries (typed, or booked in Zoho: expenseRows, every loaded
  // expense row, above 0), then the payroll setting. A typed salary entry
  // still replaces the sheet (the team's own record); a Zoho booking does not
  // (hrMonthBeatsZoho: the caller drops Zoho salary rows for those months).
  // So salary is never counted twice. locs: the branches in scope.
  // The kitchen a Zoho account belongs to: "- JD" / "- MC" or a kitchen in
  // its name, else Group (head office).
  function zohoAccountLocation(name) {
    return /jaddaf|-\s*JD?\s*$/i.test(name) ? 'Jaddaf' : /motor city|-\s*MC\s*$/i.test(name) ? 'Motor City' : 'Group';
  }

  function payrollCost(settings, from, to, shareOf, expenseRows, locs) {
    const out = [];
    if (!from || !to || from > to) return out;
    const act = (settings && settings.payrollActual) || {};
    const hasHr = m => act[m] != null && isFinite(act[m]);
    // Booked salary replaces the setting for its own kitchen only (month|kitchen);
    // a Group or unplaced row stands for every kitchen. Keyed by month alone, a
    // Jaddaf-only salary entry used to wipe Motor City's payroll for the month.
    const actual = new Set((expenseRows || []).filter(r => r.category === 'Salaries & Staff' && !(r.amount != null && !(+r.amount > 0)))
      .filter(r => !(r.source === 'zoho' && hasHr(String(r.date).slice(0, 7))))
      .map(r => String(r.date).slice(0, 7) + '|' + (BRANCHES.includes(r.location) ? r.location : '*')));
    for (const m of monthsBetween(from.slice(0, 7), to.slice(0, 7))) {
      const monthly = payrollFor(settings, m);
      if (!monthly || actual.has(m + '|*')) continue;
      const dim = daysInMonth(m);
      const a = from > m + '-01' ? from : m + '-01';
      const endKey = `${m}-${String(dim).padStart(2, '0')}`;
      const b = to < endKey ? to : endKey;
      const days = Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY) + 1;
      if (days <= 0) continue;
      const share = shareOf(m) || {};
      for (const loc of locs) {
        if (actual.has(m + '|' + loc)) continue;
        const amount = round2(monthly * (share[loc] || 0) * days / dim);
        if (amount) out.push({ month: m, location: loc, amount, days, dim, monthly, share: share[loc] || 0 });
      }
    }
    return out;
  }


  // ---------- Procurement KPIs (restructure part 3, Dec 2026) ----------
  // PO match: a bill matches a purchase order when its reference number is the
  // PO number, else when the same supplier (sameParty) had a PO dated up to
  // PO_MATCH_DAYS before the bill whose total is within PO_MATCH_TOL of the
  // bill's (each PO matches one bill this way). An estimate: Zoho's bill list
  // carries no PO link, so the result is labelled "matched".
  const PO_MATCH_TOL = 0.1, PO_MATCH_DAYS = 30;
  const normRef = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  // only: a Set of bill ids to measure (cost-of-goods and packaging bills;
  // equipment and services are rarely ordered by PO). Bills of the
  // PO_MATCH_DAYS before `from` are matched first, so a PO they already used
  // is not matched again, but they are not counted.
  // links: Map of bill id -> PO numbers the team wrote against that invoice in
  // its PO & invoice tracker (FHGrpo.billLinks). Such a bill matches first
  // (how 'grpo'), even when Zoho's PO history does not hold the PO.
  function poMatch(bills, pos, from, to, locs, only, links) {
    const lead = addDaysIso(from, -PO_MATCH_DAYS);
    // Every kitchen's bills compete for the POs (a Motor City PO must not fall
    // to a Jaddaf bill under Branch = Jaddaf); the kitchen filter is applied to
    // the result. Rejected bills never take a PO.
    const list = (bills || []).filter(b => !/draft|void|reject/i.test(b.status || '') && (b.date || '') >= lead && (b.date || '') <= to)
      .slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const pool = (pos || []).filter(p => p && !/draft|cancel|void/i.test(p.status || '')).map(p => ({ p, used: false, num: normRef(p.number) }));
    const byNum = new Map(pool.filter(x => x.num).map(x => [x.num, x]));
    const rows = list.map(b => ({ b, total: +b.total || 0, m: null, how: '' }));
    if (links && links.size) rows.forEach(r => {
      const nums = links.get(String(r.b.bill_id || ''));
      if (!nums || !nums.length) return;
      const x = nums.map(n => byNum.get(normRef(n))).find(c => c && !c.used);
      if (x) x.used = true;
      r.m = x || { p: { number: nums.join(', '), date: '', total: null } };
      r.how = 'grpo';
    });
    rows.forEach(r => { if (r.m) return; const x = byNum.get(normRef(r.b.reference_number)); if (x && !x.used && normRef(r.b.reference_number)) { r.m = x; r.how = 'reference'; x.used = true; } });
    rows.forEach(r => {
      if (r.m || !(r.total > 0)) return;
      const lo = addDaysIso(r.b.date, -PO_MATCH_DAYS);
      const c = pool.filter(x => !x.used && x.p.date >= lo && x.p.date <= r.b.date && x.p.total > 0 && Math.abs(r.total - x.p.total) <= PO_MATCH_TOL * x.p.total && sameParty(x.p.vendor, r.b.vendor_name))
        .sort((a, z) => Math.abs(r.total - a.p.total) - Math.abs(r.total - z.p.total))[0];
      if (c) { c.used = true; r.m = c; r.how = 'amount'; }
    });
    const out = rows.filter(r => (r.b.date || '') >= from && (!locs || locs.includes(billBranch(r.b))) && (!only || only.has(String(r.b.bill_id || '')))).map(r => ({ id: String(r.b.bill_id || ''), number: r.b.bill_number || '', date: r.b.date, vendor: r.b.vendor_name || '(no supplier)', total: round2(r.total), branch: billBranch(r.b), po: r.m ? r.m.p.number : '', poDate: r.m ? r.m.p.date : '', poTotal: r.m ? r.m.p.total : null, how: r.how }));
    const value = out.reduce((a, r) => a + r.total, 0), mv = out.filter(r => r.po).reduce((a, r) => a + r.total, 0);
    const sup = new Map();
    out.forEach(r => { const k = partyKey(r.vendor) || r.vendor.toLowerCase(); const x = sup.get(k) || { vendor: r.vendor, bills: 0, matched: 0, value: 0, matchedValue: 0 }; x.bills++; x.value += r.total; if (r.po) { x.matched++; x.matchedValue += r.total; } sup.set(k, x); });
    const bySupplier = [...sup.values()].map(x => Object.assign(x, { value: round2(x.value), matchedValue: round2(x.matchedValue), pct: x.value > 0 ? x.matchedValue / x.value : null })).sort((a, b) => (b.value - b.matchedValue) - (a.value - a.matchedValue));
    return { rows: out, bills: out.length, matched: out.filter(r => r.po).length, stated: out.filter(r => r.how === 'grpo').length, value: round2(value), matchedValue: round2(mv), pct: value > 0 ? mv / value : null, bySupplier };
  }

  // Like-for-like price inflation: the items (item, unit and pack) bought in
  // both periods, priced at each period's average price paid and weighted by
  // the earlier period's quantities (Laspeyres). A price ratio outside 0.5–2×
  // is taken as a pack-size difference and left out. cost = what the change
  // cost on this period's quantities.
  function priceInflation(purchases, cur, prev) {
    const agg = (from, to) => {
      const m = new Map();
      (purchases || []).forEach(p => {
        if (!(p.qty > 0) || !(p.unitCost > 0) || isGenericLine(p) || p.date < from || p.date > to) return;
        const k = itemKey(p.item) + '|' + unitPack(p);
        const x = m.get(k) || { item: p.item, unit: p.unit, qty: 0, spend: 0 };
        x.qty += p.qty; x.spend += p.qty * p.unitCost; m.set(k, x);
      });
      return m;
    };
    const a = agg(prev[0], prev[1]), b = agg(cur[0], cur[1]);
    const rows = [];
    let base = 0, now = 0;
    b.forEach((x, k) => {
      const y = a.get(k);
      if (!y) return;
      const pNow = x.spend / x.qty, pPrev = y.spend / y.qty, ratio = pNow / pPrev;
      if (ratio < 0.5 || ratio > 2) return;
      base += pPrev * y.qty; now += pNow * y.qty;
      rows.push({ item: x.item, unit: x.unit, prevPrice: round2(pPrev), price: round2(pNow), change: ratio - 1, qty: round2(x.qty), cost: round2((pNow - pPrev) * x.qty) });
    });
    rows.sort((p, q) => q.cost - p.cost);
    return { pct: base > 0 ? now / base - 1 : null, items: rows.length, cost: round2(rows.reduce((s2, r) => s2 + r.cost, 0)), rows };
  }

  // Stock turnover for a period: cost of goods ÷ average stock (opening and
  // closing counts; the closing alone when no opening), annualised, and days
  // on hand = closing ÷ cost of goods per day.
  function stockTurns(cogsAmt, opening, closing, days) {
    if (!(closing > 0) || !(cogsAmt > 0) || !(days > 0)) return null;
    const avg = opening > 0 ? (opening + closing) / 2 : closing;
    const turns = cogsAmt / avg;
    return { avg: round2(avg), turns: round2(turns), annual: round2(turns * 365 / days), daysOnHand: round2(closing / (cogsAmt / days)), basis: opening > 0 ? 'average' : 'closing' };
  }

  // Zoho invoices and bills that are open today: balance above zero, not a
  // draft, void or rejected bill (Zoho's ageing summary leaves rejected out). This is the set the Cash & Receivables tiles count (the
  // overdue rule, the ageing summary). Days overdue follow the overdue rule:
  // a pending bill is goods received and never overdue.
  const ZOHO_STATUS = { partially_paid: 'Partly paid', unpaid: 'Unpaid', sent: 'Sent', overdue: 'Overdue', open: 'Open', paid: 'Paid', pending_approval: 'Pending approval', 'pending approval': 'Pending approval' };
  const zohoStatusLabel = s => ZOHO_STATUS[String(s || '').toLowerCase()] || (s ? String(s).replace(/_/g, ' ') : '–');
  // Ageing buckets as Zoho's ageing summary groups days past due: 1–15, 16–30,
  // 31–45 and above 45 (the labels in Zoho's own ageing report).
  const AGE_BUCKETS = ['Current', '1–15 days', '16–30 days', '31–45 days', 'Above 45 days'];
  const ageBucket = d => (d <= 0 ? 0 : d <= 15 ? 1 : d <= 30 ? 2 : d <= 45 ? 3 : 4);
  const dayDiff = (a, b) => Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000);
  // Pending approval items are left out, as Zoho's ageing summary leaves them
  // out: they are shown on their own (zohoPendingItems), not in the tiles.
  const isPending = x => /pending/i.test(x.status || '');
  const isRejected = x => /rejected/i.test(x.status || '');
  function zohoOpenItems(list, today) {
    return (list || [])
      .filter(x => (+x.balance || 0) > 0.005 && x.status !== 'draft' && x.status !== 'void' && !isRejected(x) && !isPending(x))
      .map(x => {
        const due = x.due_date || x.date || '';
        const days = due && today && due < today ? dayDiff(today, due) : 0;
        return Object.assign({}, x, { _due: due, _days: days, _bucket: ageBucket(days) });
      })
      .sort((a, b) => (b._days - a._days) || String(a._due).localeCompare(String(b._due)));
  }
  // Pending approval items with a balance, not in the ageing summary or the tiles.
  function zohoPendingItems(list) {
    return (list || []).filter(x => (+x.balance || 0) > 0.005 && x.status !== 'draft' && x.status !== 'void' && isPending(x));
  }
  // Open items split by ageing bucket: [{ label, amount }] in Zoho's order.
  function zohoAgingBuckets(open) {
    const b = AGE_BUCKETS.map(label => ({ label, amount: 0 }));
    open.forEach(x => { b[x._bucket].amount += +x.balance || 0; });
    return b.map(x => ({ label: x.label, amount: Math.round(x.amount * 100) / 100 }));
  }
  // The channel table and the payout-period table are built from the same
  // matching, so they must agree: per channel, Expected payout (expected plus
  // not tracked) and Received add up to the sum of its periods.
  // The exact amount still to receive for one aggregator's sales in the range (one row of
  // receivables().channels). Still to receive is tracked sales less what was matched to them,
  // never negative, and equals that channel's Outstanding. Sales after the platform's last
  // recorded payout are Not tracked: shown apart, not counted as owed.
  function receivableSummary(c) {
    const r = c || {};
    const tracked = +r.expected || 0, received = +r.received || 0;
    return {
      expected: round2((+r.expectedAll || 0)),
      received: round2(received),
      stillToReceive: round2(Math.max(0, tracked - received - (+r.short || 0))),
      shortPaid: round2(+r.short || 0),
      notTracked: round2(+r.untracked || 0),
      nextDue: r.nextDue || null,
      trackedTo: r.trackedTo || null,
      paidIn: round2((r.paid && r.paid.inDates) || 0),
      paidEarlier: round2((r.paid && r.paid.forEarlier) || 0),
      paidLater: round2((r.paid && r.paid.forLater) || 0),
      paidExtra: round2((r.paid && r.paid.extra) || 0),
      paidOutside: round2((r.paid && r.paid.forTheseOutside) || 0),
      paidOther: round2((r.paid && r.paid.other) || 0),
    };
  }
  function receivableCheck(recv) {
    const P = (recv && recv.periods) || [], C = (recv && recv.channels) || [];
    const sum = (a, f) => a.reduce((s, x) => s + (+f(x) || 0), 0);
    const expP = sum(P, p => p.expected + p.untracked), expC = sum(C, c => c.expectedAll);
    const recP = sum(P, p => p.received), recC = sum(C, c => c.received);
    const dE = round2(expP - expC), dR = round2(recP - recC);
    return { ok: Math.abs(dE) < 0.5 && Math.abs(dR) < 0.5, expected: round2(expC), received: round2(recC), diffExpected: dE, diffReceived: dR };
  }
  // Gross and Net Sales per kitchen for the days in [from, to] (YYYY-MM-DD).
  // Gross = receipt total incl. VAT before discounts; Discount = discounts;
  // Net = ex-VAT net sales (the same definitions as the Order Details tiles
  // and FHMetrics). Cancelled orders are left out. dayOf(order) gives the
  // order's Dubai day. Totals are the sum of the kitchens, so they add up.
  function salesByBranch(orders, dayOf, from, to, locs) {
    const LOC = locs || BRANCHES;
    const blank = () => ({ gross: 0, discount: 0, net: 0, orders: 0 });
    const byBranch = {};
    LOC.forEach(l => { byBranch[l] = blank(); });
    const total = blank();
    (orders || []).forEach(o => {
      if (!o || o.cancelled) return;
      const d = dayOf(o);
      if (!d || d < from || d > to) return;
      const k = byBranch[o.location];
      if (!k) return;
      const gross = Number(o.receiptTotal) || 0, disc = Number(o.discount) || 0, net = Number(o.netSales) || 0;
      [k, total].forEach(x => { x.gross += gross; x.discount += disc; x.net += net; x.orders += 1; });
    });
    [...Object.values(byBranch), total].forEach(r => { r.gross = Math.round(r.gross * 100) / 100; r.discount = Math.round(r.discount * 100) / 100; r.net = Math.round(r.net * 100) / 100; });
    return { byBranch, total };
  }

  // The Zoho document is stale after 30 minutes without a successful sync (or never synced).
  function zohoStale(lastSync, now) { return !lastSync || now - lastSync > 30 * 60 * 1000; }
  return { zohoAccountLocation, zohoStale, salesByBranch, receivableCheck, receivableSummary, zohoOpenItems, zohoPendingItems, zohoAgingBuckets, zohoStatusLabel, AGE_BUCKETS, ageBucket, isPendingBill, billBranch, zohoPendingBills, splitPayouts,
    zohoLineCategory, zohoBillToPurchases, billLineNet, zohoBranch, zohoNoKitchen, INV_INDEX_KEY, invDocKey, parseInventory, invLocationOf, invMonthOf, invUnit, invPackSize, invPurchaseUnit, invCategory, valueInventory, validateInventory, cleanInventory, inventoryStock, inventorySummary, supplierCategories, applySupplierCategory, poUnbilled, poUndelivered, poReceivedNotBilled, poIsDraft, zohoAccountCategory, zohoExpenseRows, zohoPayoutRows, zohoReconRows, zohoReconLastDay,
    SETTINGS_KEY, ESTIMATE_CAT, defaultSettings, validateSettings, cleanSettings, payrollFor, payrollCost, budgetFor, budgetVsActual, daysOutstanding, poMatch, PO_MATCH_TOL, PO_MATCH_DAYS, priceInflation, stockTurns,
    BRANCHES, BRANCHES_GROUP, AGGREGATORS, TENDERS, EXPENSE_CATS, OTHER_FOOD_REASONS, otherFoodReason, NONFOOD_CAT, notCogs, isNonFood, nonFoodExpenseRows, FOOD_CATS, PURCHASE_CATS, UNITS, SECTIONS, BOOKS,
    PAYOUT_DUE_DAYS, PAYOUT_GRACE_DAYS, PRICE_RISE, MAX_POST_ROWS, INDEX_KEY,
    isMonth, isDate, docKey, monthOf, addMonths, monthsBetween, daysInMonth, prevPeriod,
    emptyDoc, emptyIndex, cleanRow, validate, merge, changedFields, touchIndex, rowCount, newId,
    parseTable, parseDate, parseNum, matchOption, mapHeaders, rowsFromTable, templateCsv, dupKey,
    daysPayable, tenderOf, tillDay, reconDay, TILL_DAY_START_H, paidOf, systemByTender, reconcile, cancelledPaid, refundSuggestions, refundSummary, REFUND_KINDS, REFUND_STATUS, expectedPayout, VAT_ON_FEES, receivables, cogs, priceChanges, itemKey, isGenericLine, itemCatalog, packOf, supplierMatrix, supplierKey, recurringEstimates, isRecurringAccount, CONTRACT_COSTS,
    REF_KEYS, REF_INDEX_KEY, partyKey, sameParty, parseSupplierTerms, parsePriceList, validateRef, cleanRef, payables, liveBill, billLate, priceIndex, approvedFor, priceCheck, ABOVE_TOL,
    invPackMath, inventoryMasterIndex, inventoryMasterFor, inventoryMasterPack, parseInventoryMaster,
    invUomPack, invNameIndex, invPackText, invCountPack, inventoryValuation, INV_CAT_CODE, INV_CAT_ORDER
  };
});
