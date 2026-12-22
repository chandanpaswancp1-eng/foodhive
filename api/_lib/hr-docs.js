const crypto = require('crypto');
const FHHR = require('../../public/hr.js');

// Staff documents (photos and scans) for the Staff Documents page (#hrdocs).
// Called by api/hr.js after the HR PIN check, so every route here is behind it.
//   GET  ?docs=1                 -> { docs }   the index (no storage paths)
//   GET  ?docs=file&id=          -> the file itself (no-store)
//   GET  ?docs=file&id=&original=1 -> the picture as taken, before auto-crop
//   POST { docs: 'upload', staffId, type, expiry, issued, label, fileName, data, original? }
//   POST { docs: 'recrop', id, data }   a new crop; the original is kept (a
//        document without one keeps its current file as the original)
//   POST { docs: 'update', id, type, expiry, issued, label }
//   POST { docs: 'delete', id }
// Files go to the private Blob store (Vercel) or data/hr/files/ (server.js)
// through io.putFile / getFile / delFile; the index is the document
// hr_docs.json. A new photo replaces the person's old one. The file type is
// read from its first bytes, never trusted from the name or the browser.
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_DOCS = 2000;
const KINDS = [
  { mime: 'image/jpeg', ext: 'jpg', test: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', ext: 'png', test: b => b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/webp', ext: 'webp', test: b => b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP' },
  { mime: 'application/pdf', ext: 'pdf', test: b => b.slice(0, 5).toString('latin1') === '%PDF-' }
];
const sniff = buf => KINDS.find(k => buf.length > 12 && k.test(buf)) || null;
const cleanName = n => String(n || 'document').replace(/[^\w .()-]+/g, '_').slice(0, 100) || 'document';
// What the browser sees: never the storage path or URL.
const publicDoc = d => ({ id: d.id, staffId: d.staffId, type: d.type, label: d.label || '', expiry: d.expiry || null, issued: d.issued || null, fileName: d.fileName, mime: d.mime, size: d.size, uploadedAt: d.uploadedAt, updatedAt: d.updatedAt || null, hasOriginal: !!d.orig, croppedAt: d.croppedAt || null });
// Both stored files of a document (the crop and the original as taken).
const filesOf = d => [d].concat(d.orig ? [d.orig] : []);
// A base64 picture from the browser, checked: size, and type from its bytes.
function picture(data, { imagesOnly } = {}) {
  if (typeof data !== 'string' || !data) return { error: { status: 400, json: { ok: false, error: 'No file' } } };
  const buffer = Buffer.from(data.replace(/^data:[^,]*,/, ''), 'base64');
  if (buffer.length > MAX_BYTES) return { error: { status: 413, json: { ok: false, error: `The file is ${(buffer.length / 1048576).toFixed(1)} MB; the limit is 3 MB. Scan at a lower resolution or split the PDF.` } } };
  const kind = sniff(buffer);
  if (!kind) return { error: { status: 415, json: { ok: false, error: 'Only JPG, PNG, WEBP or PDF files' } } };
  if (imagesOnly && kind.ext === 'pdf') return { error: { status: 415, json: { ok: false, error: 'The original must be a picture' } } };
  return { buffer, kind };
}

async function readIndex(io) {
  const ix = await io.readDoc(FHHR.DOCS_KEY);
  return ix && Array.isArray(ix.docs) ? ix : { docs: [] };
}
const meta = m => ({ type: m.type, expiry: m.expiry || null, issued: m.issued || null, label: String(m.label || '').trim().slice(0, 80) });

async function handleDocs({ method, query = {}, body }, io) {
  if (method === 'GET') {
    if (query.docs === 'file') {
      const d = (await readIndex(io)).docs.find(x => x.id === String(query.id || ''));
      if (!d) return { status: 404, json: { ok: false, error: 'No such document' } };
      const want = query.original ? d.orig : d;
      if (!want) return { status: 404, json: { ok: false, error: 'No original kept for this document' } };
      const buffer = await io.getFile(want);
      if (!buffer) return { status: 404, json: { ok: false, error: 'The file is missing from storage' } };
      return { status: 200, file: { buffer, mime: want.mime, name: query.original ? d.fileName.replace(/(\.[^.]+)?$/, '-original$1') : d.fileName } };
    }
    const ix = await readIndex(io);
    return { status: 200, json: { ok: true, docs: ix.docs.map(publicDoc), updatedAt: ix.updatedAt || null } };
  }
  if (method !== 'POST') return { status: 405, allow: 'GET, POST', json: { ok: false, error: 'Method not allowed' } };
  const op = body.docs;

  if (op === 'upload') {
    const roster = await io.readDoc(FHHR.DOC_KEY);
    const staffId = String(body.staffId || '');
    if (!roster || !roster.staff || !roster.staff.some(p => p.id === staffId)) return { status: 400, json: { ok: false, error: 'Pick someone on the roster' } };
    if (!/^[A-Za-z0-9_-]{1,20}$/.test(staffId)) return { status: 400, json: { ok: false, error: 'Unusable employee id' } };
    const m = meta(body);
    if (!m.type) return { status: 400, json: { ok: false, error: 'Pick the document type' } };
    const err = FHHR.validateDocMeta(m);
    if (err) return { status: 400, json: { ok: false, error: err } };
    const main = picture(body.data);
    if (main.error) return main.error;
    const { buffer, kind } = main;
    if (m.type === 'photo' && kind.ext === 'pdf') return { status: 415, json: { ok: false, error: 'A photo must be an image' } };
    const orig = body.original ? picture(body.original, { imagesOnly: true }) : null;
    if (orig && orig.error) return orig.error;
    const id = crypto.randomBytes(9).toString('hex');
    const ref = await io.putFile(`hr_docs/${staffId}/${id}.${kind.ext}`, buffer, kind.mime);
    let origRef = null;
    if (orig) {
      try { origRef = Object.assign({ mime: orig.kind.mime, size: orig.buffer.length }, await io.putFile(`hr_docs/${staffId}/${id}.orig.${orig.kind.ext}`, orig.buffer, orig.kind.mime)); } catch (e) { await io.delFile(ref).catch(() => {}); throw e; }
    }
    const doc = Object.assign({ id, staffId }, m, { fileName: cleanName(body.fileName), mime: kind.mime, size: buffer.length, uploadedAt: Date.now() }, ref, origRef ? { orig: origRef, croppedAt: Date.now() } : {});
    let replaced = [];
    try {
      await io.withLock('hr_docs', async () => {
        const ix = await readIndex(io);
        if (ix.docs.length >= MAX_DOCS) throw Object.assign(new Error(`At most ${MAX_DOCS} documents`), { status: 400 });
        if (m.type === 'photo') replaced = ix.docs.filter(d => d.staffId === staffId && d.type === 'photo');
        const docs = ix.docs.filter(d => !replaced.includes(d)).concat(doc);
        await io.writeDoc(FHHR.DOCS_KEY, { docs, updatedAt: Date.now() });
      });
    } catch (e) {
      for (const f of filesOf(doc)) await io.delFile(f).catch(() => {});
      if (e.status) return { status: e.status, json: { ok: false, error: e.message } };
      throw e;
    }
    for (const d of replaced) for (const f of filesOf(d)) await io.delFile(f).catch(() => {});
    return { status: 200, json: { ok: true, doc: publicDoc(doc), replaced: replaced.length } };
  }

  if (op === 'recrop') {
    const id = String(body.id || '');
    const cur = (await readIndex(io)).docs.find(x => x.id === id);
    if (!cur) return { status: 404, json: { ok: false, error: 'No such document' } };
    if (cur.mime === 'application/pdf') return { status: 400, json: { ok: false, error: 'PDFs are not cropped' } };
    const pic = picture(body.data, { imagesOnly: true });
    if (pic.error) return pic.error;
    const ref = await io.putFile(`hr_docs/${cur.staffId}/${id}.${crypto.randomBytes(4).toString('hex')}.${pic.kind.ext}`, pic.buffer, pic.kind.mime);
    let old = null, updated = null, fail = null;
    await io.withLock('hr_docs', async () => {
      const ix = await readIndex(io);
      const d = ix.docs.find(x => x.id === id);
      if (!d) { fail = { status: 404, error: 'No such document' }; return; }
      // The first crop of an older document keeps its current file as the original.
      const orig = d.orig || { pathname: d.pathname, url: d.url, mime: d.mime, size: d.size };
      if (d.orig) old = { pathname: d.pathname, url: d.url };
      updated = Object.assign({}, d, ref, { mime: pic.kind.mime, size: pic.buffer.length, orig, croppedAt: Date.now(), updatedAt: Date.now(), fileName: d.fileName.replace(/\.[^.]+$/, '') + '.' + pic.kind.ext });
      if (!ref.url) delete updated.url;
      await io.writeDoc(FHHR.DOCS_KEY, { docs: ix.docs.map(x => (x === d ? updated : x)), updatedAt: Date.now() });
    });
    if (fail) { await io.delFile(ref).catch(() => {}); return { status: fail.status, json: { ok: false, error: fail.error } }; }
    if (old) await io.delFile(old).catch(() => {});
    return { status: 200, json: { ok: true, doc: publicDoc(updated) } };
  }

  if (op === 'update' || op === 'delete') {
    const id = String(body.id || '');
    let gone = null, updated = null, fail = null;
    await io.withLock('hr_docs', async () => {
      const ix = await readIndex(io);
      const d = ix.docs.find(x => x.id === id);
      if (!d) { fail = { status: 404, error: 'No such document' }; return; }
      if (op === 'delete') {
        gone = d;
        await io.writeDoc(FHHR.DOCS_KEY, { docs: ix.docs.filter(x => x !== d), updatedAt: Date.now() });
        return;
      }
      const m = meta(Object.assign({}, d, body));
      const err = FHHR.validateDocMeta(m);
      if (err) { fail = { status: 400, error: err }; return; }
      if (m.type === 'photo' && d.mime === 'application/pdf') { fail = { status: 400, error: 'A PDF cannot be the photo' }; return; }
      updated = Object.assign({}, d, m, { updatedAt: Date.now() });
      await io.writeDoc(FHHR.DOCS_KEY, { docs: ix.docs.map(x => (x === d ? updated : x)), updatedAt: Date.now() });
    });
    if (fail) return { status: fail.status, json: { ok: false, error: fail.error } };
    if (gone) {
      for (const f of filesOf(gone)) await io.delFile(f).catch(() => {});
      // Roster changes confirmed from this document go with it.
      await io.withLock('hr_roster', async () => {
        const cur = await io.readDoc(FHHR.DOC_KEY);
        if (!cur || !cur.fromScans) return;
        const next = FHHR.dropScan(cur.fromScans, id);
        if (JSON.stringify(next) !== JSON.stringify(cur.fromScans)) await io.writeDoc(FHHR.DOC_KEY, Object.assign({}, cur, { fromScans: next, changedAt: Date.now() }));
      });
      return { status: 200, json: { ok: true, deleted: id } };
    }
    return { status: 200, json: { ok: true, doc: publicDoc(updated) } };
  }
  return { status: 400, json: { ok: false, error: 'Unknown documents action' } };
}

// Private Vercel Blob storage for the files.
const blobFiles = {
  putFile: async (pathname, buffer, mime) => {
    const r = await require('@vercel/blob').put(pathname, buffer, { access: 'private', addRandomSuffix: true, contentType: mime, cacheControlMaxAge: 0 });
    return { pathname: r.pathname, url: r.url };
  },
  getFile: async d => {
    const r = await require('@vercel/blob').get(d.pathname, { access: 'private', useCache: false });
    if (!r || !r.stream) return null;
    const chunks = [];
    for await (const c of r.stream) chunks.push(Buffer.from(c));
    return Buffer.concat(chunks);
  },
  delFile: async d => { await require('@vercel/blob').del(d.url || d.pathname); }
};

module.exports = { handleDocs, blobFiles, publicDoc, sniff, picture, cleanName, MAX_BYTES };
