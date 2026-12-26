/* FoodHive finance workbooks (FHBooks), shared by the browser, server.js and
   api/entries.js. Reads the three workbooks the finance team keeps:

   - Financial statements ("FoodHive_Financial_Statements_..."): management
     accounts on an accrual basis. P&L by month, balance sheet, cash flow and
     rent by site. Official for the months they cover (the user, 7 Dec 2026).
   - Contract terms and reconciliation ("FoodHive_Aggregator_Contract_Terms_
     and_Reconciliation"): every bank (EIB) credit per platform with the period
     it paid, the contract dates per platform and Talabat brand, and the
     cancellation / refund claims.
   - Rates verified ("FoodHive_Aggregator_Rates_Verified_..."): every rate
     against the contracts, the card acquiring fee and VAT on fees.

   Rows are found by their labels, never by cell positions, and every parse
   runs the workbook's own checks (P&L lines add up, the balance sheet
   balances, settlements add up to the sheet's total). Only figures, dates,
   line labels, brands and contract numbers are kept: notes, people's names and
   bank details never leave the browser (clean() whitelists on the server too).

   Input everywhere is `sheets`: { sheetName: rows }, rows from SheetJS
   sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true }).
   sheetsFrom(XLSX, wb) builds it. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHBooks = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DOC_KEYS = { statements: 'fin_statements.json', settlements: 'agg_settlements.json', rates: 'agg_rates.json', mail: 'agg_mailbox.json', portal: 'agg_portal.json' };
  const LABELS = { statements: 'Financial statements', settlements: 'Aggregator settlements & contracts', rates: 'Aggregator rates (verified)', mail: 'Aggregator payouts & invoices (mailbox)', portal: 'Aggregator payouts (partner portals)' };
  const PLATFORMS = ['Careem', 'Deliveroo', 'Noon', 'Talabat', 'Keeta'];
  // Dashboard channel names (GrubCENTER) for the workbook platforms.
  const CHANNEL = { Careem: 'Careem', Deliveroo: 'Deliveroo', Noon: 'Noon', Talabat: 'Talabat', Keeta: 'Keeta 2.0' };

  const r2 = n => Math.round(n * 100) / 100;
  const isNum = v => typeof v === 'number' && isFinite(v);
  const txt = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  // Excel serial day (1900 system) -> YYYY-MM-DD.
  const serialDay = v => (v instanceof Date && !isNaN(v) ? new Date(v.getTime() + 12 * 3600000).toISOString().slice(0, 10) : isNum(v) && v > 30000 && v < 80000 ? new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10) : null);
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  // "Jul-26" / "Nov-26" -> "2026-07"; anything else -> null.
  const monthOf = v => { const m = /^([A-Za-z]{3})-(\d{2})$/.exec(txt(v)); return m && MON[m[1].toLowerCase()] ? `20${m[2]}-${String(MON[m[1].toLowerCase()]).padStart(2, '0')}` : null; };

  function sheetsFrom(XLSX, wb) {
    const out = {};
    (wb.SheetNames || []).forEach(n => { out[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null, blankrows: true }); });
    return out;
  }
  function detect(sheets) {
    const has = n => Array.isArray(sheets[n]);
    if (has('P&L') && has('Balance Sheet')) return 'statements';
    if (has('Contract Dates') && PLATFORMS.every(has)) return 'settlements';
    if (has('Rates') && has('Contract Check')) return 'rates';
    return null;
  }
  const findRow = (rows, pred, from = 0) => { for (let i = from; i < rows.length; i++) if (rows[i] && pred(rows[i], i)) return i; return -1; };
  const col = (hdr, re) => hdr.findIndex(v => re.test(txt(v)));
  const check = (label, ok, detail) => ({ label, ok: !!ok, detail: detail || '' });

  // ---------- Financial statements ----------
  const OPEX = [
    ['payroll', /^salaries/i], ['visa', /^visa/i], ['aggregator', /^aggregator/i], ['rent', /^rent/i], ['utilities', /^utilities/i],
    ['repairs', /^repairs/i], ['uniforms', /^uniforms/i], ['software', /^subscriptions|^software/i], ['professional', /^professional/i],
    ['marketing', /^marketing/i], ['govFees', /^government|^licen/i], ['bank', /^bank charges/i], ['other', /^other expenses/i]
  ];
  const OPEX_LABEL = { payroll: 'Salaries & benefits', visa: 'Visa & labour', provision: 'Gratuity earned (HR est.)', leave: 'Annual leave earned (HR est.)', aggregator: 'Aggregator commissions & charges', rent: 'Rent & lease', utilities: 'Utilities', repairs: 'Repairs, maintenance & cleaning', uniforms: 'Uniforms', software: 'Subscriptions, IT & telecom', professional: 'Professional & legal', marketing: 'Marketing & design', govFees: 'Government fees & licences', bank: 'Bank charges', other: 'Other expenses' };
  const REVENUE = [['careem', /careem/i], ['deliveroo', /deliveroo/i], ['noon', /noon/i], ['talabat', /talabat/i], ['keeta', /keeta/i], ['direct', /direct/i]];

  function parseStatements(sheets) {
    const checks = [];
    const pl = sheets['P&L'];
    const h = findRow(pl, r => r.some(v => monthOf(v)));
    if (h < 0) return { error: 'P&L: no month columns (Jul-26 …) found' };
    const cols = pl[h].map((v, j) => ({ j, m: monthOf(v) })).filter(x => x.m);
    const pre = col(pl[h], /^pre/i);
    const rowBy = re => findRow(pl, r => re.test(txt(r[0])));
    const val = (i, j) => (i >= 0 && isNum(pl[i][j]) ? pl[i][j] : 0);
    const sectionRows = (startRe, endRe) => {
      const a = rowBy(startRe), b = findRow(pl, r => endRe.test(txt(r[0])), a + 1);
      const out = [];
      for (let i = a + 1; i < (b < 0 ? pl.length : b); i++) if (txt(pl[i][0])) out.push(i);
      return out;
    };
    const revRows = sectionRows(/^REVENUE$/i, /^COST OF SALES/i).filter(i => /^revenue -/i.test(txt(pl[i][0])));
    const cosRows = sectionRows(/^COST OF SALES/i, /^GROSS PROFIT/i);
    const opxRows = sectionRows(/^OPERATING EXPENSES/i, /^EBITDA/i);
    const iGp = rowBy(/^GROSS PROFIT/i), iEb = rowBy(/^EBITDA/i), iDep = rowBy(/^Depreciation/i), iNet = rowBy(/^NET RESULT/i), iOrd = rowBy(/^Net orders/i);
    if ([iGp, iEb, iNet].some(i => i < 0)) return { error: 'P&L: GROSS PROFIT, EBITDA or NET RESULT row not found' };
    const months = {};
    const unknown = new Set();
    cols.forEach(({ j, m }) => {
      const revenue = { careem: 0, deliveroo: 0, noon: 0, talabat: 0, keeta: 0, direct: 0 };
      revRows.forEach(i => { const k = (REVENUE.find(([, re]) => re.test(txt(pl[i][0]))) || [])[0]; if (k) revenue[k] += val(i, j); else unknown.add(txt(pl[i][0])); });
      revenue.total = r2(Object.values(revenue).reduce((a, b) => a + b, 0));
      const cogs = { food: 0, packaging: 0, inventory: 0 };
      cosRows.forEach(i => { const l = txt(pl[i][0]); const k = /food/i.test(l) ? 'food' : /consumable|packag/i.test(l) ? 'packaging' : /inventory/i.test(l) ? 'inventory' : null; if (k) cogs[k] += -val(i, j); else unknown.add(l); });
      cogs.total = r2(cogs.food + cogs.packaging + cogs.inventory);
      const opex = {};
      OPEX.forEach(([k]) => { opex[k] = 0; });
      opxRows.forEach(i => { const l = txt(pl[i][0]); const k = (OPEX.find(([, re]) => re.test(l)) || [])[0]; if (k) opex[k] += -val(i, j); else unknown.add(l); });
      Object.keys(opex).forEach(k => { opex[k] = r2(opex[k]); });
      opex.total = r2(Object.values(opex).reduce((a, b) => a + b, 0));
      const gp = val(iGp, j), eb = val(iEb, j), dep = -val(iDep, j), net = val(iNet, j);
      months[m] = { orders: val(iOrd, j), revenue, cogs, grossProfit: r2(gp), opex, ebitda: r2(eb), depreciation: r2(dep), net: r2(net) };
      const ok1 = Math.abs(revenue.total - cogs.total - gp) < 1, ok2 = Math.abs(gp - opex.total - eb) < 1, ok3 = Math.abs(eb - dep - net) < 1;
      checks.push(check(`${m}: revenue − cost of sales = gross profit`, ok1, `${r2(revenue.total - cogs.total)} vs ${r2(gp)}`));
      checks.push(check(`${m}: gross profit − expenses = EBITDA`, ok2, `${r2(gp - opex.total)} vs ${r2(eb)}`));
      checks.push(check(`${m}: EBITDA − depreciation = net result`, ok3, `${r2(eb - dep)} vs ${r2(net)}`));
    });
    if (unknown.size) checks.push(check('Every P&L line is recognised', false, [...unknown].join('; ')));
    const preOpening = pre >= 0 ? { ebitda: r2(val(iEb, pre)), net: r2(val(iNet, pre)) } : null;

    // Balance sheet: one column per date (Excel serial dates in the header row).
    const bs = sheets['Balance Sheet'] || [];
    const bh = findRow(bs, r => r.filter(v => serialDay(v)).length >= 2);
    const balance = { dates: [], lines: [] };
    if (bh >= 0) {
      const dcols = bs[bh].map((v, j) => ({ j, d: serialDay(v) })).filter(x => x.d);
      balance.dates = dcols.map(x => x.d);
      let section = '';
      for (let i = bh + 1; i < bs.length; i++) {
        const l = txt(bs[i][0]);
        if (!l || /^check/i.test(l)) continue;
        const vals = dcols.map(({ j }) => (isNum(bs[i][j]) ? r2(bs[i][j]) : null));
        if (vals.every(v => v == null)) { if (/^(ASSETS|LIABILITIES|EQUITY)$/i.test(l)) section = l.toUpperCase(); continue; }
        balance.lines.push({ label: l.slice(0, 80), section, total: /^total|^net book/i.test(l), values: vals });
      }
      const line = re => balance.lines.find(x => re.test(x.label));
      const ta = line(/^TOTAL ASSETS/i), tle = line(/^TOTAL LIABILITIES AND EQUITY/i);
      balance.dates.forEach((d, k) => checks.push(check(`Balance sheet balances at ${d}`, ta && tle && Math.abs(ta.values[k] - tle.values[k]) < 1, ta && tle ? `${ta.values[k]} vs ${tle.values[k]}` : 'totals not found')));
    } else checks.push(check('Balance sheet dates found', false));

    // Cash flow: 'Cash Flow' (Pre-Q3, Q3 2026, Oct-26) + the Nov sheet's month column.
    const cashflow = { periods: [], lines: [] };
    const addCf = (rows, pick) => {
      if (!rows) return;
      const ch = findRow(rows, r => r.some(v => pick(txt(v))));
      if (ch < 0) return;
      const pcols = rows[ch].map((v, j) => ({ j, p: txt(v) })).filter(x => pick(x.p));
      pcols.forEach(x => { if (!cashflow.periods.includes(x.p)) cashflow.periods.push(x.p); });
      for (let i = ch + 1; i < rows.length; i++) {
        const lab = txt(rows[i][0]) || txt(rows[i][1]);
        if (!lab || /^check/i.test(lab)) continue;
        const vals = pcols.map(({ j }) => (isNum(rows[i][j]) ? r2(rows[i][j]) : null));
        if (vals.every(v => v == null)) continue;
        let ln = cashflow.lines.find(x => x.label === lab.slice(0, 80));
        if (!ln) { ln = { label: lab.slice(0, 80), values: {} }; cashflow.lines.push(ln); }
        pcols.forEach((x, k) => { if (vals[k] != null) ln.values[x.p] = vals[k]; });
      }
    };
    addCf(sheets['Cash Flow'], p => /^(Pre-Q3|Q3 2026|[A-Z][a-z]{2}-\d{2})$/.test(p));
    addCf(sheets['Cash Flow Nov-26'], p => /^[A-Z][a-z]{2}-\d{2}$/.test(p));

    // Rent by site (Site View): "Rent: Motor City (...) / Al Jaddaf" inputs.
    let rentBySite = null;
    Object.keys(sheets).filter(n => /^Site View/i.test(n)).forEach(n => {
      const rows = sheets[n];
      const i = findRow(rows, r => /^rent:/i.test(txt(r[0])));
      if (i >= 0) { const nums = rows[i].filter(isNum); if (nums.length >= 2) rentBySite = { 'Motor City': r2(nums[0]), Jaddaf: r2(nums[1]), sheet: n.slice(0, 40) }; }
    });

    const ms = Object.keys(months).sort();
    if (!ms.length) return { error: 'P&L: no months with figures' };
    return { kind: 'statements', data: { months, preOpening, balance, cashflow, rentBySite, firstMonth: ms[0], lastMonth: ms[ms.length - 1] }, checks };
  }

  // ---------- Settlements, contract dates, cancellations ----------
  function parsePlatform(rows, name) {
    const h = findRow(rows, r => /^settlement \(period\)$/i.test(txt(r[0])));
    if (h < 0) return { error: `${name}: no "Settlement (period)" table` };
    const H = rows[h];
    const c = { from: col(H, /^from$/i), to: col(H, /^to$/i), credit: col(H, /^EIB credit date/i), orders: col(H, /^orders$/i), sales: col(H, /^sales after discounts/i), expected: col(H, /^expected net/i), received: col(H, /^received in EIB/i) };
    if (Object.values(c).some(j => j < 0)) return { error: `${name}: settlement columns not found` };
    const out = { rows: [], adjustments: [], accrued: null, totals: null };
    let lastCredit = null;
    for (let i = h + 1; i < rows.length; i++) {
      const r = rows[i], l = txt(r[0]);
      if (/^total settled/i.test(l)) { out.totals = { orders: +r[c.orders] || 0, sales: r2(+r[c.sales] || 0), expected: r2(+r[c.expected] || 0), received: r2(+r[c.received] || 0) }; break; }
      if (/^accrued/i.test(l)) { out.accrued = { from: serialDay(r[c.from]), to: serialDay(r[c.to]), due: serialDay(r[c.credit]), orders: +r[c.orders] || 0, sales: r2(+r[c.sales] || 0), expected: r2(+r[c.expected] || 0) }; continue; }
      const from = serialDay(r[c.from]), to = serialDay(r[c.to]);
      if (from && to) {
        lastCredit = serialDay(r[c.credit]);
        out.rows.push({ label: l.slice(0, 40), from, to, credit: lastCredit, orders: +r[c.orders] || 0, sales: r2(+r[c.sales] || 0), expected: r2(+r[c.expected] || 0), received: r2(+r[c.received] || 0) });
      } else if (l && isNum(r[c.expected]) && r[c.expected] !== 0) {
        // One-off deductions between runs (Talabat registration fees, vendor charges).
        out.adjustments.push({ label: l.slice(0, 60), amount: r2(-r[c.expected]), date: lastCredit });
      } else if (l && isNum(r[c.received]) && !from) {
        out.rows.push({ label: l.slice(0, 40), from: null, to: null, credit: serialDay(r[c.credit]), orders: 0, sales: 0, expected: 0, received: r2(r[c.received]) });
      }
    }
    if (!out.totals) return { error: `${name}: "Total settled periods" row not found` };
    return out;
  }
  function parseContractDates(rows) {
    const h = findRow(rows, r => /^platform$/i.test(txt(r[0])) && r.some(v => /commencement/i.test(txt(v))));
    if (h < 0) return [];
    const H = rows[h];
    const c = { name: col(H, /^contract/i), signed: col(H, /^signing date/i), start: col(H, /commencement/i), term: col(H, /^initial term/i), expiry: col(H, /^expiry/i) };
    const out = [];
    let platform = '';
    for (let i = h + 1; i < rows.length; i++) {
      const r = rows[i];
      if (/^earliest/i.test(txt(r[0]))) break;
      if (txt(r[0])) platform = txt(r[0]);
      const nm = txt(r[c.name]);
      if (!nm) continue;
      const m = /^(.*?)\s*\(([A-Z]{2}-?[A-Z0-9-]+)\)\s*$/.exec(nm);
      const plat = PLATFORMS.find(p => p.toUpperCase() === platform.toUpperCase()) || platform.slice(0, 20);
      out.push({
        platform: plat, name: (m ? m[1] : nm).slice(0, 80), ref: m ? m[2] : '',
        signed: serialDay(r[c.signed]), start: serialDay(r[c.start]), expiry: serialDay(r[c.expiry]),
        term: txt(r[c.term]).slice(0, 30), onFile: !/no loa on file/i.test(txt(r[c.signed]))
      });
    }
    return out;
  }
  function parseCancels(rows) {
    if (!rows) return null;
    const sh = findRow(rows, r => /^platform$/i.test(txt(r[0])) && /^cancelled orders$/i.test(txt(r[1])));
    const summary = [];
    if (sh >= 0) {
      const H = rows[sh];
      const c = { cancelled: col(H, /^cancelled orders$/i), cancelValue: col(H, /^cancelled order value/i), refunded: col(H, /^refunded orders/i), refundValue: col(H, /^refund order value/i), charged: col(H, /^commission and fees charged/i), deducted: col(H, /^deducted for/i), credits: col(H, /^credits received/i), netCost: col(H, /^net cost/i), claim: col(H, /^claim owed/i) };
      for (let i = sh + 1; i < rows.length; i++) {
        const p = txt(rows[i][0]);
        if (!PLATFORMS.includes(p)) break;
        const o = { platform: p };
        Object.entries(c).forEach(([k, j]) => { o[k] = j >= 0 && isNum(rows[i][j]) ? r2(rows[i][j]) : 0; });
        summary.push(o);
      }
    }
    const ch = findRow(rows, r => /^platform$/i.test(txt(r[0])) && /^brand/i.test(txt(r[1])));
    const claims = [];
    let claimTotal = null;
    if (ch >= 0) {
      const H = rows[ch];
      const c = { brand: col(H, /^brand/i), order: col(H, /^order id/i), date: col(H, /^order date/i), type: col(H, /^type$/i), fault: col(H, /^cancelled by/i), value: col(H, /^order value/i), claim: col(H, /^claim owed/i), status: col(H, /^status$/i) };
      for (let i = ch + 1; i < rows.length; i++) {
        const r = rows[i], p = txt(r[0]);
        if (/^total claim/i.test(p)) { claimTotal = isNum(r[c.claim]) ? r2(r[c.claim]) : null; break; }
        if (!PLATFORMS.includes(p)) continue;
        claims.push({ platform: p, brand: txt(r[c.brand]).slice(0, 60), order: txt(r[c.order]).slice(0, 30), date: serialDay(r[c.date]), type: txt(r[c.type]).slice(0, 20), fault: txt(r[c.fault]).slice(0, 30), value: isNum(r[c.value]) ? r2(r[c.value]) : 0, claim: isNum(r[c.claim]) ? r2(r[c.claim]) : 0, status: txt(r[c.status]).slice(0, 60) });
      }
    }
    return { summary, claims, claimTotal };
  }
  function parseSettlements(sheets) {
    const checks = [];
    const platforms = {};
    for (const p of PLATFORMS) {
      const x = parsePlatform(sheets[p], p);
      if (x.error) return { error: x.error };
      const sum = r2(x.rows.reduce((a, r) => a + r.received, 0));
      checks.push(check(`${p}: settlements add up to the sheet's received total`, Math.abs(sum - x.totals.received) < 0.05, `${sum} vs ${x.totals.received}`));
      platforms[p] = x;
    }
    const contracts = parseContractDates(sheets['Contract Dates'] || []);
    checks.push(check('Contract dates found', contracts.length > 0, `${contracts.length} contracts`));
    const cancels = parseCancels(sheets['Cancels, Refunds & Disputes']);
    const credits = PLATFORMS.flatMap(p => platforms[p].rows.map(r => r.credit)).filter(Boolean).sort();
    return { kind: 'settlements', data: { platforms, contracts, cancels, asOf: credits[credits.length - 1] || null }, checks };
  }

  // ---------- Rates (verified) ----------
  function parseRates(sheets) {
    const rows = sheets.Rates;
    const h = findRow(rows, r => r.some(v => /^name$/i.test(txt(v))));
    if (h < 0) return { error: 'Rates: header row (NAME) not found' };
    const H = rows[h];
    const c = { name: col(H, /^name$/i), commission: col(H, /^commission/i), payFee: col(H, /^payment/i), marketing: col(H, /^marketing/i), vatOnFees: col(H, /^vat on fees/i), fixedPerOrder: col(H, /^fixed fee/i), aboveBase: col(H, /above the portal/i), status: col(H, /^status$/i) };
    const out = [];
    for (let i = h + 1; i < rows.length; i++) {
      const r = rows[i], name = txt(r[c.name]);
      if (!name) continue;
      const n = k => (c[k] >= 0 && isNum(r[c[k]]) ? Math.round(r[c[k]] * 1e6) / 1e6 : 0);
      out.push({ name: name.slice(0, 90), commission: n('commission'), payFee: n('payFee'), marketing: n('marketing'), vatOnFees: n('vatOnFees'), fixedPerOrder: n('fixedPerOrder'), aboveBase: n('aboveBase'), status: txt(r[c.status]).slice(0, 20) });
    }
    const title = rows.slice(0, h).map(r => txt(r[0])).join(' ');
    const d = /(\d{1,2})-([A-Za-z]{3})-(\d{4})/.exec(title);
    const asOf = d && MON[d[2].toLowerCase()] ? `${d[3]}-${String(MON[d[2].toLowerCase()]).padStart(2, '0')}-${d[1].padStart(2, '0')}` : null;
    const card = out.find(x => /card/i.test(x.name) && x.payFee > 0);
    const checks = [check('Rate rows found', out.length >= 5, `${out.length} rows`), check('Card acquiring fee found', !!card, card ? `${(card.payFee * 100).toFixed(2)}%` : '')];
    return { kind: 'rates', data: { rows: out, asOf }, checks };
  }

  function parse(sheets) {
    const kind = detect(sheets);
    if (!kind) return { error: 'Not one of the finance workbooks (statements, aggregator reconciliation or verified rates)' };
    const res = kind === 'statements' ? parseStatements(sheets) : kind === 'settlements' ? parseSettlements(sheets) : parseRates(sheets);
    if (res.error) return Object.assign({ kind }, res);
    res.ok = res.checks.every(x => x.ok);
    return res;
  }

  // ---------- Storage: validation and whitelist (server side too) ----------
  const day = v => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
  const mon = v => (/^\d{4}-\d{2}$/.test(String(v || '')) ? String(v) : null);
  const n2 = v => (isNum(v) ? Math.round(v * 100) / 100 : 0);
  const s = (v, n) => txt(v).slice(0, n);
  const pick = (o, keys) => { const x = {}; keys.forEach(k => { x[k] = n2(o && o[k]); }); return x; };
  function clean(kind, d) {
    if (kind === 'statements') {
      const months = {};
      Object.entries(d.months || {}).forEach(([m, x]) => {
        if (!mon(m)) return;
        months[m] = {
          orders: n2(x.orders), revenue: pick(x.revenue, ['careem', 'deliveroo', 'noon', 'talabat', 'keeta', 'direct', 'total']),
          cogs: pick(x.cogs, ['food', 'packaging', 'inventory', 'total']), grossProfit: n2(x.grossProfit),
          opex: pick(x.opex, OPEX.map(([k]) => k).concat('total')), ebitda: n2(x.ebitda), depreciation: n2(x.depreciation), net: n2(x.net)
        };
      });
      const b = d.balance || {};
      const balance = { dates: (b.dates || []).map(day).filter(Boolean).slice(0, 24), lines: (b.lines || []).slice(0, 120).map(l => ({ label: s(l.label, 80), section: s(l.section, 20), total: !!l.total, values: (l.values || []).slice(0, 24).map(v => (isNum(v) ? n2(v) : null)) })) };
      const c = d.cashflow || {};
      const cashflow = { periods: (c.periods || []).map(p => s(p, 20)).slice(0, 24), lines: (c.lines || []).slice(0, 80).map(l => { const v = {}; Object.entries(l.values || {}).slice(0, 24).forEach(([k, x]) => { v[s(k, 20)] = n2(x); }); return { label: s(l.label, 80), values: v }; }) };
      const rb = d.rentBySite;
      return { months, preOpening: d.preOpening ? pick(d.preOpening, ['ebitda', 'net']) : null, balance, cashflow, rentBySite: rb ? { 'Motor City': n2(rb['Motor City']), Jaddaf: n2(rb.Jaddaf) } : null, firstMonth: mon(d.firstMonth), lastMonth: mon(d.lastMonth) };
    }
    if (kind === 'settlements') {
      const platforms = {};
      PLATFORMS.forEach(p => {
        const x = (d.platforms || {})[p];
        if (!x) return;
        platforms[p] = {
          rows: (x.rows || []).slice(0, 400).map(r => ({ label: s(r.label, 40), from: day(r.from), to: day(r.to), credit: day(r.credit), orders: n2(r.orders), sales: n2(r.sales), expected: n2(r.expected), received: n2(r.received) })),
          adjustments: (x.adjustments || []).slice(0, 50).map(a => ({ label: s(a.label, 60), amount: n2(a.amount), date: day(a.date) })),
          accrued: x.accrued ? { from: day(x.accrued.from), to: day(x.accrued.to), due: day(x.accrued.due), orders: n2(x.accrued.orders), sales: n2(x.accrued.sales), expected: n2(x.accrued.expected) } : null,
          totals: pick(x.totals, ['orders', 'sales', 'expected', 'received'])
        };
      });
      const cn = d.cancels || {};
      return {
        platforms, asOf: day(d.asOf),
        contracts: (d.contracts || []).slice(0, 80).map(c => ({ platform: s(c.platform, 20), name: s(c.name, 80), ref: s(c.ref, 30), signed: day(c.signed), start: day(c.start), expiry: day(c.expiry), term: s(c.term, 30), onFile: c.onFile !== false })),
        cancels: { summary: (cn.summary || []).slice(0, 10).map(x => Object.assign({ platform: s(x.platform, 20) }, pick(x, ['cancelled', 'cancelValue', 'refunded', 'refundValue', 'charged', 'deducted', 'credits', 'netCost', 'claim']))), claims: (cn.claims || []).slice(0, 300).map(x => ({ platform: s(x.platform, 20), brand: s(x.brand, 60), order: s(x.order, 30), date: day(x.date), type: s(x.type, 20), fault: s(x.fault, 30), value: n2(x.value), claim: n2(x.claim), status: s(x.status, 60) })), claimTotal: isNum(cn.claimTotal) ? n2(cn.claimTotal) : null }
      };
    }
    if (kind === 'mail') return cleanMail(d);
    if (kind === 'portal') return cleanPortal(d);
    if (kind === 'rates') {
      return { asOf: day(d.asOf), rows: (d.rows || []).slice(0, 60).map(r => ({ name: s(r.name, 90), commission: isNum(r.commission) ? r.commission : 0, payFee: isNum(r.payFee) ? r.payFee : 0, marketing: isNum(r.marketing) ? r.marketing : 0, vatOnFees: isNum(r.vatOnFees) ? r.vatOnFees : 0, fixedPerOrder: n2(r.fixedPerOrder), aboveBase: isNum(r.aboveBase) ? r.aboveBase : 0, status: s(r.status, 20) })) };
    }
    return null;
  }
  // Mailbox extract (growth@foodhive.ae, read by hand with Claude; see
  // CLAUDE.md "Aggregator mailbox"): payout notices per payment run and the
  // platforms' monthly tax invoices summed per charge. Figures, dates and
  // charge names only: no account numbers, names or email text.
  const MAIL_CHANNELS = ['Talabat', 'Deliveroo', 'Careem', 'Noon', 'Keeta 2.0'];
  function cleanMail(d) {
    const ch = v => (MAIL_CHANNELS.includes(v) ? v : null);
    return {
      asOf: day(d.asOf), mailbox: s(d.mailbox, 60),
      payouts: (d.payouts || []).slice(0, 2000).filter(r => ch(r.channel) && day(r.periodTo) && day(r.paidOn) && isNum(r.paid)).map(r => ({
        channel: r.channel, periodFrom: day(r.periodFrom), periodTo: day(r.periodTo), paidOn: day(r.paidOn), paid: n2(r.paid), transfers: n2(r.transfers), note: s(r.note, 60), bank: typeof r.bank === 'boolean' ? r.bank : undefined
      })),
      charges: (d.charges || []).slice(0, 2000).filter(r => ch(r.channel) && mon(r.month) && isNum(r.net)).map(r => ({
        channel: r.channel, month: r.month, charge: s(r.charge, 60), net: n2(r.net), vat: n2(r.vat), total: n2(r.total)
      }))
    };
  }

  // Partner portal extract (read by hand with Claude in the signed-in portals;
  // see CLAUDE.md "Aggregator portals"): each payout with the sales period it
  // pays, and amounts the portal shows as earned but not yet paid. Figures,
  // dates and statement numbers only: no bank references or account numbers.
  // { 'Motor City': amount, Jaddaf: amount } where the platform itemises a
  // payout by shop (Keeta's Statement of Account), else null.
  const KITCHENS = ['Motor City', 'Jaddaf'];
  const splitOf = v => {
    if (!v || typeof v !== 'object') return null;
    const o = {}; KITCHENS.forEach(k => { if (isNum(v[k])) o[k] = n2(v[k]); });
    return Object.keys(o).length ? o : null;
  };
  function cleanPortal(d) {
    const ch = v => (MAIL_CHANNELS.includes(v) ? v : null);
    return {
      asOf: day(d.asOf), portals: s(d.portals, 120),
      payouts: (d.payouts || []).slice(0, 2000).filter(r => ch(r.channel) && day(r.periodTo) && day(r.paidOn) && isNum(r.paid)).map(r => ({
        channel: r.channel, periodFrom: day(r.periodFrom), periodTo: day(r.periodTo), paidOn: day(r.paidOn), paid: n2(r.paid), ref: s(r.ref, 40), note: s(r.note, 60), split: splitOf(r.split)
      })),
      // Payments the portal lists per outlet, summed per payment date and
      // kitchen (Talabat), used only to split credits (mergePayouts).
      itemised: (d.itemised || []).slice(0, 3000).filter(r => ch(r.channel) && day(r.paidOn) && splitOf(r.split)).map(r => ({ channel: r.channel, paidOn: day(r.paidOn), split: splitOf(r.split) })),
      open: (d.open || []).slice(0, 200).filter(r => ch(r.channel) && day(r.periodTo) && isNum(r.amount)).map(r => ({
        channel: r.channel, periodFrom: day(r.periodFrom), periodTo: day(r.periodTo), amount: n2(r.amount), dueOn: day(r.dueOn), note: s(r.note, 60)
      }))
    };
  }

  // Partner-portal payouts are stored one document per month of payment
  // (payouts and itemised rows by paidOn; open amounts, which are unpaid, by
  // periodTo). PORTAL_INDEX_KEY lists the months; the flat shape is joined back.
  const PORTAL_INDEX_KEY = 'agg_portal_index.json';
  const portalMonthKey = m => 'agg_portal_' + m + '.json';
  function splitPortal(d) {
    const out = {};
    const slot = m => (out[m] = out[m] || { payouts: [], itemised: [], open: [] });
    (d.payouts || []).forEach(r => slot(r.paidOn.slice(0, 7)).payouts.push(r));
    (d.itemised || []).forEach(r => slot(r.paidOn.slice(0, 7)).itemised.push(r));
    (d.open || []).forEach(r => slot(r.periodTo.slice(0, 7)).open.push(r));
    return out;
  }
  // One stored month (or null) with the import's part of it: payouts and
  // itemised rows of a channel the part has are replaced, other channels kept;
  // open amounts are the import's snapshot, so a period since paid drops out.
  function mergePortalMonth(was, part) {
    const p = part || { payouts: [], itemised: [], open: [] }, w = was || {};
    const keep = k => (w[k] || []).filter(r => !(p[k] || []).some(x => x.channel === r.channel));
    return { payouts: keep('payouts').concat(p.payouts || []), itemised: keep('itemised').concat(p.itemised || []), open: p.open || [] };
  }
  function joinPortal(docs, meta) {
    const months = Object.keys(docs).sort();
    const pick = k => months.reduce((a, m) => a.concat((docs[m] && docs[m][k]) || []), []);
    return { asOf: (meta && meta.asOf) || null, portals: (meta && meta.portals) || '', payouts: pick('payouts'), itemised: pick('itemised'), open: pick('open') };
  }

  // POST { fin: kind, data, fileName } -> error text or null.
  function validate(body) {
    if (!body || !Object.hasOwn(DOC_KEYS, body.fin)) return 'fin must be ' + Object.keys(DOC_KEYS).join(', ');
    const d = body.data;
    if (!d || typeof d !== 'object') return 'No data';
    if (JSON.stringify(d).length > 600000) return 'Too large';
    if (body.fin === 'statements' && !Object.keys(d.months || {}).some(mon)) return 'No months';
    if (body.fin === 'settlements' && !PLATFORMS.some(p => d.platforms && d.platforms[p] && (d.platforms[p].rows || []).length)) return 'No settlements';
    if (body.fin === 'rates' && !(d.rows || []).length) return 'No rates';
    if (body.fin === 'mail' && !(d.payouts || []).length && !(d.charges || []).length) return 'No payouts or charges';
    if (body.fin === 'portal' && !(d.payouts || []).length) return 'No payouts';
    if ((body.fin === 'mail' || body.fin === 'portal') && /\d{12,}/.test(JSON.stringify(d))) return 'Contains a long number (account or reference)';
    // Nothing shaped like a bank account or ID number is ever stored.
    if (/AE\d{21}|\b784-?\d{4}-?\d{7}-?\d\b/.test(JSON.stringify(d))) return 'Contains an account or ID number';
    return null;
  }

  // ---------- Derived figures the pages use ----------
  // Every dated settlement of a platform, oldest first.
  const runsOf = (st, p) => ((st && st.platforms && st.platforms[p] && st.platforms[p].rows) || []).filter(r => r.from && r.to && r.sales > 0).sort((a, b) => a.from.localeCompare(b.from));
  // VAT charged on the platform's fees (Rates sheet; Careem, Deliveroo, Noon 5%;
  // Keeta fees are tax-inclusive and Talabat adds none). Recoverable, so the
  // P&L cost of a deduction is deduction / (1 + vat).
  function vatOnFees(rates, p) {
    const rows = (rates && rates.rows) || [];
    const r = rows.find(x => new RegExp('^' + p + '\\b', 'i').test(x.name) && !/plus|one|long|launch|after|all paid|to 22|23-sep/i.test(x.name));
    // Talabat's own tax invoices (Sep–Nov 2026, growth@foodhive.ae) add 5%
    // VAT to every fee, whatever the Rates sheet says.
    if (p === 'Talabat') return 0.05;
    // Keeta: its General Terms (6.5) make every fee VAT-inclusive.
    if (p === 'Keeta') return 0.05;
    if (r) return r.vatOnFees || 0;
    return { Careem: 0.05, Deliveroo: 0.05, Noon: 0.05, Talabat: 0.05, Keeta: 0 }[p] || 0;
  }
  // Card acquiring fee on direct card sales (Network International).
  function cardFee(rates) {
    const r = ((rates && rates.rows) || []).find(x => /card/i.test(x.name) && x.payFee > 0);
    return r ? r.payFee : 0;
  }
  // Platform cost rate on customer-paid sales (receipt − discount, incl. VAT),
  // ex VAT on fees: for a day a settlement covers, (sales − received) / sales
  // of that run; otherwise the last three paid runs. null = no settlements.
  function costRate(st, rates, p, dayKey) {
    const runs = runsOf(st, p);
    if (!runs.length) return null;
    const vat = 1 + vatOnFees(rates, p);
    const run = runs.find(r => dayKey >= r.from && dayKey <= r.to);
    if (run) return { rate: Math.max(0, (run.sales - run.received) / run.sales) / vat, actual: true, run };
    if (dayKey < runs[0].from) return null;
    const last = runs.slice(-3);
    const sales = last.reduce((a, r) => a + r.sales, 0), rec = last.reduce((a, r) => a + r.received, 0);
    return { rate: Math.max(0, (sales - rec) / sales) / vat, actual: false, basis: last.map(r => r.label).join(', ') };
  }
  // Last day each platform's settlements cover.
  function coveredTo(st) {
    const o = {};
    PLATFORMS.forEach(p => { const r = runsOf(st, p); if (r.length) o[p] = r.reduce((a, x) => (x.to > a ? x.to : a), r[0].to); });
    return o;
  }
  // Talabat brand subscriptions: AED 250 ex-VAT (262.50 incl.) a month per
  // brand with a contract on file, from the second month of each contract.
  function talabatBrands(st) {
    return ((st && st.contracts) || []).filter(c => c.platform === 'Talabat' && c.onFile && c.start).map(c => {
      // The same day next month, or the month's last day when it is shorter (no overflow into the month after).
      const [y, mo, dd] = c.start.split('-').map(Number);
      const lastDay = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
      const subscriptionFrom = new Date(Date.UTC(y, mo, Math.min(dd, lastDay))).toISOString().slice(0, 10);
      return { brand: c.name, ref: c.ref, start: c.start, subscriptionFrom };
    });
  }

  // ---------- Order-level platform costs (used by platformCosts in app.js) ----------
  // The settlements cover Motor City (GrubCENTER) orders only: their "sales
  // after discounts" equal the dashboard's receipt − discount for Motor City,
  // run by run (checked 7 Dec 2026). Jaddaf stays on the contract model.
  const PLATFORM_OF = { Careem: 'Careem', Deliveroo: 'Deliveroo', Noon: 'Noon', Talabat: 'Talabat', 'Keeta 2.0': 'Keeta', Keeta: 'Keeta' };
  const SETTLED_LOCATION = 'Motor City';
  const DUBAI_MS = 4 * 3600000;
  const dubaiDay = ms => new Date(ms + DUBAI_MS).toISOString().slice(0, 10);
  const paidOf = o => (o.receiptTotal || 0) - (o.discount || 0);
  // Bank-based platform cost of one order (ex VAT on fees), or null when the
  // contract model applies (no settlements, Jaddaf, own channels, or a day
  // before the platform's first settlement). actual: a bank settlement
  // covers the day; otherwise the rate of the platform's last three runs.
  function bankCost(o, st, rates) {
    const p = PLATFORM_OF[o.channel];
    if (!st || !p || o.cancelled || o.location !== SETTLED_LOCATION) return null;
    const r = costRate(st, rates, p, dubaiDay(o.receivedAt));
    if (!r) return null;
    return { cost: paidOf(o) * r.rate, actual: r.actual, platform: p };
  }
  // Card acquiring fee on own-channel card sales (Rates sheet, 1.62%); the
  // VAT on it is recoverable, so the cost is the fee itself.
  function cardFeeFor(o, rates) {
    if (o.cancelled || PLATFORM_OF[o.channel]) return 0;
    const pay = String(o.payment || '').toUpperCase();
    if (pay !== 'CARD' && pay !== 'PREPAID') return 0;
    return paidOf(o) * cardFee(rates);
  }
  // One-off deductions between runs (Talabat registration fees, vendor
  // charges) dated from..to, ex VAT on fees, by dashboard channel.
  function adjustmentsIn(st, rates, from, to) {
    const out = [];
    PLATFORMS.forEach(p => {
      ((st && st.platforms && st.platforms[p] && st.platforms[p].adjustments) || []).forEach(a => {
        if (!a.date || a.date < from || a.date > to || !a.amount) return;
        out.push({ channel: CHANNEL[p], platform: p, label: a.label, date: a.date, amount: a.amount / (1 + vatOnFees(rates, p)) });
      });
    });
    return out;
  }
  // Fixed fees with settlements: a platform's monthly fees are netted from
  // its payouts, so on days a settlement covers they are inside the bank
  // cost, and after the last settlement the last runs' rate already carries
  // every fee that started before it. Only fees starting after the last
  // covered day are added. Returns the day from which a fee row still
  // counts for a channel (null: no settlements, count as before).
  // feeCoverage: the first and last day the channel's settlements cover
  // (fixedFees counts a fee on days before the first).
  function feeCoverage(st, channel) {
    const p = PLATFORM_OF[channel];
    if (!st || !p) return null;
    const r = runsOf(st, p);
    if (!r.length) return null;
    return { from: r.reduce((a, x) => (x.from && x.from < a ? x.from : a), r[0].from || r[0].to), to: coveredTo(st)[p] };
  }
  function feeCountsFrom(st, channel) {
    const p = PLATFORM_OF[channel];
    if (!st || !p) return null;
    return coveredTo(st)[p] || null;
  }
  // Monthly-fee list for the contract model: the Talabat subscription
  // becomes one row per brand with a Letter of Agreement on file (AED 250
  // ex-VAT a month from a month after each LOA starts).
  function feeList(baseFees, st) {
    const brands = talabatBrands(st);
    if (!brands.length) return baseFees;
    const tpl = baseFees.find(f => f.channel === 'Talabat') || { channel: 'Talabat', location: SETTLED_LOCATION, perMonth: 250 };
    return baseFees.filter(f => f.channel !== 'Talabat').concat(brands.map(b => ({ channel: 'Talabat', label: `Subscription · ${b.brand} (LOA ${b.ref})`, location: tpl.location, perMonth: tpl.perMonth, from: b.subscriptionFrom })));
  }

  // Bank settlements as payout rows for FHEntries.receivables: each pays its
  // own period (fifo: false). Zoho booked the same bank credits as transfers
  // until 7 Oct 2026, so a platform's Zoho rows up to its last settlement
  // credit are dropped (mergePayouts).
  function payoutRows(st) {
    const out = [];
    PLATFORMS.forEach(p => runsOf(st, p).forEach(r => out.push({
      id: `bs-${p}-${r.from}`, source: 'bank', readOnly: true, fifo: false, companyWide: true, channel: CHANNEL[p], location: SETTLED_LOCATION,
      periodFrom: r.from, periodTo: r.to, received: r.received, receivedOn: r.credit || r.to, ref: `EIB credit · ${r.label}`, expectedSheet: r.expected, sales: r.sales, orders: r.orders
    })));
    return out;
  }
  // Payout notices from the mailbox. Talabat's "Your payment is on the way"
  // and noon's payment advices add up, run by run, to the same bank (EIB)
  // credits as the settlements workbook (Talabat 10–26 Nov 2026: 35,270.45
  // both), so they continue that series: same kitchen (SETTLED_LOCATION),
  // used only for periods after the workbook's last settlement.
  const addDay = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const coveredBy = rows => { const c = {}; rows.forEach(r => { if (!c[r.channel] || r.periodTo > c[r.channel]) c[r.channel] = r.periodTo; }); return c; };
  // A list's payouts for periods after what `covered` (channel -> last day
  // paid) already holds; a run straddling it starts the day after.
  function laterRows(list, covered, source, idp, label) {
    return (list || []).filter(r => !covered[r.channel] || r.periodTo > covered[r.channel]).map(r => {
      const from = covered[r.channel] && (!r.periodFrom || r.periodFrom <= covered[r.channel]) ? addDay(covered[r.channel], 1) : r.periodFrom || r.periodTo;
      return { id: `${idp}-${r.channel}-${r.periodTo}-${r.paidOn}`, source, readOnly: true, fifo: false, companyWide: true, split: r.split || null, channel: r.channel, location: SETTLED_LOCATION, periodFrom: from, periodTo: r.periodTo, received: r.paid, receivedOn: r.paidOn, ref: `${label}${r.ref ? ' ' + r.ref : ''} · ${r.note || ''}`.trim() };
    });
  }
  // Partner portal payouts after the workbook's settlements. On 8 Dec 2026
  // every portal payout up to the workbook's last credit equalled a bank
  // credit to the fils (Deliveroo, noon, Keeta, Talabat), so the portal only
  // continues the series. Its credits are company-wide: from Nov 2026 they
  // include Jaddaf sales (Keeta shop 20, noon and Deliveroo outlets).
  // Money in the bank wins. The mailbox's bank credits (Talabat's Bank Credit
  // Advice, noon's payment advice) come after the settlements workbook and
  // above the portal: a portal run whose period overlaps a bank credit of the
  // same channel is the same money or a different run, and only the bank
  // credit counts (Talabat 10 Dec 2026: portal 4–6 Dec 8,285.83 against bank
  // 5–7 Dec 7,974.07 paid 11 Dec, with no 8,285.83 credit in the bank).
  const overlaps = (a, b) => a.channel === b.channel && a.periodFrom <= b.periodTo && a.periodTo >= b.periodFrom;
  // Rows saved before the bank flag existed (note 'Bank credit advices' or
  // 'Payment advices') count as bank credits too.
  const isBankRow = r => r.bank === true || (r.bank === undefined && /bank credit|payment advice/i.test(r.note || ''));
  // Mail credits that are money in the bank, after the settlements workbook.
  function mailBankRows(mail, st) {
    const settle = payoutRows(st);
    const covered = coveredBy(settle);
    const same = r => settle.some(k => k.channel === r.channel && Math.abs(k.received - r.paid) < 0.01 && k.receivedOn === r.paidOn);
    return laterRows(((mail && mail.payouts) || []).filter(r => isBankRow(r) && !same(r)), covered, 'email', 'em', 'Payment email');
  }
  // Partner-portal payouts after the workbook's settlements, minus any run a
  // bank credit already covers (see above).
  function portalPayoutRows(portal, st, bankRows) {
    const rows = laterRows(portal && portal.payouts, coveredBy(payoutRows(st)), 'portal', 'pp', 'Partner portal');
    return (bankRows || []).length ? rows.filter(r => !bankRows.some(b => overlaps(r, b))) : rows;
  }
  // Mail statements and invoices (Deliveroo weekly statements, Keeta monthly
  // invoices): what the platform says it owes, after everything above.
  function mailPayoutRows(mail, st, portal) {
    const bank = mailBankRows(mail, st);
    const known = payoutRows(st).concat(bank, portalPayoutRows(portal, st, bank));
    const covered = coveredBy(known);
    // A payment email for a transfer the bank or portal already holds is that
    // transfer: same channel, same amount, same day paid. Its period end can
    // differ by a day (Talabat 10 Dec 2026: portal 4–6 Dec, email 5–7 Dec),
    // so the period test alone counted it twice.
    const same = r => known.some(k => k.channel === r.channel && Math.abs(k.received - r.paid) < 0.01 && k.receivedOn === r.paidOn);
    return bank.concat(laterRows(((mail && mail.payouts) || []).filter(r => !isBankRow(r) && !same(r)), covered, 'email', 'em', 'Payment email'));
  }
  // Kitchen split of each company-wide credit from what the portal itemises
  // per shop or outlet (Keeta per shop, Talabat per outlet): the itemised
  // payments of that channel paid after its previous credit and up to this
  // one. Used only when they add up to the credit (within AED 1); otherwise
  // FHEntries.splitPayouts allocates by expected payout.
  function withSplits(rows, portal) {
    const items = ((portal && portal.itemised) || []).concat(((portal && portal.payouts) || []).filter(p => p.split).map(p => ({ channel: p.channel, paidOn: p.paidOn, split: p.split, single: p.paid })));
    if (!items.length) return rows;
    const prev = {}, out = rows.slice().sort((a, b) => String(a.receivedOn).localeCompare(String(b.receivedOn)));
    return out.map(r => {
      const lo = prev[r.channel] || '';
      prev[r.channel] = r.receivedOn;
      if (r.split) return r;
      let got = items.filter(x => x.channel === r.channel && x.single != null && Math.abs(x.single - r.received) < 0.01 && Math.abs(Date.parse(x.paidOn) - Date.parse(r.receivedOn)) <= 4 * 86400000);
      if (!got.length) got = items.filter(x => x.channel === r.channel && x.single == null && x.paidOn > lo && x.paidOn <= r.receivedOn);
      const sp = {}; got.forEach(x => Object.entries(x.split).forEach(([k, v]) => { sp[k] = (sp[k] || 0) + v; }));
      const tot = Object.values(sp).reduce((a, v) => a + v, 0);
      return got.length && Math.abs(tot - r.received) < 1 ? { ...r, split: sp } : r;
    });
  }
  // Payout rows for receivables: bank settlements, then partner-portal
  // payouts after them, then mailbox notices after both, then Zoho transfers
  // after all of them (Zoho booked the same credits).
  function mergePayouts(zohoRows, st, mail, portal) {
    const mailBank = mailBankRows(mail, st);
    const bank = withSplits(payoutRows(st).concat(portalPayoutRows(portal, st, mailBank), mailPayoutRows(mail, st, portal)), portal);
    if (!bank.length) return zohoRows || [];
    const lastCredit = {};
    bank.forEach(r => { if (!lastCredit[r.channel] || r.receivedOn > lastCredit[r.channel]) lastCredit[r.channel] = r.receivedOn; });
    return (zohoRows || []).filter(z => !(lastCredit[z.channel] && z.location === SETTLED_LOCATION && String(z.receivedOn || z.periodTo) <= lastCredit[z.channel])).concat(bank);
  }

  // Payouts received (bank, email, portal) against the transfers Zoho booked
  // out of each aggregator's account (Payouts Received page). A payout is in
  // Zoho when a transfer of the same channel is within AED `tol` and `days`
  // days of its pay date; each transfer is used once, nearest date first.
  // Months are the month paid (cash basis).
  function matchZohoPayouts(payouts, transfers, { tol = 1, days = 5 } = {}) {
    const dayMs = 86400000, used = new Set();
    const tx = (transfers || []).map((t, i) => Object.assign({ i }, t));
    const rows = (payouts || []).slice().sort((a, b) => String(a.receivedOn).localeCompare(String(b.receivedOn))).map(p => {
      const when = Date.parse(p.receivedOn);
      let best = null, gap = Infinity;
      tx.forEach(t => {
        if (used.has(t.i) || t.channel !== p.channel || Math.abs((+t.amount || 0) - (+p.received || 0)) > tol) return;
        const g = Math.abs(Date.parse(t.date) - when) / dayMs;
        if (g <= days && g < gap) { best = t; gap = g; }
      });
      if (best) used.add(best.i);
      return Object.assign({}, p, { status: best ? 'zoho' : 'missing', zoho: best ? { date: best.date, amount: best.amount, account: best.account || '', to: best.to || '' } : null });
    });
    // Zoho can book one credit as several transfers on one day (noon: one per
    // brand). An unmatched payout takes a same-day group of unused transfers
    // that adds up to it.
    rows.forEach(r => {
      if (r.status !== 'missing') return;
      const groups = {};
      tx.forEach(t => { if (!used.has(t.i) && t.channel === r.channel && Math.abs(Date.parse(t.date) - Date.parse(r.receivedOn)) / dayMs <= days) (groups[t.date] = groups[t.date] || []).push(t); });
      const hit = Object.values(groups).filter(g => g.length > 1 && Math.abs(g.reduce((a, t) => a + (+t.amount || 0), 0) - (+r.received || 0)) <= tol)
        .sort((a, b) => Math.abs(Date.parse(a[0].date) - Date.parse(r.receivedOn)) - Math.abs(Date.parse(b[0].date) - Date.parse(r.receivedOn)))[0];
      if (!hit) return;
      hit.forEach(t => used.add(t.i));
      r.status = 'zoho';
      r.zoho = { date: hit[0].date, amount: Math.round(hit.reduce((a, t) => a + (+t.amount || 0), 0) * 100) / 100, account: hit[0].account || '', to: hit[0].to || '', parts: hit.length };
    });
    const months = {};
    rows.forEach(r => {
      const k = String(r.receivedOn).slice(0, 7) + '|' + r.channel;
      const m = months[k] || (months[k] = { month: String(r.receivedOn).slice(0, 7), channel: r.channel, received: 0, inZoho: 0, missing: 0, n: 0, nMissing: 0 });
      m.received += +r.received || 0; m.n++;
      if (r.status === 'zoho') m.inZoho += +r.received || 0; else { m.missing += +r.received || 0; m.nMissing++; }
    });
    return { rows, zohoOnly: tx.filter(t => !used.has(t.i)).map(({ i, ...t }) => t), months: Object.values(months) };
  }

  // Monthly tax invoices from the mailbox (Talabat "Sales Report" =
  // commission and payment charges; promotional, placement, subscription,
  // banner, registration and customer-compensation invoices), by the part of
  // platform cost each belongs to. Invoices cover the platform's whole
  // business for the month (Nov 2026: 21 stores, both kitchens).
  const CHARGE_PARTS = [
    ['commission', /^commission/i, 'Commission'],
    ['payment', /credit ?card|cash ?handling|talabat ?credit|payment/i, 'Payment & cash handling'],
    ['delivery', /pro ?delivery|loyalty|delivery/i, 'Pro delivery fee'],
    ['marketing', /placement|super ?saver|sponsored|banner|promotion|ads|advert/i, 'Marketing (placement, deals)'],
    ['subscription', /subscription/i, 'Subscription'],
    ['registration', /registration/i, 'Registration'],
    ['compensation', /compensation/i, 'Customer compensation']
  ];
  const chargePart = name => { const x = CHARGE_PARTS.find(([, re]) => re.test(name || '')); return x ? x[0] : 'other'; };
  // { 'Talabat|2026-11': { net, vat, total, parts: { commission: net… }, lines: [...] } }
  function mailCharges(mail) {
    const out = {};
    ((mail && mail.charges) || []).forEach(c => {
      const k = c.channel + '|' + c.month;
      const x = out[k] || (out[k] = { channel: c.channel, month: c.month, net: 0, vat: 0, total: 0, parts: {}, lines: [] });
      const part = chargePart(c.charge);
      x.net += c.net; x.vat += c.vat; x.total += c.total || c.net + c.vat;
      x.parts[part] = (x.parts[part] || 0) + c.net;
      x.lines.push(Object.assign({ part }, c));
    });
    return out;
  }

  // ---------- Flash estimate for a month the statements do not cover yet ----------
  // Built the way the management accounts are (the user asked, 8 Dec 2026:
  // "calculate the data for Dec as well"), in the same shape as monthsSum so
  // every statements reader works on it. History = the last FLASH_HISTORY
  // statements months before it with revenue.
  //   revenue    order Net Sales by channel (both kitchens); month-end scales
  //              them to the projected Net Sales
  //   food, pack history share of revenue × revenue, or the dashboard's
  //              actual cost (bills & counts) when that is higher
  //   platform   the dashboard's platform costs (bank settlements and
  //              contracts), else the history share of revenue
  //   payroll    the HR sheet's pay for the month, else the latest month
  //   other opex median of the history months (one-offs ignored)
  //   depreciation  the latest month
  // Fixed lines and depreciation × days elapsed ÷ days in month (to date);
  // the whole month for month-end. dash: { through: 'YYYY-MM-DD', revenue:
  // { talabat, keeta, deliveroo, careem, noon, direct }, orders, food,
  // packaging, platform, payroll?, projectedNet?, projectedOrders? }.
  const FLASH_HISTORY = 3;
  const median = a => { const s = a.slice().sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };
  const daysIn = m => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();
  const monthLabel = m => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1, 1)).toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' });
  function flashHistory(stm, month) {
    return Object.keys((stm && stm.months) || {}).filter(m => m < month && ((stm.months[m].revenue || {}).total || 0) > 0).sort().slice(-FLASH_HISTORY);
  }
  function flashMonth(stm, month, dash, opts) {
    opts = opts || {};
    if (!stm || !stm.months || stm.months[month] || !dash) return null;
    const hist = flashHistory(stm, month);
    if (!hist.length) return null;
    const H = hist.map(m => stm.months[m]), last = H[H.length - 1];
    const span = hist.length === 1 ? monthLabel(hist[0]) : `${monthLabel(hist[0])}–${monthLabel(hist[hist.length - 1])}`;
    const dim = daysIn(month);
    const day = +String(dash.through || '').slice(8, 10) || dim;
    const elapsed = opts.monthEnd ? dim : Math.min(dim, Math.max(1, day));
    const share = elapsed / dim;
    const rev0 = dash.revenue || {};
    const tot0 = REVENUE.reduce((a, [k]) => a + (rev0[k] || 0), 0);
    const scale = opts.monthEnd && dash.projectedNet != null && tot0 > 0 ? dash.projectedNet / tot0 : 1;
    const revenue = {};
    REVENUE.forEach(([k]) => { revenue[k] = r2((rev0[k] || 0) * scale); });
    revenue.total = r2(REVENUE.reduce((a, [k]) => a + revenue[k], 0));
    const orders = opts.monthEnd && dash.projectedOrders != null ? Math.round(dash.projectedOrders) : Math.round((dash.orders || 0) * scale);
    const basis = {};
    const histRev = H.reduce((a, x) => a + x.revenue.total, 0);
    const rate = f => (histRev ? H.reduce((a, x) => a + (f(x) || 0), 0) / histRev : 0);
    // Food and packaging: the history months' cost ÷ the dashboard's Net Sales
    // for those months (dash.histNet), the same sales the share is applied to.
    // Nov 2026's accounts carried about 24 days of revenue against a whole
    // month of cost, so cost ÷ their own revenue (52%) overstated December by
    // about 75K (user, 26 Dec 2026). Without every month's sales, as before.
    const hn = dash.histNet || {};
    const netHist = hist.every(m => hn[m] > 0) ? hist.reduce((a, m) => a + hn[m], 0) : 0;
    const costRateOf = f => (netHist ? H.reduce((a, x) => a + (f(x) || 0), 0) / netHist : rate(f));
    const costLine = (key, f, actual) => {
      const r = costRateOf(f), est = r * revenue.total, act = actual == null ? null : actual * scale;
      if (act != null && act > est) { basis[key] = opts.monthEnd && scale !== 1 ? 'bills & counts to date, scaled to the projection' : 'bills & counts (above the usual share)'; return r2(act); }
      basis[key] = netHist ? `${(r * 100).toFixed(1)}% of Net Sales (${span} cost ÷ dashboard sales)` : `${(r * 100).toFixed(1)}% of revenue (${span} statements)`;
      return r2(est);
    };
    const cogs = {
      food: costLine('food', x => x.cogs.food + (x.cogs.inventory || 0), dash.food),
      packaging: costLine('packaging', x => x.cogs.packaging, dash.packaging),
      inventory: 0
    };
    cogs.total = r2(cogs.food + cogs.packaging);
    const opex = {};
    OPEX.forEach(([k]) => {
      if (k === 'aggregator') {
        if (dash.platform != null) { opex[k] = r2(dash.platform * scale); basis[k] = scale !== 1 ? 'bank settlements & contracts to date, scaled to the projection' : 'bank settlements & contracts'; }
        else { const r = rate(x => x.opex.aggregator); opex[k] = r2(r * revenue.total); basis[k] = `${(r * 100).toFixed(1)}% of revenue (${span} statements)`; }
        return;
      }
      if (k === 'payroll') {
        const hr = dash.payroll != null && isFinite(dash.payroll);
        opex[k] = r2((hr ? +dash.payroll : last.opex.payroll || 0) * share);
        basis[k] = (hr ? 'HR salary sheet for the month' : `${monthLabel(hist[hist.length - 1])} statements`) + (share < 1 ? `, ${elapsed} of ${dim} days` : '');
        return;
      }
      // The history line already holds card fees and bank charges, so it stays the
      // estimate; the card fees to date are only a floor (they must not drop the rest).
      opex[k] = r2(median(H.map(x => x.opex[k] || 0)) * share);
      if (k === "bank" && dash.card != null && dash.card * scale > opex[k]) { opex[k] = r2(dash.card * scale); basis[k] = "card fees to date, above the usual share"; return; }
      basis[k] = `median of ${span}` + (share < 1 ? `, ${elapsed} of ${dim} days` : "");
    });
    // HR estimate of gratuity and annual leave earned (roster, FHHR.provisionSplit):
    // the month's amount × the share of the month covered.
    const pv = dash.provision;
    opex.provision = r2(((pv && pv.gratuity) || 0) * share);
    opex.leave = r2(((pv && pv.leave) || 0) * share);
    basis.provision = pv ? 'HR roster: gratuity earned' + (share < 1 ? `, ${elapsed} of ${dim} days` : '') : 'HR roster not loaded (unlock HR to include it)';
    basis.leave = pv ? 'HR roster: annual leave earned' + (share < 1 ? `, ${elapsed} of ${dim} days` : '') : 'HR roster not loaded (unlock HR to include it)';
    opex.total = r2(OPEX.reduce((a, [k]) => a + opex[k], 0) + opex.provision + opex.leave);
    const depreciation = r2((last.depreciation || 0) * share);
    basis.depreciation = `${monthLabel(hist[hist.length - 1])} statements` + (share < 1 ? `, ${elapsed} of ${dim} days` : '');
    const grossProfit = r2(revenue.total - cogs.total);
    const ebitda = r2(grossProfit - opex.total);
    return { orders, revenue, cogs, grossProfit, opex, ebitda, depreciation, net: r2(ebitda - depreciation), months: [month], estimate: true, monthEnd: !!opts.monthEnd, partial: elapsed < dim, elapsed, dim, history: hist, basis, cardFee: dash.card != null ? r2(dash.card * scale) : 0 };
  }
  // The statements with a flash month added, so monthsSum can sum official
  // months and the estimate together.
  // The HR estimate of gratuity and annual leave earned for one month, added to
  // its costs (pv = { gratuity, leave }, or null for no change). Net and EBITDA
  // move by it; the accounts' own figures are kept in `accounts`. A month that
  // already has them is returned as it is.
  function withProvision(d, pv) {
    if (!d || !pv || d.accounts) return d;
    const gr = r2(pv.gratuity || 0), lv = r2(pv.leave || 0), add = r2(gr + lv);
    return Object.assign({}, d, {
      opex: Object.assign({}, d.opex, { provision: gr, leave: lv, total: r2((d.opex.total || 0) + add) }),
      ebitda: r2((d.ebitda || 0) - add), net: r2((d.net || 0) - add),
      accounts: { ebitda: d.ebitda, net: d.net }
    });
  }
  function withFlash(stm, flash) {
    if (!stm || !flash) return stm;
    const months = Object.assign({}, stm.months);
    months[flash.months[0]] = flash;
    return Object.assign({}, stm, { months });
  }

  // ---------- Management accounts as the official figures ----------
  // The statements' figures for whole months, summed; null if any month is
  // not in them (the dashboard's own build-up applies then).
  function monthsSum(stm, months) {
    if (!stm || !stm.months || !months || !months.length || months.some(m => !stm.months[m])) return null;
    const add = (a, b) => { const o = Object.assign({}, a); Object.keys(b).forEach(k => { o[k] = (o[k] || 0) + (b[k] || 0); }); return o; };
    const z = { orders: 0, revenue: {}, cogs: {}, grossProfit: 0, opex: {}, ebitda: 0, depreciation: 0, net: 0 };
    months.forEach(m => {
      const x = stm.months[m];
      z.orders += x.orders || 0; z.grossProfit += x.grossProfit; z.ebitda += x.ebitda; z.depreciation += x.depreciation; z.net += x.net;
      z.revenue = add(z.revenue, x.revenue); z.cogs = add(z.cogs, x.cogs); z.opex = add(z.opex, x.opex);
    });
    z.cardFee = months.reduce((a, m) => a + (stm.months[m].cardFee || 0), 0);
    z.months = months.slice();
    z.estimate = months.some(m => !!stm.months[m].estimate); // a flash month inside the range
    // A flash month to date carries its elapsed days: the tax allowance covers those only (as the P&L Report's taxOf).
    z.monthly = months.map(m => ({ m, ebitda: stm.months[m].ebitda, depreciation: stm.months[m].depreciation || 0, ...(stm.months[m].partial && stm.months[m].elapsed ? { elapsed: stm.months[m].elapsed } : {}) }));
    return z;
  }
  // Line by line, the dashboard's build-up (orders, platform costs, Zoho bills
  // and entries, expenses by category) against the statements for the same
  // months. dash: { net, food, packaging, platform, byCat, ebitda }. The
  // dashboard's profit has no depreciation, so it compares with EBITDA.
  const RECON_NAMED = ['Salaries & Staff', 'Visa & Staff Costs', 'Rent', 'Utilities', 'Repairs & Maintenance', 'Office & Supplies', 'Marketing', 'Licences & Fees'];
  const RECON_MAP = [
    { k: 'Revenue', d: x => x.net, s: m => m.revenue.total, sign: 1, why: 'Statements: net of refunds and accruals; dashboard: order net sales, both kitchens' },
    { k: 'Food & beverage', d: x => x.food, s: m => m.cogs.food + (m.cogs.inventory || 0), sign: -1, why: 'Bills booked to the month (accrual) vs Zoho bill lines and stock counts' },
    { k: 'Packaging & consumables', d: x => x.packaging, s: m => m.cogs.packaging, sign: -1, why: 'Kitchen consumables and smallwares sit here in the statements' },
    { k: 'Platform charges', d: x => x.platform, s: m => m.opex.aggregator, sign: -1, why: 'Statements accrue each payout statement; dashboard: bank settlements (Motor City), contract rates (Jaddaf)' },
    { k: 'Salaries, visa & labour', d: x => (x.byCat['Salaries & Staff'] || 0) + (x.byCat['Visa & Staff Costs'] || 0), s: m => m.opex.payroll + m.opex.visa + (m.opex.provision || 0) + (m.opex.leave || 0), sign: -1, why: 'Statements add visa and labour costs, leave and gratuity accruals' },
    { k: 'Rent & lease', d: x => x.byCat.Rent || 0, s: m => m.opex.rent, sign: -1, why: 'Both straight-line; differences are lease commission and timing' },
    { k: 'Utilities', d: x => x.byCat.Utilities || 0, s: m => m.opex.utilities, sign: -1, why: 'Statements accrue unbilled DEWA and gas' },
    { k: 'Repairs, cleaning & uniforms', d: x => (x.byCat['Repairs & Maintenance'] || 0) + (x.byCat['Office & Supplies'] || 0), s: m => m.opex.repairs + m.opex.uniforms, sign: -1, why: '' },
    { k: 'Marketing', d: x => x.byCat.Marketing || 0, s: m => m.opex.marketing, sign: -1, why: 'Platform marketing is inside platform charges' },
    { k: 'Licences & government fees', d: x => x.byCat['Licences & Fees'] || 0, s: m => m.opex.govFees, sign: -1, why: 'Statements spread prepaid licences over their term' },
    // Every expense category the lines above do not name (IT & Software,
    // Professional & Legal, Insurance, Vehicle, Petty Cash, Other…), so a new
    // category can never fall out of the reconciliation.
    { k: 'IT, professional, bank & other', d: x => Object.entries(x.byCat || {}).reduce((a, [c, v]) => a + (RECON_NAMED.includes(c) ? 0 : (+v || 0)), 0), s: m => m.opex.software + m.opex.professional + m.opex.bank + m.opex.other, sign: -1, why: '' }
  ];
  function reconcileLines(dash, m) {
    if (!dash || !m) return null;
    const lines = RECON_MAP.map(r => {
      const dv = r.d(dash) || 0, sv = r.s(m) || 0;
      return { k: r.k, dash: r2(dv), stmt: r2(sv), diff: r2(r.sign * (sv - dv)), why: r.why, sign: r.sign };
    });
    // Signed so that a negative diff lowers the statements' profit.
    const dashProfit = r2(lines.reduce((a, l) => a + l.sign * l.dash, 0));
    const stmtProfit = r2(lines.reduce((a, l) => a + l.sign * l.stmt, 0));
    return { lines, dashProfit, stmtProfit, gap: r2(stmtProfit - dashProfit), ebitda: r2(m.ebitda), depreciation: r2(m.depreciation), net: r2(m.net), unexplained: r2(m.ebitda - stmtProfit) };
  }
  // Cost structure from the statements: variable costs move with sales (food,
  // packaging, platform charges); the rest is fixed for the month. Break-even
  // revenue = fixed ÷ contribution margin (null when sales do not cover the
  // variable costs).
  function costStructure(m) {
    if (!m || !m.revenue.total) return null;
    const rev = m.revenue.total;
    // Card acquiring fees (inside bank charges) move with card sales, so they are variable.
    const card = Math.min(m.cardFee || 0, m.opex.total - m.opex.aggregator);
    const variable = m.cogs.total + m.opex.aggregator + card;
    const fixed = m.opex.total - m.opex.aggregator - card;
    const cm = (rev - variable) / rev;
    return { revenue: r2(rev), variable: r2(variable), fixed: r2(fixed), cmRate: cm, contribution: r2(rev - variable), breakEven: cm > 0 ? r2(fixed / cm) : null, perOrderVariable: m.orders ? r2(variable / m.orders) : null, aov: m.orders ? r2(rev / m.orders) : null };
  }

  // Contracts register: each contract's renewal notice date (30 days before
  // expiry) and status as of today. noticeSoon: notice date within 60 days.
  const NOTICE_DAYS = 30, SOON_DAYS = 60;
  function contractsRegister(st, today) {
    const add = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
    const days = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
    const rows = ((st && st.contracts) || []).map(c => {
      const notice = c.expiry ? add(c.expiry, -NOTICE_DAYS) : null;
      let status, tone;
      if (!c.onFile) { status = 'No contract on file'; tone = 'bad'; }
      else if (!c.expiry) { status = c.start ? 'No expiry date' : 'Dates not on file'; tone = 'neutral'; }
      else if (c.expiry < today) { status = 'Expired'; tone = 'bad'; }
      else if (notice <= today) { status = `Notice period: expires in ${days(today, c.expiry)} days`; tone = 'bad'; }
      else if (days(today, notice) <= SOON_DAYS) { status = `Notice due in ${days(today, notice)} days`; tone = 'warn'; }
      else { status = 'Active'; tone = 'ok'; }
      return Object.assign({}, c, { notice, status, tone, daysToExpiry: c.expiry ? days(today, c.expiry) : null });
    }).sort((a, b) => (a.expiry || '9999').localeCompare(b.expiry || '9999') || a.platform.localeCompare(b.platform));
    const next = rows.filter(r => r.expiry && r.expiry >= today)[0] || null;
    return { rows, next, missing: rows.filter(r => !r.onFile), soon: rows.filter(r => r.tone === 'warn' || (r.tone === 'bad' && r.onFile && r.expiry)) };
  }

  // "As of" day of a saved workbook and a one-line summary (Data Sources).
  function asOfOf(kind, d) {
    if (!d) return null;
    if (kind === 'statements') { if (!d.lastMonth) return null; const [y, m] = d.lastMonth.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); }
    return d.asOf || null;
  }
  function summaryOf(kind, d) {
    if (!d) return '';
    if (kind === 'statements') return `P&L ${d.firstMonth} to ${d.lastMonth}, balance sheet at ${(d.balance && d.balance.dates || []).length} dates`;
    if (kind === 'mail') { const months = [...new Set((d.charges || []).map(c => c.month))].sort(); return `${(d.payouts || []).length} payout runs to ${(d.payouts || []).reduce((a, r) => (r.paidOn > a ? r.paidOn : a), '') || '–'}${months.length ? `, invoices ${months[0]} to ${months[months.length - 1]}` : ''}`; }
    if (kind === 'portal') { const open = (d.open || []).reduce((a, r) => a + r.amount, 0); return `${(d.payouts || []).length} payouts to ${(d.payouts || []).reduce((a, r) => (r.paidOn > a ? r.paidOn : a), '') || '–'}${open ? `, ${Math.round(open).toLocaleString('en-US')} earned not yet paid` : ''}`; }
    if (kind === 'settlements') { const runs = PLATFORMS.reduce((a, p) => a + ((d.platforms[p] && d.platforms[p].rows.length) || 0), 0); return `${runs} bank settlements across ${PLATFORMS.length} platforms, ${(d.contracts || []).length} contracts`; }
    return `${(d.rows || []).length} rates checked against the contracts`;
  }
  // Data Sources rows, from ref_index.json alone (finInfo is written on save),
  // so /api/sources never reads the workbooks themselves. Settlements are
  // weekly, so stale after 10 days; statements close monthly (45 days); the
  // verified rates change only with a contract (90 days).
  const STALE_DAYS = { statements: 45, settlements: 10, rates: 90, mail: 14, portal: 14 };
  function sourceFacts(refIndex) {
    const info = (refIndex && refIndex.finInfo) || {};
    const out = {};
    Object.keys(DOC_KEYS).forEach(k => {
      const i = info[k];
      const id = 'fin' + k[0].toUpperCase() + k.slice(1);
      if (refIndex && refIndex.__error) { out[id] = { configured: true, error: refIndex.__error }; return; }
      if (!i || !i.asOf) { out[id] = { configured: true, note: 'Not uploaded yet (Data Sources → Finance workbooks)' }; return; }
      out[id] = { configured: true, lastSync: Date.parse(i.asOf + 'T23:59:59+04:00'), staleAfter: STALE_DAYS[k] * 86400000, note: `As of ${i.asOf} · ${i.summary || ''} · uploaded ${new Date(i.savedAt + 4 * 3600e3).toISOString().slice(0, 10)}`.slice(0, 200) };
    });
    return out;
  }

  // Statement revenue against the orders for the same month (both kitchens, ex-VAT).
  // A gap beyond the tolerance (3%) usually means the statement misses part of the month.
  function revenueTieOut(statementRevenue, ordersNet, month, tol = 0.03) {
    if (!isFinite(statementRevenue) || !isFinite(ordersNet) || ordersNet <= 0) return null;
    const gap = r2(ordersNet - statementRevenue), pct = gap / ordersNet;
    return { month, statement: r2(statementRevenue), orders: r2(ordersNet), gap, pct, ok: Math.abs(pct) <= tol };
  }
  return { matchZohoPayouts, revenueTieOut, DOC_KEYS, PORTAL_INDEX_KEY, portalMonthKey, splitPortal, mergePortalMonth, joinPortal, LABELS, asOfOf, summaryOf, sourceFacts, PLATFORM_OF, SETTLED_LOCATION, bankCost, cardFeeFor, adjustmentsIn, feeCountsFrom, feeCoverage, feeList, payoutRows, mailPayoutRows, portalPayoutRows, mergePayouts, cleanPortal,mailCharges, chargePart, CHARGE_PARTS, cleanMail, monthsSum, flashMonth, flashHistory, withFlash, withProvision, FLASH_HISTORY, reconcileLines, costStructure, contractsRegister, PLATFORMS, CHANNEL, OPEX_LABEL, sheetsFrom, detect, parse, parseStatements, parseSettlements, parseRates, clean, validate, serialDay, monthOf, runsOf, vatOnFees, cardFee, costRate, coveredTo, talabatBrands };
});
