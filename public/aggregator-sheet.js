/* The Google Sheet of Grubtech sales vs aggregator payouts and bank receipts
   (FHSheet), shared by the server (api/entries.js ?sheet=1, scripts/sync-aggregator-sheet.js)
   and the browser. The sheet is read from its public CSV export; only its two
   aggregator tables are kept:
     1. sales and expected vs received payouts for the sales period
     2. bank receipts checked against statements
   Anything else in the sheet (notes, other bank money) is left out. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHSheet = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const SHEET_ID = '1ceOyc_GH__pLh0HeLhIr3_GUvzCkekMFC4R1M9E_U6w';
  const CSV_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv`;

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

  // CSV text -> { source, prepared, sales_and_payouts, bank_vs_statements }. Throws if the layout changed.
  function build(text) {
    const rows = parseCsv(text);
    const find = prefix => rows.findIndex(r => r && r[0] && r[0].startsWith(prefix));
    const i1 = find('1. Sales'), i2 = find('2. Money received');
    if (i1 < 0 || i2 < 0) throw new Error('sheet layout changed: sections 1 or 2 not found');
    const sales = table(rows, i1 + 1), bank = table(rows, i2 + 1);
    if (!sales.length || !bank.length) throw new Error('sheet layout changed: empty table');
    const prepared = ((rows[1] && rows[1][0]) || '').replace(/^Prepared\s+/, '').split('. Amounts')[0];
    return { source: `Google Sheet ${SHEET_ID} (public export)`, prepared, sales_and_payouts: sales, bank_vs_statements: bank };
  }

  return { SHEET_ID, CSV_URL, parseCsv, num, build };
});
