// KPI audit, Phase 2: aggregator receivables (FHEntries.receivables), worked
// out by hand. Run: node scripts/test-kpi-receivables.js
const E = require('../public/finance-entries.js');
const C = require('../public/commission.js');
let pass = 0, fail = 0;
const near = (a, b, m) => { if (a == null && b == null) { pass++; return; } if (a == null || b == null || Math.abs(a - b) > 0.01) { fail++; console.log('FAIL', m, a, 'expected', b); } else pass++; };
const dk = ms => new Date(ms + 4 * 3600e3).toISOString().slice(0, 10);
const at = d => Date.parse(d + 'T10:00:00Z');
const o = d => ({ channel: 'Talabat', location: 'Motor City', brand: 'T', receiptTotal: 105, discount: 0, netSales: 100, payment: 'CARD', cancelled: false, receivedAt: at(d) });
const cf = x => C.platformCostForOrder(x);
const per = 105 - 27.30 * 1.05; // expected payout per order: 76.335
const orders = [o('2026-10-05'), o('2026-10-06')];
// One payout of the 5 Oct sale, received 12 Oct.
const pay = [{ channel: 'Talabat', location: 'Motor City', periodFrom: '2026-10-05', periodTo: '2026-10-05', received: per, receivedOn: '2026-10-12', id: 'p1', ref: 'x' }];
const r = E.receivables(orders, pay, dk, cf, '2026-10-01', '2026-10-31', '2026-12-19', null);
near(r.expected, 2 * per, 'Expected = both sales’ expected payouts (76.335 each)');
near(r.received, per, 'Received = the payout matched to the 5 Oct sale');
near(r.outstanding, per, 'Outstanding = expected − received');
near(r.collection, 0.5, 'Collection % = received ÷ expected (1 of 2 sales paid)');
// Overdue is judged to the last recorded payout date (12 Oct): the 6 Oct sale is not yet
// past due then (cut-off 28 Sep), so overdue stays 0 (design: later sales are not tracked).
near(r.overdue, 0, 'Overdue judged as of the last payout date, not today');
// If the last payout was received on 19 Dec, the 6 Oct sale is 74 days old against a 14-day cut-off: overdue.
const pay2 = [{ ...pay[0], receivedOn: '2026-12-19' }];
const r2 = E.receivables(orders, pay2, dk, cf, '2026-10-01', '2026-10-31', '2026-12-19', null);
near(r2.overdue, per, 'Overdue: unpaid sale older than the 14-day cut-off, as of the last payout date');
// No payout at all: every sale is not tracked, so nothing is expected or collected.
const r3 = E.receivables(orders, [], dk, cf, '2026-10-01', '2026-10-31', '2026-12-19', null);
near(r3.expected, 0, 'no payouts: no tracked expectation');
near(r3.untracked, 2 * per, 'no payouts: both sales are not tracked');
near(r3.collection, null, 'collection is blank when nothing is tracked');
// Receivable summary feeds the tiles: still to receive = tracked − received.
near(E.receivableSummary({ expected: r.expected, received: r.received, expectedAll: r.expected, untracked: 0 }).stillToReceive, per, 'Still to Receive = tracked expected − received');
console.log(`${pass} passed${fail ? `, ${fail} failed` : ''}`);
process.exit(fail ? 1 : 0);
