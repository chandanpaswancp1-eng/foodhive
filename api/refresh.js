const { publicError } = require('./_lib/errors.js');
const { guardRead } = require('./_lib/team-guard.js');
const { waitUntil } = require('@vercel/functions');
const { configured, syncOnce, dubaiDateKey } = require('./_lib/grubcenter');
const { syncAtlasOnce } = require('./_lib/atlas-sync');
const upIo = require('./_lib/up-blob-io');
const { foldOnce } = require('./_lib/up-webhooks');
const { readUpMeta, readDoc, writeDoc, withLock } = require('./_lib/store');
const gmail = require('./_lib/gmail');
const { mailSyncForRefresh } = require('./_lib/mail-sync');

// Keep on-demand refreshes inside the function's maxDuration (60s on
// Vercel). A 14-day pull takes ~6 minutes locally -- far past that limit --
// so the function was killed mid-sync and nothing was persisted, which is
// exactly why the dashboard's "Sync Now" button appeared to do nothing in
// production. A 3-day window finishes in well under a minute; older history
// is covered by the daily cron and /api/refresh?full=1.
const MAX_ON_DEMAND_DAYS = 3;

// No range (the All / Week / Month pills) -> today only. A short explicit
// range is honoured; anything wider falls back to `to` rather than fanning
// out to the whole selection.
function clampFrom(from, to) {
  if (!from || !/^\d{4}-\d{2}-\d{2}$/.test(from)) return to;
  const toMs = new Date(to + 'T00:00:00Z').getTime();
  const minFrom = new Date(toMs - MAX_ON_DEMAND_DAYS * 864e5).toISOString().slice(0, 10);
  return from < minFrom || from > to ? to : from;
}

// Sync Now pulls both kitchens at once: GrubCENTER (Motor City) runs after
// the response (the client polls lastSync), UrbanPiper Atlas (Jaddaf) is
// small enough to finish inside this request, so its exact result goes back
// in `atlas`. Each side succeeds or fails on its own.
// Jaddaf orders come by UrbanPiper webhook once it is live; the Atlas
// session is then optional (catalogue, cross-check), so a missing or expired
// session is not a Jaddaf sync failure: report the webhook instead.
async function jaddafResult(r) {
  if (r && !r.ok && r.needsConnect) {
    const m = (await readUpMeta().catch(() => null)) || {};
    if (m.firstWebhookAt) return { ok: true, via: 'webhook', lastWebhookAt: m.lastWebhookAt || null, session: r.error || null };
  }
  return r;
}

// A plain Sync Now (3-day window) is open to everyone, so it cannot start a
// second GrubCENTER pull while one runs in this instance or within a minute of
// the last one. Full 45-day re-syncs are the expensive case and need the PIN.
const MIN_GAP_MS = 60 * 1000;
let lastStart = 0;
let running = null;

module.exports = async (req, res) => {
  // Signed in (the owner PIN, a person's token) or CRON_SECRET for the Neon copy job.
  if (!(await guardRead(req, res))) return;
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  const url = new URL(req.url, 'http://x');
  // atlasFrom=YYYY-MM-DD re-reads Jaddaf from that day (at most 44 days
  // back), e.g. to rebuild history after a change to the Atlas rules.
  const af = url.searchParams.get('atlasFrom');
  const atlasFrom = /^\d{4}-\d{2}-\d{2}$/.test(af || '') && af >= dubaiDateKey(Date.now() - 44 * 864e5) ? af : undefined;
  const atlasRun = foldOnce(upIo).then(() => syncAtlasOnce(upIo, { catalog: url.searchParams.get('catalog') === '1' ? true : undefined, from: atlasFrom }))
    .then(jaddafResult)
    .catch(e => ({ ok: false, error: publicError(e) }));
  // The bank & aggregator report is read alongside (no input from the caller):
  // Gmail not set up is a quiet skip, and a slow read is cut off at 25 s.
  const mailRun = mailSyncForRefresh({ io: { readDoc, writeDoc, withLock }, source: gmail.latestReport, configured: gmail.configured, notices: gmail.talabatMail })
    .catch(e => ({ ok: false, error: publicError(e) }));
  if (!configured()) {
    const atlas = await atlasRun;
    res.status(200).json({ ok: false, configured: false, message: 'GrubCENTER credentials not configured on this deployment', atlas });
    return;
  }
  const full = url.searchParams.get('full') === '1';
  // `full=1` re-syncs 45 days. On Vercel the sync stops at its deadline
  // (newest days first) and the days it did not reach stay as stored; the
  // whole 45 days need a local run: node --env-file=.env --env-file=.env.local
  // -e "require('./api/_lib/grubcenter').syncOnce('<from>', '<to>')" (no deadline off Vercel).
  // Same one-at-a-time and once-a-minute rule as a normal sync.
  if (full) {
    const now = Date.now();
    const started = !running && now - lastStart >= MIN_GAP_MS;
    if (started) {
      lastStart = now;
      running = syncOnce(dubaiDateKey(now - 45 * 864e5), dubaiDateKey(now)).catch(() => {}).finally(() => { running = null; });
      waitUntil(running);
    }
    const [atlas, mail] = await Promise.all([atlasRun, mailRun]);
    res.status(200).json({ ok: true, configured: true, message: started ? 'Full 45-day re-sync started' : 'A sync is already running or has just finished; try again in a minute', atlas, mail });
    return;
  }

  const today = dubaiDateKey(Date.now()), askedTo = url.searchParams.get('to');
  // A date in the shape YYYY-MM-DD, never past today; anything else is today.
  const to = /^\d{4}-\d{2}-\d{2}$/.test(askedTo || '') && askedTo <= today ? askedTo : today;
  const from = clampFrom(url.searchParams.get('from'), to);
  // Orders now; line items for today (or yesterday until it is closed) in
  // their own run, started by the client's next /api/order-items call.
  const now = Date.now();
  const started = !running && now - lastStart >= MIN_GAP_MS;
  if (started) {
    lastStart = now;
    running = syncOnce(from, to).catch(() => {}).finally(() => { running = null; });
    waitUntil(running);
  }
  const [atlas, mail] = await Promise.all([atlasRun, mailRun]);
  res.status(200).json({ ok: true, configured: true, message: started ? 'Sync started' : 'A sync is already running or has just finished; try again in a minute', from, to, atlas, mail });
};
