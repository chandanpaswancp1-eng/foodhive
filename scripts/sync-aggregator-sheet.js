#!/usr/bin/env node
// Keeps data/aggregator_sheet.json in step with the Google Sheet of Grubtech sales vs
// aggregator payouts and bank receipts. Reads the sheet's public CSV export, and only if
// its content changed since the last run, rewrites the two aggregator tables.
// Usage: node scripts/sync-aggregator-sheet.js [--force]
const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');

const SHEET_ID = '1ceOyc_GH__pLh0HeLhIr3_GUvzCkekMFC4R1M9E_U6w';
const URL_CSV = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv`;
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

// RFC 4180-style CSV: quoted fields, doubled quotes, commas and newlines inside quotes.
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// "1,234.5" -> 1234.5; "(0.00)" -> -0; "54.9%" -> 54.9; blanks and dashes -> null; text stays text.
function num(v) {
  const raw = String(v || '').trim();
  if (['', '-', 'n/a', 'No statement'].includes(raw)) return null;
  let t = raw.replace(/,/g, '');
  const neg = t.startsWith('(') && t.endsWith(')');
  if (neg) t = t.slice(1, -1);
  if (t.endsWith('%')) t = t.slice(0, -1);
  const f = Number(t);
  if (t !== '' && Number.isFinite(f)) return neg ? -f : f;
  return raw;
}

function table(rows, startIdx) {
  const head = rows[startIdx];
  const out = [];
  for (let r = startIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || !row[0] || !row[0].trim()) break;
    const o = {};
    head.forEach((h, i) => { if (h.trim()) o[h] = num(row[i]); });
    out.push(o);
  }
  return out;
}

function build(text) {
  const rows = parseCsv(text);
  const find = prefix => rows.findIndex(r => r && r[0] && r[0].startsWith(prefix));
  const i1 = find('1. Sales'), i2 = find('2. Money received');
  if (i1 < 0 || i2 < 0) throw new Error('sheet layout changed: sections 1 or 2 not found');
  const sales = table(rows, i1 + 1), bank = table(rows, i2 + 1);
  if (!sales.length || !bank.length) throw new Error('sheet layout changed: empty table');
  const prepared = (rows[1] && rows[1][0] || '').replace(/^Prepared\s+/, '').split('. Amounts')[0];
  return { source: `Google Sheet ${SHEET_ID} (public export)`, prepared, sales_and_payouts: sales, bank_vs_statements: bank };
}

(async () => {
  const force = process.argv.includes('--force');
  const text = await get(URL_CSV);
  const hash = crypto.createHash('sha256').update(text).digest('hex');
  let prev = null;
  try { prev = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) { /* first run */ }
  if (!force && prev && prev.sourceHash === hash) {
    console.log(`unchanged (${hash.slice(0, 12)}), nothing written`);
    return;
  }
  const doc = { ...build(text), sourceHash: hash, fetchedAt: new Date().toISOString() };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(doc, null, 2) + '\n');
  console.log(`${prev ? 'changed' : 'fetched'} (${hash.slice(0, 12)}): ${doc.sales_and_payouts.length} sales rows, ${doc.bank_vs_statements.length} bank rows, prepared ${doc.prepared}`);
})().catch(e => { console.error('sync failed:', e.message); process.exit(1); });
