// Generates the Android (Trusted Web Activity) project from twa-manifest.json, using Bubblewrap's library.
// Usage (from this folder):
//   npm install --no-save --no-package-lock @bubblewrap/core@1.28.1
//   node generate.mjs build            -> Android Studio / Gradle project in android/build
// Optional env: VERSION_CODE (whole number, must go up for every Play upload), VERSION_NAME.
// Icons and the web manifest are downloaded from the live site, so deploy first.
import { TwaManifest, TwaGenerator, ConsoleLog } from '@bubblewrap/core';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(here, process.argv[2] || 'build');
const twa = await TwaManifest.fromFile(path.join(here, 'twa-manifest.json'));

if (process.env.VERSION_CODE) twa.appVersionCode = parseInt(process.env.VERSION_CODE, 10);
if (process.env.VERSION_NAME) twa.appVersionName = process.env.VERSION_NAME;

const problem = twa.validate();
if (problem) { console.error('twa-manifest.json: ' + problem); process.exit(1); }

fs.rmSync(outDir, { recursive: true, force: true });
await new TwaGenerator().createTwaProject(outDir, twa, new ConsoleLog('larder'));
console.log(`Android project for ${twa.packageId} v${twa.appVersionName} (${twa.appVersionCode}) written to ${outDir}`);
