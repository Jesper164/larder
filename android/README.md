# Larder for Android

The Android app is a **Trusted Web Activity (TWA)**: a small native shell that opens
https://jesper164.github.io/larder/ full screen in the phone's Chrome. The web app stays the one
source of truth, so every push to `main` updates the Android app too, with no new Play release.

Why TWA and not a WebView wrapper (Capacitor/Cordova): it runs in real Chrome, so camera scanning
(BarcodeDetector), the service worker, push notifications and **Google sign-in** keep working.
Google blocks its sign-in page inside embedded WebViews.

## What's in the repo

| File | Purpose |
| --- | --- |
| `android/twa-manifest.json` | App settings: package id `io.github.jesper164.larder`, URL, colours, icons, version |
| `android/generate.mjs` | Generates the Android project from `twa-manifest.json` with Bubblewrap's library |
| `android/assetlinks.json` | Template for the file that proves you own the site (see step 3) |
| `.github/workflows/android.yml` | Builds the app on GitHub: a debug APK, or a signed `.aab` + `.apk` once you add a key |

## 1. Try it on your phone (no setup)

1. On GitHub open **Actions → Android app → Run workflow** (or it runs by itself when `android/` changes).
2. When it finishes, download the `larder-android-N` artifact, unzip it and copy `larder-debug.apk` to the phone.
3. Open it on the phone and allow "install unknown apps" for your file manager.

Until step 3 below is done, Chrome shows a small address bar at the top of the app. That is expected.

## 2. Create your signing key (once, keep it safe)

On a computer with Java (Android Studio includes it):

    keytool -genkeypair -v -keystore larder.keystore -alias larder -keyalg RSA -keysize 2048 -validity 10000

Store `larder.keystore` and both passwords in a password manager. **Never commit it.**
With Play App Signing (the default), this is only your *upload* key; Google can reset it if lost.

Then in the repo: **Settings → Secrets and variables → Actions → New repository secret**:

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | output of `base64 -i larder.keystore` (macOS) or `base64 -w0 larder.keystore` (Linux) |
| `ANDROID_KEYSTORE_PASSWORD` | the keystore password |
| `ANDROID_KEY_PASSWORD` | the key password (same as above if you pressed Enter) |
| `ANDROID_KEY_ALIAS` | optional, defaults to `larder` |

Run the workflow again. It now produces `larder-release.aab` (for Play) and `larder-release.apk`
(to sideload), and the run summary shows the key's SHA-256 fingerprint.

## 3. Prove you own the site (removes the address bar)

Android checks `https://jesper164.github.io/.well-known/assetlinks.json`. That is the **root** of the
domain, not `/larder/`, so it can't live in this repo:

1. Create a public repo named exactly `jesper164.github.io` and enable Pages on it (branch `main`, root).
2. Add an empty file `.nojekyll` (otherwise GitHub Pages hides the `.well-known` folder).
3. Copy `android/assetlinks.json` to `.well-known/assetlinks.json` in that repo and replace the placeholders:
   - `REPLACE_WITH_UPLOAD_KEY_SHA256`: the fingerprint from the workflow summary.
   - `REPLACE_WITH_PLAY_APP_SIGNING_KEY_SHA256`: from Play Console → your app → **Test and release → App integrity → App signing**
     (only after the first upload; remove the line until then).
4. Check it with https://developers.google.com/digital-asset-links/tools/generator

`/larder/` keeps working as before; a user site doesn't affect project sites.
If you later move to your own domain, change `host` in `twa-manifest.json` and serve assetlinks there.

## 4. Publish on Google Play

1. Create a developer account at https://play.google.com/console (one-time US$25, identity check).
2. **Create app** → name Larder, app, free.
3. Fill in the store listing (needs a 512×512 icon: `icons/icon-512.png`, a 1024×500 feature graphic,
   at least 2 phone screenshots), the content rating questionnaire, data safety form and a privacy policy URL.
   Once sign-in and cloud sync ship, the data safety form must mention account and grocery data.
4. Upload `larder-release.aab` to a testing track.
5. New *personal* accounts must run a **closed test with at least 12 testers for 14 days** before they
   can apply for production access ([Google's rules](https://support.google.com/googleplay/android-developer/answer/14151465)).

## Releasing updates

- Web changes (app.js, styles, etc.): just push to `main`. The Android app loads the live site.
- Native changes (name, colours, icon, package): edit `twa-manifest.json`, run the workflow and upload the new `.aab`.
  The version code is the workflow run number, so it always goes up.

## Build locally instead (optional)

With Node 22, JDK 17 and the Android SDK (`ANDROID_HOME`) installed:

    cd android
    npm install --no-save --no-package-lock @bubblewrap/core@1.28.1
    node generate.mjs build
    cd build && ./gradlew assembleDebug

Or use the Bubblewrap CLI (`npx @bubblewrap/cli build`) from the `android/` folder, which reads the same `twa-manifest.json`
and signs with `android.keystore`.

## Notes

- `enableNotifications` is on, so web push reminders (roadmap) will show as normal Android notifications.
- Google sign-in runs in Chrome, so Google allows it. Still test the full sign-in round trip in the installed app once it ships.
- Camera permission is asked by Chrome the first time, like on the web.
