const crypto = require('crypto');
const FHK = require('../../public/kitchen-docs.js');
const { picture, cleanName } = require('./hr-docs');

// Kitchen compliance documents (Kitchen Compliance page, #kitchendocs): service
// contracts, certificates, permits and licences per kitchen. Called by
// api/hr.js after the page check (view to read, edit to change).
//   GET  ?kdocs=1            -> { docs }   the index (no storage paths)
//   GET  ?kdocs=file&id=     -> the file itself
//   POST { kdocs: 'upload', type, branch, label, issued, expiry, supplier, contractNo, visits, yearlyCost, signed, part, instruments, renews, fileName, data }
//   POST { kdocs: 'update', id, …same fields }
//   POST { kdocs: 'delete', id }
// Same file handling as staff documents (api/_lib/hr-docs.js): type read from
// the bytes, 3 MB at most, private Blob store or data/hr/files/ locally.
const MAX_DOCS = 1000;
const publicDoc = d => {
  const o = { id: d.id, fileName: d.fileName, mime: d.mime, size: d.size, uploadedAt: d.uploadedAt, updatedAt: d.updatedAt || null };
  FHK.FIELDS.forEach(k => { if (d[k] !== undefined) o[k] = d[k]; });
  return o;
};
async function readIndex(io) {
  const ix = await io.readDoc(FHK.DOCS_KEY);
  return ix && Array.isArray(ix.docs) ? ix : { docs: [] };
}

async function handleKitchenDocs({ method, query = {}, body }, io) {
  if (method === 'GET') {
    if (query.kdocs === 'file') {
      const d = (await readIndex(io)).docs.find(x => x.id === String(query.id || ''));
      if (!d) return { status: 404, json: { ok: false, error: 'No such document' } };
      const buffer = await io.getFile(d);
      if (!buffer) return { status: 404, json: { ok: false, error: 'The file is missing from storage' } };
      return { status: 200, file: { buffer, mime: d.mime, name: d.fileName } };
    }
    const ix = await readIndex(io);
    return { status: 200, json: { ok: true, docs: ix.docs.map(publicDoc), updatedAt: ix.updatedAt || null } };
  }
  if (method !== 'POST') return { status: 405, allow: 'GET, POST', json: { ok: false, error: 'Method not allowed' } };
  const op = body.kdocs;

  if (op === 'upload') {
    const err = FHK.validateMeta(body);
    if (err) return { status: 400, json: { ok: false, error: err } };
    const m = FHK.clean(body);
    const pic = picture(body.data);
    if (pic.error) return pic.error;
    const id = crypto.randomBytes(9).toString('hex');
    const slug = m.branch.replace(/\W+/g, '-').toLowerCase();
    const ref = await io.putFile(`kitchen_docs/${slug}/${id}.${pic.kind.ext}`, pic.buffer, pic.kind.mime);
    const doc = Object.assign({ id }, m, { fileName: cleanName(body.fileName), mime: pic.kind.mime, size: pic.buffer.length, uploadedAt: Date.now() }, ref);
    try {
      await io.withLock('kitchen_docs', async () => {
        const ix = await readIndex(io);
        if (ix.docs.length >= MAX_DOCS) throw Object.assign(new Error(`At most ${MAX_DOCS} documents`), { status: 400 });
        await io.writeDoc(FHK.DOCS_KEY, { docs: ix.docs.concat(doc), updatedAt: Date.now() });
      });
    } catch (e) {
      await io.delFile(ref).catch(() => {});
      if (e.status) return { status: e.status, json: { ok: false, error: e.message } };
      throw e;
    }
    return { status: 200, json: { ok: true, doc: publicDoc(doc) } };
  }

  if (op === 'update' || op === 'delete') {
    const id = String(body.id || '');
    let gone = null, updated = null, fail = null;
    await io.withLock('kitchen_docs', async () => {
      const ix = await readIndex(io);
      const d = ix.docs.find(x => x.id === id);
      if (!d) { fail = { status: 404, error: 'No such document' }; return; }
      if (op === 'delete') {
        gone = d;
        await io.writeDoc(FHK.DOCS_KEY, { docs: ix.docs.filter(x => x !== d), updatedAt: Date.now() });
        return;
      }
      // Fields not sent keep their value.
      const next = Object.assign({}, d);
      FHK.FIELDS.forEach(k => { if (k in body) next[k] = body[k]; });
      const err = FHK.validateMeta(next);
      if (err) { fail = { status: 400, error: err }; return; }
      const kept = { id: d.id, fileName: d.fileName, mime: d.mime, size: d.size, uploadedAt: d.uploadedAt, pathname: d.pathname, url: d.url };
      updated = Object.assign(kept, FHK.clean(next), { updatedAt: Date.now() });
      if (!updated.url) delete updated.url;
      await io.writeDoc(FHK.DOCS_KEY, { docs: ix.docs.map(x => (x === d ? updated : x)), updatedAt: Date.now() });
    });
    if (fail) return { status: fail.status, json: { ok: false, error: fail.error } };
    if (gone) { await io.delFile(gone).catch(() => {}); return { status: 200, json: { ok: true, deleted: id } }; }
    return { status: 200, json: { ok: true, doc: publicDoc(updated) } };
  }
  return { status: 400, json: { ok: false, error: 'Unknown documents action' } };
}

module.exports = { handleKitchenDocs, publicDoc };
