/* Files kitchen compliance documents (Kitchen Compliance page) from a manifest.
 *   node scripts/kitchen-docs-import.js <manifest.json>            dry run: checks every entry and file
 *   node scripts/kitchen-docs-import.js <manifest.json> --local    files them into data/hr/ (the local server's store)
 *   node scripts/kitchen-docs-import.js <manifest.json> --prod     files them in production (private Blob + Neon index)
 * Manifest: { "root": "<folder>", "docs": [{ "file": "<path under root>", "type", "branch", "label", "issued",
 *   "expiry", "supplier", "contractNo", "visits", "yearlyCost", "signed", "part", "renews", "instruments" }] }
 * A file already filed (same kitchen, type and file name) is skipped, so a re-run files only what is new.
 */
const fs = require('fs');
const path = require('path');
const K = require('../public/kitchen-docs.js');
const { handleKitchenDocs } = require('../api/_lib/kitchen-docs.js');

(async () => {
  const args = process.argv.slice(2);
  const file = args.find(a => !a.startsWith('--'));
  if (!file) { console.error('Usage: node scripts/kitchen-docs-import.js <manifest.json> [--local | --prod]'); process.exit(1); }
  const PROD = args.includes('--prod'), LOCAL = args.includes('--local');
  const m = JSON.parse(fs.readFileSync(file, 'utf8'));
  let bad = 0;
  for (const d of m.docs) {
    const err = K.validateMeta(d) || (!fs.existsSync(path.join(m.root, d.file)) && 'file not found') || (fs.statSync(path.join(m.root, d.file)).size > 3 * 1024 * 1024 && 'over 3 MB');
    console.log(`${err ? 'BAD ' : 'ok  '} ${d.branch.padEnd(10)} ${K.TYPE[d.type] ? K.TYPE[d.type].label.padEnd(30) : d.type} ${d.file}${err ? '  <- ' + err : ''}`);
    if (err) bad++;
  }
  if (bad) { console.error(`${bad} entries need fixing; nothing filed.`); process.exit(1); }
  if (!PROD && !LOCAL) { console.log('\nDry run. Add --local or --prod to file them.'); process.exit(0); }

  let io;
  if (PROD) {
    const store = require('../api/_lib/store');
    const { blobFiles } = require('../api/_lib/hr-docs');
    io = Object.assign({ readDoc: k => store.readDoc(k, null), writeDoc: (k, d) => store.writeDoc(k, d), withLock: (n, fn) => store.withLock('hr_' + n, fn) }, blobFiles);
  } else {
    // Same layout as server.js hrFileIo.
    const dir = path.join(__dirname, '..', 'data', 'hr');
    io = {
      readDoc: async k => { try { return JSON.parse(fs.readFileSync(path.join(dir, k), 'utf8')); } catch (_) { return null; } },
      writeDoc: async (k, d) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, k), JSON.stringify(d)); },
      putFile: async (p, buf) => { const f = path.join(dir, 'files', p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf); return { pathname: p }; },
      withLock: (_n, fn) => fn()
    };
  }
  const have = ((await io.readDoc(K.DOCS_KEY)) || { docs: [] }).docs;
  let filed = 0;
  for (const d of m.docs) {
    const name = path.basename(d.file);
    if (have.some(x => x.branch === d.branch && x.type === d.type && x.fileName === name.replace(/[^\w .()-]+/g, '_'))) { console.log('skip (already filed)', name); continue; }
    const data = fs.readFileSync(path.join(m.root, d.file)).toString('base64');
    const r = await handleKitchenDocs({ method: 'POST', body: Object.assign({}, d, { kdocs: 'upload', fileName: name, data }) }, io);
    if (r.status !== 200) { console.error('FAILED', name, r.json); process.exit(1); }
    filed++;
  }
  console.log(`Filed ${filed} of ${m.docs.length}.`);
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
