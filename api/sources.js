const { configured, readMeta, readItemsMeta, readLiMeta } = require('./_lib/grubcenter');
const FHBooks = require('../public/fin-workbooks.js');
const { readUpMeta, readUpOrders, readUpConn, readZoho, readBrandRatings, readEntriesIndex, readDoc, storeStatus, replicaDiff, replicaStatus } = require('./_lib/store');
const { upFacts } = require('./_lib/atlas-sync');
const FHRatings = require('../public/ratings.js');
const { describeSources, summarize, lineItemsNote, droppedBrandsNote } = require('../public/sources.js');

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
  const why = (m ? m[1] : st.error.split('\n').map(x => x.trim()).filter(Boolean).pop() || 'connection failed').slice(0, 160);
  return { configured: true, lastSync: st.since, error: `Unreachable since ${dubai(st.since)}: ${why} The dashboard is ${copy}; nothing new is saved until it is back.` };
}

// Replica Neon project: how many days each GrubCENTER / Atlas feed is behind.
async function replicaFacts() {
  const st = replicaStatus();
  if (!st.configured) return { configured: false };
  try {
    const d = await replicaDiff();
    const behind = Object.entries(d.feeds).filter(([, f]) => f.behind).map(([k, f]) => `${k} ${f.behind} day${f.behind > 1 ? 's' : ''}`);
    const days = Object.values(d.feeds).reduce((s, f) => s + f.days, 0);
    if (st.ok === false && behind.length) return { configured: true, lastSync: st.at, error: `Last copy failed (${st.error}); behind: ${behind.join(', ')}` };
    return { configured: true, lastSync: Date.now(), records: days || null, note: behind.length ? `Catching up: ${behind.join(', ')}` : 'In step with the main database' };
  } catch (e) {
    return { configured: true, error: 'Replica unreachable: ' + String(e.message || e).split('\n').pop().slice(0, 160) };
  }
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
  return pos.error === 'not-authorised' ? 'Open POs: not authorised (Zoho token needs ZohoBooks.purchaseorders.READ)' : pos.error === 'partial' ? `Open POs: ${pos.pos.length} (some lines not refreshed: Zoho refused access during the last run)` : pos.error ? `Open POs: ${pos.error}` : `Open POs: ${pos.pos.length}`;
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
  return { configured: true, lastSync: st.lastRun, records: read, error: st.lastError && /429|limit/i.test(st.lastError) ? null : st.lastError || null, note: st.pending ? `${read} of ${st.total} bills read; the rest follow over the next syncs` : null };
}

// Staff documents: how many files and when one was last saved (no names).
function hrDocsFacts(ix) {
  if (ix && ix.__error) return { configured: true, error: ix.__error };
  const n = ix && Array.isArray(ix.docs) ? ix.docs.length : 0;
  return { configured: true, lastSync: (ix && ix.updatedAt) || 0, records: n || null, note: n ? null : 'No documents uploaded yet' };
}

function ratingsFacts(doc) {
  if (doc && doc.__error) return { configured: true, error: doc.__error };
  return { configured: true, lastSync: FHRatings.lastCapture(doc), records: doc ? FHRatings.cellCount(doc) : null, note: doc ? null : 'No ratings imported yet' };
}

module.exports = async (req, res) => {
  const safe = p => p.catch(e => ({ __error: e.message }));
  const replicaP = replicaFacts();
  const [meta, itemsMeta, upMeta, upOrders, upConn, zoho, ratings, entries, billState, hrDocs, posDoc, refIndex, liMeta] = await Promise.all([
    safe(readMeta()), safe(readItemsMeta()), safe(readUpMeta()), safe(readUpOrders()), safe(readUpConn()), safe(readZoho()), safe(readBrandRatings()), safe(readEntriesIndex()), safe(readDoc('zoho_bills_state.json', null)), safe(readDoc('hr_docs.json', null)), safe(readDoc('zoho_pos.json', null)), safe(readDoc('ref_index.json', null)), safe(readLiMeta())
  ]);
  const zohoConfigured = !!(process.env.ZOHO_CLIENT_ID && process.env.ZOHO_CLIENT_SECRET && process.env.ZOHO_REFRESH_TOKEN && process.env.ZOHO_ORG_ID);
  const facts = {
    grubcenter: { configured: configured(), lastSync: meta.lastSync, error: meta.__error, note: configured() ? [lineItemsNote(liMeta), droppedBrandsNote(meta.droppedBrands)].filter(Boolean).join(' · ') || null : null },
    items86: { configured: configured(), lastSync: itemsMeta.lastSync, records: itemsMeta.events, error: itemsMeta.__error },
    ...upFacts(upMeta, Array.isArray(upOrders) ? upOrders.length : null, upConn && !upConn.__error ? upConn : null),
    aggRatings: ratingsFacts(ratings),
    acctEntries: entriesFacts(entries, 'acct'),
    procEntries: entriesFacts(entries, 'proc'),
    hrDocs: hrDocsFacts(hrDocs),
    ...FHBooks.sourceFacts(refIndex),
    zohoBills: zohoBillsFacts(billState, zohoConfigured, posDoc),
    zoho: { configured: zohoConfigured, lastSync: zoho && zoho.lastSync, error: zoho && zoho.__error },
    database: databaseFacts(storeStatus()),
    replica: await replicaP
  };
  const sources = describeSources(facts);
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.status(200).json({ checkedAt: Date.now(), summary: summarize(sources), sources });
};
