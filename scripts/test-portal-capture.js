// Tests for the portal capture validator (api/_lib/portal-capture.js).
const assert = require('assert');
const { validateCapture, saveCapture } = require('../api/_lib/portal-capture.js');

const ok = { portal: 'noon', captures: [{ path: '/_food-restaurant/finance/wallet', method: 'GET', status: 200, body: { data: [{ amount: 12.5 }] } }] };
assert.strictEqual(validateCapture(ok), null, 'valid capture passes');
assert.match(validateCapture({ ...ok, portal: 'talabat' }), /portal must be/, 'unknown portal refused');
assert.match(validateCapture({ ...ok, captures: [] }), /non-empty/, 'empty list refused');
assert.match(validateCapture({ ...ok, captures: [{ ...ok.captures[0], path: '/api/x?token=1' }] }), /path must be/, 'query in path refused');
assert.match(validateCapture({ ...ok, captures: [{ ...ok.captures[0], path: 'https://evil.test/x' }] }), /path must be/, 'full URL refused');
assert.match(validateCapture({ ...ok, captures: [{ ...ok.captures[0], method: 'PUT' }] }), /method/, 'PUT refused');
assert.match(validateCapture({ ...ok, captures: [{ ...ok.captures[0], status: 999 }] }), /status/, 'bad status refused');
assert.match(validateCapture({ ...ok, captures: [{ ...ok.captures[0], body: 'text' }] }), /body must be JSON/, 'non-JSON body refused');
assert.match(validateCapture({ ...ok, captures: [{ ...ok.captures[0], body: { acct: '1234567890123' } }] }), /account, IBAN or ID/, 'long digit run refused');
assert.match(validateCapture({ ...ok, captures: [{ ...ok.captures[0], body: { iban: 'AE070331234567890123456' } }] }), /account, IBAN or ID/, 'IBAN refused');
assert.match(validateCapture({ ...ok, captures: [{ ...ok.captures[0], body: { eid: '784-1990-1234567-1' } }] }), /account, IBAN or ID/, 'Emirates ID refused');
assert.match(validateCapture({ ...ok, captures: [{ ...ok.captures[0], body: { big: 'x'.repeat(2 * 1024 * 1024) } }] }), /over 2 MB/, 'over 2 MB refused');

(async () => {
  const saved = {};
  const io = { writeDoc: async (k, v) => { saved[k] = v; } };
  const r = await saveCapture(ok, 1000, io);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(saved['portal_capture_noon.json'].captures.length, 1, 'one latest capture stored per portal');
  const bad = await saveCapture({ ...ok, portal: 'careem', captures: [{ ...ok.captures[0], body: { n: '1234567890123' } }] }, 1000, io);
  assert.strictEqual(bad.status, 400, 'refused capture returns 400');
  assert.strictEqual(saved['portal_capture_careem.json'], undefined, 'refused capture stores nothing');
  console.log('test-portal-capture: all checks passed');
})().catch(e => { console.error(e); process.exit(1); });
