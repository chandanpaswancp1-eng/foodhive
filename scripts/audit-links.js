#!/usr/bin/env node
// Static link audit: nav links, page sections, the RENDER map, the hash map
// and show() targets. Reads the files only; no network. Exits 1 on any problem.
// Run: node scripts/audit-links.js
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');

const problems = [];
const bad = (msg) => problems.push(msg);

// Pages that have a section but are opened some other way (not in RENDER).
const SECTION_ONLY = new Set(['pinlock']);

// 1. RENDER map keys.
const renderStart = app.indexOf('const RENDER = {');
const renderEnd = app.indexOf('};', renderStart);
if (renderStart < 0 || renderEnd < 0) bad('RENDER map not found in public/app.js');
const renderBlock = app.slice(renderStart, renderEnd);
const renderKeys = new Set([...renderBlock.matchAll(/(\w+):\s*render\w+/g)].map((m) => m[1]));
if (renderKeys.size === 0) bad('no pages found in RENDER');

// 2. Hash map: HASH_OF renames a page's address; PAGE_OF_HASH is its inverse.
const hashBlock = app.match(/const HASH_OF = \{([^}]*)\}/);
const hashOf = {};
if (hashBlock) {
  for (const m of hashBlock[1].matchAll(/(\w+):\s*'([\w-]+)'/g)) hashOf[m[1]] = m[2];
} else bad('HASH_OF not found');
const addressOf = (page) => hashOf[page] || page;

// 3. Sections and nav links in index.html.
const sections = new Set([...html.matchAll(/id="page-([\w-]+)"/g)].map((m) => m[1]));
const navLinks = [...html.matchAll(/<a[^>]*data-page="([\w-]+)"[^>]*href="#([\w-]*)"/g)].map((m) => ({ page: m[1], hash: m[2] }));
const navLinks2 = [...html.matchAll(/<a[^>]*href="#([\w-]*)"[^>]*data-page="([\w-]+)"/g)].map((m) => ({ page: m[2], hash: m[1] }));
const nav = [...navLinks, ...navLinks2];
if (nav.length === 0) bad('no navigation links found in index.html');

const seenPages = new Set();
for (const { page, hash } of nav) {
  seenPages.add(page);
  if (!sections.has(page)) bad(`nav link "${page}" has no section id="page-${page}"`);
  if (!renderKeys.has(page)) bad(`nav link "${page}" has no RENDER entry in public/app.js`);
  if (hash !== addressOf(page)) bad(`nav link "${page}" points to #${hash}, expected #${addressOf(page)}`);
}
for (const s of sections) {
  if (!seenPages.has(s) && !SECTION_ONLY.has(s)) bad(`section page-${s} has no nav link`);
}
for (const r of renderKeys) {
  if (!sections.has(r)) bad(`RENDER entry "${r}" has no section id="page-${r}"`);
}

// 4. show('page') and show("page") targets in the code must be real pages.
const shown = new Set([...app.matchAll(/\bshow\(\s*['"]([\w-]+)['"]/g)].map((m) => m[1]));
for (const p of shown) {
  if (!renderKeys.has(p) && !sections.has(p)) bad(`show('${p}') opens a page that does not exist`);
}

// 5. Hash targets written in code (#name) that are neither a page address nor a known anchor.
const pageAddresses = new Set([...renderKeys].map(addressOf));
const hashRefs = new Set([...app.matchAll(/HASH_OF|location\.hash\s*=\s*['"]#([\w-]+)['"]|href=['"]#([\w-]+)['"]/g)].map((m) => m[1] || m[2]).filter(Boolean));
for (const h of hashRefs) {
  if (!pageAddresses.has(h) && !['top'].includes(h)) bad(`code links to #${h}, which is no page address`);
}

if (problems.length) {
  console.log(`audit-links: ${problems.length} problem(s)`);
  for (const p of problems) console.log('  - ' + p);
  process.exit(1);
}
console.log(`audit-links: ${nav.length} nav links, ${sections.size} sections, ${renderKeys.size} RENDER pages, all consistent`);
