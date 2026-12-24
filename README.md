# DoDiet

A private, invite-only food diary for individuals and families. Each account has its own data across Android and desktop. One Node process, one SQLite database, no runtime npm install, login provider or build step. Public barcode searches and recipe URL imports are opt-in. See the [container upgrade and rollback guide](deploy/containers.md) before upgrading an existing installation.

## New in 1.0

[Android setup, sync, privacy and build guide](docs/android.md)

* One optional native Android app combines the web diary, Health Connect, private reminders, biometrics and four widgets. The PWA and desktop browser still work independently.
* **Account → Connected devices** pairs and revokes devices. Health access, widget values and transfers in both directions start off.
* **Diary → Readings & sources** reconciles manual and device measurements. **Diary → Energy → Energy settings** offers dated tracker adjustments. Existing budgets are preserved on upgrade.

## From 0.9

See [tracking, reporting, nutrition and offline use](docs/progress.md) for the full guide and limits.

- **Diary** adds Health log, Progress photos and Nutrition insights.
- **Trends** adds comparisons, calendar, chart notes, dashboard presets and private printable summaries.
- **Targets** adds opt-in reference previews. **Foods** adds nutrient density rankings and reviewed historical CSV imports.
- **Account** adds reminders, an optional encrypted offline diary and owner-only backup status.

## From 0.8

- **Diary → All nutrients** breaks down 80 nutrient fields plus energy and the three macros. Choose Foods or Supplements, expand Nutrient ratios, or tap a nutrient to rank its contributors. Tap a meal's calories for that group. **Customize** changes meal names and order, adds groups, pins up to eight nutrients and selects which goals count toward the score.
- **Targets → More nutrients** sets optional dated minimums and upper limits. **Diary → Goal history** compares 7, 30 or 90 days of completed logs against the targets in force on each day. **Trends** can separate foods and supplements. Exports and energy balance always include both.
- **Diary → Find portions** considers multiple goals at once with an energy budget. **Foods → Compare** compares two actual portions of foods or recipes. **Foods → 家常菜** opens sixteen editable home-cooking examples.
- **Add food → Multi-add** keeps selections across searches. Review quantities, date and group before saving. **Select entries** edits portions and times, moves or copies a selection or whole day, builds a recipe from individual foods, or deletes selected entries. On touch screens swipe right to select or left to review a deletion. **Edit entry → Expand to ingredients** lets you swap or edit ingredients for just one logged recipe.

Read [how the calculations, sources and historical records work](docs/nutrition.md).

## Try it on this computer

Use a patched Node.js 24 LTS release (24.14 or newer with built-in SQLite). Local tests used 24.24.0 and 26.13.1.

```sh
cd DoDiet
node server.js
```

Open [DoDiet on loopback](http://127.0.0.1:3187). Use the numeric address as printed. On the first visit set a unique password of 12–256 characters. This first-use form is for a trusted local computer and is disabled in production. No preset password, account registration, or recovery email. Stop the foreground server with Ctrl+C.

* Select a meal’s **+** or the main **Add food** control. Search names, scan a barcode, pick a recent food or create one from a label. **My foods** lists saved foods. Enter a serving in grams or milliliters and the four macro/energy values per serving. Liquid portions stay in ml. There is no assumed weight conversion.
* Select grams, ounces, a custom serving or an available USDA measure. Check the weight and nutrients, choose a meal and date, then save. Tap a row to edit the portion, meal or day, or delete it with confirmation. Replacing an item with another food requires adding the new food and removing the old entry.
* **Targets** starts with example numbers. Set your own goals. **Trends** uses goals effective on each diary date. The existing targets serve as the baseline until the first dated change. Nutrition uses unrounded portion calculations and rounds display values.
* On mobile, tap the date to choose a day or use the side arrows. The bottom center **+** opens the food picker. Dark mode follows the browser. On desktop, the arrows step by week. **Account → Sign out** ends this browser session.
* Both devices must use the same server address. Bringing the diary back to the foreground or reloading refreshes it. Use Account → Offline diary to prepare for disconnected additions. Normal diary forms need a connection. If the connection drops during a save, check the diary before resubmitting.

Local data is in `data/diary.sqlite` by default. `DODIET_DATA` selects a different directory. Keep the whole directory private. Stop the server and use `node scripts/password.js --reset` in the same data environment to reset only the original owner password. This invalidates the previous owner recovery code. Restarting the process signs out all browsers. An unexpired session lasts up to seven days.

## Accounts and privacy

* Upgrading a single-diary version keeps its records with **owner**. A family upgrade preserves every account and its data. Sign in using your existing password, with username `owner` or the username field blank. No first-owner claim is available over HTTPS.
* **Account → Family accounts** lets the owner invite a new username. Give that person the name and invitation code privately. They choose **Use invitation**, set their own password and store the recovery code in a password manager. Invitations expire after 24 hours. Reissue replaces an unused code. Cancel removes only an unclaimed invitation. The limit is 50 accounts including the owner and pending invitations.
* **Account → Password & recovery** creates a new recovery code when changing a password. Existing owners should do this to set up recovery. **Use recovery code** at sign-in takes a username, the single-use recovery code and a new password. Old recovery codes and sessions expire after a change. If a member loses both credentials, the owner cannot take over that diary. Keep codes safe and separate from invitations.
* The owner sees member usernames and access states, can pause access and resume it, and cannot open member diaries through the app. Pausing preserves records and revokes session access. Each user gets independent targets, measurements, charts, settings, private foods, schedules, diary and exports. Local USDA data is common to all accounts. A random persistent UUID in `accounts.uid` is reserved for future explicit integration. Nothing links to another app today.
* One account per browser profile. Sign out before handing over a shared device. A session-specific header protects against writes or exports from stale tabs after a cookie changes. Devices can sign in separately. The server checks account status and revision on every private request. Use private storage for exports. Server administrators and anyone who can decrypt a whole-household backup can read all records. This is application-level isolation.

## Recipes

Choose **Foods → New recipe**. Give the batch a name and a positive serving count. Select **Add ingredient** for each food, set its quantity and unit, and check the per-serving preview. Search by name or saved barcode. To use a new package, save its label in Foods first. Recipes contain individual foods and cannot contain other recipes.

For logging by weight, enter the measured **Finished weight (g)** of the entire batch after cooking, without the container. DoDiet never infers a gram weight from milliliters. Without a finished weight, use servings, including fractions. **Foods → Recipes** lists your saved batches. Tap a recipe to log it or the pencil to edit it. You can also choose **Diary → + → Recipes**.

For example, two servings weighing 460 g together make 230 g per serving. Logging 0.75 serving and logging 172.5 g give the same nutrition. Switching between grams and servings converts the amount. Nutrition is the sum of the ingredients multiplied by the fraction eaten. Weight changes concentration only. Cooking losses, draining, and nutrient degradation aren't modeled. Choose ingredients that reflect what went into the finished dish.

Recipes, repeat meals and diary entries each keep the food values available when saved. Replacing an ingredient in a recipe changes future logs. To pick up a revised recipe in a saved schedule, remove that item and add it back. A partial nutrient total includes only the ingredients that reported a value, including explicit zeros. A dash means none reported it.

### Import, scale and duplicate

In **Foods → Import recipe** paste up to 100 lines of ingredients, or enter a public HTTPS recipe link. URL import sends the link to the server, which contacts the site without browser credentials. Avoid private links. DoDiet reads [Recipe JSON-LD](https://schema.org/Recipe) only. Pages behind logins, bot checks, client-side scripts, nonstandard markup or IPv6-only hosts may require pasting. Neither the page nor its images or scripts are saved or displayed.

Confirm each match and quantity, search for a substitute, save a missing label or explicitly omit the line. A newly saved custom food stays in the library even if you cancel the recipe. Mass and volume stay separate. Fractional quantities and some Chinese units are recognized. For ambiguous package sizes, counts or household units without an exact match, enter a measured portion. Review the source yield, servings and optional finished weight before **Save recipe**.

**Scale batch** previews scaled portions, servings and yield. Reweigh a cooked batch before using grams. **Duplicate** immediately creates an independent copy of the saved version including ingredient snapshots. Edit and save that copy for variations.

The URL reader accepts HTTPS on port 443, resolves and checks every IPv4 answer, pins one checked public address per connection and verifies TLS for the requested name. It repeats validation on at most two redirects and rejects IP literals, internal networks, credentials, compressed results and unsupported content. A request has an 8.5-second total deadline and a 1 MiB response limit. Limits are six imports per minute per account and three in flight per process. See the [implementation](lib/import.js), [OWASP SSRF guidance](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html) and [Node HTTPS API](https://nodejs.org/api/https.html).

## Meal planner and target schedules

* **Foods → Saved meals → New combination** saves a group of foods and recipes. Open it to choose the date, meal and portions. Or use **Diary → Meal plan → Plan meal** to assemble a one-off meal. The weekly calendar shows counts and planned calories. Tap the pencil to edit or move a plan.
* Choose a plan in the calendar or under its meal in Diary. **Log meal** adds the reviewed portions once. **Skip this date** removes that plan. Plans have no effect on consumed totals, reports or exports before confirmation. Changes to saved combinations leave scheduled and consumed portions intact.
* **Targets → Target schedule** sets training and rest calories and assigns each weekday to Base, Training or Rest. Select a date in Targets first. A weekly change starts on that date and lasts until the next scheduled change. The date-only menu overrides the week with a day type, Base or a specific calorie amount. **Follow week** clears the exception.
* Priority is a one-day choice, then the active weekday setting, then the date-effective base. Scheduled numbers are absolute kcal per day. They replace the base on that day, without applying Goal Rate twice. Ratios recalculate grams. Fixed grams and micronutrient goals follow the base. A missing day type or incompatible split falls back to Base. Review **Daily summary** for the applied value. **Save targets** continues to edit Base only. The Goal Rate forecast is a planning estimate based on the chosen rate and does not model calorie cycling.

## Repeat and copy meals

* **Diary or Foods → Repeat meals → New repeat** lets you choose weekdays, first eligible date, meal group and one or more foods or recipes. **Start from this diary** also lets you select entries from a logged meal. Check the start and weekdays before saving.
* Open the date in the diary, then tap **Review → Log meal** or **Skip this date**. A prompt contributes nothing to daily totals. Each schedule has one decision per calendar date, even across devices and after edits. A warning appears when an item is already in that meal. Deleting a confirmed entry does not reset the decision. No entries are created in the background. The device chooses its local date and the server evaluates that exact calendar date.
* For schedule changes, select the repeat, edit its items or weekdays, uncheck **Active** to pause, or choose **Stop** and confirm deletion. Already logged portions stay intact.
* Open the destination diary date and choose **Copy meal**. Review the earlier date, meal, checked items and destination. **Copy selected** adds independent entries with the original portions and nutrition. Already copied items are disabled for that destination. Changing a source entry on another device during review cancels the whole copy. Reopen the form to refresh. Meals and recipes accept up to 100 items per operation.

## Tracking your day

* Use **Diary → Water** for quick additions or a corrected daily total in ml or US fluid ounces. **Body** tracks one weight, body fat percentage, waist, hips, chest, upper arm and thigh reading per day. Switch measurement units within the form. Clearing a field removes its reading. Saved profile units determine the default display. Water reflects logged drinks only.
* **Notes** keeps up to 2,000 characters per date. **Finish → Mark complete** includes that day in complete-day comparisons. Choose **Done → Mark incomplete** to reverse this. Marking days is optional, does not lock them and never invents readings for empty days. Earlier days start unmarked.
* Each diary entry can have a local meal time. New entries for today default to the device clock. Older, repeated and copied items have no assumed time. Tap the item to add or edit it. Changing time zones preserves the original wall clock time and date.
* Tap a star in Foods or Add food. **Favorites** lists starred items and **Frequent** ranks the top 100 by number of logged entries, breaking ties by most recent insertion. Deleted foods remain in historical entries.

## Energy, weight and fasting

* **Diary → Energy** explains daily intake, expenditure, balance and budget. To start an estimate without a Goal Rate plan, use **Targets → Profile & energy → Save profile only**. Then choose **Diary → Energy → Energy settings → Use saved profile** on the desired starting date. Updating or clearing the profile leaves earlier estimates intact.
* **Diary → Activity → Add activity** records a name, day and kcal estimate. The default treats it as already included. For additional movement choose **Extra** and supply only the calories beyond your usual baseline. Use the pencil to edit, move or delete. Exercise credit starts off. Choose 25%, 50%, 75% or 100% in **Energy settings** to add that portion of extra activity to eligible targets.
* **Trends → Customize** enables **Energy balance** and **Weight & projection** on previously customized dashboards. **Reports** includes daily deficits and surpluses. **Targets → Adaptive maintenance** checks four weeks of coverage, shows its calculations and requires a separate review and confirmation to replace a base target.
* **Diary → Fasting** starts or stops a private optional timer. Enter a past interval or use the pencil to correct or delete one. Closing the page leaves a running timer active. Only completed intervals appear in reports and downloads.

See [calculations, limitations and hardware feasibility](docs/energy.md). No device connection is required or requested.

## Dashboard, charts and reports

**Trends → Customize** selects panels and pinned comparisons across devices. **Charts → New chart** saves one or two metrics with lines or bars and daily values or trailing 7, 14 or 30 day averages. Choose the pencil to edit or remove. Different units have separate left and right scales. Touch or drag across a chart, or use arrow keys, to inspect readings. Tap the date beneath the plot to open that day. **Explore daily history** lists dates and their targets. The chart design draws on [Cronometer's chart controls](https://support.cronometer.com/hc/en-us/articles/360029227272-Mobile-Custom-Charts).

**Reports** compares averages with your saved goals. Pick a Monday–Sunday week, calendar month or year, rolling 7 or 30 days, or any inclusive custom range of up to 3,660 days. Use the arrows to change periods. **Complete days only** persists across browsers. Averages omit missing and partially reported readings. A reported zero counts. A moving average includes only eligible observations in the trailing calendar window inside the selected range. It leaves gaps where that date has no complete observation. Goal percentages compare summed intake with the sum of matched daily goals. Mean gap is the mean difference on below-goal days only. Coverage shows days with full readings over eligible dates, with partial days counted separately. Shortfalls in a log cannot diagnose a nutritional deficiency.

**Trends → Export** downloads an authenticated private CSV (daily rows, coverage, notes, meal summaries and measurements) or JSON (including item snapshots and times). Both include energy, activity, projected and smoothed weights, and completed fasts. Both include every date in the selected range, even if the complete-day filter is on. Measurements use metric units. Spreadsheet-sensitive leading text is prefixed with an apostrophe in CSV. These files are unencrypted. Keep them private and use encrypted database backups for recovery.

## Optional profile and target previews

**Targets → Profile & energy** accepts age, equation sex, height, current weight, usual activity, and an optional weight goal. Choose centimeters and kilograms or total inches and pounds. **Save profile only** stores these inputs in the private diary, independently of targets. Update age and weight manually. **Clear profile** removes the current profile. Old encrypted backups may still contain prior values until rotation.

**Energy plan** starts at **Maintain**. You can explicitly add or subtract a whole number of kcal/day. **Apply to target preview** fills the calorie field and recalculates grams if ratios are active. Review the result or change calories yourself. Only **Save targets** commits the preview. Saving the profile can retain your adjustment for later estimates without changing any targets.

**Fixed grams** is the default for both new and upgraded diaries. **Macro ratios → Use ratios** sets your chosen percentages of protein, total carbohydrate and fat. They must add to 100%. DoDiet derives grams to the nearest tenth using 4 kcal/g for protein and carbohydrate and 9 kcal/g for fat. Once saved, these percentages persist across devices and intentionally changing calories recalculates all three gram targets. **Use fixed grams** keeps the current gram values and lets you edit them directly. Save the switch with **Save targets**. The 21 optional micronutrient goals remain independent. [USDA energy factors](https://www.nal.usda.gov/programs/fnic), [ratio and fixed target behavior](https://support.cronometer.com/hc/en-us/articles/360060119292-Edit-Macronutrient-Targets)

The preview is for adults only and is unsuitable during pregnancy or nursing. As a product safeguard, the manual adjustment is limited to the smaller of 20% of maintenance or 500 kcal/day in either direction. The preview will not apply a result below estimated resting energy or 1,000 kcal/day. These limits cannot establish whether a particular intake is safe for you. Consult a qualified clinician for individual guidance. [NIDDK Body Weight Planner and low-intake warning](https://www.niddk.nih.gov/bwp)

The estimate uses the simplified Mifflin–St Jeor resting energy equation for ages 19–78. Resting kcal/day = 10 × kg + 6.25 × cm − 5 × age, plus 5 for the male equation or minus 161 for the female equation. Maintenance is the unrounded result times 1.2, 1.375, 1.5 or 1.9 for sedentary, light, moderate or very active settings. The estimate includes no extra exercise or tracker adjustment. One inch equals 2.54 cm and one pound equals 0.45359237 kg. Entering a weight goal alone has no effect on targets. DoDiet does not prescribe a diet, deficit, surplus or rate of weight change. These estimates may be unsuitable for individual medical, pregnancy or nursing needs. Calculations stay within DoDiet. [Original study](https://pubmed.ncbi.nlm.nih.gov/2305711/), [baseline activity factors](https://support.cronometer.com/hc/en-us/articles/31974307318420-Energy-Expenditure), [NIST unit conversions](https://nvlpubs.nist.gov/nistpubs/hb/2026/NIST.HB.44-2026.pdf#page=536)

### Goal Rate

1. Set the effective date in **Targets**. Choose **Goal Rate**, enter current and goal weight, check the activity estimate and select a weekly amount with the stepper or keyboard. **Use recorded weight** copies the latest reading on or before that date only when requested.
2. A lower goal subtracts a daily estimate, a higher goal adds one. Equal weights or a zero rate give maintenance. The estimate is weekly kg × 7,700 ÷ 7, rounded to whole kcal once and applied to estimated maintenance. The goal date starts from the selected day and rounds up to a whole day. The shortcut assumes a constant pace. Energy needs and the composition of weight change vary, so the forecast is approximate. [Goal Rate reference](https://support.cronometer.com/hc/en-us/articles/31975503009044-Energy-Target), [energy conversion research](https://pmc.ncbi.nlm.nih.gov/articles/PMC11658952/), [dynamic weight modelling](https://pubmed.ncbi.nlm.nih.gov/21872751/).
3. Check suitability and review any large adjustment. **Apply to target preview → Save targets** saves the plan with that day's targets, including starting and goal weight. Ratio goals follow the new calories. Editing calories manually replaces the rate preview. The dashboard updates progress from subsequent weigh-ins without changing calorie goals. Review the plan at your goal. Saving a profile is independent. Clearing the profile leaves dated plans and diary measurements intact.
4. **Target history** shows effective dates. Saving changes only the selected date through the day before the next change. To replace an earlier plan on a later date and keep the same calories, check **End plan** and save.

The rate calculator is optional and limited to ages 20–78. It excludes pregnancy, nursing, medically supervised diets and current or goal BMI below 18.5. Seek clinical guidance for medical or eating disorder concerns. DoDiet limits the amount to the smaller of 2 lb or 1% of body weight per week, the adjustment to 35% of maintenance, and the result to at least estimated resting energy and 1,500 kcal/day. A change over 20% or 500 kcal/day needs separate acknowledgment. These are application safeguards, not individual recommendations. [CDC guidance on weight change](https://www.cdc.gov/healthy-weight-growth/losing-weight/), [adult BMI screening](https://www.cdc.gov/bmi/adult-calculator/bmi-categories.html), [NIH planner limitations](https://www.niddk.nih.gov/health-information/weight-management/body-weight-planner/).

## Barcodes and label review

In **Add food → Scan** or **Foods → Scan**, allow the rear camera on HTTPS and hold the bars horizontally in the guide. Frames stay on-device. The browser's native detector and a locally bundled ZXing fallback support EAN-8, EAN-13, UPC-A and UPC-E. If the camera is unavailable, type the digits including leading zeros. For compressed UPC-E select that format. Manual input also accepts GTIN-14. Check digits are required. Equivalent UPC-A and zero-padded GTINs share one saved food.

DoDiet first checks **My foods**. For a missing code choose **Enter label myself** or **Search Open Food Facts**. Only the latter sends a barcode from the server to [Open Food Facts](https://world.openfoodfacts.org/), which also sees the server IP and application identifier. The server does not forward cookies, camera images, portions, goals or diary entries. Public results are cached in memory for one hour (misses for five minutes). Lookups are limited to 12 new requests per minute, below the [product read limit](https://openfoodfacts.github.io/openfoodfacts-server/api/). Failures do not create foods or log entries. An internet connection to the diary server is still required.

Check the product name, units and every amount against the label. Crowd-sourced data can be incomplete or outdated. The form shows nutrition per displayed serving. If changing that size, enter the corresponding amounts too. To scale the amount eaten use **Save & choose portion** and then change the portion. A recognized code opens the saved food directly. **Edit label** corrects future logs. **Add to diary** is a separate explicit step.

Product data is attributed to [Open Food Facts contributors](https://world.openfoodfacts.org/data) under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/). This project distributes no product dump or images. Saved label corrections stay in the private diary. Review [attribution and share-alike terms](https://openfoodfacts.github.io/openfoodfacts-server/api/tutorials/license-be-on-the-legal-side/) before redistributing derived data. [Normalized nutrition fields](https://openfoodfacts.github.io/documentation/docs/Product-Opener/schemas/schemas/product/) are per 100 g or 100 ml and use grams for mass, irrespective of the contributor's input unit. Energy uses kcal or kJ divided by 4.184. Check volume and serving information especially when units are missing.

## Food search, supplements and food ideas

* Search **All foods** using English, simplified Chinese or pinyin, for example `小白菜`, `豆腐`, `米饭` and `xiang gu`. [Chinese aliases](lib/aliases.js) cover 322 selected USDA rows. Check the original preparation and fortification details against your food. These are search aids, with no claim of separate Chinese laboratory measurements. Use a custom food for regional dishes and package-specific values.
* **Foods → Supplements → + Supplement** saves a private label by dose. Name the dose on the label and enter servings and known nutrients. The four energy and macro fields require values. Confirm zero from the label before entering it. Log a full or fractional dose in Diary. Supplements are excluded from recipe ingredients and food suggestions. This is a record of intake, without dosing advice.
* **Diary → All nutrients → Food ideas for your goals** compares a sample portion of common or saved foods with the remaining amount of a selected goal. It ranks by closeness of amount using the absolute log ratio, excludes sodium and incomplete coverage, and uses the full goal before logging. Review portion, calories, other nutrients and personal restrictions before adding. Results do not assess nutritional status or medical suitability.

## Vitamins and minerals

* **Diary → All nutrients** opens totals for the selected date. **Edit targets**, or **Targets → More nutrients**, lets you set individual daily goals. Leave a goal blank to turn its progress bar off. No personal recommendations are inferred.
* Tracked vitamins are A (RAE), B1, B2, B3, B5, B6, total folate, B12, biotin, C, D, E and K. Minerals are calcium, copper, fluoride, iodine, iron, magnesium, manganese, phosphorus, potassium, selenium, sodium and zinc. Choline, beta-carotene, retinol, lycopene and lutein + zeaxanthin are also tracked. Each field shows mg or µg. Iodine and biotin depend on labels in this release. The [field definitions](public/shared.js) map exact USDA IDs and corresponding label fields. Vitamin A is not inferred from an unspecified label value.
* Fiber and net carbohydrates are in grams. For USDA records and custom **Total** labels, net is total carbohydrate minus reported dietary fiber. For **Available** labels, net uses the labeled carbohydrate directly. DoDiet does not guess a package convention or subtract sugar alcohols. Missing fiber on a total label leaves net unknown. The macro chart keeps the original carbohydrate amount. An asterisk flags incomplete coverage. Older diary, recipe and repeat snapshots keep their original fields.
* Expand **More nutrients** when editing a label or **All nutrients** on the portion form. Blank means unknown. An explicit zero is included. Daily fractions count reporting entries out of all entries. Totals with incomplete coverage are partial. **Trends → Explore daily history** marks partial days and excludes partial and unreported totals from averages. Reported zeros count.
* The v2 SQLite upgrade adds food and target columns in a transaction. It preserves earlier portions, targets and all original entry snapshots unchanged. Pre-upgrade entries have unknown micronutrients, including USDA foods. Changing their portion does not invent missing amounts. New entries freeze the values available when logged.

## Hosting and recovery

Follow the [Docker and Caddy guide](deploy/containers.md) or the [systemd runbook](deploy/README.md) for a separate service user, host checks, HTTPS, backup, restore and migration. Keep the app bound to loopback. A phone cannot reach the laptop's loopback URL directly. The hosted HTTPS address is the shared access point. Use the migration procedure to take local records to the VPS.

On Android, open the hosted HTTPS address in Chrome. Use **⋮ → Add to Home screen → Install**, or **Install app** on browsers that use that label. Open DoDiet from the launcher. Use your own username and password on each device. The main diary needs a connection. Prepare the separate offline entry screen while signed in.

The database includes all accounts’ password hashes and hashed one-time codes. The SQLite files themselves are plaintext. Keep the directory and host protected and store encrypted backups off the server. Sessions are in memory. DoDiet uses salted scrypt, random HttpOnly SameSite cookies, same-origin checks, and per-name and global sign-in throttles. Production requires the exact HTTPS host and a trusted proxy supplying the forwarded scheme. See [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) and [session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).

Before upgrading, take and verify an encrypted snapshot. Update the separately installed snapshot and restore tools on both the VPS and recovery computer before upgrading the app. The 1.0 tools accept versions 1 through 9. Schema 9 adds paired devices, source measurements and selection rules. Schema 8 adds private health records, media, wellness settings, annotations and import and sync receipts. Schema 7 adds dated energy settings, activities, fasting and tracking revisions. Schema 6 adds account ownership, household credentials, combinations, planned meals and dated target schedules. Use `node scripts/rehearse.js /private/staging/before.sqlite` on a verified standalone v5, v6, v7, v8 or v9 snapshot to check migration in isolation. Schema 5 adds separate journal, entry time, favorite, target history and dashboard tables without changing previous records. Restoring leaves the file at its original version. The application upgrades it on first open. Schema 3 adds recipes, repeats, decisions, copies and profile tables. Schema 4 adds a nullable ratio preference to targets. Existing gram goals and diary history remain intact. For rollback, stop writes, preserve the entire current database with its sidecars and use the previous app with a verified pre-upgrade snapshot in a fresh directory. Older servers reject newer databases. Preserve any newer entries separately. See [Drive backup and recovery](deploy/drive-backups.md).

## Testing

Run `node tests/features.mjs` with the same optional browser tooling as `tests/browser.mjs` to exercise recipes, repeat decisions from two time zones, copying, targets and mobile layout. Run `node tests/dashboard.mjs` for the daily tracking, Goal Rate, dashboard, reports and download checks. Run `node tests/household.mjs` for v0.6 account, import, meal, nutrition and scheduling flows. Run `node tests/energy.mjs` for activity, balance, forecasts, adaptive review and fasting. All browser tests use disposable sample records. Run `node tests/upgrade.mjs` from the repository root with Git, tar and the v0.6 source commit in local history to verify a populated multi-account upgrade, recovery and rollback. Optional `DODIET_TEST_ORIGIN` in the backend tests sets a simulated TLS origin. Transport remains on loopback.

```sh
node --test tests/*.test.js
```

This uses isolated test databases. Set `TEST_AGE=1` with `age` and `age-keygen` on PATH to run the encrypted backup test too. The optional checks use local processes and temporary data.

- `node tests/nutrition.mjs` exercises v0.8 with sample data using the same Chromium settings as the other browser tests. Other suites include `features.mjs`, `household.mjs`, `dashboard.mjs` and `energy.mjs` in `tests/`.
- `node tests/progress.mjs` covers v0.9 workflows at multiple screen sizes. `node tests/upgrade.mjs --from-v8` tests 0.8. Use `--from-v9` to test the exact previous release. `node tests/devices.mjs` covers 1.0 phone and desktop controls.
- `node tests/upgrade.mjs --from-v7` rehearses a populated 0.7 upgrade, restore, and rollback using Git and tar. Omit the flag to test the 0.6 migration instead.
- `node tests/runtime.mjs` starts the minimal release from [the runtime manifest](deploy/runtime-files.txt) with a synthetic database, verifies all public assets and checks data persistence and session revocation after a process restart.
- `node tests/proxy.mjs` requires Caddy and OpenSSL on PATH and tests a local HTTPS connection with a temporary certificate. It leaves system trust unchanged.
- `node tests/browser.mjs` requires `playwright-core` and Chromium. Install the developer-only package with `npm install --no-save --package-lock=false playwright-core` and set `DODIET_CHROME` to a Chromium executable. To capture sample-only previews, set `DODIET_SCREENSHOTS` to an output directory. The test drives two browser contexts using one in-memory diary. Do not enable screenshots in a real user profile.

## Food catalog and assets

Data from the U.S. Department of Agriculture, Agricultural Research Service, [FoodData Central, SR Legacy, April 2018](https://fdc.nal.usda.gov/download-datasets/). The compressed local catalog includes 7,793 records with energy (kcal), protein, carbohydrate and total fat (g) per 100 g plus available gram weights for household measures. Search returns up to 60 matching USDA results and matching custom foods. It shortens a few common names and includes the source description in the portion form. For a different brand or preparation, use its label. Custom food changes affect future entries. Logged entries store their own food snapshots.

The bundled catalog is ready to use. To rebuild it, extract the [USDA SR Legacy JSON](https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_json_2018-04.zip) outside the app, then run `node scripts/catalog.js PATH_TO_EXTRACTED_JSON`. Only the compressed derivative belongs in the deployment.

The interface uses a local copy of DM Sans via Fontsource and a subset of Lucide icons. License notices are in [dm-sans-license.txt](public/dm-sans-license.txt) and [lucide-license.txt](public/lucide-license.txt).

The importer checks units and keeps unreported values absent. Rebuilding validates the input against the public nutrient IDs.

The optional camera fallback is a local ES module bundled from [ZXing JS](https://github.com/zxing-js/library) ([Apache-2.0](public/zxing-license.txt)). Rebuild only when updating the decoder, then rerun the pixel and browser tests.

```sh
npm install --no-save --package-lock=false --ignore-scripts @zxing/library@0.23.0 esbuild@0.27.4
npx --no-install esbuild scripts/decoder.js --bundle --minify --format=esm --platform=browser --legal-comments=inline --banner:js='/*! ZXing JS 0.23.0 - Copyright ZXing authors, Apache-2.0. Bundled and minified by DoDiet. See zxing-license.txt */' --outfile=public/zxing.js
```

There are no social or AI features in this version.
