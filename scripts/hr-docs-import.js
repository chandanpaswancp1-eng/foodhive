#!/usr/bin/env node
/*
 * Files a folder of staff scans (one sub-folder per person, e.g. the Drive
 * "FOODHIVE STAFF DETAILS" folder) into Staff Documents, through the same
 * code as the upload endpoint (api/_lib/hr-docs.js handleDocs).
 *
 *   node scripts/hr-docs-import.js <folder> [--dates file.json]          dry run: what would be filed
 *   node scripts/hr-docs-import.js <folder> [--dates file.json] --prod   files them (private Blob + Neon index)
 *
 * - Person: the folder name against roster first/last names; a first name that
 *   matches exactly with a last name a couple of letters off also counts
 *   ("Katdala" = "Kadthala"). Folders matching nobody are listed and skipped.
 * - Type from the file name (typeOf); CVs and old, cancelled or unsigned papers
 *   are skipped. One photo per person.
 * - Dates: from the PDF text layer (FHOcr.findDates / parseMrz), else from
 *   --dates (default data/hr/import-dates.json, gitignored):
 *   { "<folder>/<file>": { "expiry": "YYYY-MM-DD", "issued": "YYYY-MM-DD", "label": "…" } }.
 *   A label is a short description (course, provider), never a document number.
 *   Only dates; never a document number. Anything without a date is filed
 *   with none, for HR to fill in.
 * - Files over 3 MB: pictures are shrunk with sips, PDFs become a JPEG of page 1
 *   (pdftoppm).
 * - Already filed (same person, type and file name): skipped, so re-runs add nothing.
 * Prints names, types and dates only, never ID numbers.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const SKIP = [
  [/\bcv\b|resume|curriculum/i, 'CV'],
  [/\bold\b/i, 'old copy'],
  [/cancel+ation|cancel+ed\b|\bcancel\b/i, 'cancellation'],
  [/unsigned/i, 'unsigned']
];
const TYPES = [
  ['photo', /photo|\bpic\b|picture/i],
  ['passport', /pass\s?port|\bpp\b/i],
  ['eid', /\beid\b|emirates\s*id/i],
  ['labour', /\bmol\b|labou?r\s*card|work\s*permit/i],
  ['insurance', /insurance/i],
  ['contract', /contract|offer|agreement/i],
  ['healthcard', /health\s*card|occupational|\bohc\b/i],
  ['foodsafety', /food\s*(safety|handl|hygien)|\bbf[hs]\b/i],
  ['visa', /visa|residen|entry\s*permit/i]
];
const OTHER = [
  [/police/i, 'Police clearance'],
  [/medical|fitness/i, 'Medical fitness'],
  [/change\s*status/i, 'Change of status']
];
// { type, label } or { skip: reason } from a file name.
function typeOf(fileName) {
  const n = String(fileName).replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ');
  for (const [re, why] of SKIP) if (re.test(n)) return { skip: why };
  for (const [t, re] of TYPES) if (re.test(n)) return { type: t, label: '' };
  for (const [re, label] of OTHER) if (re.test(n)) return { type: 'other', label };
  return { type: 'other', label: 'Other document' };
}

function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i].concat(Array(b.length).fill(0)));
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
const toks = s => String(s || '').toUpperCase().replace(/[^A-Z ]+/g, ' ').split(/\s+/).filter(Boolean);
// The one roster person a folder name points to, or null.
function personFor(folder, staff) {
  const f = toks(folder);
  if (!f.length) return null;
  const full = p => toks(`${p.firstName} ${p.lastName}`);
  let hits = staff.filter(p => { const n = full(p); return f.every(t => n.includes(t)); });
  if (!hits.length) {
    hits = staff.filter(p => {
      const n = full(p);
      if (n[0] !== f[0]) return false;
      return f.slice(1).every(t => n.slice(1).some(x => lev(t, x) <= 2 && Math.min(t.length, x.length) >= 4));
    });
  }
  return hits.length === 1 ? hits[0] : null;
}

const EXPIRES = new Set(['passport', 'visa', 'eid', 'labour', 'insurance']);
const MAX = 3 * 1024 * 1024;

function pdfText(file) {
  try { return execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8', maxBuffer: 20e6, stdio: ['ignore', 'pipe', 'ignore'] }); } catch (_) { return ''; }
}
// Text macOS Vision reads (scripts/ocr-vision.swift, compiled once); '' elsewhere.
let ocrBin;
function ocrText(file) {
  if (process.platform !== 'darwin') return '';
  try {
    if (ocrBin === undefined) {
      ocrBin = path.join(os.tmpdir(), 'fh-ocr-vision');
      if (!fs.existsSync(ocrBin)) execFileSync('swiftc', ['-O', path.join(__dirname, 'ocr-vision.swift'), '-o', ocrBin], { stdio: 'ignore' });
    }
    return execFileSync(ocrBin, [file], { encoding: 'utf8', maxBuffer: 20e6, stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 });
  } catch (_) { ocrBin = ocrBin || null; return ''; }
}

// A file's bytes under 3 MB, plus what was done to it.
function fitted(file, tmp, wantImage) {
  const ext = path.extname(file).toLowerCase();
  const isPdf = ext === '.pdf';
  const size = fs.statSync(file).size;
  if (size <= MAX && !(isPdf && wantImage)) return { buf: fs.readFileSync(file), how: '', name: path.basename(file) };
  const base = path.join(tmp, String(Date.now()) + Math.random().toString(36).slice(2));
  if (isPdf) {
    execFileSync('pdftoppm', ['-jpeg', '-jpegopt', 'quality=88', '-r', '150', '-f', '1', '-l', '1', '-singlefile', file, base]);
    let out = base + '.jpg';
    if (fs.statSync(out).size > MAX) { execFileSync('sips', ['-Z', '2000', '-s', 'formatOptions', '80', out], { stdio: 'ignore' }); }
    return { buf: fs.readFileSync(out), how: 'PDF page 1 → JPEG', name: path.basename(file).replace(/\.pdf$/i, '.jpg') };
  }
  const out = base + '.jpg';
  for (const [px, q] of [[2400, 90], [2000, 82], [1600, 75]]) {
    execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', String(q), '-Z', String(px), file, '--out', out], { stdio: 'ignore' });
    if (fs.statSync(out).size <= MAX) break;
  }
  return { buf: fs.readFileSync(out), how: 'shrunk', name: path.basename(file).replace(/\.[^.]+$/, '.jpg') };
}

function plan(root, staff, existing, dates, asOf) {
  const FHOcr = require('../public/hr-ocr.js');
  const rows = [], unmatched = [];
  for (const folder of fs.readdirSync(root).sort()) {
    const dir = path.join(root, folder);
    if (!fs.statSync(dir).isDirectory()) continue;
    const p = personFor(folder, staff);
    if (!p) { unmatched.push(folder); continue; }
    const files = fs.readdirSync(dir).filter(f => /\.(pdf|jpe?g|png|webp)$/i.test(f)).sort();
    const photos = files.filter(f => typeOf(f).type === 'photo');
    // A picture beats a PDF; then the newest.
    const isPdf = f => /\.pdf$/i.test(f);
    const keepPhoto = photos.sort((a, b) => (isPdf(a) - isPdf(b)) || (fs.statSync(path.join(dir, b)).mtimeMs - fs.statSync(path.join(dir, a)).mtimeMs))[0];
    for (const f of files) {
      const t = typeOf(f);
      const row = { folder, file: f, staffId: p.id, person: `${p.firstName} ${p.lastName}`, path: path.join(dir, f) };
      if (t.skip) { rows.push(Object.assign(row, { skip: t.skip })); continue; }
      if (t.type === 'photo' && f !== keepPhoto) { rows.push(Object.assign(row, { skip: 'older photo' })); continue; }
      Object.assign(row, t);
      let d = dates[`${folder}/${f}`] || {};
      if (EXPIRES.has(t.type) && !d.expiry) {
        let text = /\.pdf$/i.test(f) ? pdfText(row.path) : '';
        let from = 'text';
        if (!text.trim() || !FHOcr.findDates(text, asOf).expiry) { const o = ocrText(row.path); if (o.trim()) { text = o; from = 'ocr'; } }
        if (text.trim()) {
          const mrz = FHOcr.parseMrz ? FHOcr.parseMrz(text) : null;
          const found = FHOcr.findDates(text, asOf);
          d = { expiry: (mrz && mrz.expiry) || found.expiry || null, issued: found.issued || null, from: mrz && mrz.expiry ? from + '+mrz' : from };
        }
      }
      if (d.label) row.label = d.label;
      row.expiry = d.expiry || null; row.issued = d.issued || null; row.dateFrom = d.from || (d.expiry ? 'mapping' : '');
      if (row.issued && row.expiry && row.issued > row.expiry) row.issued = null;
      const outName = /\.pdf$/i.test(f) && (t.type === 'photo' || fs.statSync(row.path).size > MAX) ? f.replace(/\.pdf$/i, '.jpg') : f;
      const clean = String(outName).replace(/[^\w .()-]+/g, '_').slice(0, 100);
      const clean2 = clean.replace(/\.[^.]+$/, '.jpg');
      if (existing.some(x => x.staffId === p.id && x.type === t.type && (x.fileName === clean || x.fileName === clean2))) row.skip = 'already filed';
      rows.push(row);
    }
  }
  return { rows, unmatched };
}

async function main() {
  const args = process.argv.slice(2);
  const root = args.find(a => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--dates');
  if (!root) { console.error('Usage: node scripts/hr-docs-import.js <folder> [--dates file.json] [--prod]'); process.exit(1); }
  const PROD = args.includes('--prod');
  for (const f of ['.env', '.env.local']) {
    const p = path.join(__dirname, '..', f);
    if (!fs.existsSync(p)) continue;
    for (const l of fs.readFileSync(p, 'utf8').split('\n')) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(l.trim());
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
  const di = args.indexOf('--dates');
  const datesFile = di >= 0 ? args[di + 1] : path.join(__dirname, '..', 'data', 'hr', 'import-dates.json');
  const dates = fs.existsSync(datesFile) ? JSON.parse(fs.readFileSync(datesFile, 'utf8')) : {};
  const FHHR = require('../public/hr.js');
  const store = require('../api/_lib/store');
  const HRDocs = require('../api/_lib/hr-docs');
  const roster = await store.readDoc(FHHR.DOC_KEY, null);
  if (!roster || !roster.staff) throw new Error('No roster stored yet');
  const ix = await store.readDoc(FHHR.DOCS_KEY, null);
  const asOf = new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10);
  const { rows, unmatched } = plan(root, roster.staff, (ix && ix.docs) || [], dates, asOf);

  const todo = rows.filter(r => !r.skip);
  console.log(`\n${todo.length} to file, ${rows.length - todo.length} skipped, ${unmatched.length} folders matching nobody on the roster.\n`);
  for (const r of rows) console.log(`${r.skip ? 'skip ' : 'file '} ${r.person.padEnd(30)} ${(r.skip || r.type + (r.label ? ' (' + r.label + ')' : '')).padEnd(32)} ${r.expiry ? 'exp ' + r.expiry : EXPIRES.has(r.type) && !r.skip ? 'no date' : ''}${r.dateFrom ? ' [' + r.dateFrom + ']' : ''}  ${r.file}`);
  if (unmatched.length) console.log('\nNot on the roster (skipped): ' + unmatched.join(', '));
  const byType = {};
  todo.forEach(r => { byType[r.type] = (byType[r.type] || 0) + 1; });
  console.log('\nBy type:', JSON.stringify(byType));
  if (!PROD) { console.log('\nDry run. Add --prod to file them.'); process.exit(0); }
  if (!process.env.BLOB_READ_WRITE_TOKEN) throw new Error('BLOB_READ_WRITE_TOKEN missing (.env.local)');

  const io = Object.assign({ readDoc: k => store.readDoc(k, null), writeDoc: (k, d) => store.writeDoc(k, d), withLock: (n, fn) => store.withLock('hr_' + n, fn) }, HRDocs.blobFiles);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hrdocs-'));
  let ok = 0, failed = 0;
  for (const r of todo) {
    try {
      const f = fitted(r.path, tmp, r.type === 'photo');
      const out = await HRDocs.handleDocs({ method: 'POST', body: { docs: 'upload', staffId: r.staffId, type: r.type, label: r.label, expiry: r.expiry, issued: r.issued, fileName: f.name, data: f.buf.toString('base64') } }, io);
      if (out.status !== 200) { failed++; console.log(`FAILED ${r.person} ${r.file}: ${out.json && out.json.error}`); continue; }
      ok++;
      console.log(`filed  ${r.person} · ${r.type}${f.how ? ' · ' + f.how : ''} · ${r.file}`);
    } catch (e) { failed++; console.log(`FAILED ${r.person} ${r.file}: ${e.message}`); }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\nFiled ${ok}, failed ${failed}.`);
  process.exit(failed ? 1 : 0);
}

module.exports = { typeOf, personFor };
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
