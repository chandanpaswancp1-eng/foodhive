const { readJsonBody } = require('./_lib/body.js');
const { serverError } = require('./_lib/errors.js');
const FHHR = require('../public/hr.js');
const HRDocs = require('./_lib/hr-docs');
const KitchenDocs = require('./_lib/kitchen-docs');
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
const { checkAccess } = require('./_lib/team-guard.js');
const { ENDPOINT_PAGES } = require('./_lib/team.js');
const { ipOf } = require('./_lib/pin.js');

// Who is calling, from the team document in the same store (tests pass an in-memory io).
// Pay and what the sheet said before an edit (p.sheet holds the sheet's pay).
const PAY_KEYS = ['basic', 'housing', 'travel', 'other', 'total', 'paid', 'sheet', 'edited'];

async function callerOf(headers, ip, need, env, io, action = 'view') {
  const team = headers && headers['x-team-token'] ? (await io.readDoc('team.json')) || undefined : undefined;
  return checkAccess(headers, ip, need, env, team, action);
}

// HR changes are written to hr_log.json: who, when, what. Pay values are not
// stored, only the person's id and the fields changed.
const LOG_MAX_HR = 500;
const isAbsence = body => !!(body && (body.absence || body.absenceUndo));
async function logChange(io, who, what, detail) {
  const write = async () => {
    const log = (await io.readDoc('hr_log.json')) || [];
    log.push({ at: Date.now(), who: String(who || '').slice(0, 60), what, ...detail });
    await io.writeDoc('hr_log.json', log.slice(-LOG_MAX_HR));
  };
  return io.withLock ? io.withLock('log', write) : write();
}

// Roster writes are serialised with the other roster changes (lock hr_roster).
const withRosterLock = (io, fn) => (io.withLock ? io.withLock('hr_roster', fn) : fn());

async function handle(args, io, env = process.env) {
  const out = await route(args, io, env);
  const { method, headers = {}, body, query = {}, ip = '' } = args;
  const changed = out.status === 200 && method === 'POST' && body && !isAbsence(body);
  if (changed) {
    const who = (await callerOf(headers, ip, undefined, env, io)).access;
    const what = body.docs ? 'documents ' + body.docs : body.kdocs ? 'kitchen documents ' + body.kdocs : body.edit ? 'pay or role edit' : body.setLocation ? 'location' : body.scanUpdate ? 'scan update' : body.roster ? 'roster upload' : 'roster change';
    const staffId = (body.edit && body.edit.staffId) || (body.setLocation && body.setLocation.staffIds && body.setLocation.staffIds[0]) || (body.scanUpdate && body.scanUpdate.staffId) || undefined;
    await logChange(io, who && who.name, what, staffId ? { staffId } : {});
  }
  return out;
}

async function route({ method, headers = {}, body, query = {}, ip = '' }, io, env = process.env) {
  // The unlock check (?ping=1) only proves a sign-in: any role, or the owner PIN.
  const pinging = method === 'GET' && query.ping;
  const docs = (method === 'GET' && query.docs) || (method === 'POST' && body && body.docs);
  const kdocs = (method === 'GET' && query.kdocs) || (method === 'POST' && body && body.kdocs);
  // Kitchen Compliance documents: their own page, view to read, edit to change,
  // checked before (and instead of) the HR pages, so that page opens nothing else.
  if (kdocs && !pinging) {
    const d = await callerOf(headers, ip, ['kitchendocs'], env, io, method === 'POST' ? 'edit' : 'view');
    return d.refusal || KitchenDocs.handleKitchenDocs({ method, query, body }, io);
  }
  const no = (await callerOf(headers, ip, pinging ? undefined : ENDPOINT_PAGES.hr, env, io)).refusal;
  if (no) return no;
  if (pinging) return { status: 200, json: { ok: true } };
  // Each action needs its own page: documents need Staff Documents, changes need
  // Staff & Payroll, so a role with only the deck cannot read scans or edit pay.
  if (docs) { const d = await callerOf(headers, ip, ['hrdocs'], env, io, method === 'POST' ? 'edit' : 'view'); if (d.refusal) return d.refusal; }
  else if (method === 'POST' && !isAbsence(body)) { const d = await callerOf(headers, ip, ['hr'], env, io, 'edit'); if (d.refusal) return d.refusal; }
  if (docs) return HRDocs.handleDocs({ method, query, body }, io);
  // Attendance: the same code as the open /api/attendance (api/_lib/attendance.js).
  if (method === 'GET' && query.absence) { const d = await callerOf(headers, ip, ['hrattend'], env, io, 'view'); if (d.refusal) return d.refusal; }
  if (method === 'GET' && query.absence) return { status: 200, json: { ok: true, months: await Attendance.readMonths(io) } };
  if (method === 'POST' && body && (body.absence || body.absenceUndo)) return Attendance.handleAttendance({ method, body: body.absenceUndo ? { undo: body.absenceUndo } : body, ip, headers, env }, io);
  if (method === 'GET') {
    const roster = FHHR.applyLocations(FHHR.applyEdits(FHHR.applyScans(await io.readDoc(FHHR.DOC_KEY))));
    // Pay is for Staff & Payroll and the HR deck; Food Safety and Staff Documents need names only.
    if (!roster || !(await callerOf(headers, ip, ['hr', 'hrdeck'], env, io)).refusal) return { status: 200, json: { ok: true, roster } };
    const docsPage = !(await callerOf(headers, ip, ['hrdocs'], env, io)).refusal;
    const noPay = p => Object.fromEntries(Object.entries(p).filter(([k]) => !PAY_KEYS.includes(k)));
    const staff = (roster.staff || []).map(docsPage ? noPay : FHHR.publicStaff);
    return { status: 200, json: { ok: true, roster: { version: roster.version, months: roster.months, staff, locations: roster.locations } } };
  }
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
    return withRosterLock(io, async () => {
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
    });
  }
  const err = FHHR.validateRoster(body && body.roster);
  if (err) return { status: 400, json: { ok: false, error: err } };
  return withRosterLock(io, async () => {
  // Names HR removed earlier stay removed in the new upload.
  const prev = await io.readDoc(FHHR.DOC_KEY);
  const roster = Object.assign(FHHR.cleanRoster(Object.assign({}, body.roster, { removedUnmatched: (prev && prev.removedUnmatched) || [], fromScans: (prev && prev.fromScans) || {}, locations: (prev && prev.locations) || {}, edits: (prev && prev.edits) || {} })), { uploadedAt: Date.now() });
  await io.writeDoc(FHHR.DOC_KEY, roster);
  await io.writeDoc(FHHR.PAYROLL_KEY, { months: FHHR.monthlyTotals(FHHR.applyEdits(roster)), updatedAt: roster.uploadedAt, fileName: roster.fileName });
  return { status: 200, json: { ok: true, staff: roster.staff.length, months: roster.months, uploadedAt: roster.uploadedAt } };
  });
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
    const ip = ipOf(req);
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
    res.status(500).json({ ok: false, error: serverError(e, 'hr') });
  }
};
module.exports.handle = handle;
