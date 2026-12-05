const crypto = require('crypto');
const FHHR = require('../public/hr.js');
const HRDocs = require('./_lib/hr-docs');
const Attendance = require('./_lib/attendance');

// HR page data (public/hr.js). Every request needs the HR PIN in the
// X-HR-Pin header, checked against env HR_PIN (at least 6 characters):
//   GET                -> { roster }   the stored staff roster (no identity numbers)
//   POST { edit: { staffId, role?, station?, paid?: { month: amount|null }, reset? } } -> dashboard corrections
//   POST { setLocation: { staffIds, location } } -> where people work ('' = from the team sheet)
//   POST { removeUnmatched | restoreUnmatched: [names] } -> moves team-sheet names off / back on the list
//   ?absence=1 / POST { absence: { month, staffId, set: { date: code|null }, note } } -> attendance (one document per month)
//   ?docs= / POST { docs } -> staff documents (photos, scans): api/_lib/hr-docs.js
//   POST { roster }    -> { ok }       replaces it; monthly pay totals (no names)
//                                      go to hr_payroll.json, which the finance
//                                      pages use as actual payroll
// The browser parses the salary sheet and sends only the cleaned roster;
// cleanRoster/validateRoster here drop or refuse anything else. Wrong PINs
// are throttled per address. server.js reuses handle() with its data/ files.
const MAX_FAILS = 5, LOCK_MS = 15 * 60 * 1000;
const fails = new Map(); // ip -> { n, until }

function pinOk(given, want) {
  const a = crypto.createHash('sha256').update(String(given || '')).digest();
  const b = crypto.createHash('sha256').update(String(want)).digest();
  return crypto.timingSafeEqual(a, b);
}

async function handle({ method, headers = {}, body, query = {}, ip = '' }, io, env = process.env) {
  const want = env.HR_PIN;
  if (!want || String(want).length < 6) return { status: 503, json: { ok: false, error: 'The HR PIN is not set on the server (env HR_PIN, at least 6 characters).' } };
  const f = fails.get(ip);
  if (f && f.until > Date.now()) return { status: 429, json: { ok: false, error: 'Too many wrong PINs. Try again in 15 minutes.' } };
  if (!pinOk(headers['x-hr-pin'], want)) {
    const now = Date.now();
    const r = f && now - f.first < LOCK_MS ? f : { n: 0, first: now, until: 0 };
    r.n++;
    if (r.n >= MAX_FAILS) r.until = now + LOCK_MS;
    fails.set(ip, r);
    return { status: 401, json: { ok: false, error: 'Wrong HR PIN' } };
  }
  fails.delete(ip);
  if ((method === 'GET' && query.docs) || (method === 'POST' && body && body.docs)) return HRDocs.handleDocs({ method, query, body }, io);
  // Attendance: the same code as the open /api/attendance (api/_lib/attendance.js).
  if (method === 'GET' && query.absence) return { status: 200, json: { ok: true, months: await Attendance.readMonths(io) } };
  if (method === 'POST' && body && (body.absence || body.absenceUndo)) return Attendance.handleAttendance({ method, body: body.absenceUndo ? { undo: body.absenceUndo } : body, ip, headers }, io);
  if (method === 'GET') return { status: 200, json: { ok: true, roster: FHHR.applyLocations(FHHR.applyEdits(FHHR.applyScans(await io.readDoc(FHHR.DOC_KEY)))) } };
  if (method !== 'POST') return { status: 405, allow: 'GET, POST', json: { ok: false, error: 'Method not allowed' } };
  // Roster changes HR confirmed from a document scan (Staff Documents).
  if (body && body.scanUpdate) {
    const u = body.scanUpdate;
    const err = FHHR.validateScanUpdate(u);
    if (err) return { status: 400, json: { ok: false, error: err } };
    const ix = await io.readDoc(FHHR.DOCS_KEY);
    const doc = ix && (ix.docs || []).find(d => d.id === u.docId);
    if (!doc || doc.staffId !== u.staffId) return { status: 400, json: { ok: false, error: 'That document is not filed for this person' } };
    let out = null;
    await io.withLock('hr_roster', async () => {
      const cur = await io.readDoc(FHHR.DOC_KEY);
      if (!cur || !cur.staff || !cur.staff.some(p => p.id === u.staffId)) { out = { status: 404, json: { ok: false, error: 'Not on the roster' } }; return; }
      const roster = Object.assign(FHHR.cleanRoster(Object.assign({}, cur, { fromScans: FHHR.addScan(cur.fromScans, u, Date.now()) })), { uploadedAt: cur.uploadedAt, changedAt: Date.now() });
      await io.writeDoc(FHHR.DOC_KEY, roster);
      const p = FHHR.applyScans(roster).staff.find(x => x.id === u.staffId);
      out = { status: 200, json: { ok: true, person: p } };
    });
    return out;
  }
  // Where people work (Motor City / Jaddaf), picked on the dashboard.
  if (body && body.setLocation) {
    let out = null;
    await io.withLock('hr_roster', async () => {
      const cur = await io.readDoc(FHHR.DOC_KEY);
      if (!cur || !cur.staff) { out = { status: 404, json: { ok: false, error: 'No roster uploaded yet' } }; return; }
      const err = FHHR.validateLocationUpdate(body.setLocation, cur);
      if (err) { out = { status: 400, json: { ok: false, error: err } }; return; }
      const roster = Object.assign(FHHR.cleanRoster(Object.assign({}, cur, { locations: FHHR.setLocations(cur.locations, body.setLocation) })), { uploadedAt: cur.uploadedAt, changedAt: Date.now() });
      await io.writeDoc(FHHR.DOC_KEY, roster);
      out = { status: 200, json: { ok: true, locations: roster.locations } };
    });
    return out;
  }
  // Role, station and paid corrections typed on the dashboard.
  if (body && body.edit) {
    let out = null;
    await io.withLock('hr_roster', async () => {
      const cur = await io.readDoc(FHHR.DOC_KEY);
      if (!cur || !cur.staff) { out = { status: 404, json: { ok: false, error: 'No roster uploaded yet' } }; return; }
      const err = FHHR.validateEdit(body.edit, cur);
      if (err) { out = { status: 400, json: { ok: false, error: err } }; return; }
      const sheetP = cur.staff.find(x => x.id === String(body.edit.staffId));
      const roster = Object.assign(FHHR.cleanRoster(Object.assign({}, cur, { edits: FHHR.addEdit(cur.edits, Object.assign({}, body.edit, { staffId: sheetP.id }), sheetP) })), { uploadedAt: cur.uploadedAt, changedAt: Date.now() });
      await io.writeDoc(FHHR.DOC_KEY, roster);
      await io.writeDoc(FHHR.PAYROLL_KEY, { months: FHHR.monthlyTotals(FHHR.applyEdits(roster)), updatedAt: Date.now(), fileName: roster.fileName });
      out = { status: 200, json: { ok: true, person: FHHR.applyLocations(FHHR.applyEdits(FHHR.applyScans(roster))).staff.find(x => x.id === sheetP.id) } };
    });
    return out;
  }
  // Remove team-sheet names that are not on payroll (or put them back).
  if (body && (Array.isArray(body.removeUnmatched) || Array.isArray(body.restoreUnmatched))) {
    const cur = await io.readDoc(FHHR.DOC_KEY);
    if (!cur || !cur.staff) return { status: 404, json: { ok: false, error: 'No roster uploaded yet' } };
    const names = new Set((body.removeUnmatched || body.restoreUnmatched).slice(0, 100).map(n => String(n).toLowerCase()));
    const from = body.removeUnmatched ? 'unmatched' : 'removedUnmatched', to = body.removeUnmatched ? 'removedUnmatched' : 'unmatched';
    const moving = (cur[from] || []).filter(u => names.has(String(u.name).toLowerCase()));
    if (!moving.length) return { status: 400, json: { ok: false, error: 'None of those names are on the list' } };
    const next = Object.assign({}, cur, { [from]: (cur[from] || []).filter(u => !names.has(String(u.name).toLowerCase())), [to]: (cur[to] || []).concat(moving) });
    const roster = Object.assign(FHHR.cleanRoster(next), { uploadedAt: cur.uploadedAt, changedAt: Date.now() });
    await io.writeDoc(FHHR.DOC_KEY, roster);
    return { status: 200, json: { ok: true, moved: moving.map(u => u.name), unmatched: roster.unmatched.length, removed: roster.removedUnmatched.length } };
  }
  const err = FHHR.validateRoster(body && body.roster);
  if (err) return { status: 400, json: { ok: false, error: err } };
  // Names HR removed earlier stay removed in the new upload.
  const prev = await io.readDoc(FHHR.DOC_KEY);
  const roster = Object.assign(FHHR.cleanRoster(Object.assign({}, body.roster, { removedUnmatched: (prev && prev.removedUnmatched) || [], fromScans: (prev && prev.fromScans) || {}, locations: (prev && prev.locations) || {}, edits: (prev && prev.edits) || {} })), { uploadedAt: Date.now() });
  await io.writeDoc(FHHR.DOC_KEY, roster);
  await io.writeDoc(FHHR.PAYROLL_KEY, { months: FHHR.monthlyTotals(FHHR.applyEdits(roster)), updatedAt: roster.uploadedAt, fileName: roster.fileName });
  return { status: 200, json: { ok: true, staff: roster.staff.length, months: roster.months, uploadedAt: roster.uploadedAt } };
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body);
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const store = require('./_lib/store');
  const io = Object.assign({ readDoc: k => store.readDoc(k, null), writeDoc: (k, d) => store.writeDoc(k, d), withLock: (n, fn) => store.withLock('hr_' + n, fn) }, HRDocs.blobFiles);
  try {
    let body = null;
    if (req.method === 'POST') {
      try { body = await readJsonBody(req); } catch (_) { res.status(400).json({ ok: false, error: 'Body is not valid JSON' }); return; }
    }
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || (req.socket && req.socket.remoteAddress) || '';
    const out = await handle({ method: req.method, headers: req.headers, body, query: req.query || {}, ip }, io);
    if (out.allow) res.setHeader('Allow', out.allow);
    if (out.file) {
      res.setHeader('Content-Type', out.file.mime);
      res.setHeader('Content-Disposition', `inline; filename="${out.file.name.replace(/"/g, '')}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; plugin-types application/pdf");
      res.status(200).end(out.file.buffer);
      return;
    }
    res.status(out.status).json(out.json);
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
};
module.exports.handle = handle;
