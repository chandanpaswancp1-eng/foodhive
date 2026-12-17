#!/usr/bin/env node
// Tests for public/grpo.js (PO & invoice trackers) and its use in poMatch and
// /api/entries. Synthetic data only; the real workbooks are checked too when
// they are in ~/Downloads/PO & Invoice Aug To Nov 2026 (Working)/.
const fs = require('fs');
const os = require('os');
const path = require('path');
const G = require('../public/grpo.js');
const E = require('../public/finance-entries.js');
const { handle } = require('../api/entries.js');

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('✗ ' + m); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
const near = (a, b, m) => ok(Math.abs(a - b) < 0.005, `${m}: got ${a}, want ${b}`);
const serial = iso => (Date.parse(iso + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 864e5 - 0.0001; // 23:59:51 the day before, as the sheets hold it

// ---------- the three layouts ----------
const aug = { 'Supplier Data': [
  ['PO Date', 'PO No.', 'Invoice Date', 'Invoice No.', 'Invoice Booking No.', 'Supplier Name', 'Item Code', 'Item Name', 'Purchase Qty', 'UOM', 'PO Unit Price', 'PO Total Price', 'PO VAT @ 5%', 'PO VAT Amount', 'PO Final Amount', 'Supplier Invoice Unit Price', 'Supplier Invoice Amount', 'Supplier Invoice VAT @ 5%', 'Supplier Invoice VAT Amount', 'Supplier Invoice Final Amount', 'Branch', 'Payment Terms', 'Remarks'],
  [serial('2026-08-06'), 'FH-PO-2026-001', serial('2026-08-12'), 'INV-013289', 1, 'Agromate Trade Company LLC', null, 'Tomato', 10, 'KG', 4, 40, 0.05, 2, 42, 4.5, 45, 0.05, 2.25, 47.25, 'Motor City', '30 days', 'call Mr X'],
  [serial('2026-08-06'), 'FH-PO-2026-001', serial('2026-08-12'), 'INV-013289', 1, 'Agromate Trade Company LLC', null, 'Onion (6419950101936)', 5, 'KG', 3, 15, 0.05, 0.75, 15.75, 3, 15, 0.05, 0.75, 15.75, 'Al Jaddaf', '30 days', null],
  [null, null, null, null, null, 'Total', null, null, null, null, null, 55, null, null, null, null, 60]
] };
const sep = { 'PO Invoice Tracker': [
  ['PO Date', 'PO No.', 'Supplier', 'Invoice Booking Ref. No.', 'Description', 'PO Qty', 'PO Unit Price', 'Before VAT Amount', 'VAT 5%', 'Amount After VAT', 'PO Total Incl. VAT', 'Invoice No.', 'Invoice Date', 'Invoice Qty', 'Invoice Unit Price', 'Invoice Before VAT', 'Invoice VAT 5%', 'Invoice Amount Incl. VAT', 'Difference', 'Status', 'Payment Terms'],
  [serial('2026-09-01'), 'FH-PO-2026-100', 'MNM Foodstuff Trading LLC', 5, 'Chicken breast', 10, 20, 200, 10, 210, 210, 30100557, '04.09.2025', 8, 21, 168, 8.4, 176.4, 0, 'Pending Payment', '30 days'],
  [serial('2026-09-01'), 'FH-PO-2026-101', 'SNH Packing General Trading LLC', 6, 'Return of boxes', null, null, null, null, null, null, '48737', '19.09.2026', 1, -38, -38, 0, -38, 0, 'Credit Note', '30 days']
], Summary: [['Supplier', 'PO Value'], ['x', 1]] };
const nov = { Data: [
  ['FOODHIVE | November 2026 — Item-wise PO & Invoice'], ['note'], ['note'],
  ['Period', 'Supplier', 'Invoice Date', 'Invoice No.', 'PO Date', 'PO No.', 'Booking Ref', 'Item Code', 'Item Description', 'PO Qty', 'Invoice Qty', 'UOM', 'PO Unit Price', 'PO Net AED', 'PO VAT AED', 'PO Gross AED', 'Invoice Unit Price', 'Invoice Net AED', 'Invoice VAT AED', 'Invoice Gross AED', 'Branch', 'Category / Account', 'PO Status', 'Invoice Status'],
  ['November 2026', 'SAFCO', serial('2026-11-03'), '261010160593', serial('2026-11-02'), 'PO-305', null, 'SF1', 'Mozzarella 2kg', 10, 10, 'PCS', 90, 900, 45, 945, 93.8, 938, 46.9, 984.9, 'Motor City', 'Cost of Goods Sold', 'Billed', 'Overdue'],
  ['November 2026', 'Agromate', null, null, serial('2026-11-04'), 'PO-306', null, null, 'Basil', 4, null, 'KG', 7.5, 30, 1.5, 31.5, null, null, null, null, 'Motor City', 'Unclassified', 'Issued', null],
  ['November 2026', 'Gulf Bagel', serial('2026-11-05'), 'TIN1', null, null, null, null, 'Bagels', null, 2, 'PCS', null, null, null, null, 10, 20, 1, 21, 'Motor City', 'Cost of Goods Sold', null, 'Draft'],
  ['November 2026', 'Burj Al Noor', serial('2026-11-06'), 'B-77', null, null, null, null, 'Flyers', null, 1, 'JOB', null, null, null, null, 500, 500, 25, 525, 'Motor City', 'Advertising And Marketing', null, 'Open']
] };

const a = G.parse(aug, 'FoodHive_GRPO_AUG 2026.xlsx');
eq([a.month, a.monthFrom, a.lines.length, a.skipped], ['2026-08', 'file name', 2, 1], 'Aug: month from file name, total row skipped');
eq([a.lines[0].poDate, a.lines[0].invDate, a.lines[0].poQty, a.lines[0].invQty], ['2026-08-06', '2026-08-12', 10, 10], 'Aug: serial dates round to the day; one Purchase Qty for both sides');
eq([a.lines[0].poNet, a.lines[0].poVat, a.lines[0].invPrice, a.lines[0].invNet, a.lines[0].invVat], [40, 2, 4.5, 45, 2.25], 'Aug: PO and invoice amounts, VAT amounts (not the 5% rate column)');
ok(!('remarks' in a.lines[0]) && !('terms' in a.lines[0]), 'Aug: remarks and payment terms are not kept');
eq(G.branchOf(a.lines[1].branch), 'Jaddaf', 'Al Jaddaf branch');
const s = G.parse(sep, 'GRPO September 2026.xlsx');
eq([s.month, s.lines.length, s.sheets], ['2026-09', 2, ['PO Invoice Tracker']], 'Sep: one sheet read, Summary ignored');
eq([s.lines[0].invNo, s.lines[0].invDate, s.lines[0].poQty, s.lines[0].invQty, s.lines[0].invNet], ['30100557', '2026-09-04', 10, 8, 168], 'Sep: numeric invoice number as text; dd.mm.yyyy read day first; separate quantities');
eq(s.fixedDates.length, 1, 'Sep: a 2025 invoice date in the September book is corrected to 2026');
const n = G.parse(nov, 'whatever.xlsx');
eq([n.month, n.monthFrom, n.lines.length], ['2026-11', 'title', 4], 'Nov: month from the title row, header on row 4');
eq([n.lines[0].account, n.lines[0].poStatus, n.lines[0].invStatus], ['Cost of Goods Sold', 'Billed', 'Overdue'], 'Nov: account and statuses');
ok(G.parse({ Lists: [['Payment Terms'], ['Bank']] }, 'x.xlsx').error, 'a workbook with no tracker sheet is refused');

// ---------- dates ----------
eq([G.day('1/9/2026'), G.day('2026-09-01T00:00:00'), G.day(serial('2026-09-01')), G.day('13/13/2026')], ['2026-09-01', '2026-09-01', '2026-09-01', null], 'day(): d/m/y, ISO, serial, nonsense');

// ---------- same invoice ----------
ok(G.sameNumber('INV-013289', '013289'), 'INV-013289 = 013289');
ok(G.sameNumber('CL-2610014596', 'CI-2610014596'), 'CL- / CI- typo by digits');
ok(G.sameNumber('42997/42998', '42998'), 'one part of a pair');
ok(!G.sameNumber('INV-012', 'INV-013'), 'short different numbers differ');
ok(G.partyLike('Baalbak Castle Meat Shop', 'QALAT BAALBAK ALJADEEDA DEPARTMENT STORE L.L.C'), 'Baalbak = Qalat Baalbak');
ok(G.partyLike('LG FMCG TRADING LLC', 'LGFMCG TRADING LLC'), 'LG FMCG = LGFMCG');
ok(!G.partyLike('Fresh Meat Shop', 'Prime Meat Shop'), 'common words alone do not match suppliers');

const bills = [
  { bill_id: 'b1', vendor_name: 'AGROMATE TRADE COMPANY LLC', bill_number: '013289', date: '2026-08-12', total: 63, status: 'paid' },
  { bill_id: 'b2', vendor_name: 'SAWHNEY FOODSTUFF TR. CO. LLC SP', bill_number: '261010160593', date: '2026-11-03', total: 984.9, status: 'overdue' },
  { bill_id: 'b3', vendor_name: 'SNH PACKING GENERAL TRADING', bill_number: '48738', date: '2026-09-25', total: -38, status: 'open' },
  { bill_id: 'b4', vendor_name: 'Burj Al Noor Advertising', bill_number: 'B-7', date: '2026-11-06', total: 525, status: 'paid' }
];
const all = a.lines.concat(s.lines, n.lines);
const inv = G.invoices(all);
eq(inv.length, 6, 'six invoices (two Aug lines are one invoice)');
const d = G.dedupe(inv, bills);
// Audit: invoiced above the PO quantity is valued at the invoice price.
{
  const v = G.variance([{ supplier: 'Test Supplier', item: 'Beef', uom: 'kg', poNo: 'PO-1', poPrice: 20, poQty: 10, invNo: 'INV-9', invPrice: 20, invQty: 12, invDate: '2026-11-10', branch: 'Motor City' }]);
  const row = v.rows ? v.rows[0] : v.lines ? v.lines[0] : null;
  eq(row && row.overValue, 40, 'two extra kg at AED 20 is AED 40 over-billed');
}
// Audit: a void bill cannot stand for an invoice; the number match needs AED 1.
{
  const one = [{ invNo: 'INV-777', supplier: 'Test Supplier', date: '2026-11-10', gross: 500, net: 476.19, draft: false }];
  const voided = G.dedupe(one, [{ bill_id: 'v1', vendor_name: 'Test Supplier', bill_number: 'INV-777', date: '2026-11-10', total: 500, status: 'void' }]);
  eq(voided.invoices[0].bill, null, 'a void bill does not count as in Zoho');
  const loose = G.dedupe(one, [{ bill_id: 'v2', vendor_name: 'Other Name', bill_number: 'INV-777', date: '2026-11-10', total: 525, status: 'open' }]);
  eq(loose.invoices[0].bill, null, 'same number but AED 25 apart is not the same invoice');
}
const byNo = no => d.invoices.find(x => x.invNo === no);
eq([byNo('INV-013289').bill && byNo('INV-013289').bill.id, byNo('INV-013289').how], ['b1', 'number'], 'Aug invoice matched by its digits');
eq(byNo('261010160593').bill && byNo('261010160593').bill.id, 'b2', 'SAFCO matched by the identical number and amount, whatever the supplier is called');
eq(byNo('48737').bill, null, 'a credit note 6 days off with another number is not the same');
eq([byNo('B-77').bill && byNo('B-77').bill.id, byNo('B-77').how], ['b4', 'amount'], 'same supplier, same day, same amount, typo in the number');
eq(byNo('TIN1').draft, true, 'draft invoice flagged');
eq(d.notInZoho.map(x => x.invNo).sort(), ['30100557', '48737'], 'not in Zoho: MNM and the credit note (draft left out)');
const d2 = G.dedupe(inv, bills.concat([{ bill_id: 'b9', vendor_name: 'Other Supplier', bill_number: '013289', date: '2026-08-12', total: 63 }]));
eq(d2.invoices.filter(x => x.bill && x.bill.id === 'b1').length + d2.invoices.filter(x => x.bill && x.bill.id === 'b9').length, 1, 'a bill stands for at most one invoice');

// ---------- purchases ----------
const pr = G.purchases(all, d, '2026-09');
eq(pr.length, 2, 'only invoices Zoho lacks become purchases');
const chick = pr.find(r => !r.credit), cred = pr.find(r => r.credit);
eq([chick.source, chick.date, chick.qty, chick.unitCost, chick.location, chick.category], ['grpo', '2026-09-04', 8, 21, 'Motor City', 'Meat & Poultry'], 'purchase row: date, qty, ex-VAT unit cost, category from item words');
eq([cred.unitCost, cred.qty], [-38, 1], 'credit note stays negative, one line');
const prNone = G.purchases(all, G.dedupe(inv, bills.concat([{ bill_id: 'b5', vendor_name: 'MNM FOODSTUFF TRADING', bill_number: '30100557', date: '2026-09-04', total: 176.4 }, { bill_id: 'b6', vendor_name: 'SNH Packing', bill_number: '48737', date: '2026-09-19', total: -38 }])), '2026-09');
eq(prNone.length, 0, 'once Zoho has them, they drop out');
const mk = (acct, item) => G.purchases([{ supplier: 'X', invNo: 'Z1', invDate: '2026-11-01', item, invQty: 1, invNet: 100, account: acct }], { notInZoho: [{ lines: [0], credit: false }] }, 'm');
eq(mk('Advertising And Marketing', 'Flyers').length, 0, 'a line under an expense account is not a purchase');
eq(mk('', 'Takeaway boxes 500ml').map(r => r.category), ['Packaging'], 'no account reads as cost of goods (packaging by words)');

// ---------- links and poMatch ----------
const links = G.billLinks(d);
eq([...links.entries()].map(([k, v]) => [k, v]), [['b1', ['FH-PO-2026-001']], ['b2', ['PO-305']]], 'bill → PO numbers from the trackers');
const zb = [
  { bill_id: 'b1', vendor_name: 'AGROMATE TRADE COMPANY LLC', bill_number: '013289', date: '2026-08-12', total: 63, status: 'paid' },
  { bill_id: 'b7', vendor_name: 'AGROMATE TRADE COMPANY LLC', bill_number: '013300', date: '2026-08-14', total: 100, status: 'paid' }
];
const hist = [{ number: 'FH-PO-2026-001', date: '2026-08-06', vendor: 'AGROMATE TRADE COMPANY LLC', total: 63, status: 'billed' }];
const pmA = E.poMatch(zb, hist, '2026-08-01', '2026-08-31', null, null);
const pmB = E.poMatch(zb, hist, '2026-08-01', '2026-08-31', null, null, links);
eq([pmA.matched, pmA.rows.find(r => r.id === 'b1').how], [1, 'amount'], 'without links: matched by amount');
eq([pmB.matched, pmB.stated, pmB.rows.find(r => r.id === 'b1').how, pmB.rows.find(r => r.id === 'b1').po], [1, 1, 'grpo', 'FH-PO-2026-001'], 'with links: matched as stated in the tracker');
const pmC = E.poMatch(zb, [], '2026-08-01', '2026-08-31', null, null, links);
eq([pmC.matched, pmC.rows.find(r => r.id === 'b1').po], [1, 'FH-PO-2026-001'], 'a stated PO counts even when Zoho\'s history lacks it');

// ---------- POs and variance ----------
const pos = G.purchaseOrders(all, [{ number: 'PO-305', vendor: 'Sawhney Foodstuff', status: 'billed', total: 945, date: '2026-11-02' }]);
const p305 = pos.find(p => p.number === 'PO-305'), p306 = pos.find(p => p.number === 'PO-306');
eq([p305.inZoho, p305.poNet, p305.invNet, p305.open], [true, 900, 938, 0], 'PO-305: in Zoho, PO 900, invoiced 938, nothing open');
eq([p306.inZoho, p306.poNet, p306.invNet, p306.open, p306.lines.length], [false, 30, 0, 30, 1], 'PO-306: only in the tracker, 30 not invoiced');
const v = G.variance(all);
eq(v.compared, 4, 'lines with both PO and invoice prices');
near(v.above, 5 + 8 + 38, 'above PO: tomato 0.5×10, chicken 1×8, mozzarella 3.8×10');
eq([v.short, v.over], [1, 0], 'chicken: 8 invoiced of 10 ordered');
near(v.shortValue, 40, 'short value = 2 × 20');
const vp = G.variance([{ supplier: 'X', poNo: 'P', invNo: 'I', poPrice: 10, invPrice: 25, invQty: 2, poQty: 2 }]);
eq([vp.pack, vp.above], [1, 0], 'a price over twice the PO price is a pack size, not a variance');

// ---------- validate / clean ----------
const body = { grpo: { month: '2026-11', fileName: 'x.xlsx', lines: G.clean({ month: '2026-11', lines: n.lines }, 0).lines } };
eq(G.validate(body), null, 'cleaned lines validate');
ok(G.validate({ grpo: { month: '2026-13', lines: [] } }), 'bad month refused');
ok(G.validate({ grpo: { month: '2026-11', lines: [{ supplier: 'X', invNo: '1', remarks: 'hi' }] } }), 'unknown field refused');
ok(G.validate({ grpo: { month: '2026-11', lines: [{ supplier: 'X', invNo: '1', item: 'IBAN AE07 0331 2345 6789 0123 456' }] } }), 'IBAN-shaped text refused');
ok(G.validate({ grpo: { month: '2026-11', lines: [{ supplier: 'X', invNo: '1', item: 'ID 784-1990-1234567-1' }] } }), 'Emirates ID refused');
eq(G.validate({ grpo: { month: '2026-11', lines: [{ supplier: 'X', invNo: '1', item: 'Dry lemon (6419950101936)' }] } }), null, 'a 13-digit barcode in an item name is fine');
ok(G.validate({ grpo: { month: '2026-11', lines: [{ supplier: 'X' }] } }), 'a line with no invoice or PO number refused');
ok(G.validate({ grpo: { month: '2026-11', lines: [{ supplier: 'X', invNo: '1', invNet: 'abc' }] } }), 'text in a number field refused');
eq(G.validate({ grpo: { month: '2026-11', delete: true } }), null, 'delete needs only the month');

// ---------- kitchen from the tracker ----------
// Zoho books Jaddaf food under Motor City's location; the tracker's branch wins
// for every bill it matches. Unmatched bills keep Zoho's location.
const kb = [
  { bill_id: 'k1', vendor_name: 'INDOGUNA. DUBAI (L. L. C.)', bill_number: '77001', date: '2026-10-05', total: 1300, status: 'paid', location_name: 'Manakeesh Corner - MC' },
  { bill_id: 'k2', vendor_name: 'MH Enterprises L.L.C', bill_number: '77002', date: '2026-10-06', total: 725, balance: 725, status: 'open', location_name: 'Manakeesh Corner - MC' },
  { bill_id: 'k3', vendor_name: 'Some Other Supplier', bill_number: '99999', date: '2026-10-07', total: 50, status: 'open', location_name: 'Manakeesh Corner - MC' }
];
const kl = [
  { supplier: 'INDOGUNA. DUBAI (L. L. C.)', invNo: '77001', invDate: '2026-10-05', branch: 'Al Jadaf', item: 'Chicken breast', invQty: 5, invNet: 1300, invPrice: 260, account: 'Cost of Goods Sold' },
  { supplier: 'MH Enterprises L.L.C', invNo: '77002', invDate: '2026-10-06', branch: 'Al Jadaf', item: 'Dry lemon', invQty: 1, invNet: 725, invPrice: 725, account: 'Cost of Goods Sold' }
];
const kd = G.dedupe(G.invoices(kl), kb);
const kmap = G.billKitchens(kd);
eq([kmap.get('k1'), kmap.get('k2'), kmap.has('k3')], ['Jaddaf', 'Jaddaf', false], 'tracker kitchen for matched bills only');
const kbK = kb.map(b => (kmap.get(String(b.bill_id)) ? Object.assign({}, b, { kitchen: kmap.get(String(b.bill_id)) }) : b));
eq([E.billBranch(kbK[0]), E.billBranch(kbK[2])], ['Jaddaf', 'Motor City'], 'billBranch: tracker kitchen, else Zoho location');
eq(E.billBranch({ location_name: 'Smash & Stack - J' }), 'Jaddaf', 'billBranch: Zoho location still used when no tracker');
const kp = E.zohoBillToPurchases(Object.assign({ id: 'k1', vendor: 'INDOGUNA', number: '77001', date: '2026-10-05', location: 'Manakeesh Corner - MC', lines: [{ name: 'Chicken breast', qty: 5, unit: 'kg', total: 1300, account: 'Cost of Goods Sold' }] }, { kitchen: 'Jaddaf' }));
eq(kp.map(r => r.location), ['Jaddaf'], 'purchase row takes the tracker kitchen');
const kp2 = E.zohoBillToPurchases({ id: 'k3', vendor: 'X', number: '1', date: '2026-10-07', location: 'Manakeesh Corner - MC', lines: [{ name: 'Lemon', qty: 1, unit: 'kg', total: 50, account: 'Cost of Goods Sold' }] });
eq(kp2.map(r => r.location), ['Motor City'], 'unmatched purchase keeps Zoho location');
const pay = E.payables(kbK, null, '2026-10-20', ['Jaddaf']);
eq(pay.rows.map(r => r.supplier || r.vendor || r.name).sort(), ['MH Enterprises L.L.C'], 'payables by kitchen: only the open Jaddaf bill (MH) is owed by Jaddaf');
const dp = E.daysPayable(kbK, '2026-10-20', ['Jaddaf'], 30);
near(dp.perDay * 30, 1300 + 725, 'days payable: Jaddaf billed in the window = matched Jaddaf bills only');

// ---------- API round trip ----------
(async () => {
  const docs = {};
  const io = { readDoc: async k => (k in docs ? JSON.parse(JSON.stringify(docs[k])) : null), writeDoc: async (k, x) => { docs[k] = JSON.parse(JSON.stringify(x)); }, withLock: (n, fn) => fn(), readIndex: async () => null, readSettings: async () => null };
  let r = await handle({ method: 'POST', body }, io);
  eq([r.status, r.json.summary.lines, r.json.summary.invoices, r.json.summary.pos], [200, 4, 3, 2], 'POST saves the month');
  r = await handle({ method: 'GET', query: { grpo: '2026-11' } }, io);
  eq(r.json.lines.length, 4, 'GET ?grpo=YYYY-MM returns the lines');
  r = await handle({ method: 'GET', query: { grpo: 'index' } }, io);
  eq(Object.keys(r.json.months), ['2026-11'], 'index lists the month');
  eq([docs['ref_index.json'].grpoInfo.months, docs['ref_index.json'].grpoInfo.lines], [1, 4], 'ref_index carries the stamp and Data Sources summary');
  eq(G.sourceFacts(docs['ref_index.json']).grpo.records, 4, 'Data Sources row reads it');
  const one = JSON.parse(JSON.stringify(body)); one.grpo.lines = one.grpo.lines.slice(0, 1);
  await handle({ method: 'POST', body: one }, io);
  r = await handle({ method: 'GET', query: { grpo: '2026-11' } }, io);
  eq(r.json.lines.length, 1, 'uploading a month again replaces it');
  r = await handle({ method: 'POST', body: { grpo: { month: '2026-11', delete: true } } }, io);
  r = await handle({ method: 'GET', query: { grpo: 'index' } }, io);
  eq([Object.keys(r.json.months).length, docs['ref_index.json'].grpoInfo.months], [0, 0], 'delete removes the month');
  r = await handle({ method: 'GET', query: { grpo: 'nope' } }, io);
  eq(r.status, 400, 'bad GET refused');
  r = await handle({ method: 'POST', body: { grpo: { month: '2026-11', lines: [{ supplier: 'X' }] } } }, io);
  eq(r.status, 400, 'bad POST refused');

  // ---------- the real workbooks, when present ----------
  const dir = path.join(os.homedir(), 'Downloads', 'PO & Invoice Aug To Nov 2026 (Working)');
  if (fs.existsSync(dir)) {
    const XLSX = require('xlsx-js-style');
    const got = {};
    fs.readdirSync(dir).filter(f => /\.xlsx$/i.test(f)).forEach(f => {
      const wb = XLSX.readFile(path.join(dir, f));
      const sh = {};
      wb.SheetNames.forEach(nm => { sh[nm] = XLSX.utils.sheet_to_json(wb.Sheets[nm], { header: 1, raw: true, defval: null }); });
      const p = G.parse(sh, f);
      got[p.month] = { lines: p.lines.length, inv: G.invoices(p.lines).length, valid: G.validate({ grpo: { month: p.month, lines: G.clean({ month: p.month, lines: p.lines }, 0).lines } }) };
    });
    eq(Object.keys(got).sort(), ['2026-08', '2026-09', '2026-10', '2026-11'], 'real: four months');
    eq(['2026-10', '2026-11'].map(m => got[m].inv), [265, 215], 'real: invoice counts match the workbooks\' Summary sheets');
    eq(Object.values(got).reduce((x, g) => x + g.lines, 0), 3001, 'real: 3,001 lines');
    eq(Object.values(got).map(g => g.valid), [null, null, null, null], 'real: every month validates');
    const zc = path.join(__dirname, '..', 'data', 'zoho_cache.json');
    if (fs.existsSync(zc)) {
      const zbills = JSON.parse(fs.readFileSync(zc, 'utf8')).bills || [];
      let newInv = 0, total = 0;
      fs.readdirSync(dir).filter(f => /\.xlsx$/i.test(f)).forEach(f => {
        const wb = XLSX.readFile(path.join(dir, f)); const sh = {};
        wb.SheetNames.forEach(nm => { sh[nm] = XLSX.utils.sheet_to_json(wb.Sheets[nm], { header: 1, raw: true, defval: null }); });
        const dd = G.dedupe(G.invoices(G.parse(sh, f).lines), zbills);
        newInv += dd.notInZoho.length; total += dd.invoices.length;
      });
      ok(total === 730 && newInv <= 10, `real: of 730 invoices at most 10 are not in local Zoho (got ${newInv} of ${total})`);
    }
  }
  console.log(`${pass} passed${fail ? `, ${fail} failed` : ''}`);
  process.exit(fail ? 1 : 0);
})();
