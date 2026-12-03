# Larder

Scan groceries, add a best-before date, and see what to eat first. Installable web app (PWA), no build step.

## Features
- Barcode scan with the phone camera (focus/zoom/light controls, lens switch), photo-of-barcode fallback, typed barcode number, manual entry
- Barcode reading: the browser's own `BarcodeDetector` (Chrome on Android), plus ZXing-C++ in WebAssembly ([barcode-detector](https://github.com/Sec-ant/barcode-detector), ~1 MB, loaded from jsDelivr on first scan) when there is no native reader or it finds nothing; html5-qrcode is only a last fallback
- Best-before date scan: reads the printed date with OCR (browser TextDetector, else Tesseract.js loaded on first use)
- Product name lookup from Open Food Facts, remembered per barcode
- Eat now / Eat soon / Fresh grouping, locations (fridge/freezer/pantry), quantity, search, edit
- "Recently eaten" with Buy again
- Works offline after first load; data is stored on the device (localStorage)
- Optional Google sign-in with cloud sync (Firebase): the same Larder on all your devices, still works offline

## Files
- `index.html` – markup
- `styles.css` – styling (light/dark)
- `app.js` – app logic, local storage layer (`makeLocalDb`), sign-in/sync wiring, Open Food Facts lookup (`lookupProduct`)
- `cloud.js` – Google sign-in and Firestore storage with the same collection/doc calls as `makeLocalDb`
- `firebase-config.js` – your Firebase project settings (`null` = no sign-in, device-only storage)
- `firestore.rules` – database security rules (paste into the Firebase console)
- `datescan.js` – best-before date scanning: camera, OCR, date parsing (`LarderDates.parseDates`)
- `sw.js` – offline cache; `manifest.webmanifest` + `icons/` – installability

## Run locally
    python3 -m http.server 8000
Open http://localhost:8000 on the same computer. The camera only works on `localhost` or HTTPS, so to test on a phone deploy it (below).

## Test on your phone
Deploy the folder to any static HTTPS host:
- Netlify Drop: drag this folder onto https://app.netlify.com/drop
- GitHub Pages or Cloudflare Pages: push the folder and enable Pages
Open the URL on the phone, allow camera, then "Add to Home Screen".

## Sign-in and sync (Firebase)
Without a config the app works as before, with data only on the device. To turn on Google sign-in:

1. Create a project at https://console.firebase.google.com (Analytics not needed). The free Spark plan is enough.
2. **Build > Authentication > Get started > Sign-in method > Google > Enable**, pick a support email, Save.
3. **Authentication > Settings > Authorized domains > Add domain**: `jesper164.github.io` (plus any other host you deploy to; `localhost` is there already).
4. **Build > Firestore Database > Create database** (production mode, a location near you, e.g. `eur3`). Then **Rules**: replace the text with `firestore.rules` from this repo and **Publish**.
5. **Project settings (gear) > Your apps > Web (`</>`)**: register an app (no Hosting needed) and copy the `firebaseConfig` object into `firebase-config.js` as `window.LARDER_FIREBASE = {...}`.

How it works:
- Sign-in uses Google with a popup (`signInWithPopup`), which also works in the installed app on Android (Chrome/TWA). If the popup is blocked it falls back to a redirect.
- Data lives under `households/{id}/items|products|eaten`. Each person gets their own household on first sign-in; the rules only let members read or write it. Sharing a household with invite links is the next step.
- On first sign-in, everything already stored on that device is moved into the account (a backup stays in `localStorage` under `larder:backup`). Items added while signed out are moved on the next sign-in.
- Firestore keeps a copy on the device, so the list loads and changes save offline; they sync when the connection is back. Signing out removes that copy from the device.
- Firebase SDK is loaded from `gstatic.com` (version pinned in `cloud.js`) and cached by the service worker.
- Local testing: `firebase emulators:start --only auth,firestore` and add `emulatorHost: '127.0.0.1'` to the config.

## Known limits
- Barcodes don't contain dates. The date scan reads printed text; dot-matrix/inkjet prints, curved or shiny packs read poorly, so always check the result.
- The first barcode scan on a phone without a native reader (e.g. iPhone) needs a connection to download the reader; after that it's cached.
- Date scan needs a connection the first time (Tesseract.js + language data, a few MB, from jsDelivr).
- Open Food Facts coverage varies; unknown products fall back to manual naming.
- Before sharing publicly, read the Open Food Facts API terms and submit their usage form. Keep the credit line.

## Roadmap
1. Households: invite links so several people share one Larder (sign-in and sync are done).
2. Expiry reminders (push notifications).
3. Export/backup.
