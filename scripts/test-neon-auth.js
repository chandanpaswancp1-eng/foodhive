#!/usr/bin/env node
// Live check of Neon Managed Auth (Better Auth) with the Neon Auth SDK:
// signs up a real user by email and password, then reads the current user back.
//
//   node scripts/test-neon-auth.js [email] [--origin https://foodhive-ops-dashboard.vercel.app]
//
// Needs NEON_AUTH_BASE_URL (from `neon deploy` / `neon env pull`, in .env.local or .env).
// The password is generated here and never printed; the user is left in place.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

for (const name of ['.env', '.env.local']) {
  try {
    fs.readFileSync(path.join(__dirname, '..', name), 'utf8').split(/\r?\n/).forEach(l => {
      const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    });
  } catch (_) { /* no such file */ }
}

const args = process.argv.slice(2);
const oi = args.indexOf('--origin');
const ORIGIN = oi >= 0 ? args.splice(oi, 2)[1] : 'http://localhost:3000';
const EMAIL = args[0] || `neon-auth-test+${Date.now()}@foodhive.ae`;
const BASE = (process.env.NEON_AUTH_BASE_URL || '').trim();
if (!/^https:\/\//.test(BASE)) { console.error('NEON_AUTH_BASE_URL is not set. Run `neon deploy` first.'); process.exit(2); }

// Node's fetch keeps no cookies and sends no Origin; a browser does both.
// Give the SDK a minimal cookie jar and the dashboard's origin.
const jar = new Map();
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));
  if (!headers.has('origin')) headers.set('origin', ORIGIN);
  if (jar.size) headers.set('cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '));
  const res = await realFetch(input, { ...init, headers });
  for (const c of res.headers.getSetCookie?.() || []) {
    const [pair] = c.split(';'); const i = pair.indexOf('=');
    if (i > 0) { const k = pair.slice(0, i).trim(), v = pair.slice(i + 1).trim(); v ? jar.set(k, v) : jar.delete(k); }
  }
  return res;
};

(async () => {
  const { createAuthClient } = await import('@neon/auth');
  const auth = createAuthClient(BASE);
  const password = crypto.randomBytes(18).toString('base64url');

  const up = await auth.signUp.email({ email: EMAIL, password, name: 'FoodHive Auth Test' });
  if (up.error) { console.error('Sign-up failed:', up.error.status || '', up.error.message || up.error); process.exit(1); }
  console.log('Sign-up OK   ', { id: up.data?.user?.id, email: up.data?.user?.email });

  const s = await auth.getSession();
  if (s.error || !s.data?.user) { console.error('getSession returned no user:', s.error?.message || s.error || 'none'); process.exit(1); }
  const u = s.data.user;
  console.log('Current user ', { id: u.id, email: u.email, name: u.name, emailVerified: u.emailVerified });
  if (u.email.toLowerCase() !== EMAIL.toLowerCase()) { console.error('Current user is not the user just created.'); process.exit(1); }
  console.log('PASS: signed up and read the current user back.');
})().catch(e => { console.error('Error:', e.message); process.exit(1); });
