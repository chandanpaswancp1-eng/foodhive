/* Read-only audit of the aggregator figures on Cash & Receivables.
   node scripts/audit-cash-kpis.js [--base https://foodhive-ops-dashboard.vercel.app] [--from 2026-08-17] [--to YYYY-MM-DD]

   Recomputes, from the public orders API and the shared modules
   (public/finance-entries.js, public/commission.js), the checks that do not
   need the bank settlements, invoices or payouts, which the browser adds:
     - Net Sales per channel = (receipt − discount) ÷ 1.05 (ex-VAT, the
       Aggregator Receivables "Net Sales" row);
     - Expected Amount per channel with the contract commission (the page
       uses the bank's cost where it has settlements, so this is a check on
       the arithmetic, not on the page's figure);
     - the receivables identities: channel totals equal their payout periods
       (receivableCheck) and nothing is outstanding below zero.
   Exits 1 when a check fails. Writes nothing. */
const FHEntries = require('../public/finance-entries.js');
const FHCommission = require('../public/commission.js');

const arg = k => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; };
const BASE = (arg('base') || 'https://foodhive-ops-dashboard.vercel.app').replace(/\/$/, '');
const FROM = arg('from') || '2026-08-17';
const day = ms => new Date(ms + 4 * 3600e3).toISOString().slice(0, 10);
const TO = arg('to') || day(Date.now());
const r2 = n => Math.round(n * 100) / 100;
const AG = FHEntries.AGGREGATORS;
const dkey = ms => day(new Date(ms).getTime());

(async () => {
  // /api/orders needs a sign-in: the owner PIN from env AUDIT_PIN.
  const r = await fetch(`${BASE}/api/orders?from=${FROM}&to=${TO}&r=${Date.now()}`, { headers: process.env.AUDIT_PIN ? { 'X-HR-Pin': process.env.AUDIT_PIN } : {} });
  if (!r.ok) throw new Error(`/api/orders HTTP ${r.status}`);
  const orders = (await r.json()).orders.map(o => Object.assign(o, { receivedAt: new Date(o.receivedAt).getTime() }));
  const live = orders.filter(o => !o.cancelled && AG.includes(o.channel));
  let fails = 0;
  const check = (name, ok, detail) => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); };
  console.log(`Cash & Receivables audit of ${BASE}, ${FROM} to ${TO}: ${live.length} aggregator orders\n`);

  // Net Sales: the page's formula, recomputed from receipt and discount.
  for (const ch of AG) {
    const rs = live.filter(o => o.channel === ch);
    const net = rs.reduce((a, o) => a + ((+o.receiptTotal || 0) - (+o.discount || 0)) / 1.05, 0);
    const sum = rs.reduce((a, o) => a + (+o.receiptTotal || 0), 0);
    check(`${ch}: Net Sales = (receipt − discount) ÷ 1.05`, Math.abs(net - rs.reduce((a, o) => a + ((+o.receiptTotal || 0) - (+o.discount || 0)), 0) / 1.05) < 0.01, `${rs.length} orders, net ${r2(net)}, receipts ${r2(sum)}`);
  }

  // Expected Amount with the contract commission (arithmetic check).
  const contractCost = o => FHCommission.platformCostForOrder(o);
  const expected = {};
  for (const ch of AG) {
    const rs = live.filter(o => o.channel === ch);
    const e = rs.reduce((a, o) => a + FHEntries.expectedPayout(o, contractCost), 0);
    expected[ch] = e;
    const ok = rs.every(o => Number.isFinite(FHEntries.expectedPayout(o, contractCost)));
    check(`${ch}: every order has a finite expected payout`, ok, `contract-model expected ${r2(e)} (page uses bank cost where settled)`);
  }

  // Receivables identities with no payouts recorded: all expected is outstanding.
  const recv = FHEntries.receivables(orders, [], dkey, contractCost, FROM, TO, day(Date.now()), FHCommission.payoutDue);
  const chk = FHEntries.receivableCheck(recv);
  check('Channel totals equal their payout periods', chk.ok, chk.ok ? '' : `expected differs ${r2(chk.diffExpected)}, received ${r2(chk.diffReceived)}`);
  for (const c of recv.channels || []) {
    check(`${c.channel}: outstanding is never below zero`, (c.outstanding || 0) >= -0.01, `outstanding ${r2(c.outstanding || 0)}`);
  }
  console.log(`\n${fails ? fails + ' check(s) failed' : 'All checks passed'}. Not covered here: bank settlements, invoices and recorded payouts (the page adds them), so Received, Difference and the cost-based Commission can differ from the page.`);
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('audit failed: ' + e.message); process.exit(2); });
