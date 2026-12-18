#!/usr/bin/env node
/* Two review saves for the same month at the same time must both survive.
 * The store is stubbed with a real per-name lock and reads that yield, so
 * without the lock the two saves interleave and one overwrites the other.
 * Run: node scripts/test-reviews-lock.js */
const assert = require('assert');
const { Readable } = require('stream');

const docs = {};
const chains = new Map();
const withLock = (name, fn) => {
  const run = (chains.get(name) || Promise.resolve()).then(fn, fn);
  chains.set(name, run.catch(() => {}));
  return run;
};
const tick = () => new Promise(r => setImmediate(r));
const storePath = require.resolve('../api/_lib/store.js');
require.cache[storePath] = { id: storePath, filename: storePath, loaded: true, exports: {
  readDoc: async k => { await tick(); await tick(); return docs[k] === undefined ? null : JSON.parse(JSON.stringify(docs[k])); },
  writeDoc: async (k, d) => { await tick(); docs[k] = JSON.parse(JSON.stringify(d)); },
  withLock,
  assertWritable: () => {}
} };
process.env.HR_PIN = 'test-pin-reviews-lock-123456';
const TG = require('../api/_lib/team-guard.js');
TG.useTeamIo({ readDoc: async k => (docs[k] === undefined ? null : JSON.parse(JSON.stringify(docs[k]))), writeDoc: async (k, d) => { docs[k] = JSON.parse(JSON.stringify(d)); }, withLock });
const handler = require('../api/reviews.js');

const row = (channel, brand) => ({ date: '2026-12-10', channel, brand, location: 'Motor City', stars: { '5': 4, '4': 2, '3': 1, '2': 0, '1': 0 } });
function post(body) {
  return new Promise(resolve => {
    const stream = Readable.from([Buffer.from(JSON.stringify(body))]);
    stream.headers = { 'x-hr-pin': process.env.HR_PIN, 'content-type': 'application/json' };
    const res = { headers: {}, code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); return this; } };
    handler(Object.assign(stream, { method: 'POST', url: '/api/reviews', headers: stream.headers, socket: { remoteAddress: '10.2.2.2' } }), res);
  });
}

(async () => {
  // Two aggregators saved for the same month in the same moment.
  const [a, b] = await Promise.all([
    post({ channel: 'Talabat', rows: [row('Talabat', 'Bagel Bloom')] }),
    post({ channel: 'Deliveroo', rows: [row('Deliveroo', 'Yo Pasta')] })
  ]);
  assert.strictEqual(a.code, 200, JSON.stringify(a.body));
  assert.strictEqual(b.code, 200, JSON.stringify(b.body));
  const channels = new Set(docs['reviews_2026-12.json'].rows.map(r => r.channel));
  assert.ok(channels.has('Talabat') && channels.has('Deliveroo'), 'both saves must be kept, got: ' + [...channels].join(', '));
  console.log('ok   two saves for the same month at the same time both survive');
  console.log('\n1 passed');
})().catch(e => { console.error('FAIL', e.message); process.exitCode = 1; });
