// Read-only check of a deployed dashboard, from outside, with no credentials.
// Usage: node scripts/audit-security.js [--base https://foodhive-ops-dashboard.vercel.app]
// Exit code 1 when a check fails. Not part of npm test (it needs the network).
const base = (() => { const i = process.argv.indexOf('--base'); return i > 0 ? process.argv[i + 1] : 'https://foodhive-ops-dashboard.vercel.app'; })();

// Data endpoints that must refuse a request with no sign-in.
// Need a sign-in. The order, availability, live and status reads are open on purpose.
const PROTECTED = ['/api/sources'];
// Open on purpose (Sales and Operations pages): each must answer without a sign-in.
const OPEN = ['/api/orders', '/api/order-items', '/api/availability', '/api/live', '/api/status', '/api/refresh'];

let failed = 0;
const check = (ok, name, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ' — ' + detail}`);
};

(async () => {
  const home = await fetch(base + '/');
  const hsts = home.headers.get('strict-transport-security') || '';
  const maxAge = Number((hsts.match(/max-age=(\d+)/) || [])[1] || 0);
  check(maxAge >= 31536000, 'HSTS keeps browsers on HTTPS for a year', 'max-age ' + maxAge);
  check(home.headers.get('x-content-type-options') === 'nosniff', 'X-Content-Type-Options is nosniff');
  check(/SAMEORIGIN|DENY/i.test(home.headers.get('x-frame-options') || ''), 'X-Frame-Options blocks other sites framing the page');
  // Enforced or report-only: the report-only one still shows the policy text.
  const csp = home.headers.get('content-security-policy') || home.headers.get('content-security-policy-report-only') || '';
  check(!!csp, 'a content security policy is sent (enforced or report-only)');
  check(/frame-ancestors/.test(csp), 'the policy restricts framing');

  for (const p of PROTECTED) {
    const r = await fetch(base + p);
    check(r.status === 401, `${p} refuses an anonymous read`, 'got HTTP ' + r.status);
  }

  for (const p of OPEN) {
    const r = await fetch(base + p);
    check(r.status === 200, `${p} answers without a sign-in (Sales and Operations pages)`, 'got HTTP ' + r.status);
  }

  const st = await fetch(base + '/api/status');
  const stJson = await st.json().catch(() => ({}));
  check(!('user' in stJson) && !('partnerId' in stJson) && !('claims' in stJson), '/api/status reveals no account details', 'status shows account fields');

  const cors = await fetch(base + '/api/orders');
  check(cors.headers.get('access-control-allow-origin') !== '*', 'data endpoints send no open cross-origin header', 'Access-Control-Allow-Origin: *');

  console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
  process.exitCode = failed ? 1 : 0;
})().catch(e => { console.error('could not reach ' + base + ': ' + e.message); process.exitCode = 2; });
