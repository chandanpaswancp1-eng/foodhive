// Recipe card reader: the card layout, ranges and conflicts. Run: node scripts/test-recipe-cards.js
const assert = require('assert');
const L = require('./recipe-cards-lib.js');
let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log(`ok   ${name}`); };
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `expected ${b}, got ${a}`);

const card = [
  ['Burger.Com'], ["CHEF'S KITCHEN SOP CARD"], ['Chipotle Chicken Burger'], [],
  ['PORTION', 'PREP TARGET'], ['1 portion', '5-10 min'], [],
  ['01 INGREDIENTS / PORTION CONTROL'],
  ['Ingredient', '', '', 'Target quantity'],
  ['Burger Buns', '', '', '1 pc'],
  ['Butter', '', '', '12 gm'],
  ['Ice Berg Lettuce ', '', '', '20 gm'],
  ['Cheddar Slice', '', '', '1 slice'],
  [],
  ['02 PREPARATION & COOKING PROCEDURE'],
  [1, 'Slice the burger bun horizontally into two halves.']
];

t('reads the ingredient lines of a card and stops at the next section', () => {
  const r = L.parseCardSheet(card);
  assert.strictEqual(r.error, undefined);
  assert.strictEqual(r.ingredients.length, 4, 'the procedure steps are not ingredients');
  assert.deepStrictEqual(r.ingredients[0], { ingredient: 'Burger Buns', qty: 1, unit: 'pc', note: null });
  assert.strictEqual(r.ingredients[2].ingredient, 'Ice Berg Lettuce', 'names are trimmed');
  assert.strictEqual(r.ingredients[3].unit, 'pc', 'a slice is counted as a piece');
  assert.strictEqual(r.ingredients[3].note, 'slice counted as 1 piece');
  assert.deepStrictEqual(r.problems, []);
});

t('fractions parse; ranges and unknown units are problems, not guesses', () => {
  close(L.parseQty('1/2 kg').qty, 0.5);
  assert.strictEqual(L.parseQty('20-30 gm').problem, 'range "20-30 gm"');
  assert.match(L.parseQty('2 tbsp').problem, /not known/);
  assert.match(L.parseQty('').problem, /no quantity/);
  const bad = L.parseCardSheet([['01 INGREDIENTS'], ['Ingredient', '', 'Target quantity'], ['Salt', '', '5-10 g']]);
  assert.strictEqual(bad.ingredients.length, 0);
  assert.strictEqual(bad.problems.length, 1);
});

t('a card with no ingredient section is reported', () => {
  assert.match(L.parseCardSheet([['Only a title']]).error, /no ingredients section/);
});

t('the same dish from two brands with the same recipe is one set of rows', () => {
  const ings = [{ ingredient: 'Butter', qty: 12, unit: 'gm' }];
  const m = L.mergeCards([{ brand: 'A', item: 'Burger', ingredients: ings }, { brand: 'B', item: 'burger', ingredients: ings }]);
  assert.strictEqual(m.rows.length, 1);
  assert.strictEqual(m.conflicts.length, 0);
});

t('the same dish name with different recipes is a conflict and is left out', () => {
  const m = L.mergeCards([
    { brand: 'A', item: 'Burger', ingredients: [{ ingredient: 'Butter', qty: 12, unit: 'gm' }] },
    { brand: 'B', item: 'Burger', ingredients: [{ ingredient: 'Butter', qty: 20, unit: 'gm' }] },
    { brand: 'C', item: 'Wrap', ingredients: [{ ingredient: 'Tomato', qty: 30, unit: 'gm' }] }
  ]);
  assert.deepStrictEqual(m.conflicts, [{ item: 'Burger', brands: ['A', 'B'] }]);
  assert.deepStrictEqual(m.rows.map(r => r.item), ['Wrap']);
});

t('a card with no ingredients heading, a bare number with its unit in the next column, and a portion with grams in the name', () => {
  const r = L.parseCardSheet([
    ['Alfredo Pasta'], [], ['PORTION', 'PREP TARGET'], ['1 portion', '5-10 min'], [],
    ['Ingredient', 'Target quantity', 'Notes'],
    ['Pizza Dough', '300.0', 'gm'],
    ['Mozzarella Cheese', '130.0', 'gm/10 lines'],
    ['Grilled Chicken 150 gm', '1 portion', ''],
    ['02 PREPARATION & COOKING PROCEDURE'],
    [1, 'Stretch the dough.']
  ]);
  assert.strictEqual(r.error, undefined);
  assert.deepStrictEqual(r.ingredients.map(i => [i.ingredient, i.qty, i.unit]), [['Pizza Dough', 300, 'gm'], ['Mozzarella Cheese', 130, 'gm'], ['Grilled Chicken', 150, 'gm']]);
  assert.strictEqual(r.ingredients[2].note, 'quantity taken from the name');
  assert.deepStrictEqual(r.problems, []);
});

t('a number with no unit column, and a portion with no grams in the name, are problems', () => {
  const r = L.parseCardSheet([['01 INGREDIENTS'], ['Ingredient', 'Target quantity'], ['Salt', '5.0'], ['Cheese', '1 portion']]);
  assert.strictEqual(r.ingredients.length, 0);
  assert.strictEqual(r.problems.length, 2);
});

t('the same ingredient listed twice on one card is a problem for review', () => {
  const r = L.parseCardSheet([['01 INGREDIENTS'], ['Ingredient', 'Target quantity'], ['BBQ Sauce', '80 gm'], ['BBQ Sauce', '80 gm']]);
  assert.ok(r.problems.some(p => /listed twice/.test(p.why)));
});

console.log(`\n${passed} passed`);
