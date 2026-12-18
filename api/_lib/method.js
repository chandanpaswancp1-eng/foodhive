// The one 405 answer for a handler that takes only some methods. Returns true
// when it has answered, so the handler returns at once:
//   if (refuseMethod(req, res, 'POST')) return;
function refuseMethod(req, res, allow) {
  if (req.method === allow) return false;
  res.setHeader('Allow', allow);
  res.status(405).json({ ok: false, error: 'Method not allowed' });
  return true;
}

module.exports = { refuseMethod };
