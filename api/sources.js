const { publicError } = require('./_lib/errors.js');
const { guardRead } = require('./_lib/team-guard.js');
const { configured, readMeta, readItemsMeta, readLiMeta } = require('./_lib/grubcenter');
const FHBooks = require('../public/fin-workbooks.js');
const FHGrpo = require('../public/grpo.js');
const gmail = require('./_lib/gmail');
const { mailSyncFacts } = require('./_lib/mail-sync');
const { readUpMeta, readUpOrders, readUpConn, readZohoSummary, readBrandRatings, readBrandStatus, readCompetitors, readEntriesIndex, readDoc, readZohoMeta, storeStatus } = require('./_lib/store');
const { upFacts, connectionState } = require('./_lib/atlas-sync');
const { retryRefused } = require('./_lib/up-webhooks');
const { dubaiDateKey } = require('./_lib/dubai-calendar.js');
const FHRatings = require('../public/ratings.js');
const FHCompetitors = require('../public/competitors.js');
const { describeSources, summarize, lineItemsNote, droppedBrandsNote, syncProblemNote, connections, PORTALS, NO_LIVE_STATUS } = require('../public/sources.js');
const FHZohoBooks = require('../public/zoho-books.js');

// Health of every data source behind the dashboard, for the Data Sources
// page and the sidebar status pill. Reads small metadata files only.
// Neon itself. storeStatus() reflects the reads this request just made.
function databaseFacts(st) {
  if (!process.env.DATABASE_URL) return { configured: false };
  if (st.ok) return { configured: true, lastSync: Date.now() };
  const dubai = ms => new Date(ms).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  // The orders copy dates what the dashboard shows; small files that rarely
  // change (ratings, catalogue) keep older save times.
  const at = st.copies['orders.json'] || Math.max(0, ...Object.values(st.copies).filter(Boolean));
  const copy = at ? `showing orders saved ${dubai(at)}` : 'showing what this server last held';
  const m = /Message: `([^`]+)`/.exec(st.error);
  const why = publicError(m ? m[1] : st.error.split('\n').map(x => x.trim()).filter(Boolean).pop() || 'connection failed');
  return { configured: true, lastSync: st.since, error: `Unreachable since ${dubai(st.since)}: ${why} The dashboard is ${copy}; nothing new is saved until it is back.` };
}

// Finance entries: when anything was last saved, and how many rows.
function entriesFacts(index, book) {
  if (index && index.__error) return { configured: true, error: index.__error };
  const b = index && index[book];
  const rows = b ? Object.values(b.months || {}).reduce((s, n) => s + n, 0) : 0;
  return { configured: true, lastSync: (b && b.updatedAt) || 0, records: rows || null, note: rows ? null : 'Nothing entered yet' };
}

// Zoho bill lines (api/_lib/zoho-finance.js): how many bills are read.
// Open purchase orders (zoho_pos.json): a note on the same row.
function posNote(pos) {
  if (!pos || pos.__error || !pos.checkedAt) return null;
  return pos.error === 'not-authorised' ? 'Open POs: not authorised (Zoho token needs ZohoBooks.purchaseorders.READ)' : pos.error === 'partial' ? `Open POs: ${pos.pos.length} (some lines not refreshed: Zoho refused access during the last run)` : pos.error ? `Open POs: ${publicError(pos.error)}` : `Open POs: ${pos.pos.length}`;
}
// Zoho books completeness (public/zoho-books.js): amber when Zoho is missing
// sales, transfers or bank balances the dashboard shows. Order net sales per
// month are not read here (that would cost a full orders read on this page).
function zohoBooksFacts(zohoOn, zoho, payouts) {
  if (!zohoOn) return { configured: false };
  if (!zoho || zoho.__error) return { configured: true, error: zoho && zoho.__error };
  const today = dubaiDateKey(Date.now());
  const current = today.slice(0, 7);
  const books = FHZohoBooks.check({
    trend: zoho.trend, bankAccounts: zoho.bankAccounts,
    lastActivity: payouts && payouts.lastActivity, truncated: payouts && payouts.truncated, today, current
  });
  return { configured: true, lastSync: zoho.lastSync, gap: books.status === 'incomplete', note: books.note };
}
// Zoho Books row: a failed sync (zoho_meta lastError, cleared by the next good
// run) is an error; a failed bill-line or payout step is a note.
function zohoFacts(zohoOn, zoho, meta) {
  const failed = meta && meta.lastError && !meta.__error ? meta.lastError : null;
  return {
    configured: zohoOn,
    lastSync: zoho && zoho.lastSync,
    error: (zoho && zoho.__error) || (failed ? `Last Zoho sync failed: ${publicError(failed.message)}` : null),
    note: meta && meta.financeError ? `Bill lines and payouts: ${publicError(meta.financeError)}` : null
  };
}
function zohoBillsFacts(st, zohoOn, pos) {
  const f = zohoBillsFacts0(st, zohoOn), n = posNote(pos);
  if (n && f.configured && !f.error) f.note = f.note ? `${f.note} · ${n}` : n;
  return f;
}
function zohoBillsFacts0(st, zohoOn) {
  if (!zohoOn) return { configured: false };
  if (st && st.__error) return { configured: true, error: st.__error };
  if (!st || !st.lastRun) return { configured: true, note: 'Starts with the next Zoho sync' };
  const read = (st.total || 0) - (st.pending || 0);
  return { configured: true, lastSync: st.lastRun, records: read, error: st.lastError && /429|limit/i.test(st.lastError) ? null : st.lastError ? publicError(st.lastError) : null, note: st.pending ? `${read} of ${st.total} bills read; the rest follow over the next syncs` : null };
}

// Staff documents: how many files and when one was last saved (no names).
function hrDocsFacts(ix) {
  if (ix && ix.__error) return { configured: true, error: ix.__error };
  const n = ix && Array.isArray(ix.docs) ? ix.docs.length : 0;
  return { configured: true, lastSync: (ix && ix.updatedAt) || 0, records: n || null, note: n ? null : 'No documents uploaded yet' };
}

// The 4-hourly mailbox report sync (api/sync-mail.js, state in mail_sync.json).
// Judged by its last run, not its last change: a report that has not changed is still healthy.
// Brand live status: the newest capture of any channel, and how many channels have one.
function brandStatusFacts(doc) {
  if (doc && doc.__error) return { configured: true, error: doc.__error };
  const at = Math.max(0, ...Object.values((doc && doc.byChannel) || {}).map(c => c.capturedAt || 0));
  const n = Object.keys((doc && doc.byChannel) || {}).length;
  // noon's portal shows no live open/closed state, so only 4 can be captured.
  const of = PORTALS.length - NO_LIVE_STATUS.length;
  return { configured: true, lastSync: at || null, records: n || null, note: n ? `${n} of ${of} aggregators captured (noon shows no live status)` : 'No portal status captured yet' };
}

// Facts for Data Sources → Connections (FHSources.connections). Only
// set / not set, times and error text: never a token, key or password.
function connectionFacts({ meta, upMeta, upConn, mailState, zoho, zohoConfigured, posDoc, vcDoc, ratings, brandStatus }) {
  const env = k => !!process.env[k];
  const ok = d => d && !d.__error ? d : null;
  const um = ok(upMeta) || {}, conn = ok(upConn), st = connectionState(conn);
  const at = (doc, ch) => { const c = ok(doc) && doc.byChannel && doc.byChannel[ch]; return (c && c.capturedAt) || 0; };
  return {
    grubcenter: { set: configured(), lastSync: meta && meta.lastSync, error: meta && meta.__error },
    atlas: { ...st, error: st.connected ? null : um.atlasError || null, lastError: st.connected && um.atlasError && (um.atlasErrorAt || 0) > (um.lastCaptureAt || 0) ? um.atlasError : null },
    upWebhook: { secretSet: env('UP_WEBHOOK_SECRET'), lastEventAt: um.lastWebhookAt || 0 },
    upApi: { set: env('UP_API_USERNAME') && env('UP_API_KEY'), refused: retryRefused(um.webhookRetry) },
    gmail: { set: gmail.configured(), lastOk: ok(mailState) && mailState.lastOkAt, error: (mailState && (mailState.__error || mailState.error)) || null },
    zoho: { set: zohoConfigured, lastSync: zoho && zoho.lastSync, error: zoho && zoho.__error, posError: ok(posDoc) && posDoc.error, vcError: ok(vcDoc) && vcDoc.error },
    database: { ok: storeStatus().ok },
    blob: { set: env('BLOB_READ_WRITE_TOKEN') },
    assistant: { set: env('ANTHROPIC_API_KEY') },
    portals: Object.fromEntries(FHRatings.CHANNELS.map(ch => [ch, { ratingsAt: at(ratings, ch), statusAt: at(brandStatus, ch) }]))
  };
}

function ratingsFacts(doc) {
  if (doc && doc.__error) return { configured: true, error: doc.__error };
  return { configured: true, lastSync: FHRatings.lastCapture(doc), records: doc ? FHRatings.cellCount(doc) : null, note: doc ? null : 'No ratings imported yet' };
}

module.exports = async (req, res) => {
  if (!(await guardRead(req, res))) return;
  const safe = p => p.catch(e => ({ __error: publicError(e) }));
  const [meta, itemsMeta, upMeta, upOrders, upConn, zoho, ratings, entries, billState, hrDocs, posDoc, refIndex, liMeta, competitors, mailState, brandStatus] = await Promise.all([
    safe(readMeta()), safe(readItemsMeta()), safe(readUpMeta()), safe(readUpOrders()), safe(readUpConn()), safe(readZohoSummary()), safe(readBrandRatings()), safe(readEntriesIndex()), safe(readDoc('zoho_bills_state.json', null)), safe(readDoc('hr_docs.json', null)), safe(readDoc('zoho_pos.json', null)), safe(readDoc('ref_index.json', null)), safe(readLiMeta()), safe(readCompetitors()), safe(readDoc('mail_sync.json', null))
  , safe(readBrandStatus())]);
  const [payoutsDoc, vcDoc] = await Promise.all([safe(readDoc('zoho_payouts.json', null)), safe(readDoc('zoho_vendor_credits.json', null))]);
  const zohoMeta = await safe(readZohoMeta());
  const zohoConfigured = !!(process.env.ZOHO_CLIENT_ID && process.env.ZOHO_CLIENT_SECRET && process.env.ZOHO_REFRESH_TOKEN && process.env.ZOHO_ORG_ID);
  const facts = {
    grubcenter: { configured: configured(), lastSync: meta.lastSync, error: meta.__error || (meta.syncError && (meta.syncErrorAt || 0) > (meta.lastSync || 0) ? publicError(meta.syncError) : undefined), note: configured() ? [syncProblemNote(meta), lineItemsNote(liMeta && liMeta.lastError ? { ...liMeta, lastError: publicError(liMeta.lastError) } : liMeta), droppedBrandsNote(meta.droppedBrands)].filter(Boolean).join(' · ') || null : null },
    items86: { configured: configured(), lastSync: itemsMeta.lastSync, records: itemsMeta.events, error: itemsMeta.__error },
    ...upFacts(upMeta, Array.isArray(upOrders) ? upOrders.length : null, upConn && !upConn.__error ? upConn : null),
    aggRatings: ratingsFacts(ratings),
    brandStatus: brandStatusFacts(brandStatus),
    competitors: competitors && competitors.__error ? { configured: true, error: competitors.__error } : FHCompetitors.sourceFacts(competitors),
    acctEntries: entriesFacts(entries, 'acct'),
    procEntries: entriesFacts(entries, 'proc'),
    hrDocs: hrDocsFacts(hrDocs),
    mailSync: mailSyncFacts(mailState, gmail.configured()),
    ...FHBooks.sourceFacts(refIndex),
    ...FHGrpo.sourceFacts(refIndex),
    zohoBills: zohoBillsFacts(billState, zohoConfigured, posDoc),
    zoho: { configured: zohoConfigured, lastSync: zoho && zoho.lastSync, error: zoho && zoho.__error },
    zohoBooks: zohoBooksFacts(zohoConfigured, zoho, payoutsDoc),
    zoho: zohoFacts(zohoConfigured, zoho, zohoMeta),
    database: databaseFacts(storeStatus())
  };
  const sources = describeSources(facts);
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  const conns = connections(connectionFacts({ meta, upMeta, upConn, mailState, zoho, zohoConfigured, posDoc, vcDoc, ratings, brandStatus }));
  res.status(200).json({ checkedAt: Date.now(), summary: summarize(sources), sources, connections: conns });
};
