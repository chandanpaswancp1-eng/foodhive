/* Competitor menus (what a rival sells and charges on a delivery app), shared by
   the server (/api/competitors on Vercel and in server.js) and the browser, like
   ratings.js. A capture bookmarklet, run by the user on a menu page they can see,
   or a paste, supplies the items. One document holds every competitor:

   { updatedAt,
     competitors: { "<name>": { platform, capturedAt, items: [{ item, category, price }] } },
     matches: { "<name>": { "<their item key>": "<our item name>" | false } } }

   Prices are as the app shows them (VAT-inclusive). Our prices are ex-VAT, so
   every comparison here puts both on the ex-VAT basis (÷ 1.05).
   A match is only used once the user has confirmed it (matches[...] = our name);
   `false` means the user rejected it. Suggestions are never counted. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHCompetitors = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const VAT = 1.05;
  const MAX_ITEMS = 1000;
  const MAX_COMPETITORS = 30;
  const SUGGEST_MIN = 0.6;   // word overlap needed to suggest a match
  const TOP_SELLERS = 20;

  const empty = () => ({ updatedAt: 0, competitors: {}, matches: {} });

  // Name key: lower case, letters and digits only ("Chicken & Waffles!" = "chickenwaffles").
  const ik = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const words = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);

  // Validate a capture: { competitor, platform?, capturedAt?, items: [{ item, category?, price }] }.
  function validate(p) {
    if (!p || typeof p !== 'object') return 'Body must be a JSON object';
    if (typeof p.competitor !== 'string' || !p.competitor.trim() || p.competitor.length > 80) return 'competitor name is required (up to 80 characters)';
    if (p.platform != null && (typeof p.platform !== 'string' || p.platform.length > 40)) return 'platform must be a short text';
    if (!Array.isArray(p.items) || !p.items.length) return 'items must be a non-empty array';
    if (p.items.length > MAX_ITEMS) return `Too many items (max ${MAX_ITEMS})`;
    for (const [i, r] of p.items.entries()) {
      if (!r || typeof r.item !== 'string' || !r.item.trim() || r.item.length > 120) return `Item ${i + 1}: name is required (up to 120 characters)`;
      if (typeof r.price !== 'number' || !(r.price > 0 && r.price <= 10000)) return `Item ${i + 1} (${r.item}): price must be above 0 and at most 10,000`;
      if (r.category != null && (typeof r.category !== 'string' || r.category.length > 60)) return `Item ${i + 1} (${r.item}): category must be short text`;
    }
    if (p.capturedAt != null && !(Number.isFinite(+p.capturedAt) && +p.capturedAt > 0)) return 'capturedAt must be a timestamp';
    return null;
  }

  // Replace one competitor's items (a re-capture never duplicates). Confirmed
  // matches are kept: they are keyed by the item name, not by a row.
  function merge(doc, p, now) {
    const d = doc && doc.competitors ? doc : empty();
    const name = p.competitor.trim();
    const isNew = !d.competitors[name];
    if (isNew && Object.keys(d.competitors).length >= MAX_COMPETITORS) throw new Error(`At most ${MAX_COMPETITORS} competitors`);
    const items = p.items.map(r => {
      const o = { item: r.item.trim(), category: (r.category || 'Other').trim(), price: Math.round(r.price * 100) / 100 };
      return o;
    });
    return Object.assign({}, d, {
      updatedAt: now || Date.now(),
      competitors: Object.assign({}, d.competitors, { [name]: { platform: p.platform || '', capturedAt: +p.capturedAt || now || Date.now(), items } }),
      matches: d.matches || {}
    });
  }

  // Record the user's decision on a suggested match. ours = our item name, or null to reject.
  function confirm(doc, competitor, theirItem, ours) {
    const d = doc && doc.competitors ? doc : empty();
    const m = Object.assign({}, d.matches[competitor] || {}, { [ik(theirItem)]: ours == null ? false : String(ours) });
    return Object.assign({}, d, { matches: Object.assign({}, d.matches, { [competitor]: m }) });
  }

  // For each competitor item: the confirmed match, else the best suggestion (by word overlap).
  // ourNames: our item names. Returns [{ item, category, price, ours, status, score }],
  // status: 'confirmed' | 'rejected' | 'suggested' | 'none'.
  function matchItems(doc, competitor, ourNames) {
    const comp = doc && doc.competitors && doc.competitors[competitor];
    if (!comp) return [];
    const conf = (doc.matches && doc.matches[competitor]) || {};
    const ourList = (ourNames || []).filter(Boolean);
    const ourKey = new Map(ourList.map(n => [ik(n), n]));
    return comp.items.map(it => {
      const k = ik(it.item);
      if (conf[k] === false) return Object.assign({}, it, { ours: null, status: 'rejected', score: 0 });
      if (typeof conf[k] === 'string') return Object.assign({}, it, { ours: conf[k], status: 'confirmed', score: 1 });
      if (ourKey.has(k)) return Object.assign({}, it, { ours: ourKey.get(k), status: 'suggested', score: 1 });
      const w = new Set(words(it.item));
      let best = null, bestScore = 0;
      for (const n of ourList) {
        const ow = words(n);
        if (!ow.length || !w.size) continue;
        const shared = ow.filter(x => w.has(x)).length;
        const score = shared / Math.max(w.size, ow.length);
        if (score > bestScore) { bestScore = score; best = n; }
      }
      if (best && bestScore >= SUGGEST_MIN) return Object.assign({}, it, { ours: best, status: 'suggested', score: bestScore });
      return Object.assign({}, it, { ours: null, status: 'none', score: bestScore });
    });
  }

  // ours: [{ item, category, units, unitPrice }] from our sales (unitPrice VAT-inclusive).
  // Returns the price comparison for the confirmed matches only.
  function comparePrices(doc, competitor, ours) {
    const ourBy = new Map((ours || []).map(o => [o.item, o]));
    return matchItems(doc, competitor, (ours || []).map(o => o.item))
      .filter(m => m.status === 'confirmed' && ourBy.has(m.ours) && ourBy.get(m.ours).unitPrice > 0)
      .map(m => {
        const o = ourBy.get(m.ours);
        const ourEx = o.unitPrice / VAT, theirEx = m.price / VAT;
        return { item: m.item, ours: m.ours, category: categoryOf(m.ours), theirPrice: m.price, ourPrice: round2(o.unitPrice), gapPct: (ourEx - theirEx) / theirEx };
      });
  }

  // Average ex-VAT price per category: ours (units-free) and each competitor's items.
  // Positions us among the competitors: cheapest, middle or dearest.
  function positioning(doc, ours) {
    const cats = new Map();
    const add = (cat, who, price) => {
      if (!cats.has(cat)) cats.set(cat, {});
      const c = cats.get(cat); c[who] = c[who] || { sum: 0, n: 0 }; c[who].sum += price; c[who].n += 1;
    };
    (ours || []).forEach(o => { if (o.unitPrice > 0) add(categoryOf(o.item), 'us', o.unitPrice / VAT); });
    Object.keys((doc && doc.competitors) || {}).forEach(name => doc.competitors[name].items.forEach(it => add(categoryOf(it.item), name, it.price / VAT)));
    const out = [];
    for (const [cat, c] of cats) {
      if (!c.us) continue;
      const avgs = Object.entries(c).map(([who, v]) => ({ who, avg: v.sum / v.n, n: v.n }));
      const others = avgs.filter(a => a.who !== 'us');
      if (!others.length) continue;
      const usAvg = c.us.sum / c.us.n;
      const below = others.filter(a => a.avg < usAvg).length;
      const pos = below === 0 ? 'cheapest' : below === others.length ? 'dearest' : 'middle';
      out.push({ category: cat, ourAvg: usAvg, ourN: c.us.n, rivals: others.map(a => ({ who: a.who, avg: a.avg, n: a.n })), position: pos });
    }
    return out.sort((a, b) => a.category.localeCompare(b.category));
  }

  // Category coverage: items per category, ours and each competitor's.
  function coverage(doc, ours) {
    const ourCats = {};
    (ours || []).forEach(o => { const c = categoryOf(o.item); ourCats[c] = (ourCats[c] || 0) + 1; });
    const rivals = {};
    Object.keys((doc && doc.competitors) || {}).forEach(name => {
      const cc = {}; doc.competitors[name].items.forEach(it => { const c = categoryOf(it.item); cc[c] = (cc[c] || 0) + 1; });
      rivals[name] = cc;
    });
    const cats = [...new Set([...Object.keys(ourCats), ...Object.values(rivals).flatMap(o => Object.keys(o))])].sort();
    return cats.map(c => ({ category: c, us: ourCats[c] || 0, rivals: Object.fromEntries(Object.keys(rivals).map(n => [n, rivals[n][c] || 0])) }));
  }

  // Gaps for one competitor: items they sell that we do not (no confirmed or suggested match),
  // and our top sellers (by units) that they do not have.
  function gaps(doc, competitor, ours) {
    const ourNames = (ours || []).map(o => o.item);
    const matched = matchItems(doc, competitor, ourNames);
    // Their items with no match to ours (a rejected match means it is not ours either).
    const theirOnly = matched.filter(m => m.status === 'none' || m.status === 'rejected').map(m => ({ item: m.item, category: m.category, price: m.price }));
    const ourMatched = new Set(matched.filter(m => m.ours).map(m => m.ours));
    const weDoNot = (ours || []).filter(o => !ourMatched.has(o.item)).sort((a, b) => b.units - a.units).slice(0, TOP_SELLERS).map(o => ({ item: o.item, category: o.category, units: o.units }));
    return { theirOnly, weDoNot };
  }

  // One shared category for every dish, ours and theirs, from its name, so
  // coverage and positioning compare like with like (their own category text
  // is shown but not compared).
  const CATEGORY_WORDS = [
    ['Burgers', /burger/], ['Wraps', /wrap|roll|shawarma|taco|burrito/], ['Manakish', /manak|manoush|manoosh|manousch|zaatar|akkawi/],
    ['Pizza', /pizza/], ['Pasta', /pasta|spaghetti|alfredo|bolognese|penne|lasagna|mac/], ['Salads', /salad|bowl/],
    ['Sides', /fries|wedges|nuggets|popcorn|onion|dip|hummus|side/], ['Drinks', /juice|drink|cola|soda|water|tea|coffee|smoothie|shake|lemonade/],
    ['Desserts', /dessert|cake|brownie|cookie|ice ?cream|sweet|kunafa|knafeh/]
  ];
  function categoryOf(name) {
    const n = String(name || '').toLowerCase();
    for (const [cat, re] of CATEGORY_WORDS) if (re.test(n)) return cat;
    return 'Other';
  }

  const round2 = n => Math.round(n * 100) / 100;
  const lastCapture = doc => Object.fromEntries(Object.entries((doc && doc.competitors) || {}).map(([n, c]) => [n, c.capturedAt]));

  // Data Sources row facts: the latest capture and how many dishes are saved.
  function sourceFacts(doc) {
    const caps = Object.values((doc && doc.competitors) || {}).map(c => +c.capturedAt || 0);
    const records = Object.values((doc && doc.competitors) || {}).reduce((t, c) => t + c.items.length, 0);
    return { configured: true, lastSync: caps.length ? caps.reduce((a, b) => Math.max(a, b)) : null, records: caps.length ? records : null, note: caps.length ? null : 'No competitor menu captured yet' };
  }

  return { VAT, MAX_ITEMS, SUGGEST_MIN, categoryOf, sourceFacts, empty, ik, validate, merge, confirm, matchItems, comparePrices, positioning, coverage, gaps, lastCapture };
});
