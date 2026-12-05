/* FoodHive branch inventory count sheet (FHInvSheet), built on the Inventory
   tab of Procurement & Sales (public/app.js feInvSheet).
     model({ items, counts, branch, month, today }) -> header facts, category sections, rows (pure; tested in node)
     build(ExcelJS, model)                           -> ExcelJS workbook: Count Sheet, New Items, Summary, Instructions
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

  // Pack size as written in a name: "500g x20", "13kg", "x36", "360 pcs".
  const packText = name => {
    const pk = E.packOf(name);
    if (pk) return pk;
    const c = /(\d+)\s*(pcs|pieces|pc)\b/i.exec(String(name || ''));
    return c ? c[1] + ' pcs' : '';
  };
  // Pack strings seen for an item: its own name and the names it was bought under.
  const packTextsOf = it => {
    const seen = new Set(), out = [];
    const add = s => { if (s && !seen.has(s)) { seen.add(s); out.push(s); } };
    add(it.name); add(E.packOf(it.name));
    (it.history || []).slice(0, 6).forEach(h => { add(h.item); add(E.packOf(h.item)); });
    return out;
  };
  const GENERIC = /^(unit|units|nos|no|each|ea|)$/i;
  const same = a => String(a || '').toLowerCase().replace(/[^a-z]/g, '').replace(/s$/, '');
  // UOM and pack for the sheet, from the dashboard's own records:
  //  1. the bill line's unit and the pack in the item name;
  //  2. a purchase order line for the same item (matched by name like the
  //     approved price list) whose rate is within 25% of the price paid, so
  //     the unit cost on the row stays per that UOM; its name gives the pack;
  //  3. the approved price list's pack (marked, since the list's packs are typed by hand).
  function uomPack(it, last, poIx, listIx) {
    const [u0, pk0] = String(it.mainUnit || 'unit').split(' \u00b7 ');
    let uom = u0, pack = pk0 || '';
    const from = { uom: 'bill', pack: pk0 ? 'name' : '' };
    const po = poIx && E.approvedFor(it.name, poIx);
    const agrees = po && last && last.price > 0 && Math.abs(po.lowest - last.price) / last.price <= 0.25;
    if (agrees) {
      const pu = String(po.unit || '').trim().toLowerCase();
      if (GENERIC.test(uom) && pu && !GENERIC.test(pu)) { uom = pu; from.uom = 'po'; from.poItem = po.item; }
      if (!pack && (from.uom === 'po' || pu === uom)) { const pp = packText(po.item); if (pp) { pack = pp; from.pack = 'po'; from.poItem = po.item; } }
    }
    if (!pack && listIx) {
      const a = E.approvedFor(it.name, listIx);
      if (a && a.pack) { pack = String(a.pack).trim(); from.pack = 'list'; from.listItem = a.item; from.listCode = a.code || ''; }
    }
    return { uom, pack, from };
  }
  // Name indexes for purchase-order lines and the approved price list (every row, priced or not).
  const indexOf = rows => {
    const seen = new Set();
    const uniq = (rows || []).filter(r => r && r.item && !seen.has(E.itemKey(r.item)) && seen.add(E.itemKey(r.item)));
    return uniq.length ? E.priceIndex({ rows: uniq.map(r => Object.assign({}, r, { lowest: r.lowest > 0 ? r.lowest : 1 })) }) : null;
  };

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
        if (masterRow.purchaseUom && String(unit || '').toLowerCase().replace(/[^a-z]/g, '') === String(masterRow.purchaseUom).toLowerCase().replace(/[^a-z]/g, '') && packInfo && packInfo.qtyPerPack > 0) conv = packInfo.qtyPerPack;
      }
      if (masterRow && msrc) remarks = (remarks ? remarks + '; ' : '') + `master ${masterRow.sku}${masterRow.skuStatus ? ' (' + masterRow.skuStatus + ')' : ''}`;
      const received = hist.filter(h => h.location === branch && h.date >= start && h.unit === u).reduce((a, h) => a + h.qty, 0);
      p = ownBy.get(it.key);
      if (p && !(p.priceUnit === u || (p.basis === 'sheet' && (same(p.priceUnit) === same(unit) || same(p.priceUnit) === same(uom))))) p = null;
      if (p) {
        used.add(E.itemKey(p.matched || p.item));
        const openingQty = p.basis === 'sheet' ? p.qty : (p.qtyInUnit != null ? p.qtyInUnit : p.qty);
        cost = p.basis === 'sheet' ? p.price : cost;
        rows.push({
          sku: p.sku || sku, item: it.name, category: p.stockCategory || cat, uom: p.uom || uom, pack: p.pack || pack, from: p.basis === 'sheet' ? { uom: 'count', pack: 'count' } : from,
          cost: p.basis === 'sheet' ? p.price : cost,
          opening: r3(openingQty * conv), received: received ? r3(received * conv) : null, lastBought: p.lastBought || '', supplier: p.supplier || '',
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
      .concat([{ category: 'Other', rows: rows.filter(r => !CAT_ORDER.includes(r.category)).sort((a, b) => a.item.localeCompare(b.item)) }])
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
  const Y = 'FFFDCB3C', K = 'FF1D1D1D', LINE = 'FFD9DFE1', INPUT = 'FFFFF6D5', SOFT = 'FFF4F6F7', BLUE = 'FF1B2A9B';
  const fill = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
  const thin = { style: 'thin', color: { argb: LINE } };
  const box = { top: thin, left: thin, bottom: thin, right: thin };
  const COLS = [
    ['#', 5], ['SKU', 11], ['Item Name', 44], ['Category', 18], ['UOM', 7], ['Pack size', 11],
    ['Unit cost (AED)', 11], ['Opening qty', 10], ['Received qty', 10], ['Physical Count', 12],
    ['Closing value (AED)', 13], ['Usage qty', 10], ['Usage value (AED)', 13], ['Remarks', 28]
  ];
  const HEAD = 9; // header row of the Count Sheet
  const QTY = '#,##0.00;[Red]-#,##0.00', AED = '#,##0.00;[Red]-#,##0.00';

  function build(ExcelJS, m) {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'FoodHive dashboard'; wb.created = new Date();
    wb.calcProperties = { fullCalcOnLoad: true };
    const ws = wb.addWorksheet('Count Sheet', { properties: { tabColor: { argb: Y } } });
    ws.columns = COLS.map(([, w]) => ({ width: w }));
    const last = COLS.length; // N
    // Title and header block.
    ws.mergeCells(1, 1, 1, last);
    Object.assign(ws.getCell(1, 1), { value: m.title });
    ws.getCell(1, 1).font = { bold: true, size: 16, color: { argb: Y } };
    ws.getCell(1, 1).fill = fill(K);
    ws.getCell(1, 1).alignment = { vertical: 'middle', indent: 1 };
    ws.getRow(1).height = 30;
    ws.mergeCells(2, 1, 2, last);
    ws.getCell(2, 1).value = 'Month-end stock count · count in the UOM shown · prices ex-VAT';
    ws.getCell(2, 1).font = { italic: true, size: 9, color: { argb: 'FF6B7280' } };
    const field = (r, c, label, value, input, span = 2) => {
      const l = ws.getCell(r, c); l.value = label; l.font = { bold: true, size: 9, color: { argb: 'FF374151' } }; l.alignment = { vertical: 'middle' };
      ws.mergeCells(r, c + 1, r, c + span);
      const v = ws.getCell(r, c + 1); v.value = value == null ? null : value; v.border = box; v.alignment = { vertical: 'middle' };
      if (input) { v.fill = fill(INPUT); v.protection = { locked: false }; }
      return v;
    };
    field(4, 2, 'Branch', m.branch, false).font = { bold: true };
    field(4, 5, 'Period', m.label, false, 3).font = { bold: true };
    const cd = field(4, 9, 'Count date', new Date(m.countDate + 'T00:00:00Z'), true, 2); cd.numFmt = 'dd mmm yyyy';
    field(5, 2, 'Counted by', null, true);
    field(5, 5, 'Verified by', null, true, 3);
    field(5, 9, 'Start / end time', null, true, 2);
    field(6, 2, 'Signature', null, true);
    field(6, 5, 'Signature', null, true, 3);
    [4, 5, 6].forEach(r => { ws.getRow(r).height = 20; });
    ws.mergeCells(7, 1, 7, last);
    ws.getCell(7, 1).value = `Prepared ${m.today} from the FoodHive dashboard: ${m.items} items (${m.priced} with a last price paid up to ${m.countDate}). Opening = last saved count; Received = bought for ${m.branch} in ${m.label}. UOM and pack: Zoho bills, then purchase orders, then the approved price list (grey italic; hover a cell for its source); ${m.withUom} rows have a UOM beyond "unit", ${m.withPack} a pack size.`;
    ws.getCell(7, 1).font = { size: 8, color: { argb: 'FF6B7280' } };
    // Column header.
    const hr = ws.getRow(HEAD);
    COLS.forEach(([h], i) => {
      const c = hr.getCell(i + 1); c.value = h;
      c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 9 }; c.fill = fill(K);
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.border = box;
    });
    hr.height = 30;
    // Item rows by category, with a band and a subtotal per category.
    let r = HEAD + 1, n = 0;
    const subRows = [];
    const firstData = r;
    m.sections.forEach(sec => {
      ws.mergeCells(r, 1, r, last);
      const b = ws.getCell(r, 1); b.value = `${sec.category}  ·  ${sec.rows.length} item${sec.rows.length === 1 ? '' : 's'}`;
      b.font = { bold: true, color: { argb: Y } }; b.fill = fill('FF2B2B2B'); b.alignment = { indent: 1 };
      r++;
      const from = r;
      sec.rows.forEach((it, i) => {
        n++;
        const row = ws.getRow(r);
        row.values = [n, it.sku || null, it.item, it.category, it.uom || null, it.pack || null, it.cost == null ? null : it.cost, it.opening, it.received, null,
          { formula: `IF(J${r}="","",J${r}*G${r})` }, { formula: `IF(J${r}="","",N(H${r})+N(I${r})-J${r})` }, { formula: `IF(L${r}="","",L${r}*G${r})` }, it.notBought ? 'Not bought on the dashboard: check unit cost' : null];
        row.eachCell({ includeEmpty: true }, (c, col) => {
          if (col > last) return;
          c.border = box; c.font = { size: 9 };
          if (i % 2) c.fill = fill(SOFT);
        });
        ['G', 'K', 'M'].forEach(k => { row.getCell(k).numFmt = AED; });
        ['H', 'I', 'J', 'L'].forEach(k => { row.getCell(k).numFmt = QTY; });
        const cnt = row.getCell('J');
        cnt.fill = fill(INPUT); cnt.font = { size: 10, bold: true, color: { argb: BLUE } }; cnt.protection = { locked: false };
        cnt.dataValidation = { type: 'decimal', operator: 'greaterThanOrEqual', formulae: [0], allowBlank: true, showErrorMessage: true, errorTitle: 'Count', error: 'Enter the quantity counted (0 or more), in the UOM shown.' };
        row.getCell('G').protection = { locked: false };
        row.getCell('G').dataValidation = { type: 'decimal', operator: 'greaterThanOrEqual', formulae: [0], allowBlank: true, showErrorMessage: true, errorTitle: 'Unit cost', error: 'Unit cost must be 0 or more (AED per UOM, ex-VAT).' };
        row.getCell('N').protection = { locked: false };
        ['E', 'F'].forEach(k => { const c = row.getCell(k); c.protection = { locked: false }; if (!c.value) c.fill = fill('FFFFFBEA'); });
        row.getCell('A').alignment = { horizontal: 'center' };
        const fr = it.from || {};
        if (fr.uom === 'po') row.getCell('E').note = `UOM from purchase order line "${fr.poItem}" (the Zoho bill had no unit)`;
        if (fr.pack === 'po') row.getCell('F').note = `Pack size from purchase order line "${fr.poItem}"`;
        if (fr.pack === 'list') { row.getCell('F').note = `Pack size from the approved price list: ${fr.listItem}${fr.listCode ? ' (' + fr.listCode + ')' : ''}. Check it on the shelf.`; row.getCell('F').font = { size: 9, italic: true, color: { argb: 'FF6B7280' } }; }
        if (fr.pack === 'name') row.getCell('F').note = 'Pack size from the item name';
        if (fr.uom === 'count') row.getCell('E').note = 'UOM typed by the team on an earlier count sheet';
        if (fr.pack === 'count') row.getCell('F').note = 'Pack size typed by the team on an earlier count sheet';
        r++;
      });
      const to = r - 1;
      const s = ws.getRow(r);
      s.getCell('C').value = `Subtotal · ${sec.category}`;
      s.getCell('K').value = { formula: `SUBTOTAL(9,K${from}:K${to})` };
      s.getCell('M').value = { formula: `SUBTOTAL(9,M${from}:M${to})` };
      for (let c = 1; c <= last; c++) { const x = s.getCell(c); x.font = { bold: true, size: 9 }; x.fill = fill('FFFFF1C2'); x.border = { top: { style: 'thin', color: { argb: K } }, bottom: thin }; }
      ['K', 'M'].forEach(k => { s.getCell(k).numFmt = AED; });
      subRows.push(r);
      r += 2;
    });
    const lastData = r - 2;
    // Grand total.
    const g = ws.getRow(r);
    g.getCell('C').value = 'TOTAL STOCK';
    g.getCell('K').value = { formula: `SUBTOTAL(9,K${firstData}:K${lastData})` };
    g.getCell('M').value = { formula: `SUBTOTAL(9,M${firstData}:M${lastData})` };
    for (let c = 1; c <= last; c++) { const x = g.getCell(c); x.font = { bold: true, color: { argb: K } }; x.fill = fill(Y); x.border = { top: { style: 'medium', color: { argb: K } }, bottom: { style: 'medium', color: { argb: K } } }; }
    ['K', 'M'].forEach(k => { g.getCell(k).numFmt = AED; });
    const totalRow = r;
    // Header block: total closing value.
    const tv = field(6, 9, 'Closing value', { formula: `K${totalRow}` }, false, 2);
    tv.numFmt = '"AED "#,##0.00'; tv.font = { bold: true };
    // Usage below zero: counted more than opening + received.
    ws.addConditionalFormatting({ ref: `L${firstData}:L${lastData}`, rules: [{ type: 'cellIs', operator: 'lessThan', formulae: [0], style: { fill: fill('FFFDE2E2'), font: { color: { argb: 'FFB91C1C' }, bold: true } } }] });
    ws.views = [{ state: 'frozen', xSplit: 3, ySplit: HEAD, topLeftCell: `D${HEAD + 1}`, showGridLines: false }];
    ws.autoFilter = { from: { row: HEAD, column: 1 }, to: { row: lastData, column: last } };
    ws.pageSetup = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: `${HEAD}:${HEAD}`, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.3, footer: 0.3 }, horizontalCentered: true };
    ws.headerFooter = { oddFooter: `&L&8FoodHive · ${m.branch} · ${m.label} inventory count&R&8Page &P of &N`, oddHeader: '' };
    ws.protect('', { selectLockedCells: true, selectUnlockedCells: true, formatColumns: true, formatRows: true, autoFilter: true, sort: false, insertRows: false, deleteRows: false });

    // ---------- New Items ----------
    const ni = wb.addWorksheet('New Items', { properties: { tabColor: { argb: 'FF16A34A' } } });
    const NI = [['Item Name', 40], ['Category', 20], ['UOM', 8], ['Pack size', 12], ['Unit cost (AED)', 13], ['Physical Count', 13], ['Closing value (AED)', 14], ['Remarks', 30]];
    ni.columns = NI.map(([, w]) => ({ width: w }));
    ni.mergeCells(1, 1, 1, NI.length);
    ni.getCell(1, 1).value = `${m.title} · items found that are not on the Count Sheet`;
    ni.getCell(1, 1).font = { bold: true, size: 13, color: { argb: Y } }; ni.getCell(1, 1).fill = fill(K); ni.getRow(1).height = 24;
    ni.mergeCells(2, 1, 2, NI.length);
    ni.getCell(2, 1).value = 'Add one row per item: name, category, UOM, unit cost (AED per UOM, ex-VAT) and the quantity counted.';
    ni.getCell(2, 1).font = { italic: true, size: 9, color: { argb: 'FF6B7280' } };
    const nh = ni.getRow(4);
    NI.forEach(([h], i) => { const c = nh.getCell(i + 1); c.value = h; c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 9 }; c.fill = fill(K); c.alignment = { horizontal: 'center', wrapText: true }; c.border = box; });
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
    const SM = [['Category', 26], ['Items listed', 11], ['Items counted', 11], ['Opening value (AED)', 15], ['Received value (AED)', 15], ['Closing value (AED)', 15], ['Usage value (AED)', 15], ['Share of closing', 11]];
    sm.columns = SM.map(([, w]) => ({ width: w }));
    sm.mergeCells(1, 1, 1, SM.length);
    sm.getCell(1, 1).value = `${m.title} · Summary`;
    sm.getCell(1, 1).font = { bold: true, size: 14, color: { argb: Y } }; sm.getCell(1, 1).fill = fill(K); sm.getRow(1).height = 26;
    sm.mergeCells(2, 1, 2, SM.length);
    sm.getCell(2, 1).value = 'Updates as counts are typed on the Count Sheet. Values are ex-VAT at the unit cost on each row.';
    sm.getCell(2, 1).font = { italic: true, size: 9, color: { argb: 'FF6B7280' } };
    const sh = sm.getRow(4);
    SM.forEach(([h], i) => { const c = sh.getCell(i + 1); c.value = h; c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 9 }; c.fill = fill(K); c.alignment = { horizontal: 'center', wrapText: true }; c.border = box; });
    sh.height = 30;
    const CS = `'Count Sheet'!`;
    const rng = col => `${CS}$${col}$${firstData}:$${col}$${lastData}`;
    const cats = m.sections.map(s => s.category);
    let sr = 5;
    const firstSum = sr;
    cats.forEach(cat => {
      const row = sm.getRow(sr);
      const crit = `$A${sr}`;
      row.values = [cat,
        { formula: `COUNTIFS(${rng('D')},${crit},${rng('C')},"<>")` },
        { formula: `COUNTIFS(${rng('D')},${crit},${rng('J')},"<>")` },
        { formula: `SUMPRODUCT((${rng('D')}=${crit})*${rng('H')}*${rng('G')})` },
        { formula: `SUMPRODUCT((${rng('D')}=${crit})*${rng('I')}*${rng('G')})` },
        { formula: `SUMIF(${rng('D')},${crit},${rng('K')})` },
        { formula: `SUMIF(${rng('D')},${crit},${rng('M')})` },
        null];
      row.eachCell({ includeEmpty: true }, (c, col) => { if (col <= SM.length) { c.border = box; c.font = { size: 10 }; } });
      [4, 5, 6, 7].forEach(c => { row.getCell(c).numFmt = AED; });
      sr++;
    });
    const lastSum = sr - 1;
    for (let i = firstSum; i <= lastSum; i++) { sm.getCell(i, 8).value = { formula: `IF($F$${lastSum + 1}=0,"",F${i}/$F$${lastSum + 1})` }; sm.getCell(i, 8).numFmt = '0.0%'; }
    const st = sm.getRow(sr);
    st.values = ['TOTAL', { formula: `SUM(B${firstSum}:B${lastSum})` }, { formula: `SUM(C${firstSum}:C${lastSum})` }, { formula: `SUM(D${firstSum}:D${lastSum})` }, { formula: `SUM(E${firstSum}:E${lastSum})` }, { formula: `SUM(F${firstSum}:F${lastSum})` }, { formula: `SUM(G${firstSum}:G${lastSum})` }, null];
    st.eachCell({ includeEmpty: true }, (c, col) => { if (col <= SM.length) { c.font = { bold: true }; c.fill = fill(Y); c.border = box; } });
    [4, 5, 6, 7].forEach(c => { st.getCell(c).numFmt = AED; });
    const tot = sr;
    sr += 2;
    const kv = (label, formula, fmt) => {
      sm.getCell(sr, 1).value = label; sm.getCell(sr, 1).font = { bold: true, size: 10 };
      const c = sm.getCell(sr, 2); sm.mergeCells(sr, 2, sr, 3); c.value = { formula }; c.numFmt = fmt; c.font = { bold: true, color: { argb: BLUE } }; c.border = box;
      sr++;
    };
    kv('Counted', `IF(B${tot}=0,"",C${tot}/B${tot})`, '0%');
    kv('Stock days (closing ÷ usage per day)', `IF(G${tot}<=0,"",F${tot}/(G${tot}/${m.daysInMonth}))`, '0.0');
    kv('Usage value per day (AED)', `IF(G${tot}=0,"",G${tot}/${m.daysInMonth})`, '#,##0.00');
    sr += 1;
    ['Counted by', 'Verified by (branch manager)', 'Approved (finance)'].forEach(role => {
      sm.getCell(sr, 1).value = role; sm.getCell(sr, 1).font = { bold: true, size: 10 };
      sm.getCell(sr, 2).value = 'Name'; sm.getCell(sr, 4).value = 'Signature'; sm.getCell(sr, 6).value = 'Date';
      [2, 4, 6].forEach(c => { sm.getCell(sr, c).font = { size: 8, color: { argb: 'FF6B7280' } }; });
      [3, 5, 7].forEach(c => { sm.getCell(sr, c).border = { bottom: { style: 'thin', color: { argb: K } } }; });
      sm.getRow(sr).height = 26;
      sr++;
    });
    sm.pageSetup = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1 };
    sm.views = [{ showGridLines: false }];

    // ---------- Instructions ----------
    const ins = wb.addWorksheet('Instructions', { properties: { tabColor: { argb: 'FF6B7280' } } });
    ins.columns = [{ width: 4 }, { width: 110 }];
    ins.mergeCells(1, 1, 1, 2);
    ins.getCell(1, 1).value = 'How to count';
    ins.getCell(1, 1).font = { bold: true, size: 14, color: { argb: Y } }; ins.getCell(1, 1).fill = fill(K); ins.getRow(1).height = 24;
    [
      'Count at the end of the last trading day of the month, after service and before any delivery is put away. Stop receiving while counting.',
      'Work category by category and shelf by shelf (freezer, chiller, dry store, packaging, cleaning). Two people count Meat & Poultry, Seafood and Dairy: one counts, one writes.',
      'Count in the UOM shown on the row. Open packs as decimals: half a 1 kg bag = 0.5. Do not convert to another unit.',
      'Type only in the yellow Physical Count column. Leave it empty for items not in stock; type 0 only if you checked and there is none.',
      'Do not count expired, damaged or returned stock. Write it in Remarks (and the waste log); it is not part of closing stock.',
      'Unit cost is the last price paid (AED per UOM, ex-VAT). Change it only when you know it is wrong, for example a different pack size.',
      'UOM and Pack size come from Zoho bills, purchase orders and the approved price list (grey italic = price list, hover a cell for its source). Where UOM says "unit" or is wrong, type the real one (kg, box, pcs, bottle…) and the pack (e.g. 6 x 1 kg), and set Unit cost per that UOM. The dashboard keeps them for next month\'s sheet.',
      'Stock that is not on the list goes on the New Items sheet with its unit, unit cost and count.',
      'A red Usage qty means more was counted than opening + received: recount the item and check for a delivery missing from Zoho.',
      'Fill Counted by, Verified by and the count time at the top, print the Summary and sign it.',
      'Upload the file on the dashboard: Procurement & Sales → Inventory → Upload count. Branch and month are read from this file; check them and press Save.'
    ].forEach((t, i) => {
      const row = ins.getRow(3 + i);
      row.getCell(1).value = i + 1; row.getCell(1).font = { bold: true, color: { argb: BLUE } }; row.getCell(1).alignment = { vertical: 'top', horizontal: 'center' };
      row.getCell(2).value = t; row.getCell(2).alignment = { wrapText: true, vertical: 'top' };
      row.height = 30;
    });
    ins.views = [{ showGridLines: false }];
    return wb;
  }

  return { model, build, CAT_ORDER, HEAD, COLS, monthLabel };
});
