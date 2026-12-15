const { readOpsManager, writeOpsManager, withLock } = require('./_lib/store');
const FHOpsManager = require('../public/ops-manager.js');

// AI Operations Manager (#opsmanager): GET returns the settings, the
// decisions and the log; POST applies one change (settings or one decision).
// The proposals themselves are built in the browser from dashboard figures
// (public/ops-manager.js). Behind the dashboard PIN.

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body);
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

// Storage-agnostic (io = { read, write, withLock }) so server.js can reuse it
// with its own files. Returns { status, json }.
async function apply(method, body, io) {
  if (method === 'GET') return { status: 200, json: (await io.read()) || FHOpsManager.empty() };
  if (method !== 'POST') return { status: 405, json: { ok: false, error: 'Method not allowed' } };
  const err = FHOpsManager.validate(body);
  if (err) return { status: 400, json: { ok: false, error: err } };
  // One read-merge-write under a lock: two saves at once would drop one.
  const doc = await io.withLock('ops_manager', async () => {
    const next = FHOpsManager.merge(await io.read(), body);
    await io.write(next);
    return next;
  });
  return { status: 200, json: { ok: true, doc } };
}

const vercelIo = { read: readOpsManager, write: writeOpsManager, withLock };

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  if (!require('./_lib/pin').guard(req, res)) return;
  try {
    let body = {};
    if (req.method === 'POST') {
      try { body = await readJsonBody(req); } catch (_) {
        res.status(400).json({ ok: false, error: 'Body is not valid JSON' });
        return;
      }
    }
    const r = await apply(req.method, body, vercelIo);
    if (r.status === 405) res.setHeader('Allow', 'GET, POST');
    res.status(r.status).json(r.json);
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
};
module.exports.apply = apply;
