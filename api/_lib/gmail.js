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

/* ---- Talabat payments read straight from the mailbox (Sync Now) ----
 * Talabat's "Your payment is on the way" notices and Emirates NBD's credit
 * advices of the last 10 days, as text for FHMail.directRuns. */
const TALABAT = 'noreply@talabat.com', ENBD = 'businessonline@emiratesnbd.com';
const WINDOW = 'newer_than:10d';
const MAX_MAILS = 600;
// Mails already read by this instance (a mail never changes): id -> { subject, text, day } or null when refused.
const read = new Map();

const header = (msg, name) => (((msg.payload && msg.payload.headers) || []).find(h => h.name.toLowerCase() === name) || {}).value || '';

// Gmail's own verdict (the header it adds, "mx.google.com; …"): DMARC passed for the
// sender's domain. A From line alone can be forged, and these mails become money figures.
function authentic(msg, address) {
  const domain = address.split('@')[1];
  return ((msg.payload && msg.payload.headers) || []).some(h => {
    if (h.name.toLowerCase() !== 'authentication-results' || !/^\s*mx\.google\.com;/i.test(h.value)) return false;
    const m = /dmarc=pass\b[^;]*?header\.from=([\w.-]+)/i.exec(h.value);
    return !!m && (m[1].toLowerCase() === domain || m[1].toLowerCase().endsWith('.' + domain) || domain.endsWith('.' + m[1].toLowerCase()));
  });
}

function bodyText(part) {
  const found = { plain: '', html: '' };
  (function walk(p) {
    if (!p) return;
    const data = p.body && p.body.data ? Buffer.from(p.body.data, 'base64url').toString('utf8') : '';
    if (p.mimeType === 'text/plain' && !found.plain) found.plain = data;
    if (p.mimeType === 'text/html' && !found.html) found.html = data;
    (p.parts || []).forEach(walk);
  })(part);
  if (found.plain.trim()) return found.plain;
  return found.html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

async function listIds(q) {
  const ids = [];
  let pageToken;
  do {
    const page = await gget('/messages', Object.assign({ q, maxResults: '200' }, pageToken ? { pageToken } : {}));
    (page.messages || []).forEach(m => ids.push(m.id));
    pageToken = page.nextPageToken;
  } while (pageToken && ids.length < MAX_MAILS);
  return ids;
}

async function readAll(ids, address) {
  const out = [];
  let refused = 0;
  for (let i = 0; i < ids.length; i += 10) {
    await Promise.all(ids.slice(i, i + 10).map(async id => {
      if (!read.has(id)) {
        const msg = await gget(`/messages/${id}`, { format: 'full' });
        const ok = fromAddress(header(msg, 'from')) === address && authentic(msg, address);
        // Dubai day the mail arrived
        const day = new Date((Number(msg.internalDate) || 0) + 4 * 3600000).toISOString().slice(0, 10);
        read.set(id, ok ? { subject: header(msg, 'subject'), text: bodyText(msg.payload), day } : null);
      }
      const m = read.get(id);
      if (m) out.push(m); else refused++;
    }));
  }
  return { mails: out, refused };
}

// { notices, credits, refused }: refused counts mails that failed the sender check.
async function talabatMail() {
  const [n, c] = await Promise.all([
    listIds(`from:${TALABAT} subject:"Your payment is on the way" ${WINDOW}`),
    listIds(`from:${ENBD} subject:"CREDIT ADVICE NOTIFICATION" ${WINDOW}`)
  ]);
  const notices = await readAll(n, TALABAT);
  const credits = await readAll(c, ENBD);
  return { notices: notices.mails, credits: credits.mails, refused: notices.refused + credits.refused };
}

module.exports = { configured, latestReport, talabatMail, REPORT_FILE, SENDER, fromAddress };
