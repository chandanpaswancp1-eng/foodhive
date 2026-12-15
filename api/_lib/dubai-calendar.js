// Dubai calendar helpers shared by the local server (server.js), the sync
// code (grubcenter.js) and the Zoho sync (zoho.js). One copy, so the day rules
// cannot drift apart. Dubai is UTC+4 all year (no daylight saving).
const DUBAI_OFFSET_MS = 4 * 3600 * 1000;
const pad2 = n => String(n).padStart(2, '0');

function dayChunks(from, to) {
  const days = [];
  for (let d = new Date(from + 'T00:00:00Z'); d <= new Date(to + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) {
    days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

function dubaiDateKey(ms) {
  const d = new Date(ms + DUBAI_OFFSET_MS);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function monthRange(offsetMonths) {
  const now = new Date(Date.now() + DUBAI_OFFSET_MS);
  const y = now.getUTCFullYear(), m = now.getUTCMonth() + offsetMonths;
  const start = new Date(Date.UTC(y, m, 1));
  const end = new Date(Date.UTC(y, m + 1, 0));
  const iso = d => d.toISOString().slice(0, 10);
  // Current month only: cap `to` at today, not the calendar month-end. The
  // frontend's GrubCENTER current-month revenue figure
  // (grubCenterMonthFigures()) is always month-to-date (no future orders
  // can exist), so the Zoho expense window fetched here must share that
  // same anchor -- otherwise Net Profit/True Net Profit blend a
  // month-to-date revenue figure against a full-month expense figure (e.g.
  // a pre-dated recurring bill later in the month would count as an
  // expense before its matching revenue days have actually happened).
  // Closed/past months keep the full calendar month-end, since 'today'
  // doesn't apply to them.
  const to = offsetMonths === 0 ? iso(now) : iso(end);
  return {
    from: iso(start), to,
    key: `${start.getUTCFullYear()}-${pad2(start.getUTCMonth() + 1)}`,
    label: start.toLocaleString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' })
  };
}

module.exports = { DUBAI_OFFSET_MS, pad2, dayChunks, dubaiDateKey, monthRange };
