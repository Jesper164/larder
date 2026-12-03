// App version = build time (Europe/Stockholm). Update on every release.
const APP_VERSION = '2026-12-03 08:45';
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
        (listeners[n] = listeners[n] || []).push(run); run();
        return () => { listeners[n] = (listeners[n] || []).filter(f => f !== run); };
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

// Point the app at a data store (this device, or the signed-in household) and listen to it.
let unsubs = [];
function attachDb(newDb) {
  unsubs.forEach(u => { try { u(); } catch (e) {} });
  unsubs = [];
  db = newDb;
  itemsCol = db.collection('items');
  productsCol = db.collection('products');
  eatenCol = db.collection('eaten');
  unsubs.push(itemsCol.orderBy('bestBefore', 'asc').onSnapshot(
    snap => { allItems = snap.docs.map(d => ({ id: d.id, ...d.data() })); setPending(snap.pending); render(); },
    err => { console.error(err); setSyncNote('Couldn\'t load your synced Larder. Try signing out and in again.'); }
  ));
  unsubs.push(eatenCol.orderBy('eatenAt', 'desc').limit(8).onSnapshot(
    snap => { recentlyEaten = snap.docs.map(d => ({ id: d.id, ...d.data() })); render(); },
    err => { console.error(err); }
  ));
}

function init() {
  // Signed in last time: wait for the synced data instead of flashing the (empty) local list.
  if (cloudConfigured() && lastUser()) {
    document.getElementById('lists').innerHTML = '<p class="empty">Loading your Larder…</p>';
  } else {
    attachDb(makeLocalDb());
  }
  initCloud();
}

// ---- Sign-in and cloud sync (optional: only when firebase-config.js has a config) ----
let cloud = null, cloudUser = null, syncPending = false;
const LAST_USER_KEY = 'larder:lastUser';
const LOCAL_COLS = ['items', 'eaten', 'products'];
function cloudConfigured() { const c = window.LARDER_FIREBASE; return !!(c && c.apiKey && c.projectId); }
function lastUser() { try { return localStorage.getItem(LAST_USER_KEY) || ''; } catch (e) { return ''; } }
function setLastUser(uid) { try { uid ? localStorage.setItem(LAST_USER_KEY, uid) : localStorage.removeItem(LAST_USER_KEY); } catch (e) {} }

function setSyncNote(text) { $('syncNote').textContent = text || ''; }
function setPending(p) { syncPending = !!p; renderAccount(); }

function renderAccount() {
  if (!cloudConfigured()) return;
  $('account').hidden = false;
  const signedIn = !!cloudUser;
  $('signInBtn').hidden = signedIn;
  $('signOutBtn').hidden = !signedIn;
  $('signInBtn').disabled = !cloud;
  const who = $('accountWho');
  if (signedIn) {
    who.textContent = cloudUser.displayName || cloudUser.email || 'Signed in';
    setSyncNote(!navigator.onLine ? 'Offline — changes will sync when you\'re back online'
      : syncPending ? 'Syncing…' : 'Synced');
  } else {
    who.textContent = '';
    setSyncNote(cloud ? 'Sign in to keep your Larder on all your devices.'
      : navigator.onLine ? 'Loading sign-in…' : 'Sign-in needs a connection. Your Larder is saved on this device.');
  }
}
window.addEventListener('online', () => { renderAccount(); if (!cloud) initCloud(); });
window.addEventListener('offline', renderAccount);

// Read what's stored on this device (before sign-in).
function readLocal() {
  const out = {};
  for (const n of LOCAL_COLS) { try { out[n] = JSON.parse(localStorage.getItem('larder:' + n) || '{}'); } catch (e) { out[n] = {}; } }
  return out;
}

// First sign-in on a device (or after using it signed out): move this device's items into the
// account. A backup copy stays in localStorage under larder:backup.
async function moveLocalToCloud(hid) {
  const data = readLocal();
  if (!Object.keys(data.items).length && !Object.keys(data.eaten).length && !Object.keys(data.products).length) return;
  setSyncNote('Moving the items on this device to your account…');
  const n = await cloud.importData(hid, data);
  try {
    localStorage.setItem('larder:backup', JSON.stringify({ at: new Date().toISOString(), ...data }));
    LOCAL_COLS.forEach(c => localStorage.removeItem('larder:' + c));
  } catch (e) {}
  console.info('Moved', n, 'records to the cloud');
}

let cloudLoading = false;
async function initCloud() {
  if (!cloudConfigured() || cloud || cloudLoading) return;
  cloudLoading = true;
  renderAccount();
  try {
    const mod = await import('./cloud.js');
    cloud = await mod.startCloud(window.LARDER_FIREBASE);
  } catch (e) {
    console.error('Cloud sync unavailable', e);
    cloudLoading = false;
    if (!db) attachDb(makeLocalDb()); // signed in before, but the sync code couldn't load (offline, first run)
    if (lastUser()) setSyncNote('Couldn\'t reach your synced Larder. Check your connection.');
    else renderAccount();
    return;
  }
  cloudLoading = false;
  renderAccount();
  cloud.onUser(async user => {
    cloudUser = user;
    if (!user) {
      setLastUser('');
      attachDb(makeLocalDb());
      renderAccount();
      return;
    }
    setLastUser(user.uid);
    renderAccount();
    try {
      let hid = '';
      try { hid = localStorage.getItem('larder:household:' + user.uid) || ''; } catch (e) {}
      if (!hid || navigator.onLine) {
        hid = await cloud.ensureHousehold(user);
        try { localStorage.setItem('larder:household:' + user.uid, hid); } catch (e) {}
      }
      await moveLocalToCloud(hid);
      attachDb(cloud.makeDb(hid));
      renderAccount();
    } catch (e) {
      console.error('Sync setup failed', e);
      if (!db) attachDb(makeLocalDb());
      setSyncNote(e && e.code === 'permission-denied'
        ? 'Sync is blocked by the database rules. See README (Firestore rules).'
        : 'Couldn\'t reach your synced Larder. Check your connection and reload.');
    }
  });
}

document.getElementById('signInBtn').onclick = async () => {
  if (!cloud) return;
  try { await cloud.signIn(); }
  catch (e) {
    console.error('Google sign-in failed', e);
    setSyncNote(e && e.code === 'auth/unauthorized-domain'
      ? 'This web address isn\'t allowed to sign in yet. Add it under Firebase > Authentication > Settings > Authorized domains.'
      : e && e.code === 'auth/network-request-failed' ? 'No connection. Try again when you\'re online.'
      : 'Sign-in didn\'t work. Please try again.');
  }
};
document.getElementById('signOutBtn').onclick = async () => {
  if (!cloud || !confirm('Sign out? Your Larder stays in your account; this device will show an empty list until you sign in again.')) return;
  await cloud.signOut();
  setLastUser('');
  location.reload(); // start clean (the synced copy on this device was removed)
};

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
// So only accept a number once the camera has read it the same way 2 times (3 with the
// old html5-qrcode fallback, which misreads more)
// within a short window, and prefer a full 13-digit read over a shorter one.
let CONFIRM_READS = 2;
const CONFIRM_WINDOW_MS = 2500;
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
  onScan(normCode(digits));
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
  ['focusBtn', 'torchBtn', 'switchCamBtn', 'zoomRow', 'focusRow'].forEach(id => { $(id).hidden = true; });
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
  if (camSession && camSession.cams.length > 1) { $('switchCamBtn').hidden = false; any = true; }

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
  let x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
  if (v.videoWidth && v.parentElement && v.parentElement.querySelector('.scan-box')) {
    const vis = visibleRegion(v); // the picture is cropped on screen; map the tap to the full frame
    x = (vis.x + x * vis.w) / v.videoWidth; y = (vis.y + y * vis.h) / v.videoHeight;
  }
  refocus(Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y)));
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

// ---- Barcode reading engine ----
// 1) The browser's own BarcodeDetector (Chrome on Android uses Google's ML Kit): fast and accurate.
// 2) Otherwise ZXing-C++ compiled to WebAssembly (barcode-detector ponyfill), loaded from
//    jsDelivr the first time it's needed. Much better at striped food barcodes than html5-qrcode.
// 3) Only if neither can be loaded: the old html5-qrcode scanner.
// Frames are read at full camera resolution. html5-qrcode shrank each frame to the size of the
// box on screen first (often 1/3 of the pixels), which blurred the thin bars into grey.
const BARCODE_FORMATS = ['ean_13', 'ean_8', 'upc_a'];
const ZXING_URL = 'https://cdn.jsdelivr.net/npm/barcode-detector@3.2.3/dist/iife/ponyfill.js';
let detectorPromise = null, zxingPromise = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.async = true; s.crossOrigin = 'anonymous';
    s.onload = resolve;
    s.onerror = () => { s.remove(); reject(new Error('Could not load ' + src)); };
    document.head.appendChild(s);
  });
}

function getZxingDetector() {
  if (!zxingPromise) zxingPromise = (async () => {
    if (!window.BarcodeDetectionAPI) await loadScript(ZXING_URL);
    const detector = new BarcodeDetectionAPI.BarcodeDetector({ formats: BARCODE_FORMATS });
    await detector.detect(new ImageData(8, 8)); // fetch + compile the WebAssembly now, not on the first frame
    return { detector, kind: 'zxing' };
  })().catch(e => { zxingPromise = null; throw e; });
  return zxingPromise;
}

function getDetector() {
  if (!detectorPromise) detectorPromise = (async () => {
    if ('BarcodeDetector' in window) {
      try {
        const sup = await window.BarcodeDetector.getSupportedFormats();
        const formats = BARCODE_FORMATS.filter(f => sup.includes(f));
        if (formats.includes('ean_13')) return { detector: new window.BarcodeDetector({ formats }), kind: 'native' };
      } catch (e) { console.warn('Native barcode detector unavailable', e); }
    }
    return getZxingDetector();
  })().catch(e => { detectorPromise = null; throw e; });
  return detectorPromise;
}

// UPC-A (12 digits) is the same number as an EAN-13 with a leading 0; use one form everywhere.
function normCode(raw) {
  const c = String(raw || '').replace(/\D/g, '');
  return c.length === 12 ? '0' + c : c;
}

// ---- Camera ----
const CAM_KEY = 'larder:cameraId';
function savedCam() { try { return localStorage.getItem(CAM_KEY) || ''; } catch (e) { return ''; } }
function saveCam(id) { try { localStorage.setItem(CAM_KEY, id); } catch (e) {} }
const VIDEO_HD = { width: { ideal: 1920 }, height: { ideal: 1080 } };

async function getStream(deviceId) {
  const tries = [];
  if (deviceId) tries.push({ deviceId: { exact: deviceId }, ...VIDEO_HD });
  tries.push({ facingMode: { ideal: 'environment' }, ...VIDEO_HD }, { facingMode: 'environment' }, true);
  let last;
  for (const video of tries) {
    try { return await navigator.mediaDevices.getUserMedia({ video, audio: false }); }
    catch (e) { last = e; if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) throw e; }
  }
  throw last;
}

async function backCameras() {
  try {
    const all = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput' && d.deviceId);
    const back = all.filter(d => /back|rear|environment/i.test(d.label));
    return back.length ? back : all;
  } catch (e) { return []; }
}

// Samsung and other multi-lens Android phones list several back cameras (main, ultra-wide, zoom).
// Chrome can hand over a lens that can't focus close. On Android "camera2 0" is the main lens.
function mainBackCamera(list) {
  return list.find(d => /camera2 0\b/.test(d.label)) || null;
}

let camSession = null;

function trackDeviceId(s) {
  const t = s.stream && s.stream.getVideoTracks()[0];
  return (t && t.getSettings && t.getSettings().deviceId) || '';
}

function stopTracks(s) {
  if (s.stream) s.stream.getTracks().forEach(t => { try { t.stop(); } catch (e) {} });
  s.stream = null;
  if (s.video) s.video.srcObject = null;
}

async function openStream(s, deviceId) {
  stopTracks(s);
  const stream = await getStream(deviceId);
  if (!s.active) { stream.getTracks().forEach(t => t.stop()); return; }
  s.stream = stream;
  s.video.srcObject = stream;
  try { await s.video.play(); } catch (e) {}
  const track = stream.getVideoTracks()[0];
  if (track) track.addEventListener('ended', () => { if (s.active && s.stream === stream && !document.hidden) restartStream(s); });
  s.lastAdvance = Date.now();
}

// Reopen the camera (frozen/black preview, camera taken by another app, back from background).
async function restartStream(s, deviceId) {
  if (!s.active || s.restarting) return;
  s.restarting = true;
  try {
    await openStream(s, deviceId || trackDeviceId(s) || savedCam());
    if (s.active) await setupCameraControls();
  } catch (e) {
    console.error('Camera restart failed', e);
    if (s.active) showScanError('The camera stopped. Tap Scan barcode to try again, or take a photo of the barcode.');
  } finally { s.restarting = false; }
}

async function endSession(s) {
  s.active = false;
  stopTracks(s);
  if (camSession === s) camSession = null;
}

document.addEventListener('visibilitychange', () => {
  const s = camSession;
  if (!s || !s.active) return;
  if (document.hidden) stopTracks(s); // free the camera while the app is in the background
  else restartStream(s);
});

$('switchCamBtn').onclick = async () => {
  const s = camSession;
  if (!s || !s.active || s.cams.length < 2) return;
  const cur = trackDeviceId(s);
  const i = s.cams.findIndex(d => d.deviceId === cur);
  const next = s.cams[(i + 1) % s.cams.length];
  saveCam(next.deviceId);
  await restartStream(s, next.deviceId);
  $('scanHint').textContent = 'Camera ' + ((i + 1) % s.cams.length + 1) + ' of ' + s.cams.length + '. The app remembers this choice.';
};

// The region read at full resolution; matches the box drawn on screen (.scan-box),
// as a share of the part of the frame that is visible (the video is shown cropped to 4:3).
const SCAN_BAND = { x: 0.04, y: 0.2, w: 0.92, h: 0.6 }, VIEW_ASPECT = 4 / 3;

// Part of the camera frame shown on screen (CSS object-fit: cover), in video pixels.
function visibleRegion(v) {
  const vw = v.videoWidth, vh = v.videoHeight, r = v.getBoundingClientRect();
  const aspect = (r.width && r.height) ? r.width / r.height : VIEW_ASPECT;
  return vw / vh > aspect
    ? { x: (vw - vh * aspect) / 2, y: 0, w: vh * aspect, h: vh }
    : { x: 0, y: (vh - vw / aspect) / 2, w: vw, h: vw / aspect };
}
const TIP_AFTER_MS = 8000;

function waitFrame(v) {
  return new Promise(resolve => {
    if (v.requestVideoFrameCallback && !v.paused) {
      let done = false;
      const t = setTimeout(() => { done = true; resolve(); }, 300); // keeps the watchdog running if frames stop
      v.requestVideoFrameCallback(() => { if (!done) { clearTimeout(t); resolve(); } });
    } else setTimeout(resolve, 60);
  });
}

function handleRead(raw) {
  const code = normCode(raw);
  if (scanHandled || !acceptScan(code)) return; // ignore misreads, keep scanning
  const r = confirmRead(code);
  if (r === code) {
    scanHandled = true;
    if (navigator.vibrate) { try { navigator.vibrate(60); } catch (e) {} }
    onScan(code);
  } else if (r) {
    $('scanHint').textContent = 'Reading… hold still';
  }
}

async function scanLoop(s) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  s.startedAt = Date.now();
  while (s.active) {
    await waitFrame(s.video);
    if (!s.active || scanHandled) break;
    const v = s.video;
    if (document.hidden || !s.stream || s.restarting) continue;
    // Watchdog: a preview that stops moving (black or frozen) gets the camera reopened.
    if (v.currentTime !== s.lastTime) { s.lastTime = v.currentTime; s.lastAdvance = Date.now(); }
    else if (Date.now() - s.lastAdvance > 3000) { s.lastAdvance = Date.now(); restartStream(s); continue; }
    if (v.paused) v.play().catch(() => {});
    if (!v.videoWidth || v.readyState < 2) continue;

    // Mostly the band inside the box at full resolution; every third frame the whole picture.
    s.frames++;
    const whole = s.frames % 3 === 0, vis = visibleRegion(v);
    const sx = whole ? 0 : Math.round(vis.x + vis.w * SCAN_BAND.x), sy = whole ? 0 : Math.round(vis.y + vis.h * SCAN_BAND.y);
    const sw = whole ? v.videoWidth : Math.round(vis.w * SCAN_BAND.w), sh = whole ? v.videoHeight : Math.round(vis.h * SCAN_BAND.h);
    if (canvas.width !== sw || canvas.height !== sh) { canvas.width = sw; canvas.height = sh; }
    ctx.drawImage(v, sx, sy, sw, sh, 0, 0, sw, sh);

    // If the phone's own reader finds nothing for a few seconds, ZXing gets every other frame too.
    const eng = (s.alt && s.frames % 2 === 0) ? s.alt : s.engine;
    let found = [];
    try { found = await eng.detector.detect(canvas); }
    catch (e) {
      if (eng.kind === 'native') {
        console.warn('Native barcode detector failed, using ZXing', e);
        try { s.engine = await getZxingDetector(); detectorPromise = Promise.resolve(s.engine); s.alt = null; }
        catch (e2) { return fallbackToHtml5(s); }
      }
      continue;
    }
    if (!s.active) break;
    found.forEach(b => handleRead(b.rawValue));

    const waited = Date.now() - s.startedAt;
    if (!s.alt && !s.altLoading && s.engine.kind === 'native' && waited > 3000) {
      s.altLoading = true;
      getZxingDetector().then(a => { s.alt = a; }).catch(() => {});
    }
    if (!s.tipShown && waited > TIP_AFTER_MS && !recentReads.length) {
      s.tipShown = true;
      $('scanHint').textContent = 'Not reading? Tap the barcode on screen to focus, hold the phone a bit further away, try Switch camera, or take a photo instead.';
    }
  }
}

async function fallbackToHtml5(s) {
  await endSession(s);
  if (scanner && scanner.session === s) scanner = null;
  if (typeof Html5Qrcode === 'undefined') {
    showScanError('The barcode reader couldn\'t load (no connection?). Type the number below or add the item manually.');
    return;
  }
  const reader = $('reader');
  reader.innerHTML = '';
  startHtml5Scan(reader);
}

async function startCameraScan(reader) {
  const s = { active: true, stream: null, video: null, engine: null, alt: null, cams: [], frames: 0, lastTime: -1, lastAdvance: 0 };
  camSession = s;
  scanner = { session: s, stop: () => endSession(s), clear() {} }; // so safeStop() ends this session
  CONFIRM_READS = 2; // ML Kit / ZXing-C++ misread far less than html5-qrcode

  const video = document.createElement('video');
  video.setAttribute('playsinline', ''); video.setAttribute('muted', ''); video.muted = true; video.autoplay = true;
  const box = document.createElement('div'); box.className = 'scan-box';
  reader.append(video, box);
  s.video = video;

  const enginePromise = getDetector(); // load the reader while the camera starts
  enginePromise.catch(() => {});
  try {
    await openStream(s, savedCam());
    if (!s.active) return;
    s.cams = await backCameras();
    if (!savedCam()) {
      const main = mainBackCamera(s.cams), cur = trackDeviceId(s);
      if (main && cur && main.deviceId !== cur) await openStream(s, main.deviceId);
    }
  } catch (e) {
    if (s.active) { await endSession(s); throw e; }
    return;
  }
  if (!s.active) return;
  reader.classList.add('scanning');
  await setupCameraControls();
  try { s.engine = await enginePromise; }
  catch (e) { console.warn('Barcode reader failed to load, using html5-qrcode', e); return fallbackToHtml5(s); }
  if (s.active) scanLoop(s);
}

function describeCameraError(e) {
  const name = e && (e.name || '');
  const text = String(e && (e.message || e) || '');
  return (name === 'NotAllowedError' || /permission|notallowed/i.test(text))
    ? 'Camera permission was denied. Check your browser\'s site settings and allow camera access, then try again.'
    : (name === 'NotFoundError' || /notfound|no camera|requested device not found/i.test(text))
    ? 'No camera was found on this device.'
    : (name === 'NotReadableError' || /notreadable|could not start/i.test(text))
    ? 'The camera is busy in another app. Close that app, then tap Scan barcode again.'
    : !window.isSecureContext
    ? 'The camera needs a secure (https://) page. Open the app from its https address instead.'
    : 'Couldn\'t start the camera. You can take a photo of the barcode or add the item manually instead.';
}

document.getElementById('scanBtn').onclick = async () => {
  const reader = document.getElementById('reader');
  await safeStop();
  resetReaderStyle();
  reader.classList.remove('scanning');
  reader.style.display = 'block'; // not flex: the video must get the full width
  reader.innerHTML = '';
  document.getElementById('closeScan').style.display = 'block';
  showScanExtras(true);
  document.getElementById('scanHint').style.display = '';
  scanHandled = false;
  recentReads = [];

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showScanError(window.isSecureContext
      ? 'This browser can\'t use the camera. Take a photo of the barcode or type the number below.'
      : 'The camera needs a secure (https://) page. Open the app from its https address instead.');
    return;
  }
  try {
    await startCameraScan(reader);
  } catch (e) {
    console.error('Scanner start failed', e);
    showScanError(describeCameraError(e));
  }
};

// Old engine, kept as a fallback for when the barcode reader above can't be loaded.
async function startHtml5Scan(reader) {
  CONFIRM_READS = 3;
  try {
    scanner = makeScanner();
    await scanner.start(
      { facingMode: 'environment' },
      {
        fps: 15,
        qrbox: (w, h) => {
          const width = Math.floor(Math.min(w * 0.9, 360));
          return { width, height: Math.floor(Math.min(h * 0.6, width * 0.5)) };
        },
        videoConstraints: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }
      },
      handleRead,
      () => {}
    );
    reader.classList.add('scanning');
    await setupCameraControls();
  } catch (e) {
    console.error('Scanner start failed', e);
    showScanError(describeCameraError(e));
  }
}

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

// Read a barcode from a photo with the same engine as the live camera.
// Tries a few sizes: phone photos are large, and a smaller copy often reads better when slightly blurred.
async function loadImage(file) {
  if (window.createImageBitmap) { try { return await createImageBitmap(file); } catch (e) {} }
  const url = URL.createObjectURL(file);
  try { const img = new Image(); img.src = url; await img.decode(); return img; }
  finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

async function decodePhoto(file) {
  const engines = [];
  try { engines.push(await getDetector()); } catch (e) {}
  if (engines[0] && engines[0].kind === 'native') { try { engines.push(await getZxingDetector()); } catch (e) {} }
  if (engines.length) {
    const img = await loadImage(file);
    const w = img.width || img.naturalWidth, h = img.height || img.naturalHeight;
    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
    const scales = [...new Set([1600, 0, 900].map(m => m ? Math.min(1, m / Math.max(w, h)) : 1))];
    for (const eng of engines) {
      for (const k of scales) {
        canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        try {
          const hit = (await eng.detector.detect(canvas)).map(b => normCode(b.rawValue)).find(acceptScan);
          if (hit) return hit;
        } catch (e) { console.warn('Photo decode failed', e); }
      }
    }
  }
  if (typeof Html5Qrcode !== 'undefined') return normCode(await makeScanner().scanFile(file, false));
  return '';
}

document.getElementById('photoInput').onchange = async (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    await safeStop();
    $('scanHint').textContent = 'Reading the photo…';
    const text = await decodePhoto(file);
    if (!acceptScan(text)) throw new Error('Unreadable barcode: ' + text);
    onScan(text);
  } catch (err) {
    console.error('Photo scan failed', err);
    showScanError('No barcode found in that photo. Try again closer, sharp and well lit, or type the number below.');
  }
};
$('photoBtn').onclick = () => {
  $('photoInput').click(); // must happen first, inside the tap
  // Free the live camera so the phone's camera app can use it.
  showScanError('Take a sharp photo of the barcode, or tap Scan barcode to use the live camera again.');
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
