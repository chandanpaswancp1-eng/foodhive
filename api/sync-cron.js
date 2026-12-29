const { serverError } = require('./_lib/errors.js');
/* Vercel Cron target (see vercel.json's "crons": "0 23 * * *" = 23:00 UTC =
 * 03:00 Dubai-local, deep overnight/off-hours for this restaurant business).
 * On the Hobby plan, cron schedules are limited to once a day; the real
 * freshness guarantee comes from api/orders.js kicking off syncOnce()
 * whenever the cache is stale on a normal page load, so this is just a daily
 * baseline refresh (both GrubCENTER and Zoho) even if the dashboard sits
 * unopened for a while. */
const { syncOnce, syncLineItems, dubaiDateKey } = require('./_lib/grubcenter');
const { syncOnce: syncZohoOnce } = require('./_lib/zoho');
const { syncAtlasOnce } = require('./_lib/atlas-sync');
const upIo = require('./_lib/up-blob-io');
const { foldOnce, retryFailed } = require('./_lib/up-webhooks');
const { readDoc, writeDoc, withLock } = require('./_lib/store');
const gmail = require('./_lib/gmail');
const { mailSyncForRefresh } = require('./_lib/mail-sync');

module.exports = async (req, res) => {
  // Fail closed: with no secret set, nobody may run the job.
  if (!process.env.CRON_SECRET) {
    res.status(503).json({ error: 'CRON_SECRET is not set' });
    return;
  }
  // Constant-time compare, as api/sync-mail.js does.
  const want = Buffer.from(`Bearer ${process.env.CRON_SECRET}`), got = Buffer.from(String(req.headers['authorization'] || ''));
  if (got.length !== want.length || !require('crypto').timingSafeEqual(got, want)) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  try {
    // Must finish inside 60 s, or nothing is saved. 14 days of orders plus
    // 8 days of line items timed out every night (18-20 Nov 2026). Now, all
    // side by side: 7 days of orders (late cancellations and timings),
    // yesterday's line items (closes the day), Zoho, Atlas, and the bank &
    // aggregator report from the mailbox (user, 19 Dec 2026: nightly, not only
    // on Sync Now; cut off at 25 s, Gmail not set up is a quiet skip).
    const startedAt = Date.now();
    const yesterday = dubaiDateKey(Date.now() - 864e5);
    const [result, lineItems, zohoResult, atlasResult, mail] = await Promise.all([
      // Caught like the rest: an uncaught failure answered at once and let
      // Vercel freeze the other steps mid-run (locks held, lines unsaved).
      syncOnce(dubaiDateKey(Date.now() - 7 * 864e5), dubaiDateKey(Date.now()), { deadline: startedAt + 45 * 1000 }).catch(e => ({ __failed: e })),
      syncLineItems({ day: yesterday }).catch(e => ({ ok: false, error: e.message })),
      syncZohoOnce({ deadline: startedAt + 45 * 1000 }).catch(e => ({ error: e.message })),
      // Jaddaf: ask UrbanPiper to resend failed webhook deliveries, fold
      // what arrived, then the Atlas sync (only while a session is live).
      (async () => {
        const retry = await retryFailed(upIo).catch(e => ({ error: e.message }));
        const fold = await foldOnce(upIo).catch(e => ({ ok: false, error: e.message }));
        const sync = await syncAtlasOnce(upIo, { from: dubaiDateKey(Date.now() - 6 * 864e5) }).catch(e => ({ ok: false, error: e.message }));
        return { ...sync, webhookRetry: retry, fold };
      })(),
      mailSyncForRefresh({ io: { readDoc, writeDoc, withLock }, source: gmail.latestReport, configured: gmail.configured, notices: gmail.talabatMail })
        .catch(e => ({ ok: false, error: e.message }))
    ]);
    if (result && result.__failed) throw result.__failed;
    res.status(200).json({ ...result, lineItems, zoho: zohoResult, atlas: atlasResult, mail });
  } catch (e) {
    res.status(500).json({ error: serverError(e, 'sync-cron') });
  }
};
