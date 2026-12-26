#!/usr/bin/env node
// New Zoho Books refresh token with every scope the dashboard reads.
//
// 1. api-console.zoho.com → Self Client → Generate Code, scope = ZOHO_SCOPES
//    below, 10 minutes, Create, then Copy the code.
// 2. node --env-file=.env --env-file=.env.local scripts/zoho-auth.js [--vercel]
//
// Reads the grant code from the clipboard (pbpaste), swaps it for a refresh
// token, checks each scope against Zoho, then writes ZOHO_REFRESH_TOKEN into
// .env (and Vercel production with --vercel). The token is never printed.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ZOHO_SCOPES = 'ZohoBooks.bills.READ,ZohoBooks.invoices.READ,ZohoBooks.reports.READ,ZohoBooks.banking.READ,ZohoBooks.purchaseorders.READ,ZohoBooks.debitnotes.READ';
const E = process.env;
const accounts = E.ZOHO_ACCOUNTS_DOMAIN || 'https://accounts.zoho.com';
const api = E.ZOHO_API_DOMAIN || 'https://www.zohoapis.com';

function die(msg) { console.error('Not saved: ' + msg); process.exit(1); }

(async () => {
  if (require.main !== module) return;
  // The clipboard holds the grant code, or JSON { id, secret, code } for a new Self Client.
  const clip = execFileSync('pbpaste').toString().trim();
  let code = clip, clientId = E.ZOHO_CLIENT_ID, clientSecret = E.ZOHO_CLIENT_SECRET, newClient = false;
  if (clip.startsWith('{')) {
    let c; try { c = JSON.parse(clip); } catch (_) { die('the clipboard JSON could not be read'); }
    if (!/^1000\.[A-Z0-9]{20,}$/.test(c.id || '') || !/^[0-9a-f]{30,}$/.test(c.secret || '')) die('the clipboard JSON has no valid client id and secret');
    code = String(c.code || '').trim(); clientId = c.id; clientSecret = c.secret; newClient = true;
  }
  if (!clientId || !clientSecret || !E.ZOHO_ORG_ID) die('ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET and ZOHO_ORG_ID must be in .env');
  if (!/^1000\.[0-9a-f]{20,}\.[0-9a-f]{20,}$/.test(code)) die('the clipboard does not hold a Zoho grant code. Generate one (scope below), press Copy, and run this again.\nScope: ' + ZOHO_SCOPES);

  const r = await fetch(`${accounts}/oauth/v2/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, client_secret: clientSecret, code })
  });
  const j = await r.json().catch(() => ({}));
  if (!j.refresh_token) die(`Zoho did not return a refresh token (${j.error || 'HTTP ' + r.status}). A code lasts the minutes you chose and works once: generate a new one.`);

  // Check every endpoint family with the new access token before saving.
  const checks = { bills: '/bills', invoices: '/invoices', banking: '/bankaccounts', purchaseorders: '/purchaseorders', vendorcredits: '/vendorcredits', reports: '/reports/aragingsummary' };
  const missing = [];
  for (const [name, p] of Object.entries(checks)) {
    const c = await fetch(`${api}/books/v3${p}?organization_id=${E.ZOHO_ORG_ID}&per_page=1`, { headers: { Authorization: 'Zoho-oauthtoken ' + j.access_token } });
    const ok = c.ok;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
    if (!ok) missing.push(name);
  }
  if (missing.length) die(`the code was made without ${missing.join(', ')}. Generate it again with this scope:\n${ZOHO_SCOPES}`);

  const envFile = path.join(__dirname, '..', '.env');
  const lines = fs.readFileSync(envFile, 'utf8').split('\n');
  const save = { ZOHO_REFRESH_TOKEN: j.refresh_token, ...(newClient ? { ZOHO_CLIENT_ID: clientId, ZOHO_CLIENT_SECRET: clientSecret } : {}) };
  for (const [k, v] of Object.entries(save)) {
    const i = lines.findIndex(l => l.startsWith(k + '='));
    if (i >= 0) lines[i] = `${k}=${v}`; else lines.push(`${k}=${v}`);
  }
  fs.writeFileSync(envFile, lines.join('\n'));
  console.log('Saved in .env: ' + Object.keys(save).join(', '));

  if (process.argv.includes('--vercel')) {
    for (const [k, v] of Object.entries(save)) {
      try { execFileSync('vercel', ['env', 'rm', k, 'production', '--yes'], { stdio: 'ignore' }); } catch (_) { /* not there yet */ }
      execFileSync('vercel', ['env', 'add', k, 'production'], { input: v, stdio: ['pipe', 'ignore', 'inherit'] });
    }
    console.log('Saved in Vercel production: ' + Object.keys(save).join(', ') + '. Redeploy for it to take effect.');
  }
})().catch(e => die(e.message));

module.exports = { ZOHO_SCOPES };
