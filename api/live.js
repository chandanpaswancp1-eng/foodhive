const { publicError } = require('./_lib/errors.js');
const { guardRead } = require('./_lib/team-guard.js');
const { configured, liveToday } = require('./_lib/grubcenter');

// Today's orders straight from GrubCENTER, for the dashboard's 10-second
// live view. Never writes to storage; see liveToday() in _lib/grubcenter.js.
module.exports = async (req, res) => {
  // Signed in (the owner PIN, a person's token) or CRON_SECRET for the Neon copy job.
  if (!(await guardRead(req, res))) return;
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  if (!configured()) {
    res.status(200).json({ ok: false, configured: false, orders: [] });
    return;
  }
  try {
    const d = await liveToday();
    res.status(200).json({ ok: true, day: d.day, at: d.at, orders: d.orders });
  } catch (e) {
    console.error('[live]', e && e.message);
    res.status(200).json({ ok: false, error: publicError(e), orders: [] });
  }
};
