# DoDiet

One person, one SQLite diary, with a mobile layout for Android browsers and a wider desktop view. The app runs on one Node process and uses the same server-side diary from both browsers. No runtime npm install, API keys, analytics or build step are needed. An optional barcode lookup contacts Open Food Facts only after you choose to search it.

## Try it on this computer

Use a patched Node.js 24 LTS release (24.14 or newer with built-in SQLite). Local tests used 24.24.0 and 26.13.1.

```sh
cd DoDiet
node server.js
```

Open [DoDiet on loopback](http://127.0.0.1:3187). Use the numeric address as printed. On the first visit set a unique password of 12–256 characters. This first-use form is for a trusted local computer and is disabled in production. No preset password, account registration, or recovery email. Stop the foreground server with Ctrl+C.

* Select a meal’s **+** or the main **Add food** control. Search names, scan a barcode, pick a recent food or create one from a label. **My foods** lists saved foods. Enter a serving in grams or milliliters and the four macro/energy values per serving. Liquid portions stay in ml. There is no assumed weight conversion.
* Select grams, ounces, a custom serving or an available USDA measure. Check the weight and nutrients, choose a meal and date, then save. Tap a row to edit the portion, meal or day, or delete it with confirmation. Replacing an item with another food requires adding the new food and removing the old entry.
* **Targets** starts with example numbers. Set your own goals. **Trends** shows 7 or 30 days ending on the selected date. Averages exclude empty days. Current targets apply to the whole chart. Nutrition uses unrounded portion calculations and rounds display values.
* On mobile, tap the date to choose a day or use the side arrows. The bottom center **+** opens the food picker. Dark mode follows the browser. On desktop, the arrows step by week. **Account → Sign out** ends this browser session.
* Both devices must use the same server address. Bringing the diary back to the foreground or reloading refreshes it. There is no offline queue or continuous live sync. If the connection drops during a save, check the diary before resubmitting.

Local data is in `data/diary.sqlite` by default. `DODIET_DATA` selects a different directory. Keep the whole directory private. Stop the server and use `node scripts/password.js --reset` in the same data environment to reset a forgotten password. Restarting the process signs out all browsers. An unexpired session lasts up to seven days.

## Barcodes and label review

In **Add food → Scan** or **Foods → Scan**, allow the rear camera on HTTPS and hold the bars horizontally in the guide. Frames stay on-device. The browser's native detector and a locally bundled ZXing fallback support EAN-8, EAN-13, UPC-A and UPC-E. If the camera is unavailable, type the digits including leading zeros. For compressed UPC-E select that format. Manual input also accepts GTIN-14. Check digits are required. Equivalent UPC-A and zero-padded GTINs share one saved food.

DoDiet first checks **My foods**. For a missing code choose **Enter label myself** or **Search Open Food Facts**. Only the latter sends a barcode from the server to [Open Food Facts](https://world.openfoodfacts.org/), which also sees the server IP and application identifier. The server does not forward cookies, camera images, portions, goals or diary entries. Public results are cached in memory for one hour (misses for five minutes). Lookups are limited to 12 new requests per minute, below the [product read limit](https://openfoodfacts.github.io/openfoodfacts-server/api/). Failures do not create foods or log entries. An internet connection to the diary server is still required.

Check the product name, units and every amount against the label. Crowd-sourced data can be incomplete or outdated. The form shows nutrition per displayed serving. If changing that size, enter the corresponding amounts too. To scale the amount eaten use **Save & choose portion** and then change the portion. A recognized code opens the saved food directly. **Edit label** corrects future logs. **Add to diary** is a separate explicit step.

Product data is attributed to [Open Food Facts contributors](https://world.openfoodfacts.org/data) under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/). This project distributes no product dump or images. Saved label corrections stay in the private diary. Review [attribution and share-alike terms](https://openfoodfacts.github.io/openfoodfacts-server/api/tutorials/license-be-on-the-legal-side/) before redistributing derived data. [Normalized nutrition fields](https://openfoodfacts.github.io/documentation/docs/Product-Opener/schemas/schemas/product/) are per 100 g or 100 ml and use grams for mass, irrespective of the contributor's input unit. Energy uses kcal or kJ divided by 4.184. Check volume and serving information especially when units are missing.

## Vitamins and minerals

* **Diary → Vitamins & minerals** opens totals for the selected date. **Edit targets**, or **Targets → Vitamins & minerals**, lets you set individual daily goals. Leave a goal blank to turn its progress bar off. No personal recommendations are inferred.
* Tracked vitamins are A (RAE), B1, B2, B3, B6, total folate, B12, C, D, E and K. Minerals are calcium, copper, iron, magnesium, manganese, phosphorus, potassium, selenium, sodium and zinc. Each field shows mg or µg. The [field definitions](public/shared.js) map exact USDA IDs and corresponding label fields. Vitamin A is not inferred from an unspecified label value.
* On the food or portion form expand **Vitamins & minerals**. Blank means unknown. An explicit zero is included. Daily fractions count reporting entries out of all entries. Totals with incomplete coverage are partial. **Trends → Metric** shows 7 or 30 days. Partial days are marked, unreported days are excluded from the average, and reported zeros count.
* The v2 SQLite upgrade adds food and target columns in a transaction. It preserves earlier portions, targets and all original entry snapshots unchanged. Pre-upgrade entries have unknown micronutrients, including USDA foods. Changing their portion does not invent missing amounts. New entries freeze the values available when logged.

## Hosting and recovery

Follow [the Oracle Linux / Ubuntu runbook](deploy/README.md) for a separate service user, host checks, HTTPS, backup, restore and migration. Keep the app bound to loopback. A phone cannot reach the laptop's loopback URL directly. The hosted HTTPS address is the shared access point. Use the migration procedure to take local records to the VPS.

On Android, open the hosted HTTPS address in Chrome. Use **⋮ → Add to Home screen → Install**, or **Install app** on browsers that use that label. Open DoDiet from the launcher. Use the same diary password as on desktop. The installed app needs an internet connection. Its service worker shows a reconnect page and does not store diary data or queue writes offline.

The database includes the owner password hash. The SQLite files themselves are plaintext. Keep the directory and host protected and store encrypted backups off the server. Sessions are in memory. DoDiet uses salted scrypt, random HttpOnly SameSite cookies, same-origin checks, and a global sign-in throttle for the single owner. Production requires the exact HTTPS host and a trusted proxy supplying the forwarded scheme. See [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) and [session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).

Before upgrading from v0.1, take and verify an encrypted snapshot. Update the separately installed snapshot and restore tools on both the VPS and the recovery computer before upgrading the app. The v0.2 tools accept both v1 and v2 snapshots. Restoring leaves the file in its original version. Opening a restored v1 diary with the new app upgrades it. For rollback, stop writes and restore the verified v1 snapshot into a fresh directory with the previous app. Preserve any newer entries separately. See [Drive backup and recovery](deploy/drive-backups.md).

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

For 7,767 of the 7,793 USDA records the source contains at least one tracked vitamin or mineral. The importer checks units and keeps unreported values absent. Rebuilding validates the input against the public nutrient IDs.

The optional camera fallback is a local ES module bundled from [ZXing JS](https://github.com/zxing-js/library) ([Apache-2.0](public/zxing-license.txt)). Rebuild only when updating the decoder, then rerun the pixel and browser tests.

```sh
npm install --no-save --package-lock=false --ignore-scripts @zxing/library@0.23.0 esbuild@0.27.4
npx --no-install esbuild scripts/decoder.js --bundle --minify --format=esm --platform=browser --legal-comments=inline --banner:js='/*! ZXing JS 0.23.0 - Copyright ZXing authors, Apache-2.0. Bundled and minified by DoDiet. See zxing-license.txt */' --outfile=public/zxing.js
```

There are no social or AI features in this version.
