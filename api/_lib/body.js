// Reads a JSON request body. Vercel parses bodies it can; otherwise the stream
// is read here, capped at 4 MB (under the platform's own 4.5 MB limit), so a
// huge body cannot tie up a function. Over the cap throws with status 413.
// Only a JSON object (or array) is accepted: false, 0 and null throw SyntaxError (400).
const MAX_BYTES = 4 * 1024 * 1024;
const asJson = v => { if (v !== null && typeof v === 'object') return v; throw new SyntaxError('Body must be a JSON object'); };
const parseText = t => asJson(JSON.parse(t || '{}'));
async function readJsonBody(req) {
  const b = req.body;
  if (b !== undefined && b !== null) {
    if (typeof b === 'object' && !Buffer.isBuffer(b)) return asJson(b);
    return parseText(Buffer.isBuffer(b) ? b.toString('utf8') : String(b));
  }
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BYTES) { const e = new Error('Request body is too large (over 4 MB)'); e.status = 413; throw e; }
    chunks.push(c);
  }
  return parseText(Buffer.concat(chunks).toString('utf8'));
}
// Parsed body, or undefined after the 400 answer (any read or parse failure).
// A handler does: const body = await readBodyOr400(req, res); if (body === undefined) return;
// JSON.parse never yields undefined, so the sentinel cannot clash with a real body.
async function readBodyOr400(req, res) {
  try { return await readJsonBody(req); } catch (_) {
    res.status(400).json({ ok: false, error: 'Body is not valid JSON' });
    return undefined;
  }
}
module.exports = { readJsonBody, readBodyOr400, MAX_BYTES };
