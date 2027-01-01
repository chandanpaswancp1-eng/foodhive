const { readBodyOr400 } = require('./_lib/body.js');
const { serverError, publicError } = require('./_lib/errors.js');
const { checkAccess } = require('./_lib/team-guard.js');
const { ipOf } = require('./_lib/team.js');
const { refuseMethod } = require('./_lib/method.js');
const A = require('./_lib/agent.js');

// POST /api/agent { messages }: one call to Claude for the dashboard assistant.
// The browser runs the tools Claude asks for and calls again with the results,
// so nothing here reads the dashboard's data. Rules in api/_lib/agent.js.
const windows = new Map();
let deps = {
  client: () => { const Anthropic = require('@anthropic-ai/sdk'); return new Anthropic(); },
  store: () => require('./_lib/store.js'),
};
const dubaiDay = () => new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10);

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const r = await checkAccess(req.headers, ipOf(req));
    if (r.refusal) { res.status(r.refusal.status).json(r.refusal.json); return; }
    if (refuseMethod(req, res, 'POST')) return;
    if (r.access.recovery) { res.status(403).json({ ok: false, error: 'The owner PIN is for recovery only: sign in as a superadmin' }); return; }
    if (!process.env.ANTHROPIC_API_KEY) { res.status(503).json({ ok: false, error: 'The assistant is not set up yet (ANTHROPIC_API_KEY is not set on the server).' }); return; }
    const body = await readBodyOr400(req, res);
    if (body === undefined) return;
    const bad = A.validate(body);
    if (bad) { res.status(400).json({ ok: false, error: bad }); return; }
    const who = String(r.access.id || r.access.name || 'owner');
    if (A.isQuestion(body)) {
      if (!A.allowWindow(windows, who)) { res.status(429).json({ ok: false, error: `Too many questions. At most ${A.WINDOW_MAX} in 10 minutes.` }); return; }
      const S = deps.store(), key = `agent_usage_${dubaiDay()}.json`;
      const ok = await S.withLock('agent_usage', async () => { const next = A.countDay(await S.readDoc(key), who); if (next) await S.writeDoc(key, next); return !!next; });
      if (!ok) { res.status(429).json({ ok: false, error: `Today's limit of ${A.DAY_MAX} questions is reached.` }); return; }
    }
    let msg;
    try { msg = await deps.client().beta.messages.create(A.request(r.access, body)); }
    catch (e) {
      console.error('[agent]', e && e.status, e && e.message);
      res.status(502).json({ ok: false, error: 'The AI service did not answer: ' + publicError(e) });
      return;
    }
    res.status(200).json({ ok: true, content: msg.content, stop_reason: msg.stop_reason });
  } catch (e) {
    res.status(500).json({ ok: false, error: serverError(e, 'agent') });
  }
}
module.exports = handler;
module.exports._setDeps = d => { deps = Object.assign({}, deps, d); windows.clear(); };
