/* FoodHive kitchen compliance documents (FHKitchenDocs): the documents each
 * kitchen must hold (service contracts, certificates, permits, licences), shared
 * by the browser (Kitchen Compliance page), api/_lib/kitchen-docs.js and tests.
 * Pure: no page state. Files themselves live in the private Blob store.
 * User, 22 Dec 2026: "add this document as required field".
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHKitchenDocs = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const DOCS_KEY = 'kitchen_docs.json';
  const BRANCHES = ['Motor City', 'Jaddaf'];
  const GROUPS = [['amc', 'Service contracts (AMC)'], ['cert', 'Certificates & permits'], ['licence', 'Licences'], ['chem', 'Cleaning chemicals'], ['other', 'Other']];
  // required: every kitchen should have one; a contract (amc) carries supplier, number, visits and cost.
  const TYPES = [
    { key: 'pest', label: 'Pest control', group: 'amc', required: true },
    { key: 'greasetrap', label: 'Grease trap cleaning', group: 'amc', required: true },
    { key: 'hood', label: 'Kitchen hood cleaning', group: 'amc', required: true },
    { key: 'acduct', label: 'AC duct cleaning', group: 'amc', required: true },
    { key: 'drain', label: 'Drain line jetting', group: 'amc', required: true },
    { key: 'fire', label: 'Fire fighting system AMC', group: 'amc', required: true },
    { key: 'calibration', label: 'Equipment calibration', group: 'cert', required: true },
    { key: 'dmpermit', label: 'DM food establishment permit', group: 'cert', required: true },
    { key: 'civildefence', label: 'Civil Defence certificate', group: 'cert', required: true },
    { key: 'tradelicence', label: 'Trade licence', group: 'licence', required: true },
    { key: 'ejari', label: 'Tenancy contract (Ejari)', group: 'licence', required: true },
    // User, 25 Dec 2026 (CAPCHEM papers). sign: signed or not counts, like a service contract.
    // each: one copy per product, so the row shows the copy that expires first, not the latest.
    { key: 'chemsupply', label: 'Cleaning chemicals supply contract', group: 'chem', required: true, sign: true },
    { key: 'chemdm', label: 'Chemical DM product approval', group: 'chem', required: true, each: true },
    { key: 'msds', label: 'Chemical safety data sheet (MSDS)', group: 'chem', required: true },
    { key: 'other', label: 'Other', group: 'other', required: false }
  ];
  const TYPE = Object.fromEntries(TYPES.map(t => [t.key, t]));
  const FIELDS = ['type', 'branch', 'label', 'issued', 'expiry', 'supplier', 'contractNo', 'visits', 'yearlyCost', 'signed', 'part', 'instruments', 'renews'];
  const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z'));
  const text = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
  // Long digit runs look like identity or account numbers; contract numbers are short.
  const longDigits = s => /\d{9,}/.test(String(s || '').replace(/[\s-]/g, ''));

  // The stored fields of a document, from what the caller sent (unknown keys dropped).
  function clean(m) {
    const o = { type: m.type, branch: m.branch, label: text(m.label, 100), issued: m.issued || null, expiry: m.expiry || null };
    if (m.supplier) o.supplier = text(m.supplier, 80);
    if (m.contractNo) o.contractNo = text(m.contractNo, 40);
    if (m.visits != null && m.visits !== '') o.visits = +m.visits;
    if (m.yearlyCost != null && m.yearlyCost !== '') o.yearlyCost = Math.round(+m.yearlyCost * 100) / 100;
    if (m.signed != null) o.signed = !!m.signed;
    if (m.part) o.part = text(m.part, 20);
    if (m.renews != null) o.renews = !!m.renews;
    if (Array.isArray(m.instruments)) o.instruments = m.instruments.slice(0, 100).map(i => ({ name: text(i && i.name, 60), location: text(i && i.location, 40), asset: text(i && i.asset, 30) })).filter(i => i.name);
    return o;
  }
  // null when fine, else what is wrong.
  function validateMeta(m) {
    if (!m || typeof m !== 'object') return 'Expected document details';
    if (!TYPE[m.type]) return 'Pick the document type';
    if (!BRANCHES.includes(m.branch)) return 'Pick the kitchen';
    for (const k of ['issued', 'expiry']) if (m[k] != null && m[k] !== '' && !isDate(m[k])) return `${k} must be a date (YYYY-MM-DD)`;
    if (m.issued && m.expiry && m.issued > m.expiry) return 'The issue date is after the expiry date';
    if (m.visits != null && m.visits !== '' && !(Number.isInteger(+m.visits) && +m.visits >= 0 && +m.visits <= 366)) return 'Visits a year must be a whole number up to 366';
    if (m.yearlyCost != null && m.yearlyCost !== '' && !(isFinite(+m.yearlyCost) && +m.yearlyCost >= 0 && +m.yearlyCost < 10000000)) return 'Yearly cost must be an amount';
    if (m.instruments != null && !Array.isArray(m.instruments)) return 'Instruments must be a list';
    if (Array.isArray(m.instruments) && m.instruments.length > 100) return 'At most 100 instruments';
    for (const k of ['label', 'supplier', 'contractNo', 'part']) if (longDigits(m[k])) return `Leave long numbers out of ${k}; they stay in the file`;
    return null;
  }

  const dayDiff = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
  // expired | soon30 | soon60 | valid (no expiry date = valid: permits and licences without one)
  function docStatus(d, asOf) {
    if (!d.expiry) return 'valid';
    if (d.expiry < asOf) return 'expired';
    const left = dayDiff(asOf, d.expiry);
    return left <= 30 ? 'soon30' : left <= 60 ? 'soon60' : 'valid';
  }
  const STATUS_LABEL = { expired: 'Expired', soon30: 'Expires in 30 days', soon60: 'Expires in 60 days', valid: 'Valid', missing: 'Missing', unsigned: 'Not signed' };

  // The copy that counts for a kitchen and type: a signed copy over an unsigned
  // one (documents without the flag count as signed), then the latest expiry,
  // then the newest upload.
  const signedOf = d => d.signed !== false;
  const needsSign = t => t.group === 'amc' || !!t.sign;
  function bestOf(list) {
    return list.slice().sort((a, b) => (signedOf(b) - signedOf(a)) || String(b.expiry || '').localeCompare(String(a.expiry || '')) || (b.uploadedAt || 0) - (a.uploadedAt || 0))[0] || null;
  }
  // Per kitchen: one row per type (required ones always; Other only when held),
  // each with every copy and the status of the copy that counts.
  function summary(docs, asOf, branches) {
    return (branches || BRANCHES).map(branch => {
      const mine = (docs || []).filter(d => d.branch === branch);
      const rows = TYPES.filter(t => t.required || mine.some(d => d.type === t.key)).map(t => {
        const list = mine.filter(d => d.type === t.key).sort((a, b) => (signedOf(b) - signedOf(a)) || String(a.part || '').localeCompare(String(b.part || '')) || (b.uploadedAt || 0) - (a.uploadedAt || 0));
        // each: the copy that counts is the one running out first (its expiry is what the row shows).
        const best = t.each ? list.filter(d => d.expiry).sort((a, b) => a.expiry.localeCompare(b.expiry))[0] || bestOf(list) : bestOf(list);
        let status = best ? docStatus(best, asOf) : 'missing';
        if (best && status === 'valid' && needsSign(t) && !signedOf(best)) status = 'unsigned';
        return { type: t, list, best, status };
      });
      const req = rows.filter(r => r.type.required);
      const amcCost = rows.filter(r => r.type.group === 'amc' && r.best && r.best.yearlyCost).reduce((a, r) => a + r.best.yearlyCost, 0);
      return {
        branch, rows, amcCost,
        required: req.length, onFile: req.filter(r => r.best).length,
        missing: req.filter(r => !r.best), expired: req.filter(r => r.status === 'expired'),
        expiring: req.filter(r => r.status === 'soon30' || r.status === 'soon60'), // A contract held only unsigned is "Not signed" even when it is also expiring.
        unsigned: req.filter(r => r.best && r.status !== 'expired' && needsSign(r.type) && !signedOf(r.best))
      };
    });
  }
  return { DOCS_KEY, BRANCHES, GROUPS, TYPES, TYPE, FIELDS, needsSign, clean, validateMeta, docStatus, STATUS_LABEL, bestOf, summary };
});
