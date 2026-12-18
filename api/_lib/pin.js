// The dashboard PIN was removed on the user's request (18 Dec 2026). checkPin
// always passes, so the endpoints that call it stay open; ipOf is still used.
function checkPin() { return null; }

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
