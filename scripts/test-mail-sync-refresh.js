#!/usr/bin/env node
/* Tests for mailSyncForRefresh (api/_lib/mail-sync.js): the bank report read
 * that Sync Now runs. In memory, synthetic rows only, no Gmail.
 * Run: node scripts/test-mail-sync-refresh.js */
const assert = require('assert');
const FHMail = require('../public/mail-report.js');
const { mailSyncForRefresh, mailSyncFacts } = require('../api/_lib/mail-sync.js');

let n = 0;
const check = (name, fn) => { fn(); n++; console.log('  ✓ ' + name); };
const checkAsync = async (name, fn) => { await fn(); n++; console.log('  ✓ ' + name); };

const H = FHMail.HEADER.join(',');
const line = (tx, month, bank, advice, ref, agg, brand, desc, amount, status) =>
  [tx, month, bank, advice, ref, agg, brand, `"${desc}"`, amount, 'AED', status].join(',');
const csv = rows => [H, ...rows].join('\r\n') + '\r\n';
const REPORT = csv([
  line('2026-12-15', '2026-12', 'Emirates NBD', 'Bank Credit Advice', 'T1', 'Talabat', 'Mankousha', 'Balance Net Online sales till 11th Dec-2026   Mankousha', '2108.49', 'Reconciled (Bank + Aggregator)'),
]);

const memIo = () => {
  const store = {};
  return {
    store,
    readDoc: async k => (store[k] === undefined ? null : JSON.parse(JSON.stringify(store[k]))),
    writeDoc: async (k, v) => { store[k] = JSON.parse(JSON.stringify(v)); },
    withLock: async (name, fn) => fn()
  };
};
const NOW = Date.parse('2026-12-17T08:00:00Z');
const source = (csvText, messageId = 'msg-r1') => async () => ({ messageId, receivedAt: NOW, csv: csvText });

(async () => {
  console.log('Sync Now bank report read');

  await checkAsync('not configured: skipped quietly, nothing written', async () => {
    const io = memIo();
    const out = await mailSyncForRefresh({ io, source: source(REPORT), configured: () => false, now: NOW });
    assert.deepStrictEqual(out, { skipped: 'Gmail not configured' });
    assert.deepStrictEqual(Object.keys(io.store), [], 'no document touched');
  });

  await checkAsync('configured: saves the payouts and bumps the refetch stamp', async () => {
    const io = memIo();
    const out = await mailSyncForRefresh({ io, source: source(REPORT), configured: () => true, now: NOW });
    assert.strictEqual(out.ok, true, out.error);
    assert.strictEqual(io.store['ref_index.json'].fin_mail, NOW, 'open pages refetch');
    assert.ok(io.store['agg_mailbox.json'].data.payouts.some(p => p.channel === 'Talabat' && p.paid === 2108.49));
  });

  await checkAsync('a second press with the same report is unchanged', async () => {
    const io = memIo();
    await mailSyncForRefresh({ io, source: source(REPORT), configured: () => true, now: NOW });
    const again = await mailSyncForRefresh({ io, source: source(REPORT), configured: () => true, now: NOW });
    assert.strictEqual(again.ok, true);
    assert.strictEqual(again.unchanged, true);
  });

  await checkAsync('a source slower than the deadline returns an error, not a hang', async () => {
    const io = memIo();
    const slow = () => new Promise(resolve => setTimeout(() => resolve({ messageId: 'x', csv: REPORT }), 500));
    const t0 = Date.now();
    const out = await mailSyncForRefresh({ io, source: slow, configured: () => true, timeoutMs: 50, now: NOW });
    assert.strictEqual(out.ok, false);
    assert.match(out.error, /timed out/);
    assert.ok(Date.now() - t0 < 400, 'returned at the deadline');
  });

  await checkAsync('a bad report is reported and nothing is saved', async () => {
    const io = memIo();
    const bad = csv([line('2026-12-15', '2026-12', 'Emirates NBD', 'Bank Credit Advice', 'T9', 'Unknown Co', 'X', 'Balance Net Online sales till 11th Dec-2026   X', '5', 'Reconciled')]);
    const out = await mailSyncForRefresh({ io, source: source(bad), configured: () => true, now: NOW });
    assert.strictEqual(out.ok, false);
    assert.strictEqual(io.store['ref_index.json'], undefined, 'no stamp bump on a refused report');
  });

  const N = (brand, amount) => ({ subject: `Your payment is on the way | ${brand}`, day: '2026-12-17', text: `Total amount: AED ${amount} Description: Balance Net Online sales till 14th Dec-2026 ${brand} Beneficiary name: TEST LLC` });
  const C = (ref, amount) => ({ text: `Transaction Reference ${ref} Transaction Date 17-12-2026 Payment Amount ${amount} Payment Currency AED` });
  const mails = async () => ({ notices: [N('Brand A', '300.00'), N('Brand B', '45.25')], credits: [C('X1', '300.00')], refused: 0 });

  await checkAsync('Talabat mails: a credited notice is saved after the report, the other waits', async () => {
    const io = memIo();
    const out = await mailSyncForRefresh({ io, source: source(REPORT), configured: () => true, notices: mails, now: NOW });
    assert.strictEqual(out.ok, true);
    assert.deepStrictEqual({ runs: out.direct.runs, transfers: out.direct.transfers, amount: out.direct.amount, waiting: out.direct.waiting }, { runs: 1, transfers: 1, amount: 300, waiting: 1 });
    const saved = io.store['agg_mailbox.json'].data.payouts.filter(p => p.channel === 'Talabat');
    assert.deepStrictEqual(saved.map(p => [p.periodFrom, p.periodTo, p.paid, p.bank]), [['2026-12-11', '2026-12-11', 2108.49, true], ['2026-12-12', '2026-12-14', 300, true]]);
    const again = await mailSyncForRefresh({ io, source: source(REPORT), configured: () => true, notices: mails, now: NOW + 60000 });
    assert.strictEqual(again.direct.changed, false, 'the same mails read again change nothing');
    assert.strictEqual(io.store['mail_sync.json'].direct.runs, 1);
    assert.match(mailSyncFacts(io.store['mail_sync.json'], true).note, /Talabat since the report: 1 run\(s\), AED 300\.00, 1 notice\(s\) waiting/);
  });

  await checkAsync('Talabat mails: a failed read keeps the report result and the saved payouts', async () => {
    const io = memIo();
    const out = await mailSyncForRefresh({ io, source: source(REPORT), configured: () => true, notices: async () => { throw new Error('Gmail could not be reached'); }, now: NOW });
    assert.strictEqual(out.ok, true);
    assert.deepStrictEqual(out.direct, { ok: false, error: 'Gmail could not be reached' });
    assert.strictEqual(io.store['agg_mailbox.json'].data.payouts.length, 1);
  });

  await checkAsync('no notices reader: the report alone, as before', async () => {
    const out = await mailSyncForRefresh({ io: memIo(), source: source(REPORT), configured: () => true, now: NOW });
    assert.strictEqual(out.direct, undefined);
  });

  check('mailSyncFacts: not configured, not run yet, and a good run', () => {
    assert.deepStrictEqual(mailSyncFacts(null, false), { configured: false });
    assert.strictEqual(mailSyncFacts(null, true).note, 'Not run yet');
    const f = mailSyncFacts({ lastRunAt: NOW, rows: 1, receivedAt: NOW, totals: { Talabat: { amount: 2108.49 } }, warnings: [] }, true);
    assert.strictEqual(f.configured, true);
    assert.match(f.note, /1 rows · AED 2108\.49/);
  });

  console.log(`\n${n} checks passed`);
})().catch(e => { console.error(e); process.exit(1); });
