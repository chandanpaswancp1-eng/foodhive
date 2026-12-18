// Static checks for the browser and deploy settings the security audit named.
// Reads the source only; no network.
const fs = require('fs');
const assert = require('assert');
const read = f => fs.readFileSync(__dirname + '/../' + f, 'utf8');
let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log('ok   ' + name); };

t('HSTS keeps browsers on HTTPS for at least a year', () => {
  const hsts = (read('vercel.json').match(/max-age=(\d+)/) || [])[1];
  assert.ok(Number(hsts) >= 31536000, 'max-age is ' + hsts);
});
t('every CDN script tag in index.html has a subresource integrity hash', () => {
  const tags = read('public/index.html').match(/<script src="https:\/\/cdn\.[^"]+"[^>]*>/g) || [];
  assert.ok(tags.length >= 5, 'found ' + tags.length);
  tags.forEach(tag => assert.ok(/integrity="sha384-[A-Za-z0-9+/=]+"/.test(tag) && /crossorigin="anonymous"/.test(tag), 'no hash: ' + tag.slice(0, 90)));
});
t('scripts the browser creates on demand carry a hash', () => {
  for (const f of ['public/app.js', 'public/hr-ocr.js', 'public/hr-crop.js']) {
    const s = read(f);
    assert.ok(/SRI\[src\]|el\.integrity = /.test(s), f + ' sets integrity');
  }
  const app = read('public/app.js');
  for (const u of ['exceljs@4.4.0', 'pptxgenjs@4.0.1']) {
    const i = app.indexOf(u);
    assert.ok(i > 0 && /el\.integrity = 'sha384-/.test(app.slice(i, i + 200)), u + ' has a hash');
  }
});
console.log(`\n${passed} passed`);
