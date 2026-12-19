/* FoodHive PO & invoice trackers (FHGrpo), shared by the browser, api/entries.js
   and scripts. The procurement team keeps an item-wise "GRPO" workbook per
   month: every PO line and every supplier invoice line, side by side where the
   invoice settles the PO. Three layouts so far (user, 9 Dec 2026):
   - Aug 2026 "Supplier Data" (header row 1, one Purchase Qty for PO and invoice)
   - Sep 2026 "PO Invoice Tracker" (header row 1)
   - Oct/Nov 2026 "Data" (title rows, header row 4)
   The header row is found by its labels, so a new month in any of them reads
   the same way.

   Almost every invoice in them is already a Zoho bill. The dashboard keeps the
   workbook as the team wrote it and decides at read time which invoices Zoho
   already has (sameBill), so an invoice the team books later drops out on its
   own. Only invoices Zoho does not have become purchases (source 'grpo').
   The workbook also gives what Zoho cannot: which PO each invoice settles
   (PO Match %), PO vs invoice price and quantity, and the lines of old POs. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./finance-entries.js'));
  else root.FHGrpo = factory(root.FHEntries);
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';
  const DOC_PREFIX = 'grpo_';
  const INDEX_KEY = 'grpo_index.json';
  const docKey = m => `${DOC_PREFIX}${m}.json`;
  const MAX_LINES = 3000;
  const round2 = n => Math.round(n * 100) / 100;
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

  // Column labels per field, as the three layouts write them. The first
  // column matching a field's test is taken.
  const COLS = [
    ['supplier', /^supplier( name)?$/i],
    ['invDate', /^invoice date$/i],
    ['invNo', /^invoice no\.?$/i],
    ['poDate', /^po date$/i],
    ['poNo', /^po no\.?$/i],
    ['code', /^item code$/i],
    ['item', /^(item name|item description|description)$/i],
    ['poQty', /^po qty$/i],
    ['invQty', /^invoice qty$/i],
    ['qty', /^purchase qty$/i],
    ['uom', /^uom$/i],
    ['poPrice', /^po unit price$/i],
    ['poNet', /^(po net aed|po total price|before vat amount)$/i],
    ['poVat', /^(po vat aed|po vat amount|vat 5%)$/i],
    ['invPrice', /^(supplier )?invoice unit price$/i],
    ['invNet', /^(invoice net aed|supplier invoice amount|invoice before vat)$/i],
    ['invVat', /^(invoice vat aed|supplier invoice vat amount|invoice vat 5%)$/i],
    ['branch', /^branch$/i],
    ['account', /^(category \/ account|account|category)$/i],
    ['poStatus', /^po status$/i],
    ['invStatus', /^(invoice status|status)$/i]
  ];
  const TEXT = ['supplier', 'invNo', 'poNo', 'code', 'item', 'uom', 'branch', 'account', 'poStatus', 'invStatus'];
  const NUMS = ['poQty', 'poPrice', 'poNet', 'poVat', 'invQty', 'invPrice', 'invNet', 'invVat'];
  const DATES = ['poDate', 'invDate'];
  const FIELDS = TEXT.concat(NUMS, DATES);

  const pad = n => String(n).padStart(2, '0');
  const isoUtc = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  // A day from an Excel serial (rounded: the sheets hold 23:59:48 for the next
  // day), a Date (read in the reader's own day, rounded to the minute), ISO
  // text, or dd.mm.yyyy / dd/mm/yyyy (day first, as the team writes it).
  function day(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number' && isFinite(v) && v > 20000 && v < 80000) return isoUtc(new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 864e5));
    if (v instanceof Date && !isNaN(v)) { const t = new Date(Math.round(v.getTime() / 60e3) * 60e3); return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`; }
    const s = String(v).trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[0].slice(0, 10);
    m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
    if (m && +m[2] >= 1 && +m[2] <= 12 && +m[1] >= 1 && +m[1] <= 31) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
    return null;
  }
  // Text numbers: "(38.00)" and a Unicode minus are negative, as in finance-entries.js.
  const num = v => {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (v == null) return null;
    let s = String(v).replace(/−/g, '-').replace(/,/g, '').trim();
    const neg = /^\(.*\)$/.test(s);
    if (neg) s = s.slice(1, -1).trim();
    const n = parseFloat(s);
    return isFinite(n) ? (neg ? -Math.abs(n) : n) : null;
  };;
  const text = v => (v == null ? '' : (v instanceof Date ? day(v) : String(v))).replace(/\s+/g, ' ').trim().slice(0, 200);
  const cellLabel = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();

  // "November 2026", "AUG 2026", "October_2026" -> YYYY-MM.
  function monthOfText(s) {
    const t = String(s || '').toLowerCase().replace(/[_\-.]+/g, ' ');
    const m = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*(20\d\d)\b/);
    return m ? `${m[2]}-${pad(MONTHS.indexOf(m[1]) + 1)}` : null;
  }

  // sheets: { name: rows (array of arrays, raw cells) }. Returns
  // { month, monthFrom, lines, sheets: [names read], fixedDates, skipped } or { error }.
  function parse(sheets, fileName) {
    const lines = [], used = [];
    let titleMonth = null, skipped = 0;
    Object.entries(sheets || {}).forEach(([name, rows]) => {
      if (!Array.isArray(rows)) return;
      let at = -1;
      for (let i = 0; i < Math.min(rows.length, 15); i++) {
        const r = (rows[i] || []).map(cellLabel);
        if (!titleMonth) r.forEach(c => { if (!titleMonth && /foodhive/i.test(c)) titleMonth = monthOfText(c); });
        const has = re => r.some(c => re.test(c));
        if (has(/^supplier( name)?$/i) && has(/^(item name|item description|description)$/i) && (has(/^invoice no\.?$/i) || has(/^po no\.?$/i))) { at = i; break; }
      }
      if (at < 0) return;
      const head = (rows[at] || []).map(cellLabel), col = {};
      COLS.forEach(([k, re]) => { const i = head.findIndex((c, j) => re.test(c) && !Object.values(col).includes(j)); if (i >= 0) col[k] = i; });
      used.push(name);
      rows.slice(at + 1).forEach(r => {
        if (!Array.isArray(r)) return;
        const g = k => (col[k] == null ? null : r[col[k]]);
        const o = {};
        TEXT.forEach(k => { o[k] = text(g(k)); });
        NUMS.forEach(k => { o[k] = num(g(k)); });
        DATES.forEach(k => { o[k] = day(g(k)); });
        // Aug: one Purchase Qty for both sides.
        const q = num(g('qty'));
        if (q != null) { if (o.poQty == null && (o.poNo || o.poNet != null)) o.poQty = q; if (o.invQty == null && (o.invNo || o.invNet != null)) o.invQty = q; }
        if (!o.supplier && !o.item) return;
        if (/^(grand )?total\b/i.test(o.supplier) || /^(grand )?total\b/i.test(o.item)) { skipped++; return; }
        if (!o.invNo && !o.poNo) { skipped++; return; }
        lines.push(o);
      });
    });
    if (!used.length) return { error: 'No sheet with Supplier, Item / Description and Invoice No. or PO No. columns' };
    // The workbook's month: its title row, else the file name, else the most
    // common invoice (then PO) month.
    let month = titleMonth, monthFrom = titleMonth ? 'title' : '';
    if (!month) { month = monthOfText(fileName); if (month) monthFrom = 'file name'; }
    if (!month) {
      const c = {};
      lines.forEach(l => { const m = (l.invDate || l.poDate || '').slice(0, 7); if (m) c[m] = (c[m] || 0) + 1; });
      month = Object.keys(c).sort((a, b) => c[b] - c[a])[0] || null;
      if (month) monthFrom = 'dates';
    }
    // A date a year off from the workbook's month (a typo such as 2025-09 in
    // the September book) takes the workbook's year.
    const fixedDates = [];
    if (month) {
      const y = +month.slice(0, 4), mm = +month.slice(5, 7);
      lines.forEach(l => DATES.forEach(k => {
        const d = l[k];
        if (!d) return;
        const dy = +d.slice(0, 4), dm = +d.slice(5, 7);
        const near = Math.abs(dm - mm) <= 1 || Math.abs(dm - mm) === 11;
        if (Math.abs(dy - y) === 1 && near) {
          const fixed = (dm === 12 && mm === 1 ? y - 1 : dm === 1 && mm === 12 ? y + 1 : y) + d.slice(4);
          if (fixed !== d) {
            const no = k === 'invDate' ? l.invNo : l.poNo;
            if (!fixedDates.some(f => f.field === k && f.from === d && f.no === no && f.supplier === l.supplier)) fixedDates.push({ field: k, from: d, to: fixed, supplier: l.supplier, no });
            l[k] = fixed;
          }
        }
      }));
    }
    return { month, monthFrom, lines, sheets: used, fixedDates, skipped };
  }

  // ---------- invoice and PO identity ----------
  const alnum = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const digits = s => String(s || '').replace(/\D/g, '').replace(/^0+/, '');
  const branchOf = b => (/jad+af/i.test(b || '') ? 'Jaddaf' : 'Motor City');
  const isDraft = s => /draft/i.test(s || '');
  const isCredit = s => /credit/i.test(s || '');
  function editDistance(a, b) {
    if (Math.abs(a.length - b.length) > 2) return 9;
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i].concat(Array(b.length).fill(0)));
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  }
  // Same invoice number: same letters and digits, or the same digits (four or
  // more; "INV-013289" = "013289", "CL-…" = "CI-…"), or one part of a
  // "42997/42998" pair.
  function sameNumber(a, b) {
    const x = alnum(a), y = alnum(b);
    if (!x || !y) return false;
    if (x === y) return true;
    const dx = digits(a), dy = digits(b);
    if (dx.length >= 4 && dx === dy) return true;
    const parts = s => String(s).split(/[/,&]| and /i).map(digits).filter(p => p.length >= 4);
    const px = parts(a), py = parts(b);
    return px.some(p => py.includes(p)) || (px.length > 1 && px.includes(dy)) || (py.length > 1 && py.includes(dx));
  }
  // Supplier names differ more between the tracker and Zoho than sameParty
  // allows ("Baalbak" / "Qalat Baalbak Aljadeeda", "LG FMCG" / "LGFMCG",
  // "Khorakiwala / Master Baker" / "Khorakiwala & Al Basti"): also the same
  // key without spaces, or a shared distinctive word of 5+ letters.
  const COMMON = new Set(['meat', 'shop', 'fresh', 'frozen', 'supply', 'supplie', 'service', 'kitchen', 'restaurant', 'catering', 'packing', 'packaging', 'dairy', 'bakery', 'water', 'equipment', 'product', 'global', 'middle', 'east', 'emirate', 'dubai', 'enterprise', 'solution', 'group', 'holding', 'distribution', 'import', 'export']);
  function partyLike(a, b) {
    if (E.sameParty(a, b)) return true;
    const x = E.partyKey(a), y = E.partyKey(b);
    if (!x || !y) return false;
    if (x.replace(/ /g, '') === y.replace(/ /g, '')) return true;
    const wx = new Set(x.split(' ').filter(w => w.length >= 5 && !COMMON.has(w)));
    return y.split(' ').some(w => wx.has(w));
  }
  const daysApart = (a, b) => (a && b ? Math.abs(Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 864e5 : 99);

  // Workbook lines -> invoices (one per supplier and invoice number).
  function invoices(lines) {
    const m = new Map();
    (lines || []).forEach((l, i) => {
      if (!l.invNo) return;
      const k = (E.partyKey(l.supplier) || l.supplier.toLowerCase()) + '|' + alnum(l.invNo);
      const x = m.get(k) || { key: k, supplier: l.supplier, invNo: l.invNo, date: null, branches: {}, net: 0, vat: 0, hasVat: false, lines: [], pos: new Set(), draft: false, credit: false };
      if (!x.date && l.invDate) x.date = l.invDate;
      x.branches[branchOf(l.branch)] = (x.branches[branchOf(l.branch)] || 0) + 1;
      x.net += l.invNet || 0;
      if (l.invVat != null) { x.vat += l.invVat; x.hasVat = true; }
      x.lines.push(i);
      if (l.poNo) x.pos.add(l.poNo);
      if (isDraft(l.invStatus)) x.draft = true;
      if (isCredit(l.invStatus)) x.credit = true;
      m.set(k, x);
    });
    return [...m.values()].map(x => Object.assign(x, {
      net: round2(x.net), vat: round2(x.vat),
      gross: round2(x.net + (x.hasVat ? x.vat : x.net * 0.05)),
      branch: Object.keys(x.branches).sort((a, b) => x.branches[b] - x.branches[a])[0] || 'Motor City',
      pos: [...x.pos]
    }));
  }

  // A Zoho bill from the bill list (bill_id, vendor_name, bill_number, date,
  // total incl. VAT) or a stored month's bill (id, vendor, number, date,
  // subTotal ex-VAT).
  const billOf = b => ({
    id: String(b.bill_id || b.id || ''), vendor: b.vendor_name || b.vendor || '', number: b.bill_number || b.number || '', date: b.date || '',
    gross: b.total != null && b.bill_id != null ? +b.total : null,
    net: b.subTotal != null ? +b.subTotal : (Array.isArray(b.lines) ? b.lines.reduce((n, l) => n + (+l.total || 0), 0) : null),
    status: b.status || ''
  });
  const amountClose = (inv, b) => (b.gross != null ? Math.abs(inv.gross - b.gross) <= 1 : b.net != null ? Math.abs(inv.net - b.net) <= 1 : false);

  // Which workbook invoices Zoho already has. A bill stands for at most one
  // invoice. 1) same number (sameNumber) from a similar supplier (partyLike),
  // or the identical number (6+ characters) at the same amount (within AED 1)
  // whatever the supplier is called (the tracker writes "SAFCO" for
  // Sawhney Foodstuff); 2) similar supplier and
  // amount (AED 1), dated the same or next day, or within 4 days with a
  // number one character off (a typo: "202610-344154" for "…384154").
  // Returns { invoices: [inv + { bill, how }], inZoho, notInZoho, drafts }.
  function dedupe(invs, bills) {
    // A void, draft or rejected bill is not a purchase, so it cannot stand for an invoice.
    const list = (bills || []).map(billOf).filter(b => (b.id || b.number) && !/void|draft|reject/i.test(b.status));
    const used = new Set();
    const byDigits = new Map();
    list.forEach(b => { const d = digits(b.number); if (d.length >= 4) (byDigits.get(d) || byDigits.set(d, []).get(d)).push(b); });
    const out = (invs || []).map(x => Object.assign({}, x, { bill: null, how: '' }));
    out.forEach(x => {
      const cand = (byDigits.get(digits(x.invNo)) || []).concat(list.filter(b => alnum(b.number) === alnum(x.invNo) || (/[/,&]/.test(x.invNo) && sameNumber(x.invNo, b.number))));
      const b = cand.find(c => !used.has(c.id) && sameNumber(c.number, x.invNo) && (partyLike(c.vendor, x.supplier) || (alnum(c.number) === alnum(x.invNo) && alnum(x.invNo).length >= 6 && amountClose(x, c))));
      if (b) { used.add(b.id); x.bill = b; x.how = 'number'; }
    });
    out.forEach(x => {
      if (x.bill) return;
      const b = list.filter(c => !used.has(c.id) && partyLike(c.vendor, x.supplier) && amountClose(x, c)).map(c => ({ c, d: daysApart(c.date, x.date) }))
        .filter(({ c, d }) => d <= 1 || (d <= 4 && editDistance(digits(c.number), digits(x.invNo)) <= 1))
        .sort((p, q) => p.d - q.d)[0];
      if (b) { used.add(b.c.id); x.bill = b.c; x.how = 'amount'; }
    });
    const live = out.filter(x => !x.draft);
    return { invoices: out, inZoho: live.filter(x => x.bill), notInZoho: live.filter(x => !x.bill), drafts: out.filter(x => x.draft) };
  }

  // Invoices Zoho does not have -> purchase rows (the shape zohoBillToPurchases
  // gives; source 'grpo'). Categories follow the Zoho rules on the item name
  // and the workbook's account; no account (Aug, Sep) or "Unclassified" reads
  // as cost of goods. A line under another account (equipment, services) is
  // not a purchase. Credit notes stay negative.
  function purchases(lines, deduped, month) {
    const out = [];
    (deduped.notInZoho || []).forEach(x => {
      x.lines.forEach(i => {
        const l = lines[i];
        const account = !l.account || /unclassified/i.test(l.account) ? 'Cost of Goods Sold' : l.account;
        const category = E.zohoLineCategory({ name: l.item, account });
        let net = l.invNet != null ? l.invNet : (l.invQty || 0) * (l.invPrice || 0);
        if (!category || !net) return;
        if (x.credit && net > 0) net = -net;
        const base = { id: `g${month || ''}-${i}`, source: 'grpo', readOnly: true, date: l.invDate || x.date, location: branchOf(l.branch), supplier: l.supplier, invoiceNo: l.invNo, category, account };
        if (net < 0) { out.push(Object.assign(base, { credit: true, item: `(credit) ${l.item || 'credit note'}`, qty: 1, unit: 'unit', unitCost: round2(net) })); return; }
        const qty = l.invQty > 0 ? l.invQty : 1;
        out.push(Object.assign(base, { item: l.item || '(no description)', qty, unit: l.uom || 'unit', unitCost: Math.round((net / qty) * 10000) / 10000 }));
      });
    });
    return out;
  }

  // Zoho bill id -> kitchen the team's tracker gives the matched invoice. Zoho
  // often books Jaddaf food under Motor City's location, so the dashboard takes
  // the kitchen from here for every bill a tracker invoice matches.
  function billKitchens(deduped) {
    const m = new Map();
    (deduped.invoices || []).forEach(x => { if (x.bill && x.bill.id) m.set(String(x.bill.id), x.branch); });
    return m;
  }
  // Zoho bill id -> PO numbers the team wrote against its invoice.
  function billLinks(deduped) {
    const m = new Map();
    (deduped.invoices || []).forEach(x => { if (x.bill && x.bill.id && x.pos.length) m.set(x.bill.id, x.pos.slice()); });
    return m;
  }

  // Workbook lines -> purchase orders (PO number + supplier), with Zoho's own
  // header where it has the PO (zohoPos: the history headers and/or open POs).
  function purchaseOrders(lines, zohoPos) {
    const z = new Map();
    (zohoPos || []).forEach(p => { if (p && p.number) z.set(alnum(p.number), p); });
    const m = new Map();
    (lines || []).forEach(l => {
      if (!l.poNo) return;
      const k = alnum(l.poNo) + '|' + (E.partyKey(l.supplier) || '');
      const x = m.get(k) || { number: l.poNo, supplier: l.supplier, date: null, branch: branchOf(l.branch), status: '', poNet: 0, poVat: 0, invNet: 0, invoices: new Set(), lines: [], draft: false };
      if (!x.date && l.poDate) x.date = l.poDate;
      if (l.poStatus && !x.status) x.status = l.poStatus;
      if (isDraft(l.poStatus)) x.draft = true;
      x.poNet += l.poNet || 0; x.poVat += l.poVat || 0;
      if (l.invNo) { x.invoices.add(l.invNo); x.invNet += l.invNet || 0; }
      x.lines.push({ item: l.item, uom: l.uom, poQty: l.poQty, poPrice: l.poPrice, poNet: l.poNet, invNo: l.invNo, invQty: l.invQty, invPrice: l.invPrice, invNet: l.invNet });
      m.set(k, x);
    });
    return [...m.values()].map(x => {
      const zp = z.get(alnum(x.number));
      // PO numbers are FoodHive's own sequence, so the number alone finds it
      // (the tracker writes "SAFCO" where Zoho has "Sawhney Foodstuff").
      const inZoho = !!zp;
      return Object.assign(x, {
        poNet: round2(x.poNet), poVat: round2(x.poVat), invNet: round2(x.invNet), invoices: [...x.invoices],
        poGross: round2(x.poNet + x.poVat), inZoho, zoho: inZoho ? { status: zp.status, total: zp.total, date: zp.date } : null,
        open: round2(Math.max(0, x.poNet - x.invNet))
      });
    }).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }

  // PO vs invoice on lines that carry both. Price difference = (invoice price
  // − PO price) × invoice qty; a ratio outside 0.5–2× is a pack-size
  // difference and left out (as priceCheck). Qty difference = invoice − PO.
  function variance(lines) {
    const rows = [];
    (lines || []).forEach(l => {
      if (!(l.poPrice > 0) || !(l.invPrice > 0) || !(l.invQty > 0) || !l.invNo || !l.poNo) return;
      const ratio = l.invPrice / l.poPrice;
      const pack = ratio < 0.5 || ratio > 2;
      const price = pack ? 0 : round2((l.invPrice - l.poPrice) * l.invQty);
      const qty = l.poQty != null ? round2(l.invQty - l.poQty) : null;
      // Invoiced above the PO quantity: the extra units at the invoice price.
      const overValue = qty > 0 && !pack ? round2(qty * l.invPrice) : 0;
      rows.push({ overValue, supplier: l.supplier, item: l.item, uom: l.uom, poNo: l.poNo, invNo: l.invNo, date: l.invDate || l.poDate, branch: branchOf(l.branch), poQty: l.poQty, invQty: l.invQty, poPrice: l.poPrice, invPrice: l.invPrice, price, qty, pack, shortValue: qty != null && qty < 0 ? round2(-qty * l.poPrice) : 0 });
    });
    const sup = new Map();
    rows.forEach(r => {
      const k = E.partyKey(r.supplier) || r.supplier;
      const x = sup.get(k) || { supplier: r.supplier, lines: 0, above: 0, below: 0, short: 0, over: 0, shortValue: 0, pack: 0 };
      x.lines++;
      if (r.price > 0) x.above += r.price; else x.below += r.price;
      if (r.qty != null && r.qty < 0) { x.short++; x.shortValue += r.shortValue; }
      if (r.qty != null && r.qty > 0) { x.over++; x.overValue = round2((x.overValue || 0) + r.overValue); }
      if (r.pack) x.pack++;
      sup.set(k, x);
    });
    const bySupplier = [...sup.values()].map(x => Object.assign(x, { above: round2(x.above), below: round2(x.below), shortValue: round2(x.shortValue) })).sort((a, b) => b.above - a.above);
    const sum = f => round2(rows.reduce((n, r) => n + f(r), 0));
    return {
      rows, bySupplier, compared: rows.length,
      above: sum(r => Math.max(r.price, 0)), below: sum(r => Math.min(r.price, 0)),
      aboveLines: rows.filter(r => r.price > 0).length, belowLines: rows.filter(r => r.price < 0).length,
      short: rows.filter(r => r.qty != null && r.qty < 0).length, over: rows.filter(r => r.qty != null && r.qty > 0).length,
      shortValue: sum(r => r.shortValue), pack: rows.filter(r => r.pack).length
    };
  }

  // ---------- storage ----------
  const LEAK = [/\bAE\d{2}\s?\d{4}/i, /\b784[- ]?\d{4}[- ]?\d{7}[- ]?\d\b/];
  function validate(body) {
    const v = body && body.grpo;
    if (!v || typeof v !== 'object') return 'grpo must be an object';
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(v.month || '')) return 'month must be YYYY-MM';
    if (v.delete) return null;
    if (!Array.isArray(v.lines) || !v.lines.length) return 'lines must be a non-empty list';
    if (v.lines.length > MAX_LINES) return `At most ${MAX_LINES} lines a month`;
    if (v.fileName != null && (typeof v.fileName !== 'string' || v.fileName.length > 200)) return 'fileName too long';
    for (let i = 0; i < v.lines.length; i++) {
      const l = v.lines[i];
      if (!l || typeof l !== 'object' || Array.isArray(l)) return `Line ${i + 1} is not an object`;
      const extra = Object.keys(l).filter(k => !FIELDS.includes(k));
      if (extra.length) return `Line ${i + 1}: unknown field ${extra[0]}`;
      for (const k of TEXT) {
        if (l[k] == null) continue;
        if (typeof l[k] !== 'string' || l[k].length > 200) return `Line ${i + 1}: ${k} must be text up to 200 characters`;
        // Item names carry 13-digit barcodes ("(6419950101936)"); an Emirates
        // ID, IBAN or card number (15+ digits) is refused anywhere.
        if (LEAK.some(re => re.test(l[k])) || /\d{15,}/.test(l[k])) return `Line ${i + 1}: ${k} looks like an account or ID number`;
      }
      for (const k of NUMS) if (l[k] != null && (typeof l[k] !== 'number' || !isFinite(l[k]) || Math.abs(l[k]) > 1e8)) return `Line ${i + 1}: ${k} must be a number`;
      for (const k of DATES) if (l[k] != null && !/^\d{4}-\d{2}-\d{2}$/.test(l[k])) return `Line ${i + 1}: ${k} must be YYYY-MM-DD`;
      if (!l.supplier) return `Line ${i + 1}: supplier missing`;
      if (!l.invNo && !l.poNo) return `Line ${i + 1}: needs an invoice or PO number`;
    }
    return null;
  }
  // Whitelisted fields only; empty values dropped to keep the document small.
  function clean(v, now) {
    const lines = v.lines.map(l => {
      const o = {};
      FIELDS.forEach(k => { const x = l[k]; if (x != null && x !== '') o[k] = typeof x === 'string' ? x.trim() : x; });
      return o;
    });
    return { month: v.month, fileName: String(v.fileName || '').slice(0, 200), savedAt: now, lines };
  }
  // The month's summary for grpo_index.json and Data Sources.
  function summary(doc) {
    const lines = (doc && doc.lines) || [];
    const inv = invoices(lines);
    const pos = new Set(lines.filter(l => l.poNo).map(l => alnum(l.poNo)));
    return { lines: lines.length, invoices: inv.length, pos: pos.size, invoiced: round2(inv.reduce((n, x) => n + x.net, 0)), fileName: (doc && doc.fileName) || '', savedAt: (doc && doc.savedAt) || 0 };
  }

  // Data Sources row from ref_index.json grpoInfo (written on every save).
  // Stale 45 days after the last save: the team sends a workbook a month.
  function sourceFacts(refIndex) {
    if (refIndex && refIndex.__error) return { grpo: { configured: true, error: refIndex.__error } };
    const i = refIndex && refIndex.grpoInfo;
    if (!i || !i.months) return { grpo: { configured: true, note: 'Not uploaded yet (POs & Invoices → ⤒ Upload GRPO)' } };
    const lab = m => (m ? MONTHS[+m.slice(5, 7) - 1].replace(/^./, c => c.toUpperCase()) + ' ' + m.slice(0, 4) : '');
    return { grpo: { configured: true, lastSync: i.savedAt, records: i.lines, staleAfter: 45 * 86400000, note: `${lab(i.first)}${i.last !== i.first ? ' – ' + lab(i.last) : ''} · ${i.invoices} invoices, ${i.pos} POs (invoices already in Zoho are left out of purchases)` } };
  }

  return { DOC_PREFIX, INDEX_KEY, docKey, MAX_LINES, FIELDS, parse, day, monthOfText, sameNumber, partyLike, editDistance, invoices, billOf, dedupe, purchases, billLinks, purchaseOrders, variance, validate, clean, summary, branchOf, billKitchens, sourceFacts };
});
