// Edge cases for the dashboard PIN (api/_lib/pin.js): the server-side gate
// that guards HR, finance, report and data endpoints. No network, no real
// PIN: every test passes its own env. Run: node scripts/test-pin.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { checkPin, guard, ipOf } = require('../api/_lib/pin.js');

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; } catch (e) { failures.push(`${name}: ${e.message}`); }
}

const PIN = 'correct-horse';
const env = { HR_PIN: PIN };
const hdr = pin => (pin === undefined ? {} : { 'x-hr-pin': pin });
let ipN = 0;
const freshIp = () => `10.0.0.${++ipN}`; // each test gets its own address

// Fake clock so the 15-minute lock can be crossed without waiting.
const realNow = Date.now;
let clock = realNow();
Date.now = () => clock;
const advance = ms => { clock += ms; };

// ---- configuration -------------------------------------------------------
test('unset HR_PIN is refused with 503 (never open)', () => {
  const r = checkPin(hdr(PIN), freshIp(), {});
  assert.strictEqual(r.status, 503);
});
test('empty HR_PIN is refused with 503', () => {
  assert.strictEqual(checkPin(hdr(''), freshIp(), { HR_PIN: '' }).status, 503);
});
test('HR_PIN of 5 characters is refused with 503 (minimum is 6)', () => {
  assert.strictEqual(checkPin(hdr('12345'), freshIp(), { HR_PIN: '12345' }).status, 503);
});
test('HR_PIN of exactly 6 characters works', () => {
  assert.strictEqual(checkPin(hdr('123456'), freshIp(), { HR_PIN: '123456' }), null);
});
test('503 is returned even when the caller sends the right PIN', () => {
  assert.strictEqual(checkPin(hdr(PIN), freshIp(), {}).status, 503);
});

// ---- missing / empty PIN -------------------------------------------------
test('no header at all is 401 "PIN required"', () => {
  const r = checkPin({}, freshIp(), env);
  assert.strictEqual(r.status, 401);
  assert.strictEqual(r.json.error, 'PIN required');
});
test('empty header value is 401 "PIN required"', () => {
  assert.strictEqual(checkPin(hdr(''), freshIp(), env).status, 401);
});
test('null headers object is 401, no crash', () => {
  assert.strictEqual(checkPin(null, freshIp(), env).status, 401);
});
test('header lookup works through a Headers-like object with get()', () => {
  const headers = { get: name => (name === 'x-hr-pin' ? PIN : null) };
  assert.strictEqual(checkPin(headers, freshIp(), env), null);
});

// ---- right and wrong PINs ------------------------------------------------
test('correct PIN passes (returns null)', () => {
  assert.strictEqual(checkPin(hdr(PIN), freshIp(), env), null);
});
test('wrong PIN is 401 "Wrong PIN"', () => {
  const r = checkPin(hdr('nope-nope'), freshIp(), env);
  assert.strictEqual(r.status, 401);
  assert.strictEqual(r.json.error, 'Wrong PIN');
});
test('PIN is case-sensitive', () => {
  assert.strictEqual(checkPin(hdr(PIN.toUpperCase()), freshIp(), env).status, 401);
});
test('a prefix of the PIN is wrong', () => {
  assert.strictEqual(checkPin(hdr(PIN.slice(0, -1)), freshIp(), env).status, 401);
});
test('the PIN with a trailing space is wrong', () => {
  assert.strictEqual(checkPin(hdr(PIN + ' '), freshIp(), env).status, 401);
});
test('a longer PIN that starts with the right one is wrong', () => {
  assert.strictEqual(checkPin(hdr(PIN + 'x'), freshIp(), env).status, 401);
});
test('a PIN of a different length than the stored one is wrong (no crash)', () => {
  assert.strictEqual(checkPin(hdr('a'), freshIp(), env).status, 401);
});
test('a PIN with unicode characters is handled (wrong, no crash)', () => {
  assert.strictEqual(checkPin(hdr('pässwörd-ü'), freshIp(), env).status, 401);
});

// ---- lockout: 5 wrong in 15 minutes -> 15 minute lock --------------------
test('4 wrong PINs do not lock; the correct one then passes', () => {
  const ip = freshIp();
  for (let i = 0; i < 4; i++) assert.strictEqual(checkPin(hdr('bad'), ip, env).status, 401);
  assert.strictEqual(checkPin(hdr(PIN), ip, env), null);
});
test('5th wrong PIN locks the address: even the right PIN gets 429', () => {
  const ip = freshIp();
  for (let i = 0; i < 5; i++) checkPin(hdr('bad'), ip, env);
  const r = checkPin(hdr(PIN), ip, env);
  assert.strictEqual(r.status, 429);
  assert.match(r.json.error, /15 minutes/);
});
test('a locked address with no PIN gets 429, not 401', () => {
  const ip = freshIp();
  for (let i = 0; i < 5; i++) checkPin(hdr('bad'), ip, env);
  assert.strictEqual(checkPin({}, ip, env).status, 429);
});
test('a missing PIN is refused but never counted towards the lock', () => {
  const ip = freshIp();
  for (let i = 0; i < 20; i++) assert.strictEqual(checkPin({}, ip, env).status, 401);
  assert.strictEqual(checkPin(hdr(PIN), ip, env), null);
});
test('an empty PIN is not counted towards the lock', () => {
  const ip = freshIp();
  for (let i = 0; i < 10; i++) checkPin(hdr(''), ip, env);
  assert.strictEqual(checkPin(hdr(PIN), ip, env), null);
});
test('a correct PIN clears the count of earlier wrong ones', () => {
  const ip = freshIp();
  for (let i = 0; i < 4; i++) checkPin(hdr('bad'), ip, env);
  assert.strictEqual(checkPin(hdr(PIN), ip, env), null);
  // After success the counter is back to zero: 4 more wrong still do not lock.
  for (let i = 0; i < 4; i++) checkPin(hdr('bad'), ip, env);
  assert.strictEqual(checkPin(hdr(PIN), ip, env), null);
});
test('the lock is per address: another IP is not locked out', () => {
  const locked = freshIp(), other = freshIp();
  for (let i = 0; i < 5; i++) checkPin(hdr('bad'), locked, env);
  assert.strictEqual(checkPin(hdr(PIN), other, env), null);
});
test('the lock lasts 15 minutes and then lifts', () => {
  const ip = freshIp();
  for (let i = 0; i < 5; i++) checkPin(hdr('bad'), ip, env);
  advance(14 * 60 * 1000);
  assert.strictEqual(checkPin(hdr(PIN), ip, env).status, 429, 'still locked at 14 minutes');
  advance(2 * 60 * 1000);
  assert.strictEqual(checkPin(hdr(PIN), ip, env), null, 'free again after 16 minutes');
});
test('the count restarts after the 15-minute window (4 old + 4 new do not lock)', () => {
  const ip = freshIp();
  for (let i = 0; i < 4; i++) checkPin(hdr('bad'), ip, env);
  advance(16 * 60 * 1000);
  for (let i = 0; i < 4; i++) checkPin(hdr('bad'), ip, env);
  assert.strictEqual(checkPin(hdr(PIN), ip, env), null);
});
test('5 wrong PINs spread over more than 15 minutes do not lock', () => {
  const ip = freshIp();
  for (let i = 0; i < 4; i++) { checkPin(hdr('bad'), ip, env); advance(5 * 60 * 1000); }
  checkPin(hdr('bad'), ip, env); // 5th, but 20 minutes after the first
  assert.strictEqual(checkPin(hdr(PIN), ip, env), null);
});
test('a wrong PIN during a lock does not extend it', () => {
  const ip = freshIp();
  for (let i = 0; i < 5; i++) checkPin(hdr('bad'), ip, env);
  advance(10 * 60 * 1000);
  checkPin(hdr('bad'), ip, env); // refused by the lock before it is counted
  advance(6 * 60 * 1000);
  assert.strictEqual(checkPin(hdr(PIN), ip, env), null, 'lock ended 15 min after the original lock');
});

// ---- ip and guard() -------------------------------------------------------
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
test('rotating a spoofed first X-Forwarded-For value still locks the real address', () => {
  process.env.HR_PIN = PIN;
  const real = freshIp();
  const res = { setHeader() {}, status() { return { json() {} }; } };
  for (let i = 0; i < 5; i++) {
    const req = { headers: { 'x-hr-pin': 'bad', 'x-forwarded-for': `203.0.113.${i}, ${real}` } };
    assert.strictEqual(guard(req, res), false);
  }
  const right = { headers: { 'x-hr-pin': PIN, 'x-forwarded-for': `203.0.113.99, ${real}` } };
  assert.strictEqual(guard(right, res), false, 'the locked address is refused even with a new spoofed first value');
});
test('after 16 minutes an address with old failures starts from zero (4 + wait + 4 do not lock)', () => {
  const ip = freshIp(), other = freshIp();
  for (let i = 0; i < 4; i++) checkPin(hdr('bad'), ip, env);
  advance(16 * 60 * 1000);
  checkPin(hdr('bad'), other, env); // a later request from another address prunes the stale entry
  for (let i = 0; i < 4; i++) assert.strictEqual(checkPin(hdr('bad'), ip, env).status, 401);
  assert.strictEqual(checkPin(hdr(PIN), ip, env), null);
});
test('guard() returns true for the right PIN and sends nothing', () => {
  process.env.HR_PIN = PIN;
  let sent = false;
  const res = { setHeader() {}, status() { sent = true; return { json() {} }; } };
  const req = { headers: { 'x-hr-pin': PIN, 'x-forwarded-for': freshIp() } };
  assert.strictEqual(guard(req, res), true);
  assert.strictEqual(sent, false);
});
test('guard() refuses with no-store and the status code for a wrong PIN', () => {
  process.env.HR_PIN = PIN;
  const headers = {};
  let code = null, body = null;
  const res = {
    setHeader(k, v) { headers[k] = v; },
    status(c) { code = c; return { json(b) { body = b; } }; }
  };
  const req = { headers: { 'x-hr-pin': 'bad', 'x-forwarded-for': freshIp() } };
  assert.strictEqual(guard(req, res), false);
  assert.strictEqual(code, 401);
  assert.strictEqual(headers['Cache-Control'], 'no-store');
  assert.strictEqual(body.error, 'Wrong PIN');
});

Date.now = realNow;

// Every API file that calls ipOf() must import it. A missing import only fails
// at run time, so the entries page broke in production (18 Dec 2026).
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
