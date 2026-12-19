const { guardRead } = require('./_lib/team-guard.js');
const { configured, ensureSession, readMeta, readOrders } = require('./_lib/grubcenter');
const { writeMeta } = require('./_lib/store');

module.exports = async (req, res) => {
  // Signed in (the owner PIN, a person's token) or CRON_SECRET for the Neon copy job.
  if (!(await guardRead(req, res))) return;
  // The page reads only these. The GrubCENTER account, partner id and raw errors stay private.
  const out = { configured: configured(), connected: false };
  if (out.configured) {
    try {
      const meta = await readMeta();
      const session = await ensureSession(meta.session);
      if (session !== meta.session) await writeMeta({ ...(await readMeta()), session });
      out.connected = true;
      out.lastSync = meta.lastSync;
      // Capped: the stored order count is not shared.
      out.cachedCount = Math.min((await readOrders()).length, 100000);
    } catch (e) {
      console.warn('[status] GrubCENTER check failed:', e.message);
    }
  }
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.status(200).json(out);
};
