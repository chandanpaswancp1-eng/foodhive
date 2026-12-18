const crypto = require('crypto');
const FHHR = require('../../public/hr.js');
const { checkAccess } = require('./team-guard.js');

// Attendance (Attendance & Salary page, #hrattend). The ONE HR route without
// the HR PIN: the dashboard is public, so it returns only what marking days
// needs (FHHR.publicStaff: id, names, team, location, joining date) and never pay, role,
// nationality, documents, scans or photos.
//   GET                       -> { staff, months, log }
//   POST { month, staffId, set: { date: code|null }, note? }
//   POST { undo: logId }      -> puts back the codes that change replaced
// Absences: one document per month (hr_absence_YYYY-MM.json, listed in
// hr_absence_months.json). Every change is logged (hr_absence_log.json, last
// 1,000) with the time, the days' codes before and after, and a device label
// (browser name + a short hash of address and browser; neither is stored).
// Writes are limited per address. api/hr.js (with the PIN) uses the same code.
const LOG_KEY = 'hr_absence_log.json';
const LOG_MAX = 1000, LOG_SHOW = 50;
const RATE_N = 120, RATE_MS = 10 * 60 * 1000;
const writes = new Map(); // ip -> [times]

const dubaiToday = () => new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10);
const device = (ip, ua) => `${FHHR.deviceLabel(ua)} · ${crypto.createHash('sha256').update(`${ip}|${ua}`).digest('hex').slice(0, 6)}`;
function limited(ip) {
  const now = Date.now();
  const t = (writes.get(ip) || []).filter(x => now - x < RATE_MS);
  if (t.length >= RATE_N) { writes.set(ip, t); return true; }
  t.push(now); writes.set(ip, t);
  if (writes.size > 5000) writes.clear();
  return false;
}

async function readMonths(io) {
  const ix = (await io.readDoc(FHHR.ABSENCE_INDEX)) || { months: [] };
  const months = {};
  for (const m of (ix.months || []).slice(-36)) { const d = await io.readDoc(FHHR.absenceKey(m)); if (d) months[m] = d; }
  return months;
}

// One person's changes for one month, logged. `prevCheck` (undo) refuses when
// a day no longer holds the code the logged change left.
async function save(io, { p, u, dev, undoOf, prevCheck }) {
  let saved = null, conflict = null;
  await io.withLock('hr_absence', async () => {
    const key = FHHR.absenceKey(u.month);
    const cur = await io.readDoc(key);
    const before = (cur && cur.days && cur.days[p.id]) || {};
    if (prevCheck) {
      const moved = Object.keys(prevCheck).filter(d => (before[d] || null) !== prevCheck[d]);
      if (moved.length) { conflict = moved; return; }
    }
    const next = Object.assign(FHHR.applyAbsence(cur, p.id, u), { updatedAt: Date.now() });
    await io.writeDoc(key, next);
    const ix = (await io.readDoc(FHHR.ABSENCE_INDEX)) || { months: [] };
    if (!(ix.months || []).includes(u.month)) await io.writeDoc(FHHR.ABSENCE_INDEX, { months: (ix.months || []).concat(u.month).sort(), updatedAt: Date.now() });
    const changes = Object.keys(u.set || {}).sort().map(d => ({ date: d, from: before[d] || null, to: u.set[d] || null })).filter(c => c.from !== c.to);
    const prevNote = (cur && cur.notes && cur.notes[p.id]) || '';
    const noteChanged = u.note && prevNote !== (u.note.text || '').trim();
    if (changes.length || noteChanged) {
      const log = (await io.readDoc(LOG_KEY)) || { entries: [] };
      const entry = { id: crypto.randomBytes(6).toString('hex'), at: Date.now(), staffId: p.id, month: u.month, changes, device: dev };
      // Note text is kept so an overwrite can be recovered; the open GET strips it.
      if (noteChanged) Object.assign(entry, { note: true, noteBefore: prevNote, noteAfter: (u.note.text || '').trim() });
      if (undoOf) entry.undoOf = undoOf;
      await io.writeDoc(LOG_KEY, { entries: (log.entries || []).concat(entry).slice(-LOG_MAX), updatedAt: Date.now() });
      saved = { entry };
    }
    saved = Object.assign({ month: u.month, days: next.days[p.id] || {}, note: next.notes[p.id] || '', updatedAt: next.updatedAt }, saved || {});
  });
  return { saved, conflict };
}

async function handleAttendance({ method, body, ip = '', headers = {} }, io) {
  const roster = await io.readDoc(FHHR.DOC_KEY);
  const staff = ((roster && FHHR.applyLocations(roster)) || {}).staff || [];
  if (method === 'GET') {
    const log = (await io.readDoc(LOG_KEY)) || { entries: [] };
    // HR's notes and note text are shown only to someone with the PIN or a team token.
    const { access } = await checkAccess(headers, ip, undefined);
    const months = await readMonths(io);
    if (!access) for (const m of Object.keys(months)) months[m] = Object.assign({}, months[m], { notes: {} });
    const entries = (log.entries || []).slice(-LOG_SHOW).reverse().map(e => { if (access) return e; const { noteBefore, noteAfter, ...rest } = e; return rest; });
    return { status: 200, json: { ok: true, staff: staff.map(FHHR.publicStaff), months, log: entries } };
  }
  if (method !== 'POST') return { status: 405, allow: 'GET, POST', json: { ok: false, error: 'Method not allowed' } };
  if (!body || typeof body !== 'object') return { status: 400, json: { ok: false, error: 'Expected the changes' } };
  if (limited(ip)) return { status: 429, json: { ok: false, error: 'Too many changes from this device. Try again in a few minutes.' } };
  const dev = device(ip, String(headers['user-agent'] || ''));

  if (body.undo) {
    const log = (await io.readDoc(LOG_KEY)) || { entries: [] };
    const e = (log.entries || []).find(x => x.id === String(body.undo));
    if (!e) return { status: 404, json: { ok: false, error: 'That change is no longer in the log' } };
    if (!e.changes.length) return { status: 400, json: { ok: false, error: 'Nothing to undo (a note change)' } };
    if (e.month < dubaiToday().slice(0, 7)) return { status: 400, json: { ok: false, error: 'Past months are closed' } };
    const p = staff.find(x => x.id === e.staffId);
    if (!p) return { status: 400, json: { ok: false, error: 'Not on the roster any more' } };
    const set = {}, prevCheck = {};
    e.changes.forEach(c => { set[c.date] = c.from; prevCheck[c.date] = c.to; });
    const { saved, conflict } = await save(io, { p, u: { month: e.month, set }, dev, undoOf: e.id, prevCheck });
    if (conflict) return { status: 409, json: { ok: false, error: `Changed again since (${conflict.join(', ')}): undo that first, or set the day by hand.` } };
    return { status: 200, json: Object.assign({ ok: true, staffId: p.id }, saved) };
  }

  const u = body.absence || body;
  const p = staff.find(x => x.id === String(u.staffId || ''));
  const err = FHHR.validateAbsenceUpdate(u, p, dubaiToday());
  if (err) return { status: 400, json: { ok: false, error: err } };
  const { saved } = await save(io, { p, u, dev });
  return { status: 200, json: Object.assign({ ok: true, staffId: p.id }, saved) };
}

// Vercel function body (api/attendance.js).
async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

module.exports = { handleAttendance, readMonths, readJsonBody, LOG_KEY, _writes: writes };
