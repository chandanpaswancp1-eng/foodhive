// The one 405 answer for a handler that takes only some methods. Returns true
// when it has answered, so the handler returns at once:
//   if (refuseMethod(req, res, 'POST')) return;
// A handler that also serves GET passes the header text as well:
//   refuseMethod(req, res, 'POST', 'GET, POST')
function refuseMethod(req, res, method, allow = method) {
  if (req.method === method) return false;
  res.setHeader('Allow', allow);
  res.status(405).json({ ok: false, error: 'Method not allowed' });
  return true;
}

module.exports = { refuseMethod };
