/* Vercel function: the mailbox report sync (CLAUDE.md "Mailbox report sync").
 * Called every 4 hours by the scheduler (see that section); same auth as
 * api/sync-cron.js: bearer CRON_SECRET, and nothing runs when it is unset. */
const gmail = require('./_lib/gmail');
const { runMailSync } = require('./_lib/mail-sync');
const { readDoc, writeDoc, withLock } = require('./_lib/store');

module.exports = async (req, res) => {
  if (!process.env.CRON_SECRET) {
    res.status(503).json({ ok: false, error: 'CRON_SECRET is not set' });
    return;
  }
  if ((req.headers['authorization'] || '') !== `Bearer ${process.env.CRON_SECRET}`) {
    res.status(401).json({ ok: false, error: 'Unauthorized' });
    return;
  }
  if (!gmail.configured()) {
    res.status(503).json({ ok: false, error: 'Gmail is not configured (GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN)' });
    return;
  }
  try {
    const out = await runMailSync({ io: { readDoc, writeDoc, withLock }, source: gmail.latestReport, force: req.query && req.query.force === '1' });
    res.status(out.ok ? 200 : 502).json(out);
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
};
