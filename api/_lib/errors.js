// Server failures that reach the browser: the detail goes to the server log,
// the caller gets a plain message (no database or stack text).
function serverError(e, where = 'api') {
  console.error(`[${where}]`, (e && (e.stack || e.message)) || e);
  return 'The server could not finish this. Try again; the details are in the server log.';
}
// Error text from an outside service, cleaned before it reaches the browser:
// no URLs, host names or long ids (the GrubCENTER partner id, the Neon host).
function publicError(e, max = 160) {
  return String((e && e.message) || e || 'failed')
    .replace(/https?:\/\/\S+/g, '[link]')
    .replace(/\b[\w-]+(\.[\w-]+)+\.(com|net|io|tech|ae|app|dev)\b(:\d+)?/gi, '[host]')
    .replace(/\b[0-9a-f]{16,}\b|\b\d{9,}\b/gi, '[id]')
    .slice(0, max);
}
module.exports = { serverError, publicError };
