const crypto = require('crypto');

// The dashboard PIN (env HR_PIN, at least 6 characters), sent by the browser
// in header X-HR-Pin. It guards HR (api/hr.js) and the finance, report and
// data endpoints (/api/entries, /api/accounting, /api/ops-review). Wrong PINs
// are throttled per address: 5 in 15 minutes locks that address out for 15.
const MAX_FAILS = 5, LOCK_MS = 15 * 60 * 1000;
const fails = new Map(); // ip -> { n, first, until }

function pinOk(given, want) {
  const a = crypto.createHash('sha256').update(String(given || '')).digest();
  const b = crypto.createHash('sha256').update(String(want)).digest();
  return crypto.timingSafeEqual(a, b);
}

// Drop entries whose lock has ended and whose first failure is over 15 minutes
// old: they would be reset on their next failure anyway, so only memory is kept.
function pruneFails(now) {
  for (const [ip, f] of fails) {
    if (f.until <= now && now - f.first >= LOCK_MS) fails.delete(ip);
  }
}

// null when the PIN is right, else { status, json } to send back.
function checkPin(headers, ip, env = process.env) {
  const want = env.HR_PIN;
  if (!want || String(want).length < 6) return { status: 503, json: { ok: false, error: 'The PIN is not set on the server (env HR_PIN, at least 6 characters).' } };
  pruneFails(Date.now());
  const f = fails.get(ip);
  if (f && f.until > Date.now()) return { status: 429, json: { ok: false, error: 'Too many wrong PINs. Try again in 15 minutes.' } };
  const given = headers && (headers['x-hr-pin'] || (typeof headers.get === 'function' ? headers.get('x-hr-pin') : ''));
  // No PIN at all is not a guess: refused, but not counted towards the lockout.
  if (!given) return { status: 401, json: { ok: false, error: 'PIN required' } };
  if (!pinOk(given, want)) {
    const now = Date.now();
    const r = f && now - f.first < LOCK_MS ? f : { n: 0, first: now, until: 0 };
    r.n++;
    if (r.n >= MAX_FAILS) r.until = now + LOCK_MS;
    fails.set(ip, r);
    return { status: 401, json: { ok: false, error: 'Wrong PIN' } };
  }
  fails.delete(ip);
  return null;
}

// The last X-Forwarded-For value is the one the platform appends; the first is
// whatever the client sent, so a client could change it on every guess.
const ipOf = req => {
  const parts = String((req.headers && req.headers['x-forwarded-for']) || '').split(',').map(s => s.trim()).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : ((req.socket && req.socket.remoteAddress) || '');
};

// For Vercel handlers: true when the request may go on; otherwise the
// refusal has been sent.
function guard(req, res) {
  const no = checkPin(req.headers, ipOf(req));
  if (!no) return true;
  res.setHeader('Cache-Control', 'no-store');
  res.status(no.status).json(no.json);
  return false;
}

module.exports = { checkPin, guard, ipOf };
