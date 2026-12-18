// Turns the noon payment responses in a portal capture into payout rows and
// stores them in the month documents the portal import uses (agg_portal_YYYY-MM).
// Only Noon's rows in the months the capture covers are replaced; other channels
// and other months are kept (FHPortal.replaceChannel).

const FHPortal = require('../../public/portal-payouts.js');
const FHBooks = require('../../public/fin-workbooks.js');
const FHEntries = require('../../public/finance-entries.js');
const { readDoc, writeDoc } = require('./store.js');

// captures: the { path, body } list from the portal capture. Returns how many rows were stored.
async function applyNoonCaptures(captures, now = Date.now(), io = { readDoc, writeDoc }) {
  const rows = [];
  for (const c of captures || []) {
    if (!/finance\/wallet/.test(c.path || '')) continue;
    const r = FHPortal.noonPayouts(c.body);
    if (r.ok) rows.push(...r.payouts);
  }
  if (!rows.length) return { payouts: 0, months: [] };

  const months = [...new Set(rows.map(r => r.paidOn.slice(0, 7)))].sort();
  const docs = {};
  let existing = [];
  for (const m of months) {
    docs[m] = (await io.readDoc(FHBooks.portalMonthKey(m))) || { data: { payouts: [], itemised: [], open: [] } };
    existing = existing.concat(docs[m].data.payouts || []);
  }
  const merged = FHPortal.replaceChannel(existing, 'Noon', rows);
  for (const m of months) {
    const d = docs[m].data;
    d.payouts = merged.filter(r => r.paidOn.slice(0, 7) === m);
    await io.writeDoc(FHBooks.portalMonthKey(m), { data: d, savedAt: now });
  }

  const ix = (await io.readDoc(FHBooks.PORTAL_INDEX_KEY)) || { months: [] };
  ix.months = [...new Set([...(ix.months || []), ...months])].sort();
  ix.savedAt = now;
  await io.writeDoc(FHBooks.PORTAL_INDEX_KEY, ix);

  // Open pages refetch when this stamp moves (same as a workbook save).
  const ref = Object.assign({}, (await io.readDoc(FHEntries.REF_INDEX_KEY)) || {}, { fin_portal: now });
  await io.writeDoc(FHEntries.REF_INDEX_KEY, ref);
  return { payouts: rows.length, months };
}

module.exports = { applyNoonCaptures };
