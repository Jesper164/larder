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

## Files
- `index.html` – markup
- `styles.css` – styling (light/dark)
- `app.js` – app logic, local storage layer (`makeLocalDb`), Open Food Facts lookup (`lookupProduct`)
- `datescan.js` – best-before date scanning: camera, OCR, date parsing (`LarderDates.parseDates`)
- `sw.js` – offline cache; `manifest.webmanifest` + `icons/` – installability
- `android/` + `.github/workflows/android.yml` – Android app (Trusted Web Activity) for Google Play, see [android/README.md](android/README.md)

## Run locally
    python3 -m http.server 8000
Open http://localhost:8000 on the same computer. The camera only works on `localhost` or HTTPS, so to test on a phone deploy it (below).

## Test on your phone
Deploy the folder to any static HTTPS host:
- Netlify Drop: drag this folder onto https://app.netlify.com/drop
- GitHub Pages or Cloudflare Pages: push the folder and enable Pages
Open the URL on the phone, allow camera, then "Add to Home Screen".

## Android app
The same web app is packaged for Android and Google Play as a Trusted Web Activity (it runs in Chrome, so scanning and Google sign-in work). Build, signing and Play steps: [android/README.md](android/README.md).

## Known limits
- No sync between devices yet (data lives in each browser).
- Barcodes don't contain dates. The date scan reads printed text; dot-matrix/inkjet prints, curved or shiny packs read poorly, so always check the result.
- The first barcode scan on a phone without a native reader (e.g. iPhone) needs a connection to download the reader; after that it's cached.
- Date scan needs a connection the first time (Tesseract.js + language data, a few MB, from jsDelivr).
- Open Food Facts coverage varies; unknown products fall back to manual naming.
- Before sharing publicly, read the Open Food Facts API terms and submit their usage form. Keep the credit line.

## Roadmap
1. Sync + households: replace `makeLocalDb()` with Supabase or Firebase (same collection/doc calls: `items`, `products`, `eaten`), add sign-in and invite links.
2. Expiry reminders (push notifications).
3. Export/backup.
