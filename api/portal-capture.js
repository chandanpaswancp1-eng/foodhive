const { readBodyOr400 } = require('./_lib/body.js');
const { serverError } = require('./_lib/errors.js');
const { guardPages } = require('./_lib/team-guard.js');
const { ENDPOINT_PAGES } = require('./_lib/team.js');
const { refuseMethod } = require('./_lib/method.js');
const { saveCapture } = require('./_lib/portal-capture.js');
const { applyNoonCaptures } = require('./_lib/portal-paste.js');
const store = require('./_lib/store.js');

// Receives the page responses from the portal capture bookmarklet. Needs the
// dashboard PIN or a sign-in, like the other data-source writes.
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  if (refuseMethod(req, res, 'POST')) return;
  if (!(await guardPages(req, res, ENDPOINT_PAGES.data))) return;
  const body = await readBodyOr400(req, res);
  if (body === undefined) return;
  try {
    const r = await saveCapture(body);
    // noon's payment lines go straight into the payout months (the capture itself is kept too).
    if (r.status === 200 && body.portal === 'noon') r.json.payouts = await store.withLock('entries', () => applyNoonCaptures(body.captures));
    res.status(r.status).json(r.json);
  } catch (e) {
    res.status(500).json({ ok: false, error: serverError(e, 'portal-capture') });
  }
};
