// Parity test for public/pnl-figures.js (FHPnlFigures): the shared platform
// cost figures must equal the page's original code, to the cent, on real data.
//
// The "before" side is platformCosts exactly as it was in git HEAD's
// public/app.js (read with git show; not kept in this file). The "after" side
// is the shared module with the context the page now builds. Both run on the
// saved orders and finance documents in data/ when they are present locally
// (skipped otherwise, so the suite still runs on a clean checkout).
// Run: node scripts/test-pnl-figures.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');
const root = path.join(__dirname, '..');
const F = require('../public/pnl-figures.js');
const C = require('../public/commission.js');
const B = require('../public/fin-workbooks.js');
const E = require('../public/finance-entries.js');
let pass = 0, fail = 0, skipped = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };

const dataDir = path.join(root, 'data');
const orderFile = path.join(dataDir, 'all_orders.json');
const docFile = name => path.join(dataDir, 'entries', name + '.json');
if (!fs.existsSync(orderFile) || !fs.existsSync(docFile('agg_settlements'))) {
  console.log('skipped: no local orders or finance documents in data/');
  process.exit(0);
}

// Read the "before" code from git HEAD: from the cost constants through the end of platformCosts.
const head = execFileSync('git', ['show', 'HEAD:public/app.js'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const start = head.indexOf('const pcAll = ');
const pcStart = head.indexOf('function platformCosts(orders, from, to, opts = {}) {');
const pcEnd = head.indexOf('\n}\n', pcStart) + 3;
const oldSrc = head.slice(start, pcEnd);
if (start < 0 || pcStart < 0) { console.log('FAIL could not find the original code in git HEAD'); process.exit(1); }

const DUBAI_OFFSET_MS = 4 * 3600 * 1000;
const dubaiDate = t => new Date(new Date(t).getTime() + DUBAI_OFFSET_MS);
const pad = n => String(n).padStart(2, '0');
const dkey = t => { const d = dubaiDate(t); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };

const orders = JSON.parse(fs.readFileSync(orderFile, 'utf8'));
const readDoc = name => JSON.parse(fs.readFileSync(docFile(name), 'utf8'));
const docs = { settlements: readDoc('agg_settlements'), rates: readDoc('agg_rates'), mail: readDoc('agg_mailbox') };
const TODAY = '2026-12-09';

// "Before": the original code, with the page's globals provided.
const FB = { docs: {} };
Object.entries(docs).forEach(([k, d]) => { FB.docs[k] = d; });
const S = { orders, f: { location: 'All', channel: 'All', brand: 'All' } };
const oldCtx = vm.createContext({
  S, FB, dkey, FHCommission: C, FHBooks: B, FHEntries: E,
  fbDoc: kind => (FB.docs[kind] && FB.docs[kind].data) || null,
  feToday: () => TODAY,
});
vm.runInContext(oldSrc + '\n;({ platformCosts, mailChargeInfo, MAILC });', oldCtx);
const oldPC = (orders, from, to, opts) => vm.runInContext('platformCosts', oldCtx)(orders, from, to, opts);

// "After": the shared module with the page's context.
function newCtx() {
  const mail = F.mailIndex(docs.mail.data, orders, dkey);
  return { settlements: docs.settlements.data, rates: docs.rates.data, mail, dkey, filters: S.f, today: TODAY };
}

const scenarios = [
  { name: 'Nov 2026, all', from: '2026-11-01', to: '2026-11-30', f: {}, opts: {} },
  { name: 'Nov 2026, Motor City only', from: '2026-11-01', to: '2026-11-30', f: { location: 'Motor City' }, opts: {} },
  { name: 'Dec 1-8 2026, Jaddaf', from: '2026-12-01', to: '2026-12-08', f: { location: 'Jaddaf' }, opts: {} },
  { name: 'Aug 17 - Dec 8, all', from: '2026-08-17', to: '2026-12-08', f: {}, opts: {} },
  { name: 'Nov 2026, Talabat only', from: '2026-11-01', to: '2026-11-30', f: { channel: 'Talabat' }, opts: {} },
  { name: 'Nov 2026, brand filter (no fixed fees)', from: '2026-11-01', to: '2026-11-30', f: { brand: 'Bagel Bloom' }, opts: {} },
  { name: 'Nov 2026, explicit locs option', from: '2026-11-01', to: '2026-11-30', f: {}, opts: { locs: ['Jaddaf'] } },
];

for (const sc of scenarios) {
  S.f = Object.assign({ location: 'All', channel: 'All', brand: 'All' }, sc.f);
  const inScope = orders.filter(o => !sc.f.location || sc.f.location === 'All' || o.location === sc.f.location);
  const before = JSON.parse(JSON.stringify(oldPC(orders, sc.from, sc.to, sc.opts)));
  const after = JSON.parse(JSON.stringify(F.platformCosts(orders, sc.from, sc.to, sc.opts, Object.assign(newCtx(), { filters: S.f }))));
  ok(JSON.stringify(before) === JSON.stringify(after), `${sc.name}: platformCosts equal (total ${before.total} vs ${after.total})`);
  ok(Math.abs(after.total - (after.perOrder + after.adjust + after.fixed.total)) < 0.01, `${sc.name}: parts add up to total`);
  void inScope;
}

// Cost of one order, and the kitchen share of a month, against the original code.
const sample = orders.filter(o => !o.cancelled && dkey(o.receivedAt).startsWith('2026-11')).slice(0, 400);
const oldCost = vm.runInContext(`(function(o){ const m = mailShare(o); if (m) { const P = m.c.parts || {}; return ((P.commission || 0) + (P.payment || 0) + (P.delivery || 0) + (P.marketing || 0) + (P.other || 0)) * m.f; } const b = FHBooks.bankCost(o, fbDoc('settlements'), fbDoc('rates')); return b ? b.cost : FHCommission.platformCostForOrder(o); })`, oldCtx);
const ctxNow = newCtx();
ok(sample.every(o => Math.abs(oldCost(o) - F.orderCost(o, ctxNow)) < 1e-9), 'order cost: every sampled November order equal');
const shares = F.shareOf(orders, '2026-11', dkey, ['Motor City', 'Jaddaf']);
ok(Math.abs(shares['Motor City'] + shares['Jaddaf'] - 1) < 1e-9, 'kitchen shares sum to 1');

console.log(`${pass} passed${fail ? `, ${fail} failed` : ''}`);
process.exit(fail ? 1 : 0);
