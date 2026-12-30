/* FoodHive branch inventory count sheet (FHInvSheet), built on the Inventory
   tab of Procurement & Sales (public/app.js feInvSheet).
     model({ items, counts, branch, month, today }) -> header facts, category sections, rows (pure; tested in node)
     build(ExcelJS, model)                           -> ExcelJS workbook: Count Sheet, Blind Count, Variance, New Items, Summary, Instructions
   items: FHEntries.itemCatalog(...).items over BOTH kitchens' purchases (the user
   chose one item list for both branches). counts: { [branch]: rows of that
   branch's latest saved count before the month } (FE.inv). The title row
   names the branch and month, so an upload reads them back (parseInventory).
   Prices are ex-VAT: the last price paid in the item's main purchase unit up
   to month end. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./finance-entries.js'));
  else root.FHInvSheet = factory(root.FHEntries);
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';
  const CAT_ORDER = ['Meat & Poultry', 'Seafood', 'Dairy', 'Vegetables & Fruit', 'Dry Goods', 'Beverages', 'Other Food', 'Packaging', 'Cleaning & Disposables'];
  const STALE_MONTHS = 6;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthLabel = m => `${MON[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
  const monthEnd = m => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
  const addMonths = (m, n) => { const [y, mo] = m.split('-').map(Number); const d = new Date(Date.UTC(y, mo - 1 + n, 1)); return d.toISOString().slice(0, 7); };
  const r3 = n => Math.round(n * 1000) / 1000;

  // Pack text, UOM/pack and name indexes are shared with the Inventory Valuation (FHEntries).
  const packText = E.invPackText;
  // Pack strings seen for an item: its own name and the names it was bought under.
  const packTextsOf = it => {
    const seen = new Set(), out = [];
    const add = s => { if (s && !seen.has(s)) { seen.add(s); out.push(s); } };
    add(it.name); add(E.packOf(it.name));
    (it.history || []).slice(0, 6).forEach(h => { add(h.item); add(E.packOf(h.item)); });
    return out;
  };
  const GENERIC = /^(unit|units|nos|no|each|ea|)$/i;
  // Unit spellings that mean the same thing ("ctn" = "carton", "pcs" = "piece").
  const UNIT_ALIAS = { ctn: 'carton', cs: 'case', pkt: 'pack', packet: 'pack', pc: 'pc', piece: 'pc', nos: 'pc', no: 'pc', ea: 'pc', each: 'pc', unit: 'pc', ltr: 'l', litre: 'l', liter: 'l', lt: 'l', kgs: 'kg', kilo: 'kg', gm: 'g', gms: 'g', gram: 'g', btl: 'bottle', bx: 'box' };
  const same = a => { const k = String(a || '').toLowerCase().replace(/[^a-z]/g, '').replace(/s$/, ''); return UNIT_ALIAS[k] || k; };
  const uomPack = E.invUomPack;
  const indexOf = E.invNameIndex;

  function model({ items, counts, branch, month, today, poLines, priceList, master }) {
    const poIx = indexOf((poLines || []).filter(l => l.unit && l.rate > 0).map(l => ({ item: l.item, unit: l.unit, lowest: l.rate })));
    const listIx = indexOf(priceList);
    const masterIx = master && master.length ? E.inventoryMasterIndex(master) : null;
    const end = monthEnd(month), start = month + '-01', since = addMonths(month, -STALE_MONTHS) + '-01';
    const prevOwn = (counts && counts[branch]) || [];
    const prevAll = Object.values(counts || {}).flat();
    // Earlier count rows sit on the purchase they were matched to (else their own name).
    const ownBy = new Map(prevOwn.map(r => [E.itemKey(r.matched || r.item), r]));
    const skuBy = new Map();
    prevAll.forEach(r => { if (r.sku) { skuBy.set(E.itemKey(r.matched || r.item), r.sku); skuBy.set(E.itemKey(r.item), r.sku); } });
    // UOM, pack and unit cost the team typed on a dashboard sheet last time (own branch first).
    const teamBy = new Map();
    prevAll.concat(prevOwn).forEach(r => { if (r.basis === 'sheet' && r.price > 0 && (r.uom || r.pack)) teamBy.set(E.itemKey(r.matched || r.item), r); });
    const used = new Set();
    const rows = [];
    (items || []).forEach(it => {
      const hist = (it.history || []).filter(h => h.date <= end);   // newest first
      if (!hist.length || hist[0].date < since) return;             // not bought in the last 6 months
      const u = it.mainUnit;
      const last = hist.find(h => h.unit === u) || null;
      const [unit] = String(u || 'unit').split(' · ');
      const up = uomPack(it, last, poIx, listIx);
      const team = teamBy.get(it.key);
      let teamCost = null;
      if (team && team.uom && !GENERIC.test(team.uom) && (GENERIC.test(up.uom) || same(team.uom) === same(up.uom))) {
        if (same(team.uom) !== same(up.uom)) { up.uom = String(team.uom).toLowerCase(); up.from.uom = 'count'; }
        teamCost = team.price;
      }
      if (team && team.pack && (!up.pack || up.from.pack === 'list')) { up.pack = team.pack; up.from.pack = 'count'; }
      // Inventory Valuation master: default SKU, category, count unit, pack and cost.
      // Verified against the pack written in the item/bill names; container capacities
      // are never adopted as pack totals. Team overrides (above) win where present.
      const masterRow = masterIx ? E.inventoryMasterFor(it.name, masterIx) : null;
      const packInfo = masterRow ? E.inventoryMasterPack(masterRow, packTextsOf(it)) : null;
      let sku = skuBy.get(it.key) || '', remarks = '', msrc = '';
      let cat = E.invCategory('', it.category, it.name);
      let uom = up.uom, pack = up.pack, from = up.from;
      let p = ownBy.get(it.key);
      let cost = p && p.basis === 'sheet' ? p.price : teamCost != null ? teamCost : last ? last.price : null;
      let conv = 1; // count units per purchase unit (mainUnit)
      if (masterRow) {
        msrc = `master ${masterRow.sku || ''}`.trim();
        if (masterRow.sku) sku = masterRow.sku;
        const mcat = masterRow.cat || masterRow.sub;
        if (mcat) cat = E.invCategory(mcat, null, it.name);
        const mu = packInfo ? packInfo.countUnit : (masterRow.countUnit || '');
        const mpack = packInfo ? (packInfo.qtyPerPack != null ? String(packInfo.qtyPerPack) + ' ' + packInfo.countUnit : masterRow.purchasePack) : masterRow.purchasePack;
        const mcost = packInfo ? packInfo.cost : (masterRow.pricePerCount > 0 ? masterRow.pricePerCount : null);
        const teamOverrode = team && ((team.uom && !GENERIC.test(team.uom)) || team.pack);
        if (!teamOverrode || GENERIC.test(up.uom)) {
          if (mu) { uom = mu.toLowerCase(); from.uom = 'master'; }
          if (mpack) { pack = mpack; from.pack = 'master'; }
          if (mcost != null) cost = mcost;
        }
        if (packInfo && packInfo.note) remarks = (remarks ? remarks + '; ' : '') + packInfo.note;
        // Convert qty from the purchase unit to the count unit when bought in the
        // master's purchase pack unit and we know count units per pack.
        if (masterRow.purchaseUom && same(unit) === same(masterRow.purchaseUom) && same(unit) !== same(uom) && packInfo && packInfo.qtyPerPack > 0) conv = packInfo.qtyPerPack;
      }
      if (masterRow && msrc) remarks = (remarks ? remarks + '; ' : '') + `master ${masterRow.sku}${masterRow.skuStatus ? ' (' + masterRow.skuStatus + ')' : ''}`;
      const received = hist.filter(h => h.location === branch && h.date >= start && h.unit === u).reduce((a, h) => a + h.qty, 0);
      p = ownBy.get(it.key);
      // The earlier count is kept when its unit is the purchase unit, or the
      // count unit (valued through the master or price list: its priceUnit
      // is the count unit), else it would leave Opening blank and Usage red.
      // A count already in the count unit is never converted again.
      const inCountUnit = p && same(p.priceUnit) === same(uom);
      if (p && !(p.priceUnit === u || inCountUnit || (p.basis === 'sheet' && same(p.priceUnit) === same(unit)))) p = null;
      if (p) {
        used.add(E.itemKey(p.matched || p.item));
        const openingQty = p.basis === 'sheet' || inCountUnit ? p.qty : (p.qtyInUnit != null ? p.qtyInUnit : p.qty);
        const openConv = inCountUnit ? 1 : conv;
        cost = p.basis === 'sheet' ? p.price : cost;
        rows.push({
          sku: p.sku || sku, item: it.name, category: p.stockCategory || cat, uom: p.uom || uom, pack: p.pack || pack, from: p.basis === 'sheet' ? { uom: 'count', pack: 'count' } : from,
          cost: p.basis === 'sheet' ? p.price : cost,
          opening: r3(openingQty * openConv), received: received ? r3(received * conv) : null, lastBought: p.lastBought || '', supplier: p.supplier || '',
          remarks: p.remarks ? p.remarks + (remarks ? '; ' + remarks : '') : remarks,
          master: msrc, packNote: packInfo ? packInfo.note : ''
        });
        return;
      }
      rows.push({
        sku, item: it.name, category: cat, uom, pack, from,
        cost,
        opening: null, received: received ? r3(received * conv) : null, lastBought: last ? last.date : '', supplier: last ? last.supplier : '', remarks, master: msrc, packNote: packInfo ? packInfo.note : ''
      });
    });
    // Counted before but never bought on the dashboard (either branch): kept with their own unit and cost.
    const seen = new Set(rows.map(r => E.itemKey(r.item)));
    prevAll.forEach(r => {
      const k = E.itemKey(r.item);
      // Items matched to a purchase are already listed in their purchase unit.
      if (seen.has(k) || used.has(E.itemKey(r.matched || r.item)) || r.basis === 'last' || r.status === 'unit') return;
      seen.add(k);
      const own = prevOwn.find(x => E.itemKey(x.item) === k);
      rows.push({ sku: r.sku || '', item: r.item, category: r.stockCategory || E.invCategory(r.category, null, r.item), uom: r.uom || '', pack: '', cost: r.basis === 'sheet' ? r.price : null, opening: own ? own.qty : null, received: null, lastBought: '', supplier: '', notBought: true });
    });
    const sections = CAT_ORDER.map(cat => ({ category: cat, rows: rows.filter(r => r.category === cat).sort((a, b) => a.item.localeCompare(b.item)) }))
      .concat([{ category: 'Other', rows: rows.filter(r => !CAT_ORDER.includes(r.category) && r.category !== 'Non-food (booked to COGS)').sort((a, b) => a.item.localeCompare(b.item)) }])
      .filter(s => s.rows.length);
    return {
      branch, month, label: monthLabel(month), countDate: end, today: today || new Date().toISOString().slice(0, 10), daysInMonth: +end.slice(8, 10),
      title: `FoodHive · ${branch} · ${monthLabel(month)} Inventory Count`,
      sections, items: rows.length, priced: rows.filter(r => r.cost > 0).length,
      withUom: rows.filter(r => r.uom && !GENERIC.test(r.uom)).length, withPack: rows.filter(r => r.pack).length,
      fileName: `FoodHive-Inventory-${branch.replace(/\s+/g, '')}-${month}.xlsx`
    };
  }

  // ---------- workbook ----------
  const Y = 'FFFDCB3C', K = 'FF1D1D1D', LINE = 'FFD9DFE1', INPUT = 'FFFFF6D5', SOFT = 'FFF4F6F7', BLUE = 'FF1B2A9B', GREY = 'FF6B7280', RED = 'FFB91C1C';
  const fill = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
  const thin = { style: 'thin', color: { argb: LINE } };
  const box = { top: thin, left: thin, bottom: thin, right: thin };
  // key, header, width. Column letters come from this list (L), so the formulas,
  // the Summary ranges and the tests cannot drift apart. The upload finds
  // "Physical Count" by its header (FHEntries.parseInventory).
  const COLS = [
    ['n', '#', 5], ['sku', 'SKU', 11], ['item', 'Item Name', 44], ['cat', 'Category', 18], ['uom', 'UOM', 7], ['pack', 'Pack size', 11],
    ['cost', 'Unit cost (AED)', 11], ['open', 'Opening qty', 10], ['recv', 'Received qty', 10],
    ['store', 'Store qty', 10], ['line', 'Line qty', 10], ['recount', 'Recount qty', 10], ['count', 'Physical Count', 12], ['dmg', 'Damaged / expired qty', 11],
    ['closing', 'Closing value (AED)', 13], ['usage', 'Usage qty', 10], ['usageVal', 'Usage value (AED)', 13],
    ['change', 'Change vs last count (AED)', 13], ['check', 'Check', 32], ['remarks', 'Remarks', 28]
  ];
  const letter = i => String.fromCharCode(65 + i);
  const L = Object.fromEntries(COLS.map(([k], i) => [k, letter(i)]));
  const RANK = letter(COLS.length); // hidden: orders flagged rows for the Variance sheet
  const HEAD = 10; // header row of the Count Sheet (the upload scans the first 15 rows)
  const TOL = { pct: 0.5, aed: 100 }; // recount when the count moved more than both since the last count
  const VAR_ROWS = 25;
  const QTY = '#,##0.00;[Red]-#,##0.00', AED = '#,##0.00;[Red]-#,##0.00';
  const INPUTS = ['store', 'line', 'recount', 'dmg'];

  // Formulas of one item row. Physical Count = the recount when typed, else
  // store + line. There is no theoretical usage per item, so a recount is asked
  // for only when the count is above opening + received, or moved more than
  // the tolerance (% and AED, header cells) since the last count.
  function rowFormulas(r, tolRef, minRef) {
    const c = k => L[k] + r;
    return {
      count: `IF(${c('recount')}<>"",${c('recount')},IF(AND(${c('store')}="",${c('line')}=""),"",N(${c('store')})+N(${c('line')})))`,
      closing: `IF(${c('count')}="","",${c('count')}*${c('cost')})`,
      usage: `IF(${c('count')}="","",N(${c('open')})+N(${c('recv')})-${c('count')})`,
      usageVal: `IF(${c('usage')}="","",${c('usage')}*${c('cost')})`,
      change: `IF(OR(${c('count')}="",${c('open')}=""),"",(${c('count')}-${c('open')})*${c('cost')})`,
      check: `IF(${c('count')}="","",IF(${c('recount')}<>"","Recounted",IF(${c('usage')}<0,"Recount: more than opening + received",IF(AND(N(${c('open')})>0,ABS(${c('count')}-N(${c('open')}))>N(${c('open')})*${tolRef},ABS(N(${c('change')}))>${minRef}),"Recount: large change vs last count",""))))`,
      rank: `IF(${c('check')}="",0,MAX(ABS(N(${c('change')})),ABS(N(${c('usageVal')})))+ROW()/1000000)`
    };
  }

  function build(ExcelJS, m) {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'FoodHive dashboard'; wb.created = new Date();
    wb.calcProperties = { fullCalcOnLoad: true };
    const ws = wb.addWorksheet('Count Sheet', { properties: { tabColor: { argb: Y } } });
    ws.columns = COLS.map(([, , w]) => ({ width: w })).concat([{ width: 4, hidden: true }]);
    const last = COLS.length;
    const head = (cell, text, size) => { cell.value = text; cell.font = { bold: true, size, color: { argb: Y } }; cell.fill = fill(K); cell.alignment = { vertical: 'middle', indent: 1 }; };
    const colHead = (row, heads) => heads.forEach((h, i) => {
      const c = row.getCell(i + 1); c.value = h;
      c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 9 }; c.fill = fill(K);
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.border = box;
    });
    // Title and control block.
    ws.mergeCells(1, 1, 1, last);
    head(ws.getCell(1, 1), m.title, 16);
    ws.getRow(1).height = 30;
    ws.mergeCells(2, 1, 2, last);
    ws.getCell(2, 1).value = 'Month-end stock count · count in the UOM shown · prices ex-VAT · type only in the yellow cells';
    ws.getCell(2, 1).font = { italic: true, size: 9, color: { argb: GREY } };
    // Four label / value groups across the sheet: [label from, label to, value from, value to].
    const GROUPS = [[2, 2, 3, 3], [4, 4, 5, 7], [8, 9, 10, 12], [13, 14, 15, 17]];
    const field = (r, g, label, value, input) => {
      const [l1, l2, v1, v2] = GROUPS[g];
      if (l2 > l1) ws.mergeCells(r, l1, r, l2);
      const l = ws.getCell(r, l1); l.value = label; l.font = { bold: true, size: 9, color: { argb: 'FF374151' } }; l.alignment = { vertical: 'middle', wrapText: true };
      if (v2 > v1) ws.mergeCells(r, v1, r, v2);
      const v = ws.getCell(r, v1); v.value = value == null ? null : value; v.border = box; v.alignment = { vertical: 'middle', horizontal: 'left' };
      if (input) { v.fill = fill(INPUT); v.protection = { locked: false }; }
      return v;
    };
    field(4, 0, 'Branch', m.branch, false).font = { bold: true };
    field(4, 1, 'Period', m.label, false).font = { bold: true };
    field(4, 2, 'Count date', new Date(m.countDate + 'T00:00:00Z'), true).numFmt = 'dd mmm yyyy';
    const closingCell = field(4, 3, 'Closing value', null, false);
    field(5, 0, 'Counted by', null, true);
    field(5, 1, 'Verified by', null, true);
    field(5, 2, 'Start / end time', null, true);
    const countedCell = field(5, 3, 'Items counted', null, false);
    field(6, 0, 'Signature', null, true);
    field(6, 1, 'Signature', null, true);
    field(6, 2, 'Deliveries held aside?', null, true).dataValidation = { type: 'list', allowBlank: true, formulae: ['"Yes,No,No deliveries"'] };
    const recountCell = field(6, 3, 'Rows to recount', null, false);
    // Cut-off: the last purchase that belongs in this count.
    field(7, 0, 'Last invoice in', null, true).note = 'Number of the last supplier invoice received before the count. Anything delivered after it is next month\'s stock.';
    field(7, 1, 'Last delivery date', null, true).numFmt = 'dd mmm yyyy';
    const tol = field(7, 2, 'Recount if changed over', TOL.pct, true); tol.numFmt = '0%';
    const min = field(7, 3, '…and by more than (AED)', TOL.aed, true); min.numFmt = '#,##0';
    const tolRef = `$${tol.address.replace(/(\d+)$/, '$$$1')}`, minRef = `$${min.address.replace(/(\d+)$/, '$$$1')}`;
    [4, 5, 6, 7].forEach(r => { ws.getRow(r).height = 22; });
    ws.mergeCells(8, 1, 8, last);
    ws.getCell(8, 1).value = `Prepared ${m.today} from the FoodHive dashboard: ${m.items} items (${m.priced} with a last price paid up to ${m.countDate}). Opening = last saved count; Received = bought for ${m.branch} in ${m.label}. UOM and pack: Zoho bills, then purchase orders, then the approved price list (grey italic; hover a cell for its source); ${m.withUom} rows have a UOM beyond "unit", ${m.withPack} a pack size.`;
    ws.getCell(8, 1).font = { size: 8, color: { argb: GREY } };
    const hr = ws.getRow(HEAD);
    colHead(hr, COLS.map(c => c[1]));
    hr.height = 32;
    hr.getCell(L.count).note = 'Total counted: the recount when one is typed, else Store + Line. Do not type here.';
    hr.getCell(L.dmg).note = 'Expired, damaged or returned stock found. Recorded only: it is not part of closing stock.';
    hr.getCell(L.check).note = 'Recount when the count is above opening + received, or moved more than the tolerance in the header since the last count.';
    // Item rows by category, with a band and a subtotal per category.
    let r = HEAD + 1, n = 0;
    const firstData = r;
    const numbered = []; // [n, item, section] for the Blind Count sheet
    m.sections.forEach(sec => {
      ws.mergeCells(r, 1, r, last);
      const b = ws.getCell(r, 1); b.value = `${sec.category}  ·  ${sec.rows.length} item${sec.rows.length === 1 ? '' : 's'}`;
      b.font = { bold: true, color: { argb: Y } }; b.fill = fill('FF2B2B2B'); b.alignment = { indent: 1 };
      r++;
      const from = r;
      sec.rows.forEach((it, i) => {
        n++;
        numbered.push([n, it, sec.category]);
        const row = ws.getRow(r);
        const f = rowFormulas(r, tolRef, minRef);
        const set = (k, v) => { row.getCell(L[k]).value = v; };
        set('n', n); set('sku', it.sku || null); set('item', it.item); set('cat', it.category); set('uom', it.uom || null); set('pack', it.pack || null);
        set('cost', it.cost == null ? null : it.cost); set('open', it.opening); set('recv', it.received);
        ['count', 'closing', 'usage', 'usageVal', 'change', 'check'].forEach(k => set(k, { formula: f[k] }));
        set('remarks', it.notBought ? 'Not bought on the dashboard: check unit cost' : null);
        row.getCell(RANK).value = { formula: f.rank };
        for (let c = 1; c <= last; c++) { const x = row.getCell(c); x.border = box; x.font = { size: 9 }; if (i % 2) x.fill = fill(SOFT); }
        ['cost', 'closing', 'usageVal', 'change'].forEach(k => { row.getCell(L[k]).numFmt = AED; });
        ['open', 'recv', 'store', 'line', 'recount', 'count', 'dmg', 'usage'].forEach(k => { row.getCell(L[k]).numFmt = QTY; });
        INPUTS.forEach(k => {
          const c = row.getCell(L[k]);
          c.fill = fill(INPUT); c.font = { size: 10, bold: true, color: { argb: BLUE } }; c.protection = { locked: false };
          c.dataValidation = { type: 'decimal', operator: 'greaterThanOrEqual', formulae: [0], allowBlank: true, showErrorMessage: true, errorTitle: 'Count', error: 'Enter a quantity (0 or more), in the UOM shown.' };
        });
        row.getCell(L.count).font = { size: 10, bold: true };
        row.getCell(L.cost).protection = { locked: false };
        row.getCell(L.cost).dataValidation = { type: 'decimal', operator: 'greaterThanOrEqual', formulae: [0], allowBlank: true, showErrorMessage: true, errorTitle: 'Unit cost', error: 'Unit cost must be 0 or more (AED per UOM, ex-VAT).' };
        row.getCell(L.remarks).protection = { locked: false };
        ['uom', 'pack'].forEach(k => { const c = row.getCell(L[k]); c.protection = { locked: false }; if (!c.value) c.fill = fill('FFFFFBEA'); });
        row.getCell(L.n).alignment = { horizontal: 'center' };
        const fr = it.from || {}, U = row.getCell(L.uom), P = row.getCell(L.pack);
        if (fr.uom === 'po') U.note = `UOM from purchase order line "${fr.poItem}" (the Zoho bill had no unit)`;
        if (fr.pack === 'po') P.note = `Pack size from purchase order line "${fr.poItem}"`;
        if (fr.pack === 'list') { P.note = `Pack size from the approved price list: ${fr.listItem}${fr.listCode ? ' (' + fr.listCode + ')' : ''}. Check it on the shelf.`; P.font = { size: 9, italic: true, color: { argb: GREY } }; }
        if (fr.pack === 'name') P.note = 'Pack size from the item name';
        if (fr.uom === 'count') U.note = 'UOM typed by the team on an earlier count sheet';
        if (fr.pack === 'count') P.note = 'Pack size typed by the team on an earlier count sheet';
        r++;
      });
      const to = r - 1;
      const s = ws.getRow(r);
      s.getCell(L.item).value = `Subtotal · ${sec.category}`;
      for (let c = 1; c <= last; c++) { const x = s.getCell(c); x.font = { bold: true, size: 9 }; x.fill = fill('FFFFF1C2'); x.border = { top: { style: 'thin', color: { argb: K } }, bottom: thin }; }
      ['closing', 'usageVal'].forEach(k => { s.getCell(L[k]).value = { formula: `SUBTOTAL(9,${L[k]}${from}:${L[k]}${to})` }; s.getCell(L[k]).numFmt = AED; });
      r += 2;
    });
    const lastData = r - 2;
    const col = k => `${L[k]}${firstData}:${L[k]}${lastData}`;
    // Grand total.
    const g = ws.getRow(r);
    g.getCell(L.item).value = 'TOTAL STOCK';
    for (let c = 1; c <= last; c++) { const x = g.getCell(c); x.font = { bold: true, color: { argb: K } }; x.fill = fill(Y); x.border = { top: { style: 'medium', color: { argb: K } }, bottom: { style: 'medium', color: { argb: K } } }; }
    ['closing', 'usageVal'].forEach(k => { g.getCell(L[k]).value = { formula: `SUBTOTAL(9,${col(k)})` }; g.getCell(L[k]).numFmt = AED; });
    closingCell.value = { formula: `${L.closing}${r}` }; closingCell.numFmt = '"AED "#,##0.00'; closingCell.font = { bold: true };
    countedCell.value = { formula: `COUNT(${col('count')})&" of ${m.items}"` }; countedCell.font = { bold: true };
    recountCell.value = { formula: `COUNTIF(${col('check')},"Recount:*")` }; recountCell.font = { bold: true, color: { argb: RED } };
    const bad = { fill: fill('FFFDE2E2'), font: { color: { argb: RED }, bold: true } };
    ws.addConditionalFormatting({ ref: col('usage'), rules: [{ type: 'cellIs', operator: 'lessThan', formulae: [0], style: bad }] });
    ws.addConditionalFormatting({ ref: col('check'), rules: [
      { type: 'expression', formulae: [`LEFT($${L.check}${firstData},8)="Recount:"`], style: bad },
      { type: 'expression', formulae: [`$${L.check}${firstData}="Recounted"`], style: { font: { color: { argb: GREY }, italic: true } } }
    ] });
    ws.views = [{ state: 'frozen', xSplit: 3, ySplit: HEAD, topLeftCell: `D${HEAD + 1}`, showGridLines: false }];
    ws.autoFilter = { from: { row: HEAD, column: 1 }, to: { row: lastData, column: last } };
    ws.pageSetup = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: `${HEAD}:${HEAD}`, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.3, footer: 0.3 }, horizontalCentered: true };
    ws.headerFooter = { oddFooter: `&L&8FoodHive · ${m.branch} · ${m.label} inventory count&R&8Page &P of &N`, oddHeader: '' };
    ws.protect('', { selectLockedCells: true, selectUnlockedCells: true, formatColumns: true, formatRows: true, autoFilter: true, sort: false, insertRows: false, deleteRows: false });

    // ---------- Blind Count: printed for the people counting (no opening, received or values) ----------
    const bc = wb.addWorksheet('Blind Count', { properties: { tabColor: { argb: K } } });
    const BC = [['#', 5], ['Item Name', 46], ['UOM', 8], ['Pack size', 13], ['Store', 11], ['Kitchen line', 11], ['Damaged / expired', 11], ['Remarks', 22]];
    bc.columns = BC.map(([, w]) => ({ width: w }));
    bc.mergeCells(1, 1, 1, BC.length);
    head(bc.getCell(1, 1), `${m.title} · Blind count`, 13); bc.getRow(1).height = 24;
    bc.mergeCells(2, 1, 2, BC.length);
    bc.getCell(2, 1).value = 'Write what is on the shelf, in the UOM shown. Open packs as decimals (half a 1 kg bag = 0.5). Row numbers match the Count Sheet.';
    bc.getCell(2, 1).font = { italic: true, size: 9, color: { argb: GREY } };
    colHead(bc.getRow(4), BC.map(c => c[0]));
    let br = 5, bcat = '';
    numbered.forEach(([num, it, cat]) => {
      if (cat !== bcat) {
        bcat = cat;
        bc.mergeCells(br, 1, br, BC.length);
        const b = bc.getCell(br, 1); b.value = cat; b.font = { bold: true, size: 10 }; b.fill = fill(SOFT); b.border = box;
        br++;
      }
      const row = bc.getRow(br);
      row.values = [num, it.item, it.uom || null, it.pack || null];
      for (let c = 1; c <= BC.length; c++) { const x = row.getCell(c); x.border = { top: thin, left: thin, right: thin, bottom: { style: 'thin', color: { argb: 'FF9CA3AF' } } }; x.font = { size: 9 }; x.alignment = { vertical: 'middle' }; }
      row.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
      row.height = 19;
      br++;
    });
    bc.views = [{ state: 'frozen', ySplit: 4, showGridLines: false }];
    bc.pageSetup = { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '4:4', margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.7, header: 0.3, footer: 0.3 } };
    bc.headerFooter = { oddFooter: `&L&8${m.branch} · ${m.label} · Counted by: ______________  Signature: ______________&R&8Page &P of &N`, oddHeader: '' };

    // ---------- Variance: the flagged rows with the largest change, for the manager ----------
    const CS = `'Count Sheet'!`;
    const rng = k => `${CS}$${L[k]}$${firstData}:$${L[k]}$${lastData}`;
    const rank = `${CS}$${RANK}$${firstData}:$${RANK}$${lastData}`;
    const vs = wb.addWorksheet('Variance', { properties: { tabColor: { argb: RED } } });
    const VS = [['Rank', 6, null], ['#', 6, 'n'], ['Item Name', 44, 'item'], ['UOM', 8, 'uom'], ['Last counted', 12, 'open'], ['Received', 11, 'recv'], ['Counted now', 12, 'count'], ['Change (AED)', 13, 'change'], ['Usage qty', 11, 'usage'], ['Reason', 34, 'check'], ['Explanation / action', 40, null]];
    vs.columns = VS.map(([, w]) => ({ width: w }));
    vs.mergeCells(1, 1, 1, VS.length);
    head(vs.getCell(1, 1), `${m.title} · Rows to recount and explain`, 13); vs.getRow(1).height = 24;
    vs.mergeCells(2, 1, 2, VS.length);
    vs.getCell(2, 1).value = `Fills in as counts are typed: the ${VAR_ROWS} flagged rows with the largest change in value. Recount each, type the recount on the Count Sheet, and write what explains the rest.`;
    vs.getCell(2, 1).font = { italic: true, size: 9, color: { argb: GREY } };
    colHead(vs.getRow(4), VS.map(c => c[0]));
    for (let k = 1; k <= VAR_ROWS; k++) {
      const row = vs.getRow(4 + k);
      VS.forEach(([, , key], i) => {
        const c = row.getCell(i + 1); c.border = box; c.font = { size: 9 };
        if (i === 0) c.value = k;
        else if (key) c.value = { formula: `IFERROR(IF(LARGE(${rank},${k})=0,"",INDEX(${rng(key)},MATCH(LARGE(${rank},${k}),${rank},0))),"")` };
        else { c.fill = fill(INPUT); c.alignment = { wrapText: true }; }
        if (['open', 'recv', 'count', 'usage'].includes(key)) c.numFmt = QTY;
        if (key === 'change') c.numFmt = AED;
      });
    }
    vs.views = [{ state: 'frozen', ySplit: 4, showGridLines: false }];
    vs.pageSetup = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };

    // ---------- New Items ----------
    const ni = wb.addWorksheet('New Items', { properties: { tabColor: { argb: 'FF16A34A' } } });
    const NI = [['Item Name', 40], ['Category', 20], ['UOM', 8], ['Pack size', 12], ['Unit cost (AED)', 13], ['Physical Count', 13], ['Closing value (AED)', 14], ['Remarks', 30]];
    ni.columns = NI.map(([, w]) => ({ width: w }));
    ni.mergeCells(1, 1, 1, NI.length);
    head(ni.getCell(1, 1), `${m.title} · items found that are not on the Count Sheet`, 13); ni.getRow(1).height = 24;
    ni.mergeCells(2, 1, 2, NI.length);
    ni.getCell(2, 1).value = 'Add one row per item: name, category, UOM, unit cost (AED per UOM, ex-VAT) and the quantity counted.';
    ni.getCell(2, 1).font = { italic: true, size: 9, color: { argb: GREY } };
    colHead(ni.getRow(4), NI.map(c => c[0]));
    for (let i = 5; i < 45; i++) {
      const row = ni.getRow(i);
      for (let c = 1; c <= NI.length; c++) { const x = row.getCell(c); x.border = box; x.font = { size: 9 }; }
      row.getCell(6).fill = fill(INPUT); row.getCell(5).numFmt = AED; row.getCell(6).numFmt = QTY;
      row.getCell(7).value = { formula: `IF(OR(E${i}="",F${i}=""),"",E${i}*F${i})` }; row.getCell(7).numFmt = AED;
      row.getCell(2).dataValidation = { type: 'list', allowBlank: true, formulae: ['"' + CAT_ORDER.join(',') + '"'] };
    }
    ni.views = [{ state: 'frozen', ySplit: 4 }];
    ni.pageSetup = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };

    // ---------- Summary ----------
    const sm = wb.addWorksheet('Summary', { properties: { tabColor: { argb: BLUE } } });
    const SM = [['Category', 34], ['Items listed', 11], ['Items counted', 11], ['Opening value (AED)', 15], ['Received value (AED)', 15], ['Closing value (AED)', 15], ['Usage value (AED)', 15], ['Share of closing', 11]];
    sm.columns = SM.map(([, w]) => ({ width: w }));
    sm.mergeCells(1, 1, 1, SM.length);
    head(sm.getCell(1, 1), `${m.title} · Summary`, 14); sm.getRow(1).height = 26;
    sm.mergeCells(2, 1, 2, SM.length);
    sm.getCell(2, 1).value = 'Updates as counts are typed on the Count Sheet. Values are ex-VAT at the unit cost on each row.';
    sm.getCell(2, 1).font = { italic: true, size: 9, color: { argb: GREY } };
    colHead(sm.getRow(4), SM.map(c => c[0]));
    sm.getRow(4).height = 30;
    let sr = 5;
    const firstSum = sr;
    m.sections.forEach(sec => {
      const row = sm.getRow(sr);
      const crit = `$A${sr}`;
      row.values = [sec.category,
        { formula: `COUNTIFS(${rng('cat')},${crit},${rng('item')},"<>")` },
        { formula: `COUNTIFS(${rng('cat')},${crit},${rng('count')},">=0")` },
        { formula: `SUMPRODUCT((${rng('cat')}=${crit})*${rng('open')}*${rng('cost')})` },
        { formula: `SUMPRODUCT((${rng('cat')}=${crit})*${rng('recv')}*${rng('cost')})` },
        { formula: `SUMIF(${rng('cat')},${crit},${rng('closing')})` },
        { formula: `SUMIF(${rng('cat')},${crit},${rng('usageVal')})` },
        null];
      row.eachCell({ includeEmpty: true }, (c, ci) => { if (ci <= SM.length) { c.border = box; c.font = { size: 10 }; } });
      [4, 5, 6, 7].forEach(c => { row.getCell(c).numFmt = AED; });
      sr++;
    });
    const lastSum = sr - 1;
    for (let i = firstSum; i <= lastSum; i++) { sm.getCell(i, 8).value = { formula: `IF($F$${lastSum + 1}=0,"",F${i}/$F$${lastSum + 1})` }; sm.getCell(i, 8).numFmt = '0.0%'; }
    const st = sm.getRow(sr);
    st.values = ['TOTAL', { formula: `SUM(B${firstSum}:B${lastSum})` }, { formula: `SUM(C${firstSum}:C${lastSum})` }, { formula: `SUM(D${firstSum}:D${lastSum})` }, { formula: `SUM(E${firstSum}:E${lastSum})` }, { formula: `SUM(F${firstSum}:F${lastSum})` }, { formula: `SUM(G${firstSum}:G${lastSum})` }, null];
    st.eachCell({ includeEmpty: true }, (c, ci) => { if (ci <= SM.length) { c.font = { bold: true }; c.fill = fill(Y); c.border = box; } });
    [4, 5, 6, 7].forEach(c => { st.getCell(c).numFmt = AED; });
    const tot = sr;
    sr += 2;
    const kv = (label, formula, fmt) => {
      sm.getCell(sr, 1).value = label; sm.getCell(sr, 1).font = { bold: true, size: 10 };
      const c = sm.getCell(sr, 2); sm.mergeCells(sr, 2, sr, 3); c.value = { formula }; c.numFmt = fmt; c.font = { bold: true, color: { argb: BLUE } }; c.border = box;
      sr++;
    };
    kv('Counted', `IF(B${tot}=0,"",C${tot}/B${tot})`, '0%');
    kv('Items not counted', `B${tot}-C${tot}`, '0');
    kv('Rows to recount', `COUNTIF(${rng('check')},"Recount:*")`, '0');
    kv('Rows recounted', `COUNTIF(${rng('check')},"Recounted")`, '0');
    kv('Damaged / expired value (AED), not in closing', `SUMPRODUCT(${rng('dmg')},${rng('cost')})`, '#,##0.00');
    kv('Stock days (closing ÷ usage per day)', `IF(G${tot}<=0,"",F${tot}/(G${tot}/${m.daysInMonth}))`, '0.0');
    kv('Usage value per day (AED)', `IF(G${tot}=0,"",G${tot}/${m.daysInMonth})`, '#,##0.00');
    sr += 1;
    ['Counted by', 'Verified by (branch manager)', 'Approved (finance)'].forEach(role => {
      sm.getCell(sr, 1).value = role; sm.getCell(sr, 1).font = { bold: true, size: 10 };
      sm.getCell(sr, 2).value = 'Name'; sm.getCell(sr, 4).value = 'Signature'; sm.getCell(sr, 6).value = 'Date';
      [2, 4, 6].forEach(c => { sm.getCell(sr, c).font = { size: 8, color: { argb: GREY } }; });
      [3, 5, 7].forEach(c => { sm.getCell(sr, c).border = { bottom: { style: 'thin', color: { argb: K } } }; });
      sm.getRow(sr).height = 26;
      sr++;
    });
    sm.pageSetup = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1 };
    sm.views = [{ showGridLines: false }];

    // ---------- Instructions ----------
    const ins = wb.addWorksheet('Instructions', { properties: { tabColor: { argb: GREY } } });
    ins.columns = [{ width: 4 }, { width: 110 }];
    ins.mergeCells(1, 1, 1, 2);
    head(ins.getCell(1, 1), 'How to count', 14); ins.getRow(1).height = 24;
    [
      'Cut-off first. Count at the end of the last trading day of the month, after service. Put away every delivery already received, then stop receiving: anything that arrives during the count is held aside and belongs to next month. Write the last supplier invoice received and its date at the top of the Count Sheet.',
      'Print the Blind Count sheet for the people counting. It has no opening or received quantities on purpose: count what is there, not what is expected.',
      'Work shelf by shelf (freezer, chiller, dry store, packaging, cleaning), then the kitchen line. Two people count Meat & Poultry, Seafood and Dairy: one counts, one writes. Stock in the store room goes under Store, stock at the stations under Kitchen line.',
      'Count in the UOM shown on the row. Open packs as decimals: half a 1 kg bag = 0.5. Do not convert to another unit.',
      'Leave a row empty for items not in stock; write 0 only if you checked and there is none.',
      'Expired, damaged or returned stock is not counted. Write its quantity under Damaged / expired (and in the waste log); it is not part of closing stock.',
      'Type the paper counts into the yellow Store qty and Line qty columns of the Count Sheet (row numbers match). Physical Count adds them up: do not type in it.',
      'Check column: "Recount" appears when more was counted than opening + received, or the count moved more than the tolerance at the top since the last count. A second person recounts those rows and types the figure under Recount qty, which then replaces the first count. The Variance sheet lists the largest ones for the branch manager to explain (a delivery missing from Zoho, a transfer, waste not logged).',
      'Unit cost is the last price paid (AED per UOM, ex-VAT). Change it only when you know it is wrong, for example a different pack size.',
      'UOM and Pack size come from Zoho bills, purchase orders and the approved price list (grey italic = price list, hover a cell for its source). Where UOM says "unit" or is wrong, type the real one (kg, box, pcs, bottle…) and the pack (e.g. 6 x 1 kg), and set Unit cost per that UOM. The dashboard keeps them for next month\'s sheet.',
      'Stock that is not on the list goes on the New Items sheet with its unit, unit cost and count.',
      'When "Items counted" and "Rows to recount" at the top look right, fill Counted by, Verified by and the count time, print the Summary and sign it.',
      'Upload the file on the dashboard: Procurement → Inventory & COGS → Upload count. Branch and month are read from this file; check them and press Save.'
    ].forEach((t, i) => {
      const row = ins.getRow(3 + i);
      row.getCell(1).value = i + 1; row.getCell(1).font = { bold: true, color: { argb: BLUE } }; row.getCell(1).alignment = { vertical: 'top', horizontal: 'center' };
      row.getCell(2).value = t; row.getCell(2).alignment = { wrapText: true, vertical: 'top' };
      row.height = t.length > 220 ? 60 : t.length > 110 ? 32 : 18;
    });
    ins.views = [{ showGridLines: false }];
    return wb;
  }

  return { model, build, rowFormulas, CAT_ORDER, HEAD, COLS, L, TOL, monthLabel };
});
