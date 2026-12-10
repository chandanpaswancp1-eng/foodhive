// Parity test for public/pnl-figures.js (FHPnlFigures): the shared platform
// cost figures must equal the page's original code, to the cent, on real data.
//
// The "before" side is platformCosts exactly as it was before the move
// (scripts/fixtures/platform-costs-before.js, a snapshot). The "after" side
// is the shared module with the context the page now builds. Both run on the
// saved orders and finance documents in data/ when they are present locally
// (skipped otherwise, so the suite still runs on a clean checkout).
// Run: node scripts/test-pnl-figures.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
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

const oldSrc = fs.readFileSync(path.join(__dirname, 'fixtures', 'platform-costs-before.js'), 'utf8');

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
  // Estimated bank costs are now a separate field (aboveEst); fold them back into
  // 'above' so the comparison is still against the original code's single figure.
  const fold = x => { if (Array.isArray(x)) return x.map(fold); if (x && typeof x === 'object') { const o = {}; Object.keys(x).forEach(k => { if (k !== 'aboveEst') o[k] = fold(x[k]); }); if ('aboveEst' in x) o.above = (x.above || 0) + (x.aboveEst || 0); return o; } return x; };
  const after = fold(JSON.parse(JSON.stringify(F.platformCosts(orders, sc.from, sc.to, sc.opts, Object.assign(newCtx(), { filters: S.f })))));
  // Same figures to a thousandth of a fils (the estimate is summed in a separate step, so the last digits may differ).
  const near = (x, y) => { if (typeof x === 'number' && typeof y === 'number') return Math.abs(x - y) < 1e-6; if (Array.isArray(x) && Array.isArray(y)) return x.length === y.length && x.every((v, i) => near(v, y[i])); if (x && y && typeof x === 'object' && typeof y === 'object') { const kx = Object.keys(x).sort(), ky = Object.keys(y).sort(); return kx.join() === ky.join() && kx.every(k => near(x[k], y[k])); } return x === y; };
  ok(near(before, after), `${sc.name}: platformCosts equal (total ${before.total} vs ${after.total})`);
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
