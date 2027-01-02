/* The daily check's quiet mode prints nothing private (this repository's run
   logs are public) and still counts failures. Run: node scripts/test-daily-check.js */
const assert = require('assert');
const { audit } = require('./audit-data.js');

const at = Date.parse('2026-12-30T10:00:00+04:00');
const order = (id, location, over = {}) => ({ id, location, source: location === 'Jaddaf' ? 'urbanpiper' : 'grubcenter', brand: 'SecretBrand', receivedAt: at, receiptTotal: 105, discount: 0, netSales: 100, charges: 0, cancelled: false, ...over });
const data = (orders, sj) => ({
  oj: { orders, lastSync: at + 3600e3 },
  lj: { items: orders.map(o => ({ orderId: o.id, brand: o.brand, lineTotal: 105 })) },
  aj: { items: [] },
  sj
});
const run = (d, quiet) => { const lines = []; const fails = audit(d, { from: '2026-12-01', today: '2026-12-31', quiet, log: l => lines.push(l) }); return { fails, text: lines.join('\n') }; };

const clean = run(data([order('gc_1', 'Motor City'), order('up_2', 'Jaddaf')], { sources: [{ name: 'GrubCENTER orders', status: 'ok' }, { name: 'GRPO', status: 'stale' }], connections: [{ name: 'Neon', state: 'ok' }] }), true);
assert.strictEqual(clean.fails, 0, clean.text);
assert.ok(/NOTE {2}Source GRPO: stale/.test(clean.text), 'stale is listed, not failed');

// Jaddaf missing yesterday, a negative amount, a source and a connection in error.
const bad = run(data([order('gc_777123', 'Motor City', { netSales: -5 })], {
  sources: [{ name: 'Zoho Books', status: 'error', error: 'host db.internal.example refused 9,500.00' }],
  connections: [{ name: 'Atlas session (UrbanPiper)', state: 'error', detail: 'Token Expired for person@example.com' }]
}), true);
assert.strictEqual(bad.fails, 4, bad.text); // negative amount, no Jaddaf yesterday, source, connection
['gc_777123', 'SecretBrand', 'db.internal', '9,500', 'person@example.com', 'Token Expired', 'AED'].forEach(w => assert.ok(!bad.text.includes(w), 'quiet output leaks ' + w));
assert.ok(bad.text.includes('FAIL  Source Zoho Books: error') && bad.text.includes('FAIL  Yesterday has Jaddaf orders'));

// Today's lines are pulled only while a dashboard is open (or overnight), apart
// from the orders, so a new order without lines today is normal. An earlier day
// without them is not.
const noLines = receivedAt => {
  const d = data([order('gc_1', 'Motor City'), order('up_2', 'Jaddaf')], {});
  d.oj.orders.push(order('gc_3', 'Motor City', { receivedAt }));
  d.oj.lastSync = Date.parse('2026-12-31T14:00:00+04:00');
  return run(d, true);
};
const lineCheck = 'Every active order before today has item lines';
const todays = noLines(Date.parse('2026-12-31T13:00:00+04:00'));
assert.strictEqual(todays.fails, 0, todays.text);
const older = noLines(at);
assert.strictEqual(older.fails, 1, older.text);
assert.ok(older.text.includes('FAIL  ' + lineCheck), older.text);

// The full mode keeps the detail for a local run.
assert.ok(run(data([order('gc_1', 'Motor City')], { sources: [{ name: 'Zoho Books', status: 'error', error: 'boom' }] }), false).text.includes('boom'));
// Workflows never print a reply body (amounts, ids), and the routes that run
// syncs keep the long limit: at 60 s the nightly job was killed every night.
const fs = require('fs'), path = require('path');
const wfDir = path.join(__dirname, '..', '.github', 'workflows');
fs.readdirSync(wfDir).forEach(f => assert.ok(!/\bcat\s+\S*response|jq\s+\.\s/.test(fs.readFileSync(path.join(wfDir, f), 'utf8')), f + ' prints a reply body'));
const fn = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vercel.json'), 'utf8')).functions;
['api/sync-cron.js', 'api/orders.js', 'api/refresh.js', 'api/availability.js'].forEach(f => assert.ok(fn[f].maxDuration >= 300, f + ' is limited to ' + fn[f].maxDuration + ' s'));
console.log('test-daily-check: passed');
