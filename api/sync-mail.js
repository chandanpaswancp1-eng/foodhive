const { serverError } = require('./_lib/errors.js');
/* Vercel function: the mailbox report sync (CLAUDE.md "Mailbox report sync").
 * Two ways in, both behind bearer CRON_SECRET (same auth as api/sync-cron.js;
 * nothing runs when it is unset):
 *   - no body: reads the newest report from Gmail (needs GMAIL_* env);
 *   - JSON body { messageId, csv }: the caller read the report itself (a
 *     scheduled Claude task through the Gmail connector) and sends the CSV. */
const gmail = require('./_lib/gmail');
const { runMailSync } = require('./_lib/mail-sync');
const { readDoc, writeDoc, withLock } = require('./_lib/store');

const MAX_CSV = 2 * 1024 * 1024;

module.exports = async (req, res) => {
  if (!process.env.CRON_SECRET) {
    res.status(503).json({ ok: false, error: 'CRON_SECRET is not set' });
    return;
  }
  const want = Buffer.from(`Bearer ${process.env.CRON_SECRET}`), got = Buffer.from(String(req.headers['authorization'] || ''));
  if (got.length !== want.length || !require('crypto').timingSafeEqual(got, want)) {
    res.status(401).json({ ok: false, error: 'Unauthorized' });
    return;
  }
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const pushed = typeof body.csv === 'string' && body.csv.length > 0;
  if (pushed && body.csv.length > MAX_CSV) {
    res.status(413).json({ ok: false, error: 'The report is larger than 2 MB' });
    return;
  }
  if (!pushed && !gmail.configured()) {
    res.status(503).json({ ok: false, error: 'Gmail is not configured (GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN)' });
    return;
  }
  const source = pushed
    ? async () => ({ messageId: String(body.messageId || 'pushed').slice(0, 120), csv: body.csv })
    : gmail.latestReport;
  try {
    const out = await runMailSync({ io: { readDoc, writeDoc, withLock }, source, force: (req.query && req.query.force === '1') || pushed });
    res.status(out.ok ? 200 : 502).json(out);
  } catch (e) {
    res.status(500).json({ ok: false, error: serverError(e, 'sync-mail') });
  }
};
