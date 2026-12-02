// Larder – read the best-before date from the pack with the camera (OCR).
// Text recognition: the browser's own TextDetector when available, otherwise
// Tesseract.js, loaded from jsDelivr only the first time "Scan date" is used.
(function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // Date parsing: OCR text -> candidate dates, best first.
  // ---------------------------------------------------------------------------
  const MONTHS = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAJ: 5, MAY: 5, JUN: 6, JUL: 7, AUG: 8,
    SEP: 9, OKT: 10, OCT: 10, NOV: 11, DEC: 12, DES: 12 };
  const MON = '(JAN|FEB|MAR|APR|MAJ|MAY|JUN|JUL|AUG|SEP|OKT|OCT|NOV|DEC|DES)[A-Z]*\\.?';
  // "Bäst före", "Best before", "BF", "Use by", "Sista förbrukningsdag", "MHD", Finnish/Danish/Norwegian too.
  const KEYWORD = /(B[ÄA]ST\s*F[ÖO]RE|BEST\s*BEFORE|BEST\s*BY|BEST\s*F[ØÖO]R|BEDST\s*F[ØÖO]R|\bBF\b|\bBBE\b|\bBB\b|\bEXP|USE\s*BY|SISTA\s*F[ÖO]RBRUKNINGS|F[ÖO]RBRUKA\s*F[ÖO]RE|\bMHD\b|MINDESTENS|PARASTA\s*ENNEN|HOLDBAR)/g;
  const DIGITISH = { O: '0', Q: '0', D: '0', I: '1', L: '1', '|': '1', '!': '1', S: '5', Z: '2', B: '8', G: '6' };

  function normalize(raw) {
    let s = String(raw || '').toUpperCase().replace(/[‐-―]/g, '-');
    // Comma between digits is a misread dot.
    s = s.replace(/(\d),(?=\d)/g, '$1.');
    // Common OCR letter-for-digit swaps, only where a letter sits among digits.
    for (let k = 0; k < 3; k++) {
      s = s.replace(/([\d.\/-])([OQDIL|!SZBG])(?=\d|[.\/-]\d)/g, (m, a, c) => a + DIGITISH[c])
           .replace(/(^|[^A-ZÅÄÖ])([OQDIL|!SZBG])(?=\d)/g, (m, a, c) => a + DIGITISH[c]);
    }
    // "12 . 03 . 2027" -> "12.03.2027"
    s = s.replace(/(\d)\s*([.\/-])\s*(?=\d)/g, '$1$2');
    return s;
  }

  function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
  function iso(y, m, d) { return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0'); }
  function realDate(y, m, d) {
    if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
    const t = new Date(y, m - 1, d);
    return (t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d) ? t : null;
  }
  function fullYear(y) { y = +y; return y < 100 ? 2000 + y : y; }
  function lastDay(y, m) { return new Date(y, m, 0).getDate(); }

  function parseDates(text, today) {
    today = startOfDay(today || new Date());
    const s = normalize(text);
    const min = new Date(today); min.setDate(min.getDate() - 400);
    const max = new Date(today); max.setFullYear(max.getFullYear() + 10);
    const kwAt = [];
    let km; KEYWORD.lastIndex = 0;
    while ((km = KEYWORD.exec(s))) kwAt.push(km.index + km[0].length);

    const taken = [], found = new Map();
    const overlaps = (a, b) => taken.some(([x, y]) => a < y && b > x);

    function add(y, m, d, start, end, base, kind) {
      const t = realDate(y, m, d);
      if (!t || t < min || t > max) return false;
      let score = base;
      if (kwAt.some(k => start >= k - 2 && start - k <= 30)) score += 3;
      if (t >= today) score += 1;
      const key = iso(y, m, d), prev = found.get(key);
      if (!prev || prev.score < score) found.set(key, { iso: key, date: t, score, kind });
      taken.push([start, end]);
      return true;
    }
    function each(re, fn) {
      re.lastIndex = 0; let m;
      while ((m = re.exec(s))) {
        if (!overlaps(m.index, m.index + m[0].length)) fn(m, m.index, m.index + m[0].length);
        if (m[0].length === 0) re.lastIndex++;
      }
    }

    // 2027-03-12, 2027.03.12, 2027/3/12
    each(/(?<!\d)(20\d{2})[.\/-](\d{1,2})[.\/-](\d{1,2})(?!\d)/g, (m, a, b) => add(+m[1], +m[2], +m[3], a, b, 4, 'full'));
    // 20270312
    each(/(?<!\d)(20[2-4]\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?!\d)/g, (m, a, b) => add(+m[1], +m[2], +m[3], a, b, 3, 'full'));
    // 12.03.2027, 12/03/27, 12-3-27 (day first; swap if the middle can't be a month)
    each(/(?<!\d)(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4}|\d{2})(?![\d])/g, (m, a, b) => {
      let d = +m[1], mo = +m[2]; const y = fullYear(m[3]);
      if (mo > 12 && d <= 12) [d, mo] = [mo, d];
      add(y, mo, d, a, b, 4, 'full');
    });
    // 12 MAR 2027, 12MAR27, 12 mars, 12-OKT-2027
    each(new RegExp('(?<!\\d)(\\d{1,2})\\s*[.\\-/]?\\s*' + MON + '\\s*[.\\-/]?\\s*(\\d{4}|\\d{2})?(?!\\d)', 'g'), (m, a, b) => {
      const d = +m[1], mo = MONTHS[m[2]];
      if (m[3]) add(fullYear(m[3]), mo, d, a, b, 4, 'full');
      else addNoYear(mo, d, a, b);
    });
    // MAR 2027 / MARS 27 -> end of that month
    each(new RegExp('(?<![A-Z])' + MON + '\\s*[.\\-/]?\\s*(20\\d{2}|\\d{2})(?!\\d)', 'g'), (m, a, b) => {
      const y = fullYear(m[2]), mo = MONTHS[m[1]];
      add(y, mo, lastDay(y, mo), a, b, 2, 'month');
    });
    // 03/2027 -> end of month
    each(/(?<![\d.\/-])(\d{1,2})[.\/-](20\d{2})(?![\d.\/-])/g, (m, a, b) => {
      const mo = +m[1], y = +m[2];
      if (mo >= 1 && mo <= 12) add(y, mo, lastDay(y, mo), a, b, 2, 'month');
    });
    // Two numbers: 12.03 (day.month, no year) or 03/27 (month/year when 2nd > 12)
    each(/(?<![\d.\/-])(\d{1,2})[.\/-](\d{2})(?![\d.\/-])/g, (m, a, b) => {
      const p = +m[1], q = +m[2];
      if (q > 12 && p >= 1 && p <= 12) { const y = fullYear(q); add(y, p, lastDay(y, p), a, b, 1, 'month'); }
      else addNoYear(q, p, a, b);
    });

    function addNoYear(mo, d, a, b) {
      let y = today.getFullYear();
      const t = realDate(y, mo, d);
      if (t && t < new Date(today.getTime() - 30 * 864e5)) y++;
      add(y, mo, d, a, b, 1, 'noyear');
    }

    return [...found.values()]
      .sort((x, y) => (y.score - x.score) || (y.date - x.date))
      .map(c => ({ iso: c.iso, kind: c.kind, score: c.score }));
  }

  window.LarderDates = { parseDates, normalize };
  if (typeof document === 'undefined' || !document.getElementById('scanDateBtn')) return;

  // ---------------------------------------------------------------------------
  // Camera + OCR UI
  // ---------------------------------------------------------------------------
  const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  const $ = id => document.getElementById(id);
  let stream = null, track = null, worker = null, workerLoading = null, busy = false;

  function fmt(isoStr) {
    const [y, m, d] = isoStr.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function setHint(t, isError) { const h = $('dateHint'); h.textContent = t; h.classList.toggle('error', !!isError); }
  function setNote(t) { $('dateNote').textContent = t || ''; }

  // Show what the text reader saw in each attempt, and the cleaned-up text the
  // date finder worked on, so you can tell a reading problem from a parsing problem.
  const PASS_LABEL = { grey: 'Attempt 1 – photo as is', bw: 'Attempt 2 – black & white', 'bw-inv': 'Attempt 3 – inverted' };
  function setDebug(passes) {
    const box = $('dateDebug');
    box.textContent = '';
    box.hidden = !passes.length;
    for (const p of passes) {
      const raw = String(p.text || '').trim();
      const h = document.createElement('div');
      h.className = 'ocr-label'; h.textContent = PASS_LABEL[p.mode] || p.mode;
      const pre = document.createElement('pre');
      pre.textContent = raw || '(no text found)';
      box.append(h, pre);
      const cleaned = normalize(raw).trim();
      if (raw && cleaned !== raw.toUpperCase()) {
        const h2 = document.createElement('div');
        h2.className = 'ocr-label sub'; h2.textContent = 'After clean-up (what the date finder searched)';
        const pre2 = document.createElement('pre');
        pre2.textContent = cleaned;
        box.append(h2, pre2);
      }
    }
  }

  async function openScanner() {
    if (stream) return;
    setNote('');
    $('dateChoices').innerHTML = '';
    setDebug([]);
    $('dateScanner').hidden = false;
    $('scanDateBtn').hidden = true;
    setHint('Fill the box with the printed date, hold still, then tap Read date.');
    // Start downloading the text reader in the background while the camera starts.
    if (!('TextDetector' in window)) loadWorker().catch(() => {});
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showNoCamera('This browser can\'t open the camera here. Take a photo of the date instead.');
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }
      });
      const v = $('dateVideo');
      v.srcObject = stream;
      await v.play().catch(() => {});
      track = stream.getVideoTracks()[0];
      $('dateView').hidden = false;
      $('dateCapture').hidden = false;
      let caps = {};
      try { caps = (track.getCapabilities && track.getCapabilities()) || {}; } catch (e) {}
      if ((caps.focusMode || []).includes('continuous')) applyCam({ focusMode: 'continuous' });
      $('dateTorch').hidden = !caps.torch;
    } catch (e) {
      console.error('Date camera failed', e);
      showNoCamera(e && e.name === 'NotAllowedError'
        ? 'Camera permission was denied. Allow camera access, or take a photo of the date instead.'
        : 'Couldn\'t start the camera. Take a photo of the date instead.');
    }
  }

  function showNoCamera(msg) {
    stopCamera();
    $('dateView').hidden = true;
    $('dateCapture').hidden = true;
    $('dateTorch').hidden = true;
    setHint(msg, true);
  }

  async function applyCam(c) {
    if (!track) return false;
    try { await track.applyConstraints({ advanced: [c] }); return true; } catch (e) { return false; }
  }

  function stopCamera() {
    if (stream) stream.getTracks().forEach(t => { try { t.stop(); } catch (e) {} });
    stream = null; track = null;
    const v = $('dateVideo'); if (v) v.srcObject = null;
    $('dateTorch').setAttribute('aria-pressed', 'false');
  }

  function closeScanner() {
    stopCamera();
    $('dateScanner').hidden = true;
    $('scanDateBtn').hidden = false;
    $('dateChoices').innerHTML = '';
    setDebug([]);
    busy = false;
  }

  // Crop what's inside the guide box, from the full-resolution camera frame.
  function grabGuide() {
    const v = $('dateVideo'), box = $('dateView').getBoundingClientRect(), g = $('dateGuide').getBoundingClientRect();
    const vw = v.videoWidth, vh = v.videoHeight;
    if (!vw || !vh) return null;
    const scale = Math.max(box.width / vw, box.height / vh); // object-fit: cover
    const offX = (box.width - vw * scale) / 2, offY = (box.height - vh * scale) / 2;
    const sx = Math.max(0, (g.left - box.left - offX) / scale), sy = Math.max(0, (g.top - box.top - offY) / scale);
    const sw = Math.min(vw - sx, g.width / scale), sh = Math.min(vh - sy, g.height / scale);
    const c = document.createElement('canvas');
    c.width = Math.round(sw); c.height = Math.round(sh);
    c.getContext('2d').drawImage(v, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return c;
  }

  // Scale to a size OCR likes, greyscale and stretch contrast. Optional black/white threshold.
  function prepare(src, mode) {
    const targetW = Math.min(1600, Math.max(900, src.width));
    const k = targetW / src.width;
    const c = document.createElement('canvas');
    c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, c.width, c.height);
    const img = ctx.getImageData(0, 0, c.width, c.height), p = img.data, n = p.length / 4;
    const g = new Uint8ClampedArray(n), hist = new Uint32Array(256);
    for (let i = 0; i < n; i++) { const v = (p[i * 4] * 299 + p[i * 4 + 1] * 587 + p[i * 4 + 2] * 114) / 1000 | 0; g[i] = v; hist[v]++; }
    let lo = 0, hi = 255, acc = 0;
    for (; lo < 255; lo++) { acc += hist[lo]; if (acc > n * 0.02) break; }
    acc = 0; for (; hi > 0; hi--) { acc += hist[hi]; if (acc > n * 0.02) break; }
    const span = Math.max(1, hi - lo);
    let thr = 128;
    if (mode !== 'grey') { // Otsu threshold on the stretched image
      const h2 = new Uint32Array(256);
      for (let i = 0; i < n; i++) h2[Math.max(0, Math.min(255, (g[i] - lo) * 255 / span | 0))]++;
      let sum = 0; for (let t = 0; t < 256; t++) sum += t * h2[t];
      let sB = 0, wB = 0, best = 0;
      for (let t = 0; t < 256; t++) {
        wB += h2[t]; if (!wB) continue; const wF = n - wB; if (!wF) break;
        sB += t * h2[t]; const mB = sB / wB, mF = (sum - sB) / wF, between = wB * wF * (mB - mF) * (mB - mF);
        if (between > best) { best = between; thr = t; }
      }
    }
    for (let i = 0; i < n; i++) {
      let v = Math.max(0, Math.min(255, (g[i] - lo) * 255 / span | 0));
      if (mode === 'bw') v = v > thr ? 255 : 0;
      if (mode === 'bw-inv') v = v > thr ? 0 : 255;
      p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = v; p[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return c;
  }

  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.async = true; s.crossOrigin = 'anonymous';
      s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src));
      document.head.appendChild(s);
    });
  }

  function loadWorker() {
    if (worker) return Promise.resolve(worker);
    if (workerLoading) return workerLoading;
    workerLoading = (async () => {
      if (typeof Tesseract === 'undefined') await loadScript(TESSERACT_URL);
      const w = await Tesseract.createWorker('eng');
      await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
      worker = w;
      return w;
    })();
    workerLoading.catch(() => { workerLoading = null; });
    return workerLoading;
  }

  async function recognise(canvas) {
    if ('TextDetector' in window) {
      try {
        const found = await new TextDetector().detect(canvas);
        const text = found.map(f => f.rawValue).join('\n');
        if (parseDates(text).length) return text;
      } catch (e) { /* fall through to Tesseract */ }
    }
    const w = await loadWorker();
    const { data } = await w.recognize(canvas);
    return (data && data.text) || '';
  }

  // Try a few image versions until one gives a date.
  async function readDate(src) {
    if (busy) return;
    busy = true;
    $('dateChoices').innerHTML = '';
    $('dateCapture').disabled = true;
    setHint(worker ? 'Reading the date…' : 'Reading the date… (the first time, the text reader downloads – a few MB)');
    setDebug([]);
    let all = [];
    const passes = [];
    try {
      for (const mode of ['grey', 'bw', 'bw-inv']) {
        const text = await recognise(prepare(src, mode));
        passes.push({ mode, text });
        const c = parseDates(text);
        if (c.length) { all = c; break; }
      }
    } catch (e) {
      console.error('OCR failed', e);
      setHint('The text reader couldn\'t load (check your connection). Type the date instead.', true);
      busy = false; $('dateCapture').disabled = false;
      return;
    }
    busy = false; $('dateCapture').disabled = false;
    if (!all.length) {
      console.info('OCR text without a date:', passes);
      setHint('Couldn\'t find a date in the text below. Get closer so the date fills the box, add light, and try again – or type it.', true);
      setDebug(passes);
      return;
    }
    const top = all.slice(0, 3);
    if (top.length === 1 || top[0].score > top[1].score) pick(top[0]);
    else {
      setHint('Which date is the best-before?');
      $('dateChoices').innerHTML = top.map(c =>
        `<button type="button" class="date-chip" data-iso="${c.iso}" data-kind="${c.kind}">${fmt(c.iso)}${c.kind === 'month' ? ' (end of month)' : ''}</button>`).join('');
    }
  }

  function pick(c) {
    $('fDate').value = c.iso;
    $('fDate').dispatchEvent(new Event('change', { bubbles: true }));
    closeScanner();
    setNote('Read from the pack: ' + fmt(c.iso) + (c.kind === 'month' ? ' (end of month)' : c.kind === 'noyear' ? ' (year guessed)' : '') + ' – check it matches.');
  }

  $('scanDateBtn').onclick = openScanner;
  $('dateChoices').onclick = (e) => {
    const b = e.target.closest('.date-chip');
    if (b) pick({ iso: b.dataset.iso, kind: b.dataset.kind });
  };
  $('dateCancel').onclick = closeScanner;
  $('dateCapture').onclick = () => { const c = grabGuide(); if (c) readDate(c); };
  $('dateTorch').onclick = async () => {
    const on = $('dateTorch').getAttribute('aria-pressed') !== 'true';
    if (await applyCam({ torch: on })) $('dateTorch').setAttribute('aria-pressed', String(on));
  };
  $('dateView').addEventListener('click', (e) => {
    if (!track || e.target.closest('button')) return;
    const r = $('dateView').getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    applyCam({ focusMode: 'single-shot', pointsOfInterest: [{ x, y }] }).then(ok => {
      if (ok) setTimeout(() => applyCam({ focusMode: 'continuous' }), 1200);
    });
  });
  $('datePhotoBtn').onclick = () => $('datePhoto').click();
  $('datePhoto').onchange = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    stopCamera();
    $('dateView').hidden = true; $('dateCapture').hidden = true; $('dateTorch').hidden = true;
    try {
      const bmp = await createImageBitmap(file);
      // Downscale big phone photos so OCR stays quick.
      const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      await readDate(c);
    } catch (err) {
      console.error('Photo read failed', err);
      setHint('Couldn\'t open that photo. Try again or type the date.', true);
    }
  };
  $('fDate').addEventListener('input', () => setNote(''));

  window.LarderDateScan = { close: closeScanner, reset() { closeScanner(); setNote(''); } };
})();
