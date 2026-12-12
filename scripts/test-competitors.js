// Competitor menus: validation, merge, matching, price gaps, positioning, coverage, gaps.
// Expected numbers are worked out by hand. Run: node scripts/test-competitors.js
const assert = require('assert');
const C = require('../public/competitors.js');

let passed = 0;
function t(name, fn) { fn(); passed++; console.log('ok  ', name); }
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

t('validate: a good capture passes; bad ones say what is wrong', () => {
  assert.strictEqual(C.validate({ competitor: 'Rival', items: [{ item: 'Burger', price: 30 }] }), null);
  assert.match(C.validate({ competitor: '', items: [{ item: 'x', price: 1 }] }), /competitor name/);
  assert.match(C.validate({ competitor: 'R', items: [] }), /non-empty/);
  assert.match(C.validate({ competitor: 'R', items: [{ item: 'x', price: 0 }] }), /price must be above 0/);
  assert.match(C.validate({ competitor: 'R', items: [{ item: 'x', price: 20000 }] }), /at most 10,000/);
  assert.match(C.validate({ competitor: 'R', items: [{ item: '', price: 5 }] }), /name is required/);
  assert.match(C.validate({ competitor: 'R', items: Array.from({ length: C.MAX_ITEMS + 1 }, () => ({ item: 'x', price: 1 })) }), /Too many/);
});

t('merge: a re-capture replaces the competitor\'s items and keeps the confirmed matches', () => {
  let doc = C.merge(C.empty(), { competitor: 'Rival', items: [{ item: 'Chicken Burger', price: 30 }] }, 1000);
  doc = C.confirm(doc, 'Rival', 'Chicken Burger', 'Chicken Burger Motor');
  doc = C.merge(doc, { competitor: 'Rival', items: [{ item: 'Chicken Burger', price: 32 }, { item: 'Fries', price: 10 }] }, 2000);
  assert.strictEqual(doc.competitors.Rival.items.length, 2, 'replaced, not appended');
  assert.strictEqual(doc.competitors.Rival.items[0].price, 32);
  assert.strictEqual(doc.matches.Rival[C.ik('Chicken Burger')], 'Chicken Burger Motor', 'confirmed match kept');
});

t('matching: an exact name matches; a close name is a suggestion; a confirmed one is used; a rejected one is not', () => {
  let doc = C.merge(C.empty(), { competitor: 'R', items: [
    { item: 'Chicken Burger!', price: 30 }, { item: 'Beef Shawarma Wrap', price: 20 }, { item: 'Mystery Dish', price: 9 }
  ] });
  const ours = ['Chicken Burger', 'Beef Shawarma Wrap Large', 'Falafel Wrap'];
  let m = C.matchItems(doc, 'R', ours);
  assert.strictEqual(m[0].status, 'suggested', 'punctuation-insensitive exact name');
  assert.strictEqual(m[0].ours, 'Chicken Burger');
  assert.strictEqual(m[1].status, 'suggested');
  assert.strictEqual(m[1].ours, 'Beef Shawarma Wrap Large', '3 of 4 words shared: 0.75');
  near(m[1].score, 0.75);
  assert.strictEqual(m[2].status, 'none');
  doc = C.confirm(doc, 'R', 'Beef Shawarma Wrap', null);
  m = C.matchItems(doc, 'R', ours);
  assert.strictEqual(m[1].status, 'rejected');
  assert.strictEqual(m[1].ours, null);
});

t('price gap: both sides ex-VAT (÷ 1.05), only confirmed matches count', () => {
  let doc = C.merge(C.empty(), { competitor: 'R', items: [{ item: 'Chicken Burger', price: 42 }, { item: 'Fries', price: 10.5 }] });
  doc = C.confirm(doc, 'R', 'Chicken Burger', 'Chicken Burger');
  const ours = [{ item: 'Chicken Burger', category: 'Burgers', units: 50, unitPrice: 36.75 }, { item: 'Fries', category: 'Sides', units: 9, unitPrice: 10.5 }];
  const rows = C.comparePrices(doc, 'R', ours);
  assert.strictEqual(rows.length, 1, 'Fries is suggested, not confirmed, so it is not compared');
  // ours 36.75/1.05 = 35.00 ex-VAT; theirs 42/1.05 = 40.00 ex-VAT; gap = (35 - 40) / 40 = -12.5%
  near(rows[0].gapPct, -0.125);
  assert.strictEqual(rows[0].ourPrice, 36.75);
  assert.strictEqual(rows[0].theirPrice, 42);
});

t('positioning: our category average against the rivals\' (ex-VAT): cheapest, middle, dearest', () => {
  let doc = C.merge(C.empty(), { competitor: 'A', items: [{ item: 'Beef Burger', category: 'Burgers', price: 21 }] });
  doc = C.merge(doc, { competitor: 'B', items: [{ item: 'Lamb Burger', category: 'Burgers', price: 52.5 }] });
  // ours 31.5 incl = 30 ex; A 21 incl = 20 ex; B 52.5 incl = 50 ex. Us are between: middle.
  const ours = [{ item: 'Burger', category: 'Burgers', units: 1, unitPrice: 31.5 }];
  const p = C.positioning(doc, ours);
  assert.strictEqual(p.length, 1);
  near(p[0].ourAvg, 30);
  assert.strictEqual(p[0].position, 'middle');
  // Only A (cheaper than us): dearest
  let d2 = C.merge(C.empty(), { competitor: 'A', items: [{ item: 'Beef Burger', category: 'Burgers', price: 21 }] });
  assert.strictEqual(C.positioning(d2, ours)[0].position, 'dearest');
});

t('coverage: items per category for us and each rival', () => {
  let doc = C.merge(C.empty(), { competitor: 'A', items: [{ item: 'Beef Burger', category: 'Burgers', price: 5 }, { item: 'Chicken Wrap', category: 'Wraps', price: 5 }] });
  const ours = [{ item: 'Burger', category: 'Burgers', units: 1, unitPrice: 5 }];
  const cov = C.coverage(doc, ours);
  const burgers = cov.find(r => r.category === 'Burgers');
  assert.strictEqual(burgers.us, 1);
  assert.strictEqual(burgers.rivals.A, 1);
  const wraps = cov.find(r => r.category === 'Wraps');
  assert.strictEqual(wraps.us, 0);
  assert.strictEqual(wraps.rivals.A, 1);
});

t('gaps: their items we have no match for, and our top sellers they lack, by units', () => {
  let doc = C.merge(C.empty(), { competitor: 'A', items: [{ item: 'Chicken Burger', price: 30 }, { item: 'Lobster Roll', price: 90 }] });
  const ours = [
    { item: 'Chicken Burger', category: 'Burgers', units: 40, unitPrice: 31 },
    { item: 'Falafel Wrap', category: 'Wraps', units: 60, unitPrice: 20 },
    { item: 'Zaatar Manakish', category: 'Manakish', units: 10, unitPrice: 12 }
  ];
  const g = C.gaps(doc, 'A', ours);
  assert.deepStrictEqual(g.theirOnly.map(x => x.item), ['Lobster Roll']);
  assert.deepStrictEqual(g.weDoNot.map(x => x.item), ['Falafel Wrap', 'Zaatar Manakish'], 'sorted by units, most first');
});

t('categoryOf: one shared category from the dish name', () => {
  assert.strictEqual(C.categoryOf('Chicken Burger Deluxe'), 'Burgers');
  assert.strictEqual(C.categoryOf('Zaatar Manoosha'), 'Manakish');
  assert.strictEqual(C.categoryOf('Mango Juice'), 'Drinks');
  assert.strictEqual(C.categoryOf('Mystery Dish'), 'Other');
});

t('sourceFacts: latest capture and dish count for Data Sources', () => {
  const doc = C.merge(C.merge(C.empty(), { competitor: 'A', capturedAt: 1000, items: [{ item: 'x', price: 1 }] }), { competitor: 'B', capturedAt: 3000, items: [{ item: 'y', price: 2 }, { item: 'z', price: 3 }] });
  const f = C.sourceFacts(doc);
  assert.strictEqual(f.lastSync, 3000);
  assert.strictEqual(f.records, 3);
  assert.strictEqual(C.sourceFacts(C.empty()).records, null);
});

t('lastCapture: the capture time per competitor', () => {
  const doc = C.merge(C.empty(), { competitor: 'A', capturedAt: 1234, items: [{ item: 'x', price: 1 }] });
  assert.deepStrictEqual(C.lastCapture(doc), { A: 1234 });
});

console.log(`\n${passed} passed`);
