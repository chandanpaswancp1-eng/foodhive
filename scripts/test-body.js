#!/usr/bin/env node
/* readBodyOr400 returns the parsed body, or answers 400 with the same JSON
 * as every handler used to and returns undefined. Run: node scripts/test-body.js */
const assert = require('assert');
const { readBodyOr400 } = require('../api/_lib/body.js');

function fakeRes() {
  const r = { code: null, body: null };
  r.status = c => { r.code = c; return r; };
  r.json = b => { r.body = b; return r; };
  return r;
}

async function* chunksOf(...parts) {
  for (const p of parts) yield Buffer.from(p);
}

const badJson = { ok: false, error: 'Body is not valid JSON' };
const cases = [
  ['a parsed object body is returned', { body: { a: 1 } }, { a: 1 }, null],
  ['a JSON string body is parsed', { body: '{"b":2}' }, { b: 2 }, null],
  ['an empty string body is an empty object', { body: '' }, {}, null],
  ['a JSON null body is refused', { body: 'null' }, undefined, 400],
  ['a JSON false body is refused, not read as an empty object', { body: false }, undefined, 400],
  ['a JSON 0 body is refused', { body: 0 }, undefined, 400],
  ['invalid JSON is 400 with the shared message', { body: '{nope' }, undefined, 400],
  ['a streamed body is read and parsed', { body: undefined, [Symbol.asyncIterator]: () => chunksOf('{"c":3}')[Symbol.asyncIterator]() }, { c: 3 }, null],
  ['a streamed body that is not JSON is 400', { body: undefined, [Symbol.asyncIterator]: () => chunksOf('xx')[Symbol.asyncIterator]() }, undefined, 400],
];
let n = 0;
(async () => {
  for (const [name, req, want, code] of cases) {
    const res = fakeRes();
    const got = await readBodyOr400(req, res);
    assert.deepStrictEqual(got, want, name);
    if (code) {
      assert.strictEqual(res.code, code, name);
      assert.deepStrictEqual(res.body, badJson, name);
    } else {
      assert.strictEqual(res.code, null, name);
      assert.strictEqual(res.body, null, name);
    }
    console.log('ok   ' + name);
    n++;
  }
  console.log(`\n${n} passed`);
})().catch(e => { console.error(e); process.exit(1); });
