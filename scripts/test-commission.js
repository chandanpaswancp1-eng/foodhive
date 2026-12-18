/* Tests for public/commission.js (FHCommission): the signed aggregator
   contracts (re-read 8 Dec 2026, incl. Keeta's General Terms). Run: node scripts/test-commission.js */
const assert = require('assert');
const C = require('../public/commission.js');
let pass = 0, fail = 0;
function t(name, fn) { try { fn(); pass++; console.log('ok  ', name); } catch (e) { fail++; console.log('FAIL', name, '\n     ', e.message); } }
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.005, `${msg || ''} expected ${b}, got ${a}`);
const at = d => Date.parse(d + 'T12:00:00+04:00');
const O = (channel, d, net, extra = {}) => Object.assign({ channel, receivedAt: at(d), netSales: net, receiptTotal: net * 1.05, discount: 0, location: 'Motor City' }, extra);

t('commission on the VAT-inclusive base at contract rates', () => {
  close(C.commissionForOrder(O('Talabat', '2026-11-01', 100)), 27.30, 'Talabat 26% of 105');
  close(C.commissionForOrder(O('Deliveroo', '2026-09-22', 100)), 0, 'Deliveroo 0% to 22 Sep');
  close(C.commissionForOrder(O('Deliveroo', '2026-10-23', 100)), 10.50, 'Deliveroo 10% to 23 Oct');
  close(C.commissionForOrder(O('Deliveroo', '2026-10-24', 100)), 29.40, 'Deliveroo 28% from 24 Oct');
  close(C.commissionForOrder(O('Careem', '2026-11-01', 100)), 26.25, 'Careem 25%');
  close(C.commissionForOrder(O('Noon', '2026-11-01', 100)), 22.05, 'Noon 21%');
  close(C.commissionForOrder(O('Keeta 2.0', '2026-11-01', 100)), 28.35 / 1.05, 'Keeta 27%, ex-VAT (its fees include VAT, GTC 6.5)');
  close(C.commissionForOrder(O('Keeta 2.0', '2026-11-01', 15)), (6 + 0.315) / 1.05, 'Keeta AED 6 minimum + 2% on top, ex-VAT');
  close(C.commissionForOrder(O('Take Away', '2026-11-01', 100)), 0);
  close(C.rateForChannel('Talabat', at('2026-11-01')), 0.273);
  close(C.rateForChannel('Noon', at('2026-11-01')), 0.2205);
});
t('Careem marketing commitment 4% of Net Sales (ex-VAT), its own line', () => {
  close(C.careemMarketing(O('Careem', '2026-11-01', 100)), 4);
  close(C.careemMarketing(O('Talabat', '2026-11-01', 100)), 0);
  close(C.platformCostForOrder(O('Careem', '2026-11-01', 100)), 30.25);
});
t('Keeta AED 4 subsidy: pre-voucher >= 25, first 12 months of each shop, not cancelled', () => {
  assert.strictEqual(C.keetaSubsidy(O('Keeta 2.0', '2026-11-01', 10, { receiptTotal: 25 })), 4 / 1.05);
  assert.strictEqual(C.keetaSubsidy(O('Keeta 2.0', '2026-11-01', 10, { receiptTotal: 24.99 })), 0);
  assert.strictEqual(C.keetaSubsidy(O('Keeta 2.0', '2026-09-27', 30)), 0, 'before Motor City opened');
  assert.strictEqual(C.keetaSubsidy(O('Keeta 2.0', '2027-09-28', 30)), 0, 'after 12 months');
  assert.strictEqual(C.keetaSubsidy(O('Keeta 2.0', '2027-09-27', 30)), 4 / 1.05);
  assert.strictEqual(C.keetaSubsidy(O('Keeta 2.0', '2026-11-15', 30, { location: 'Jaddaf' })), 0, 'Jaddaf opened 16 Nov');
  assert.strictEqual(C.keetaSubsidy(O('Keeta 2.0', '2026-11-16', 30, { location: 'Jaddaf' })), 4 / 1.05);
  assert.strictEqual(C.keetaSubsidy(O('Keeta 2.0', '2026-11-01', 30, { cancelled: true })), 0);
  assert.strictEqual(C.keetaSubsidy(O('Talabat', '2026-11-01', 30)), 0);
});
t('fixed monthly fees prorated by day, by kitchen and channel', () => {
  const dec = C.fixedFees('2026-12-01', '2026-12-31', ['Motor City']);
  close(dec.total, 4300 + 250); close(dec.byChannel.Deliveroo, 4300); close(dec.byChannel.Talabat, 250);
  close(C.fixedFees('2026-12-15', '2026-12-31').total, (4300 + 250) * 17 / 31);
  close(C.fixedFees('2026-12-01', '2026-12-31', ['Jaddaf']).total, 0);
  close(C.fixedFees('2026-10-01', '2026-10-31').total, 250 * 11 / 31, 'Talabat from 21 Oct');
  close(C.fixedFees('2026-11-01', '2026-11-30').total, 250, 'November: Talabat only');
  close(C.fixedFees('2026-12-01', '2026-12-31', null, ['Talabat']).total, 250);
  close(C.fixedFees('2026-12-05', '2026-12-01').total, 0);
});
t('base is menu items only: delivery / packaging charges (Jaddaf) are left out', () => {
  // net 100 incl. charges 10.50 (VAT-incl.): base = 105 - 10.50 = 94.50
  close(C.commissionForOrder(O('Noon', '2026-11-20', 100, { charges: 10.5, location: 'Jaddaf' })), 94.5 * 0.21);
  close(C.commissionForOrder(O('Talabat', '2026-11-20', 100, { charges: 10.5, location: 'Jaddaf' })), 94.5 * 0.26);
  // Keeta subsidy threshold on items before vouchers: receipt 30 with 7 charges -> 23 < 25
  assert.strictEqual(C.keetaSubsidy(O('Keeta 2.0', '2026-11-20', 20, { receiptTotal: 30, charges: 7, location: 'Jaddaf' })), 0);
  assert.strictEqual(C.keetaSubsidy(O('Keeta 2.0', '2026-11-20', 30, { receiptTotal: 32, charges: 7, location: 'Jaddaf' })), 4 / 1.05);
});
t('Deliveroo: the 12 Aug pack governs Sports City; 6 Jul dates only at the brands\' other sites', () => {
  // Motor City (Sports City): 12 Aug schedule for every brand, July brands included.
  close(C.commissionForOrder(O('Deliveroo', '2026-09-16', 100, { brand: 'Highway Burger' })), 0, 'Aug pack: 0% to 22 Sep');
  close(C.commissionForOrder(O('Deliveroo', '2026-09-27', 100, { brand: 'Bagel Bloom' })), 10.5, 'Aug pack: 10% 23 Sep-23 Oct');
  close(C.commissionForOrder(O('Deliveroo', '2026-10-24', 100, { brand: 'Highway Burger' })), 29.4);
  close(C.commissionForOrder(O('Deliveroo', '2026-09-27', 100, { brand: 'Alfredo Pasta' })), 10.5, 'August contract brand');
  // Another kitchen (Al Wasl / Jaddaf): the July pack's dates.
  const J = { location: 'Jaddaf' };
  close(C.commissionForOrder(O('Deliveroo', '2026-08-13', 100, { brand: 'Highway Burger', ...J })), 0);
  close(C.commissionForOrder(O('Deliveroo', '2026-08-14', 100, { brand: 'Highway Burger', ...J })), 10.5);
  close(C.commissionForOrder(O('Deliveroo', '2026-09-16', 100, { brand: 'Akbar Tabkha', ...J })), 29.4);
});
t('Careem commission is on the whole order value, charges included (agreement: Restaurant Charges)', () => {
  // AED 100 net, AED 15 charges (delivery and packaging): base 105 incl. VAT, rate 23% + 2% = 25%
  const o = { channel: 'Careem', netSales: 100, receiptTotal: 105, charges: 15, deliveryCharges: 10, receivedAt: Date.parse('2026-11-01T10:00:00Z') };
  // Same convention as every platform: the fee is taken on the VAT-inclusive base (105 × 25%).
  close(C.commissionForOrder(o), 0.25 * 105, 0.01);
});

t('Careem marketing base excludes delivery fees but keeps packaging (Schedule 1)', () => {
  // AED 100 net goods, AED 10 delivery and AED 5 packaging in the charges: base 100 − 10 = 90 ex-VAT
  const o = { channel: 'Careem', netSales: 100, receiptTotal: 105, charges: 15, deliveryCharges: 10, receivedAt: Date.parse('2026-11-01T10:00:00Z') };
  close(C.careemMarketing(o), 0.04 * (100 - 10 / 1.05), 0.001);
});

t('Careem marketing commitment starts in the second month (Sep 2026)', () => {
  close(C.careemMarketing(O('Careem', '2026-08-31', 100)), 0);
  close(C.careemMarketing(O('Careem', '2026-09-01', 100)), 4);
});
t('Payout dates follow the contracts', () => {
  // Deliveroo: week Mon-Sun, paid within 2 business days of the Sunday (Tuesday).
  assert.strictEqual(C.payoutDue('Deliveroo', '2026-12-02').dueOn, '2026-12-08');
  assert.strictEqual(C.payoutDue('Deliveroo', '2026-12-06').dueOn, '2026-12-08');
  assert.strictEqual(C.payoutDue('Deliveroo', '2026-12-07').dueOn, '2026-12-15');
  // Noon fortnights line up with Zoho's transfers (7 Sep, 22 Sep, 7 Oct).
  assert.strictEqual(C.payoutDue('Noon', '2026-09-01').periodEnd, '2026-09-13');
  assert.strictEqual(C.payoutDue('Noon', '2026-09-20').periodEnd, '2026-09-27');
  // Noon: remittance is observed 7 days after the period (bank credits 5–8), not a contract term.
  assert.strictEqual(C.payoutDue('Noon', '2026-09-20').dueOn, '2026-10-04');
  assert.strictEqual(C.payoutDue('Noon', '2026-09-20').contracted, false);
  // Talabat: twice a week (Sat–Mon, Tue–Fri), paid about 4 days later (observed bank credits 2–5).
  // The LOA sets no frequency, so it is expected, not contracted.
  assert.deepStrictEqual(C.payoutDue('Talabat', '2026-11-22'), { periodFrom: '2026-11-21', periodEnd: '2026-11-23', dueOn: '2026-11-27', contracted: false });
  assert.deepStrictEqual(C.payoutDue('Talabat', '2026-11-17'), { periodFrom: '2026-11-17', periodEnd: '2026-11-20', dueOn: '2026-11-24', contracted: false });
  assert.strictEqual(C.payoutDue('Take Away', '2026-12-01'), null);
});
t('Keeta General Terms: packaging stays in the base, delivery charges do not', () => {
  // net 100 incl. charges 10.50 of which delivery 6.30: base = 105 - 6.30 = 98.70, 27%
  close(C.commissionForOrder(O('Keeta 2.0', '2026-11-20', 100, { charges: 10.5, deliveryCharges: 6.3, location: 'Jaddaf' })), 98.7 * 0.27 / 1.05);
  // charges not split: all left out, as before
  close(C.commissionForOrder(O('Keeta 2.0', '2026-11-20', 100, { charges: 10.5, location: 'Jaddaf' })), 94.5 * 0.27 / 1.05);
  // other channels still leave out every charge
  close(C.commissionForOrder(O('Talabat', '2026-11-20', 100, { charges: 10.5, deliveryCharges: 6.3, location: 'Jaddaf' })), 94.5 * 0.26);
});
t('Keeta payout cycles 1-7 / 8-14 / 15-21 / 22-end, paid within 4 business days', () => {
  assert.deepStrictEqual(C.payoutDue('Keeta 2.0', '2026-12-05'), { periodFrom: '2026-12-01', periodEnd: '2026-12-07', dueOn: '2026-12-11', contracted: true });
  assert.deepStrictEqual(C.payoutDue('Keeta 2.0', '2026-12-14'), { periodFrom: '2026-12-08', periodEnd: '2026-12-14', dueOn: '2026-12-18', contracted: true });
  assert.deepStrictEqual(C.payoutDue('Keeta 2.0', '2027-02-23'), { periodFrom: '2027-02-22', periodEnd: '2027-02-28', dueOn: '2027-03-04', contracted: true });
});
t('Noon 2% cancellation fee on orders cancelled after acceptance only', () => {
  close(C.cancelFee(O('Noon', '2026-11-20', 100, { cancelled: true, postCancelled: true })), 2.1);
  close(C.cancelFee(O('Noon', '2026-11-20', 100, { cancelled: true })), 0);
  close(C.cancelFee(O('Noon', '2026-11-20', 100, { postCancelled: true })), 0);
  close(C.cancelFee(O('Talabat', '2026-11-20', 100, { cancelled: true, postCancelled: true })), 0);
});
t('Fixed fees: per-brand list and days netted from settlements', () => {
  const fees = [{ channel: 'Talabat', label: 'A', location: 'Motor City', perMonth: 300, from: '2026-11-01' }, { channel: 'Talabat', label: 'B', location: 'Motor City', perMonth: 300, from: '2026-11-21' }];
  // No settlements: both count, by day (November has 30 days).
  assert.strictEqual(C.fixedFees('2026-11-01', '2026-11-30', null, null, fees).total, 300 + 100);
  // Settled to 20 Nov: fee A started before, so it is inside the last runs' rate; B counts after 20 Nov only.
  const r = C.fixedFees('2026-11-01', '2026-11-30', null, null, fees, () => '2026-11-20');
  assert.strictEqual(r.total, 100);
  assert.deepStrictEqual(r.rows.map(x => x.label), ['B']);
  // Default list unchanged when no list is given.
  assert.ok(C.fixedFees('2026-12-01', '2026-12-31', null, ['Deliveroo']).total === 4300);
});
// Contract terms shown on the dashboard: rate on the base, per platform.
t('contractTerms: Talabat 24% + 2% = 26%', () => { const r = C.contractTerms('Talabat', at('2026-12-01')); close(r.commission, 0.24); close(r.fee, 0.02); close(r.total, 0.26); });
t('contractTerms: Careem 23% + 2% with the 4% marketing note', () => { const r = C.contractTerms('Careem', at('2026-12-01')); close(r.total, 0.25); assert.ok(/4% marketing/.test(r.note)); });
t('contractTerms: Noon 19% + 2% = 21%', () => close(C.contractTerms('Noon', at('2026-12-01')).total, 0.21));
t('contractTerms: Keeta 25% + 2% = 27% with the AED 6 minimum note', () => { const r = C.contractTerms('Keeta 2.0', at('2026-12-01')); close(r.total, 0.27); assert.ok(/AED 6 minimum/.test(r.note)); });
t('contractTerms: Deliveroo follows its date tiers (0, 10, 28%)', () => {
  close(C.contractTerms('Deliveroo', at('2026-09-01')).total, 0);
  close(C.contractTerms('Deliveroo', at('2026-10-01')).total, 0.10);
  close(C.contractTerms('Deliveroo', at('2026-12-01')).total, 0.28);
  assert.ok(/Rate changes on 2026-09-23/.test(C.contractTerms('Deliveroo', at('2026-09-01')).note));
});
t('contractTerms: channel without a contract returns null', () => assert.strictEqual(C.contractTerms('Take Away / Direct', at('2026-12-01')), null));
t('contractTerms: total equals contractRate for every channel', () => ['Talabat', 'Careem', 'Noon', 'Keeta 2.0', 'Deliveroo'].forEach(c => close(C.contractTerms(c, at('2026-12-01')).total, C.contractRate(c, at('2026-12-01')))));
console.log(`\n${pass} passed${fail ? `, ${fail} FAILED` : ''}`);
process.exit(fail ? 1 : 0);
