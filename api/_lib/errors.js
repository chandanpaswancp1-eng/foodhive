// Server failures that reach the browser: the detail goes to the server log,
// the caller gets a plain message (no database or stack text).
function serverError(e, where = 'api') {
  console.error(`[${where}]`, (e && (e.stack || e.message)) || e);
  return 'The server could not finish this. Try again; the details are in the server log.';
}
module.exports = { serverError };
