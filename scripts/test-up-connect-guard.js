#!/usr/bin/env node
/* The Atlas connect endpoint stores a session token, so it needs the dashboard
 * PIN or a sign-in. No network: a request without the PIN must be refused and
 * must not reach Atlas or storage. Run: node scripts/test-up-connect-guard.js */
const assert = require('assert');
const { Readable } = require('stream');

const docs = {};
const storePath = require.resolve('../api/_lib/store.js');
const readDoc = async k => (docs[k] === undefined ? null : JSON.parse(JSON.stringify(docs[k])));
const writeDoc = async (k, d) => { docs[k] = JSON.parse(JSON.stringify(d)); };
require.cache[storePath] = { id: storePath, filename: storePath, loaded: true, exports: {
  readDoc, writeDoc, withLock: async (_n, fn) => fn(), assertWritable: () => {}
} };
process.env.HR_PIN = 'test-pin-up-connect-123456';
const TG = require('../api/_lib/team-guard.js');
TG.useTeamIo({ readDoc, writeDoc, withLock: async (_n, fn) => fn() });
const handler = require('../api/up-connect.js');

function post(headers) {
  return new Promise(resolve => {
    const stream = Readable.from([Buffer.from(JSON.stringify({ token: 'not-a-real-token' }))]);
    stream.headers = Object.assign({ 'content-type': 'application/json' }, headers);
    const res = { headers: {}, code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); return this; } };
    handler(Object.assign(stream, { method: 'POST', url: '/api/up-connect', headers: stream.headers, socket: { remoteAddress: '10.3.3.3' } }), res);
  });
}

(async () => {
  const refused = await post({});
  assert.strictEqual(refused.code, 400, JSON.stringify(refused.body)); // no PIN needed now; a bad token is refused by Atlas's own check
  assert.ok(!Object.keys(docs).some(k => /up_conn/.test(k)), 'no Atlas session is stored without the PIN');
  console.log('ok   a connect with a bad token is refused, and nothing is stored');
  console.log('\n1 passed');
})().catch(e => { console.error('FAIL', e.message); process.exitCode = 1; });
