// Saves what the portal capture bookmarklet (public/portal-capture.js) read
// from a portal page: the JSON responses the page itself loaded. One latest
// capture per portal is kept in the document `portal_capture_<portal>.json`.
// Parsers for each portal come later; nothing here reads the figures.

const { readDoc, writeDoc } = require('./store.js');

const PORTALS = ['keeta', 'noon', 'careem'];
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_CAPTURES = 200;

// Bank accounts, IBANs and Emirates IDs must never be stored, even inside a response.
// Spaced and lowercase forms too ("ae07 0331 2345 …"), and digit groups.
const SECRET_SHAPES = [/\b\d{12,}\b/, /\b\d{4}(?:\s\d{4}){2,}\b/, /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]){11,30}\b/i, /\b784[-\s]?\d{4}[-\s]?\d{7}[-\s]?\d\b/];

function validateCapture(body) {
  if (!body || typeof body !== 'object') return 'Body must be an object';
  if (!PORTALS.includes(body.portal)) return 'portal must be ' + PORTALS.join(', ');
  if (!Array.isArray(body.captures) || body.captures.length === 0) return 'captures must be a non-empty list';
  if (body.captures.length > MAX_CAPTURES) return 'at most ' + MAX_CAPTURES + ' captures';
  const text = JSON.stringify(body);
  if (text.length > MAX_BYTES) return 'capture is over 2 MB';
  for (const c of body.captures) {
    if (!c || typeof c !== 'object') return 'each capture must be an object';
    if (typeof c.path !== 'string' || c.path[0] !== '/' || c.path.length > 300 || /[?#]|^\/\/|:\/\//.test(c.path)) {
      return 'path must be a site path without a query, e.g. /api/...';
    }
    if (c.method !== 'GET' && c.method !== 'POST') return 'method must be GET or POST';
    if (!Number.isInteger(c.status) || c.status < 100 || c.status > 599) return 'status must be an HTTP status';
    if (!c.body || typeof c.body !== 'object') return 'body must be JSON';
  }
  for (const shape of SECRET_SHAPES) {
    if (shape.test(text)) return 'capture holds an account, IBAN or ID number; refused, nothing stored';
  }
  return null;
}

// Storage-agnostic: `io` is { readDoc, writeDoc } (the Neon store by default).
async function saveCapture(body, now = Date.now(), io = { readDoc, writeDoc }) {
  const err = validateCapture(body);
  if (err) return { status: 400, json: { ok: false, error: err } };
  const captures = body.captures.map(c => ({ path: c.path, method: c.method, status: c.status, body: c.body }));
  await io.writeDoc('portal_capture_' + body.portal + '.json', { savedAt: now, portal: body.portal, captures });
  return { status: 200, json: { ok: true, portal: body.portal, saved: captures.length, paths: captures.map(c => c.path) } };
}

module.exports = { PORTALS, validateCapture, saveCapture };
