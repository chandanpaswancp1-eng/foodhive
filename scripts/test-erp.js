// Tests for public/erp.js (recipes, ingredient usage, live stock and variance).
// Run: node scripts/test-erp.js
const assert = require('assert');
const F = require('../public/erp.js');

let passed = 0;
const t = (name, fn) => {
  try { fn(); passed++; console.log('ok  ', name); } catch (e) { console.error('FAIL', name, '\n    ', e.message); process.exitCode = 1; }
};
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `expected ${b}, got ${a}`);

t('units convert to kg, litres and pieces; unknown units are refused', () => {
  assert.deepStrictEqual(F.unitOf('g'), { dim: 'mass', f: 0.001 });
  assert.deepStrictEqual(F.unitOf('KGS'), { dim: 'mass', f: 1 });
  assert.deepStrictEqual(F.unitOf('ml'), { dim: 'vol', f: 0.001 });
  assert.deepStrictEqual(F.unitOf('Litres'), { dim: 'vol', f: 1 });
  assert.deepStrictEqual(F.unitOf('pcs'), { dim: 'each', f: 1 });
  assert.strictEqual(F.unitOf('tin'), null);
  assert.strictEqual(F.unitOf('box'), null, 'a box has no known size');
});

t('ingredient names match on words, plurals ignored', () => {
  assert.strictEqual(F.ingKey('Tomatoes'), F.ingKey('tomato'));
  assert.strictEqual(F.ingKey('Chicken & Rice'), F.ingKey('chicken and rice'));
  assert.notStrictEqual(F.ingKey('Chicken'), F.ingKey('Chicken Breast'));
});

const sheet = [
  ['Recipe sheet'],
  ['Menu item', 'Ingredient', 'Qty', 'Unit', 'Notes'],
  ['Chicken Shawarma Wrap', 'Chicken thigh', 250, 'g', ''],
  ['Chicken Shawarma Wrap', 'Flatbread', 1, 'pcs', ''],
  ['Chicken Shawarma Wrap', 'Garlic sauce', 30, 'ml', ''],
  ['Fattoush', 'Tomatoes', 0.2, 'kg', ''],
  ['Fattoush', 'Olive oil', 15, 'ml', ''],
  ['Fattoush', 'Sumac', 2, 'tin', ''],
  ['Mint Lemonade', 'Lemon', '', 'pcs', ''],
  ['', '', '', '', '']
];

t('recipe sheet: rows read; unknown unit and empty qty are problems, not rows', () => {
  const r = F.parseRecipes(sheet);
  assert.strictEqual(r.rows.length, 5, 'five good rows');
  assert.deepStrictEqual(r.problems.map(p => p.why).sort(), ['qty is not above zero', 'unit "tin" is not known'].sort());
  assert.strictEqual(r.rows[0].qty, 250);
});

t('recipe sheet without the header is refused with a message', () => {
  assert.ok(F.parseRecipes([['Foo', 'Bar']]).error);
});

const recipes = F.parseRecipes(sheet).rows;
const index = F.recipeIndex(recipes);

t('usage: each sale uses the recipe, per kitchen and in the right unit', () => {
  const lines = [
    { item: 'Chicken Shawarma Wrap', qty: 2, location: 'Motor City', day: '2026-12-02' },
    { item: 'Chicken Shawarma Wrap', qty: 1, location: 'Jaddaf', day: '2026-12-02' },
    { item: 'Fattoush', qty: 3, location: 'Motor City', day: '2026-12-03' },
  ];
  const { use, unmatched } = F.usage(lines, index, {});
  close(use.get('Motor City|chicken thigh|mass').qty, 0.5, 1e-12, ); // 2 × 250 g = 0.5 kg
  close(use.get('Motor City|flatbread|each').qty, 2);
  close(use.get('Jaddaf|chicken thigh|mass').qty, 0.25);
  close(use.get('Motor City|tomato|mass').qty, 0.6); // 3 × 0.2 kg
  assert.strictEqual(unmatched.size, 0);
});

t('usage: days outside the range and other kitchens are left out', () => {
  const lines = [{ item: 'Fattoush', qty: 1, location: 'Motor City', day: '2026-11-30' }, { item: 'Fattoush', qty: 1, location: 'Motor City', day: '2026-12-05' }];
  const { use } = F.usage(lines, index, { from: '2026-12-01', to: '2026-12-09', location: 'Jaddaf' });
  assert.strictEqual(use.size, 0);
});

t('a menu item with no recipe is counted as unmatched, never guessed', () => {
  const { use, unmatched } = F.usage([{ item: 'Mystery Dish', qty: 4, location: 'Motor City', day: '2026-12-02' }], index, {});
  assert.strictEqual(use.size, 0);
  close(unmatched.get(F.ingKey('Mystery Dish')), 4);
});

t('stock: estimate = count − usage since the count; variance at the next count', () => {
  const { use } = F.usage([{ item: 'Fattoush', qty: 3, location: 'Motor City', day: '2026-12-03' }], index, {});
  // counted 2 kg of tomatoes on 1 Dec; 0.6 kg used since → expected 1.4 kg
  const rows = F.stockAt([{ location: 'Motor City', item: 'Tomatoes', qty: 2, uom: 'KG' }], use);
  close(rows[0].estimate, 1.4);
  // next count finds 1.1 kg: variance −0.3 kg (shrinkage)
  close(1.1 - rows[0].estimate, -0.3, 1e-9);
});

t('stock: a count in a sizeless unit (box) is not depleted', () => {
  const rows = F.stockAt([{ location: 'Motor City', item: 'Tomatoes', qty: 4, uom: 'BOX' }], new Map());
  assert.strictEqual(rows[0].status, 'sizeless');
  assert.strictEqual(rows[0].estimate, null);
});

t('stock: a count in an unknown unit is flagged, not converted', () => {
  const rows = F.stockAt([{ location: 'Motor City', item: 'Sumac', qty: 1, uom: 'tin' }], new Map());
  assert.strictEqual(rows[0].status, 'unit');
});

t('recipe cost: per menu item from the last price per ingredient; a missing price is listed', () => {
  const prices = { 'chicken thigh': { mass: 20 }, flatbread: { each: 1.5 }, 'garlic sauce': null };
  const costs = F.recipeCost(index, (ing, dim) => (prices[ing] && prices[ing][dim]) || null);
  const wrap = costs.find(c => c.item === F.ingKey('Chicken Shawarma Wrap'));
  close(wrap.cost, 250 * 0.001 * 20 + 1.5 * 1, 1e-6); // 0.25 kg × AED 20/kg + 1 pc × AED 1.5 = 6.5
  assert.strictEqual(wrap.complete, false, 'garlic sauce has no price');
  assert.deepStrictEqual(wrap.missing, ['Garlic sauce']);
});

console.log(`\n${passed} passed`);
