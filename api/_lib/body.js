// Reads a JSON request body. Vercel parses bodies it can; otherwise the stream
// is read here, capped at 4 MB (under the platform's own 4.5 MB limit), so a
// huge body cannot tie up a function. Over the cap throws with status 413.
const MAX_BYTES = 4 * 1024 * 1024;
async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BYTES) { const e = new Error('Request body is too large (over 4 MB)'); e.status = 413; throw e; }
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}
module.exports = { readJsonBody, MAX_BYTES };
