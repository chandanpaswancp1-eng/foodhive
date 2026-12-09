#!/usr/bin/env node
// Keeps data/aggregator_sheet.json in step with the Google Sheet (see public/aggregator-sheet.js).
// Rewrites the file only when the sheet's content changed. The dashboard itself reads the
// sheet through /api/entries?sheet=1, which does the same check on the server.
// Usage: node scripts/sync-aggregator-sheet.js [--force]
const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const FHSheet = require('../public/aggregator-sheet.js');

const OUT = path.join(__dirname, '..', 'data', 'aggregator_sheet.json');

function get(url, hops = 0) {
  return new Promise((resolve, reject) => {
    https.get(url, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && hops < 5) {
        res.resume();
        return resolve(get(new URL(res.headers.location, url).toString(), hops + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode}`)); }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    }).on('error', reject);
  });
}

(async () => {
  const force = process.argv.includes('--force');
  const text = await get(FHSheet.CSV_URL);
  const hash = crypto.createHash('sha256').update(text).digest('hex');
  let prev = null;
  try { prev = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) { /* first run */ }
  if (!force && prev && prev.sourceHash === hash) {
    console.log(`unchanged (${hash.slice(0, 12)}), nothing written`);
    return;
  }
  const doc = { ...FHSheet.build(text), sourceHash: hash, fetchedAt: new Date().toISOString() };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(doc, null, 2) + '\n');
  console.log(`${prev ? 'changed' : 'fetched'} (${hash.slice(0, 12)}): ${doc.sales_and_payouts.length} sales rows, ${doc.bank_vs_statements.length} bank rows, prepared ${doc.prepared}`);
})().catch(e => { console.error('sync failed:', e.message); process.exit(1); });
