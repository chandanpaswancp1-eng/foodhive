// Tests for public/finance-entries.js (Accounts & Sales, Procurement & Sales)
// and the /api/entries handler with an in-memory store.
// Run: node scripts/test-entries.js
const assert = require('assert');
const E = require('../public/finance-entries.js');
const { handle } = require('../api/entries.js');

let passed = 0;
const t = async (name, fn) => {
  try { await fn(); passed++; console.log('ok  ', name); } catch (e) { console.error('FAIL', name, '\n    ', e.message); process.exitCode = 1; }
};
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.005, `${msg || ''} expected ${b}, got ${a}`);
const dayOf = ms => new Date(ms + 4 * 3600e3).toISOString().slice(0, 10);
const at = (day, hour = 14) => Date.parse(day + 'T00:00:00Z') + (hour - 4) * 3600e3; // Dubai local hour

(async () => {
  await t('cleanRow accepts a full purchase line and rounds money', () => {
    const r = E.cleanRow('proc', 'purchases', { date: '2026-12-01', location: 'Motor City', supplier: ' Al Ain ', category: 'Dairy', item: 'Milk', qty: 24, unit: 'L', unitCost: 4.755 });
    assert.ifError(r.error);
    assert.strictEqual(r.row.supplier, 'Al Ain');
    assert.strictEqual(r.row.unitCost, 4.76);
  });
  await t('cleanRow rejects bad branch, category, date, negative and zero qty', () => {
    const base = { date: '2026-12-01', location: 'Motor City', supplier: 'X', category: 'Dairy', item: 'Milk', qty: 1, unit: 'L', unitCost: 1 };
    assert.ok(E.cleanRow('proc', 'purchases', { ...base, location: 'Dubai' }).error);
    assert.ok(E.cleanRow('proc', 'purchases', { ...base, category: 'Toys' }).error);
    assert.ok(E.cleanRow('proc', 'purchases', { ...base, date: '2026-02-30' }).error);
    assert.ok(E.cleanRow('proc', 'purchases', { ...base, unitCost: -1 }).error);
    assert.ok(E.cleanRow('proc', 'purchases', { ...base, qty: 0 }).error);
    assert.ok(E.cleanRow('acct', 'payouts', { channel: 'Talabat', location: 'Jaddaf', periodFrom: '2026-12-10', periodTo: '2026-12-01', received: 5 }).error);
  });
  await t('validate checks the row month and limits', () => {
    const row = { date: '2026-11-30', location: 'Jaddaf', tender: 'Cash', declared: 10 };
    assert.ok(/not in 2026-12/.test(E.validate({ book: 'acct', month: '2026-12', section: 'recon', op: 'upsert', rows: [row] })));
    assert.strictEqual(E.validate({ book: 'acct', month: '2026-11', section: 'recon', op: 'upsert', rows: [row] }), null);
    assert.ok(E.validate({ book: 'acct', month: '2026-11', section: 'purchases', op: 'upsert', rows: [row] }));
    assert.ok(E.validate({ book: 'acct', month: '2026-11', section: 'recon', op: 'upsert', rows: Array(501).fill(row) }));
  });
  await t('merge adds, updates by id, replaces stock by branch+category, deletes', () => {
    let n = 0; const id = () => 'id' + (++n);
    let d = E.merge(null, { book: 'proc', month: '2026-11', section: 'stock', op: 'upsert', rows: [{ countedOn: '2026-11-30', location: 'Jaddaf', category: 'Dairy', closingValue: 100 }] }, 1, id);
    d = E.merge(d, { book: 'proc', month: '2026-11', section: 'stock', op: 'upsert', rows: [{ countedOn: '2026-11-30', location: 'Jaddaf', category: 'Dairy', closingValue: 120 }] }, 2, id);
    assert.strictEqual(d.stock.length, 1);
    assert.strictEqual(d.stock[0].closingValue, 120);
    assert.strictEqual(d.stock[0].createdAt, 1);
    d = E.merge(d, { book: 'proc', month: '2026-11', section: 'stock', op: 'upsert', rows: [{ id: d.stock[0].id, countedOn: '2026-11-29', location: 'Jaddaf', category: 'Dairy', closingValue: 90 }] }, 3, id);
    assert.strictEqual(d.stock.length, 1);
    assert.strictEqual(d.stock[0].countedOn, '2026-11-29');
    d = E.merge(d, { book: 'proc', month: '2026-11', section: 'stock', op: 'delete', ids: [d.stock[0].id] }, 4, id);
    assert.strictEqual(d.stock.length, 0);
    assert.deepStrictEqual(d.purchases, []);
  });
  await t('parseTable reads Excel paste (tabs) and quoted CSV', () => {
    assert.deepStrictEqual(E.parseTable('a\tb\n1\t2\n'), [['a', 'b'], ['1', '2']]);
    assert.deepStrictEqual(E.parseTable('a,b\r\n"x, y","say ""hi"""\r\n\r\n'), [['a', 'b'], ['x, y', 'say "hi"']]);
  });
  await t('parseDate handles UAE day-first, ISO, month names and Excel serials', () => {
    assert.strictEqual(E.parseDate('03/12/2026'), '2026-12-03');
    assert.strictEqual(E.parseDate('2026-12-03'), '2026-12-03');
    assert.strictEqual(E.parseDate('3 Dec 2026'), '2026-12-03');
    assert.strictEqual(E.parseDate(46359), '2026-12-03');
  });
  await t('rowsFromTable maps headers by label and alias, matches options loosely', () => {
    const table = [['Invoice date', 'Kitchen', 'Vendor', 'Invoice', 'Category', 'Description', 'Quantity', 'UOM', 'Rate'], ['01/12/2026', 'motor city', 'Al Ain', 'INV-1', 'dairy', 'Milk', '24', 'L', 'AED 4.75'], ['01/12/2026', 'mars', 'Al Ain', 'INV-1', 'Dairy', 'Laban', '1', 'L', '3']];
    const r = E.rowsFromTable('proc', 'purchases', table);
    assert.ifError(r.error);
    assert.strictEqual(r.items[0].error, null);
    assert.strictEqual(r.items[0].row.location, 'Motor City');
    assert.strictEqual(r.items[0].row.category, 'Dairy');
    assert.strictEqual(r.items[0].row.unitCost, 4.75);
    assert.ok(/Branch/.test(r.items[1].error));
    assert.ok(/Missing column/.test(E.rowsFromTable('proc', 'purchases', [['Date', 'Branch']]).error));
    assert.strictEqual(E.matchOption('keeta', E.AGGREGATORS), 'Keeta 2.0');
    const plain = E.mapHeaders('proc', 'purchases', ['Date', 'Branch', 'Supplier', 'Category', 'Item', 'Qty', 'Unit', 'Unit cost', 'VAT']);
    assert.deepStrictEqual(plain.missing, []);
    assert.strictEqual(plain.map[7], 'unitCost');
    assert.strictEqual(plain.map[8], 'vat');
    assert.strictEqual(E.mapHeaders('acct', 'expenses', ['Date', 'Branch', 'Category', 'Amount (AED)']).missing.length, 0);
  });
  await t('template headers map back to every field', () => {
    for (const book of E.BOOKS) for (const s of Object.keys(E.SECTIONS[book])) {
      const r = E.rowsFromTable(book, s, E.parseTable(E.templateCsv(book, s)));
      assert.ifError(r.error);
      assert.strictEqual(r.items[0].error, null, `${s}: ${r.items[0].error}`);
    }
  });

  const orders = [
    { receivedAt: at('2026-12-01'), location: 'Motor City', channel: 'Take Away', payment: 'CASH', receiptTotal: 105, discount: 5, netSales: 95.24, cancelled: false },
    { receivedAt: at('2026-12-01'), location: 'Motor City', channel: 'Take Away', payment: 'CARD', receiptTotal: 50, discount: 0, netSales: 47.62, cancelled: false },
    { receivedAt: at('2026-12-01'), location: 'Motor City', channel: 'Take Away', payment: 'FOC', receiptTotal: 20, discount: 20, netSales: 0, cancelled: false },
    { receivedAt: at('2026-12-01'), location: 'Motor City', channel: 'Talabat', payment: 'CASH', receiptTotal: 210, discount: 0, netSales: 200, cancelled: false },
    { receivedAt: at('2026-12-01'), location: 'Motor City', channel: 'Talabat', payment: 'PREPAID', receiptTotal: 999, discount: 0, netSales: 951, cancelled: true },
    // 01:30 Dubai on 2 Dec is still 1 Dec in UTC: must land on 2 Dec.
    { receivedAt: at('2026-12-02', 1.5), location: 'Motor City', channel: 'Take Away', payment: 'CASH', receiptTotal: 40, discount: 0, netSales: 38.1, cancelled: false }
  ];
  await t('reconcile compares declared tenders with the system per Dubai day', () => {
    const r = E.reconcile([
      { date: '2026-12-01', location: 'Motor City', tender: 'Cash', declared: 95 },
      { date: '2026-12-01', location: 'Motor City', tender: 'Card', declared: 50 },
      { date: '2026-12-01', location: 'Motor City', tender: 'Talabat', declared: 210 },
      { date: '2026-12-02', location: 'Motor City', tender: 'Cash', declared: 40 }
    ], orders, dayOf);
    const cash1 = r.lines.find(l => l.date === '2026-12-01' && l.tender === 'Cash');
    close(cash1.system, 100); close(cash1.variance, -5);
    close(r.lines.find(l => l.tender === 'Talabat').system, 210);
    close(r.lines.find(l => l.date === '2026-12-02').system, 40);
    close(r.variance, -5); close(r.cashVariance, -5);
    assert.strictEqual(r.daysReconciled, 2);
  });
  await t('receivables: expected payout, received, overdue when uncovered', () => {
    const com = o => (o.channel === 'Talabat' ? o.netSales * 0.28 : 0);
    const exp = 210 - 200 * 0.28 * 1.05; // 151.2
    let r = E.receivables(orders, [], dayOf, com, '2026-12-01', '2026-12-31', '2026-12-20');
    close(r.expected, exp); close(r.outstanding, exp); close(r.overdue, exp);
    r = E.receivables(orders, [{ channel: 'Talabat', location: 'Motor City', periodFrom: '2026-12-01', periodTo: '2026-12-07', received: 150 }], dayOf, com, '2026-12-01', '2026-12-31', '2026-12-20');
    close(r.received, 150); close(r.outstanding, exp - 150); close(r.overdue, 0);
    close(r.collection, 150 / exp);
  });
  const P = (date, location, category, qty, unitCost, item = 'x', supplier = 'S') => ({ date, location, category, qty, unitCost, item, unit: 'kg', supplier });
  const docs = {
    '2026-10': { stock: [{ countedOn: '2026-10-31', location: 'Motor City', category: 'Meat & Poultry', closingValue: 1000 }], purchases: [] },
    '2026-11': {
      stock: [{ countedOn: '2026-11-30', location: 'Motor City', category: 'Meat & Poultry', closingValue: 800 }, { countedOn: '2026-11-30', location: 'Motor City', category: 'Packaging', closingValue: 999 }],
      purchases: [P('2026-11-05', 'Motor City', 'Meat & Poultry', 10, 50), P('2026-11-06', 'Motor City', 'Packaging', 100, 1), P('2026-11-07', 'Jaddaf', 'Dairy', 4, 25), P('2026-11-08', 'Motor City', 'Cleaning & Disposables', 1, 30)]
    }
  };
  await t('cogs uses opening + purchases − closing for a full counted month', () => {
    const c = E.cogs(docs, '2026-11-01', '2026-11-30', 'Motor City');
    close(c.foodCogs, 1000 + 500 - 800);
    // Packaging has a November count but no October one: purchases basis.
    close(c.packaging, 100); close(c.cleaning, 30); close(c.total, 630);
    assert.strictEqual(c.basis, 'mixed');
    close(c.closing, 800);
    const meat = c.detail.find(r => r.category === 'Meat & Poultry');
    assert.deepStrictEqual([meat.open, meat.bought, meat.close, meat.used, meat.basis], [1000, 500, 800, 700, 'stock']);
    assert.strictEqual(c.detail.find(r => r.category === 'Packaging').basis, 'purchases');
  });
  await t('cogs adjusts each category on its own, packaging included', () => {
    const d = {
      '2026-10': { stock: [{ countedOn: '2026-10-31', location: 'Motor City', category: 'Dairy', closingValue: 200 }, { countedOn: '2026-10-31', location: 'Motor City', category: 'Packaging', closingValue: 300 }], purchases: [] },
      '2026-11': {
        // Seafood counted only at the end of November: no opening, so purchases basis.
        stock: [{ countedOn: '2026-11-30', location: 'Motor City', category: 'Dairy', closingValue: 150 }, { countedOn: '2026-11-30', location: 'Motor City', category: 'Seafood', closingValue: 400 }, { countedOn: '2026-11-30', location: 'Motor City', category: 'Packaging', closingValue: 250 }],
        purchases: [P('2026-11-03', 'Motor City', 'Dairy', 10, 10), P('2026-11-03', 'Motor City', 'Seafood', 10, 60), P('2026-11-03', 'Motor City', 'Packaging', 100, 2)]
      }
    };
    const c = E.cogs(d, '2026-11-01', '2026-11-30', 'Motor City');
    close(c.foodCogs, (200 + 100 - 150) + 600); // dairy by stock, seafood by purchases (not 600 - 400)
    close(c.packaging, 300 + 200 - 250);
    assert.strictEqual(c.basis, 'mixed');
    close(c.closing, 550);
  });
  await t('cogs falls back to purchases for a branch or range without counts', () => {
    const all = E.cogs(docs, '2026-11-01', '2026-11-30', 'All');
    close(all.foodCogs, 700 + 100); // Motor City by stock, Jaddaf by purchases
    assert.strictEqual(all.basis, 'mixed');
    const part = E.cogs(docs, '2026-11-01', '2026-11-15', 'Motor City');
    close(part.foodCogs, 500);
    assert.strictEqual(part.basis, 'purchases');
  });
  await t('receivables split a payout that crosses the window edge', () => {
    const com = () => 0;
    const o = d => ({ receivedAt: at(d), location: 'Motor City', channel: 'Talabat', payment: 'PREPAID', receiptTotal: 100, discount: 0, netSales: 95, cancelled: false });
    const hist = [o('2026-11-28'), o('2026-11-29'), o('2026-12-01'), o('2026-12-02')];
    // One payout of 400 for 28 Nov - 2 Dec: half of its sales are in December.
    const r = E.receivables(hist, [{ channel: 'Talabat', location: 'Motor City', periodFrom: '2026-11-28', periodTo: '2026-12-02', received: 400 }], dayOf, com, '2026-12-01', '2026-12-31', '2026-12-03');
    close(r.expected, 200); close(r.received, 200); close(r.outstanding, 0);
    const nov = E.receivables(hist, [{ channel: 'Talabat', location: 'Motor City', periodFrom: '2026-11-28', periodTo: '2026-12-02', received: 400 }], dayOf, com, '2026-11-01', '2026-11-30', '2026-12-03');
    close(nov.received, 200); close(nov.outstanding, 0);
  });
  await t('priceChanges compares with the price at the start of the window, per supplier', () => {
    const L = [P('2026-10-20', 'Motor City', 'Meat & Poultry', 1, 22, 'Chicken', 'Meat Co'), P('2026-11-16', 'Motor City', 'Meat & Poultry', 1, 24.5, 'Chicken', 'Meat Co'), P('2026-11-26', 'Motor City', 'Meat & Poultry', 1, 24.5, 'Chicken', 'Meat Co'), P('2026-11-10', 'Motor City', 'Meat & Poultry', 1, 30, 'Chicken', 'Other Co')];
    const nov = E.priceChanges(L, '2026-11-01', '2026-11-30');
    assert.strictEqual(nov.length, 1); // Other Co bought once: nothing to compare
    close(nov[0].change, 2.5 / 22); assert.strictEqual(nov[0].prevDate, '2026-10-20');
    // December: no price change since the start of December.
    const dec = E.priceChanges(L.concat([P('2026-12-02', 'Motor City', 'Meat & Poultry', 1, 24.5, 'Chicken', 'Meat Co')]), '2026-12-01', '2026-12-31');
    close(dec[0].change, 0);
  });
  await t('priceChanges reports the latest buy against the previous price', () => {
    const list = [P('2026-11-01', 'Motor City', 'Dairy', 1, 4, 'Milk'), P('2026-11-10', 'Motor City', 'Dairy', 1, 4.4, 'Milk'), P('2026-11-11', 'Motor City', 'Dairy', 1, 9, 'Cheese')];
    const ch = E.priceChanges(list, '2026-11-05', '2026-11-30');
    assert.strictEqual(ch.length, 1);
    close(ch[0].change, 0.1);
  });

  await t('settings: defaults, validation and the payroll in force per month', () => {
    const d = E.defaultSettings();
    assert.strictEqual(d.foodCostTarget, 0.25);
    assert.strictEqual(E.payrollFor(d, '2026-07'), 0);
    assert.strictEqual(E.payrollFor(d, '2026-08'), 71700);
    const s2 = { foodCostTarget: 0.25, payroll: [{ from: '2026-08', monthly: 71700 }, { from: '2027-01', monthly: 75000 }] };
    assert.strictEqual(E.payrollFor(s2, '2026-12'), 71700);
    assert.strictEqual(E.payrollFor(s2, '2027-03'), 75000);
    assert.ok(E.validateSettings({ foodCostTarget: 1.2, payroll: [] }));
    assert.ok(E.validateSettings({ foodCostTarget: 0.25, payroll: [{ from: '2026-08', monthly: 1 }, { from: '2026-08', monthly: 2 }] }));
    assert.ok(E.validateSettings({ foodCostTarget: 0.25, payroll: [{ from: 'Aug', monthly: 1 }] }));
    assert.strictEqual(E.validateSettings(s2), null);
  });
  await t('payroll: prorated by days, split by the month\'s sales share', () => {
    const share = m => (m === '2026-11' ? { 'Motor City': 0.8, Jaddaf: 0.2 } : { 'Motor City': 1, Jaddaf: 0 });
    const rows = E.payrollCost(E.defaultSettings(), '2026-11-16', '2026-12-03', share, [], E.BRANCHES);
    const nov = rows.filter(r => r.month === '2026-11'), dec = rows.filter(r => r.month === '2026-12');
    close(nov.find(r => r.location === 'Motor City').amount, 71700 * 0.8 * 15 / 30);
    close(nov.find(r => r.location === 'Jaddaf').amount, 71700 * 0.2 * 15 / 30);
    close(dec.reduce((a, r) => a + r.amount, 0), 71700 * 3 / 31);
    assert.strictEqual(dec.length, 1); // Jaddaf had no December share
    // Whole month adds back to exactly 71,700.
    close(E.payrollCost(E.defaultSettings(), '2026-11-01', '2026-11-30', share, [], E.BRANCHES).reduce((a, r) => a + r.amount, 0), 71700);
    // Only Jaddaf in scope.
    close(E.payrollCost(E.defaultSettings(), '2026-11-01', '2026-11-30', share, [], ['Jaddaf'])[0].amount, 71700 * 0.2);
  });
  await t('payroll: a month with Salaries & Staff entries uses them instead', () => {
    const share = () => ({ 'Motor City': 1, Jaddaf: 0 });
    const rows = E.payrollCost(E.defaultSettings(), '2026-10-01', '2026-11-30', share, [{ date: '2026-11-28', location: 'Group', category: 'Salaries & Staff', amount: 60000 }, { date: '2026-10-05', location: 'Motor City', category: 'Rent', amount: 1 }], E.BRANCHES);
    assert.deepStrictEqual(rows.map(r => r.month), ['2026-10']);
  });
  await t('cogs: 25% estimate only for branch-months with no food purchases or counts', () => {
    const d = { '2026-11': { purchases: [P('2026-11-05', 'Motor City', 'Dairy', 10, 10), P('2026-11-05', 'Jaddaf', 'Packaging', 10, 1)], stock: [] } };
    const c = E.cogs(d, '2026-11-01', '2026-11-30', 'All', { estimateRate: 0.25, netByLocMonth: { 'Motor City|2026-11': 1000, 'Jaddaf|2026-11': 400 } });
    close(c.estimated, 100); // Jaddaf: no food purchases -> 25% of 400
    close(c.foodCogs, 100 + 100); // Motor City dairy 100 + Jaddaf estimate 100
    close(c.packaging, 10);
    assert.strictEqual(c.basis, 'mixed');
    const e = E.cogs({}, '2026-12-01', '2026-12-03', 'Motor City', { estimateRate: 0.25, netByLocMonth: { 'Motor City|2026-12': 2000 } });
    close(e.foodCogs, 500); assert.strictEqual(e.basis, 'estimate');
    // No estimate rate: unchanged behaviour.
    close(E.cogs({}, '2026-12-01', '2026-12-03', 'Motor City').foodCogs, 0);
  });
  await t('API handler: save, read back by month range, index, delete', async () => {
    const mem = {};
    const io = {
      read: async (b, m) => mem[E.docKey(b, m)] || null,
      write: async (b, m, d) => { mem[E.docKey(b, m)] = d; },
      readIndex: async () => mem[E.INDEX_KEY] || null,
      writeIndex: async d => { mem[E.INDEX_KEY] = d; },
      withLock: (n, fn) => fn()
    };
    const bad = await handle({ method: 'POST', query: {}, body: { book: 'acct', month: '2026-12', section: 'recon', op: 'upsert', rows: [{ date: '2026-12-01' }] } }, io);
    assert.strictEqual(bad.status, 400);
    const ok = await handle({ method: 'POST', query: {}, body: { book: 'acct', month: '2026-12', section: 'expenses', op: 'upsert', rows: [{ date: '2026-12-02', location: 'Group', category: 'Rent', amount: 5000 }] } }, io);
    assert.strictEqual(ok.status, 200);
    const id = ok.json.doc.expenses[0].id;
    assert.strictEqual(ok.json.index.acct.months['2026-12'], 1);
    const got = await handle({ method: 'GET', query: { book: 'acct', from: '2026-11', to: '2026-12' } }, io);
    assert.strictEqual(got.json.months['2026-11'], null);
    assert.strictEqual(got.json.months['2026-12'].expenses[0].amount, 5000);
    assert.strictEqual((await handle({ method: 'GET', query: { book: 'acct', from: '2025-01', to: '2026-12' } }, io)).status, 400);
    const del = await handle({ method: 'POST', query: {}, body: { book: 'acct', month: '2026-12', section: 'expenses', op: 'delete', ids: [id] } }, io);
    assert.strictEqual(del.json.doc.expenses.length, 0);
    assert.strictEqual(del.json.index.acct.months['2026-12'], undefined);
  });
  await t('API handler: settings default, save, reject bad', async () => {
    const mem = {};
    const io = { readSettings: async () => mem.s || null, writeSettings: async d => { mem.s = d; }, withLock: (n, fn) => fn() };
    assert.strictEqual((await handle({ method: 'GET', query: { settings: '1' } }, io)).json.payroll[0].monthly, 71700);
    const bad = await handle({ method: 'POST', query: {}, body: { settings: { foodCostTarget: 0, payroll: [] } } }, io);
    assert.strictEqual(bad.status, 400);
    const ok = await handle({ method: 'POST', query: {}, body: { settings: { foodCostTarget: 0.28, payroll: [{ from: '2027-01', monthly: 75000 }, { from: '2026-08', monthly: 71700 }] } } }, io);
    assert.strictEqual(ok.status, 200);
    assert.deepStrictEqual(ok.json.settings.payroll.map(r => r.from), ['2026-08', '2027-01']);
    assert.strictEqual((await handle({ method: 'GET', query: { settings: '1' } }, io)).json.foodCostTarget, 0.28);
  });

  console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
})();
