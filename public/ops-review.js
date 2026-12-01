/* Weekly Ops Metrics review (#weekly), shared by the server (/api/ops-review
   on Vercel and in server.js) and the browser, like ratings.js.

   The ops "Weekly Metrics Review" deck scores each branch on 8 measures; four
   of them (waste, ops complaints, 86 complaints, negative ratings) have no
   source in FoodHive's data, so FoodHive scores 7 measures it does have. All
   are lower-is-better. A measure earns 2 points on target, 1 within 10% over
   it, 0 otherwise; 7 measures make 14. A measure with no data is left out and
   the score is scaled to 14 so cards stay comparable.

   The saved document holds what people type (targets, remarks, notes,
   presenter, quote); every figure is computed from orders in the browser:

   { updatedAt, presenter, targets: { <measure>: number },
     months: { 'YYYY-MM': { quote, cards: { '<kind>:<name>': { remarks: { w1..w6, month }, notes } } } } } */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHOpsReview = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // unit: min = minutes, pct = share (0.1 = 10%), num = plain number.
  // Listed by importance; tables, the edit panel and Major Focus follow it.
  const MEASURES = [
    { key: 'delayed', label: 'Delayed %', unit: 'pct', target: 0.10, replaces: 'Delayed %' },
    { key: 'cancelRate', label: 'Cancellation rate', unit: 'pct', target: 0.01, replaces: 'Waste %' },
    { key: 'prepTalabat', label: 'Prep time – Talabat', unit: 'min', target: 16, replaces: 'Prep time – Talabat' },
    { key: 'prepKeeta', label: 'Prep time – Keeta', unit: 'min', target: 16, replaces: 'Prep time – Keeta' },
    { key: 'delivery', label: 'Received → Delivered', unit: 'min', target: 40, replaces: 'Negative ratings %' },
    { key: 'postCancel', label: 'Cancelled after acceptance', unit: 'pct', target: 0.005, replaces: 'Ops complaints %' },
    { key: 'per100_86', label: '86 per 100 orders', unit: 'num', target: 3, replaces: '86 complaints' }
  ];
  const KEYS = MEASURES.map(m => m.key);
  const DEFAULT_TARGETS = Object.fromEntries(MEASURES.map(m => [m.key, m.target]));
  const MAX = 14;
  const TEXT_MAX = 300;
  const REMARK_KEYS = ['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'month'];

  const empty = () => ({ updatedAt: 0, presenter: '', targets: {}, months: {} });
  const targetsOf = doc => Object.assign({}, DEFAULT_TARGETS, (doc && doc.targets) || {});

  // 2 on target, 1 within 10% over it, 0 beyond; null when there is no value.
  function points(value, target) {
    if (value == null || !isFinite(value) || target == null) return null;
    if (value <= target) return 2;
    if (value <= target * 1.1) return 1;
    return 0;
  }
  function score(values, targets) {
    const t = Object.assign({}, DEFAULT_TARGETS, targets || {});
    const per = {};
    let pts = 0, measured = 0;
    KEYS.forEach(k => {
      const p = points(values ? values[k] : null, t[k]);
      per[k] = p;
      if (p != null) { pts += p; measured++; }
    });
    return { points: pts, measured, max: measured * 2, per, score14: measured ? Math.round(pts / (measured * 2) * MAX * 100) / 100 : null };
  }

  const isText = v => typeof v === 'string' && v.length <= TEXT_MAX;
  const isMonth = v => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
  const isCard = v => typeof v === 'string' && /^(company|kitchen|brand):.{1,80}$/.test(v);
  const onlyKeys = (o, allowed) => Object.keys(o).every(k => allowed.includes(k));

  // One change per POST: { targets } | { presenter } | { month, quote } |
  // { month, card, remarks?, notes? }. Returns an error message or null.
  function validate(b) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) return 'Body must be an object';
    if (!onlyKeys(b, ['targets', 'presenter', 'month', 'quote', 'card', 'remarks', 'notes'])) return 'Unknown field';
    if ('targets' in b) {
      const t = b.targets;
      if (!t || typeof t !== 'object' || !onlyKeys(t, KEYS)) return 'Unknown measure in targets';
      for (const k of Object.keys(t)) if (t[k] !== null && !(typeof t[k] === 'number' && isFinite(t[k]) && t[k] >= 0 && t[k] < 1e4)) return `Target for ${k} must be a number`;
    }
    if ('presenter' in b && !isText(b.presenter)) return 'Presenter must be text';
    if ('quote' in b && !isText(b.quote)) return 'Quote must be text';
    if (('quote' in b || 'card' in b) && !isMonth(b.month)) return 'month must be YYYY-MM';
    if ('month' in b && !isMonth(b.month)) return 'month must be YYYY-MM';
    if ('card' in b && !isCard(b.card)) return 'card must be company:, kitchen: or brand: plus a name';
    if (('remarks' in b || 'notes' in b) && !('card' in b)) return 'remarks and notes need a card';
    if ('remarks' in b) {
      const r = b.remarks;
      if (!r || typeof r !== 'object' || !onlyKeys(r, REMARK_KEYS)) return 'Unknown remark';
      for (const k of Object.keys(r)) if (!isText(r[k])) return 'Remarks must be text';
    }
    if ('notes' in b && !isText(b.notes)) return 'Notes must be text';
    return null;
  }

  // Applies one validated change. Empty text or a null target removes the
  // entry, so the automatic text or default target shows again.
  function merge(doc, b) {
    const d = JSON.parse(JSON.stringify(doc || empty()));
    d.targets = d.targets || {}; d.months = d.months || {};
    if (b.targets) Object.keys(b.targets).forEach(k => { if (b.targets[k] == null) delete d.targets[k]; else d.targets[k] = b.targets[k]; });
    if ('presenter' in b) d.presenter = b.presenter.trim();
    if (b.month && ('quote' in b || b.card)) {
      const m = d.months[b.month] = d.months[b.month] || { quote: '', cards: {} };
      m.cards = m.cards || {};
      if ('quote' in b) m.quote = b.quote.trim();
      if (b.card) {
        const c = m.cards[b.card] = m.cards[b.card] || { remarks: {}, notes: '' };
        if (b.remarks) Object.keys(b.remarks).forEach(k => { const v = b.remarks[k].trim(); if (v) c.remarks[k] = v; else delete c.remarks[k]; });
        if ('notes' in b) c.notes = b.notes.trim();
        if (!Object.keys(c.remarks).length && !c.notes) delete m.cards[b.card];
      }
    }
    d.updatedAt = Date.now();
    return d;
  }

  return { MEASURES, KEYS, DEFAULT_TARGETS, MAX, TEXT_MAX, REMARK_KEYS, empty, targetsOf, points, score, validate, merge };
});
