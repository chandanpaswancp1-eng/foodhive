#!/usr/bin/env node
/*
 * One-time setup: prints the GMAIL_REFRESH_TOKEN for the read-only Gmail scope.
 *
 *   node scripts/gmail-auth.js
 *
 * Needs GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET (in .env or the environment) from a Google
 * OAuth client of type "Web application" with http://localhost:53682/callback listed as an
 * authorised redirect URI. Open the printed link, sign in as growth@foodhive.ae and allow
 * read-only access. Your password is typed only into Google's own page; this script never
 * sees it. The token is printed once: copy it into .env and Vercel (GMAIL_REFRESH_TOKEN).
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

for (const f of ['.env', '.env.local']) {
  const p = path.join(__dirname, '..', f);
  if (!fs.existsSync(p)) continue;
  for (const l of fs.readFileSync(p, 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(l.trim());
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const PORT = 53682;
const REDIRECT = `http://localhost:${PORT}/callback`;
const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const id = process.env.GMAIL_CLIENT_ID, secret = process.env.GMAIL_CLIENT_SECRET;
if (!id || !secret) { console.error('Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET first (in .env).'); process.exit(1); }

const state = crypto.randomBytes(16).toString('hex');
const url = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
  client_id: id, redirect_uri: REDIRECT, response_type: 'code', scope: SCOPE,
  access_type: 'offline', prompt: 'consent', state
});

const page = (msg) => `<!doctype html><meta charset="utf-8"><title>Gmail sign-in</title><body style="font-family:sans-serif;padding:24px">${msg}</body>`;

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, REDIRECT);
  if (u.pathname !== '/callback') { res.writeHead(404); res.end(); return; }
  const finish = (code, msg) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(page(msg)); };
  if (u.searchParams.get('state') !== state) { finish(400, 'State did not match. Run the script again.'); return; }
  if (u.searchParams.get('error')) { finish(400, 'Access was not granted.'); console.error('Access was not granted.'); server.close(); process.exitCode = 1; return; }
  const code = u.searchParams.get('code');
  try {
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: id, client_secret: secret, redirect_uri: REDIRECT, grant_type: 'authorization_code' })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.refresh_token) {
      finish(400, 'Google did not return a refresh token. Remove the app from your Google account permissions and run the script again.');
      console.error('No refresh token returned (' + (j.error || r.status) + '). Remove the app under myaccount.google.com/permissions and try again.');
      process.exitCode = 1;
    } else {
      finish(200, 'Done. You can close this tab and return to the terminal.');
      console.log('\nGMAIL_REFRESH_TOKEN=' + j.refresh_token + '\n\nAdd it to .env and to Vercel (Production). Keep it private.');
    }
  } catch (e) {
    finish(500, 'Could not reach Google.');
    console.error('Could not reach Google: ' + e.message);
    process.exitCode = 1;
  }
  server.close();
});

server.listen(PORT, () => {
  console.log('Open this link, sign in as growth@foodhive.ae and allow read-only access:\n\n' + url + '\n\nWaiting for Google...');
});
