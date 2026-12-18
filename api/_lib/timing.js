// Logs any step that takes longer than SLOW_MS, with its name, so a timeout in
// the logs says which read was slow. Adds no delay: the value is returned as is.
const SLOW_MS = 5000;
function timed(label, p) {
  const t0 = Date.now();
  return Promise.resolve(p).then(v => {
    const ms = Date.now() - t0;
    if (ms >= SLOW_MS) console.warn(`[slow] ${label} took ${ms} ms`);
    return v;
  }, e => {
    const ms = Date.now() - t0;
    if (ms >= SLOW_MS) console.warn(`[slow] ${label} failed after ${ms} ms: ${e && e.message}`);
    throw e;
  });
}
module.exports = { timed, SLOW_MS };
