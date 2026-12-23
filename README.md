# DoDiet

One person, one SQLite diary, with a mobile layout for Android browsers and a wider desktop view. The app runs on one Node process and uses the same server-side diary from both browsers. It has no runtime npm dependencies, API keys, analytics, third-party network requests or build step.

## Try it on this computer

Use a patched Node.js 24 LTS release (24.14 or newer with built-in SQLite). Local tests used 24.24.0 and 26.13.1.

```sh
cd DoDiet
node server.js
```

Open [DoDiet on loopback](http://127.0.0.1:3187). Use the numeric address as printed. On the first visit set a unique password of 12–256 characters. This first-use form is for a trusted local computer and is disabled in production. No preset password, account registration, or recovery email. Stop the foreground server with Ctrl+C.

* Select a meal’s **+** or the main **Add food** control. Search names, pick a recent food or create one from a label. **My foods** lists your custom foods. A custom serving requires its gram weight and the four values per serving.
* Select grams, ounces, a custom serving or an available USDA measure. Check the weight and nutrients, choose a meal and date, then save. Tap a row to edit the portion, meal or day, or delete it with confirmation. Replacing an item with another food requires adding the new food and removing the old entry.
* **Targets** starts with example numbers. Set your own goals. **Trends** shows 7 or 30 days ending on the selected date. Averages exclude empty days. Current targets apply to the whole chart. Nutrition uses unrounded portion calculations and rounds display values.
* On mobile, tap the date to choose a day or use the side arrows. The bottom center **+** opens the food picker. Dark mode follows the browser. On desktop, the arrows step by week. **Account → Sign out** ends this browser session.
* Both devices must use the same server address. Bringing the diary back to the foreground or reloading refreshes it. There is no offline queue or continuous live sync. If the connection drops during a save, check the diary before resubmitting.

Local data is in `data/diary.sqlite` by default. `DODIET_DATA` selects a different directory. Keep the whole directory private. Stop the server and use `node scripts/password.js --reset` in the same data environment to reset a forgotten password. Restarting the process signs out all browsers. An unexpired session lasts up to seven days.

## Hosting and recovery

Follow [the Oracle Linux / Ubuntu runbook](deploy/README.md) for a separate service user, host checks, HTTPS, backup, restore and migration. Keep the app bound to loopback. A phone cannot reach the laptop's loopback URL directly. The hosted HTTPS address is the shared access point. Use the migration procedure to take local records to the VPS.

On Android, open the hosted HTTPS address in Chrome. Use **⋮ → Add to Home screen → Install**, or **Install app** on browsers that use that label. Open DoDiet from the launcher. Use the same diary password as on desktop. The installed app needs an internet connection. Its service worker shows a reconnect page and does not store diary data or queue writes offline.

The database includes the owner password hash. The SQLite files themselves are plaintext. Keep the directory and host protected and store encrypted backups off the server. Sessions are in memory. DoDiet uses salted scrypt, random HttpOnly SameSite cookies, same-origin checks, and a global sign-in throttle for the single owner. Production requires the exact HTTPS host and a trusted proxy supplying the forwarded scheme. See [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) and [session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).

## Testing

```sh
node --test tests/*.test.js
```

This uses isolated test databases. Set `TEST_AGE=1` with `age` and `age-keygen` on PATH to run the encrypted backup test too. The optional checks use local processes and temporary data.

- `node tests/proxy.mjs` requires Caddy and OpenSSL on PATH and tests a local HTTPS connection with a temporary certificate. It leaves system trust unchanged.
- `node tests/browser.mjs` requires `playwright-core` and Chromium. Install the developer-only package with `npm install --no-save --package-lock=false playwright-core` and set `DODIET_CHROME` to a Chromium executable. To capture sample-only previews, set `DODIET_SCREENSHOTS` to an output directory. The test drives two browser contexts using one in-memory diary. Do not enable screenshots in a real user profile.

## Food catalog and assets

Data from the U.S. Department of Agriculture, Agricultural Research Service, [FoodData Central, SR Legacy, April 2018](https://fdc.nal.usda.gov/download-datasets/). The compressed local catalog includes 7,793 records with energy (kcal), protein, carbohydrate and total fat (g) per 100 g plus available gram weights for household measures. Search returns up to 60 matching USDA results and matching custom foods. It shortens a few common names and includes the source description in the portion form. For a different brand or preparation, use its label. Custom food changes affect future entries. Logged entries store their own food snapshots.

The bundled catalog is ready to use. To rebuild it, extract the [USDA SR Legacy JSON](https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_json_2018-04.zip) outside the app, then run `node scripts/catalog.js PATH_TO_EXTRACTED_JSON`. Only the compressed derivative belongs in the deployment.

The interface uses a local copy of DM Sans via Fontsource and a subset of Lucide icons. License notices are in [dm-sans-license.txt](public/dm-sans-license.txt) and [lucide-license.txt](public/lucide-license.txt).

Future work can add micronutrients, private recipes, barcode entry and reporting. There are no social or AI features in this version.
