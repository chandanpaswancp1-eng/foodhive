/* Reads a staff document picture on the device (Staff Documents upload).
   Shared rules, tested in Node (scripts/test-hr.js): parseMrz, findDates,
   classify, matchPerson, nationality names. In the browser, FHOcr.read()
   runs tesseract.js (OCR in a Web Worker; engine and English data come from
   jsdelivr / tessdata the first time, then the browser cache) and, for PDFs,
   pdf.js to draw page 1. The picture and the text read from it never leave
   the browser: the caller keeps only type, dates, the matched person,
   nationality and the last 4 characters of a document number. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHOcr = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const DAY = 86400000;
  const pad2 = n => String(n).padStart(2, '0');
  const iso = (y, m, d) => {
    const t = Date.UTC(y, m - 1, d), x = new Date(t);
    return x.getUTCFullYear() === y && x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? `${y}-${pad2(m)}-${pad2(d)}` : null;
  };

  // ---------- machine-readable zone (ICAO 9303) ----------
  const val = c => (c === '<' ? 0 : /[0-9]/.test(c) ? +c : c.charCodeAt(0) - 55);
  const check = s => String([...s].reduce((a, c, i) => a + val(c) * [7, 3, 1][i % 3], 0) % 10);
  const TO_NUM = { O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', S: '5', B: '8', G: '6', T: '7' };
  const TO_ALPHA = { 0: 'O', 1: 'I', 2: 'Z', 5: 'S', 8: 'B', 6: 'G' };
  const num = s => s.replace(/[A-Z]/g, c => TO_NUM[c] || c);
  const alpha = s => s.replace(/[0-9]/g, c => TO_ALPHA[c] || c);
  const mrzLine = l => l.toUpperCase().replace(/[«‹(]/g, '<').replace(/\s+/g, '').replace(/[^A-Z0-9<]/g, '');
  const fit = (l, n) => (l.length >= n ? l.slice(0, n) : l + '<'.repeat(n - l.length));
  const ymd = (s, kind) => {
    if (!/^\d{6}$/.test(s)) return null;
    const yy = +s.slice(0, 2), now = new Date().getUTCFullYear() % 100;
    const y = kind === 'birth' ? (yy > now ? 1900 + yy : 2000 + yy) : 2000 + yy;
    return iso(y, +s.slice(2, 4), +s.slice(4, 6));
  };
  // The < filler is often read as K, L or C: drop a tail made only of those after a <.
  const names = s => { const [sur, giv = ''] = alpha(s).replace(/<[<KLC]{2,}$/, '').split('<<'); return { surname: sur.replace(/<+/g, ' ').trim(), given: giv.replace(/<+/g, ' ').trim() }; };
  const last4 = s => s.replace(/</g, '').slice(-4);
  function parseMrz(text) {
    // Machine-readable lines: 26+ characters of A–Z, 0–9 and <; a full ID-card
    // first line may have no < at all.
    const lines = String(text || '').split(/\r?\n/).map(mrzLine).filter(l => l.length >= 26 && (/</.test(l) || (l.length <= 46 && /\d{6}/.test(l))));
    // Passport (TD3): two lines of 44, the first starting with P.
    for (let i = 0; i + 1 < lines.length; i++) {
      if (!/^P[A-Z<]/.test(lines[i]) || lines[i].length < 38) continue;
      const a = fit(lines[i], 44), b = fit(lines[i + 1], 44);
      const doc = b.slice(0, 9), dn = num(b.slice(9, 10)), nat = alpha(b.slice(10, 13));
      const birth = num(b.slice(13, 19)), bc = num(b.slice(19, 20)), exp = num(b.slice(21, 27)), ec = num(b.slice(27, 28));
      const n = names(a.slice(5));
      const checks = [check(doc) === dn, check(birth) === bc, check(exp) === ec];
      return { kind: 'passport', country: alpha(a.slice(2, 5)).replace(/</g, ''), nationality: nat.replace(/</g, ''), surname: n.surname, given: n.given, birth: ymd(birth, 'birth'), expiry: ymd(exp, 'expiry'), sex: b.slice(20, 21).replace('<', ''), docLast4: last4(doc), checksOk: checks.every(Boolean), checks };
    }
    // ID card / residence card (TD1): three lines of 30.
    for (let i = 0; i + 2 < lines.length; i++) {
      if (!/^[ICA][A-Z<]/.test(lines[i]) || !/^\w{6}/.test(lines[i + 1])) continue;
      const a = fit(lines[i], 30), b = fit(lines[i + 1], 30), c = fit(lines[i + 2], 30);
      const doc = a.slice(5, 14), dn = num(a.slice(14, 15)), opt = a.slice(15, 30);
      const birth = num(b.slice(0, 6)), bc = num(b.slice(6, 7)), exp = num(b.slice(8, 14)), ec = num(b.slice(14, 15));
      if (!/^\d{6}$/.test(birth) || !/^\d{6}$/.test(exp)) continue;
      const n = names(c);
      const country = alpha(a.slice(2, 5)).replace(/</g, '');
      const optDigits = num(opt).replace(/[^0-9]/g, '');
      const checks = [check(doc) === dn, check(birth) === bc, check(exp) === ec];
      // A UAE Emirates ID carries its 784-… number in the optional field.
      const isEid = country === 'ARE' && /^I/.test(a);
      return { kind: isEid ? 'eid' : 'idcard', country, nationality: alpha(b.slice(15, 18)).replace(/</g, ''), surname: n.surname, given: n.given, birth: ymd(birth, 'birth'), expiry: ymd(exp, 'expiry'), sex: b.slice(7, 8).replace('<', ''), docLast4: isEid && /^784\d{12}/.test(optDigits) ? optDigits.slice(11, 15) : last4(doc), checksOk: checks.every(Boolean), checks };
    }
    return null;
  }

  // ---------- printed dates ----------
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
  const DATE_RES = [
    { re: /\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})\b/g, f: m => iso(+m[3], +m[2], +m[1]) },
    { re: /\b(\d{4})[\/.\-](\d{1,2})[\/.\-](\d{1,2})\b/g, f: m => iso(+m[1], +m[2], +m[3]) },
    { re: /\b(\d{1,2})[\s\-\/]*(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*[\s\-\/,]*(\d{4}|\d{2})\b/gi, f: m => iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], MON[m[2].toLowerCase()], +m[1]) },
    { re: /\b(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})\b/gi, f: m => iso(+m[3], MON[m[1].toLowerCase()], +m[2]) }
  ];
  const datesIn = s => { const out = []; DATE_RES.forEach(({ re, f }) => { re.lastIndex = 0; let m; while ((m = re.exec(s))) { const d = f(m); if (d) out.push({ d, at: m.index }); } }); return out.sort((a, b) => a.at - b.at).map(x => x.d); };
  const EXP_LBL = /(expir|valid\s*(until|till|to|thru)|date\s*of\s*expiry|expiry|exp\.?\s*date|end\s*date|valid\s*up\s*to)/i;
  const ISS_LBL = /(date\s*of\s*issue|issue\s*date|issued\s*(on|date)?|date\s*issued|start\s*date|effective)/i;
  const BIRTH_LBL = /(birth|d\.?o\.?b)/i;
  // { issued, expiry, all } from printed text, as of asOf (YYYY-MM-DD).
  function findDates(text, asOf) {
    const lines = String(text || '').split(/\r?\n/);
    let issued = null, expiry = null;
    const all = [];
    const birthCut = String(+asOf.slice(0, 4) - 15) + asOf.slice(4);
    lines.forEach((l, i) => {
      const here = datesIn(l);
      here.forEach(d => all.push(d));
      const nextDates = () => (here.length ? here : datesIn(lines[i + 1] || ''));
      if (BIRTH_LBL.test(l) && !EXP_LBL.test(l) && !ISS_LBL.test(l)) return;
      // A line may carry both labels ("Issue Date 01/02/2025 Expiry Date 01/02/2027").
      if (EXP_LBL.test(l) && ISS_LBL.test(l) && here.length >= 2) {
        const ei = l.search(EXP_LBL), ii = l.search(ISS_LBL);
        if (!issued) issued = ii < ei ? here[0] : here[1];
        if (!expiry) expiry = ii < ei ? here[1] : here[0];
        return;
      }
      if (!expiry && EXP_LBL.test(l)) { const d = nextDates(); if (d.length) expiry = d[d.length - 1]; }
      else if (!issued && ISS_LBL.test(l)) { const d = nextDates(); if (d.length) issued = d[0]; }
    });
    const usable = [...new Set(all)].filter(d => d > birthCut).sort();
    if (!expiry) { const f = usable.filter(d => d > asOf); if (f.length) expiry = f[f.length - 1]; }
    if (!issued) { const p = usable.filter(d => d <= asOf && (!expiry || d < expiry)); if (p.length) issued = p[p.length - 1]; }
    if (issued && issued <= birthCut) issued = null;
    if (issued && expiry && issued >= expiry) issued = null;
    return { issued, expiry, all: [...new Set(all)].sort() };
  }

  // ---------- what kind of document ----------
  const KEYS = [
    ['passport', /\bpass\s?port\b|passeport|جواز/i, 3],
    ['eid', /identity\s*card|emirates\s*id|resident\s*identity|\bid\s*number\b|بطاقة\s*الهوية|الهوية/i, 3],
    ['visa', /residence|entry\s*permit|\bvisa\b|residency|إقامة|تأشيرة/i, 2],
    ['labour', /work\s*permit|labou?r\s*card|mohre|ministry\s*of\s*human\s*resources|labou?r\s*contract|بطاقة\s*عمل|تصريح\s*عمل/i, 3],
    ['insurance', /insurance|policy\s*(no|number)|\bdaman\b|member\s*(id|no)|card\s*holder|network|تأمين/i, 2],
    ['contract', /employment\s*(contract|agreement)|offer\s*letter|terms\s*of\s*employment|probation\s*period|basic\s*salary|عقد\s*عمل/i, 2]
  ];
  // { type, confidence 0–1, why }.
  function classify(text, mrz, { isImage = true } = {}) {
    const t = String(text || '');
    if (mrz && mrz.kind === 'passport') return { type: 'passport', confidence: mrz.checksOk ? 0.98 : 0.8, why: 'passport machine-readable lines' };
    if (mrz && mrz.kind === 'eid') return { type: 'eid', confidence: mrz.checksOk ? 0.97 : 0.8, why: 'Emirates ID machine-readable lines' };
    const letters = (t.match(/[A-Za-z؀-ۿ]/g) || []).length;
    const scores = KEYS.map(([type, re, w]) => ({ type, s: (t.match(new RegExp(re.source, 'gi')) || []).length * w })).sort((a, b) => b.s - a.s);
    if (isImage && letters < 25 && !scores[0].s && !mrz) return { type: 'photo', confidence: letters < 8 ? 0.8 : 0.55, why: 'picture with almost no text' };
    if (mrz && mrz.kind === 'idcard') scores.unshift({ type: 'visa', s: 4 });
    const [a, b] = scores;
    if (!a || !a.s) return { type: 'other', confidence: 0.2, why: 'no known wording found' };
    const conf = Math.min(0.92, 0.45 + 0.1 * a.s - (b ? 0.08 * b.s : 0));
    return { type: a.type, confidence: Math.max(0.3, conf), why: 'wording on the document' };
  }

  // ---------- who it belongs to ----------
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z ]+/g, ' ').trim();
  const toks = s => norm(s).split(/\s+/).filter(w => w.length >= 2);
  function near(a, b) {
    if (a === b) return true;
    if (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a))) return true;
    if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, e = 0; // one typo
    while (i < a.length && j < b.length) { if (a[i] === b[j]) { i++; j++; continue; } if (++e > 1) return false; if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; } }
    return e + (a.length - i) + (b.length - j) <= 1;
  }
  // Best roster person for the names read; null when unsure or two fit equally.
  function matchPerson(staff, nameText) {
    const read = toks(nameText);
    if (!read.length) return null;
    const scored = (staff || []).map(p => {
      const mine = toks(`${p.firstName || ''} ${p.lastName || ''}`);
      if (!mine.length) return { p, score: 0 };
      const hit = mine.filter(w => read.some(r => near(r, w))).length;
      return { p, score: hit / mine.length, hit };
    }).filter(x => x.hit).sort((a, b) => b.score - a.score || b.hit - a.hit);
    const [a, b] = scored;
    if (!a || a.score < 0.5) return null;
    if (b && b.score >= a.score - 0.15 && b.hit >= a.hit) return null;
    return { id: a.p.id, score: a.score };
  }

  // ---------- nationality ----------
  const NAT = { IND: ['India', 'Indian'], PAK: ['Pakistan', 'Pakistani'], NPL: ['Nepal', 'Nepali'], PHL: ['Philippines', 'Filipino'], BGD: ['Bangladesh', 'Bangladeshi'], LKA: ['Sri Lanka', 'Sri Lankan'], UGA: ['Uganda', 'Ugandan'], KEN: ['Kenya', 'Kenyan'], EGY: ['Egypt', 'Egyptian'], ARE: ['United Arab Emirates', 'Emirati'], NGA: ['Nigeria', 'Nigerian'], GHA: ['Ghana', 'Ghanaian'], ETH: ['Ethiopia', 'Ethiopian'], CMR: ['Cameroon', 'Cameroonian'], MAR: ['Morocco', 'Moroccan'], TUN: ['Tunisia', 'Tunisian'], SDN: ['Sudan', 'Sudanese'], JOR: ['Jordan', 'Jordanian'], SYR: ['Syria', 'Syrian'], LBN: ['Lebanon', 'Lebanese'], YEM: ['Yemen', 'Yemeni'], AFG: ['Afghanistan', 'Afghan'], MMR: ['Myanmar', 'Burmese'], IDN: ['Indonesia', 'Indonesian'], CHN: ['China', 'Chinese'], GBR: ['United Kingdom', 'British'], USA: ['United States', 'American'], ZWE: ['Zimbabwe', 'Zimbabwean'], TZA: ['Tanzania', 'Tanzanian'], RWA: ['Rwanda', 'Rwandan'], BTN: ['Bhutan', 'Bhutanese'], VNM: ['Vietnam', 'Vietnamese'], THA: ['Thailand', 'Thai'], SOM: ['Somalia', 'Somali'], ERI: ['Eritrea', 'Eritrean'], ZMB: ['Zambia', 'Zambian'], MWI: ['Malawi', 'Malawian'], SLE: ['Sierra Leone', 'Sierra Leonean'], IRN: ['Iran', 'Iranian'], IRQ: ['Iraq', 'Iraqi'], OMN: ['Oman', 'Omani'], SAU: ['Saudi Arabia', 'Saudi'] };
  const nationalityName = code => (NAT[code] ? NAT[code][1] : null);
  // Does a roster nationality ("Indian", "India") mean this ICAO code?
  const sameNationality = (text, code) => !!NAT[code] && NAT[code].some(n => norm(n) === norm(text) || norm(text).startsWith(norm(n).slice(0, 5)));

  // ---------- the whole reading, from OCR text ----------
  // { type, confidence, why, mrz, issued, expiry, name, nationality, person, last4 }
  function interpret(text, { staff = [], asOf, isImage = true, fileName = '' } = {}) {
    const mrz = parseMrz(text);
    const cls = classify(text, mrz, { isImage });
    const dates = findDates(text, asOf);
    const name = mrz ? `${mrz.given} ${mrz.surname}`.trim() : '';
    let person = name ? matchPerson(staff, name) : null;
    if (!person) {
      // Printed names: try each line that looks like words only.
      const cands = String(text || '').split(/\r?\n/).map(l => l.replace(/^[^:]{0,25}:\s*/, '').trim()).filter(l => /^[A-Za-z .,'-]{5,60}$/.test(l));
      for (const l of cands) { const m = matchPerson(staff, l); if (m && (!person || m.score > person.score)) person = m; }
      if (!person && fileName) person = matchPerson(staff, fileName.replace(/\.[^.]+$/, '').replace(/[_\-.]+/g, ' '));
    }
    return {
      type: cls.type, confidence: cls.confidence, why: cls.why, mrz,
      issued: dates.issued, expiry: (mrz && mrz.expiry) || dates.expiry, name: name || null,
      nationality: mrz && mrz.nationality ? mrz.nationality : null,
      person, last4: mrz ? mrz.docLast4 : null, checksOk: mrz ? mrz.checksOk : null
    };
  }

  // ---------- browser: OCR engine ----------
  // Subresource integrity: the browser refuses a CDN file whose bytes changed.
  const SRI = {
    'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js': 'sha384-/1qUCSGwTur9vjf/z9lmu/eCUYbpOTgSjmpbMQZ1/CtX2v/WcAIKqRv+U1DUCG6e',
    'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js': 'sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F',
  };
  const TESS = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js';
  const PDFJS_WORKER = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
  const scripts = {};
  const loadScript = src => scripts[src] || (scripts[src] = new Promise((ok, fail) => {
    const el = document.createElement('script'); el.src = src; el.async = true; if (SRI[src]) { el.integrity = SRI[src]; el.crossOrigin = 'anonymous'; }
    el.onload = ok; el.onerror = () => { delete scripts[src]; fail(new Error('Could not load the document reader')); };
    document.head.appendChild(el);
  }));
  let worker = null, progressCb = null;
  async function engine() {
    if (worker) return worker;
    worker = (async () => {
      await loadScript(TESS);
      return self.Tesseract.createWorker('eng', 1, { logger: m => { if (progressCb && m.status === 'recognizing text') progressCb(m.progress); } });
    })();
    worker.catch(() => { worker = null; });
    return worker;
  }
  // A canvas of the picture, grey and about 2000 px wide (OCR reads that best).
  async function toCanvas(file) {
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
    let src;
    if (isPdf) {
      await loadScript(PDFJS);
      self.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
      const pdf = await self.pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
      const page = await pdf.getPage(1);
      const v = page.getViewport({ scale: 1 });
      const k = 2000 / Math.max(v.width, v.height);
      const vp = page.getViewport({ scale: k });
      src = document.createElement('canvas'); src.width = vp.width; src.height = vp.height;
      await page.render({ canvasContext: src.getContext('2d'), viewport: vp }).promise;
    } else {
      src = await new Promise((ok, fail) => { const img = new Image(), u = URL.createObjectURL(file); img.onload = () => { URL.revokeObjectURL(u); ok(img); }; img.onerror = () => { URL.revokeObjectURL(u); fail(new Error('Not a readable picture')); }; img.src = u; });
    }
    const w = src.naturalWidth || src.width, h = src.naturalHeight || src.height;
    const k = Math.min(2.5, 2000 / Math.max(w, h));
    const cv = document.createElement('canvas'); cv.width = Math.round(w * k); cv.height = Math.round(h * k);
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
    g.filter = 'grayscale(1) contrast(1.25)'; g.drawImage(src, 0, 0, cv.width, cv.height);
    return { canvas: cv, isPdf };
  }
  // Read one file: OCR text, then a second pass on the lower part with the
  // machine-readable character set when no MRZ was found in the first.
  async function read(file, { staff, asOf, onProgress } = {}) {
    const { canvas, isPdf } = await toCanvas(file);
    const w = await engine();
    progressCb = p => onProgress && onProgress(p * 0.8);
    const first = await w.recognize(canvas);
    let text = first.data.text || '';
    if (!parseMrz(text) && /passport|identity|resident|P<|<</i.test(text)) {
      progressCb = p => onProgress && onProgress(0.8 + p * 0.2);
      await w.setParameters({ tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<' });
      try {
        const top = Math.round(canvas.height * 0.55);
        const r2 = await w.recognize(canvas, { rectangle: { left: 0, top, width: canvas.width, height: canvas.height - top } });
        if (parseMrz(r2.data.text)) text += '\n' + r2.data.text;
      } finally { await w.setParameters({ tessedit_char_whitelist: '' }); }
    }
    progressCb = null;
    if (onProgress) onProgress(1);
    return interpret(text, { staff, asOf, isImage: !isPdf, fileName: file.name });
  }

  return { parseMrz, findDates, classify, matchPerson, interpret, check, nationalityName, sameNationality, NAT, read, DAY };
});
