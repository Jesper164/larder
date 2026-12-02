// App version = build time (Europe/Stockholm). Update on every release.
const APP_VERSION = '2026-12-02 16:13';
document.getElementById('appVersion').textContent = 'Version ' + APP_VERSION;

let db = null, itemsCol = null, productsCol = null, eatenCol = null;
let pendingBarcode = null;
let editingId = null;
let activeCat = 'all';
let searchTerm = '';

document.getElementById('searchInput').oninput = (e) => { searchTerm = e.target.value.trim().toLowerCase(); render(); };

document.getElementById('filters').onclick = (e) => {
  const btn = e.target.closest('button[data-cat]');
  if (!btn) return;
  activeCat = btn.dataset.cat;
  document.querySelectorAll('#filters button').forEach(b => b.classList.toggle('active', b === btn));
  render();
};
let scanner = null;
let allItems = [];
let recentlyEaten = [];


function makeLocalDb() {
  const load = n => { try { return JSON.parse(localStorage.getItem('larder:' + n) || '{}'); } catch (e) { return {}; } };
  const save = (n, o) => { try { localStorage.setItem('larder:' + n, JSON.stringify(o)); } catch (e) {} };
  const listeners = {};
  const notify = n => (listeners[n] || []).forEach(f => f());
  return { collection(n) {
    const mkQuery = (field, dir, lim) => ({
      orderBy: (f, d) => mkQuery(f, d || 'asc', lim),
      limit: l => mkQuery(field, dir, l),
      onSnapshot(cb) {
        const run = () => {
          let docs = Object.entries(load(n)).map(([id, v]) => ({ id, exists: true, data: () => v }));
          if (field) docs.sort((a, b) => { const x = a.data()[field], y = b.data()[field]; return (x > y ? 1 : x < y ? -1 : 0) * (dir === 'desc' ? -1 : 1); });
          if (lim) docs = docs.slice(0, lim);
          cb({ docs });
        };
        (listeners[n] = listeners[n] || []).push(run); run(); return () => {};
      }
    });
    return Object.assign(mkQuery(null, 'asc', null), {
      add: async data => { const o = load(n); const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6); o[id] = data; save(n, o); notify(n); return { id }; },
      doc: id => ({
        get: async () => { const v = load(n)[id]; return { exists: !!v, data: () => v }; },
        set: async d => { const o = load(n); o[id] = d; save(n, o); notify(n); },
        update: async d => { const o = load(n); o[id] = { ...(o[id] || {}), ...d }; save(n, o); notify(n); },
        delete: async () => { const o = load(n); delete o[id]; save(n, o); notify(n); }
      })
    });
  } };
}

async function lookupProduct(barcode) {
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 5000);
    const r = await fetch('https://world.openfoodfacts.org/api/v2/product/' + encodeURIComponent(barcode) + '.json?fields=product_name,brands', { signal: ctl.signal });
    clearTimeout(t);
    const j = await r.json();
    if (j && j.status === 1 && j.product && j.product.product_name) {
      return j.product.brands ? j.product.product_name + ' (' + j.product.brands.split(',')[0] + ')' : j.product.product_name;
    }
  } catch (e) {}
  return '';
}

async function init() {
  db = makeLocalDb();
  if (!db) { document.getElementById('lists').innerHTML = '<p class="empty">Sync isn\'t available in this view.</p>'; return; }
  itemsCol = db.collection('items');
  productsCol = db.collection('products');
  eatenCol = db.collection('eaten');
  itemsCol.orderBy('bestBefore', 'asc').onSnapshot(
    snap => { allItems = snap.docs.map(d => ({ id: d.id, ...d.data() })); render(); },
    err => { console.error(err); }
  );
  eatenCol.orderBy('eatenAt', 'desc').limit(8).onSnapshot(
    snap => { recentlyEaten = snap.docs.map(d => ({ id: d.id, ...d.data() })); render(); },
    err => { console.error(err); }
  );
}

function daysUntil(dateStr) {
  const today = new Date(); today.setHours(0,0,0,0);
  const d = new Date(dateStr + 'T00:00:00');
  return Math.round((d - today) / 86400000);
}

function render() {
  const overdueCount = allItems.filter(it => daysUntil(it.bestBefore) < 0).length;
  const badge = document.getElementById('badge');
  if (overdueCount > 0) { badge.style.display = 'inline-block'; badge.textContent = overdueCount; }
  else badge.style.display = 'none';

  const groups = { over: [], soon: [], fresh: [] };
  let visible = activeCat === 'all' ? allItems : allItems.filter(it => (it.category || 'fridge') === activeCat);
  if (searchTerm) visible = visible.filter(it => it.name.toLowerCase().includes(searchTerm));
  for (const it of visible) {
    const days = daysUntil(it.bestBefore);
    if (days < 0) groups.over.push(it);
    else if (days <= 3) groups.soon.push(it);
    else groups.fresh.push(it);
  }
  const el = document.getElementById('lists');
  if (visible.length === 0) {
    el.innerHTML = allItems.length === 0
      ? '<p class="empty">Nothing in your Larder yet — scan or add your first item.</p>'
      : searchTerm ? '<p class="empty">No matches for that search.</p>'
      : '<p class="empty">Nothing there right now.</p>';
  } else {
    const sections = [
      ['over', 'Eat now', groups.over],
      ['soon', 'Eat soon', groups.soon],
      ['fresh', 'Fresh', groups.fresh],
    ];
    el.innerHTML = sections.filter(([,,list]) => list.length).map(([cls, label, list]) => `
      <div class="group ${cls}">
        <h2>${label}</h2>
        ${list.map(it => {
          const days = daysUntil(it.bestBefore);
          const dateLabel = days < 0 ? `${-days} day${-days===1?'':'s'} overdue` : days === 0 ? 'Today' : `${days} day${days===1?'':'s'} left`;
          const qty = it.quantity && it.quantity > 1 ? ` ×${it.quantity}` : '';
          return `<div class="item">
            <div style="cursor:pointer" onclick="editItem('${it.id}')"><div class="item-name">${escapeHtml(it.name)}${qty}</div><div class="item-date">${dateLabel}</div></div>
            <button onclick="markEaten('${it.id}', event)">Eaten</button>
          </div>`;
        }).join('')}
      </div>
    `).join('');
  }

  const eatenEl = document.getElementById('eaten');
  eatenEl.innerHTML = recentlyEaten.length === 0 ? '' : `
    <div class="eaten-section">
      <h2>Recently eaten</h2>
      ${recentlyEaten.map(it => `
        <div class="eaten-row">
          <span class="item-name">${escapeHtml(it.name)}</span>
          <button onclick="restock('${it.id}')">Buy again</button>
        </div>
      `).join('')}
    </div>`;
}

function escapeHtml(s) { const d = document.createElement('div'); d.textContent = s; return d.innerHTML; }

window.markEaten = function(id, ev) {
  if (ev) ev.stopPropagation();
  const it = allItems.find(x => x.id === id);
  if (it) eatenCol.add({ name: it.name, barcode: it.barcode || null, category: it.category || 'fridge', eatenAt: new Date().toISOString() });
  itemsCol.doc(id).delete();
};

window.restock = function(id) {
  const it = recentlyEaten.find(x => x.id === id);
  if (!it) return;
  openForm(it.barcode || null, it.name);
  document.getElementById('fCat').value = it.category || 'fridge';
};

window.editItem = function(id) {
  if (window.LarderDateScan) LarderDateScan.reset();
  const it = allItems.find(x => x.id === id);
  if (!it) return;
  editingId = id;
  pendingBarcode = it.barcode || null;
  document.getElementById('formBarcode').innerHTML = it.barcode ? `<span class="barcode-tag">Barcode ${it.barcode}</span>` : '';
  document.getElementById('fName').value = it.name;
  document.getElementById('fDate').value = it.bestBefore;
  document.getElementById('fQty').value = it.quantity || 1;
  document.getElementById('fCat').value = it.category || 'fridge';
  document.getElementById('formSubmit').textContent = 'Save changes';
  document.getElementById('itemForm').style.display = 'block';
  document.getElementById('fName').focus();
};

document.getElementById('manualBtn').onclick = () => openForm(null);
document.getElementById('cancelForm').onclick = () => closeForm();

// Formats and the native BarcodeDetector switch belong in the constructor config;
// html5-qrcode ignores them if passed to start().
function makeScanner() {
  const F = Html5QrcodeSupportedFormats;
  return new Html5Qrcode('reader', {
    // Food packaging uses EAN-13 (sometimes EAN-8 / UPC-A). UPC-E and Code 128 were
    // dropped: they are rare on groceries and often "found" inside part of an EAN-13.
    formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A],
    experimentalFeatures: { useBarCodeDetectorIfSupported: true },
    verbose: false
  });
}

let scanHandled = false;

// Food barcodes (EAN-13, EAN-8, UPC-A, GTIN-14) end in a check digit; use it to reject misreads.
function validGtin(code) {
  if (!/^\d+$/.test(code) || ![8, 12, 13, 14].includes(code.length)) return false;
  const d = code.split('').map(Number), check = d.pop();
  const sum = d.reverse().reduce((s, n, i) => s + n * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}
function acceptScan(text) {
  return validGtin(String(text || '').trim());
}

// A blurry frame can decode to a wrong number that still passes the check digit.
// So only accept a number once the camera has read it the same way several times
// within a short window, and prefer a full 13-digit read over a shorter one.
const CONFIRM_READS = 3, CONFIRM_WINDOW_MS = 2500;
let recentReads = [];
function confirmRead(code) {
  const now = Date.now();
  recentReads = recentReads.filter(r => now - r.at < CONFIRM_WINDOW_MS);
  recentReads.push({ code, at: now });
  const longest = Math.max(...recentReads.map(r => r.code.length));
  if (code.length < longest) return null; // e.g. an 8-digit fragment of a 13-digit barcode
  const hits = recentReads.filter(r => r.code === code).length;
  return hits >= CONFIRM_READS ? code : hits;
}

function showScanExtras(show) {
  document.getElementById('scanExtras').style.display = show ? 'block' : 'none';
  document.getElementById('codeError').textContent = '';
  if (!show) document.getElementById('codeInput').value = '';
}

document.getElementById('codeForm').onsubmit = (e) => {
  e.preventDefault();
  const digits = document.getElementById('codeInput').value.replace(/\D/g, '');
  const err = document.getElementById('codeError');
  if (!digits) { err.textContent = 'Type the numbers printed under the barcode.'; return; }
  if (!validGtin(digits)) {
    err.textContent = [8, 12, 13, 14].includes(digits.length)
      ? 'That number doesn\'t check out — look for a typo.'
      : 'Food barcodes usually have 13 digits (sometimes 8 or 12).';
    return;
  }
  onScan(digits);
};

document.getElementById('scanBtn').onclick = async () => {
  const reader = document.getElementById('reader');
  await safeStop();
  resetReaderStyle();
  reader.style.display = 'block'; // not flex: the video must get the full width
  reader.innerHTML = '';
  document.getElementById('closeScan').style.display = 'block';
  showScanExtras(true);
  document.getElementById('scanHint').style.display = '';

  if (typeof Html5Qrcode === 'undefined') {
    showScanError('Camera scanner failed to load (no connection to the script host). You can still add items manually below.');
    return;
  }
  scanHandled = false;
  recentReads = [];
  try {
    scanner = makeScanner();
    await scanner.start(
      { facingMode: 'environment' },
      {
        fps: 15,
        // Grocery barcodes are wide and short, so use a wide scan box, not a square.
        qrbox: (w, h) => {
          const width = Math.floor(Math.min(w * 0.9, 360));
          return { width, height: Math.floor(Math.min(h * 0.6, width * 0.5)) };
        },
        videoConstraints: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }
      },
      (text) => {
        const code = String(text || '').trim();
        if (scanHandled || !acceptScan(code)) return; // ignore misreads, keep scanning
        const r = confirmRead(code);
        if (r === code) {
          scanHandled = true;
          if (navigator.vibrate) { try { navigator.vibrate(60); } catch (e) {} }
          onScan(code);
        } else if (r) {
          $('scanHint').textContent = 'Reading… hold still';
        }
      },
      () => {}
    );
    reader.classList.add('scanning');
    await setupCameraControls();
  } catch (e) {
    const name = e && (e.name || '');
    const text = String(e && (e.message || e) || '');
    const msg = (name === 'NotAllowedError' || /permission|notallowed/i.test(text))
      ? 'Camera permission was denied. Check your browser\'s site settings and allow camera access, then try again.'
      : (name === 'NotFoundError' || /notfound|no camera|requested device not found/i.test(text))
      ? 'No camera was found on this device.'
      : !window.isSecureContext
      ? 'The camera needs a secure (https://) page. Open the app from its https address instead.'
      : 'Couldn\'t start the camera. You can take a photo of the barcode or add the item manually instead.';
    console.error('Scanner start failed', e);
    showScanError(msg);
  }
};

// ---- Camera controls: focus, zoom, manual focus, light ----
// Uses the live video track directly. Each control is only shown if the phone's
// browser reports support for it (mostly Android Chrome; iPhone Safari focuses on its own).
let camTrack = null, camCaps = {}, refocusTimer = null;
const $ = id => document.getElementById(id);
const HINT_DEFAULT = 'Hold the striped barcode level inside the box, about 10–20 cm away.';

function getCamTrack() {
  const v = document.querySelector('#reader video');
  const s = v && v.srcObject;
  return (s && s.getVideoTracks && s.getVideoTracks()[0]) || null;
}

async function applyCam(c) {
  if (!camTrack) return false;
  try { await camTrack.applyConstraints({ advanced: [c] }); return true; }
  catch (e) { console.warn('Camera setting not applied', c, e); return false; }
}

function hideCameraControls() {
  clearTimeout(refocusTimer);
  camTrack = null; camCaps = {};
  $('camControls').hidden = true;
  ['focusBtn', 'torchBtn', 'zoomRow', 'focusRow'].forEach(id => { $(id).hidden = true; });
  $('torchBtn').setAttribute('aria-pressed', 'false');
  $('scanHint').textContent = HINT_DEFAULT;
}

async function setupCameraControls() {
  hideCameraControls();
  camTrack = getCamTrack();
  if (camTrack && camTrack.getCapabilities) { try { camCaps = camTrack.getCapabilities() || {}; } catch (e) {} }
  const settings = (camTrack && camTrack.getSettings) ? camTrack.getSettings() : {};
  const modes = camCaps.focusMode || [];
  let any = false;

  // Keep autofocus running while the camera moves.
  if (modes.includes('continuous')) await applyCam({ focusMode: 'continuous' });
  if (modes.includes('single-shot') || modes.includes('continuous')) { $('focusBtn').hidden = false; any = true; }

  // Zoom: start at 2x so the phone can be held further away, where it can focus.
  const z = camCaps.zoom;
  if (z && z.max > z.min) {
    const s = $('zoomSlider');
    s.min = z.min; s.max = z.max; s.step = z.step || 0.1;
    const start = Math.min(Math.max(2, z.min), z.max);
    s.value = start;
    if (await applyCam({ zoom: start })) $('zoomVal').textContent = (+start).toFixed(1) + '×';
    else { s.value = settings.zoom || z.min; $('zoomVal').textContent = (+s.value).toFixed(1) + '×'; }
    $('zoomRow').hidden = false; any = true;
  }

  // Manual focus distance, if the camera allows it.
  const fd = camCaps.focusDistance;
  if (fd && modes.includes('manual') && fd.max > fd.min) {
    const s = $('focusSlider');
    s.min = fd.min; s.max = fd.max; s.step = fd.step || (fd.max - fd.min) / 100;
    s.value = settings.focusDistance != null ? settings.focusDistance : fd.min;
    $('focusVal').textContent = 'auto';
    $('focusRow').hidden = false; any = true;
  }

  if (camCaps.torch) { $('torchBtn').hidden = false; any = true; }

  $('camControls').hidden = !any;
  $('scanHint').textContent = any
    ? 'Blurry? Tap the picture or Refocus, or zoom in and hold the phone a bit further away.'
    : 'If the barcode looks blurry, move the phone further away (20–30 cm). A small sharp barcode reads better than a big blurry one.';
}

// Refocus once (optionally at a tapped point), then go back to continuous autofocus.
async function refocus(x = 0.5, y = 0.5) {
  const modes = camCaps.focusMode || [];
  if (!camTrack || !modes.length) return;
  clearTimeout(refocusTimer);
  const btn = $('focusBtn'); btn.textContent = 'Focusing…';
  const mode = modes.includes('single-shot') ? 'single-shot' : 'continuous';
  (await applyCam({ focusMode: mode, pointsOfInterest: [{ x, y }] })) || (await applyCam({ focusMode: mode }));
  $('focusVal').textContent = 'auto';
  refocusTimer = setTimeout(() => {
    btn.textContent = 'Refocus';
    if (mode === 'single-shot' && modes.includes('continuous')) applyCam({ focusMode: 'continuous' });
  }, 1200);
}

$('focusBtn').onclick = () => refocus();
$('reader').addEventListener('click', (e) => {
  if (!camTrack || !$('reader').classList.contains('scanning')) return;
  const v = document.querySelector('#reader video'); if (!v) return;
  const r = v.getBoundingClientRect();
  const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
  refocus(x, y);
});
$('zoomSlider').oninput = (e) => {
  const v = +e.target.value; $('zoomVal').textContent = v.toFixed(1) + '×';
  applyCam({ zoom: v });
};
$('focusSlider').oninput = (e) => {
  clearTimeout(refocusTimer); $('focusBtn').textContent = 'Refocus'; // don't let a pending refocus undo this
  $('focusVal').textContent = 'manual';
  applyCam({ focusMode: 'manual', focusDistance: +e.target.value });
};
$('torchBtn').onclick = async () => {
  const on = $('torchBtn').getAttribute('aria-pressed') !== 'true';
  if (await applyCam({ torch: on })) $('torchBtn').setAttribute('aria-pressed', String(on));
};

function resetReaderStyle() {
  const r = document.getElementById('reader').style;
  r.display = r.alignItems = r.justifyContent = r.minHeight = r.padding = r.textAlign = r.flexDirection = r.gap = '';
}

async function showScanError(msg) {
  await safeStop();
  const reader = document.getElementById('reader');
  reader.classList.remove('scanning');
  document.getElementById('closeScan').style.display = 'block';
  showScanExtras(true);
  document.getElementById('scanHint').style.display = 'none';
  reader.style.display = 'flex';
  reader.style.alignItems = 'center';
  reader.style.justifyContent = 'center';
  reader.style.minHeight = '80px';
  reader.style.padding = '16px';
  reader.style.textAlign = 'center';
  reader.style.flexDirection = 'column';
  reader.style.gap = '12px';
  reader.innerHTML = `<span style="color:var(--sub);font-size:14px;">${msg}</span>
    <button class="btn-primary" style="flex:none;padding:10px 16px;" onclick="document.getElementById('photoInput').click()">Take a photo of the barcode</button>`;
}

document.getElementById('photoInput').onchange = async (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    await safeStop();
    const text = String(await makeScanner().scanFile(file, false)).trim();
    if (!acceptScan(text)) throw new Error('Unreadable barcode: ' + text);
    onScan(text);
  } catch (err) {
    console.error('Photo scan failed', err);
    showScanError('No barcode found in that photo. Try again closer, sharp and well lit — or add the item manually.');
  }
};

document.getElementById('closeScan').onclick = stopScan;

// Wait for the camera to actually stop before touching the reader's DOM,
// otherwise html5-qrcode can throw and leave the camera running.
async function safeStop() {
  hideCameraControls();
  const s = scanner; scanner = null;
  if (!s) return;
  try { await s.stop(); } catch (e) {}
  try { s.clear(); } catch (e) {}
}

async function stopScan() {
  await safeStop();
  const reader = document.getElementById('reader');
  resetReaderStyle();
  reader.classList.remove('scanning');
  reader.style.display = 'none';
  reader.innerHTML = '';
  document.getElementById('closeScan').style.display = 'none';
  showScanExtras(false);
}

async function onScan(text) {
  await stopScan();
  pendingBarcode = text;
  let knownName = '';
  try {
    const doc = await productsCol.doc(text).get();
    if (doc.exists) knownName = doc.data().name || '';
  } catch (e) {}
  if (!knownName) knownName = await lookupProduct(text);
  openForm(text, knownName);
}

function openForm(barcode, name) {
  if (window.LarderDateScan) LarderDateScan.reset();
  editingId = null;
  pendingBarcode = barcode;
  document.getElementById('formBarcode').innerHTML = barcode
    ? `<span class="barcode-tag">Barcode <strong>${escapeHtml(barcode)}</strong> — not the number on the pack? <button type="button" class="link-btn" id="rescanBtn">Rescan</button></span>`
    : '';
  const rescan = document.getElementById('rescanBtn');
  if (rescan) rescan.onclick = () => { closeForm(); document.getElementById('scanBtn').click(); };
  document.getElementById('fName').value = name || '';
  document.getElementById('fDate').value = '';
  document.getElementById('fQty').value = 1;
  document.getElementById('fCat').value = 'fridge';
  document.getElementById('formSubmit').textContent = 'Add to Larder';
  document.getElementById('itemForm').style.display = 'block';
  document.getElementById('fName').focus();
}

function closeForm() {
  if (window.LarderDateScan) LarderDateScan.reset();
  document.getElementById('itemForm').style.display = 'none';
  pendingBarcode = null;
  editingId = null;
}

document.getElementById('itemForm').onsubmit = async (e) => {
  e.preventDefault();
  const name = document.getElementById('fName').value.trim();
  const bestBefore = document.getElementById('fDate').value;
  const quantity = Math.max(1, parseInt(document.getElementById('fQty').value) || 1);
  const category = document.getElementById('fCat').value;
  if (!name || !bestBefore) return;
  if (editingId) {
    await itemsCol.doc(editingId).update({ name, bestBefore, quantity, category });
  } else {
    await itemsCol.add({ name, bestBefore, quantity, category, barcode: pendingBarcode || null, addedAt: new Date().toISOString() });
  }
  if (pendingBarcode) productsCol.doc(pendingBarcode).set({ name });
  closeForm();
};

init();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
