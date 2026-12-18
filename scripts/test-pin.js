// The dashboard PIN is removed (18 Dec 2026): checkPin and guard always pass.
// Keeps the ipOf tests and the import check. Run: node scripts/test-pin.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { checkPin, guard, ipOf } = require('../api/_lib/pin.js');

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; } catch (e) { failures.push(`${name}: ${e.message}`); }
}

test('checkPin passes with no PIN and with any PIN', () => {
  assert.strictEqual(checkPin({}, '10.9.9.9', {}), null);
  assert.strictEqual(checkPin({ 'x-hr-pin': 'anything' }, '10.9.9.9', { HR_PIN: 'x' }), null);
});
test('guard() lets every request through', () => {
  let sent = false;
  assert.strictEqual(guard({ headers: {} }, { setHeader() {}, status() { sent = true; return { json() {} }; } }), true);
  assert.strictEqual(sent, false);
});

test('ipOf takes the last X-Forwarded-For address (the one the platform appends)', () => {
  assert.strictEqual(ipOf({ headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' } }), '5.6.7.8');
});
test('a spoofed first X-Forwarded-For value does not change the address used', () => {
  assert.strictEqual(ipOf({ headers: { 'x-forwarded-for': '1.1.1.1, 2.2.2.2' } }), '2.2.2.2');
});
test('ipOf falls back to the socket address', () => {
  assert.strictEqual(ipOf({ headers: {}, socket: { remoteAddress: '9.9.9.9' } }), '9.9.9.9');
});
test('an empty X-Forwarded-For header falls back to the socket address', () => {
  assert.strictEqual(ipOf({ headers: { 'x-forwarded-for': '' }, socket: { remoteAddress: '9.9.9.9' } }), '9.9.9.9');
  assert.strictEqual(ipOf({ headers: { 'x-forwarded-for': ' , ' }, socket: { remoteAddress: '9.9.9.9' } }), '9.9.9.9');
});
test('a missing X-Forwarded-For header falls back to the socket address', () => {
  assert.strictEqual(ipOf({ headers: { 'x-hr-pin': 'x' }, socket: { remoteAddress: '8.8.8.8' } }), '8.8.8.8');
});
test('ipOf with no headers and no socket returns empty string (no crash)', () => {
  assert.strictEqual(ipOf({}), '');
});
test('every api file that calls ipOf() imports it', () => {
  const dir = path.join(__dirname, '..', 'api');
  const files = [];
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => {
    const f = path.join(d, e.name);
    if (e.isDirectory()) walk(f); else if (f.endsWith('.js')) files.push(f);
  });
  walk(dir);
  const bad = files.filter(f => {
    const src = fs.readFileSync(f, 'utf8');
    const bareCall = /(^|[^.\w])ipOf\(/.test(src);
    const defined = /const\s+ipOf\s*=/.test(src);
    const imported = /const\s+\{[^}]*\bipOf\b[^}]*\}\s*=\s*require\(/.test(src);
    return bareCall && !defined && !imported;
  });
  assert.deepStrictEqual(bad.map(f => path.relative(dir, f)), [], 'files calling ipOf() without importing it');
});

if (failures.length) {
  console.error(`test-pin: ${failures.length} failing, ${passed} passed`);
  for (const f of failures) console.error('  FAIL ' + f);
  process.exit(1);
}
console.log(`test-pin: ${passed} passed`);
