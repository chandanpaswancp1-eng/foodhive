const { guardPages } = require('./_lib/team-guard.js');
const { ENDPOINT_PAGES, zohoView } = require('./_lib/team.js');
const { waitUntil } = require('@vercel/functions');
const { configured, syncOnce, readZoho } = require('./_lib/zoho');

const SYNC_INTERVAL_MS = 10 * 60 * 1000;

module.exports = async (req, res) => {
  // Zoho Books figures: behind the dashboard PIN (api/_lib/pin.js).
  if (!(await guardPages(req, res, ENDPOINT_PAGES.accounting))) return;
  const zoho = await readZoho();

  if (configured() && Date.now() - ((zoho && zoho.lastSync) || 0) > SYNC_INTERVAL_MS) {
    waitUntil(syncOnce().catch(() => {}));
  }

  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  // Finance pages get the whole document; procurement pages only the bills.
  res.status(200).json(zohoView(req.teamAccess, zoho, configured()));
};
