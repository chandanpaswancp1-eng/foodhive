/* FoodHive Inventory Valuation workbook (FHInvVal), downloaded from the
   Inventory tab of Procurement & Sales (public/app.js feInvValSheet).
     masterTable(v)      -> [header, ...rows] of the Item Purchase Master (pure; tested:
                            parseInventoryMaster reads it back unchanged)
     build(ExcelJS, v)   -> workbook: Item Purchase Master, Stock Valuation, Summary,
                            Needs Review, Instructions
   v: FHEntries.inventoryValuation(...) plus { branches, labels }. Prices are
   ex-VAT, the last price paid (the user's choice, 7 Dec 2026); the weighted
   average is for reference. The team corrects packs in the yellow cells and
   uploads the same file on the Inventory tab (⤒ Item master). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHInvVal = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monLabel = m => (m ? `${MON[+m.slice(5, 7) - 1]}-${m.slice(2, 4)}` : '');
  // Header names are the ones parseInventoryMaster looks for: keep them exact.
  const MASTER_COLS = [
    ['Item (as purchased)', 44], ['Code', 7], ['Class', 10], ['Category', 18], ['Sub-category', 16], ['SKU', 10], ['SKU status', 11],
    ['Supplier', 26], ['Purchase UOM', 9], ['Purchase pack', 13], ['Count unit', 8], ['Qty per pack', 9],
    ['Unit price per pack', 11], ['Unit price per count unit', 11], ['Weighted avg pack price', 11],
    ['First/Last purchase', 22], ['Lines', 7], ['Packs bought', 9], ['Spend ex-VAT', 12], ['Suppliers', 8], ['Branches', 18], ['Flags', 60]
  ];
  const n2 = v => (v == null || !Number.isFinite(+v) ? null : +v);
  function masterTable(v) {
    const head = MASTER_COLS.map(c => c[0]);
    const rows = v.rows.map(r => [
      r.item, r.code, r.cls || 'Inventory', r.cat, r.sub || '', r.sku, r.skuStatus, r.supplier || '',
      r.purchaseUom || '', r.purchasePack || '', r.countUnit || '', n2(r.qtyPerPack),
      n2(r.pricePerPack), n2(r.pricePerCount), n2(r.avgPackPrice),
      r.firstPurchase || r.lastPurchase ? `${r.firstPurchase || ''} / ${r.lastPurchase || ''}` : '', n2(r.lines), n2(r.packsBought), n2(r.spend), n2(r.suppliers), r.branches || '', r.flags || ''
    ]);
    return [head].concat(rows);
  }
  // Per category: items, verified packs, spend and stock value per branch.
  function summary(v) {
    const branches = Object.keys(v.stockValue || {}).sort();
    const cats = [];
    const by = new Map();
    v.rows.forEach(r => {
      const c = by.get(r.cat) || by.set(r.cat, { cat: r.cat, items: 0, verified: 0, review: 0, spend: 0, stock: {} }).get(r.cat);
      c.items++; if (r.verified) c.verified++; if (r.review) c.review++; c.spend += r.spend || 0;
      if (!cats.includes(r.cat)) cats.push(r.cat);
    });
    (v.stock || []).forEach(l => {
      const c = by.get(l.cat) || by.set(l.cat, { cat: l.cat, items: 0, verified: 0, review: 0, spend: 0, stock: {} }).get(l.cat);
      c.stock[l.branch] = (c.stock[l.branch] || 0) + (l.value || 0);
      if (!cats.includes(l.cat)) cats.push(l.cat);
    });
    return { branches, rows: cats.map(c => by.get(c)) };
  }

  const Y = 'FFFDCB3C', K = 'FF1D1D1D', LINE = 'FFD9DFE1', INPUT = 'FFFFF6D5', SOFT = 'FFF4F6F7', AMBER = 'FFFFEDD5', BLUE = 'FF1B2A9B';
  const fill = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
  const thin = { style: 'thin', color: { argb: LINE } };
  const box = { top: thin, left: thin, bottom: thin, right: thin };
  const AED = '#,##0.00;[Red]-#,##0.00', QTY = '#,##0.###', PRICE = '#,##0.00##';
  const col = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = (i - m - 1) / 26; } return s; };

  function title(ws, r, span, text, sub) {
    ws.mergeCells(r, 1, r, span);
    const c = ws.getCell(r, 1); c.value = text;
    c.font = { bold: true, size: 15, color: { argb: Y } }; c.fill = fill(K); c.alignment = { vertical: 'middle', indent: 1 };
    ws.getRow(r).height = 28;
    if (sub) { ws.mergeCells(r + 1, 1, r + 1, span); const s = ws.getCell(r + 1, 1); s.value = sub; s.font = { italic: true, size: 9, color: { argb: 'FF6B7280' } }; s.alignment = { wrapText: true, vertical: 'top' }; ws.getRow(r + 1).height = 30; }
  }
  function header(ws, r, names) {
    const row = ws.getRow(r);
    names.forEach((h, i) => { const c = row.getCell(i + 1); c.value = h; c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 9 }; c.fill = fill(K); c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.border = box; });
    row.height = 32;
  }
  function band(ws, r, span, text) {
    ws.mergeCells(r, 1, r, span);
    const b = ws.getCell(r, 1); b.value = text; b.font = { bold: true, color: { argb: Y } }; b.fill = fill('FF2B2B2B'); b.alignment = { indent: 1 };
  }

  function build(ExcelJS, v) {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'FoodHive dashboard'; wb.created = new Date();
    wb.calcProperties = { fullCalcOnLoad: true };
    const S = v.summary;
    const labels = v.labels || {};

    // ---- Item Purchase Master ----
    const ws = wb.addWorksheet('Item Purchase Master', { properties: { tabColor: { argb: Y } } });
    const t = masterTable(v);
    const N = MASTER_COLS.length;
    ws.columns = MASTER_COLS.map(([, w]) => ({ width: w }));
    title(ws, 1, N, `FoodHive · Inventory Valuation · item master · ${v.today}`,
      `Built by the dashboard from every Zoho bill line and typed purchase (both kitchens): ${S.items} items, ${S.verified} with a pack size read from the bills, ${S.review} to review (amber). Prices ex-VAT: last price paid per purchase pack; cost per count unit = price per pack ÷ qty per pack. Correct Count unit / Qty per pack / Purchase pack in the yellow cells and upload this file on Procurement & Sales → Inventory → ⤒ Item master.`);
    const HEAD = 4;
    header(ws, HEAD, t[0]);
    const C = name => MASTER_COLS.findIndex(c => c[0] === name);
    const cQty = C('Qty per pack'), cPack = C('Unit price per pack'), cCount = C('Unit price per count unit');
    // No band rows here: this sheet uploads back as the item master, so every
    // row under the header must be an item (rows are in category order).
    let r = HEAD + 1, lastCat = null;
    t.slice(1).forEach((vals, i) => {
      const src = v.rows[i];
      const newCat = src.cat !== lastCat; lastCat = src.cat;
      const row = ws.getRow(r);
      row.values = vals;
      row.getCell(cCount + 1).value = { formula: `IF(AND(N(${col(cQty)}${r})>0,N(${col(cPack)}${r})>0),${col(cPack)}${r}/${col(cQty)}${r},"")`, result: vals[cCount] == null ? '' : vals[cCount] };
      row.eachCell({ includeEmpty: true }, (c, k) => { if (k > N) return; c.border = box; c.font = { size: 9 }; if (src.review) c.fill = fill(AMBER); else if (i % 2) c.fill = fill(SOFT); });
      ['Count unit', 'Qty per pack', 'Purchase pack'].forEach(h => { const c = row.getCell(C(h) + 1); c.fill = fill(INPUT); c.font = { size: 9, bold: true, color: { argb: BLUE } }; });
      [cPack, cCount, C('Weighted avg pack price'), C('Spend ex-VAT')].forEach(k => { row.getCell(k + 1).numFmt = k === cCount ? PRICE : AED; });
      [cQty, C('Packs bought')].forEach(k => { row.getCell(k + 1).numFmt = QTY; });
      row.getCell(C('Flags') + 1).alignment = { wrapText: false };
      if (newCat && i) row.eachCell({ includeEmpty: true }, (c, k) => { if (k <= N) c.border = Object.assign({}, box, { top: { style: 'medium', color: { argb: K } } }); });
      row.getCell(C('Category') + 1).font = { size: 9, bold: newCat };
      const hc = row.getCell(C('Qty per pack') + 1);
      if (src.packHow) hc.note = `Pack: ${src.packHow}${src.overrides && src.overrides.length ? ` · corrected by the team: ${src.overrides.join(', ')}` : ''}`;
      r++;
    });
    const lastRow = r - 1;
    ws.views = [{ state: 'frozen', xSplit: 1, ySplit: HEAD, showGridLines: false }];
    ws.autoFilter = { from: { row: HEAD, column: 1 }, to: { row: Math.max(lastRow, HEAD + 1), column: N } };
    ws.pageSetup = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: `${HEAD}:${HEAD}` };
    ws.headerFooter = { oddFooter: `&L&8FoodHive · Inventory Valuation · ${v.today}&R&8Page &P of &N` };

    // ---- Stock Valuation ----
    const sv = wb.addWorksheet('Stock Valuation', { properties: { tabColor: { argb: BLUE } } });
    const SC = [['Branch', 12], ['Count month', 10], ['SKU', 10], ['Item (as counted)', 40], ['Matched item', 34], ['Category', 18], ['Count unit', 9], ['Qty', 10], ['Cost per unit (AED)', 12], ['Value (AED)', 13], ['Priced from', 14]];
    sv.columns = SC.map(([, w]) => ({ width: w }));
    const branches = Object.keys(v.stockValue || {}).sort();
    title(sv, 1, SC.length, 'Stock valuation · latest saved count per branch',
      branches.length ? `Each branch's latest count saved on the dashboard, valued at the last price paid up to its count date (the same figures as Closing Stock on Procurement & Sales). ${branches.map(b => `${b}: ${labels[b] || ''}`).join(' · ')}` : 'No inventory count is saved yet: upload a count on the Inventory tab.');
    header(sv, 4, SC.map(c => c[0]));
    r = 5;
    const totals = [];
    branches.forEach(b => {
      band(sv, r, SC.length, `${b}  ·  ${labels[b] || ''}`); r++;
      const lines = (v.stock || []).filter(l => l.branch === b).sort((a, c) => String(a.cat).localeCompare(String(c.cat)) || a.item.localeCompare(c.item));
      const cats = [...new Set(lines.map(l => l.cat))];
      const subs = [];
      cats.forEach(cat => {
        const from = r;
        lines.filter(l => l.cat === cat).forEach((l, i) => {
          const row = sv.getRow(r);
          row.values = [b, monLabel(l.month), l.sku || null, l.item, l.matched || null, cat, l.uom || null, l.qty, l.cost, null, l.basis === 'last' ? 'last price paid' : l.basis === 'master' ? 'valuation (per pack)' : l.basis === 'approved' ? 'approved price list' : l.basis === 'sheet' ? 'sheet unit cost' : 'not priced'];
          row.getCell(10).value = l.cost != null ? { formula: `H${r}*I${r}`, result: l.value || 0 } : null;
          row.eachCell({ includeEmpty: true }, (c, k) => { if (k > SC.length) return; c.border = box; c.font = { size: 9 }; if (i % 2) c.fill = fill(SOFT); });
          row.getCell(8).numFmt = QTY; row.getCell(9).numFmt = PRICE; row.getCell(10).numFmt = AED;
          r++;
        });
        const s = sv.getRow(r);
        s.getCell(4).value = `Subtotal · ${cat}`;
        s.getCell(10).value = { formula: `SUBTOTAL(9,J${from}:J${r - 1})` };
        for (let k = 1; k <= SC.length; k++) { const x = s.getCell(k); x.font = { bold: true, size: 9 }; x.fill = fill('FFFFF1C2'); }
        s.getCell(10).numFmt = AED;
        subs.push(r); r++;
      });
      const g = sv.getRow(r);
      g.getCell(4).value = `TOTAL · ${b}`;
      g.getCell(10).value = { formula: subs.length ? subs.map(x => `J${x}`).join('+') : '0', result: v.stockValue[b] || 0 };
      for (let k = 1; k <= SC.length; k++) { const x = g.getCell(k); x.font = { bold: true }; x.fill = fill(Y); }
      g.getCell(10).numFmt = AED;
      totals.push(r); r += 2;
    });
    if (totals.length) {
      const g = sv.getRow(r);
      g.getCell(4).value = 'TOTAL STOCK · all branches';
      g.getCell(10).value = { formula: totals.map(x => `J${x}`).join('+'), result: S.stockTotal };
      for (let k = 1; k <= SC.length; k++) { const x = g.getCell(k); x.font = { bold: true, color: { argb: Y } }; x.fill = fill(K); }
      g.getCell(10).numFmt = AED;
    }
    sv.views = [{ state: 'frozen', ySplit: 4, showGridLines: false }];

    // ---- Summary ----
    const sm = wb.addWorksheet('Summary');
    const sum = summary(v);
    const HC = ['Category', 'Code', 'Items', 'Pack verified', 'To review', 'Spend ex-VAT (all time)'].concat(sum.branches.map(b => `Stock · ${b}`), sum.branches.length ? ['Stock · total', 'Share of stock'] : []);
    sm.columns = HC.map((h, i) => ({ width: i === 0 ? 24 : 14 }));
    title(sm, 1, HC.length, 'Inventory Valuation · summary', `${S.items} items · ${S.verified} pack verified · ${S.review} to review · ${S.aboveApproved} last bought above the approved price · stock at the latest counts AED ${S.stockTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
    header(sm, 4, HC);
    r = 5;
    const sFrom = r;
    sum.rows.forEach(c => {
      const st = sum.branches.map(b => c.stock[b] || 0);
      const row = sm.getRow(r);
      const code = (v.rows.find(x => x.cat === c.cat) || {}).code || '';
      row.values = [c.cat, code, c.items, c.verified, c.review, Math.round(c.spend * 100) / 100].concat(st, sum.branches.length ? [{ formula: sum.branches.map((_, i) => `${col(6 + i)}${r}`).join('+'), result: st.reduce((a, x) => a + x, 0) }, null] : []);
      row.eachCell({ includeEmpty: true }, (x, k) => { if (k > HC.length) return; x.border = box; x.font = { size: 10 }; if (k >= 6) x.numFmt = AED; });
      r++;
    });
    const sTo = r - 1;
    const tr = sm.getRow(r);
    tr.getCell(1).value = 'TOTAL';
    for (let k = 3; k <= HC.length - (sum.branches.length ? 1 : 0); k++) tr.getCell(k).value = { formula: `SUM(${col(k - 1)}${sFrom}:${col(k - 1)}${sTo})` };
    for (let k = 1; k <= HC.length; k++) { const x = tr.getCell(k); x.font = { bold: true }; x.fill = fill(Y); if (k >= 6) x.numFmt = AED; }
    if (sum.branches.length) {
      const totCol = col(HC.length - 2), shCol = HC.length;
      for (let x = sFrom; x <= sTo; x++) { const c = sm.getRow(x).getCell(shCol); c.value = { formula: `IF(${totCol}${r}=0,"",${totCol}${x}/${totCol}${r})` }; c.numFmt = '0.0%'; c.border = box; }
    }
    sm.views = [{ state: 'frozen', ySplit: 4, showGridLines: false }];

    // ---- Needs Review ----
    const nr = wb.addWorksheet('Needs Review', { properties: { tabColor: { argb: 'FFF59E0B' } } });
    const RC = [['SKU', 10], ['Item (as purchased)', 44], ['Category', 18], ['Purchase UOM', 10], ['Purchase pack', 14], ['Last price per pack (AED)', 12], ['Last bought', 11], ['Supplier', 26], ['Why', 70]];
    nr.columns = RC.map(([, w]) => ({ width: w }));
    title(nr, 1, RC.length, `To review · ${S.review} items`, 'The pack size could not be read from the bills (or two bills disagree, or the price per kg / litre looks wrong). Until corrected they are counted and valued per purchase pack. Fix them on the Item Purchase Master sheet (yellow cells) and upload the file back.');
    header(nr, 4, RC.map(c => c[0]));
    r = 5;
    v.rows.filter(x => x.review).forEach((x, i) => {
      const row = nr.getRow(r);
      row.values = [x.sku, x.item, x.cat, x.purchaseUom || null, x.purchasePack || null, n2(x.pricePerPack), x.lastPurchase || null, x.supplier || null, x.flags || ''];
      row.eachCell({ includeEmpty: true }, (c, k) => { if (k > RC.length) return; c.border = box; c.font = { size: 9 }; if (i % 2) c.fill = fill(SOFT); });
      row.getCell(6).numFmt = AED;
      r++;
    });
    nr.views = [{ state: 'frozen', ySplit: 4, showGridLines: false }];
    nr.autoFilter = { from: { row: 4, column: 1 }, to: { row: Math.max(r - 1, 5), column: RC.length } };

    // ---- Instructions ----
    const ins = wb.addWorksheet('Instructions');
    ins.columns = [{ width: 110 }];
    title(ins, 1, 1, 'How this Inventory Valuation works');
    [
      'Where the figures come from: every Zoho bill line and typed purchase on the dashboard, both kitchens. One row per item as purchased (spellings and pack sizes in the name are matched, as on Items Bought).',
      'Count unit: KG, LTR or PCS when the pack size is written on the bills ("6/1 KGS", "360 pcs", bought by the kg). Otherwise the purchase unit itself (BOX, PACK, PCS), one per pack, marked for review.',
      'Qty per pack: how many count units one purchase pack holds. Cost per count unit = last price paid per pack ÷ qty per pack (ex-VAT). The weighted average (spend ÷ packs bought) is shown for reference only.',
      'SKU: kept when the team already gave one (an uploaded master or a saved count); otherwise <category code>-<number>, numbered by first purchase so an item keeps its number when new items arrive.',
      'Correcting: change Count unit, Qty per pack or Purchase pack in the yellow cells of the Item Purchase Master sheet, then upload this file on Procurement & Sales → Inventory → ⤒ Item master. Your values win over the dashboard\'s from then on; new items keep being added automatically.',
      'How it is used: the month-end count sheet (⤓ Inventory sheet) takes SKU, count unit, pack and cost per count unit from here, and an uploaded count is valued at these costs when it is counted in kg, litres or pieces.',
      'Stock Valuation: each branch\'s latest saved count at the last price paid up to its count date; the totals equal Closing Stock on Procurement & Sales.',
      'Prices exclude VAT. The file holds supplier prices: keep it inside the team.'
    ].forEach((tx, i) => { const c = ins.getCell(3 + i, 1); c.value = `${i + 1}. ${tx}`; c.alignment = { wrapText: true, vertical: 'top' }; c.font = { size: 10 }; ins.getRow(3 + i).height = 42; });

    return wb;
  }

  return { MASTER_COLS, masterTable, summary, build };
});
