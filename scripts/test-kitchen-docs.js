// Kitchen Compliance documents: rules (public/kitchen-docs.js) and storage (api/_lib/kitchen-docs.js).
const assert = require('assert');
const K = require('../public/kitchen-docs.js');
const { handleKitchenDocs } = require('../api/_lib/kitchen-docs.js');
let n = 0;
const ok = (name, fn) => Promise.resolve(fn()).then(() => { n++; console.log('ok', name); });

(async () => {
  const day = '2026-12-22';
  const d = (o) => Object.assign({ id: Math.random().toString(36).slice(2), branch: 'Jaddaf', uploadedAt: 1 }, o);
  await ok('every required type shows Missing when nothing is held', () => {
    const [s] = K.summary([], day, ['Jaddaf']);
    assert.strictEqual(s.required, 14);
    assert.strictEqual(s.missing.length, 14);
    assert.ok(!s.rows.some(r => r.type.key === 'other'));
  });
  await ok('a signed copy counts over an unsigned one; only unsigned shows Not signed', () => {
    const docs = [d({ type: 'pest', signed: false, expiry: '2027-10-09', yearlyCost: 2772 }), d({ type: 'pest', signed: true, expiry: '2027-10-09', yearlyCost: 2772 }), d({ type: 'acduct', signed: false, expiry: '2027-10-09', yearlyCost: 3000 })];
    const [s] = K.summary(docs, day, ['Jaddaf']);
    const pest = s.rows.find(r => r.type.key === 'pest'), ac = s.rows.find(r => r.type.key === 'acduct');
    assert.strictEqual(pest.best.signed, true);
    assert.strictEqual(pest.status, 'valid');
    assert.strictEqual(pest.list.length, 2);
    assert.strictEqual(ac.status, 'unsigned');
    assert.strictEqual(s.amcCost, 5772);
    assert.strictEqual(s.onFile, 2);
  });
  await ok('cleaning chemicals: an unsigned contract is Not signed; DM approvals show the worst product', () => {
    const docs = [d({ type: 'chemsupply', signed: false, issued: '2026-08-07' }), d({ type: 'chemdm', label: 'CK20', expiry: '2031-07-30' }), d({ type: 'chemdm', label: 'KG02', expiry: '2027-01-10' })];
    const [s] = K.summary(docs, day, ['Jaddaf']);
    assert.strictEqual(s.rows.find(r => r.type.key === 'chemsupply').status, 'unsigned');
    const dm = s.rows.find(r => r.type.key === 'chemdm');
    assert.strictEqual(dm.status, 'soon30', 'KG02 expiring shows, though CK20 runs to 2031');
    assert.strictEqual(dm.best.label, 'KG02', 'the row shows the copy running out first');
  });
  await ok('an undated copy never hides a dated one; unsigned and expiring counts in both', () => {
    const docs = [d({ type: 'tradelicence' }), d({ type: 'tradelicence', expiry: '2026-11-30' }), d({ type: 'pest', signed: false, expiry: '2027-01-10' })];
    const [s] = K.summary(docs, day, ['Jaddaf']);
    assert.strictEqual(s.rows.find(r => r.type.key === 'tradelicence').status, 'expired', 'the dated, expired copy counts');
    assert.strictEqual(s.rows.find(r => r.type.key === 'pest').status, 'soon30');
    assert.strictEqual(s.unsigned.length, 1, 'still counted as Not signed');
    assert.strictEqual(s.expiring.length, 1);
  });
  await ok('expiry statuses at 30 and 60 days', () => {
    assert.strictEqual(K.docStatus({ expiry: '2026-12-21' }, day), 'expired');
    assert.strictEqual(K.docStatus({ expiry: '2027-01-21' }, day), 'soon30');
    assert.strictEqual(K.docStatus({ expiry: '2027-01-22' }, day), 'soon60');
    assert.strictEqual(K.docStatus({ expiry: '2027-02-20' }, day), 'soon60');
    assert.strictEqual(K.docStatus({ expiry: '2027-02-21' }, day), 'valid');
    assert.strictEqual(K.docStatus({}, day), 'valid');
  });
  await ok('validation refuses bad input', () => {
    assert.ok(K.validateMeta({ type: 'nope', branch: 'Jaddaf' }));
    assert.ok(K.validateMeta({ type: 'pest', branch: 'Dubai' }));
    assert.ok(K.validateMeta({ type: 'pest', branch: 'Jaddaf', expiry: '9/10/2027' }));
    assert.ok(K.validateMeta({ type: 'pest', branch: 'Jaddaf', issued: '2027-01-02', expiry: '2027-01-01' }));
    assert.ok(K.validateMeta({ type: 'pest', branch: 'Jaddaf', visits: 1.5 }));
    assert.ok(K.validateMeta({ type: 'tradelicence', branch: 'Jaddaf', label: 'Licence 784123456789012' }));
    assert.strictEqual(K.validateMeta({ type: 'pest', branch: 'Jaddaf', contractNo: 'S-0330', visits: '24', yearlyCost: '2772', expiry: '2027-10-09' }), null);
  });
  await ok('upload, update, delete round trip', async () => {
    const docs = {}, files = {};
    const io = {
      readDoc: async k => (docs[k] ? JSON.parse(docs[k]) : null), writeDoc: async (k, v) => { docs[k] = JSON.stringify(v); },
      withLock: async (_, fn) => fn(), putFile: async (p, b) => { files[p] = b; return { pathname: p }; },
      getFile: async x => files[x.pathname] || null, delFile: async x => { delete files[x.pathname]; }
    };
    const pdf = Buffer.from('%PDF-1.4 test file body').toString('base64');
    let r = await handleKitchenDocs({ method: 'POST', body: { kdocs: 'upload', type: 'pest', branch: 'Jaddaf', supplier: 'New Star', yearlyCost: 2772, signed: true, fileName: 'a.pdf', data: pdf, evil: 'x' } }, io);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    const id = r.json.doc.id;
    assert.ok(!('evil' in r.json.doc) && !('pathname' in r.json.doc));
    r = await handleKitchenDocs({ method: 'POST', body: { kdocs: 'upload', type: 'pest', branch: 'Jaddaf', data: Buffer.from('not a pdf, just text').toString('base64') } }, io);
    assert.strictEqual(r.status, 415);
    r = await handleKitchenDocs({ method: 'POST', body: { kdocs: 'update', id, expiry: '2027-10-09' } }, io);
    assert.strictEqual(r.json.doc.expiry, '2027-10-09');
    assert.strictEqual(r.json.doc.supplier, 'New Star');
    r = await handleKitchenDocs({ method: 'GET', query: { kdocs: 'file', id } }, io);
    assert.strictEqual(r.file.mime, 'application/pdf');
    r = await handleKitchenDocs({ method: 'POST', body: { kdocs: 'delete', id } }, io);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(Object.keys(files).length, 0);
    r = await handleKitchenDocs({ method: 'GET', query: { kdocs: '1' } }, io);
    assert.strictEqual(r.json.docs.length, 0);
  });
  console.log(`${n} passed`);
})().catch(e => { console.error(e); process.exit(1); });
