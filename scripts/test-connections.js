// FHSources.connections: one row per connection, states from facts, never a secret.
const assert = require('assert');
const { connections, PORTALS } = require('../public/sources.js');
const now = Date.UTC(2026, 11, 26, 8);
const rows = connections({
  grubcenter: { set: true, lastSync: now - 6e5 },
  atlas: { connected: true, useUntil: now + 3600e3, expiresSoon: true, connectedAt: now - 6 * 864e5, token: 'eyJsecret' },
  upWebhook: { secretSet: true, lastEventAt: now - 6e4 },
  upApi: { set: false },
  gmail: { set: true, error: 'invalid_grant' },
  zoho: { set: true, lastSync: now, posError: 'not-authorised' },
  database: { ok: true }, blob: { set: true },
  portals: { Talabat: { ratingsAt: now, statusAt: now } }
}, now);
const by = Object.fromEntries(rows.map(r => [r.id, r]));
assert.strictEqual(rows.length, 8 + PORTALS.length);
assert.strictEqual(by.grubcenter.state, 'ok'); assert.strictEqual(by.grubcenter.fix, null);
assert.strictEqual(by.atlas.state, 'renew', 'Atlas ending within a day is amber');
assert.strictEqual(by.upApi.state, 'off');
assert.strictEqual(by.gmail.state, 'error'); assert.match(by.gmail.detail, /invalid_grant/);
assert.strictEqual(by.zoho.state, 'renew'); assert.match(by.zoho.detail, /purchase orders/);
assert.match(by['portal:Noon'].detail, /no live status/);
assert.match(by['portal:Careem'].fix, /one-time-code/);
assert.ok(!JSON.stringify(rows).includes('eyJ'), 'no token in the output');
const expired = connections({ atlas: { connected: false, expired: true, error: 'Atlas rejected the session: Token Expired' } }, now);
assert.strictEqual(expired.find(r => r.id === 'atlas').state, 'error');
assert.strictEqual(connections({}, now).find(r => r.id === 'grubcenter').state, 'off');
const failing = connections({ atlas: { connected: true, useUntil: now + 3 * 864e5, lastError: 'Atlas refused one request' } }, now).find(r => r.id === 'atlas');
assert.strictEqual(failing.state, 'renew'); assert.match(failing.detail, /Last sync failed/);
const api = f => connections({ upApi: f }, now).find(r => r.id === 'upApi');
assert.strictEqual(api({ set: true }).state, 'ok');
assert.strictEqual(api({ set: true, refused: true }).state, 'error', 'a key UrbanPiper refuses is not Connected');
assert.match(api({ set: true, refused: true }).fix, /again/);
console.log('connections: all passed');
