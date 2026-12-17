// Pure helpers behind the HR document cropper, the HR deck and the inventory
// count sheet. No browser or network: the cropper's engines are not loaded.
const assert = require('assert');
const Crop = require('../public/hr-crop.js');
const Deck = require('../public/hr-deck.js');
const Sheet = require('../public/inventory-sheet.js');

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log('ok   ' + name); };

const rect = (x, y, w, h) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];

t('crop: a card-shaped outline in the middle of a picture is plausible', () => {
  assert.ok(Crop.isPlausibleQuad(rect(200, 150, 800, 500), 1200, 900));
});
t('crop: an outline covering almost the whole picture, or a sliver, is refused', () => {
  assert.ok(!Crop.isPlausibleQuad(rect(0, 0, 1200, 900), 1200, 900), 'whole picture');
  assert.ok(!Crop.isPlausibleQuad(rect(500, 400, 20, 20), 1200, 900), 'tiny');
  assert.ok(!Crop.isPlausibleQuad(null, 1200, 900), 'no outline');
});
t('crop: an ID card outline snaps to the card shape, a wide page to A4', () => {
  const card = Crop.targetSize(rect(0, 0, 856, 540));
  assert.strictEqual(card.snap, 'card');
  assert.ok(Math.abs(card.w / card.h - Crop.ID1) < 0.02);
  const a4 = Crop.targetSize(rect(0, 0, 1000, 1414));
  assert.strictEqual(a4.snap, 'a4');
});
t('crop: output is never enlarged past the measured size or 2400 px', () => {
  const big = Crop.targetSize(rect(0, 0, 3000, 2000));
  assert.ok(Math.max(big.w, big.h) <= 2400);
  const small = Crop.targetSize(rect(0, 0, 400, 300));
  assert.ok(Math.max(small.w, small.h) <= 400);
});
t('crop: the face box stays inside the picture, even with the face at a corner', () => {
  const W = 1000, H = 800;
  for (const face of [{ x: 0, y: 0, w: 100, h: 120 }, { x: 900, y: 700, w: 100, h: 120 }, { x: 400, y: 300, w: 200, h: 240 }]) {
    const b = Crop.faceBox(face, W, H);
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= W && b.y + b.h <= H, JSON.stringify(b));
    assert.ok(Math.abs(b.w / b.h - Crop.PHOTO) < 0.02, '4:5 crop');
  }
});
t('crop: with no face the centred 4:5 box fits the picture', () => {
  const wide = Crop.centreBox(1600, 900);
  assert.ok(wide.x >= 0 && wide.x + wide.w <= 1600 && wide.y + wide.h <= 900);
  assert.ok(Math.abs(wide.w / wide.h - Crop.PHOTO) < 0.02);
});

t('deck: a missing number shows a dash; figures use thousands separators and two decimals', () => {
  assert.strictEqual(Deck.fmt(null), '–');
  assert.strictEqual(Deck.fmt0(NaN), '–');
  assert.strictEqual(Deck.pct(undefined), '–');
  assert.strictEqual(Deck.fmt(1234.5), '1,234.50');
  assert.strictEqual(Deck.k1(12500), '12.5K');
  assert.strictEqual(Deck.pct(0.256), '25.6%');
});
t('deck: only a "Done" visa status counts as done', () => {
  assert.ok(Deck.isDone('done') && Deck.isDone('Done'));
  assert.ok(!Deck.isDone('Pending') && !Deck.isDone(null));
});

t('count sheet: month labels and category order are the dashboard\'s', () => {
  assert.strictEqual(Sheet.monthLabel('2026-11'), 'Nov 2026');
  assert.strictEqual(Sheet.CAT_ORDER[0], 'Meat & Poultry');
  assert.strictEqual(Sheet.CAT_ORDER[Sheet.CAT_ORDER.length - 1], 'Cleaning & Disposables');
});

console.log(`\n${passed} passed`);
