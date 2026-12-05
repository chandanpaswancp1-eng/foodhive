#!/usr/bin/env node
/* Read Zoho bill line items for the finance pages faster than the regular
 * sync does (it reads 25-40 per run), within Zoho's limits: about 85 calls a
 * minute and the same daily cap (api/_lib/zoho-finance.js PER_DAY). Newest
 * bills first; run it again on later days to finish. Also refreshes the
 * aggregator payouts.
 *
 *   node scripts/zoho-backfill-bills.js            local files (data/zoho_finance/, what node server.js reads)
 *   node scripts/zoho-backfill-bills.js --prod     the live database (DATABASE_URL), same documents the Vercel sync writes
 *   --max N                                        stop after N bill reads this run
 *   --pos-only                                     only refresh open purchase orders
 *   --payouts-only                                 only refresh payouts and daily sales (no bill reads)
 *
 * Reads Zoho only (GET); writes only the zoho_* finance documents. */
const fs = require('fs');
const path = require('path');
const ZF = require('../api/_lib/zoho-finance.js');

for (const f of ['.env.local', '.env']) {
  try {
    fs.readFileSync(path.join(__dirname, '..', f), 'utf8').split('\n').forEach(l => {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(l.trim());
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    });
  } catch (_) {}
}
const args = process.argv.slice(2);
const PROD = args.includes('--prod');
const MAX = +(args[args.indexOf('--max') + 1] || 0) || Infinity;
const E = process.env;
const ACC = E.ZOHO_ACCOUNTS_DOMAIN || 'https://accounts.zoho.com';
const API = E.ZOHO_API_DOMAIN || 'https://www.zohoapis.com';
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  if (!(E.ZOHO_CLIENT_ID && E.ZOHO_CLIENT_SECRET && E.ZOHO_REFRESH_TOKEN && E.ZOHO_ORG_ID)) throw new Error('Zoho credentials missing (.env.local)');
  const tr = await fetch(`${ACC}/oauth/v2/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', client_id: E.ZOHO_CLIENT_ID, client_secret: E.ZOHO_CLIENT_SECRET, refresh_token: E.ZOHO_REFRESH_TOKEN }) });
  const tj = await tr.json();
  if (!tj.access_token) throw new Error('Zoho auth failed: ' + (tj.error || tr.status));
  let last = 0;
  const zget = async (p, q) => {
    const wait = 700 - (Date.now() - last); // ~85 calls a minute
    if (wait > 0) await sleep(wait);
    last = Date.now();
    const r = await fetch(`${API}/books/v3${p}?${new URLSearchParams({ organization_id: E.ZOHO_ORG_ID, ...(q || {}) })}`, { headers: { Authorization: 'Zoho-oauthtoken ' + tj.access_token } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || (typeof j.code === 'number' && j.code !== 0)) throw new Error(`Zoho ${r.status} ${p}: ${j.message || r.statusText}`);
    return j;
  };
  let io;
  if (PROD) {
    const store = require('../api/_lib/store');
    io = { readDoc: k => store.readDoc(k, null), writeDoc: (k, d) => store.writeDoc(k, d), withLock: store.withLock };
  } else {
    const dir = path.join(__dirname, '..', 'data', 'zoho_finance');
    io = {
      readDoc: async k => { try { return JSON.parse(fs.readFileSync(path.join(dir, k), 'utf8')); } catch (_) { return null; } },
      writeDoc: async (k, d) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, k), JSON.stringify(d)); }
    };
  }
  console.log(`Target: ${PROD ? 'LIVE database' : 'local files (data/zoho_finance/)'}`);
  // --pos-only: refresh open purchase orders now (needs ZohoBooks.purchaseorders.READ).
  if (args.includes('--pos-only')) {
    const r = await ZF.syncPurchaseOrders({ zget, io, force: true, log: m => console.log(m) });
    const d = await io.readDoc(ZF.POS_KEY);
    console.log('[Zoho POs]', JSON.stringify(r), '| open POs stored:', (d && d.pos || []).length, d && d.error ? '| error: ' + d.error : '');
    return;
  }
  // The bill list (all pages) and bank accounts, as the sync reads them.
  const allBills = [];
  for (let page = 1; ; page++) {
    const j = await zget('/bills', { per_page: 200, page });
    allBills.push(...(j.bills || []));
    if (!j.page_context || !j.page_context.has_more_page) break;
  }
  const banks = (await zget('/bankaccounts', {})).bankaccounts || [];
  let readThisRun = 0;
  // --payouts-only: refresh payouts and daily sales without reading bills.
  if (args.includes('--payouts-only')) {
    await ZF.syncPayouts({ zget, io, bankAccounts: banks, force: true, log: m => console.log(m) });
    return;
  }
  for (;;) {
    const r = await ZF.syncBillLines({ zget, io, allBills, perRun: Math.min(40, MAX - readThisRun), log: m => console.log(m) });
    readThisRun += r.fetched;
    if (r.error || !r.pending || !r.fetched || readThisRun >= MAX) break;
  }
  await ZF.syncPayouts({ zget, io, bankAccounts: banks, force: true, log: m => console.log(m) });
  const st = await io.readDoc(ZF.STATE_KEY);
  console.log(`Done: ${readThisRun} bills read this run; ${st.total - st.pending} of ${st.total} read in all; ${st.calls} Zoho bill calls today (cap ${ZF.PER_DAY}).`);
}
main().then(() => process.exit(0), e => { console.error(e.message); process.exit(1); });
