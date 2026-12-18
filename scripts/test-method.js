#!/usr/bin/env node
/* refuseMethod answers 405 with Allow for any other method, and lets the
 * allowed one through untouched. Run: node scripts/test-method.js */
const assert = require('assert');
const { refuseMethod } = require('../api/_lib/method.js');

function fakeRes() {
  const r = { headers: {}, code: null, body: null };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  r.status = c => { r.code = c; return r; };
  r.json = b => { r.body = b; return r; };
  return r;
}

const cases = [
  ['GET is refused with 405 and Allow', 'GET', 'POST', true],
  ['a GET-only lowercase method is refused', 'post', 'POST', true],
  ['the allowed method passes through', 'POST', 'POST', false],
];
// A GET-and-POST handler passes its own Allow text
{
  const res = fakeRes();
  assert.strictEqual(refuseMethod({ method: 'PUT' }, res, 'POST', 'GET, POST'), true);
  assert.strictEqual(res.headers.Allow, 'GET, POST');
  console.log('ok   a GET-and-POST handler sends its own Allow text');
}
let n = 0;
for (const [name, method, allow, refused] of cases) {
  const res = fakeRes();
  const out = refuseMethod({ method }, res, allow);
  assert.strictEqual(out, refused, name);
  if (refused) {
    assert.strictEqual(res.code, 405, name);
    assert.strictEqual(res.headers.Allow, allow, name);
    assert.deepStrictEqual(res.body, { ok: false, error: 'Method not allowed' }, name);
  } else {
    assert.strictEqual(res.code, null, name);
    assert.deepStrictEqual(res.headers, {}, name);
  }
  console.log('ok   ' + name);
  n++;
}
console.log(`\n${n} passed`);
