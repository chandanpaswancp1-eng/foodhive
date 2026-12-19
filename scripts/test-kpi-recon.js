// KPI audit, Phase 2: reconciliation and tills (FHEntries.reconcile), worked
// out by hand. Run: node scripts/test-kpi-recon.js
const E = require('../public/finance-entries.js');
let pass = 0, fail = 0;
const near = (a, b, m) => { if (a == null && b == null) { pass++; return; } if (a == null || b == null || Math.abs(a - b) > 0.005) { fail++; console.log('FAIL', m, a, 'expected', b); } else pass++; };
const dayOf = ms => new Date(ms + 4 * 3600 * 1000).toISOString().slice(0, 10);
const at = d => Date.parse(d + 'T10:00:00Z');
const o = x => Object.assign({ location: 'Motor City', payment: 'CARD', channel: 'Own', cancelled: false, receivedAt: at('2026-10-05'), receiptTotal: 0, discount: 0 }, x);
// System (customer-paid): cash 105, card 210, Talabat 105 (undeclared), a cancelled cash 50 (never counted).
const orders = [
  o({ payment: 'CASH', receiptTotal: 105 }),
  o({ payment: 'CARD', receiptTotal: 210 }),
  o({ channel: 'Talabat', payment: '', receiptTotal: 105 }),
  o({ payment: 'CASH', receiptTotal: 50, cancelled: true }),
];
// Declared: cash 100 (short 5), card 210 (balanced). Talabat not declared.
const decl = [
  { date: '2026-10-05', location: 'Motor City', tender: 'Cash', declared: 100 },
  { date: '2026-10-05', location: 'Motor City', tender: 'Card', declared: 210 },
];
const r = E.reconcile(decl, orders, dayOf, [{ date: '2026-10-05', location: 'Motor City', opening: 200, closing: 290 }]);
near(r.variance, -5, 'Recon Variance = declared − system over declared lines (cash −5, card 0)');
near(r.cashVariance, -5, 'Cash Short/Excess = declared cash 100 − system cash 105');
near(r.undeclaredAmount, 105, 'Not Declared = Talabat system sales 105 with no declared line');
near(r.undeclared, 1, 'one undeclared line');
near(r.daysReconciled, 1, 'Days Reconciled: 1 branch-day with a declaration');
near(r.cancelledTotal, 50, 'cancelled paid amount is reported apart, never in system sales');
// Till: expected = opening 200 + cash sales 105 = 305; counted 290 → −15.
near(r.tills[0].expected, 305, 'till expected = opening float + cash sales');
near(r.tillVariance, -15, 'Till Count Variance = counted 290 − expected 305');
const nc = E.reconcile(decl, orders, dayOf, [{ date: '2026-10-05', location: 'Motor City', opening: 200, closing: null }]);
near(nc.tillVariance, null, 'no count, no till variance');
near(nc.tillsNotCounted, 1, 'a till day with no count is counted as not counted');
// Nothing declared at all: variance over declared lines is zero (not the whole system).
const none = E.reconcile([], orders, dayOf, []);
near(none.variance, 0, 'no declarations: Recon Variance is 0, the gap is Not Declared');
near(none.undeclaredAmount, 105 + 210 + 105, 'no declarations: all system sales are not declared (cash and card and Talabat, cancelled excluded)');
console.log(`${pass} passed${fail ? `, ${fail} failed` : ''}`);
process.exit(fail ? 1 : 0);
