// Brings the replica Neon project (REPLICA_DATABASE_URL) up to date with the
// main database: GrubCENTER and Atlas orders, line items, 86 events and their
// sync status documents (api/_lib/store.js catchUpReplica). Every write
// already copies itself; this fills any gap (first run, a copy that failed).
// Safe to call any time: it compares day hashes and copies only what differs,
// returns counts only, and runs at most once a minute per instance.
const { catchUpReplica, replicaDiff, replicaStatus } = require('./_lib/store');

let last = 0;
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  if (!process.env.REPLICA_DATABASE_URL) return res.status(200).json({ configured: false });
  try {
    if (Date.now() - last < 60 * 1000) return res.status(200).json({ throttled: true, status: replicaStatus(), diff: await replicaDiff() });
    last = Date.now();
    const out = await catchUpReplica({ budgetMs: 40000 });
    res.status(200).json({ ...out, status: replicaStatus() });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e && e.message || e).split('\n').pop().slice(0, 200) });
  }
};
