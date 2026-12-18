const { readJsonBody } = require('./_lib/body.js');
const { serverError } = require('./_lib/errors.js');
const { connect } = require('./_lib/atlas-sync');
const blobIo = require('./_lib/up-blob-io');
const { guardPages } = require('./_lib/team-guard.js');
const { ENDPOINT_PAGES } = require('./_lib/team.js');

// Receives the Atlas session from the dashboard page after the Atlas
// bookmarklet's "Connect dashboard" (postMessage, never a URL). The token is
// checked against FoodHive's Atlas business and stored privately; the
// response never echoes it. See api/_lib/atlas-sync.js.

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ ok: false, error: 'Method not allowed' });
    return;
  }
  // Storing an Atlas session is a data-source change, so it needs the dashboard PIN or a sign-in.
  if (!(await guardPages(req, res, ENDPOINT_PAGES.data))) return;
  let body;
  try { body = await readJsonBody(req); } catch (_) {
    res.status(400).json({ ok: false, error: 'Body is not valid JSON' });
    return;
  }
  try {
    const r = await connect(body && body.token, blobIo);
    res.status(r.status).json(r.json);
  } catch (e) {
    res.status(500).json({ ok: false, error: serverError(e, 'up-connect') });
  }
};
