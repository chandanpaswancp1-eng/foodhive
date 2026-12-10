const { handleAttendance, readJsonBody } = require('./_lib/attendance');

// Attendance & Salary page (#hrattend): open without the HR PIN on purpose
// (the user asked, 5 Dec 2026). Only names, teams, joining dates and the day
// codes go out; see api/_lib/attendance.js.
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const store = require('./_lib/store');
  const io = { readDoc: k => store.readDoc(k, null), writeDoc: (k, d) => store.writeDoc(k, d), withLock: (n, fn) => store.withLock('hr_' + n, fn) };
  try {
    let body = null;
    if (req.method === 'POST') {
      try { body = await readJsonBody(req); } catch (_) { res.status(400).json({ ok: false, error: 'Body is not valid JSON' }); return; }
    }
    const ip = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || (req.socket && req.socket.remoteAddress) || '';
    const out = await handleAttendance({ method: req.method, headers: req.headers, body, ip }, io);
    if (out.allow) res.setHeader('Allow', out.allow);
    res.status(out.status).json(out.json);
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
};
