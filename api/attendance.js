const { handleAttendance, readJsonBody } = require('./_lib/attendance');
const { ipOf } = require('./_lib/pin.js');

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
    const ip = ipOf(req);
    const out = await handleAttendance({ method: req.method, headers: req.headers, body, ip }, io);
    if (out.allow) res.setHeader('Allow', out.allow);
    res.status(out.status).json(out.json);
  } catch (e) {
    // Anyone can call this page's API, so the reply never carries the error text.
    console.error('attendance:', e);
    res.status(500).json({ ok: false, error: 'Attendance could not be read or saved. Try again.' });
  }
};
