#!/usr/bin/env node
/* Tests for public/mail-report.js (FHMail): the bank-transactions report that
 * growth@foodhive.ae sends itself. Synthetic rows only (no real bank
 * references). Run: node scripts/test-mail-report.js */
const assert = require('assert');
const FHMail = require('../public/mail-report.js');

let n = 0;
const check = (name, fn) => { fn(); n++; console.log('  ✓ ' + name); };

const H = FHMail.HEADER.join(',');
const line = (tx, month, bank, advice, ref, agg, brand, desc, amount, status) =>
  [tx, month, bank, advice, ref, agg, brand, `"${desc}"`, amount, 'AED', status].join(',');
const csv = rows => [H, ...rows].join('\r\n') + '\r\n';

console.log('Mailbox report (FHMail)');

check('parseCsv handles quotes, doubled quotes and CRLF', () => {
  const g = FHMail.parseCsv('a,"b, c","say ""hi""",d\r\n1,2,3,4\r\n');
  assert.deepStrictEqual(g, [['a', 'b, c', 'say "hi"', 'd'], ['1', '2', '3', '4']]);
});

check('periodOf reads "till" and "from … to" bank descriptions', () => {
  assert.deepStrictEqual(FHMail.periodOf('Balance Net Online sales till 11th Dec-2026   Mankousha', '2026-12-15'), { from: null, to: '2026-12-11' });
  assert.deepStrictEqual(FHMail.periodOf('Balance Net Online sales 01 to 04th Dec-2026   Mankousha', '2026-12-07'), { from: '2026-12-01', to: '2026-12-04' });
});

// Talabat's own mails (Sync Now reads them between two reports). Made-up brands and references.
const notice = (brand, amount, till, day) => ({
  subject: `Your payment is on the way | ${brand}`, day,
  text: `talabat Dear Partner, Your payment of AED ${amount} has been sent to your bank account.\n Total amount: AED ${amount}\n Description: Balance Net Online sales till ${till} ${brand}\n Beneficiary name: TEST LLC Your full sales report … تم إرسال دفعة جديدة`
});
const credit = (ref, date, amount, cur = 'AED') => ({ text: `Dear Recipient, TRANSFER DETAILS Transaction Reference ${ref} Transaction Date ${date} Payment Amount ${amount} Payment Currency ${cur} Please note` });

check('parseNotice reads a payment notice and ignores a rolled-over one', () => {
  const m = notice('Brand A', '1,993.73', '23rd Dec-2026', '2026-12-29');
  assert.deepStrictEqual(FHMail.parseNotice(m.subject, m.text), { brand: 'Brand A', amount: 1993.73, desc: 'Balance Net Online sales till 23rd Dec-2026 Brand A' });
  assert.strictEqual(FHMail.parseNotice('Your payment rolled over to the next payout | Brand A', 'Your total payment … is AED -50.90. Total amount: AED 5.00 Description: x Beneficiary name: y'), null);
});

check('parseCredit reads an AED credit advice and refuses another currency', () => {
  assert.deepStrictEqual(FHMail.parseCredit(credit('R1', '25-12-2026', '1513.38').text), { ref: 'R1', day: '2026-12-25', amount: 1513.38 });
  assert.strictEqual(FHMail.parseCredit(credit('R1', '25-12-2026', '1513.38', 'USD').text), null);
  assert.strictEqual(FHMail.parseCredit('Dear Recipient, nothing here'), null);
});

check('directRuns: repeats count once, one credit per notice, no credit = waiting', () => {
  const a = notice('Brand A', '100.00', '20th Dec-2026', '2026-12-25'), b = notice('Brand B', '100.00', '20th Dec-2026', '2026-12-25');
  const out = FHMail.directRuns(
    [a, a, a, b, notice('Brand C', '50.50', '20th Dec-2026', '2026-12-25'), notice('Brand D', '7.00', '20th Dec-2026', '2026-12-25')],
    [credit('R1', '25-12-2026', '100.00'), credit('R1', '25-12-2026', '100.00'), credit('R2', '25-12-2026', '50.50'), credit('R3', '10-12-2026', '7.00')]
  );
  assert.deepStrictEqual(out.payouts, [{ channel: 'Talabat', paidOn: '2026-12-25', periodFrom: '2026-12-20', periodTo: '2026-12-20', paid: 150.5, transfers: 2, bank: true, note: FHMail.DIRECT_NOTE }]);
  assert.deepStrictEqual(out.waiting.map(w => w.brand), ['Brand B', 'Brand D'], 'one 100.00 credit pays one notice; an old credit pays none');
  assert.ok(!JSON.stringify(out).includes('R1'), 'bank references are not returned');
});

check('mergeDirect only continues the series, and the next report replaces it', () => {
  const report = [
    { channel: 'Talabat', paidOn: '2026-12-22', periodFrom: '2026-12-12', periodTo: '2026-12-18', paid: 900, transfers: 9, bank: true, note: 'Bank credit advices' },
    { channel: 'Noon', paidOn: '2026-12-22', periodFrom: '2026-12-01', periodTo: '2026-12-15', paid: 70, transfers: 1, bank: true, note: 'Payment advices' }
  ];
  const run = (to, paidOn, paid) => ({ channel: 'Talabat', paidOn, periodFrom: to, periodTo: to, paid, transfers: 1, bank: true, note: FHMail.DIRECT_NOTE });
  const once = FHMail.mergeDirect(report, [run('2026-12-18', '2026-12-22', 900), run('2026-12-20', '2026-12-25', 150.5)]);
  assert.strictEqual(once.length, 3, 'the run the report covers is left to the report');
  const mine = once.find(p => p.note === FHMail.DIRECT_NOTE);
  assert.strictEqual(mine.periodFrom, '2026-12-19', 'the period starts the day after the report\'s last run');
  const twice = FHMail.mergeDirect(once, [run('2026-12-20', '2026-12-25', 200)]);
  assert.strictEqual(twice.length, 3);
  assert.strictEqual(twice.find(p => p.note === FHMail.DIRECT_NOTE).paid, 200, 'read again: replaced, not added');
  assert.strictEqual(FHMail.mergeDirect(twice, []).length, 3, 'a run outside this read is kept');
  const later = FHMail.mergePayouts(twice, [{ ...report[0] }, { ...run('2026-12-20', '2026-12-25', 200), note: 'Bank credit advices' }]);
  assert.strictEqual(later.filter(p => p.channel === 'Talabat').length, 2, 'the report takes the run over');
  assert.ok(!later.some(p => p.note === FHMail.DIRECT_NOTE));
});

check('periodOf reads the noon spacing "202 6"', () => {
  assert.deepStrictEqual(FHMail.periodOf('noon Food Payment till 30th Nov 202 6', '2026-12-07'), { from: null, to: '2026-11-30' });
});

check('periodOf reads Deliveroo statement weeks and Keeta ISO months', () => {
  assert.deepStrictEqual(FHMail.periodOf('Deliveroo Statement (Mon, 30 Nov 00:00 - Sun, 06 Dec 23:59 (UTC))', '2026-12-09'), { from: '2026-11-30', to: '2026-12-06' });
  assert.deepStrictEqual(FHMail.periodOf('Keeta Monthly Statement (From 2026-11-01 To 2026-11-30 | Credit Sales AED 95,915.22)', '2026-12-01'), { from: '2026-11-01', to: '2026-11-30' });
});

check('periodOf moves a year-less period back across New Year', () => {
  assert.deepStrictEqual(FHMail.periodOf('Deliveroo Statement (Mon, 28 Dec 00:00 - Sun, 03 Jan 23:59 (UTC))', '2027-01-05'), { from: '2026-12-28', to: '2027-01-03' });
});

check('periodOf returns null for a description with no date', () => {
  assert.strictEqual(FHMail.periodOf('Transfer', '2026-12-01'), null);
});

const GOOD = csv([
  line('2026-12-15', '2026-12', 'Emirates NBD', 'Bank Credit Advice', 'T1', 'Talabat', 'Mankousha', 'Balance Net Online sales till 11th Dec-2026   Mankousha', '2108.49', 'Reconciled (Bank + Aggregator)'),
  line('2026-12-15', '2026-12', 'Emirates NBD', 'Bank Credit Advice', 'T2', 'Talabat', 'Yo Pasta', 'Balance Net Online sales till 11th Dec-2026   Yo Pasta', '100.51', 'Reconciled (Bank + Aggregator)'),
  line('2026-12-11', '2026-12', 'Emirates NBD', 'Bank Credit Advice', 'T3', 'Talabat', 'Mankousha', 'Balance Net Online sales till 07th Dec-2026   Mankousha', '2160.19', 'Reconciled (Bank + Aggregator)'),
  line('2026-12-07', '2026-12', 'Mashreq NEO CORP (to ENBD)', 'Supplier Payment Advice (PDF)', 'N1', 'Noon Food', 'Noon Food (FoodHive)', 'noon Food Payment till 30th Nov 202 6', '1698.55', 'Received via Bank Advice'),
  line('2026-12-07', '2026-12', 'Mashreq NEO CORP (to ENBD)', 'Supplier Payment Advice (PDF)', 'N1', 'Noon Food', 'Noon Food (FoodHive)', 'noon Food Payment till 30th Nov 202 6', '1698.55', 'Received via Bank Advice'),
  line('2026-12-09', '2026-12', 'Direct Settlement (No Bank Alert)', 'Deliveroo Weekly Statement (PDF)', 'res-ae-1-16', 'Deliveroo', 'FOODHIVE RESTAURANT L.L.C', 'Deliveroo Statement (Mon, 30 Nov 00:00 - Sun, 06 Dec 23:59 (UTC))', '6257.21', 'Statement Net Payable'),
  line('2026-12-01', '2026-11', 'Direct Settlement (No Bank Alert)', 'Keeta Monthly Tax Invoice (PDF)', '2127598950758371337001', 'Keeta', 'FOODHIVE RESTAURANT L.L.C (All Stores)', 'Keeta Monthly Statement (From 2026-11-01 To 2026-11-30 | Credit Sales AED 95,915.22 - Fees AED 32,728.86)', '63186.36', 'Invoice Net Payable'),
]);

check('parse groups bank credits per day and period, drops a repeated advice', () => {
  const r = FHMail.parse(GOOD);
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.dropped, 1, 'the second N1 advice is a duplicate');
  assert.strictEqual(r.rows, 6);
  const tal = r.payouts.filter(p => p.channel === 'Talabat');
  assert.strictEqual(tal.length, 2);
  // Two Talabat credits on 15 Dec for the period to 11 Dec: one run of 2,209.00.
  assert.deepStrictEqual(tal[1], { channel: 'Talabat', periodFrom: '2026-12-08', periodTo: '2026-12-11', paidOn: '2026-12-15', paid: 2209, transfers: 2, note: 'Bank credit advices', bank: true });
});

check('payout runs of one channel chain their periods', () => {
  const r = FHMail.parse(GOOD);
  const tal = r.payouts.filter(p => p.channel === 'Talabat');
  assert.strictEqual(tal[1].periodTo, '2026-12-11');
  assert.strictEqual(tal[1].periodFrom, '2026-12-08');
});

check('parse gives Deliveroo weeks and Keeta months their own period and channel name', () => {
  const r = FHMail.parse(GOOD);
  const d = r.payouts.find(p => p.channel === 'Deliveroo');
  assert.deepStrictEqual([d.periodFrom, d.periodTo, d.paid, d.paidOn], ['2026-11-30', '2026-12-06', 6257.21, '2026-12-09']);
  const k = r.payouts.find(p => p.channel === 'Keeta 2.0');
  assert.deepStrictEqual([k.periodFrom, k.periodTo, k.paid], ['2026-11-01', '2026-11-30', 63186.36]);
});

check('a bank reference never reaches the payouts', () => {
  const r = FHMail.parse(GOOD);
  assert.ok(!/\d{12,}/.test(JSON.stringify(r.payouts)));
  assert.ok(!/res-ae-1-16|2127598950758371337001|\bT1\b/.test(JSON.stringify(r)));
});

check('totals per channel add up to the rows', () => {
  const r = FHMail.parse(GOOD);
  assert.strictEqual(r.totals.Talabat.rows, 3);
  assert.strictEqual(r.totals.Talabat.amount, 4369.19);
  assert.strictEqual(r.totals.Noon.rows, 1);
});

check('a changed header is refused', () => {
  const bad = GOOD.replace('tx_date', 'date');
  const r = FHMail.parse(bad);
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /columns changed/);
  assert.deepStrictEqual(r.payouts, []);
});

check('an unknown aggregator, a non-AED row or a zero amount fails the whole file', () => {
  const unknown = csv([line('2026-12-01', '2026-12', 'x', 'y', 'Z1', 'Careem', '', 'till 30th Nov-2026', '10', 'x')]);
  assert.match(FHMail.parse(unknown).error, /unknown aggregator/);
  const usd = GOOD.replace(/AED/g, 'USD');
  assert.match(FHMail.parse(usd).error, /currency/);
  const zero = csv([line('2026-12-01', '2026-12', 'x', 'y', 'Z2', 'Talabat', '', 'till 30th Nov-2026', '0', 'x')]);
  assert.match(FHMail.parse(zero).error, /above zero/);
});

check('a row with no period is refused', () => {
  const r = FHMail.parse(csv([line('2026-12-01', '2026-12', 'x', 'y', 'Z3', 'Talabat', '', 'Payment', '5', 'x')]));
  assert.match(r.error, /no period/);
});

check('an empty file is refused', () => {
  assert.strictEqual(FHMail.parse('').ok, false);
});

check('parse is repeatable: the same file gives the same payouts', () => {
  assert.deepStrictEqual(FHMail.parse(GOOD).payouts, FHMail.parse(GOOD).payouts);
});

check('mergePayouts replaces the covered periods and keeps the rest', () => {
  const fresh = FHMail.parse(GOOD).payouts;
  const old = [
    { channel: 'Talabat', periodFrom: '2026-11-01', periodTo: '2026-11-05', paidOn: '2026-11-08', paid: 1, transfers: 1 },
    { channel: 'Talabat', periodFrom: '2026-12-08', periodTo: '2026-12-11', paidOn: '2026-12-14', paid: 999, transfers: 1 },
    { channel: 'Careem', periodFrom: '2026-12-01', periodTo: '2026-12-07', paidOn: '2026-12-09', paid: 50, transfers: 1 }
  ];
  const merged = FHMail.mergePayouts(old, fresh);
  assert.ok(merged.some(p => p.channel === 'Talabat' && p.periodTo === '2026-11-05' && p.paid === 1), 'before the report stays');
  assert.ok(!merged.some(p => p.paid === 999), 'covered period is replaced');
  assert.ok(merged.some(p => p.channel === 'Careem' && p.paid === 50), 'other channels stay');
  assert.strictEqual(FHMail.mergePayouts(merged, fresh).length, merged.length, 'applying the same report twice changes nothing');
});

// The sync core (api/_lib/mail-sync.js) against an in-memory store: no Gmail, no database.
(async () => {
  const { runMailSync } = require('../api/_lib/mail-sync.js');
  const store = {};
  const io = {
    readDoc: async k => (store[k] === undefined ? null : JSON.parse(JSON.stringify(store[k]))),
    writeDoc: async (k, v) => { store[k] = JSON.parse(JSON.stringify(v)); },
    withLock: async (name, fn) => fn()
  };
  const NOW = Date.parse('2026-12-16T08:00:00Z');
  const source = (csv, messageId = 'msg-1') => async () => ({ messageId, receivedAt: NOW, csv });

  console.log('Mailbox report sync (in memory)');
  const first = await runMailSync({ io, source: source(GOOD), now: NOW });
  check('first run saves the payouts, the refetch stamp and the run state', () => {
    assert.strictEqual(first.ok, true, first.error);
    assert.strictEqual(first.changed, true);
    assert.ok(store['agg_mailbox.json'].data.payouts.some(p => p.channel === 'Keeta 2.0' && p.paid === 63186.36));
    assert.strictEqual(store['ref_index.json'].fin_mail, NOW);
    assert.strictEqual(store['mail_sync.json'].lastMessageId, 'msg-1');
    assert.strictEqual(store['mail_sync.json'].error, null);
  });
  check('no bank reference reaches the stored documents', () => {
    // The stored payload (what validate() checks) has no long number; the save time wrapper is a 13-digit ms stamp, so only the payload is tested.
    assert.ok(!/\d{12,}/.test(JSON.stringify(store['agg_mailbox.json'].data)));
    assert.ok(!/2127598950758371337001|res-ae-1-16/.test(JSON.stringify(store['mail_sync.json'])));
  });

  await runMailSync({ io, source: source(GOOD), now: NOW + 4 * 3600e3 });
  check('the same report again is a no-op that still records the run', () => {
    assert.strictEqual(store['mail_sync.json'].lastRunAt, NOW + 4 * 3600e3);
    assert.strictEqual(store['ref_index.json'].fin_mail, NOW, 'no refetch stamp moved');
  });

  const forced = await runMailSync({ io, source: source(GOOD), force: true, now: NOW + 8 * 3600e3 });
  check('a forced run of the same report changes nothing', () => {
    assert.strictEqual(forced.ok, true, forced.error);
    assert.strictEqual(forced.changed, false);
    assert.strictEqual(store['ref_index.json'].fin_mail, NOW);
  });

  const before = JSON.stringify(store['agg_mailbox.json']);
  const bad = await runMailSync({ io, source: source(GOOD.replace(/AED/g, 'USD'), 'msg-2'), now: NOW + 12 * 3600e3 });
  check('a bad report saves nothing and records why', () => {
    assert.strictEqual(bad.ok, false);
    assert.strictEqual(JSON.stringify(store['agg_mailbox.json']), before);
    assert.match(store['mail_sync.json'].error, /currency/);
  });

  await runMailSync({ io, source: async () => { throw new Error('Gmail did not answer in time'); }, now: NOW + 16 * 3600e3 });
  check('a Gmail outage is recorded and the saved payouts stay', () => {
    assert.strictEqual(store['mail_sync.json'].error, 'Gmail did not answer in time');
    assert.strictEqual(JSON.stringify(store['agg_mailbox.json']), before);
    assert.strictEqual(store['mail_sync.json'].lastOkAt, NOW + 8 * 3600e3, 'the forced run at +8 h was the last good one');
  });

  const none = await runMailSync({ io, source: async () => null, now: NOW + 20 * 3600e3 });
  check('no report in the mailbox is an error, not an empty save', () => {
    assert.strictEqual(none.ok, false);
    assert.match(store['mail_sync.json'].error, /No report email found/);
    assert.strictEqual(JSON.stringify(store['agg_mailbox.json']), before);
  });

  console.log(`\n${n} mail report tests passed`);
})().catch(e => { console.error('✗ ' + e.message); process.exit(1); });
