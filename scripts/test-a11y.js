// Guards the accessibility rules from the batch 3 audit. Reads the source,
// so it fails if someone brings back what was removed.
const fs = require('fs');
const assert = require('assert');
const css = fs.readFileSync(__dirname + '/../public/style.css', 'utf8');
const app = fs.readFileSync(__dirname + '/../public/app.js', 'utf8');
let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log('ok   ' + name); };

t('no control removes its keyboard focus ring', () => {
  assert.ok(!/outline:\s*none/.test(css), 'style.css still hides an outline');
});
t('table headers are column headers (scope="col")', () => {
  assert.strictEqual((app.match(/<th>/g) || []).length, 0, 'a bare <th> is left');
});
t('body text is not the low-contrast amber', () => {
  assert.ok(!/(?<![-\w])color:\s*#b38600/.test(css), 'amber used as text colour');
});
t('charts are named images for screen readers', () => {
  assert.ok(app.includes("setAttribute('role', 'img')"), 'chart role missing');
  assert.ok(app.includes("setAttribute('aria-label'"), 'chart label missing');
});
t('icon-only buttons have accessible names', () => {
  assert.ok(app.includes('aria-label="Remove row"'));
  assert.ok(app.includes('aria-label="Previous slide"'));
});
t('small row icons are finger-sized on touch screens', () => {
  assert.ok(/@media \(pointer: coarse\)[^}]*\.fe-ico[^}]*min-height:\s*28px/.test(css));
});
t('PIN errors are announced', () => {
  assert.ok(app.includes('id="pinMsg" role="alert"'));
});
t('one number locale, used everywhere', () => {
  assert.strictEqual((app.match(/'en-US'/g) || []).length, 1, 'only the LOCALE constant names en-US');
});
console.log(`\n${passed} passed`);
