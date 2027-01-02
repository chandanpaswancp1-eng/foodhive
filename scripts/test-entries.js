// Tests for public/finance-entries.js (Accounts & Sales, Procurement & Sales)
// and the /api/entries handler with an in-memory store.
// Run: node scripts/test-entries.js
const assert = require('assert');
const E = require('../public/finance-entries.js');
const { handle } = require('../api/entries.js');
const ZF = require('../api/_lib/zoho-finance.js');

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
  await t('cleanRow refuses IBANs and Emirates IDs, keeps long invoice numbers', () => {
    const base = { date: '2026-12-01', location: 'Motor City', supplier: 'Al Ain', category: 'Dairy', item: 'Milk', qty: 1, unit: 'L', unitCost: 4 };
    assert.ok(E.cleanRow('proc', 'purchases', { ...base, item: 'paid to AE07 0331 2345 6789 0123 456' }).error, 'spaced IBAN');
    assert.ok(E.cleanRow('proc', 'purchases', { ...base, item: 'ae070331234567890123456' }).error, 'lowercase IBAN');
    assert.ok(E.cleanRow('proc', 'purchases', { ...base, item: 'EID 784-1990-1234567-1' }).error, 'Emirates ID');
    assert.ifError(E.cleanRow('proc', 'purchases', { ...base, item: 'Keeta invoice 2127598950758371337001' }).error);
    assert.ifError(E.cleanRow('proc', 'purchases', { ...base, item: 'CHICKEN BREAST 2KG X 6' }).error);
  });
  await t('cleanRow rejects bad branch, category, date, negative and zero qty', () => {
    const base = { date: '2026-12-01', location: 'Motor City', supplier: 'X', category: 'Dairy', item: 'Milk', qty: 1, unit: 'L', unitCost: 1 };
    assert.ok(E.cleanRow('proc', 'purchases', { ...base, location: 'Dubai' }).error);
    assert.ok(E.cleanRow('proc', 'purchases', { ...base, category: 'Toys' }).error);
    assert.ok(E.cleanRow('proc', 'purchases', { ...base, date: '2026-02-30' }).error);
    assert.ok(E.cleanRow('proc', 'purchases', { ...base, unitCost: -1 }).row.credit, 'a negative unit cost is a credit note');
    assert.ok(E.cleanRow('proc', 'purchases', { ...base, qty: -1 }).error);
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
  await t('receivables: a clawback (negative payout) undoes the newest matched payment', () => {
    const com = o => (o.channel === 'Talabat' ? o.netSales * 0.28 : 0);
    const exp = 210 - 200 * 0.28 * 1.05;
    const pays = [{ channel: 'Talabat', location: 'Motor City', periodFrom: '2026-12-01', periodTo: '2026-12-07', received: exp, receivedOn: '2026-12-18' }, { channel: 'Talabat', location: 'Motor City', periodFrom: '2026-12-01', periodTo: '2026-12-07', received: -50, receivedOn: '2026-12-20' }];
    const r = E.receivables(orders, pays, dayOf, com, '2026-12-01', '2026-12-31', '2026-12-30');
    close(r.outstanding, 50, 'the 50 clawed back is owed again');
  });
  await t('receivables: money paid in the dates ties to money received for these sales', () => {
    const at = d => Date.parse(d + 'T12:00:00+04:00');
    const sale = d => ({ channel: 'Deliveroo', location: 'Motor City', receivedAt: at(d), receiptTotal: 100, discount: 0, netSales: 100 / 1.05 });
    const os = [sale('2026-11-25'), sale('2026-12-05'), sale('2026-12-20')];
    const pay = (from, to, on, amt, source = 'bank') => ({ channel: 'Deliveroo', location: 'Motor City', periodFrom: from, periodTo: to, received: amt, receivedOn: on, source });
    const pays = [
      pay('2026-11-24', '2026-11-30', '2026-12-02', 130), // November sale (100) plus 30 above expected
      pay('2026-12-01', '2026-12-07', '2026-12-09', 100, 'zoho'),
      pay('2026-12-01', '2026-12-07', '2026-12-12', -40), // clawback of the 5 Dec sale
      pay('2026-12-15', '2026-12-21', '2027-01-03', 100), // December sale paid in January
    ];
    const r = E.receivables(os, pays, dayOf, () => 0, '2026-12-01', '2026-12-31', '2027-01-05');
    const P = r.paid;
    close(P.inDates, 190, 'paid in December: 130 + 100 − 40');
    close(P.forEarlier, 100); close(P.extra, 30); close(P.forThese, 60); close(P.forLater, 0);
    close(P.forTheseOutside, 100, 'the 20 Dec sale was paid on 3 Jan');
    close(P.other, 100, 'the Zoho row is not on Payouts Received');
    close(r.received, P.forThese + P.forTheseOutside, 'Amount Received = paid in the dates for these sales + paid outside the dates for them');
    close(P.inDates, P.forThese + P.forEarlier + P.forLater + P.extra, 'paid in the dates adds up');
    const s = E.receivableSummary(r.channels[0]);
    close(s.received, 160); close(s.paidIn, 190); close(s.paidEarlier, 100); close(s.paidOutside, 100);
  });
  await t('receivables: expected payout, received, overdue when uncovered', () => {
    const com = o => (o.channel === 'Talabat' ? o.netSales * 0.28 : 0);
    const exp = 210 - 200 * 0.28 * 1.05; // 151.2: Talabat adds 5% VAT on its fees (its tax invoices)
    // No payout recorded for the channel at all: not tracked, never "overdue".
    let r = E.receivables(orders, [], dayOf, com, '2026-12-01', '2026-12-31', '2026-12-20');
    close(r.expected, 0); close(r.untracked, exp); close(r.overdue, 0); assert.strictEqual(r.collection, null);
    close(r.channels.reduce((a, c) => a + c.expectedAll, 0), exp, 'Aggregator Payout (incl. VAT) tile = every sale, tracked or not');
    // Payouts known up to 18 Dec but none for the 1 Dec sale: overdue (over 14 days before 18 Dec).
    r = E.receivables(orders, [{ channel: 'Talabat', location: 'Motor City', periodFrom: '2026-12-10', periodTo: '2026-12-18', received: 0, receivedOn: '2026-12-18' }], dayOf, com, '2026-12-01', '2026-12-31', '2026-12-30');
    close(r.expected, exp); close(r.outstanding, exp); close(r.overdue, exp); close(r.untracked, 0);
    // Payouts known only up to 10 Dec: the 1 Dec sale is unpaid but judged as of 10 Dec, so not overdue yet.
    r = E.receivables(orders, [{ channel: 'Talabat', location: 'Motor City', periodFrom: '2026-11-20', periodTo: '2026-11-30', received: 0, receivedOn: '2026-12-10' }], dayOf, com, '2026-12-01', '2026-12-31', '2026-12-30');
    close(r.outstanding, exp); close(r.overdue, 0);
    // Payouts known only up to 30 Nov: the 1 Dec sale is after it, not tracked.
    r = E.receivables(orders, [{ channel: 'Talabat', location: 'Motor City', periodFrom: '2026-11-20', periodTo: '2026-11-30', received: 0, receivedOn: '2026-11-30' }], dayOf, com, '2026-12-01', '2026-12-31', '2026-12-30');
    close(r.expected, 0); close(r.untracked, exp); assert.strictEqual(r.channels[0].trackedTo, '2026-11-30');
    r = E.receivables(orders, [{ channel: 'Talabat', location: 'Motor City', periodFrom: '2026-12-01', periodTo: '2026-12-07', received: 150 }], dayOf, com, '2026-12-01', '2026-12-31', '2026-12-20');
    close(r.received, 150); close(r.outstanding, exp - 150); close(r.overdue, 0);
    close(r.collection, 150 / exp);
  });
  await t('receivables: each payout period shows its received, still to come and status', () => {
    const com = o => (o.channel === 'Talabat' ? o.netSales * 0.28 : 0);
    const dueFor = () => ({ periodFrom: '2026-12-01', periodEnd: '2026-12-07', dueOn: '2026-12-10' });
    const sales = [
      { channel: 'Talabat', location: 'Motor City', receivedAt: Date.parse('2026-12-02T12:00:00+04:00'), netSales: 100, receiptTotal: 105, discount: 0, cancelled: false },
      { channel: 'Talabat', location: 'Motor City', receivedAt: Date.parse('2026-12-02T13:00:00+04:00'), netSales: 100, receiptTotal: 105, discount: 0, cancelled: false }
    ];
    const e = E.expectedPayout(sales[0], com) + E.expectedPayout(sales[1], com);
    const r = E.receivables(sales, [{ channel: 'Talabat', location: 'Motor City', periodFrom: '2026-12-01', periodTo: '2026-12-07', received: 70, receivedOn: '2026-12-10' }], dayOf, com, '2026-12-01', '2026-12-31', '2026-12-20', dueFor);
    assert.strictEqual(r.periods.length, 1);
    const p = r.periods[0];
    assert.strictEqual(p.from, '2026-12-01'); assert.strictEqual(p.to, '2026-12-07'); assert.strictEqual(p.dueOn, '2026-12-10');
    assert.strictEqual(p.orders, 2);
    close(p.expected, e); close(p.received, 70); close(p.remaining, e - 70);
    assert.strictEqual(p.status, 'Part received');
    // The period's received is the same money the channel total reports.
    close(p.received, r.received);
  });
  await t('receivables: channel totals equal the sum of their payout periods', () => {
    const com = o => (o.channel === 'Talabat' ? o.netSales * 0.28 : 0);
    const dueFor = () => ({ periodFrom: '2026-12-01', periodEnd: '2026-12-07', dueOn: '2026-12-10' });
    const sales = [
      { channel: 'Talabat', location: 'Motor City', receivedAt: Date.parse('2026-12-02T12:00:00+04:00'), netSales: 100, receiptTotal: 105, discount: 0, cancelled: false },
      { channel: 'Talabat', location: 'Motor City', receivedAt: Date.parse('2026-12-04T12:00:00+04:00'), netSales: 80, receiptTotal: 84, discount: 0, cancelled: false },
      { channel: 'Deliveroo', location: 'Jaddaf', receivedAt: Date.parse('2026-12-03T12:00:00+04:00'), netSales: 60, receiptTotal: 63, discount: 0, cancelled: false }
    ];
    const pays = [{ channel: 'Talabat', location: 'Motor City', periodFrom: '2026-12-01', periodTo: '2026-12-07', received: 90, receivedOn: '2026-12-10' }];
    const r = E.receivables(sales, pays, dayOf, com, '2026-12-01', '2026-12-31', '2026-12-20', dueFor);
    const chk = E.receivableCheck(r);
    assert.strictEqual(chk.ok, true, 'periods and channels agree');
    close(chk.expected, r.channels.reduce((s, c) => s + c.expectedAll, 0));
    const broken = Object.assign({}, r, { periods: r.periods.slice(1) });
    assert.strictEqual(E.receivableCheck(broken).ok, false, 'a missing period is reported');
  });
  await t('receivables: a platform credit for its period settles the run; the gap is short-paid, a typed payout stays owed', () => {
    const dueFor = () => ({ periodFrom: '2026-12-01', periodEnd: '2026-12-07', dueOn: '2026-12-10' });
    const sales = [{ channel: 'Talabat', location: 'Motor City', receivedAt: Date.parse('2026-12-02T12:00:00+04:00'), netSales: 100, receiptTotal: 105, discount: 0, cancelled: false }];
    const pay = src => [{ channel: 'Talabat', location: 'Motor City', periodFrom: '2026-12-01', periodTo: '2026-12-07', received: 80, receivedOn: '2026-12-10', source: src }];
    const bank = E.receivables(sales, pay('bank'), dayOf, () => 0, '2026-12-01', '2026-12-31', '2026-12-20', dueFor);
    close(bank.outstanding, 0); close(bank.short, 25);
    assert.strictEqual(bank.periods[0].status, 'Short-paid');
    close(E.receivableSummary(bank.channels[0]).stillToReceive, 0);
    close(E.receivableSummary(bank.channels[0]).shortPaid, 25);
    const typed = E.receivables(sales, pay(undefined), dayOf, () => 0, '2026-12-01', '2026-12-31', '2026-12-20', dueFor);
    close(typed.outstanding, 25); close(typed.short, 0);
  });
  await t('receivable summary: still to receive is tracked sales less payouts, never negative; untracked stays apart', () => {
    const com = () => 0;
    const dueFor = () => ({ periodFrom: '2026-12-01', periodEnd: '2026-12-07', dueOn: '2026-12-10' });
    const sales = [
      { channel: 'Talabat', location: 'Motor City', receivedAt: Date.parse('2026-12-02T12:00:00+04:00'), netSales: 100, receiptTotal: 105, discount: 0, cancelled: false },
      { channel: 'Talabat', location: 'Motor City', receivedAt: Date.parse('2026-12-20T12:00:00+04:00'), netSales: 50, receiptTotal: 52.5, discount: 0, cancelled: false }
    ];
    // One payout covers the first sale only; the later sale is after the last recorded payout.
    const pays = [{ channel: 'Talabat', location: 'Motor City', periodFrom: '2026-12-01', periodTo: '2026-12-07', received: 60, receivedOn: '2026-12-10' }];
    const r = E.receivables(sales, pays, dayOf, com, '2026-12-01', '2026-12-31', '2026-12-20', dueFor);
    const row = r.channels.find(c => c.channel === 'Talabat');
    const sum = E.receivableSummary(row);
    close(sum.received, 60);
    close(sum.stillToReceive, Math.max(0, row.expected - 60));
    close(sum.notTracked, row.untracked);
    assert.ok(sum.notTracked > 0, 'the later sale is not tracked yet');
    close(sum.expected, row.expectedAll);
    assert.strictEqual(E.receivableSummary({ expected: 50, received: 80 }).stillToReceive, 0, 'never negative');
    assert.strictEqual(E.receivableSummary(null).stillToReceive, 0, 'no channel row');
  });
  await t('zoho live: stale after 30 minutes, or never synced', () => {
    const now = Date.parse('2026-12-19T12:00:00Z');
    assert.strictEqual(E.zohoStale(now - 29 * 60 * 1000, now), false, 'fresh within 30 minutes');
    assert.strictEqual(E.zohoStale(now - 31 * 60 * 1000, now), true, 'stale after 30 minutes');
    assert.strictEqual(E.zohoStale(0, now), true, 'never synced is stale');
  });
  await t('zoho open items: open today, days overdue, pending never overdue, buckets add up', () => {
    const today = '2026-12-20';
    const list = [
      { invoice_number: 'INV-1', balance: 100, total: 100, date: '2026-11-01', due_date: '2026-11-15', status: 'partially_paid' },
      { invoice_number: 'INV-2', balance: 50, total: 50, date: '2026-12-10', due_date: '2026-12-25', status: 'sent' },
      { invoice_number: 'INV-3', balance: 0, total: 80, date: '2026-10-01', due_date: '2026-10-15', status: 'paid' },
      { invoice_number: 'INV-4', balance: 30, total: 30, date: '2026-09-01', due_date: '2026-09-10', status: 'draft' },
      { invoice_number: 'INV-5', balance: 20, total: 20, date: '2026-08-01', due_date: '2026-08-10', status: 'void' },
      { invoice_number: 'INV-6', balance: 70, total: 70, date: '2026-07-01', due_date: '2026-07-10', status: 'pending_approval' }
    ];
    const open = E.zohoOpenItems(list, today);
    // Pending approval is left out of the open list, as Zoho's ageing summary leaves it out.
    assert.deepStrictEqual(open.map(x => x.invoice_number), ['INV-1', 'INV-2'], 'open only, most overdue first');
    assert.deepStrictEqual(E.zohoPendingItems(list).map(x => x.invoice_number), ['INV-6'], 'pending shown on its own');
    const byNo = Object.fromEntries(open.map(x => [x.invoice_number, x]));
    assert.strictEqual(byNo['INV-1']._days, 35, '15 Nov to 20 Dec');
    assert.strictEqual(byNo['INV-2']._days, 0, 'not yet due');
    assert.strictEqual(byNo['INV-1']._bucket, 3, '31–45 days (35 days past due)');
    const b = E.zohoAgingBuckets(open);
    close(b.reduce((s, x) => s + x.amount, 0), open.reduce((s, x) => s + x.balance, 0));
    close(b[0].amount, 50); close(b[3].amount, 100);
    assert.strictEqual(E.zohoStatusLabel('partially_paid'), 'Partly paid');
  });
  await t('expected payout: costs are ex-VAT, so every platform adds 5% back (Keeta: fees VAT-inclusive)', () => {
    const o = ch => ({ channel: ch, receiptTotal: 110, discount: 10, netSales: 95.24 });
    const com = () => 20;
    close(E.expectedPayout(o('Careem'), com), 100 - 21);
    close(E.expectedPayout(o('Deliveroo'), com), 100 - 21);
    close(E.expectedPayout(o('Noon'), com), 100 - 21);
    close(E.expectedPayout(o('Talabat'), com), 100 - 21);
    close(E.expectedPayout(o('Keeta 2.0'), com), 100 - 21);
  });
  await t('receivables: contract payout dates (due, not recorded / not yet due / overdue)', () => {
    const C = require('../public/commission.js');
    // The mechanics below use Talabat as if its date were a contract term; the
    // expected-only rule for Talabat is checked after them.
    const dueContracted = (ch, d) => { const x = C.payoutDue(ch, d); return x && { ...x, contracted: true }; };
    const com = o => (o.channel === 'Talabat' ? o.netSales * 0.28 : 0);
    const exp = 210 - 200 * 0.28 * 1.05;
    // Talabat sale on Tue 1 Dec: run Tue 1 - Fri 4 Dec, paid about 3 days later (7 Dec), as its payment emails show.
    assert.deepStrictEqual(dueContracted('Talabat', '2026-12-01'), { periodFrom: '2026-12-01', periodEnd: '2026-12-04', dueOn: '2026-12-08', contracted: true });
    // Nothing recorded, after the due date: due, not recorded; never overdue; Expected shown.
    let r = E.receivables(orders, [], dayOf, com, '2026-12-01', '2026-12-31', '2026-12-20', dueContracted);
    close(r.expectedAll, exp); close(r.dueUnrecorded, exp); close(r.notYetDue, 0); close(r.overdue, 0); close(r.expected, 0);
    close(r.channels[0].expectedAll, exp); close(r.channels[0].dueUnrecorded, exp);
    // Before the due date: not yet due, next payout 7 Dec.
    r = E.receivables(orders, [], dayOf, com, '2026-12-01', '2026-12-31', '2026-12-05', dueContracted);
    close(r.notYetDue, exp); close(r.dueUnrecorded, 0); assert.strictEqual(r.nextDue.date, '2026-12-08'); close(r.nextDue.amount, exp);
    close(r.notYetDueUntracked, exp);
    // Tracked (a later payout is recorded) and not yet due: in outstanding and
    // not yet due, but only once in the balance DSO uses.
    r = E.receivables(orders, [{ channel: 'Talabat', location: 'Motor City', periodFrom: '2026-12-05', periodTo: '2026-12-12', received: 0, receivedOn: '2026-12-12' }], dayOf, com, '2026-12-01', '2026-12-31', '2026-12-05', dueContracted);
    close(r.outstanding, exp); close(r.notYetDue, exp); close(r.notYetDueUntracked, 0);
    close(r.outstanding + r.dueUnrecorded + r.notYetDueUntracked, exp);
    // Payouts recorded to 30 Dec, none for this run: overdue (8 Dec + 7 days grace < 30 Dec).
    r = E.receivables(orders, [{ channel: 'Talabat', location: 'Motor City', periodFrom: '2026-12-10', periodTo: '2026-12-18', received: 0, receivedOn: '2026-12-30' }], dayOf, com, '2026-12-01', '2026-12-31', '2026-12-30', dueContracted);
    close(r.overdue, exp); close(r.dueUnrecorded, 0);
    // Recorded only to 12 Dec: judged as of 12 Dec, still inside the grace (8 Dec + 7): not overdue.
    r = E.receivables(orders, [{ channel: 'Talabat', location: 'Motor City', periodFrom: '2026-12-05', periodTo: '2026-12-12', received: 0, receivedOn: '2026-12-12' }], dayOf, com, '2026-12-01', '2026-12-31', '2026-12-30', dueContracted);
    close(r.overdue, 0); close(r.outstanding, exp);
    // Talabat (no contract date): expected, never due or overdue, whatever is recorded.
    assert.strictEqual(C.payoutDue('Talabat', '2026-12-01').contracted, false);
    let x = E.receivables(orders, [], dayOf, com, '2026-12-01', '2026-12-31', '2026-12-30', C.payoutDue);
    close(x.expectedAll, exp); close(x.dueUnrecorded, 0); close(x.overdue, 0); close(x.notYetDue, 0);
    assert.ok(x.periods.every(p => p.status === 'Expected' || p.status === 'Not tracked'), 'expected-only periods are not judged');
    assert.ok(x.periods.every(p => p.judged === false), 'periods say they are not judged, so the page can mark the date (expected)');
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
    // Stock as of the range's end: 1–15 Nov shows the 31 Oct count, not 30 Nov's.
    close(part.closing, 1000); assert.strictEqual(part.closingMonth, '2026-10');
    // Stock days and turnover use the cost of the counted kitchen only.
    assert.deepStrictEqual(all.closingLocs, ['Motor City']);
    close(all.foodCogsOf(all.closingLocs), 700);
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
  await t('receivables: a late Zoho transfer pays the oldest sales; outstanding never negative', () => {
    const com = () => 0;
    const o = d => ({ receivedAt: at(d), location: 'Motor City', channel: 'Deliveroo', payment: 'PREPAID', receiptTotal: 100, discount: 0, netSales: 95, cancelled: false });
    const hist = ['2026-09-24', '2026-09-25', '2026-09-26', '2026-10-01', '2026-10-02'].map(o);
    // Paid on 2 Oct for the late-September week (the old rule put it all on 1-2 Oct: -100 outstanding).
    const pay = [{ channel: 'Deliveroo', location: 'Motor City', periodFrom: '2026-10-01', periodTo: '2026-10-02', received: 300, fifo: true }];
    const oct = E.receivables(hist, pay, dayOf, com, '2026-10-01', '2026-10-02', '2026-10-03');
    close(oct.expected, 200); close(oct.received, 0); close(oct.outstanding, 200);
    const sep = E.receivables(hist, pay, dayOf, com, '2026-09-01', '2026-09-30', '2026-10-03');
    close(sep.received, 300); close(sep.outstanding, 0);
    // Paid more than ever expected: the extra is reported, never a negative outstanding.
    const over = E.receivables(hist, [{ ...pay[0], received: 650 }], dayOf, com, '2026-10-01', '2026-10-02', '2026-10-03');
    close(over.received, 200); close(over.outstanding, 0); close(over.channels[0].extra, 150);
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
  await t('priceChanges leaves out lump-sum lines and marks pack-size jumps', () => {
    const list = [P('2026-12-01', 'Motor City', 'Dry Goods', 1, 4.38, 'JASMINE RICE', 'MH'), P('2026-12-10', 'Motor City', 'Dry Goods', 1, 43.75, 'JASMINE RICE', 'MH'),
      P('2026-12-01', 'Motor City', 'Dairy', 1, 10, 'Milk', 'MH'), P('2026-12-10', 'Motor City', 'Dairy', 1, 11, 'Milk', 'MH'),
      P('2026-12-01', 'Motor City', 'Other Food', 1, 507.9, 'COGS', 'Agro'), P('2026-12-10', 'Motor City', 'Other Food', 1, 160.13, 'COGS', 'Agro')];
    const ch = E.priceChanges(list, '2026-12-01', '2026-12-31');
    assert.strictEqual(ch.length, 2, 'the COGS lump sum is not an item');
    assert.strictEqual(ch.find(c => c.item === 'JASMINE RICE').pack, true);
    assert.strictEqual(ch.find(c => c.item === 'Milk').pack, false);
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
  await t('payroll: a Zoho salary booked "- JD" replaces only Jaddaf (audit, 26 Dec 2026)', () => {
    assert.strictEqual(E.zohoAccountLocation('Salaries & Wages - JD'), 'Jaddaf');
    assert.strictEqual(E.zohoAccountLocation('Salaries - MC'), 'Motor City');
    assert.strictEqual(E.zohoAccountLocation('Salaries & Employee Wages'), 'Group');
    const share = () => ({ 'Motor City': 0.8, Jaddaf: 0.2 });
    const zoho = [{ category: 'Salaries & Staff', date: '2026-11-01', source: 'zoho', location: E.zohoAccountLocation('Salaries & Wages - JD') }];
    const rows = E.payrollCost(E.defaultSettings(), '2026-11-01', '2026-11-30', share, zoho, E.BRANCHES);
    close(rows.filter(r => r.location === 'Motor City').reduce((a, r) => a + r.amount, 0), 57360);
    assert.ok(!rows.some(r => r.location === 'Jaddaf'), 'Jaddaf comes from its Zoho booking');
  });
  await t('payroll: a salary entry for one kitchen leaves the other kitchen on payroll', () => {
    const share = () => ({ 'Motor City': 0.8, Jaddaf: 0.2 });
    const rows = E.payrollCost(E.defaultSettings(), '2026-12-01', '2026-12-31', share, [{ date: '2026-12-28', location: 'Jaddaf', category: 'Salaries & Staff', amount: 20000 }], E.BRANCHES);
    assert.deepStrictEqual(rows.map(r => r.location), ['Motor City']);
    close(rows[0].amount, 71700 * 0.8);
  });
  await t('payroll: a month with Salaries & Staff entries uses them instead', () => {
    const share = () => ({ 'Motor City': 1, Jaddaf: 0 });
    const rows = E.payrollCost(E.defaultSettings(), '2026-10-01', '2026-11-30', share, [{ date: '2026-11-28', location: 'Group', category: 'Salaries & Staff', amount: 60000 }, { date: '2026-10-05', location: 'Motor City', category: 'Rent', amount: 1 }], E.BRANCHES);
    assert.deepStrictEqual(rows.map(r => r.month), ['2026-10']);
    // The HR salary sheet beats a Zoho salary booking, not a typed entry; a
    // zero entry replaces nothing.
    const st = Object.assign(E.defaultSettings(), { payrollActual: { '2026-11': 80000 } });
    const z = [{ date: '2026-11-01', category: 'Salaries & Staff', source: 'zoho' }];
    close(E.payrollCost(st, '2026-11-01', '2026-11-30', share, z, E.BRANCHES).reduce((a, r) => a + r.amount, 0), 80000);
    assert.strictEqual(E.payrollCost(st, '2026-11-01', '2026-11-30', share, [{ date: '2026-11-03', category: 'Salaries & Staff', amount: 500 }], E.BRANCHES).length, 0);
    assert.strictEqual(E.payrollCost(E.defaultSettings(), '2026-11-01', '2026-11-30', share, [{ date: '2026-11-03', category: 'Salaries & Staff', amount: 0 }], E.BRANCHES).length, 1);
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
  await t('cogs: a part-month window carries its share of the month\'s cost of goods', () => {
    const d = { '2026-11': { purchases: [P('2026-11-05', 'Motor City', 'Dairy', 10, 100), P('2026-11-05', 'Motor City', 'Packaging', 10, 10)], stock: [] } };
    const opts = { estimateRate: 0.25, netByLocMonth: { 'Motor City|2026-11': 500 }, netWholeLocMonth: { 'Motor City|2026-11': 10000 } };
    const day = E.cogs(d, '2026-11-07', '2026-11-07', 'Motor City', opts);
    close(day.foodCogs, 1000 * 0.05); close(day.packaging, 100 * 0.05);
    close(day.total, 0); // nothing was bought on the 7th
    assert.ok(day.allocated); assert.strictEqual(day.estimated, 0);
    // The full month is unchanged by the rule.
    const month = E.cogs(d, '2026-11-01', '2026-11-30', 'Motor City', Object.assign({}, opts, { netByLocMonth: { 'Motor City|2026-11': 10000 } }));
    close(month.foodCogs, 1000); assert.ok(!month.allocated);
    // A part of a month with no food at all: the estimate, on the window's sales.
    const none = E.cogs({}, '2026-12-01', '2026-12-03', 'Motor City', { estimateRate: 0.25, netByLocMonth: { 'Motor City|2026-12': 2000 }, netWholeLocMonth: { 'Motor City|2026-12': 2000 } });
    close(none.foodCogs, 500); assert.strictEqual(none.basis, 'estimate');
    // Across a month boundary: November part shared, December estimated.
    const span = E.cogs(d, '2026-11-29', '2026-12-02', 'Motor City', { estimateRate: 0.25, netByLocMonth: { 'Motor City|2026-11': 1000, 'Motor City|2026-12': 400 }, netWholeLocMonth: { 'Motor City|2026-11': 10000, 'Motor City|2026-12': 400 } });
    close(span.foodCogs, 1000 * 0.1 + 0.25 * 400);
  });
  await t('zoho: bill lines become purchases by account and item name', () => {
    const b = { id: '9', date: '2026-12-01', vendor: 'SNH', number: 'B-1', location: '', lines: [
      { name: 'SALAD CONTAINER', qty: 1, unit: 'BOX', rate: 130, total: 130, account: 'Packaging Materials' },
      { name: 'HAIRNET BLACK', qty: 1, unit: 'BOX', rate: 45, total: 45, account: 'Cost of Goods Sold' },
      { name: 'CHICKEN BREAST', qty: 10, unit: 'kg', rate: 22, total: 220, account: 'Inventory Asset' },
      { name: 'Mystery item', qty: 2, unit: '', rate: 5, total: 10, account: 'COGS-Al Jaddaf' },
      { name: 'Oven', qty: 1, unit: '', rate: 5000, total: 5000, account: 'Furniture and Equipment' }] };
    const r = E.zohoBillToPurchases(b);
    assert.deepStrictEqual(r.map(x => x.category), ['Packaging', 'Cleaning & Disposables', 'Meat & Poultry', 'Other Food']);
    assert.strictEqual(r[3].location, 'Jaddaf');
    r.forEach(x => assert.ok(x.readOnly && x.source === 'zoho'));
    close(r[2].qty * r[2].unitCost, 220);
    // Each row passes the same validation as typed purchases.
    r.forEach(x => assert.strictEqual(E.cleanRow('proc', 'purchases', x).error, undefined));
    // VAT-inclusive bills are taken ex-VAT; a negative line is a credit.
    const inc = E.zohoBillToPurchases({ id: 'i', date: '2026-11-02', vendor: 'V', number: '2', location: 'X', inclusive: true, lines: [
      { name: 'CHICKEN BREAST', qty: 10, unit: 'kg', rate: 23.1, total: 231, tax: 5, account: 'Cost of Goods Sold' },
      { name: 'DISCOUNT', qty: 1, unit: '', rate: -21, total: -21, tax: 5, account: 'Cost of Goods Sold' }] });
    close(inc[0].qty * inc[0].unitCost, 220);
    assert.ok(inc[1].credit && inc[1].unitCost === -20 && E.isGenericLine(inc[1]), 'credit kept, ex-VAT, never an item');
  });
  await t('zoho: expense accounts by name, spread by days; commission left out', () => {
    assert.strictEqual(E.zohoAccountCategory('Talabat-Commission'), null);
    assert.strictEqual(E.zohoAccountCategory('Freelance Fee'), 'Professional & Legal');
    assert.strictEqual(E.zohoAccountCategory('Salaries and Employee Wages'), 'Salaries & Staff');
    // Fuel is Vehicle, not Utilities; a whole-word 'gas' is still Utilities.
    assert.strictEqual(E.zohoAccountCategory('Gasoline'), 'Vehicle');
    assert.strictEqual(E.zohoAccountCategory('Gas Bill'), 'Utilities');
    const trend = [{ key: '2026-11', accounts: { opex: [{ name: 'Office Rent', amount: 3000 }, { name: 'Utilities-Al Jaddaf', amount: 300 }, { name: 'Talabat-Commission', amount: 999 }], nonop: [] } }];
    const half = E.zohoExpenseRows(trend, '2026-11-01', '2026-11-15', '2026-12-03', E.BRANCHES);
    close(half.find(r => r.category === 'Rent').amount, 1500);
    assert.strictEqual(half.find(r => r.category === 'Utilities').location, 'Jaddaf');
    assert.ok(!half.some(r => /Commission/.test(r.account)));
    // A month still running counts its days up to today. A booked recurring
    // cost (rent) is a whole month's cost, spread over every day of the month;
    // a one-off booking covers the days to date.
    { // Kitchen-named accounts ("Salaries & Wages - JD", "- MC") belong to that kitchen.
      const k = E.zohoExpenseRows([{ key: '2026-11', accounts: { opex: [{ name: 'Salaries & Wages  - JD', amount: 100 }, { name: 'Salaries & Wages - MC', amount: 200 }, { name: 'Bank Charges', amount: 5 }], nonop: [] } }], '2026-11-01', '2026-11-30', '2026-12-03', E.BRANCHES);
      const at = n => (k.find(r => r.vendor === n) || {}).location;
      assert.deepStrictEqual([at('Salaries & Wages  - JD'), at('Salaries & Wages - MC'), at('Bank Charges')], ['Jaddaf', 'Motor City', 'Group']);
    }
    const cur = E.zohoExpenseRows([{ key: '2026-12', accounts: { opex: [{ name: 'Office Rent', amount: 310 }, { name: 'Staff Welfare', amount: 90 }], nonop: [] } }], '2026-12-01', '2026-12-31', '2026-12-03', E.BRANCHES);
    close(cur.find(r => r.account === 'Office Rent').amount, 30);
    const welfare = cur.find(r => r.account === 'Staff Welfare');
    if (welfare) close(welfare.amount, 90);
  });
  await t('zoho: payouts from transfers cover the days since the previous one', () => {
    const rows = E.zohoPayoutRows({ transfers: [{ id: '1', channel: 'Careem', date: '2026-10-01', amount: 3081.85, to: 'EI' }, { id: '2', channel: 'Careem', date: '2026-10-03', amount: 1109.4, to: 'EI' }, { id: '3', channel: 'Deliveroo', date: '2026-10-07', amount: 10528.09, to: 'EI' }] });
    const c2 = rows.find(r => r.id === 'zp-2');
    assert.deepStrictEqual([c2.periodFrom, c2.periodTo, c2.received], ['2026-10-02', '2026-10-03', 1109.4]);
    rows.forEach(r => assert.strictEqual(E.cleanRow('acct', 'payouts', r).error, undefined));
  });
  await t('zoho sync: bill lines are read incrementally, capped, and months kept complete', async () => {
    const mem = {}; let calls = 0;
    const io = { readDoc: async k => (k in mem ? JSON.parse(JSON.stringify(mem[k])) : null), writeDoc: async (k, d) => { mem[k] = JSON.parse(JSON.stringify(d)); } };
    const list = [1, 2, 3].map(i => ({ bill_id: i, date: `2026-11-0${i}`, status: 'paid', last_modified_time: 'v1', vendor_name: 'V', bill_number: 'B' + i }))
      .concat([{ bill_id: 4, date: '2026-11-04', status: 'draft', last_modified_time: 'v1' }]);
    const zget = async p => { calls++; const id = +p.split('/').pop(); return { bill: Object.assign({}, list.find(b => b.bill_id === id), { line_items: [{ name: 'Milk', quantity: 2, unit: 'L', rate: 5, item_total: 10, account_name: 'Cost of Goods Sold' }] }) }; };
    let r = await ZF.syncBillLines({ zget, io, allBills: list, perRun: 2 });
    assert.strictEqual(r.fetched, 2); assert.strictEqual(r.pending, 1);
    assert.strictEqual(mem['zoho_proc_2026-11.json'].complete, false);
    r = await ZF.syncBillLines({ zget, io, allBills: list, perRun: 2 });
    assert.strictEqual(r.fetched, 1); assert.strictEqual(r.pending, 0);
    assert.strictEqual(mem['zoho_proc_2026-11.json'].complete, true);
    assert.strictEqual(Object.keys(mem['zoho_proc_2026-11.json'].bills).length, 3); // the draft is not read
    // Stamps move only for months rewritten.
    const stamp = mem['zoho_bills_state.json'].monthStamps['2026-11'];
    assert.ok(stamp > 0);
    await ZF.syncBillLines({ zget, io, allBills: list, perRun: 5 });
    assert.strictEqual(mem['zoho_bills_state.json'].monthStamps['2026-11'], stamp);
    // Nothing new: no calls. A changed bill is read again; a deleted one leaves.
    calls = 0; await ZF.syncBillLines({ zget, io, allBills: list, perRun: 5 }); assert.strictEqual(calls, 0);
    list[0].last_modified_time = 'v2'; list.splice(1, 1);
    await ZF.syncBillLines({ zget, io, allBills: list, perRun: 5 });
    assert.strictEqual(calls, 1);
    assert.deepStrictEqual(Object.keys(mem['zoho_proc_2026-11.json'].bills).sort(), ['1', '3']);
    assert.strictEqual(mem['zoho_proc_2026-11.json'].bills['1'].modified, 'v2');
  });
  await t('zoho sync: a bill missing from its month document is read again; a held lock skips the run', async () => {
    const mem = {}; let calls = 0;
    const io = { readDoc: async k => (k in mem ? JSON.parse(JSON.stringify(mem[k])) : null), writeDoc: async (k, d) => { mem[k] = JSON.parse(JSON.stringify(d)); } };
    const list = [1, 2].map(i => ({ bill_id: i, date: '2026-07-0' + i, status: 'paid', last_modified_time: 'v1' }));
    const zget = async p => { calls++; const id = +p.split('/').pop(); return { bill: Object.assign({}, list.find(b => b.bill_id === id), { line_items: [] }) }; };
    await ZF.syncBillLines({ zget, io, allBills: list });
    assert.strictEqual(calls, 2);
    delete mem['zoho_proc_2026-07.json'].bills['2']; // lost by a concurrent write
    calls = 0;
    const r = await ZF.syncBillLines({ zget, io, allBills: list });
    assert.strictEqual(r.healed, 1); assert.strictEqual(calls, 1);
    assert.deepStrictEqual(Object.keys(mem['zoho_proc_2026-07.json'].bills).sort(), ['1', '2']);
    assert.strictEqual(mem['zoho_proc_2026-07.json'].complete, true);
    const busy = Object.assign({}, io, { withLock: async () => { throw new Error('Jaddaf data is being updated by another request; try again in a minute'); } });
    assert.deepStrictEqual(await ZF.syncBillLines({ zget, io: busy, allBills: list }), { skipped: true });
  });
  await t('procurement: misspelt items, lump sums by supplier, kitchen from the Zoho location, PO not yet invoiced', () => {
    const cat = n => E.zohoLineCategory({ name: n, account: 'Cost of Goods Sold' });
    assert.strictEqual(cat('EGGPLANT 5KG'), 'Vegetables & Fruit', 'eggplant is not an egg');
    assert.strictEqual(cat('EGGS 30 PCS'), 'Dairy');
    assert.strictEqual(cat('WATERMELON'), 'Vegetables & Fruit', 'watermelon is not water');
    assert.strictEqual(cat('MINERAL WATER 500ML X 24'), 'Beverages');
    assert.strictEqual(cat('CABAGE WHITE'), 'Vegetables & Fruit');
    assert.strictEqual(cat('BABY SPIANACH 125GM'), 'Vegetables & Fruit');
    assert.strictEqual(cat('KINGSWAY WHITE QUINAO'), 'Dry Goods');
    assert.strictEqual(cat('WHEAT BRAN'), 'Dry Goods');
    assert.strictEqual(cat('Brand new item'), 'Other Food');
    // A drink or processed word outranks the produce or meat word in the same name.
    for (const n of ['MIRINDA ORANGE 300ML', 'MOUNTAIN DEW 300ML', 'FRESH ORANGE JUICE']) assert.strictEqual(cat(n), 'Beverages', n);
    for (const n of ['LAMBWESTON STEALTH FRIES SKIN OFF 9MM-2.5 KGS', 'OLIVE OIL - EXTRA VIRGIN (AFRIN) 5Ltr X 2', 'POTATO BUN 4 INCH MARTINS', 'CORN FLOUR', 'GARLIC POWDER', "Nando's Hot Peri-Peri Sauce, 250 ml"]) assert.strictEqual(cat(n), 'Dry Goods', n);
    assert.strictEqual(cat('LAMB SHOULDER'), 'Meat & Poultry');
    assert.strictEqual(cat('SANITIZED BASIL LEAVES'), 'Vegetables & Fruit', 'sanitized produce is food');
    assert.strictEqual(cat('HAND SANITIZER 5L'), 'Cleaning & Disposables');
    assert.strictEqual(cat('PET BOTTLE 330 ML 170PCS'), 'Packaging');
    assert.strictEqual(cat('TAJMAHAL SAFFRON - 4GM - SPAIN'), 'Dry Goods');
    assert.strictEqual(cat('MANGO EGYPT'), 'Vegetables & Fruit');
    assert.strictEqual(cat('CHICK PEAS'), 'Dry Goods');
    assert.strictEqual(cat('Wet Wips Large size (White Color)'), 'Cleaning & Disposables');
    // Uniforms and equipment booked to cost of goods: their own line, out of food cost, an expense instead.
    const nfBill = { id: 'nf', date: '2026-12-10', vendor: 'AL BARAKAH  UNIFORMS', number: 'U1', lines: [{ name: 'PANTS', account: 'Cost of Goods Sold', total: 2300, quantity: 10, rate: 230 }, { name: 'CHICKEN BREAST', account: 'Cost of Goods Sold', total: 100, quantity: 10, rate: 10 }] };
    const nfP = E.zohoBillToPurchases(nfBill);
    assert.strictEqual(nfP[0].category, E.NONFOOD_CAT);
    assert.strictEqual(nfP[1].category, 'Meat & Poultry', 'a food name stays food whoever sells it');
    const nfC = E.cogs({ '2026-12': { purchases: nfP, stock: [] } }, '2026-12-01', '2026-12-31', 'All');
    close(nfC.total, 2400); close(nfC.foodCogs, 100);
    const nfX = E.nonFoodExpenseRows(nfP, '2026-12-01', '2026-12-31', ['Motor City']);
    assert.strictEqual(nfX.length, 1); assert.strictEqual(nfX[0].category, 'Office & Supplies'); close(nfX[0].amount, 2300);
    assert.strictEqual(E.nonFoodExpenseRows(nfP, '2026-12-01', '2026-12-31', ['Jaddaf']).length, 0);
    // Cleaning supplies are not a cost of goods either, so they are an expense too (never lost from profit).
    const clP = E.zohoBillToPurchases({ id: 'cl', date: '2026-12-11', vendor: 'SNH', number: 'C1', lines: [{ name: 'DISH WASH LIQUID', account: 'Cost of Goods Sold', total: 80, quantity: 2, rate: 40 }] });
    assert.strictEqual(clP[0].category, 'Cleaning & Disposables');
    close(E.nonFoodExpenseRows(clP, '2026-12-01', '2026-12-31', null)[0].amount, 80);
    const rows = [
      { supplier: 'Gulf Bagel Factory LLC', item: 'Plain bagel', category: 'Dry Goods', qty: 10, unitCost: 3 },
      { supplier: 'Gulf Bagel Factory LLC', item: 'Cream cheese', category: 'Dairy', qty: 1, unitCost: 5 },
      { supplier: 'Gulf Bagel Factory LLC', item: 'COGS', category: 'Other Food', qty: 1, unitCost: 200 },
      { supplier: 'Unknown LLC', item: 'COGS', category: 'Other Food', qty: 1, unitCost: 50 },
      { supplier: 'Gulf Bagel Factory LLC', item: 'Odd thing', category: 'Other Food', qty: 1, unitCost: 9 }
    ];
    const out = E.applySupplierCategory(rows, E.supplierCategories(rows));
    assert.strictEqual(out[2].category, 'Dry Goods'); assert.strictEqual(out[2].catBy, 'supplier');
    assert.strictEqual(out[3].category, 'Other Food');            // no itemised history
    assert.strictEqual(out[4].category, 'Other Food');            // itemised lines keep theirs
    assert.strictEqual(rows[2].category, 'Other Food');           // input untouched
    assert.strictEqual(E.zohoBranch('Cost of Goods Sold', 'Smash & Stack - J'), 'Jaddaf');
    assert.strictEqual(E.zohoBranch('COGS-Al Jaddaf', 'Manakeesh Corner - MC'), 'Jaddaf');
    assert.strictEqual(E.zohoBranch('Cost of Goods Sold', 'Manakeesh Corner - MC'), 'Motor City');
    assert.strictEqual(E.zohoBranch('Cost of Goods Sold', 'Smash & Stack'), 'Motor City');
    const nk = E.zohoNoKitchen([{ location_name: 'Smash & Stack', total: 100, status: 'paid' }, { location_name: 'Smash & Stack - J', total: 5, status: 'open' }, { location_name: 'X', total: 7, status: 'void' }]);
    assert.strictEqual(nk.count, 1); assert.strictEqual(nk.amount, 100);
    const po = { total: 105, lines: [{ qty: 2, rate: 25, billed: 2 }, { qty: 2, rate: 25, billed: 0 }] };
    assert.strictEqual(E.poUnbilled(po), 52.5);
    assert.strictEqual(E.poUnbilled({ total: 80, lines: null }), 80);
    assert.strictEqual(E.poUnbilled({ total: 80, lines: [{ qty: 1, rate: 10, billed: 1 }] }), 0);
    assert.ok(E.poIsDraft({ status: 'draft' })); assert.ok(!E.poIsDraft({ status: 'open' }));
    // Delivered = received or billed; late counts only lines with neither.
    const po2 = { total: 105, lines: [{ qty: 2, rate: 25, received: 2, billed: 0 }, { qty: 2, rate: 25, received: 0, billed: 1 }] };
    assert.strictEqual(E.poUndelivered(po2), 26.25);
    assert.strictEqual(E.poReceivedNotBilled(po2), 52.5);
    assert.strictEqual(E.poUndelivered(Object.assign({}, po2, { received: 'received' })), 0);
    assert.strictEqual(E.poUndelivered({ total: 80, lines: null }), 80);
  });
  await t('zoho sync: the daily cap and a 429 stop the reading', async () => {
    const mem = { 'zoho_bills_state.json': { bills: {}, day: new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10), calls: ZF.PER_DAY - 1 } };
    const io = { readDoc: async k => mem[k] || null, writeDoc: async (k, d) => { mem[k] = d; } };
    const list = [1, 2, 3].map(i => ({ bill_id: i, date: '2026-11-01', status: 'open', last_modified_time: 'v' }));
    let n = 0; const zget = async () => { n++; return { bill: { bill_id: n, date: '2026-11-01', line_items: [] } }; };
    const r = await ZF.syncBillLines({ zget, io, allBills: list });
    assert.strictEqual(n, 1); assert.strictEqual(r.pending, 2);
    const mem2 = {}; const io2 = { readDoc: async k => mem2[k] || null, writeDoc: async (k, d) => { mem2[k] = d; } };
    let m = 0; const z429 = async () => { m++; throw new Error('Zoho 429 /bills: exceeded the maximum number of requests per minute'); };
    const r2 = await ZF.syncBillLines({ zget: z429, io: io2, allBills: list });
    assert.strictEqual(m, 1); assert.ok(/429/.test(r2.error));
  });
  await t('zoho sync: payouts read transfers out of the aggregator accounts', async () => {
    const mem = {}; const io = { readDoc: async k => mem[k] || null, writeDoc: async (k, d) => { mem[k] = d; } };
    const zget = async (p, q) => ({ banktransactions: q.account_id === 'c' ? [
      { transaction_id: 't1', date: '2026-10-01', transaction_type: 'transfer_fund', debit_or_credit: 'credit', amount: 3081.85, offset_account_name: 'EI - 8601 - AED' },
      { transaction_id: 't2', date: '2026-10-02', transaction_type: 'customer_payment', debit_or_credit: 'debit', amount: 811.5 },
      { transaction_id: 't3', date: '2026-10-07', transaction_type: 'expense', debit_or_credit: 'credit', amount: 1065.22 }] : [], page_context: { has_more_page: false } });
    await ZF.syncPayouts({ zget, io, bankAccounts: [{ account_id: 'c', account_name: 'Careem Deliveries A/c', account_type: 'bank' }, { account_id: 'x', account_name: 'EI - 8601 - AED', account_type: 'bank' }] });
    assert.deepStrictEqual(mem['zoho_payouts.json'].transfers.map(t => [t.channel, t.amount]), [['Careem', 3081.85]]);
    assert.strictEqual(mem['zoho_payouts.json'].lastActivity.Careem, '2026-10-07');
    assert.ok((await ZF.syncPayouts({ zget, io, bankAccounts: [] })).skipped); // within 6 hours
  });
  await t('zoho sync: payouts read every page up to the 50,000 cap (past the old 1,000)', async () => {
    const mem = {}; const io = { readDoc: async k => mem[k] || null, writeDoc: async (k, d) => { mem[k] = d; } };
    let calls = 0;
    // Seven full pages of 200 for the Careem account, then no more.
    const zget = async (p, q) => { if (q.account_id !== 'c') return { banktransactions: [], page_context: { has_more_page: false } }; calls++;
      const rows = Array.from({ length: 200 }, (_, i) => ({ transaction_id: `t${q.page}-${i}`, date: '2026-10-07', transaction_type: 'customer_payment', debit_or_credit: 'debit', amount: 1 }));
      return { banktransactions: rows, page_context: { has_more_page: q.page < 7 } }; };
    await ZF.syncPayouts({ zget, io, force: true, budgetMs: 60000, bankAccounts: [{ account_id: 'c', account_name: 'Careem Deliveries A/c', account_type: 'bank' }] });
    assert.strictEqual(calls, 7);
    assert.deepStrictEqual(mem['zoho_payouts.json'].truncated, []);
    assert.strictEqual(mem['zoho_payouts.json'].declared[0].n, 1400);
  });
  await t('zoho sync: an account with more than the cap is reported as truncated', async () => {
    const mem = {}; const io = { readDoc: async k => mem[k] || null, writeDoc: async (k, d) => { mem[k] = d; } };
    const zget = async (p, q) => ({ banktransactions: [{ transaction_id: 'x' + q.page, date: '2026-10-07', transaction_type: 'expense', debit_or_credit: 'credit', amount: 1 }], page_context: { has_more_page: true } });
    await ZF.syncPayouts({ zget, io, force: true, budgetMs: 60000, bankAccounts: [{ account_id: 'c', account_name: 'Careem Deliveries A/c', account_type: 'bank' }] });
    assert.deepStrictEqual(mem['zoho_payouts.json'].truncated, ['Careem']);
  });
  await t('zoho sync: a read that passes its time budget keeps the previous payouts', async () => {
    const mem = { 'zoho_payouts.json': { transfers: [{ id: 'old' }], lastActivity: { Careem: '2026-09-01' }, checkedAt: 1 } };
    const io = { readDoc: async k => mem[k] || null, writeDoc: async (k, d) => { mem[k] = d; } };
    const zget = async () => ({ banktransactions: [], page_context: { has_more_page: false } });
    await assert.rejects(() => ZF.syncPayouts({ zget, io, force: true, budgetMs: 0, bankAccounts: [{ account_id: 'c', account_name: 'Careem Deliveries A/c', account_type: 'bank' }] }), /passed 0 s/);
    assert.deepStrictEqual(mem['zoho_payouts.json'].transfers, [{ id: 'old' }]);
  });
  await t('zoho sync: a recent read that gets the whole history back stores each day and transfer once', async () => {
    const old = { id: 't1', channel: 'Careem', date: '2026-01-05', amount: 100, to: 'EI', account: 'Careem Deliveries A/c' };
    const day = { date: '2026-01-06', tender: 'Careem', amount: 50, n: 1 };
    // Stored copies from earlier runs, and a full read a day ago so this run is a recent read.
    const mem = { 'zoho_payouts.json': { transfers: [old, old, old], declared: [day, day], lastActivity: {}, checkedAt: Date.now() - 86400e3, fullAt: Date.now() - 86400e3 } };
    const io = { readDoc: async k => mem[k] || null, writeDoc: async (k, d) => { mem[k] = d; } };
    const today = new Date().toISOString().slice(0, 10);
    const zget = async () => ({ banktransactions: [
      { transaction_id: 't1', date: '2026-01-05', transaction_type: 'transfer_fund', debit_or_credit: 'credit', amount: 100 },
      { transaction_id: 'd1', date: '2026-01-06', transaction_type: 'customer_payment', debit_or_credit: 'debit', amount: 50 },
      { transaction_id: 't9', date: today, transaction_type: 'transfer_fund', debit_or_credit: 'credit', amount: 7 }], page_context: { has_more_page: false } });
    const acc = [{ account_id: 'c', account_name: 'Careem Deliveries A/c', account_type: 'bank' }];
    for (let i = 0; i < 2; i++) await ZF.syncPayouts({ zget, io, force: true, budgetMs: 60000, bankAccounts: acc });
    const doc = mem['zoho_payouts.json'];
    assert.ok(doc.readFrom);
    assert.deepStrictEqual(doc.transfers.map(t => t.id), ['t1', 't9']);
    assert.deepStrictEqual(doc.declared, [day]);
  });
  await t('zoho sync: after a full read, payouts read only the recent 60 days and keep older rows', async () => {
    const now = Date.now(), day = 864e5, iso = ms => new Date(ms).toISOString().slice(0, 10);
    const old = { id: 'old', channel: 'Careem', date: '2026-01-05', amount: 10 }, recentOld = { id: 'r1', channel: 'Careem', date: iso(now - 10 * day), amount: 20 };
    const mem = { 'zoho_payouts.json': { transfers: [old, recentOld], declared: [{ date: '2026-01-05', tender: 'Careem', amount: 5, n: 1 }], lastActivity: { Careem: iso(now - 10 * day) }, checkedAt: now - 7 * 3600e3, fullAt: now - 2 * day } };
    const io = { readDoc: async k => mem[k] || null, writeDoc: async (k, d) => { mem[k] = d; } };
    const asked = [];
    const zget = async (p, q) => { asked.push(q.date_start); return { banktransactions: q.account_id === 'c' ? [
      { transaction_id: 'r2', date: iso(now - day), transaction_type: 'transfer_fund', debit_or_credit: 'credit', amount: 30 }] : [], page_context: { has_more_page: false } }; };
    const r = await ZF.syncPayouts({ zget, io, bankAccounts: [{ account_id: 'c', account_name: 'Careem Deliveries A/c', account_type: 'bank' }] });
    assert.strictEqual(r.readFrom, iso(now - 7 * 3600e3 - 60 * day), 'read from 60 days before the last check');
    assert.ok(asked.every(d => d === r.readFrom));
    const doc = mem['zoho_payouts.json'];
    // r1 was inside the window and not returned again: Zoho no longer has it; old stays; r2 is new.
    assert.deepStrictEqual(doc.transfers.map(t => t.id), ['old', 'r2']);
    assert.deepStrictEqual(doc.declared.map(d => d.date), ['2026-01-05']);
    assert.strictEqual(doc.fullAt, mem['zoho_payouts.json'].fullAt);
    // A full read that runs out of time is not tried again for a week.
    mem['zoho_payouts.json'] = { ...doc, fullAt: now - 8 * day, checkedAt: 1 };
    await assert.rejects(() => ZF.syncPayouts({ zget, io, force: true, budgetMs: 0, bankAccounts: [{ account_id: 'c', account_name: 'Careem Deliveries A/c', account_type: 'bank' }] }), /passed 0 s/);
    assert.ok(mem['zoho_payouts.json'].fullTriedAt >= now, 'full attempt recorded');
    asked.length = 0;
    const r3 = await ZF.syncPayouts({ zget, io, force: true, bankAccounts: [{ account_id: 'c', account_name: 'Careem Deliveries A/c', account_type: 'bank' }] });
    assert.ok(r3.readFrom, 'the next run reads the recent window only');
  });
  await t('VAT-inclusive bill: lines already ex-VAT are not divided again (SNH 202612-404538)', async () => {
    // Zoho: sub-total 537 (ex-VAT) = the sum of the line totals; the rate carries the 5%.
    const bill = { id: 'snh', date: '2026-12-02', vendor: 'SNH', inclusive: true, subTotal: 537, location: 'Motor City', lines: [
      { total: 30, tax: 5, account: 'Cost of Goods Sold', qty: 10, rate: 3.15, name: 'Packing bag' },
      { total: 140, tax: 5, account: 'Cost of Goods Sold', qty: 2, rate: 73.5, name: 'Box' },
      { total: 82, tax: 5, account: 'Cost of Goods Sold', qty: 1, rate: 86.1, name: 'Tray' },
      { total: 220, tax: 5, account: 'Cost of Goods Sold', qty: 1, rate: 231, name: 'Lid' },
      { total: 65, tax: 5, account: 'Cost of Goods Sold', qty: 1, rate: 68.25, name: 'Cup' }] };
    const sum = E.zohoBillToPurchases(bill).reduce((s, r) => s + r.qty * r.unitCost, 0);
    assert.ok(Math.abs(sum - 537) < 0.01, 'purchases ' + sum + ' should equal the sub-total 537');
  });
  await t('VAT-inclusive bill whose lines carry VAT is still divided (sub-total = lines / 1.05)', async () => {
    const bill = { id: 'g', date: '2026-12-03', vendor: 'Gross Co', inclusive: true, subTotal: 150, location: 'Motor City', lines: [
      { total: 105, tax: 5, account: 'Cost of Goods Sold', qty: 1, rate: 105, name: 'Meat' },
      { total: 52.5, tax: 5, account: 'Cost of Goods Sold', qty: 1, rate: 52.5, name: 'Rice' }] };
    const sum = E.zohoBillToPurchases(bill).reduce((s, r) => s + r.qty * r.unitCost, 0);
    assert.ok(Math.abs(sum - 150) < 0.01, 'purchases ' + sum + ' should equal the sub-total 150');
  });
  await t('zoho sync: daily sales booked per tender become declared reconciliation lines', async () => {
    const mem = {}; const io = { readDoc: async k => mem[k] || null, writeDoc: async (k, d) => { mem[k] = d; } };
    const tx = {
      c: [{ date: '2026-10-02', transaction_type: 'customer_payment', debit_or_credit: 'debit', amount: 811.5 },
        { date: '2026-10-02', transaction_type: 'customer_payment', debit_or_credit: 'debit', amount: 88.5 },
        { date: '2026-10-03', transaction_type: 'transfer_fund', debit_or_credit: 'credit', amount: 900 }],
      k: [{ date: '2026-09-30', transaction_type: 'customer_payment', debit_or_credit: 'debit', amount: 121 }],
      p: [{ date: '2026-10-01', transaction_type: 'vendor_payment', debit_or_credit: 'credit', amount: 50 }]
    };
    const zget = async (p, q) => ({ banktransactions: tx[q.account_id] || [], page_context: { has_more_page: false } });
    await ZF.syncPayouts({ zget, io, force: true, bankAccounts: [
      { account_id: 'c', account_name: 'Careem Deliveries A/c', account_type: 'bank' },
      { account_id: 'k', account_name: 'Cash A/c', account_type: 'bank' },
      { account_id: 'p', account_name: 'Petty Cash', account_type: 'bank' }] });
    const doc = mem['zoho_payouts.json'];
    assert.deepStrictEqual(doc.declared.map(d => [d.date, d.tender, d.amount, d.n]), [['2026-09-30', 'Cash', 121, 1], ['2026-10-02', 'Careem', 900, 2]]);
    assert.strictEqual(doc.transfers.length, 1); // Cash A/c and Petty Cash are not payouts
    const rows = E.zohoReconRows(doc);
    assert.deepStrictEqual(rows.map(r => [r.date, r.tender, r.declared, r.location, r.readOnly]), [['2026-09-30', 'Cash', 121, 'Motor City', true], ['2026-10-02', 'Careem', 900, 'Motor City', true]]);
    rows.forEach(r => assert.strictEqual(E.cleanRow('acct', 'recon', r).error, undefined));
    assert.strictEqual(E.zohoReconLastDay(doc), '2026-10-02');
  });
  await t('items: strict name matching across suppliers', () => {
    const k = E.itemKey;
    assert.strictEqual(k('CHICKEN WINGS'), k('Chicken Wings'));
    assert.strictEqual(k('CHICKEN NUGGETS 400GM'), k('CHICKEN NUGGETS'));
    assert.strictEqual(k('Tomatoes'), k('TOMATO'));
    assert.strictEqual(k('Chick Peas'), k('CHICK PEA'));
    assert.strictEqual(k('French Sub Roll 110g (x20)'), k('FRENCH SUB ROLL'));
    assert.notStrictEqual(k('Cherry Tomato'), k('Tomato'));
    assert.notStrictEqual(k('Kashkaval Cheese'), k('Akkawi Cheese'));
    assert.strictEqual(k('MAXI ROLL 2ply 1X6'), 'maxi roll ply');
    assert.strictEqual(k('Glass'), 'glass');
    ['COGS', 'Packaging', 'Cost of Goods Sold', '(no description)', 'Packaging Materials'].forEach(n => assert.ok(E.isGenericLine({ item: n }), n));
    assert.ok(!E.isGenericLine({ item: 'Packaging Box 750ml' }));
  });
  await t('items: catalogue per unit and supplier, price history, all time vs range', () => {
    const p = (date, supplier, item, qty, unit, unitCost, inv = '') => ({ date, supplier, item, qty, unit, unitCost, invoiceNo: inv, category: 'Meat & Poultry', location: 'Motor City' });
    const rows = [
      p('2026-10-01', 'Meat Co', 'CHICKEN NUGGETS', 10, 'kg', 20),
      p('2026-10-15', 'Meat Co', 'Chicken Nuggets', 10, 'KG', 22),
      p('2026-11-02', 'Diamond', 'Chicken Nuggets', 5, 'kg', 21),
      p('2026-11-03', 'Diamond', 'CHICKEN NUGGETS 400GM', 40, 'unit', 9),
      p('2026-11-20', 'Meat Co', 'CHICKEN NUGGETS', 10, 'kg', 23),
      p('2026-11-21', 'X', 'COGS', 1, 'unit', 500)
    ];
    const c = E.itemCatalog(rows, '2026-11-01', '2026-11-30');
    assert.strictEqual(c.items.length, 1);
    assert.deepStrictEqual([c.generic.lines, c.generic.spendAll, c.generic.spendRange], [1, 500, 500]);
    const it = c.items[0];
    assert.strictEqual(it.supplierCount, 2);
    const kg = it.units.find(u => u.unit === 'kg'), un = it.units.find(u => u.unit === 'unit · 400g');
    // Units are never mixed.
    assert.deepStrictEqual([kg.qtyAll, kg.qtyRange, kg.spendAll, kg.spendRange], [35, 15, 200 + 220 + 105 + 230, 105 + 230]);
    assert.deepStrictEqual([un.qtyAll, un.spendAll], [40, 360]);
    // First vs latest per unit, across suppliers.
    assert.deepStrictEqual([kg.first.price, kg.latest.price], [20, 23]);
    close(kg.change, 0.15);
    // Cheapest vs dearest: each supplier's latest price in the unit.
    assert.deepStrictEqual([kg.cheapest.supplier, kg.cheapest.price, kg.dearest.supplier, kg.dearest.price], ['Diamond', 21, 'Meat Co', 23]);
    assert.deepStrictEqual([un.cheapest.supplier, un.dearest.supplier], ['Diamond', 'Diamond']);
    // Supplier rows per unit.
    const mc = it.suppliers.find(s => s.supplier === 'Meat Co');
    assert.deepStrictEqual([mc.buys, mc.qtyAll, mc.min, mc.max, mc.first.price, mc.latest.price], [3, 30, 20, 23, 20, 23]);
    close(mc.avg, 650 / 30);
    // History: change vs the same supplier's previous buy in the same unit only.
    const h = it.history; // newest first
    assert.strictEqual(h[0].supplier, 'Meat Co'); close(h[0].change, (23 - 22) / 22);
    const dUnit = h.find(r => r.supplier === 'Diamond' && r.unit === 'unit · 400g'); assert.strictEqual(dUnit.change, null);
    const dKg = h.find(r => r.supplier === 'Diamond' && r.unit === 'kg'); assert.strictEqual(dKg.change, null); // first Diamond kg buy
    assert.strictEqual(it.names.length, 3);
  });
  await t('items: different pack sizes are never priced against each other', () => {
    assert.strictEqual(E.packOf('VACUUM BAG 20*30'), '20x30');
    assert.strictEqual(E.packOf('AFRIN OLIVE OIL 5LITER'), E.packOf('AFRIN OLIVE OIL 5 L'));
    assert.strictEqual(E.packOf('CLEAR SOUFFLE CUP 2 OZ'), '2oz');
    assert.strictEqual(E.packOf('CHICKEN WINGS'), '');
    const p = (date, item, unitCost) => ({ date, supplier: 'S', item, qty: 100, unit: 'pcs', unitCost, category: 'Packaging', location: 'Motor City' });
    const c = E.itemCatalog([p('2026-11-01', 'VACUUM BAG 20*30', 0.2), p('2026-11-05', 'VACUUM BAG 40*50', 0.5), p('2026-11-09', 'VACUUM BAG 20*30', 0.22)]);
    const it = c.items[0];
    assert.strictEqual(c.items.length, 1);
    assert.deepStrictEqual(it.units.map(u => u.unit).sort(), ['pcs · 20x30', 'pcs · 40x50']);
    const small = it.units.find(u => u.unit === 'pcs · 20x30');
    close(small.change, 0.1); // 0.20 -> 0.22, not 0.20 -> 0.50
    const h = it.history.find(r => r.unit === 'pcs · 40x50');
    assert.strictEqual(h.change, null);
  });
  await t('zoho: P&L accounts by section, nested groups flattened', () => {
    const tree = [{ name: 'Gross Profit', account_transactions: [{ name: 'Cost of Goods Sold', total: 63117.78, account_transactions: [{ name: 'Cost of Goods Sold', total: 57274.18 }, { name: 'Packaging Materials', total: 5761.1 }] }] },
      { name: 'Operating Profit', account_transactions: [{ name: 'Operating Expense', total: 3953.43, account_transactions: [{ name: 'Freelance Fee', total: 3000 }, { name: 'Utilities-Al Jaddaf', total: 1063.43 }, { name: 'Purchase Discounts', total: -110 }] }] }];
    const a = ZF.plAccounts(tree);
    assert.strictEqual(a.cogs.length, 2); assert.strictEqual(a.opex.length, 3); assert.deepStrictEqual(a.nonop, []);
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
    assert.ok(ok.json.index.acct.stamps['2026-12'] > 0); // open pages refetch months whose stamp moved
    const got = await handle({ method: 'GET', query: { book: 'acct', from: '2026-11', to: '2026-12' } }, io);
    assert.strictEqual(got.json.months['2026-11'], null);
    assert.strictEqual(got.json.months['2026-12'].expenses[0].amount, 5000);
    assert.strictEqual((await handle({ method: 'GET', query: { book: 'acct', from: '2025-01', to: '2026-12' } }, io)).status, 400);
    const del = await handle({ method: 'POST', query: {}, body: { book: 'acct', month: '2026-12', section: 'expenses', op: 'delete', ids: [id] } }, io);
    assert.strictEqual(del.json.doc.expenses.length, 0);
    assert.strictEqual(del.json.index.acct.months['2026-12'], undefined);
  });
  await t('API handler: Zoho state carries month stamps and the payouts time', async () => {
    const docs = { 'zoho_bills_state.json': { total: 10, pending: 2, lastRun: 5, calls: 3, monthStamps: { '2026-11': 77 } }, 'zoho_payouts.json': { checkedAt: 99, transfers: [] } };
    const r = await handle({ method: 'GET', query: { zoho: 'state' } }, { readZoho: async k => docs[k] || null });
    assert.deepStrictEqual([r.json.monthStamps['2026-11'], r.json.payoutsAt, r.json.pending], [77, 99, 2]);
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

  await t('"Other" says what is in it: expense categories, depreciation, Other Food reasons', () => {
    const cat = n => E.zohoAccountCategory(n);
    assert.strictEqual(cat('Software Subscription'), 'IT & Software');
    assert.strictEqual(cat('Administrative & Professional Expenses'), 'Professional & Legal');
    assert.strictEqual(cat('Legal Fee'), 'Professional & Legal');
    assert.strictEqual(cat('Insurance Expense'), 'Insurance');
    assert.strictEqual(cat('Office Supplies-Al Jaddaf'), 'Office & Supplies');
    assert.strictEqual(cat('Uniform Expense'), 'Office & Supplies');
    assert.strictEqual(cat('Automobile Expense'), 'Vehicle');
    assert.strictEqual(cat('IT and Internet Expenses'), 'Utilities');
    assert.strictEqual(cat('Bank Fees and Charges'), 'Licences & Fees');
    assert.strictEqual(cat('Purchase Discounts'), null, 'already a credit line on the bill');
    assert.strictEqual(cat('Salaries - Gratuity'), null, 'a provision, from HR');
    // Depreciation is below EBITDA: never an expense row, never estimated.
    assert.strictEqual(cat('Depreciation Expense - Fit-Out'), null);
    assert.ok(!E.isRecurringAccount('Depreciation Expense - Kitchen Equipment'));
    const tr = [{ key: '2026-08', accounts: { opex: [{ name: 'Depreciation Expense - Fit-Out', amount: 2600 }, { name: 'Software Subscription', amount: 100 }] } }];
    const rows = E.zohoExpenseRows(tr, '2026-08-01', '2026-08-31', '2026-12-08', ['Motor City', 'Jaddaf']);
    assert.deepStrictEqual(rows.filter(r => !r.estimated).map(r => r.category), ['IT & Software']);
    assert.strictEqual(E.recurringEstimates(tr.concat([{ key: '2026-09', accounts: { opex: [] } }]), '2026-09').filter(e => /deprec/i.test(e.name)).length, 0);
    E.EXPENSE_CATS.forEach(c => assert.ok(E.validateSettings(Object.assign(E.defaultSettings(), { budget: { [c]: 100 } })) == null, c));
    // Supplier summary lines name no items, so they take the supplier's usual group.
    ['FOODSTUFF SUPPLY (SEE SOURCE INVOICE)', 'FOODSTUFF SUPPLY PER VENDOR SOA (PO-362)', 'BALANCE OF INVOICE LINES PER ATTACHED INVOICE'].forEach(n => assert.ok(E.isGenericLine({ item: n }), n));
    assert.ok(!E.isGenericLine({ item: 'Chicken Breast 2kg' }));
    const line = (name, account = 'Cost of Goods Sold') => E.zohoBillToPurchases({ id: 'b', date: '2026-11-02', vendor: 'V', number: '1', lines: [{ name, account, total: 10, qty: 1 }] })[0];
    assert.strictEqual(line('KNORR HICKORY BBQ SAUSE 2 LTR').category, 'Dry Goods');
    assert.strictEqual(line('KIWI').category, 'Vegetables & Fruit');
    assert.strictEqual(line('CTLRY PACK BLK').category, 'Packaging');
    assert.strictEqual(line('BAKING SHEET').category, 'Cleaning & Disposables');
    const sup = [line('FOODSTUFF SUPPLY (SEE SOURCE INVOICE)'), Object.assign(line('Chicken Breast'), { id: 'x2' })];
    const moved = E.applySupplierCategory(sup, E.supplierCategories(sup));
    assert.strictEqual(moved[0].category, 'Meat & Poultry'); assert.strictEqual(moved[0].catBy, 'supplier');
    const R = E.OTHER_FOOD_REASONS;
    assert.strictEqual(E.otherFoodReason({ item: 'COGS', supplier: 'Bahar Oman' }), R[0]);
    assert.strictEqual(E.otherFoodReason({ item: 'FREIGHT TRNSPORT CHG' }), R[1]);
    assert.strictEqual(E.otherFoodReason({ item: 'ADJUSTMENT TO AGREE TO INVOICE (AED 803.)' }), R[1]);
    assert.strictEqual(E.otherFoodReason({ item: 'AMC - SECURITY AND SAFETY EQUIPMENT' }), R[2]);
    assert.strictEqual(E.otherFoodReason({ item: 'COGS', supplier: 'AL BARAKAH UNIFORMS' }), R[2]);
    assert.strictEqual(E.otherFoodReason({ item: 'MIR ORG 300CS' }), R[3]);
  });

  await t('recurring monthly costs: estimated when Zoho has not booked them', () => {
    const tr = [
      { key: '2026-08', accounts: { opex: [{ name: 'Rent Expense', amount: 16666.67 }, { name: 'Rent Expense-Al Jaddaf', amount: 10000 }, { name: 'Insurance Expense', amount: 800 }, { name: 'Advertising And Marketing', amount: 14000 }, { name: 'Salaries and Employee Wages', amount: 35000 }] } },
      { key: '2026-09', accounts: { opex: [{ name: 'Rent Expense', amount: 16666.67 }, { name: 'Rent Expense-Al Jaddaf', amount: 10000 }, { name: 'Insurance Expense', amount: 600 }] } },
      { key: '2026-10', accounts: { opex: [{ name: 'Freelance Fee', amount: 3000 }] } },
      { key: '2026-11', accounts: { opex: [{ name: 'Rent Expense', amount: 17000 }] } }
    ];
    const est = E.recurringEstimates(tr, '2026-11');
    assert.deepStrictEqual(est.map(e => [e.name, e.amount]).sort(), [['Insurance Expense', 700], ['Rent Expense-Al Jaddaf', 10000]], 'booked rent kept; marketing and salary never estimated');
    const rows = E.zohoExpenseRows(tr, '2026-10-01', '2026-10-31', '2026-12-05', ['Motor City', 'Jaddaf']);
    const rent = rows.filter(r => r.category === 'Rent');
    assert.deepStrictEqual(rent.map(r => [r.location, r.amount, !!r.estimated]).sort(), [['Jaddaf', 10000, true], ['Motor City', 16666.67, true]], 'Motor City rent sits with Motor City (its Ejari), not Group');
    assert.ok(rows.find(r => r.vendor === 'Freelance Fee' && !r.estimated), 'booked rows unchanged');
    const mcRent = rent.find(r => r.location === 'Motor City'), jdRent = rent.find(r => r.location === 'Jaddaf');
    assert.ok(/per contract, Ejari/.test(mcRent.note) && mcRent.vendor === 'Rent Expense (contract)', 'Motor City rent from the Ejari contract');
    assert.ok(/per contract, Management accounts/.test(jdRent.note) && jdRent.vendor === 'Rent Expense-Al Jaddaf (contract)', 'Jaddaf rent from the management accounts (AED 120,000 a year)');
    // The contract covers a month even with no booking history at all.
    const bare = E.recurringEstimates([{ key: '2026-12', accounts: { opex: [] } }], '2026-12');
    assert.deepStrictEqual(bare.map(e => [e.name, e.amount, !!e.contract]), [['Rent Expense', 16666.67, true], ['Rent Expense-Al Jaddaf', 10000, true]]);
    // Month to date: an estimate is a whole month's cost, spread over all of
    // the month's days (8 of 31 days, not the whole month in 8 days).
    const mtd = E.zohoExpenseRows([{ key: '2026-12', accounts: { opex: [] } }], '2026-12-01', '2026-12-08', '2026-12-08', ['Motor City', 'Jaddaf']).find(r => r.account === 'Rent Expense');
    assert.ok(Math.abs(mtd.amount - 16666.67 * 8 / 31) < 0.01, 'MTD contract rent ' + mtd.amount);
    assert.strictEqual(E.zohoAccountCategory('Talabat Marketing Fee'), null, 'platform charges booked in Zoho come from platformCosts');
    assert.strictEqual(E.zohoAccountCategory('Merchant Fee'), null);
    assert.strictEqual(E.zohoAccountCategory('Visa Expenses'), 'Visa & Staff Costs', 'visa is a staff cost (labour), not a licence');
    assert.strictEqual(E.zohoAccountCategory('Trade Licence Fee'), 'Licences & Fees');
    assert.strictEqual(E.recurringEstimates([], '2027-07').length, 1, 'Jaddaf: first year only (no lease on file)');
    assert.strictEqual(E.recurringEstimates([], '2029-05').length, 0, 'not after the contract ends');
    const spike = E.recurringEstimates([{ key: '2026-07', accounts: { opex: [{ name: 'Software Subscription', amount: 42164.08 }] } }, { key: '2026-08', accounts: { opex: [{ name: 'Software Subscription', amount: 55.19 }] } }, { key: '2026-09', accounts: { opex: [{ name: 'Software Subscription', amount: 2132.96 }] } }], '2026-11');
    assert.strictEqual(spike.find(e => !e.contract).amount, 2132.96, 'median: a one-off yearly bill does not set the month');
    assert.strictEqual(E.recurringEstimates([{ key: '2026-01', accounts: { opex: [{ name: 'Insurance Expense', amount: 5 }] } }, { key: '2026-11', accounts: { opex: [] } }], '2026-11').filter(e => !e.contract).length, 0, 'nothing older than 6 months');
  });
  await t('supplierMatrix: credit lines count in totals, never in prices', () => {
    const P = o => Object.assign({ supplier: 'Agro', invoiceNo: 'B1', location: 'Motor City', date: '2026-11-10', category: 'Produce' }, o);
    const m = E.supplierMatrix([P({ item: 'TOMATO', unit: 'kg', qty: 10, unitCost: 5 }), P({ item: 'Return', unit: '', qty: 1, unitCost: -20, credit: true })], ['Motor City']);
    close(m.total, 30, 'net of the credit, like Total Purchases');
    const tom = m.suppliers[0].items.find(i => /tomato/i.test(i.name));
    assert.strictEqual(tom.cells['Motor City'].latest, 5);
  });
  await t('supplierMatrix: suppliers merged, spend and bills per kitchen, items by kitchen', () => {
    const P = (id, date, location, supplier, invoiceNo, item, qty, unit, unitCost) => ({ id, date, location, supplier, invoiceNo, item, qty, unit, unitCost });
    const rows = [
      P(1, '2026-12-01', 'Motor City', 'Al Ain Farms', 'A1', 'Fresh Milk 1L', 10, 'pcs', 5),
      P(2, '2026-12-03', 'Motor City', 'AL AIN FARMS.', 'A2', 'fresh milk 1l', 5, 'pcs', 6),
      P(3, '2026-12-03', 'Motor City', 'Al Ain Farms', 'A2', 'Laban 1L', 2, 'pcs', 4),
      P(4, '2026-12-02', 'Jaddaf', 'Al Ain Farms', 'J1', 'Fresh Milk 1L', 4, 'pcs', 5.5),
      P(5, '2026-12-02', 'Jaddaf', 'Al Ain Farms', 'J1', 'COGS', 1, 'unit', 100),
      P(6, '2026-12-02', 'Jaddaf', 'Bakery Co', 'B1', 'Burger Bun', 20, 'pcs', 1)
    ];
    const m = E.supplierMatrix(rows, ['Motor City', 'Jaddaf']);
    assert.deepStrictEqual([m.total, m.byKitchen['Motor City'], m.byKitchen.Jaddaf], [230, 88, 142]);
    const a = m.suppliers[0];
    assert.deepStrictEqual([a.name, a.names.length, a.total, a.cells['Motor City'].spend, a.cells['Motor City'].bills, a.cells.Jaddaf.spend, a.cells.Jaddaf.bills, a.cells['Motor City'].last, a.itemCount], ['Al Ain Farms', 2, 210, 88, 2, 122, 1, '2026-12-03', 2]);
    const milk = a.items.find(i => i.name === 'Fresh Milk 1L');
    assert.deepStrictEqual([milk.cells['Motor City'].qty, milk.cells['Motor City'].latest, milk.cells.Jaddaf.qty, milk.cells.Jaddaf.avg], [15, 6, 4, 5.5]);
    close(milk.cells['Motor City'].avg, 80 / 15, 'avg price');
    assert.ok(a.items[a.items.length - 1].generic, 'lump-sum line last, kept in totals');
    const one = E.supplierMatrix(rows, ['Jaddaf']);
    assert.deepStrictEqual([one.total, one.suppliers.length, Object.keys(one.byKitchen)], [142, 2, ['Jaddaf']], 'Branch filter: one kitchen');
    assert.strictEqual(E.supplierKey('Al-Ain  Farms LLC.'), 'alainfarmsllc');
  });
  await t('syncVendorCredits: headers and lines stored, detail read only for new or changed credits', async () => {
    const mem = {};
    const io = { readDoc: async k => (mem[k] === undefined ? null : JSON.parse(JSON.stringify(mem[k]))), writeDoc: async (k, v) => { mem[k] = v; } };
    const list = [
      { vendor_credit_id: 7, vendor_credit_number: 'VC-7', date: '2026-12-02', vendor_name: 'Al Ain Farms', status: 'open', total: 105, balance: 105, last_modified_time: 't1' },
      { vendor_credit_id: 8, vendor_credit_number: 'VC-8', date: '2026-12-03', vendor_name: 'Bakery Co', status: 'closed', total: 21, balance: 0, last_modified_time: 't1' }];
    const detailReads = [];
    const zget = async (p, q) => {
      if (p === '/vendorcredits') return { vendor_credits: list, page_context: { has_more_page: false } };
      detailReads.push(p);
      return { vendor_credit: { vendor_credit_id: +p.split('/').pop(), line_items: [{ name: 'Chicken Breast', quantity: 2, rate: 50, item_total: 100, account_name: 'Cost of Goods Sold' }] } };
    };
    await ZF.syncVendorCredits({ zget, io, force: true });
    assert.deepStrictEqual(detailReads, ['/vendorcredits/7', '/vendorcredits/8']);
    const d = mem[ZF.VC_KEY];
    assert.strictEqual(d.credits[0].number, 'VC-7'); assert.strictEqual(d.credits[0].lines[0].total, 100); assert.strictEqual(d.error, null);
    detailReads.length = 0;
    await ZF.syncVendorCredits({ zget, io, force: true });
    assert.deepStrictEqual(detailReads, [], 'unchanged credits are not read again');
  });
  await t('syncVendorCredits: missing scope is recorded as not-authorised, nothing thrown', async () => {
    const mem = {};
    const io = { readDoc: async k => (mem[k] === undefined ? null : JSON.parse(JSON.stringify(mem[k]))), writeDoc: async (k, v) => { mem[k] = v; } };
    const zget = async () => { throw new Error('Zoho 401 /vendorcredits: You are not authorized to perform this operation'); };
    const r = await ZF.syncVendorCredits({ zget, io, force: true });
    assert.strictEqual(r.error, 'not-authorised'); assert.strictEqual(mem[ZF.VC_KEY].error, 'not-authorised');
  });
  await t('syncPurchaseOrders: open only, branch, details for changed POs, no contacts, 401 keeps the list', async () => {
    const mem = {};
    const io = { readDoc: async k => (mem[k] === undefined ? null : JSON.parse(JSON.stringify(mem[k]))), writeDoc: async (k, v) => { mem[k] = v; } };
    const list = [
      { purchaseorder_id: 1, purchaseorder_number: 'PO-1', date: '2026-12-01', delivery_date: '2026-12-03', vendor_name: 'Al Ain Farms', status: 'open', total: 500, last_modified_time: 't1' },
      { purchaseorder_id: 2, purchaseorder_number: 'PO-2', date: '2026-12-02', vendor_name: 'Bakery Co', status: 'billed', total: 90, last_modified_time: 't1' },
      { purchaseorder_id: 3, purchaseorder_number: 'PO-3', date: '2026-12-04', vendor_name: 'Bakery Co', status: 'draft', total: 60, last_modified_time: 't1' }
    ];
    const details = {
      1: { line_items: [{ name: 'Fresh Milk', quantity: 100, unit: 'pcs', rate: 5, item_total: 500, account_name: 'Cost of Goods Sold' }], delivery_address: { address: 'Al Jaddaf, Dubai', phone: '0500000000' }, vendor_email: 'x@y.z' },
      3: { line_items: [{ name: 'Bun', quantity: 60, unit: 'pcs', rate: 1, item_total: 60, account_name: 'COGS - Motor City' }] }
    };
    let calls = [];
    const zget = async (p) => { calls.push(p); if (p === '/purchaseorders') return { purchaseorders: list }; const id = p.split('/').pop(); return { purchaseorder: details[id] }; };
    await ZF.syncPurchaseOrders({ zget, io, force: true });
    let d = mem[ZF.POS_KEY];
    assert.deepStrictEqual(d.pos.map(p => [p.number, p.branch, p.lines.length]), [['PO-1', 'Jaddaf', 1], ['PO-3', 'Motor City', 1]], 'billed left out; branch from the address');
    assert.ok(!/0500000000|x@y\.z|Dubai/.test(JSON.stringify(d)), 'no contact details or address stored');
    calls = [];
    await ZF.syncPurchaseOrders({ zget, io, force: true });
    assert.deepStrictEqual(calls, ['/purchaseorders'], 'unchanged POs are not re-read');
    assert.strictEqual(mem[ZF.POS_KEY].pos[0].branch, 'Jaddaf');
    const r = await ZF.syncPurchaseOrders({ zget: async () => { throw new Error('Zoho 401 /purchaseorders: You are not authorized to perform this operation'); }, io, force: true });
    d = mem[ZF.POS_KEY];
    assert.deepStrictEqual([r.error, d.error, d.pos.length], ['not-authorised', 'not-authorised', 2], 'earlier list kept');
    assert.deepStrictEqual((await ZF.syncPurchaseOrders({ zget, io })).skipped, true, 'at most hourly');
    const g = await handle({ method: 'GET', query: { zoho: 'pos' } }, { readZoho: async k => mem[k] || null });
    assert.strictEqual(g.json.error, 'not-authorised');
  });

  await t('supplier names match across Zoho, the terms sheet and the price list', () => {
    assert.ok(E.sameParty('M.H. ENTERPRISES (L.L.C.)', 'MH Enterprises L.L.C'));
    assert.ok(E.sameParty('Al Ain Food & Beverages PJSC', 'Al Ain Food & Beverage PJSC'));
    assert.ok(E.sameParty('Greenhouse FoodStuff Tr. LLC', 'Greenhouse Foodstuff Trading LLC'));
    assert.ok(E.sameParty('Saad Juma Trading LLC', 'SAAD JUMA'), 'a short price-list name is the first words');
    assert.ok(!E.sameParty('Chef Middle East LLC', 'Chef Express'), 'different suppliers');
    assert.ok(!E.sameParty('', 'X'));
  });
  await t('parseSupplierTerms: terms, days, basis, security amount; no cheque numbers', () => {
    const rows = [['FOODHIVE – SUPPLIER TERMS MASTER'], ['Supplier Name', 'Credit Limit (AED)', 'Master Payment Terms', 'Security Cheque Details', 'PDC Cheque Details', 'Account Status'],
      ['MH Enterprises L.L.C', 50000, '30 Days from SOA', 'AED 50,000 Security Cheque (SC) provided.', 'CHQ No.000016', 'Activated'],
      ['CAP CHEM INDUSTRY LLC', 10000, '30 days from end of month', '', '', 'Activated'],
      ['Al Barakah Garments', '', '30-day PDC upon delivery', '', 'CHQ No.000015 | AED 4,226.25', 'PDC Provided'], ['', '', '', '', '', '']];
    const r = E.parseSupplierTerms(rows).rows;
    assert.deepStrictEqual(r.map(x => [x.creditLimit, x.creditDays, x.basis, x.security, x.pdc]), [[50000, 30, 'soa', 50000, true], [10000, 30, 'month-end', null, false], [null, 30, 'delivery', null, true]]);
    assert.ok(!/000016|000015/.test(JSON.stringify(r)), 'cheque numbers dropped');
    assert.ok(E.parseSupplierTerms([['a', 'b']]).error);
    const clean = E.cleanRef({ ref: 'terms', rows: r.map(x => Object.assign({ pdcText: 'CHQ No.000016' }, x)), fileName: 'f.xlsx' }, 5);
    assert.ok(!/000016|pdcText/.test(JSON.stringify(clean)), 'unknown fields never stored');
    assert.strictEqual(E.validateRef({ ref: 'terms', rows: [{ supplier: '' }] }), 'Row 1 has no supplier');
    // Menu costs: one row per menu item; unknown fields are dropped.
    assert.strictEqual(E.validateRef({ ref: 'menu_costs', rows: [{ item: '' }] }), 'Row 1 has no menu item');
    assert.strictEqual(E.validateRef({ ref: 'menu_costs', rows: [{ item: 'NUTELLA CREPE', brand: 'WHAT THE CREPE' }] }), null);
    const mc = E.cleanRef({ ref: 'menu_costs', rows: [{ item: ' NUTELLA CREPE ', brand: 'WHAT THE CREPE', cost: 6.2975, price: 25, cogsPct: 0.2519, secret: 'x' }], fileName: 'm.xlsx' }, 7);
    assert.strictEqual(mc.rows[0].item, 'NUTELLA CREPE'); assert.strictEqual(mc.rows[0].secret, undefined); assert.strictEqual(mc.rows[0].cost, 6.2975);
    assert.strictEqual(E.validateRef({ ref: 'x', rows: [] }), 'ref must be terms, prices, items, recipes, menu_costs');
  });
  await t('parsePriceList: lowest and recommended from the quotes', () => {
    const rows = [['CATEGORY', 'NO.', 'ITEM CODE', 'ITEM DESCRIPTION', 'MAIN SPEC / PACKING', '1st SUPPLIER', 'PRICE 1 (AED)', '2nd SUPPLIER', 'PRICE 2 (AED)', '3rd SUPPLIER', 'PRICE 3 (AED)', 'LOWEST PRICE (AED)', 'RECOMMENDED SUPPLIER', 'STATUS / REMARKS'],
      ['Raw Materials', 1, 'RM-1', 'BREAD CRUMBS PANKO', '12/1 LTR', 'CHEF MIDDLE EAST', 16, 'ZEE', 15, '', '', '', '', 'OK'],
      ['Raw Materials', 2, 'RM-2', 'ARABIC BREAD BIG', '8/1', 'No Quote', '', '', '', '', '', '', '', 'No Quote']];
    const r = E.parsePriceList(rows).rows;
    assert.deepStrictEqual(r.map(x => [x.item, x.lowest, x.recommended, x.quotes.length]), [['BREAD CRUMBS PANKO', 15, 'ZEE', 2], ['ARABIC BREAD BIG', null, '', 0]]);
  });
  await t('approvedFor and priceCheck: strict name match, pack sizes, extra cost, off-list supplier', () => {
    const list = { rows: [
      { item: 'ALL PURPOSE FLOUR (AL BAKER)', lowest: 37, recommended: 'SAAD JUMA', quotes: [] },
      { item: 'LEMON', lowest: 4, recommended: 'AGROMATE', quotes: [] },
      { item: 'LIPTON ICE TEA LEMON', lowest: 2, recommended: 'ZEE', quotes: [] },
      { item: 'PEPSI ZERO', lowest: 1.5, recommended: 'ZEE', quotes: [] },
      { item: '7UP ZERO', lowest: 1.5, recommended: 'ZEE', quotes: [] },
      { item: 'ARABIC BREAD', lowest: null, recommended: '', quotes: [] }
    ] };
    const ix = E.priceIndex(list);
    assert.strictEqual(E.approvedFor('AL BAKER ALL PURPOSE FLOUR(MAIDA) 10KG', ix).item, 'ALL PURPOSE FLOUR (AL BAKER)', 'every list word on the bill, half its words');
    assert.strictEqual(E.approvedFor('PURPOSE FLOUR MAIDA WHOLE WHEAT FINE GRADE', ix), null, 'under half the words: no guess');
    assert.strictEqual(E.approvedFor('AL BAKER ALL PURPOSE FLOUR', ix).item, 'ALL PURPOSE FLOUR (AL BAKER)', 'same words, any order');
    assert.strictEqual(E.approvedFor('Lemon', ix).item, 'LEMON');
    assert.strictEqual(E.approvedFor('LEMON JUICE', ix), null, 'one-word list item needs an exact name');
    assert.strictEqual(E.approvedFor('PEPSI ZERO SUGAR COLA', ix).item, 'PEPSI ZERO');
    assert.strictEqual(E.approvedFor('ZERO', ix), null);
    assert.strictEqual(E.approvedFor('ARABIC BREAD', ix), null, 'no price, not compared');
    const P = (item, supplier, qty, unitCost) => ({ item, supplier, qty, unitCost, date: '2026-11-02', location: 'Motor City' });
    const c = E.priceCheck([P('Lemon', 'Agromate Trade Company LLC', 10, 5), P('Lemon', 'Baladi Foodstuff', 2, 4), P('LEMON', 'Agromate', 1, 40), P('COGS', 'X', 1, 999), P('Unknown thing', 'X', 1, 1)], list);
    assert.strictEqual(c.lines.length, 3, 'generic and unmatched lines skipped');
    assert.strictEqual(c.above, 10, '(5 − 4) × 10');
    assert.strictEqual(c.packLines.length, 1, '10× the list is a pack size, not counted');
    assert.deepStrictEqual([c.offList, c.offLines.length], [8, 1], 'Baladi is not the recommended supplier');
  });
  await t('payables: open, overdue, due soon, credit used, branch, drafts left out', () => {
    const B = (vendor_name, balance, due_date, extra) => Object.assign({ vendor_name, balance, total: balance, due_date, date: '2026-11-01', status: 'open', bill_number: 'B' + balance, location_name: 'Manakeesh Corner - MC' }, extra);
    const bills = [B('M.H. ENTERPRISES (L.L.C.)', 40000, '2026-11-30'), B('M.H. ENTERPRISES (L.L.C.)', 20000, '2026-12-09'), B('Zee Stores', 500, '2026-12-20'), B('Zee Stores', 100, '2026-12-01', { status: 'draft' }), B('Jaddaf Veg', 300, '2026-12-01', { location_name: 'Smash & Stack - J' }), B('Paid Co', 0, '2026-10-01')];
    const terms = { rows: [{ supplier: 'MH Enterprises L.L.C', creditLimit: 50000, terms: '30 Days from SOA' }, { supplier: 'Baalbak Castle', creditLimit: 5000 }] };
    const p = E.payables(bills, terms, '2026-12-05');
    { // An unapplied supplier credit shows beside the bills and nets off credit used.
      const withCr = E.payables(bills, terms, '2026-12-05', null, null, [{ vendor: bills[0].vendor_name, balance: 50, status: 'open' }, { vendor: bills[0].vendor_name, balance: 0, status: 'closed' }]);
      const row = withCr.rows.find(r => r.credit);
      assert.strictEqual(row.credit, 50); assert.strictEqual(withCr.credits, 50);
      assert.strictEqual(withCr.open, p.open, 'bill balances unchanged');
      if (row.term && row.term.creditLimit) assert.ok(row.creditUsed < p.rows.find(r => r.key === row.key).creditUsed);
    }
    assert.deepStrictEqual([p.open, p.overdue, p.dueSoon, p.rows.length], [60800, 40300, 20000, 3]);
    const mh = p.rows[0];
    assert.deepStrictEqual([mh.term.supplier, Math.round(mh.creditUsed * 100), mh.bills[0].daysLate], ['MH Enterprises L.L.C', 120, 5]);
    assert.deepStrictEqual(p.overLimit.map(r => r.name), ['M.H. ENTERPRISES (L.L.C.)']);
    assert.deepStrictEqual(p.unused.map(t => t.supplier), ['Baalbak Castle']);
    assert.strictEqual(E.payables(bills, terms, '2026-12-05', ['Jaddaf']).open, 300, 'branch from the Zoho location');
  });
  await t('payables: a bill-date range narrows the bills, but credit limits still count every open bill', () => {
    const bills = [
      { status: 'open', date: '2026-11-01', due_date: '2026-11-10', total: 100, balance: 100, vendor_name: 'V', location_name: 'X - MC' },
      { status: 'open', date: '2026-12-02', due_date: '2026-12-20', total: 50, balance: 50, vendor_name: 'V', location_name: 'X - MC' },
      { status: 'open', date: '2026-12-10', due_date: '2026-12-25', total: 30, balance: 30, vendor_name: 'W', location_name: 'X - MC' }
    ];
    const terms = { rows: [{ supplier: 'V', creditLimit: 120 }] };
    const all = E.payables(bills, terms, '2026-12-05');
    assert.strictEqual(all.open, 180, 'no range: every open bill');
    const dec = E.payables(bills, terms, '2026-12-05', null, { from: '2026-12-01', to: '2026-12-31' });
    assert.deepStrictEqual([dec.open, dec.rows.length, dec.bills], [80, 2, 2], 'only the December bills');
    const v = dec.rows.find(r => r.name === 'V');
    assert.strictEqual(v.creditUsed, 150 / 120, 'credit used counts the November bill too');
    assert.strictEqual(E.payables(bills, terms, '2026-12-05', null, { from: '2026-12-01' }).open, 80, 'open-ended from-date');
    assert.strictEqual(E.payables(bills, terms, '2026-12-05', null, { from: '2027-01-01' }).open, 0, 'no bills in range');
  });
  await t('payables: a rejected bill is not owed (Zoho aging leaves it out)', () => {
    const b = [
      { status: 'open', date: '2026-12-01', due_date: '2026-12-20', total: 100, balance: 100, vendor_name: 'V', location_name: 'X - MC' },
      { status: 'rejected', date: '2026-12-05', due_date: '2026-12-20', total: 118.13, balance: 118.13, vendor_name: 'V', location_name: 'X - MC' }
    ];
    const p = E.payables(b, [], '2026-12-12');
    assert.strictEqual(p.open, 100, 'rejected bill left out of open payables');
    assert.strictEqual(E.daysPayable(b, '2026-12-12', null, 30).open, 100, 'days payable counts only the open bill');
  });
  await t('inventory: count file read, location and month found, waste skipped', () => {
    const sheets = [
      { name: 'November Inventory', rows: [['FoodHive  |  November 2026 Inventory'], ['Select the UOM'], ['Main Code', 'SKU', 'Item Name', 'Category', 'UOM', 'Opening Stock', 'Physical Count', 'Jaddaf Sheet Name'], ['5011', '5011-001', 'BEEF TOPSIDE', 'Meat', 'GM', '', 30000, ''], ['5011', '5011-002', 'NOT COUNTED', 'Meat', 'GM', '', '', '']] },
      { name: 'Waste ', rows: [['Item Name', 'Physical Count'], ['mint', 500]] },
      { name: 'Notes', rows: [['hello']] }
    ];
    const p = E.parseInventory(sheets, 'FoodHive_November_2026_Inventory.xlsx');
    assert.strictEqual(p.rows.length, 1);                 // blank count = not counted
    assert.deepStrictEqual(p.sheets, ['November Inventory']);
    assert.ok(p.skipped.some(x => /waste/i.test(x)));
    assert.strictEqual(p.month, '2026-11');
    assert.strictEqual(p.location, null);                 // "Jaddaf Sheet Name" is a header, not the location
    assert.strictEqual(E.parseInventory([{ name: 'S', rows: [['FoodHive | Motor City | Dec 2026 Inventory'], ['Item Name', 'UOM', 'Unit cost (AED)', 'Physical Count'], ['X', 'kg', 4, 2]] }], 'x.xlsx').location, 'Motor City');
    assert.strictEqual(E.parseInventory([{ name: 'S', rows: [['Item Name', 'Physical Count'], ['X', 2]] }], 'Jaddaf stock.xlsx').location, 'Jaddaf');
    assert.ok(E.parseInventory([{ name: 'S', rows: [['a', 'b']] }], 'f.xlsx').error);
    const c = E.parseInventory([{ name: 'S', rows: [['Item Name', 'UOM', 'Price per', 'Unit cost (AED)', 'Physical Count'], ['X', 'kg', 'kg', 4, 2]] }], 'f.xlsx');
    assert.strictEqual(c.rows[0].cost, 4, 'unit cost column, not "Price per"');
  });
  await t('inventory: valued at the last price paid with units converted, packs never mistaken', () => {
    const P = (item, unit, unitCost, date, supplier = 'S') => ({ item, unit, unitCost, qty: 1, date, supplier, category: 'Dairy', location: 'Motor City' });
    const items = E.itemCatalog([
      P('MOZZARELLA CHEESE SHREDDED', 'kg', 20, '2026-10-01'), P('MOZZARELLA CHEESE SHREDDED', 'kg', 22, '2026-12-05'),
      P('HEINZ KETCHUP SACHET- 9G', 'box', 85, '2026-11-01'), P('OLIVE OIL EXTRA VIRGIN 5Ltr X 2', 'box', 190, '2026-11-01'),
      P('CINNAMON BAGEL', 'unit', 89, '2026-11-01'), P('KRAFT BOX', 'pcs', 0.5, '2026-11-01')
    ]).items;
    const v = E.valueInventory([
      { item: 'MOZZARELLA CHEESE SHREDDED', qty: 5000, uom: 'GM', category: 'Dairy' },
      { item: 'HEINZ KETCHUP SACHET- 9G', qty: 2, uom: 'kg' },
      { item: 'OLIVE OIL EXTRA VIRGIN 5Ltr X 2', qty: 5000, uom: 'ML' },
      { item: 'CINNAMON BAGEL', qty: 60, uom: 'pcs' },
      { item: 'KRAFT BOX', qty: 400, uom: 'Pcs', category: 'Packaging' },
      { item: 'UNKNOWN THING', qty: 3, uom: 'kg' },
      { item: 'UNKNOWN THING', qty: 3, uom: 'kg', cost: 7 }
    ], items, '2026-11-30', null);
    assert.strictEqual(v[0].value, 100);           // 5 kg x 20 (the Dec price is after the count)
    assert.strictEqual(v[0].priceDate, '2026-10-01');
    assert.strictEqual(v[1].status, 'unit');       // 9 g is a sachet, not the box
    assert.strictEqual(v[2].value, 95);            // 5 l of a 10 l box at 190
    assert.strictEqual(v[3].status, 'unit');       // a "unit" bought is a pack of unknown size
    assert.strictEqual(v[4].value, 200); assert.strictEqual(v[4].stockCategory, 'Packaging');
    assert.strictEqual(v[5].status, 'no-match');
    assert.strictEqual(v[6].value, 21); assert.strictEqual(v[6].basis, 'sheet');
    const same = E.valueInventory([{ item: 'MOZZARELLA CHEESE SHREDDED', qty: 2, uom: 'kg', cost: 20 }], items, '2026-11-30', null)[0];
    assert.strictEqual(same.basis, 'last', 'an unchanged prefilled cost keeps the purchase it came from');
    const list = { rows: [{ item: 'STRAW', pack: '1X1000PCS', lowest: 170, recommended: 'X' }, { item: 'ARM SLEEVES', pack: '1X10 KG', lowest: 100 }] };
    const a = E.valueInventory([{ item: 'STRAW', qty: 20000, uom: 'Pcs' }, { item: 'ARM SLEEVES', qty: 2000, uom: 'Pcs' }], [], '2026-11-30', list);
    assert.strictEqual(a[0].value, 3400);          // 20 cartons of 1000, not 20,000 x 170
    assert.strictEqual(a[1].status, 'no-match');   // pieces vs a 10 kg pack: not priced
  });
  await t('inventory: saved through the API, becomes closing stock, replaced and deleted', async () => {
    const mem = {};
    const io = { readDoc: async k => mem[k] || null, writeDoc: async (k, d) => { mem[k] = JSON.parse(JSON.stringify(d)); }, withLock: (n, fn) => fn(), readSettings: async () => null };
    const rows = [{ item: 'A', qty: 2, uom: 'kg', value: 40, price: 20, basis: 'last', status: 'valued', stockCategory: 'Dairy', secret: 'x' }, { item: 'B', qty: 1, status: 'no-match', stockCategory: 'Dry Goods' }];
    assert.strictEqual((await handle({ method: 'POST', body: { inv: { month: '2026-11', location: 'Nowhere', countedOn: '2026-11-30', rows } } }, io)).status, 400);
    assert.strictEqual((await handle({ method: 'POST', body: { inv: { month: '2026-11', location: 'Motor City', countedOn: '2026-11-30', rows: [{ item: 'A', qty: 'x' }] } } }, io)).status, 400);
    const ok = await handle({ method: 'POST', body: { inv: { month: '2026-11', location: 'Motor City', countedOn: '2026-11-30', fileName: 'f.xlsx', rows } } }, io);
    assert.strictEqual(ok.status, 200); assert.strictEqual(ok.json.summary.value, 40);
    const g = await handle({ method: 'GET', query: { inv: '2026-11' } }, io);
    assert.strictEqual(g.json.counts['Motor City'].rows[0].secret, undefined, 'fields whitelisted');
    assert.deepStrictEqual(E.inventoryStock(g.json).map(r => [r.location, r.category, r.closingValue]), [['Motor City', 'Dairy', 40]]);
    const ix = await handle({ method: 'GET', query: { inv: 'index' } }, io);
    assert.strictEqual(ix.json.months['2026-11']['Motor City'].value, 40);
    assert.ok((await handle({ method: 'GET', query: { settings: '1' } }, io)).json.refsAt.inventory > 0);
    await handle({ method: 'POST', body: { inv: { month: '2026-11', location: 'Motor City', countedOn: '2026-11-30', rows: [Object.assign({}, rows[0], { value: 60 })] } } }, io);
    assert.strictEqual(E.inventoryStock((await handle({ method: 'GET', query: { inv: '2026-11' } }, io)).json)[0].closingValue, 60);
    await handle({ method: 'POST', body: { inv: { month: '2026-11', location: 'Motor City', delete: true } } }, io);
    assert.deepStrictEqual((await handle({ method: 'GET', query: { inv: 'index' } }, io)).json.months, {});
  });
  await t('ref documents: GET and POST through the entries API, save times in settings', async () => {
    const mem = {};
    const io = { readDoc: async k => mem[k] || null, writeDoc: async (k, d) => { mem[k] = d; }, withLock: (n, fn) => fn(), readSettings: async () => null };
    const bad = await handle({ method: 'POST', body: { ref: 'prices', rows: [] } }, io);
    assert.strictEqual(bad.status, 400);
    const ok = await handle({ method: 'POST', body: { ref: 'prices', rows: [{ item: 'LEMON', lowest: 4, recommended: 'AGROMATE', quotes: [{ supplier: 'AGROMATE', price: 4 }] }], fileName: 'p.xlsx' } }, io);
    assert.strictEqual(ok.json.rows, 1);
    const g = await handle({ method: 'GET', query: { ref: 'prices' } }, io);
    assert.strictEqual(g.json.rows[0].item, 'LEMON');
    const s = await handle({ method: 'GET', query: { settings: '1' } }, io);
    assert.ok(s.json.refsAt.prices > 0, 'save time for open pages');
    assert.deepStrictEqual((await handle({ method: 'GET', query: { ref: 'terms' } }, io)).json.rows, []);
  });

  await t('inventory sheet model: one list by category, opening and received per branch', () => {
    const S = require('../public/inventory-sheet.js');
    const P = (o) => Object.assign({ supplier: 'S', invoiceNo: 'I', source: 'zoho' }, o);
    const rows = [
      P({ date: '2026-11-10', item: 'CHICKEN BREAST', qty: 10, unit: 'kg', unitCost: 14, category: 'Meat & Poultry', location: 'Motor City' }),
      P({ date: '2026-12-02', item: 'CHICKEN BREAST', qty: 5, unit: 'kg', unitCost: 15, category: 'Meat & Poultry', location: 'Motor City' }),
      P({ date: '2026-12-03', item: 'CHICKEN BREAST', qty: 2, unit: 'kg', unitCost: 15, category: 'Meat & Poultry', location: 'Jaddaf' }),
      P({ date: '2026-11-12', item: 'PAPER BAG LARGE', qty: 4, unit: 'box', unitCost: 50, category: 'Packaging', location: 'Jaddaf' }),
      P({ date: '2026-03-01', item: 'OLD SPICE MIX', qty: 1, unit: 'kg', unitCost: 9, category: 'Dry Goods', location: 'Motor City' })
    ];
    const items = E.itemCatalog(rows).items;
    const counts = { 'Motor City': [{ item: 'Chicken breast', matched: 'CHICKEN BREAST', qty: 6, sku: '5012-002', priceUnit: 'kg', qtyInUnit: 6, basis: 'last', status: 'valued' },
      { item: 'Garlic sauce', qty: 900, uom: 'GM', status: 'no-match', stockCategory: 'Other Food' }] };
    const mc = S.model({ items, counts, branch: 'Motor City', month: '2026-12', today: '2026-12-05' });
    const jd = S.model({ items, counts, branch: 'Jaddaf', month: '2026-12', today: '2026-12-05' });
    const names = m => m.sections.flatMap(s => s.rows.map(r => r.item));
    assert.deepStrictEqual(names(mc), names(jd), 'same item list for both branches');
    assert.ok(!names(mc).includes('OLD SPICE MIX'), 'not bought in 6 months: left out');
    assert.ok(names(mc).includes('Garlic sauce'), 'counted before, never bought: kept');
    assert.deepStrictEqual(mc.sections.map(s => s.category), ['Meat & Poultry', 'Other Food', 'Packaging'], 'dashboard category order');
    const ch = b => b.sections[0].rows[0];
    assert.strictEqual(ch(mc).sku, '5012-002');
    assert.strictEqual(ch(mc).opening, 6); assert.strictEqual(ch(mc).received, 5); assert.strictEqual(ch(mc).cost, 15);
    assert.strictEqual(ch(jd).opening, null); assert.strictEqual(ch(jd).received, 2);
    assert.ok(/Motor City · Dec 2026 Inventory Count/.test(mc.title));
    assert.strictEqual(mc.fileName, 'FoodHive-Inventory-MotorCity-2026-12.xlsx');
  });

  await t('count sheet columns: store + line, recount, and the upload reads them', () => {
    const S = require('../public/inventory-sheet.js');
    const heads = S.COLS.map(c => c[1]);
    const COUNT = /physical\s*count|closing\s*(stock|qty|count)|^count(ed)?( qty)?$|^qty$|^quantity$|stock\s*count/i;
    assert.deepStrictEqual(heads.filter(h => COUNT.test(h)), ['Physical Count'], 'only one column reads as the count');
    assert.ok(S.HEAD <= 15, 'header inside the rows the upload scans');
    const f = S.rowFormulas(12, '$J$7', '$O$7');
    assert.ok(f.count.startsWith(`IF(${S.L.recount}12<>"",${S.L.recount}12,`), 'a recount replaces store + line');
    assert.ok(f.check.includes('$J$7') && f.check.includes('$O$7'), 'tolerance from the header cells');
    const title = ['FoodHive · Jaddaf · Dec 2026 Inventory Count'];
    const row = (item, store, line, recount, total) => [1, '', item, 'Dry Goods', 'kg', '', 10, null, null, store, line, recount, total];
    const sheets = [
      { name: 'Count Sheet', rows: [title, heads, row('RICE', 4, 2, null, 6), row('FLOUR', 4, 2, 5, null), row('SUGAR', 3, null, null, null), row('SALT', null, null, null, null)] },
      { name: 'Blind Count', rows: [title, ['#', 'Item Name', 'UOM', 'Pack size', 'Store', 'Kitchen line'], [1, 'RICE', 'kg', '', 4, 2]] },
      { name: 'Variance', rows: [title, ['Rank', '#', 'Item Name', 'Physical Count'], [1, 1, 'RICE', 6]] }
    ];
    const p = E.parseInventory(sheets, 'x.xlsx');
    assert.deepStrictEqual(p.rows.map(r => [r.item, r.qty]), [['RICE', 6], ['FLOUR', 5], ['SUGAR', 3]], 'total, else recount, else store + line; blank = not counted');
    assert.deepStrictEqual(p.sheets, ['Count Sheet']);
    assert.deepStrictEqual([p.location, p.month], ['Jaddaf', '2026-12']);
    const old = E.parseInventory([{ name: 'Stock', rows: [['Item Name', 'Unit', 'Physical Count'], ['RICE', 'kg', 7], ['SALT', 'kg', '']] }], 'Jaddaf Nov 2026.xlsx');
    assert.deepStrictEqual(old.rows.map(r => [r.item, r.qty]), [['RICE', 7]], 'the team\'s own layout reads as before');
  });

  await t('inventory sheet UOM and pack: bills, then POs (price agrees), then price list, then what the team typed', () => {
    const S = require('../public/inventory-sheet.js');
    const P = o => Object.assign({ supplier: 'S', invoiceNo: 'I', source: 'zoho', location: 'Motor City', date: '2026-11-10', qty: 1, category: 'Dry Goods' }, o);
    const items = E.itemCatalog([
      P({ item: 'ALMASA BEEF HOT DOG', unit: '', unitCost: 19.5, category: 'Meat & Poultry' }),   // PO says kg at 19.5
      P({ item: 'BEEF CHUCK', unit: '', unitCost: 28, category: 'Meat & Poultry' }),             // PO price far off: kept "unit"
      P({ item: 'COOKING CREAM', unit: 'box', unitCost: 106.4, category: 'Dairy' }),            // pack from price list
      P({ item: 'KETCHUP SACHET 9G', unit: 'box', unitCost: 60 }),                               // pack in name
      P({ item: 'TAHINI PASTE', unit: '', unitCost: 40 })                                         // team typed bucket / 18 kg last time
    ]).items;
    const poLines = [{ item: 'HOT DOG (BEEF) 500g x20', unit: 'kg', rate: 19.5 }, { item: 'BEEF CHUCK', unit: 'kg', rate: 9 }];
    const priceList = [{ item: 'COOKING CREAM (UHT)', pack: '6/1 KGS', code: 'RM-0055', lowest: 100 }];
    const counts = { Jaddaf: [{ item: 'TAHINI PASTE', matched: 'TAHINI PASTE', qty: 3, uom: 'bucket', pack: '18 kg', price: 40, priceUnit: 'bucket', basis: 'sheet', status: 'valued' }] };
    const m = S.model({ items, counts, branch: 'Jaddaf', month: '2026-12', today: '2026-12-05', poLines, priceList });
    const by = Object.fromEntries(m.sections.flatMap(s => s.rows).map(r => [r.item, r]));
    assert.deepStrictEqual([by['ALMASA BEEF HOT DOG'].uom, by['ALMASA BEEF HOT DOG'].pack, by['ALMASA BEEF HOT DOG'].from.uom], ['kg', '500g x20', 'po']);
    assert.strictEqual(by['BEEF CHUCK'].uom, 'unit', 'PO rate 9 vs paid 28: not the same unit');
    assert.deepStrictEqual([by['COOKING CREAM'].uom, by['COOKING CREAM'].pack, by['COOKING CREAM'].from.pack], ['box', '6/1 KGS', 'list']);
    assert.deepStrictEqual([by['KETCHUP SACHET 9G'].pack, by['KETCHUP SACHET 9G'].from.pack], ['9g', 'name']);
    const th = by['TAHINI PASTE'];
    assert.deepStrictEqual([th.uom, th.pack, th.cost, th.opening], ['bucket', '18 kg', 40, 3], 'team UOM, pack, cost and opening carried to next month');
  });

  await t('parseInventory reads the count sheet layout (header block, bands, subtotals, New Items)', () => {
    const head = ['#', 'SKU', 'Item Name', 'Category', 'UOM', 'Pack size', 'Unit cost (AED)', 'Opening qty', 'Received qty', 'Physical Count', 'Closing value (AED)', 'Usage qty', 'Usage value (AED)', 'Remarks'];
    const count = [
      ['FoodHive · Jaddaf · Dec 2026 Inventory Count'], ['Month-end stock count · count in the UOM shown · prices ex-VAT'], [],
      ['', 'Branch', 'Jaddaf', '', 'Period', 'Dec 2026'], ['', 'Counted by', ''], ['', 'Signature', ''], ['Prepared 2026-12-05 from the FoodHive dashboard'], [],
      head,
      ['Meat & Poultry  ·  2 items'],
      [1, '5012-002', 'CHICKEN BREAST', 'Meat & Poultry', 'kg', '', 15, 6, 5, 4.5, 67.5, 6.5, 97.5, ''],
      [2, '', 'BEEF TOPSIDE', 'Meat & Poultry', 'kg', '', 36, '', '', '', '', '', '', ''],
      ['', '', 'Subtotal · Meat & Poultry', '', '', '', '', '', '', '', 67.5, '', 97.5, ''],
      [], ['', '', 'TOTAL STOCK', '', '', '', '', '', '', '', 67.5, '', 97.5, '']
    ];
    const ni = [['FoodHive · Jaddaf · Dec 2026 Inventory Count · items found that are not on the Count Sheet'], [], [],
      ['Item Name', 'Category', 'UOM', 'Pack size', 'Unit cost (AED)', 'Physical Count', 'Closing value (AED)', 'Remarks'], ['Chicken popcorn', 'Meat & Poultry', 'kg', '', 28, 4, 112, '']];
    const summary = [['FoodHive · Jaddaf · Dec 2026 Inventory Count · Summary'], [], [], ['Category', 'Items listed', 'Items counted', 'Opening value (AED)'], ['Meat & Poultry', 2, 1, 90]];
    const p = E.parseInventory([{ name: 'Count Sheet', rows: count }, { name: 'New Items', rows: ni }, { name: 'Summary', rows: summary }, { name: 'Instructions', rows: [['How to count'], [1, 'Count at the end']] }], 'download (3).xlsx');
    assert.ok(!p.error, p.error);
    assert.strictEqual(p.location, 'Jaddaf'); assert.strictEqual(p.month, '2026-12');
    assert.deepStrictEqual(p.rows.map(r => [r.item, r.qty, r.cost]), [['CHICKEN BREAST', 4.5, 15], ['Chicken popcorn', 4, 28]], 'only counted items, no subtotal or total rows');
    assert.strictEqual(p.rows[0].sku, '5012-002'); assert.strictEqual(p.rows[0].category, 'Meat & Poultry');
    assert.strictEqual(p.rows[1].pack, '', 'New Items pack blank'); assert.ok('pack' in p.rows[0]);
  });

  await t('invPackMath: leading/trailing multipliers, containers and dimensions', () => {
    const pm = (s) => E.invPackMath(s);
    assert.deepStrictEqual([pm('12 x 1 ltr').vol, pm('12x1ltr').vol], [12, 12]);
    assert.deepStrictEqual([pm('24/500 GMS').mass, pm('6/1 KGS').mass, pm('8/5 KGS').mass], [12, 6, 40]);
    assert.deepStrictEqual([pm('2/5 LTR').vol, pm('12/32 OZ').mass, pm('4*105 oz').mass].map(x=>Math.round(x*10000)/10000), [10, 10.8862, 11.9068]);
    assert.deepStrictEqual([pm('12 X 255G').mass, pm('12 x 625 ML').vol, pm('24 x 400 GM').mass].map(x=>Math.round(x*10000)/10000), [3.06, 7.5, 9.6]);
    assert.deepStrictEqual([pm('4 x 5 kg').mass, pm('2 x 5 ltr').vol, pm('1X10 KG').mass], [20, 10, 10]);
    assert.deepStrictEqual([pm('5kg*4').mass, pm('5Ltrx4').vol, pm('12*1 ltr').vol], [20, 20, 12]);
    assert.deepStrictEqual([pm('12*750ml').vol, pm('10 x 500 g').mass, pm('6 x 2 KG').mass], [9, 5, 12]);
    assert.deepStrictEqual([pm('1.3 kg 1X6').mass, pm('1.36kg x 4 Case').mass, pm('425g x 7 Case').mass].map(x=>Math.round(x*10000)/10000), [7.8, 5.44, 2.975]);
    assert.deepStrictEqual([pm('4 x 1.36 kg').mass, pm('1.36kg x 4 Case').mass], [5.44, 5.44]);
    assert.deepStrictEqual([pm('6 x 2.2 KG').mass, pm('8 x 2.27 KG').mass, pm('4*1 gln').vol].map(x=>Math.round(x*10000)/10000), [13.2, 18.16, 15.1416]);
    assert.deepStrictEqual([pm('20 x 6pc').count, pm('x100').count, pm('20*30').count], [120, 100, null]);
    assert.deepStrictEqual([pm('300 PCS/CTN').count, pm('1 x 250 pc').count, pm('50 ROLLS/CTN').count], [300, 250, 50]);
    assert.deepStrictEqual([pm('Soft Potato Bun 20g (x100)').mass, pm('Soft Potato Bun 20g (x100)').count], [2, null]);
    assert.deepStrictEqual([pm('80MMX80MTS (65GMS)(50 ROLLS/CTN)').mass, pm('80MMX80MTS (65GMS)(50 ROLLS/CTN)').count], [3.25, 50]);
    assert.deepStrictEqual([pm('PLASTIC JAR 200ML WITH LID I-20 (250PC / CTN)').vol, pm('PLASTIC JAR 200ML WITH LID I-20 (250PC / CTN)').count], [0.2, 250]);
    assert.deepStrictEqual([pm('PET BOTTLE 330 ML SQUARE WITH CAP 170PCS').vol, pm('PET BOTTLE 330 ML SQUARE WITH CAP 170PCS').count], [0.33, 170]);
    assert.deepStrictEqual([pm('WHITE ROUND CONTAINER 1100CC WITH PP LID (300 PCS/CTN)').vol, pm('WHITE ROUND CONTAINER 1100CC WITH PP LID (300 PCS/CTN)').count], [1.1, 300]);
    assert.deepStrictEqual([pm('10PKTS X 100PCS').count, pm('10PKTS X 100PCS').boxes], [1000, 10]);
    assert.deepStrictEqual([pm('12Pcs X 5').count, pm('BEARD MASK WHITE COLOR - 10PKTS X 100PCS').count], [60, 1000]);
  });

  await t('parseInventoryMaster: header detection, totals skipped, fields parsed', () => {
    const hdr = ['Item (as purchased)','Code','Class','Category','Sub-category','SKU (Faisal)','SKU status','Supplier','Invoice no.','PO no.','Price date','Price source','Purchase UOM','Purchase pack','Count unit (proposed)','Qty per pack (count units)','Unit price per pack ex-VAT','Unit price per count unit ex-VAT','Lowest/Highest/Weighted avg pack price','First/Last purchase','Lines','Packs bought','Spend ex-VAT','Suppliers','Branches','Flags / to confirm','Nov-26 count qty','Nov-26 stock value'];
    const rows = [hdr,
      ['BEEF TOPSIDE','5011','Food','Meat','beef','5011-001','Probable','MNM','INV','PO','2026-08-15','Invoice','KG','per kg','KG',1,36,36,36,'2026-08-15',1,47,1694,1,'Motor City','',10,360],
      ['CLING FILM 45CM 1.3KG 1X6','5031','Packaging','Wraps','film','5031-076','','X','','','','','BOX','1.3 kg','KG',1.3,90,69.23,90,'',1,6,90,1,'MC','',0,0],
      ['Total (filtered rows)','','','','','','','','','','','','','','','','','','','','','','','','','','','']];
    const parsed = E.parseInventoryMaster(rows);
    assert.strictEqual(parsed.error, undefined, parsed.error);
    assert.strictEqual(parsed.rows.length, 2, 'total row skipped');
    assert.deepStrictEqual(parsed.rows[0], { item:'BEEF TOPSIDE', code:'5011', cls:'Food', cat:'Meat', sub:'beef', sku:'5011-001', skuStatus:'Probable', supplier:'MNM', purchaseUom:'KG', purchasePack:'per kg', countUnit:'KG', qtyPerPack:1, pricePerPack:36, pricePerCount:36, avgPackPrice:36, firstPurchase:'2026-08-15', lastPurchase:'2026-08-15', lines:1, packsBought:47, spend:1694, suppliers:1, branches:'Motor City', flags:'', novQty:10, novValue:360 });
    assert.deepStrictEqual(parsed.rows[1].countUnit, 'KG'); assert.strictEqual(parsed.rows[1].qtyPerPack, 1.3);
    const bad = E.parseInventoryMaster([['No','Header'],['x',1]]);
    assert.ok(/header/i.test(bad.error));
    const empty = E.parseInventoryMaster([hdr, ['   ','','','','','','','','','','','','','','','','','','','','','','','','','','','','','']]);
    assert.ok(/No items/i.test(empty.error));
  });

  await t('inventory master index and matching: exact, compact and noise words', () => {
    const hdr = ['Item (as purchased)','Code','Class','Category','Sub-category','SKU (Faisal)','SKU status','Supplier','Invoice no.','PO no.','Price date','Price source','Purchase UOM','Purchase pack','Count unit (proposed)','Qty per pack (count units)','Unit price per pack ex-VAT','Unit price per count unit ex-VAT','Lowest/Highest/Weighted avg pack price','First/Last purchase','Lines','Packs bought','Spend ex-VAT','Suppliers','Branches','Flags / to confirm','Nov-26 count qty','Nov-26 stock value'];
    const rows = [hdr,
      ['CHILLED BEEF TOPSIDE','5011','Food','Meat','beef','5011-001','','MNM','','','','','KG','per kg','KG',1,36,36,36,'2026-08-15',1,47,1694,1,'MC','',0,0],
      ['7UP ZERO 300ML','5019','Food','Beverages','soft drinks','5019-002','','X','','','','','CASE','300 ml','LTR',0.3,54,180,54,'2026-08-15',1,6,54,1,'MC','',0,0],
      ['CLING FILM 45CM 1.3KG 1X6','5031','Packaging','Wraps','film','5031-076','','X','','','','','BOX','1.3 kg','KG',1.3,90,69.23,90,'2026-08-15',1,6,90,1,'MC','',0,0]];
    const parsed = E.parseInventoryMaster(rows).rows;
    const ix = E.inventoryMasterIndex(parsed);
    assert.strictEqual(ix.exact.size, 3); assert.strictEqual(ix.compact.size, 1); // chilled beef topside -> beef topside
    assert.strictEqual(E.inventoryMasterFor('BEEF TOPSIDE', ix).sku, '5011-001', 'compact match ignores noise words');
    assert.strictEqual(E.inventoryMasterFor('CHILLED BEEF TOPSIDE', ix).sku, '5011-001', 'exact match');
    assert.strictEqual(E.inventoryMasterFor('7UP ZERO 300ML', ix).sku, '5019-002');
    assert.strictEqual(E.inventoryMasterFor('TENDER CHICKEN BREAST', ix), null, 'not in master: null');
    assert.strictEqual(E.inventoryMasterFor(null, ix), null);
  });

  await t('inventoryMasterPack: verifies pack qty, rejects container capacities, per-piece UOM', () => {
    const hdr = ['Item (as purchased)','Code','Class','Category','Sub-category','SKU (Faisal)','SKU status','Supplier','Invoice no.','PO no.','Price date','Price source','Purchase UOM','Purchase pack','Count unit (proposed)','Qty per pack (count units)','Unit price per pack ex-VAT','Unit price per count unit ex-VAT','Lowest/Highest/Weighted avg pack price','First/Last purchase','Lines','Packs bought','Spend ex-VAT','Suppliers','Branches','Flags / to confirm','Nov-26 count qty','Nov-26 stock value'];
    const by = (name) => { const r = E.parseInventoryMaster([hdr,[name,'','','','','','','','','','','','','','',0,0,0,0,'','',0,0,0,0,'','','',0,0]]).rows[0]; return r; };
    const cling = by('CLING FILM 45CM 1.3KG 1X6'); cling.purchaseUom='BOX'; cling.countUnit='KG'; cling.qtyPerPack=1.3; cling.pricePerPack=90;
    const rcling = E.inventoryMasterPack(cling, ['1.3 kg 1X6']);
    assert.strictEqual(rcling.qtyPerPack, 7.8); assert.strictEqual(rcling.countUnit, 'KG'); assert.strictEqual(Math.round(rcling.cost*100)/100, 11.54); assert.ok(/using computed total/.test(rcling.note));
    const thermal = by('THERMAL ROLL 80MMX80MTS (65GMS)(50 ROLLS/CTN)'); thermal.purchaseUom='BOX'; thermal.countUnit='KG'; thermal.qtyPerPack=0.065; thermal.pricePerPack=120;
    const rthermal = E.inventoryMasterPack(thermal, ['65 gms 50 rolls']);
    assert.strictEqual(rthermal.qtyPerPack, 3.25); assert.strictEqual(rthermal.countUnit, 'KG'); assert.strictEqual(Math.round(rthermal.cost*100)/100, 36.92); assert.ok(/using computed total/.test(rthermal.note));
    const seven = by('7UP ZERO 300ML'); seven.purchaseUom='CASE'; seven.countUnit='LTR'; seven.qtyPerPack=0.3; seven.pricePerPack=54;
    const r7 = E.inventoryMasterPack(seven, ['300 ml','7UP ZERO 300ML CASE']);
    assert.strictEqual(r7.qtyPerPack, 0.3); assert.ok(/not verified/.test(r7.note), 'container capacity flagged');
    const pet = by('PET BOTTLE 330 ML SQUARE WITH CAP 170PCS'); pet.purchaseUom='CTN'; pet.countUnit='LTR'; pet.qtyPerPack=0.33; pet.pricePerPack=82;
    const rpet = E.inventoryMasterPack(pet, ['330 ml','PET BOTTLE 330 ML SQUARE WITH CAP 170PCS']);
    assert.strictEqual(rpet.qtyPerPack, 170); assert.strictEqual(rpet.countUnit, 'PCS'); assert.strictEqual(Math.round(rpet.cost*100)/100, 0.48); assert.ok(/using computed total/.test(rpet.note));
    const jar = by('PLASTIC JAR 200ML WITH LID I-20 (250PC / CTN)'); jar.purchaseUom='PC'; jar.countUnit='PCS'; jar.qtyPerPack=1; jar.pricePerPack=1.05;
    assert.deepStrictEqual(E.inventoryMasterPack(jar, ['200 ml','PLASTIC JAR 200ML WITH LID I-20 (250PC / CTN)']), { qtyPerPack:1, countUnit:'PCS', cost:1.05, note:'' }, 'per-piece purchase not inflated to carton count');
    const beef = by('BEEF TOPSIDE'); beef.purchaseUom='KG'; beef.countUnit='KG'; beef.qtyPerPack=1; beef.pricePerPack=36;
    assert.deepStrictEqual(E.inventoryMasterPack(beef, ['per kg']), { qtyPerPack:1, countUnit:'KG', cost:36, note:'' }, 'verified master left alone');
  });

  await t('inventory sheet model with master: SKU, category, UOM, pack, cost, conversion', () => {
    const S = require('../public/inventory-sheet.js');
    const E = require('../public/finance-entries.js');
    const P = o => Object.assign({ supplier: 'S', invoiceNo: 'I', source: 'zoho', location: 'Motor City', date: '2026-11-10', qty: 1, category: 'Dry Goods' }, o);
    const items = E.itemCatalog([
      P({ item: 'CLING FILM 45CM 1.3KG 1X6', unit: 'BOX', unitCost: 90, category: 'Packaging' }),
      P({ item: 'BEEF TOPSIDE', unit: 'KG', unitCost: 36, category: 'Meat & Poultry' }),
      P({ item: 'TENDER CHICKEN BREAST BULK', unit: 'unit', unitCost: 13.5, category: 'Meat & Poultry' })
    ]).items;
    const master = E.parseInventoryMaster([
      ['Item (as purchased)','Code','Class','Category','Sub-category','SKU (Faisal)','SKU status','Supplier','Invoice no.','PO no.','Price date','Price source','Purchase UOM','Purchase pack','Count unit (proposed)','Qty per pack (count units)','Unit price per pack ex-VAT','Unit price per count unit ex-VAT','Lowest/Highest/Weighted avg pack price','First/Last purchase','Lines','Packs bought','Spend ex-VAT','Suppliers','Branches','Flags / to confirm','Nov-26 count qty','Nov-26 stock value'],
      ['CLING FILM 45CM 1.3KG 1X6','5031','Packaging','Wraps','film','5031-076','','X','','','','','BOX','1.3 kg','KG',1.3,90,69.23,90,'','',1,6,90,1,'MC','',0,0],
      ['BEEF TOPSIDE','5011','Food','Meat','beef','5011-001','','MNM','','','','','KG','per kg','KG',1,36,36,36,'','',1,47,1694,1,'MC','',0,0],
      ['TENDER CHICKEN BREAST BULK','5021','Food','Meat','chicken','5021-001','','MNM','','','','','KG','per kg','KG',1,13.5,13.5,13.5,'','',1,100,1350,1,'MC','',0,0]
    ]).rows;
    const counts = { 'Motor City': [] };
    const m = S.model({ items, counts, branch: 'Motor City', month: '2026-12', today: '2026-12-05', master });
    const by = Object.fromEntries(m.sections.flatMap(s => s.rows).map(r => [r.item, r]));
    // cling film: master sku/category, count unit KG, verified pack 7.8 kg, cost per kg
    assert.strictEqual(by['CLING FILM 45CM 1.3KG 1X6'].sku, '5031-076');
    assert.strictEqual(by['CLING FILM 45CM 1.3KG 1X6'].uom, 'kg');
    assert.ok(/7\.8/.test(by['CLING FILM 45CM 1.3KG 1X6'].pack), 'verified pack total 7.8 kg');
    assert.ok(/using computed total/.test(by['CLING FILM 45CM 1.3KG 1X6'].packNote || ''), 'pack correction noted');
    assert.ok(by['CLING FILM 45CM 1.3KG 1X6'].received == null || by['CLING FILM 45CM 1.3KG 1X6'].received === 7.8, 'received converted to count unit');
    // beef topside: master sku, unchanged pack/cost
    assert.strictEqual(by['BEEF TOPSIDE'].sku, '5011-001');
    assert.strictEqual(by['BEEF TOPSIDE'].uom, 'kg');
    assert.strictEqual(by['BEEF TOPSIDE'].cost, 36);
    // tender chicken: not in master history? it IS in master but test item bought in unit... 
    assert.ok(by['TENDER CHICKEN BREAST BULK'], 'unmatched items still listed');
    // An earlier count valued through the master is in the count unit (kg):
    // it gives the opening as counted, never dropped or converted again.
    const counts2 = { 'Motor City': [{ item: 'CLING FILM 45CM 1.3KG 1X6', matched: 'CLING FILM 45CM 1.3KG 1X6', qty: 15.6, unit: 'kg', price: 11.54, priceUnit: 'kg', qtyInUnit: 2, basis: 'master', status: 'valued' }] };
    const m2 = S.model({ items, counts: counts2, branch: 'Motor City', month: '2026-12', today: '2026-12-05', master });
    const cf = m2.sections.flatMap(s => s.rows).find(r => r.item === 'CLING FILM 45CM 1.3KG 1X6');
    assert.strictEqual(cf.opening, 15.6, 'master-valued opening kept in kg');
  });

  await t('inventory sheet model with master: team override wins over master', () => {
    const S = require('../public/inventory-sheet.js');
    const E = require('../public/finance-entries.js');
    const P = o => Object.assign({ supplier: 'S', invoiceNo: 'I', source: 'zoho', location: 'Motor City', date: '2026-11-10', qty: 1, category: 'Meat & Poultry' }, o);
    // Bill unit is generic ("unit"), so the team's typed UOM/pack/cost win over the master.
    const items = E.itemCatalog([P({ item: 'BEEF TOPSIDE', unit: '', unitCost: 36, category: 'Meat & Poultry' })]).items;
    const master = E.parseInventoryMaster([
      ['Item (as purchased)','Code','Class','Category','Sub-category','SKU (Faisal)','SKU status','Supplier','Invoice no.','PO no.','Price date','Price source','Purchase UOM','Purchase pack','Count unit (proposed)','Qty per pack (count units)','Unit price per pack ex-VAT','Unit price per count unit ex-VAT','Lowest/Highest/Weighted avg pack price','First/Last purchase','Lines','Packs bought','Spend ex-VAT','Suppliers','Branches','Flags / to confirm','Nov-26 count qty','Nov-26 stock value'],
      ['BEEF TOPSIDE','5011','Food','Meat','beef','5011-001','','MNM','','','','','KG','per kg','KG',1,36,36,36,'','',1,47,1694,1,'MC','',0,0]
    ]).rows;
    const counts = { 'Motor City': [{ item: 'BEEF TOPSIDE', matched: 'BEEF TOPSIDE', qty: 2, uom: 'bucket', pack: '18 kg', price: 40, priceUnit: 'bucket', qtyInUnit: 2, basis: 'sheet', status: 'valued' }] };
    const m = S.model({ items, counts, branch: 'Motor City', month: '2026-12', today: '2026-12-05', master });
    const by = Object.fromEntries(m.sections.flatMap(s => s.rows).map(r => [r.item, r]));
    assert.deepStrictEqual([by['BEEF TOPSIDE'].uom, by['BEEF TOPSIDE'].pack, by['BEEF TOPSIDE'].cost, by['BEEF TOPSIDE'].opening], ['bucket', '18 kg', 40, 2], 'team UOM/pack/cost/opening win over master');
    assert.ok(/master 5011-001/.test(by['BEEF TOPSIDE'].master || ''), 'master source recorded');
  });

  await t('budget: prorated by days, baseline = median of earlier months, variance signed over', () => {
    close(E.budgetFor(3100, '2026-12-01', '2026-12-31'), 3100, 'whole month');
    close(E.budgetFor(3100, '2026-12-01', '2026-12-10'), 1000, '10 of 31 days');
    close(E.budgetFor(3000, '2026-11-16', '2026-12-31'), 1500 + 3000, 'half of Nov + Dec');
    const r = E.budgetVsActual({ Rent: 20000, Utilities: 3000, Marketing: 0 }, { Rent: 16000 }, [{ Utilities: 2000, Other: 100 }, { Utilities: 5000 }, { Utilities: 2500, Other: 300 }], '2026-11-01', '2026-11-30');
    const by = Object.fromEntries(r.rows.map(x => [x.category, x]));
    assert.strictEqual(by.Rent.basis, 'budget'); close(by.Rent.variance, 4000, 'rent over'); assert.ok(by.Rent.over);
    assert.strictEqual(by.Utilities.basis, 'baseline'); close(by.Utilities.budget, 2500, 'median baseline');
    close(by.Other.budget, 100, 'median with a missing month counts it as 0'); close(by.Other.actual, 0);
    close(r.variance, r.actual - r.budget);
    assert.strictEqual(E.validateSettings({ foodCostTarget: 0.25, payroll: [], budget: { Rent: 1 } }), null);
    assert.ok(E.validateSettings({ foodCostTarget: 0.25, payroll: [], budget: { Bogus: 1 } }));
    assert.ok(E.validateSettings({ foodCostTarget: 0.25, payroll: [], budget: { Rent: -5 } }));
    assert.deepStrictEqual(E.cleanSettings({ foodCostTarget: 0.25, payroll: [], budget: { Rent: 1.234 } }, 1).budget, { Rent: 1.23 });
    assert.strictEqual(E.cleanSettings({ foodCostTarget: 0.25, payroll: [] }, 1).budget, undefined);
  });
  await t('daysOutstanding: balance ÷ flow per day', () => {
    close(E.daysOutstanding(3000, 9000, 30), 10);
    assert.strictEqual(E.daysOutstanding(100, 0, 30), null);
  });

  await t('poMatch: reference first, then supplier + amount within 10% in 30 days; one PO per bill', () => {
    const pos = [
      { number: 'PO-001', date: '2026-11-01', vendor: 'Gulf Bagel Trading LLC', total: 1000, status: 'billed' },
      { number: 'PO-002', date: '2026-11-03', vendor: 'Saad Juma', total: 500, status: 'open' },
      { number: 'PO-003', date: '2026-09-01', vendor: 'Saad Juma', total: 300, status: 'billed' },
      { number: 'PO-004', date: '2026-11-04', vendor: 'Other Co', total: 200, status: 'draft' }
    ];
    const bills = [
      { bill_id: 1, date: '2026-11-05', vendor_name: 'Gulf Bagel', total: 1050, status: 'paid', location_name: 'Smash & Stack - MC' },
      { bill_id: 2, date: '2026-11-06', vendor_name: 'SAAD JUMA TRADING', total: 470, status: 'open', location_name: 'Smash & Stack - MC' },
      { bill_id: 3, date: '2026-11-07', vendor_name: 'Saad Juma Trading', total: 480, status: 'open', location_name: 'Smash & Stack - MC' },
      { bill_id: 4, date: '2026-11-08', vendor_name: 'Saad Juma', total: 300, status: 'open', location_name: 'Smash & Stack - MC' },
      { bill_id: 5, date: '2026-11-08', vendor_name: 'Other Co', total: 200, status: 'open', reference_number: 'po 002', location_name: 'Smash & Stack - J' },
      { bill_id: 6, date: '2026-11-09', vendor_name: 'X', total: 9, status: 'draft' }
    ];
    const r = E.poMatch(bills, pos, '2026-11-01', '2026-11-30');
    assert.strictEqual(r.bills, 5);
    const by = Object.fromEntries(r.rows.map(x => [x.id, x]));
    assert.strictEqual(by[1].po, 'PO-001'); assert.strictEqual(by[1].how, 'amount');
    assert.strictEqual(by[5].po, 'PO-002'); assert.strictEqual(by[5].how, 'reference');
    assert.strictEqual(by[2].po, ''); assert.strictEqual(by[3].po, ''); // PO-002 taken by reference
    assert.strictEqual(by[4].po, ''); // PO-003 is older than 30 days
    close(r.pct, 1250 / 2500);
    const mc = E.poMatch(bills, pos, '2026-11-01', '2026-11-30', ['Motor City']);
    assert.strictEqual(mc.bills, 4);
    // Under Motor City the Jaddaf bill still takes PO-002 by reference, so the
    // Motor City Saad Juma bills stay unmatched (they took it when filtered first).
    const mcBy = Object.fromEntries(mc.rows.map(x => [x.id, x]));
    assert.strictEqual(mcBy[2].po, ''); assert.strictEqual(mcBy[3].po, '');
    // A rejected bill never takes a PO.
    const rej = E.poMatch([{ ...bills[0], bill_id: 9, date: '2026-11-02', status: 'rejected' }].concat(bills), pos, '2026-11-01', '2026-11-30');
    assert.strictEqual(Object.fromEntries(rej.rows.map(x => [x.id, x]))[1].po, 'PO-001');
    // Only cost-of-goods bills are measured; a PO used by a bill just before
    // the range is not matched again.
    const cogsOnly = E.poMatch(bills, pos, '2026-11-01', '2026-11-30', null, new Set(['1', '2']));
    assert.strictEqual(cogsOnly.bills, 2); close(cogsOnly.pct, 1050 / 1520);
    const lead = E.poMatch(bills.concat([{ bill_id: 7, date: '2026-10-28', vendor_name: 'Gulf Bagel', total: 1000, status: 'paid', reference_number: 'PO-001' }]), pos, '2026-11-01', '2026-11-30');
    assert.strictEqual(lead.rows.find(x => x.id === '1').po, '', 'PO-001 was billed on 28 Oct (by reference), outside the range');
  });
  await t('priceInflation: like-for-like basket at earlier quantities; pack-size jumps left out', () => {
    const P = (date, item, qty, unitCost, unit = 'kg') => ({ date, item, qty, unitCost, unit, category: 'Meat & Poultry' });
    const rows = [
      P('2026-10-05', 'Beef Topside', 10, 40), P('2026-11-05', 'Beef Topside', 20, 44),
      P('2026-10-06', 'Onion', 100, 2), P('2026-11-06', 'Onion', 50, 2),
      P('2026-10-07', 'Cheese', 1, 10), P('2026-11-07', 'Cheese', 1, 50),
      P('2026-11-08', 'Tomato', 5, 3)
    ];
    const r = E.priceInflation(rows, ['2026-11-01', '2026-11-30'], ['2026-10-01', '2026-10-31']);
    assert.strictEqual(r.items, 2);
    close(r.pct, (44 * 10 + 2 * 100) / (40 * 10 + 2 * 100) - 1);
    close(r.cost, 80);
  });
  await t('cogs: opening and turnover use kitchens counted at both month-ends', () => {
    const d = {
      '2026-10': { stock: [{ countedOn: '2026-10-31', location: 'Motor City', category: 'Dairy', closingValue: 100 }], purchases: [] },
      '2026-11': { stock: [{ countedOn: '2026-11-30', location: 'Motor City', category: 'Dairy', closingValue: 80 }, { countedOn: '2026-11-30', location: 'Jaddaf', category: 'Dairy', closingValue: 50 }], purchases: [] }
    };
    const c = E.cogs(d, '2026-11-01', '2026-11-30', 'All');
    close(c.closing, 130); close(c.opening, 100); close(c.closingMatched, 80); assert.ok(c.stockPartial);
  });
  await t('stockTurns: COGS ÷ average stock, annualised; days on hand', () => {
    const s = E.stockTurns(30000, 8000, 12000, 30);
    close(s.turns, 3); close(s.annual, 36.5); close(s.daysOnHand, 12);
    assert.strictEqual(E.stockTurns(30000, null, 10000, 30).basis, 'closing');
    assert.strictEqual(E.stockTurns(0, 1, 1, 30), null);
  });
  await t('priceCheck: signed PPV and share bought from the recommended supplier', () => {
    const list = { rows: [{ item: 'Beef Topside', lowest: 40, recommended: 'Al Meat', pack: 'kg' }] };
    const r = E.priceCheck([
      { item: 'Beef Topside', qty: 10, unitCost: 42, supplier: 'Al Meat LLC', unit: 'kg' },
      { item: 'Beef Topside', qty: 5, unitCost: 38, supplier: 'Other', unit: 'kg' }
    ], list);
    close(r.ppv, 20 - 10);
    close(r.recPct, 420 / 610);
    // Each supplier is held to its own quote; another pack is not compared.
    const q = { rows: [{ item: 'Mozzarella', lowest: 30, recommended: 'Cheese Co', pack: '2kg', quotes: [{ supplier: 'Cheese Co', price: 30 }, { supplier: 'Dairy Hub', price: 34 }] }] };
    const r2 = E.priceCheck([
      { item: 'Mozzarella 2KG', qty: 1, unitCost: 34, supplier: 'Dairy Hub LLC', unit: 'pcs' },
      { item: 'Mozzarella 2KG', qty: 1, unitCost: 33, supplier: 'Cheese Co', unit: 'pcs' },
      { item: 'Mozzarella 5KG', qty: 1, unitCost: 45, supplier: 'Cheese Co', unit: 'pcs' }
    ], q);
    close(r2.above, 3, 'only Cheese Co paid above its own quote');
    assert.strictEqual(r2.lines[0].refFrom, 'supplier');
    assert.ok(r2.lines[2].pack, '5 KG against a 2 KG quote is a pack difference');
    close(r2.offList, 34, 'Dairy Hub is off-list');
  });

  // Data reading check (8 Dec 2026).
  await t('a bill discount becomes a credit line, so purchases equal the bill', () => {
    const r = E.zohoBillToPurchases({ id: 'k', date: '2026-11-03', vendor: 'Khorakiwala', number: 'M1', location: 'Smash & Stack - MC', discount: 25, lines: [
      { name: 'Tomato', account: 'Cost of Goods Sold', total: 100, qty: 10 }, { name: 'Onion', account: 'Cost of Goods Sold', total: 55, qty: 5 }] });
    close(r.reduce((n, x) => n + x.qty * x.unitCost, 0), 130, 'lines 155 less discount 25');
    const c = r.find(x => x.credit); assert.ok(c && c.qty === 1, 'one credit line');
    const half = E.zohoBillToPurchases({ id: 'm', date: '2026-11-03', vendor: 'V', number: 'M2', discount: 20, lines: [
      { name: 'Cheese', account: 'Cost of Goods Sold', total: 100, qty: 1 }, { name: 'Oven', account: 'Kitchen Equipment', total: 100, qty: 1 }] });
    close(half.reduce((n, x) => n + x.qty * x.unitCost, 0), 90, 'only the purchase share of the discount');
  });
  await t('bills pending approval are purchases and open payables, never overdue', () => {
    const b = { id: 'p', date: '2026-12-02', vendor: 'V', number: 'P1', status: 'pending_approval', lines: [{ name: 'Milk', account: 'Cost of Goods Sold', total: 50, qty: 5 }] };
    assert.strictEqual(E.zohoBillToPurchases(b).length, 1, 'goods received: a purchase');
    const pay = E.payables([{ status: 'pending_approval', date: '2026-11-01', due_date: '2026-11-10', total: 52.5, balance: 52.5, vendor_name: 'V', location_name: 'X - MC' }], [], '2026-12-08');
    close(pay.open, 52.5); close(pay.overdue, 0);
    const list = [{ status: 'pending_approval', date: '2026-12-02', total: 52.5, balance: 52.5, location_name: 'Smash & Stack - MC' }, { status: 'open', date: '2026-12-02', total: 10, balance: 10, location_name: 'Smash & Stack - MC' }];
    const pend = E.zohoPendingBills(list, '2026-12-01', '2026-12-08', ['Motor City']);
    assert.strictEqual(pend.count, 1); close(pend.amount, 52.5);
    assert.strictEqual(E.zohoPendingBills(list, '2026-12-01', '2026-12-08', ['Jaddaf']).count, 0);
  });
  await t('typed purchases may be credit notes; other amounts stay positive', () => {
    const ok = E.cleanRow('proc', 'purchases', { date: '2026-11-05', location: 'Motor City', supplier: 'S', category: 'Dairy', item: 'Return', qty: 1, unit: 'unit', unitCost: -40 });
    assert.ok(ok.row && ok.row.credit, ok.error);
    const bad = E.cleanRow('proc', 'stock', { countedOn: '2026-11-30', location: 'Motor City', category: 'Dairy', closingValue: -5 });
    assert.ok(bad.error, 'stock value cannot be negative');
  });
  await t('Zoho P&L months re-read when their bills changed', () => {
    const Z = require('../api/_lib/zoho-finance.js');
    const trend = [{ key: '2026-09', fetchedAt: Date.parse('2026-12-07T00:00:00Z') }, { key: '2026-10', fetchedAt: Date.parse('2026-12-01T00:00:00Z') }, { key: '2026-11' }, { key: '2026-12' }];
    const bills = [{ date: '2026-10-20', last_modified_time: '2026-12-06T10:00:00+0400' }, { date: '2026-09-02', last_modified_time: '2026-11-02T10:00:00+0400' }];
    assert.deepStrictEqual(Z.staleTrendMonths(trend, bills, ['2026-11', '2026-12']), ['2026-10']);
    assert.deepStrictEqual(Z.staleTrendMonths([{ key: '2026-08' }], [], []), ['2026-08'], 'never stamped = read once');
  });

  await t('splitPayouts: company-wide credits split per kitchen', () => {
    const day = s => s;
    const com = () => 0;
    const o = (loc, d, paid) => ({ channel: 'Keeta 2.0', location: loc, receivedAt: d, receiptTotal: paid, discount: 0 });
    const orders = [o('Motor City', '2026-11-15', 300), o('Jaddaf', '2026-11-16', 100), o('Motor City', '2026-11-01', 50), { ...o('Jaddaf', '2026-11-17', 999), cancelled: true }];
    const row = { id: 'b', channel: 'Keeta 2.0', location: 'Motor City', companyWide: true, periodFrom: '2026-11-15', periodTo: '2026-11-21', received: 100.01, receivedOn: '2026-11-23' };
    let r = E.splitPayouts([row], orders, day, com);
    assert.strictEqual(r.length, 2);
    assert.strictEqual(r.find(x => x.location === 'Motor City').received, 75.01);
    assert.strictEqual(r.find(x => x.location === 'Jaddaf').received, 25, 'by expected payout; cancelled orders left out');
    assert.ok(Math.abs(r.reduce((a, x) => a + x.received, 0) - 100.01) < 1e-9, 'the parts add up to the credit');
    r = E.splitPayouts([{ ...row, periodFrom: '2026-11-01', periodTo: '2026-11-07' }], orders, day, com);
    assert.ok(r.length === 1 && r[0].location === 'Motor City' && r[0].received === 100.01, 'one kitchen sold: all to it');
    r = E.splitPayouts([{ ...row, split: { 'Motor City': 99, Jaddaf: 1.01 } }], orders, day, com);
    assert.strictEqual(r.find(x => x.location === 'Jaddaf').received, 1.01, 'the platform statement split wins');
    r = E.splitPayouts([{ ...row, companyWide: false }, { ...row, periodFrom: '2026-12-01', periodTo: '2026-12-07' }], orders, day, com);
    assert.ok(r.length === 2 && r.every(x => x.location === 'Motor City' && !x.allocated), 'non company-wide rows and periods with no sales are kept');
  });

  await t('salesByBranch: Gross, Discount and Net per kitchen, cancelled and out-of-range orders left out, totals add up', () => {
    const orders = [
      { location: 'Motor City', receiptTotal: 105, discount: 5, netSales: 95, receivedAt: at('2026-12-09') },
      { location: 'Jaddaf', receiptTotal: 210.5, discount: 10.5, netSales: 190, receivedAt: at('2026-12-09') },
      { location: 'Motor City', receiptTotal: 50, discount: 0, netSales: 45, receivedAt: at('2026-12-09'), cancelled: true },
      { location: 'Motor City', receiptTotal: 80, discount: 0, netSales: 76.19, receivedAt: at('2026-12-08') },
    ];
    const r = E.salesByBranch(orders, o => dayOf(o.receivedAt), '2026-12-09', '2026-12-09');
    assert.deepStrictEqual(r.byBranch['Motor City'], { gross: 105, discount: 5, net: 95, orders: 1 });
    assert.deepStrictEqual(r.byBranch.Jaddaf, { gross: 210.5, discount: 10.5, net: 190, orders: 1 });
    assert.deepStrictEqual(r.total, { gross: 315.5, discount: 15.5, net: 285, orders: 2 });
    // a range with no orders gives zeros, never NaN
    const empty = E.salesByBranch([], () => '2026-12-09', '2026-12-01', '2026-12-02');
    assert.deepStrictEqual(empty.total, { gross: 0, discount: 0, net: 0, orders: 0 });
    // an order whose kitchen is not in the list is ignored
    const other = E.salesByBranch([{ location: 'Elsewhere', receiptTotal: 9, netSales: 9, receivedAt: at('2026-12-09') }], o => dayOf(o.receivedAt), '2026-12-09', '2026-12-09');
    assert.strictEqual(other.total.orders, 0);
  });

  await t('reconcile: a sale with nothing declared is a difference, not a balanced day', () => {
    // 1 Dec card 50 and Talabat 210 are system sales; only the cash line is declared.
    const r = E.reconcile([{ date: '2026-12-01', location: 'Motor City', tender: 'Cash', declared: 100 }], orders, dayOf);
    const card = r.lines.find(l => l.date === '2026-12-01' && l.tender === 'Card');
    assert.ok(card && card.undeclared && card.status === 'Not declared' && card.declared === 0);
    close(card.variance, -50, 'card');
    close(r.lines.find(l => l.tender === 'Talabat').variance, -210, 'talabat');
    assert.strictEqual(r.undeclared, 3, 'card, talabat and the 2 Dec cash');
    close(r.undeclaredAmount, 50 + 210 + 40, 'undeclared amount');
    close(r.variance, 0, 'headline variance is over declared lines only (cash 1 Dec balances at 100)');
    close(r.undeclaredAmount, 300, 'undeclared sales are reported apart');
    assert.strictEqual(r.daysReconciled, 1, 'only the declared day counts as reconciled');
  });
  await t('reconcile: cash lines are Balanced, Over or Short at exactly zero', () => {
    const r = E.reconcile([
      { date: '2026-12-01', location: 'Motor City', tender: 'Cash', declared: 90 },
      { date: '2026-12-02', location: 'Motor City', tender: 'Cash', declared: 40 },
      { date: '2026-12-03', location: 'Motor City', tender: 'Cash', declared: 10 }
    ], orders, dayOf);
    const st = d => r.lines.find(l => l.date === d && l.tender === 'Cash').status;
    assert.strictEqual(st('2026-12-01'), 'Short', 'system 100, declared 90');
    assert.strictEqual(st('2026-12-02'), 'Balanced', 'system 40, declared 40');
    assert.strictEqual(st('2026-12-03'), 'Over', 'no sales that day, cash declared 10');
  });
  await t('reconcile: two declared lines for one day, branch and tender are flagged as a duplicate', () => {
    const r = E.reconcile([
      { date: '2026-12-01', location: 'Motor City', tender: 'Cash', declared: 60 },
      { date: '2026-12-01', location: 'Motor City', tender: 'Cash', declared: 40 }
    ], orders, dayOf);
    const cash = r.lines.find(l => l.date === '2026-12-01' && l.tender === 'Cash');
    close(cash.declared, 100, 'summed'); assert.strictEqual(cash.duplicate, true);
    assert.strictEqual(r.duplicates.length, 1);
  });
  await t('validate: one save may not declare the same day, branch and tender twice', () => {
    const row = (declared) => ({ date: '2026-12-01', location: 'Motor City', tender: 'Cash', declared, note: '' });
    const err = E.validate({ book: 'acct', month: '2026-12', section: 'recon', op: 'upsert', rows: [row(60), row(40)] });
    assert.ok(err && /declared twice/.test(err), err);
    assert.strictEqual(E.validate({ book: 'acct', month: '2026-12', section: 'recon', op: 'upsert', rows: [row(60)] }), null);
  });
  await t('reconciliation: an own-channel sale after midnight counts on the till day before; aggregators stay on the calendar day', () => {
    const ms = s => Date.parse(s + '+04:00'), day = m => new Date(m + 4 * 3600e3).toISOString().slice(0, 10);
    assert.strictEqual(E.tillDay(ms('2026-12-02T01:30:00')), '2026-12-01');
    assert.strictEqual(E.tillDay(ms('2026-12-02T03:59:00')), '2026-12-01');
    assert.strictEqual(E.tillDay(ms('2026-12-02T04:00:00')), '2026-12-02');
    const o = (at, channel, payment) => ({ receivedAt: ms(at), location: 'Motor City', channel, payment, receiptTotal: 100, discount: 0, cancelled: false });
    const orders = [o('2026-12-01T20:00:00', 'Take Away', 'CASH'), o('2026-12-02T01:30:00', 'Take Away', 'CASH'), o('2026-12-02T01:30:00', 'Talabat', 'PREPAID')];
    const r = E.reconcile([{ date: '2026-12-01', location: 'Motor City', tender: 'Cash', declared: 200 }], orders, day, [], E.tillDay);
    const line = (d, tender) => r.lines.find(l => l.date === d && l.tender === tender);
    assert.strictEqual(line('2026-12-01', 'Cash').system, 200);
    assert.strictEqual(r.cashVariance, 0);
    assert.strictEqual(line('2026-12-02', 'Talabat').system, 100);
    // Without a till day (older callers) everything stays on the calendar day.
    assert.strictEqual(E.reconcile([], orders, day).lines.find(l => l.date === '2026-12-02' && l.tender === 'Cash').system, 100);
  });
  await t('tenderOf: PREPAID and ONLINE are Online; CARD stays Card', () => {
    assert.strictEqual(E.tenderOf({ channel: 'Take Away', payment: 'PREPAID' }), 'Online');
    assert.strictEqual(E.tenderOf({ channel: 'Take Away', payment: 'ONLINE' }), 'Online');
    assert.strictEqual(E.tenderOf({ channel: 'Take Away', payment: 'CARD' }), 'Card');
    assert.strictEqual(E.tenderOf({ channel: 'Talabat', payment: 'PREPAID' }), 'Talabat');
  });
  await t('cancelled orders with a receipt are listed as refunds to check, own channels only', () => {
    const cx = [
      { receivedAt: at('2026-12-01'), location: 'Motor City', channel: 'Take Away', payment: 'CASH', receiptTotal: 105, discount: 5, netSales: 95.24, cancelled: true },
      { receivedAt: at('2026-12-01'), location: 'Motor City', channel: 'Talabat', payment: 'CASH', receiptTotal: 210, discount: 0, netSales: 200, cancelled: true }
    ];
    const c = E.cancelledPaid(cx, dayOf);
    assert.strictEqual(c.length, 1, 'aggregator cancellations are the platform\'s');
    assert.strictEqual(c[0].tender, 'Cash');
    close(c[0].amount, E.paidOf(cx[0]), 'amount is what was paid');
    const r = E.reconcile([], cx, dayOf);
    assert.strictEqual(r.cancelled.length, 1); close(r.cancelledTotal, c[0].amount);
    assert.strictEqual(r.lines.length, 0, 'cancelled orders are not system sales');
  });
  await t('till check: expected till = opening float + cash sales; no count stays No count', () => {
    // 1 Dec: cash sales 100. Float 50, counted 150 → balanced. 2 Dec: cash 40, float 50, no count.
    const r = E.reconcile([], orders, dayOf, [
      { date: '2026-12-01', location: 'Motor City', opening: 50, closing: 150 },
      { date: '2026-12-02', location: 'Motor City', opening: 50 }
    ]);
    const d1 = r.tills.find(t => t.date === '2026-12-01');
    close(d1.cashSales, 100, 'cash sales'); close(d1.expected, 150, 'expected'); assert.strictEqual(d1.status, 'Balanced');
    const d2 = r.tills.find(t => t.date === '2026-12-02');
    assert.strictEqual(d2.status, 'No count'); assert.strictEqual(d2.variance, null);
    assert.strictEqual(r.tillsNotCounted, 1);
    close(r.tillVariance, 0, 'only counted days add up');
  });
  await t('till check: a short count is Short with its amount', () => {
    const r = E.reconcile([], orders, dayOf, [{ date: '2026-12-01', location: 'Motor City', opening: 50, closing: 140 }]);
    const d = r.tills[0];
    assert.strictEqual(d.status, 'Short'); close(d.variance, -10);
  });
  await t('validate: one till float per day and branch in a save', () => {
    const row = { date: '2026-12-01', location: 'Motor City', opening: 50 };
    const err = E.validate({ book: 'acct', month: '2026-12', section: 'float', op: 'upsert', rows: [row, { ...row, opening: 60 }] });
    assert.ok(err && /till float twice/.test(err), err);
    assert.strictEqual(E.validate({ book: 'acct', month: '2026-12', section: 'float', op: 'upsert', rows: [row] }), null);
    assert.ok(E.validate({ book: 'acct', month: '2026-12', section: 'float', op: 'upsert', rows: [{ date: '2026-12-01', location: 'Motor City' }] }), 'opening float is required');
  });
  await t('one rule for live bills and overdue: pending approval is never late, void/draft/rejected are not live', async () => {
    assert.strictEqual(E.liveBill({ status: 'void' }), false);
    assert.strictEqual(E.liveBill({ status: 'Draft' }), false);
    assert.strictEqual(E.liveBill({ status: 'open' }), true);
    const due = { balance: 100, due_date: '2026-12-01', date: '2026-11-20', status: 'open' };
    assert.strictEqual(E.billLate(due, '2026-12-10'), true, 'open and past due is late');
    assert.strictEqual(E.billLate({ ...due, status: 'pending_approval' }, '2026-12-10'), false, 'pending approval is not late');
    assert.strictEqual(E.billLate({ ...due, status: 'void' }, '2026-12-10'), false, 'void is not late');
  });
  await t('typed rows keep a history of changed fields; deletions are logged', async () => {
    const base = { book: 'acct', month: '2026-11', section: 'expenses', op: 'upsert', rows: [{ date: '2026-11-03', location: 'Motor City', category: 'Utilities', amount: 1000 }] };
    let n = 0; const newId = () => 'row-' + (++n);
    let doc = E.merge(null, base, 1000, newId);
    const id = doc.expenses[0].id;
    doc = E.merge(doc, { ...base, rows: [{ id, date: '2026-11-03', location: 'Motor City', category: 'Utilities', amount: 1250 }] }, 2000, newId);
    const h = doc.expenses[0].history;
    assert.strictEqual(h.length, 1, 'one edit, one history entry');
    assert.deepStrictEqual(h[0].changed, { amount: [1000, 1250] }, 'only the changed field, before and after');
    doc = E.merge(doc, { ...base, rows: [{ id, date: '2026-11-03', location: 'Motor City', category: 'Utilities', amount: 1250 }] }, 3000, newId);
    assert.strictEqual(doc.expenses[0].history.length, 1, 'a save with no change adds no history');
    doc = E.merge(doc, { ...base, op: 'delete', ids: [id] }, 4000, newId);
    assert.strictEqual(doc.expenses.length, 0);
    assert.strictEqual(doc.deleted.length, 1, 'the deleted row is kept in the log');
    assert.strictEqual(doc.deleted[0].row.amount, 1250);
    assert.strictEqual(doc.deleted[0].section, 'expenses');
  });
  // Zoho accuracy (PR 2): a rejected bill is not a purchase; the bill adjustment is a purchase line.
  await t('a rejected bill gives no purchase rows (Zoho P&L leaves it out)', () => {
    const b = { id: 'r', date: '2026-11-04', vendor: 'V', number: 'R1', status: 'rejected', lines: [{ name: 'CHICKEN', qty: 2, unit: 'kg', total: 100, account: 'Cost of Goods Sold' }] };
    assert.deepStrictEqual(E.zohoBillToPurchases(b), []);
    assert.strictEqual(E.zohoBillToPurchases(Object.assign({}, b, { status: 'open' })).length, 1, 'an open bill still counts');
  });
  await t('the bill adjustment is one purchase line under the largest category, ex-VAT when inclusive', () => {
    const base = { id: 'a', date: '2026-11-05', vendor: 'V', number: 'A1', lines: [{ name: 'BEEF', qty: 1, unit: 'kg', total: 100, account: 'Cost of Goods Sold' }] };
    const plus = E.zohoBillToPurchases(Object.assign({}, base, { adjustment: 2 }));
    const adj = plus.find(x => x.account === 'Bill adjustment');
    assert.ok(adj && adj.category === 'Meat & Poultry' && adj.unitCost === 2 && !adj.credit);
    const minus = E.zohoBillToPurchases(Object.assign({}, base, { adjustment: -2 })).find(x => x.account === 'Bill adjustment');
    assert.ok(minus.credit === true && minus.unitCost === -2);
    const inc = E.zohoBillToPurchases(Object.assign({}, base, { inclusive: true, adjustment: 10.5 })).find(x => x.account === 'Bill adjustment');
    close(inc.unitCost, 10, 'VAT-inclusive adjustment taken ex-VAT');
    assert.strictEqual(E.zohoBillToPurchases(Object.assign({}, base, { adjustment: 0 })).length, 1, 'no adjustment, no line');
    assert.strictEqual(E.zohoBillToPurchases({ id: 'n', date: '2026-11-05', vendor: 'V', number: 'N', adjustment: 5, lines: [{ name: 'Oven', qty: 1, unit: '', total: 500, account: 'Furniture and Equipment' }] }).length, 0, 'no purchase lines, no purchase adjustment');
  });
  await t('refund register: suggestions from orders, claims and vendor credits', () => {
    const orders = [
      { id: 1, cancelled: true, channel: 'Website', payment: 'CARD', receiptTotal: 115, discount: 0, location: 'Motor City', receivedAt: 0 },
      { id: 2, cancelled: true, channel: 'Website', payment: 'CASH', receiptTotal: 50, discount: 0, location: 'Motor City', receivedAt: 0 },
      { id: 3, cancelled: true, channel: 'Talabat', payment: 'CARD', receiptTotal: 80, discount: 0, location: 'Motor City', receivedAt: 0 },
      { id: 4, cancelled: true, channel: 'Website', payment: 'CARD', receiptTotal: 60, discount: 0, reason: 'Duplicated order', location: 'Motor City', receivedAt: 0 },
      { id: 5, cancelled: false, channel: 'Website', payment: 'CARD', receiptTotal: 99, discount: 0, location: 'Motor City', receivedAt: 0 }
    ];
    const s = E.refundSuggestions({ orders, dayOf: () => '2026-12-01', claims: [{ platform: 'Talabat', order: 'T1', claim: 40, date: '2026-12-02' }], credits: [{ vendor: 'A', number: 'VC-1', balance: 12, date: '2026-12-03' }] });
    assert.deepStrictEqual(s.map(x => x.kind + ':' + x.ref + ':' + x.amount), ['Customer:1:115', 'Aggregator owes us:T1:40', 'Supplier:VC-1:12'], 'card own-channel cancels, duplicates, cash and aggregator orders left out');
    const kept = E.refundSuggestions({ orders, dayOf: () => '2026-12-01', credits: [{ vendor: 'A', number: 'VC-1', balance: 12 }], register: [{ kind: 'Supplier', ref: 'vc-1' }] });
    assert.ok(!kept.some(x => x.kind === 'Supplier'), 'a recorded row hides its suggestion (ref matched case-insensitively)');
    assert.ok(E.refundSuggestions({ orders: [], claims: [{ platform: 'Noon', order: '', claim: 5 }] }).length === 0, 'claims without an order number are skipped');
  });
  await t('refund register: totals per kind', () => {
    const reg = [
      { kind: 'Customer', status: 'Due', amount: 100, date: '2026-12-02' },
      { kind: 'Customer', status: 'Refunded', amount: 50, refunded: 30, date: '2026-12-01' },
      { kind: 'Supplier', status: 'Rejected', amount: 20, date: '2026-12-03' }
    ];
    const s = E.refundSummary(reg, [{ kind: 'Customer', amount: 30 }]);
    assert.strictEqual(s.kinds.Customer.recorded, 150);
    assert.strictEqual(s.kinds.Customer.refunded, 30, 'partial refund counted');
    assert.strictEqual(s.kinds.Customer.open, 120, 'open = Due 100 plus the 20 a partial refund has not returned');
    assert.strictEqual(s.kinds.Customer.suggested, 30, 'suggestions are shown apart');
    assert.strictEqual(s.kinds.Supplier.rejected, 20);
    assert.strictEqual(s.kinds.Customer.oldestOpen, '2026-12-01', 'oldest open date counts the partly refunded row');
    assert.strictEqual(s.totals.open, 120);
  });
  await t('refund register: template row and duplicate key', () => {
    const csv = E.templateCsv('acct', 'refunds');
    assert.ok(csv.includes('Amount (AED)') && csv.includes('Customer'), 'template has the fields and an example');
    assert.ok(E.dupKey('refunds', { kind: 'Customer', party: 'Website', ref: '1', amount: 115 }) === E.dupKey('refunds', { kind: 'Customer', party: ' website ', ref: '1', amount: 115 }), 'same kind, party and reference is a duplicate');
  });
  await t('prevPeriod compares months with months and month to date with the same days', () => {
    const P = (a, b) => { const r = E.prevPeriod(a, b); return [r.from, r.to, r.kind].join(' '); };
    assert.strictEqual(P('2026-11-01', '2026-11-30'), '2026-10-01 2026-10-31 months');
    assert.strictEqual(P('2026-12-01', '2026-12-24'), '2026-11-01 2026-11-24 mtd');
    assert.strictEqual(P('2026-03-01', '2026-03-31'), '2026-02-01 2026-02-28 months');
    assert.strictEqual(P('2026-03-01', '2026-03-30'), '2026-02-01 2026-02-28 mtd');
    assert.strictEqual(P('2026-10-01', '2026-11-30'), '2026-08-01 2026-09-30 months');
    assert.strictEqual(P('2026-03-31', '2026-03-31'), '2026-03-30 2026-03-30 days');
    assert.strictEqual(P('2026-11-10', '2026-11-20'), '2026-10-30 2026-11-09 days');
  });
  console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
})();
