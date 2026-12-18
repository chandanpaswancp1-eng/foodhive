/* FoodHive auto-crop for Staff Documents (#hrdocs), on the device only.
 * Documents: find the card or page outline, straighten it to a flat
 * rectangle, colours and quality as taken (OpenCV.js). Staff photos: a
 * passport-style 4:5 head-and-shoulders crop around the largest face
 * (MediaPipe face detector). Both engines load from jsdelivr / Google's model
 * store on first use; pictures never leave the browser.
 * The geometry (orderCorners, quadArea, isPlausibleQuad, targetSize,
 * faceBox) is plain and tested in scripts/test-hr.js. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHCrop = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Subresource integrity for the OpenCV script (the browser refuses changed bytes).
  const SRI = { 'https://cdn.jsdelivr.net/npm/@techstark/opencv-js@4.10.0-release.1/dist/opencv.js': 'sha384-XsTfGA62I8LzqS3D7IcgiSOCrJuECWLcg4s1M0AnrkDCcJ8lXX+j+qdg+o6t7KZa' };
  const OPENCV = 'https://cdn.jsdelivr.net/npm/@techstark/opencv-js@4.10.0-release.1/dist/opencv.js';
  const MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
  const FACE_MODEL = 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';
  const ID1 = 85.6 / 54, A4 = 297 / 210; // card and page aspect (long ÷ short)
  const PHOTO = 4 / 5; // width ÷ height of a staff photo

  // ---------- geometry ----------
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  // Top-left, top-right, bottom-right, bottom-left.
  function orderCorners(pts) {
    const p = pts.map(q => ({ x: q.x, y: q.y }));
    const by = f => p.slice().sort((a, b) => f(a) - f(b));
    const tl = by(q => q.x + q.y)[0], br = by(q => -(q.x + q.y))[0];
    const tr = by(q => -(q.x - q.y))[0], bl = by(q => q.x - q.y)[0];
    return [tl, tr, br, bl];
  }
  function quadArea(q) {
    let s = 0;
    for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; s += a.x * b.y - b.x * a.y; }
    return Math.abs(s) / 2;
  }
  // A real card or page outline: big enough, not the picture's own border,
  // convex, with corners between 45° and 135°.
  function isPlausibleQuad(q, w, h) {
    if (!q || q.length !== 4) return false;
    const a = quadArea(q), all = w * h;
    if (a < 0.2 * all || a > 0.985 * all) return false;
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const p0 = q[(i + 3) % 4], p1 = q[i], p2 = q[(i + 1) % 4];
      const v1 = { x: p0.x - p1.x, y: p0.y - p1.y }, v2 = { x: p2.x - p1.x, y: p2.y - p1.y };
      const cross = v1.x * v2.y - v1.y * v2.x;
      const s = Math.sign(cross);
      if (!s || (sign && s !== sign)) return false;
      sign = s;
      const cos = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y));
      const ang = Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI;
      if (ang < 45 || ang > 135) return false;
    }
    return true;
  }
  // Output size of a straightened outline: its measured size (never enlarged,
  // long side at most 2400 px), shape snapped to a card (ID-1) or A4 when close.
  function targetSize(q) {
    const [tl, tr, br, bl] = q;
    const w = (dist(tl, tr) + dist(bl, br)) / 2, h = (dist(tl, bl) + dist(tr, br)) / 2;
    const land = w >= h;
    let r = land ? w / h : h / w;
    let snap = null;
    if (Math.abs(r - ID1) < 0.12) { r = ID1; snap = 'card'; } else if (Math.abs(r - A4) < 0.08) { r = A4; snap = 'a4'; }
    const long = Math.round(Math.min(2400, Math.max(w, h)));
    const short = Math.round(long / r);
    return land ? { w: long, h: short, snap } : { w: short, h: long, snap };
  }
  // Passport-style 4:5 crop around a face { x, y, w, h }, inside a w×h picture.
  function faceBox(face, W, H) {
    let cw = face.w * 2.2, ch = cw / PHOTO;
    const cx = face.x + face.w / 2, cy = face.y + face.h / 2;
    if (cw > W) { cw = W; ch = cw / PHOTO; }
    if (ch > H) { ch = H; cw = ch * PHOTO; }
    let x = cx - cw / 2, y = cy - ch * 0.42; // face centre a little above the middle
    x = Math.max(0, Math.min(W - cw, x)); y = Math.max(0, Math.min(H - ch, y));
    return { x: Math.round(x), y: Math.round(y), w: Math.round(cw), h: Math.round(ch) };
  }
  // No face found: the largest centred 4:5 box.
  function centreBox(W, H) {
    let cw = W, ch = cw / PHOTO;
    if (ch > H) { ch = H; cw = ch * PHOTO; }
    return { x: Math.round((W - cw) / 2), y: Math.round((H - ch) / 2), w: Math.round(cw), h: Math.round(ch) };
  }

  // ---------- engines (browser) ----------
  const scripts = {};
  const loadScript = src => scripts[src] || (scripts[src] = new Promise((ok, fail) => {
    const el = document.createElement('script'); el.src = src; el.async = true; if (SRI[src]) { el.integrity = SRI[src]; el.crossOrigin = 'anonymous'; }
    el.onload = ok; el.onerror = () => { delete scripts[src]; fail(new Error('Could not load the cropper')); };
    document.head.appendChild(el);
  }));
  // OpenCV's Emscripten module has a then() that resolves to itself: awaiting
  // it, or returning it from an async function, loops forever and freezes the
  // page. So wait for its ready signal and hand it back wrapped ({ cv }).
  let cvReady = null;
  function opencvBox() {
    if (cvReady) return cvReady;
    cvReady = (async () => {
      await loadScript(OPENCV);
      let mod = self.cv;
      if (typeof mod === 'function' && !mod.Mat) mod = mod(); // factory build
      await new Promise((ok, fail) => {
        if (mod && mod.Mat) return ok();
        const prev = mod && mod.onRuntimeInitialized;
        if (mod) mod.onRuntimeInitialized = () => { if (prev) prev(); ok(); };
        const t0 = Date.now();
        const poll = setInterval(() => {
          const m = self.cv && self.cv.Mat ? self.cv : mod && mod.Mat ? mod : null;
          if (m) { mod = m; clearInterval(poll); ok(); } else if (Date.now() - t0 > 60000) { clearInterval(poll); fail(new Error('The cropper did not start')); }
        }, 100);
      });
      return { cv: mod };
    })();
    cvReady.catch(() => { cvReady = null; });
    return cvReady;
  }
  let faceReady = null;
  function faces() {
    if (faceReady) return faceReady;
    faceReady = (async () => {
      const mp = await import(/* webpackIgnore: true */ MP + '/vision_bundle.mjs');
      const fs = await mp.FilesetResolver.forVisionTasks(MP + '/wasm');
      return mp.FaceDetector.createFromOptions(fs, { baseOptions: { modelAssetPath: FACE_MODEL, delegate: 'CPU' }, runningMode: 'IMAGE', minDetectionConfidence: 0.5 });
    })();
    faceReady.catch(() => { faceReady = null; });
    return faceReady;
  }

  // ---------- pictures ----------
  const canvasOf = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  async function loadImage(file) {
    return new Promise((ok, fail) => {
      const img = new Image(), u = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(u); ok(img); };
      img.onerror = () => { URL.revokeObjectURL(u); fail(new Error('Not a readable picture')); };
      img.src = u;
    });
  }
  // The picture as a canvas, long side at most `max` px, turned by `rot` × 90°.
  async function toCanvas(src, max = 2400, rot = 0) {
    const img = src instanceof HTMLCanvasElement ? src : await loadImage(src);
    const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
    const k = Math.min(1, max / Math.max(w0, h0));
    const w = Math.round(w0 * k), h = Math.round(h0 * k);
    const turn = ((rot % 4) + 4) % 4;
    const c = turn % 2 ? canvasOf(h, w) : canvasOf(w, h);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.translate(c.width / 2, c.height / 2); g.rotate(turn * Math.PI / 2);
    g.drawImage(img, -w / 2, -h / 2, w, h);
    return c;
  }
  // JPEG at high quality, stepping down only to stay under the 3 MB upload limit.
  const jpeg = (c, q) => new Promise(ok => c.toBlob(ok, 'image/jpeg', q));
  async function toBlob(c, q = 0.95) {
    let b = await jpeg(c, q);
    for (const lower of [0.9, 0.85, 0.8]) { if (b.size <= 2.8 * 1048576 || lower >= q) break; b = await jpeg(c, lower); }
    return b;
  }

  // Find the outline of a card or page. Corners are in `canvas` pixels.
  async function findDocument(canvas) {
    const { cv } = await opencvBox(); // never return cv from an async function
    const k = Math.min(1, 900 / Math.max(canvas.width, canvas.height));
    const small = canvasOf(Math.round(canvas.width * k), Math.round(canvas.height * k));
    small.getContext('2d').drawImage(canvas, 0, 0, small.width, small.height);
    const src = cv.imread(small), gray = new cv.Mat(), blur = new cv.Mat(), edges = new cv.Mat();
    const W = small.width, H = small.height;
    let best = null;
    try {
      cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
      cv.GaussianBlur(gray, blur, new cv.Size(5, 5), 0);
      const tries = [[30, 90], [50, 150], [75, 200]];
      for (const [lo, hi] of tries) {
        cv.Canny(blur, edges, lo, hi);
        const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5));
        cv.dilate(edges, edges, kernel); kernel.delete();
        const contours = new cv.MatVector(), hier = new cv.Mat();
        cv.findContours(edges, contours, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
        for (let i = 0; i < contours.size(); i++) {
          const c = contours.get(i);
          const peri = cv.arcLength(c, true);
          const ap = new cv.Mat();
          cv.approxPolyDP(c, ap, 0.02 * peri, true);
          if (ap.rows === 4) {
            const q = orderCorners([0, 1, 2, 3].map(j => ({ x: ap.data32S[j * 2], y: ap.data32S[j * 2 + 1] })));
            if (isPlausibleQuad(q, W, H)) { const a = quadArea(q); if (!best || a > best.area) best = { q, area: a }; }
          }
          ap.delete(); c.delete();
        }
        contours.delete(); hier.delete();
        if (best) break;
      }
    } finally { [src, gray, blur, edges].forEach(m => m.delete()); }
    if (!best) return null;
    return { corners: best.q.map(p => ({ x: p.x / k, y: p.y / k })), share: best.area / (W * H) };
  }
  // Straighten the outline. Colours are left exactly as taken.
  async function straighten(canvas, corners) {
    const { cv } = await opencvBox(); // never return cv from an async function
    const q = orderCorners(corners);
    const size = targetSize(q);
    const src = cv.imread(canvas), out = new cv.Mat();
    const from = cv.matFromArray(4, 1, cv.CV_32FC2, q.flatMap(p => [p.x, p.y]));
    const to = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, size.w, 0, size.w, size.h, 0, size.h]);
    const M = cv.getPerspectiveTransform(from, to);
    try {
      cv.warpPerspective(src, out, M, new cv.Size(size.w, size.h), cv.INTER_LANCZOS4, cv.BORDER_REPLICATE);
      const c = canvasOf(size.w, size.h);
      cv.imshow(c, out);
      return { canvas: c, snap: size.snap };
    } finally { [src, out, from, to, M].forEach(m => m.delete()); }
  }
  const copyOf = canvas => { const c = canvasOf(canvas.width, canvas.height); c.getContext('2d').drawImage(canvas, 0, 0); return c; };
  async function findFace(canvas) {
    const det = await faces();
    const r = det.detect(canvas);
    const list = (r.detections || []).map(x => ({ x: x.boundingBox.originX, y: x.boundingBox.originY, w: x.boundingBox.width, h: x.boundingBox.height, score: (x.categories && x.categories[0] && x.categories[0].score) || 0 }));
    list.sort((a, b) => b.w * b.h - a.w * a.h);
    return list[0] || null;
  }
  function cutBox(canvas, b, maxLong = 2000) {
    const k = Math.min(1, maxLong / Math.max(b.w, b.h));
    const c = canvasOf(Math.round(b.w * k), Math.round(b.h * k));
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
    g.drawImage(canvas, b.x, b.y, b.w, b.h, 0, 0, c.width, c.height);
    return c;
  }

  // ---------- what the upload form calls ----------
  // auto(file, 'document' | 'photo', { rot }) → { kind, source (canvas, the
  // turned original), canvas (the crop), corners | box, confidence, note }.
  async function auto(file, kind, { rot = 0 } = {}) {
    const source = await toCanvas(file, 3000, rot);
    if (kind === 'photo') {
      let face = null;
      try { face = await findFace(source); } catch (e) { /* no detector: centre crop */ }
      const box = face ? faceBox(face, source.width, source.height) : centreBox(source.width, source.height);
      return { kind, source, box, canvas: cutBox(source, box), confidence: face ? Math.max(0.6, face.score) : 0, note: face ? 'Cropped to the face' : 'No face found: centred crop' };
    }
    const found = await findDocument(source);
    if (!found) return { kind, source, corners: null, canvas: copyOf(source), confidence: 0, note: 'No edges found: kept as taken' };
    const s = await straighten(source, found.corners);
    return { kind, source, corners: found.corners, canvas: s.canvas, confidence: Math.min(0.95, 0.6 + found.share / 2), note: `Cropped and straightened${s.snap === 'card' ? ' (card size)' : s.snap === 'a4' ? ' (A4)' : ''}` };
  }
  // The crop from corners or a box the user set in the editor.
  async function apply(source, kind, shape) {
    if (kind === 'photo') return { canvas: cutBox(source, shape) };
    return shape ? straighten(source, shape) : { canvas: copyOf(source) };
  }

  return { orderCorners, quadArea, isPlausibleQuad, targetSize, faceBox, centreBox, auto, apply, toCanvas, toBlob, PHOTO, ID1, A4 };
});
