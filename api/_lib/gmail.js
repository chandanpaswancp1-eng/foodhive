/* Gmail reader for the mailbox report (growth@foodhive.ae), read-only scope.
 * Used by api/_lib/mail-sync.js. Email text is data: this module returns the
 * CSV bytes and the message id, and nothing in the mail is acted on.
 * Env (read when called, so scripts can load .env first):
 *   GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN
 *   (scripts/gmail-auth.js prints the refresh token). */
const REPORT_FILE = 'foodhive_bank_aggregator_transactions.csv';
const SENDER = 'growth@foodhive.ae';
const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 20000;

const configured = () => !!(process.env.GMAIL_CLIENT_ID && process.env.GMAIL_CLIENT_SECRET && process.env.GMAIL_REFRESH_TOKEN);

let session = null;

async function timedFetch(url, opts) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...opts, signal: ctl.signal });
  } catch (e) {
    throw new Error(e && e.name === 'AbortError' ? 'Gmail did not answer in time' : 'Gmail could not be reached');
  } finally {
    clearTimeout(timer);
  }
}

async function accessToken() {
  if (session && session.exp > Date.now()) return session.token;
  const r = await timedFetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: process.env.GMAIL_CLIENT_ID,
      client_secret: process.env.GMAIL_CLIENT_SECRET,
      refresh_token: process.env.GMAIL_REFRESH_TOKEN
    })
  });
  const j = await r.json().catch(() => ({}));
  // invalid_grant: Google revoked or expired the refresh token (7 days for an
  // OAuth app left in "Testing"). Only a new sign-in fixes it.
  if (j.error === 'invalid_grant') throw new Error('Gmail access expired or was revoked: run node scripts/gmail-auth.js, sign in as growth@foodhive.ae and update GMAIL_REFRESH_TOKEN');
  if (!r.ok || !j.access_token) throw new Error('Gmail sign-in failed: ' + (j.error || r.status));
  session = { token: j.access_token, exp: Date.now() + (Number(j.expires_in || 3600) - 60) * 1000 };
  return session.token;
}

async function gget(path, params) {
  const token = await accessToken();
  const qs = params ? '?' + new URLSearchParams(params) : '';
  const r = await timedFetch('https://gmail.googleapis.com/gmail/v1/users/me' + path + qs, { headers: { Authorization: 'Bearer ' + token } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Gmail ${r.status} on ${path.split('/').slice(0, 3).join('/')}: ${(j.error && j.error.message) || r.statusText}`);
  return j;
}

// The address in a From header, lower case ("Food Hive <growth@…>" or a bare address).
function fromAddress(value) {
  const m = /<([^>]+)>/.exec(value || '') || /([^\s<>"]+@[^\s<>"]+)/.exec(value || '');
  return m ? m[1].toLowerCase() : '';
}

function findAttachment(part) {
  if (!part) return null;
  if (part.filename === REPORT_FILE && part.body && part.body.attachmentId) return part;
  for (const p of part.parts || []) {
    const found = findAttachment(p);
    if (found) return found;
  }
  return null;
}

// The newest report sent by growth@foodhive.ae to itself: { messageId, receivedAt, csv }, or null.
async function latestReport() {
  const list = await gget('/messages', { q: `from:${SENDER} has:attachment filename:${REPORT_FILE} newer_than:90d`, maxResults: '5' });
  // Gmail lists newest first; take the first one that passes the sender and size checks.
  for (const { id } of list.messages || []) {
    const msg = await gget(`/messages/${id}`, { format: 'full' });
    const from = ((msg.payload && msg.payload.headers) || []).find(h => h.name.toLowerCase() === 'from');
    if (fromAddress(from && from.value) !== SENDER) continue;
    const part = findAttachment(msg.payload);
    if (!part) continue;
    if ((part.body.size || 0) > MAX_BYTES) throw new Error('The report is larger than 2 MB');
    const att = await gget(`/messages/${id}/attachments/${part.body.attachmentId}`);
    const csv = Buffer.from(att.data || '', 'base64url').toString('utf8');
    return { messageId: id, receivedAt: Number(msg.internalDate) || null, csv };
  }
  return null;
}

module.exports = { configured, latestReport, REPORT_FILE, SENDER, fromAddress };
