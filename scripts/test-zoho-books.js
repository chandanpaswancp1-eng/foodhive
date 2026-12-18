#!/usr/bin/env node
/* Zoho books completeness: the rules in public/zoho-books.js. Synthetic data only.
 * Run: node scripts/test-zoho-books.js */
const assert = require('assert');
const Z = require('../public/zoho-books.js');

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log('ok   ' + name); };

t('only card and cash-or-bank accounts below zero count as negative banks', () => {
  const r = Z.negativeBanks([
    { name: 'Bank A', type: 'bank', balance: -100 },
    { name: 'Till', type: 'cash', balance: -5 },
    { name: 'Card', type: 'credit_card', balance: -900 },
    { name: 'Wallet', type: 'bank', balance: 20 }
  ]);
  assert.deepStrictEqual(r.map(x => x.name), ['Bank A', 'Till']);
});

t('a channel with no transfer for 14 days, or never, is stale; a recent one is not', () => {
  const s = Z.staleChannels({ Talabat: '2026-10-07', Noon: '2026-12-15', Keeta: null }, '2026-12-18');
  assert.deepStrictEqual(s.map(x => x.channel), ['Talabat', 'Keeta']);
  assert.strictEqual(Z.staleChannels({ Noon: '2026-12-05' }, '2026-12-18').length, 0, '13 days is still fine');
  // Cash A/c is not an aggregator: an old cash movement is not a missing transfer.
  assert.strictEqual(Z.staleChannels({ Cash: '2026-09-30', Noon: '2026-12-15' }, '2026-12-18').length, 0, 'Cash is not a transfer channel');
  // A payout read cut off at its cap is a gap, not silent.
  const cut = Z.check({ trend: [], bankAccounts: [], lastActivity: { Noon: '2026-12-15' }, orderNet: {}, today: '2026-12-18', current: '2026-12', truncated: ['Noon'] });
  assert.strictEqual(cut.status, 'incomplete'); assert.ok(cut.gaps.some(g => /payout history cut off for Noon/.test(g)));
});

t('a month is booked when income is at least 80% of order net sales; the current month is left out', () => {
  const trend = [{ key: '2026-10', income: 90 }, { key: '2026-11', income: 70 }, { key: '2026-12', income: 0 }];
  const m = Z.monthChecks(trend, { '2026-10': 100, '2026-11': 100, '2026-12': 50 }, '2026-12');
  assert.deepStrictEqual(m.map(x => [x.month, x.booked]), [['2026-10', true], ['2026-11', false]]);
});

t('months with no order sales are skipped, not treated as gaps', () => {
  assert.strictEqual(Z.monthChecks([{ key: '2026-03', income: 0 }], {}, '2026-12').length, 0);
});

t('check: incomplete when any reason holds, and the note names each reason', () => {
  const books = Z.check({
    trend: [{ key: '2026-10', income: 5 }],
    bankAccounts: [{ name: 'EI', type: 'bank', balance: -76629.63 }],
    lastActivity: { Talabat: '2026-10-07' },
    orderNet: { '2026-10': 1000 },
    today: '2026-12-18', current: '2026-12'
  });
  assert.strictEqual(books.status, 'incomplete');
  assert.strictEqual(books.gaps.length, 3);
  assert.ok(books.note.includes('income not booked for 2026-10'));
  assert.ok(books.note.includes('bank below zero: EI'));
  assert.ok(books.note.includes('no transfer since Talabat 2026-10-07'));
});

t('check: complete when every month is booked, banks are positive and channels are recent', () => {
  const books = Z.check({
    trend: [{ key: '2026-11', income: 990 }],
    bankAccounts: [{ name: 'Cash', type: 'cash', balance: 100 }],
    lastActivity: { Noon: '2026-12-16' },
    orderNet: { '2026-11': 1000 },
    today: '2026-12-18', current: '2026-12'
  });
  assert.strictEqual(books.status, 'complete');
  assert.strictEqual(books.note, null);
  assert.strictEqual(books.booksCompleteThrough, '2026-11');
});

t('check: with no order totals the month test is skipped; bank and transfer gaps still show', () => {
  const books = Z.check({
    trend: [{ key: '2026-10', income: 0 }],
    bankAccounts: [{ name: 'EI', type: 'bank', balance: -1 }],
    lastActivity: {},
    orderNet: null,
    today: '2026-12-18', current: '2026-12'
  });
  assert.deepStrictEqual(books.unbooked, []);
  assert.strictEqual(books.status, 'incomplete');
});

console.log(`\n${passed} passed`);
