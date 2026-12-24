# DoDiet 1.0 container upgrade

Use this procedure for one existing Docker service behind Caddy on the same Linux host. Keep the existing service name, origin, storage and proxy topology. No new database, external authentication, inbound port or npm packages are needed.

## Contract

| Setting | Value or requirement |
| --- | --- |
| Process | One `node server.js` on patched Node 24 LTS ≥24.14 with built-in SQLite. One replica and one writer. |
| Image | Use the existing build or [the optional Dockerfile](Dockerfile) with the repository root as context. Working directory `/srv/diet`. Include **all** current files in `lib/` and `public/` alongside `package.json`, `server.js` and `scripts/`. |
| Environment | `NODE_ENV=production`, `DODIET_ORIGIN=https://diary.example.com` (replace with the unchanged public origin, no path or trailing slash), `PORT=3187`, `DODIET_DATA=/diary`. No owner password in the environment. |
| Storage | Keep the current persistent mount at `/diary`. The entire household lives in `/diary/diary.sqlite` plus normal SQLite WAL sidecars. The existing unprivileged service UID must own the directory and be able to create files there. Keep the root filesystem read-only, drop capabilities, preserve no-new-privileges and the restart policy. |
| Network | Linux host networking for this topology. Node binds `127.0.0.1:3187`. Host Caddy sends `reverse_proxy 127.0.0.1:3187` for the dedicated TLS host. Leave other sites alone. No published port. Do not use an isolated bridge with this loopback binding. |
| Resources | Leave room for the Node heap, two concurrent 64 MiB scrypt operations, SQLite journal and local snapshots. Rehearsal needs two additional working copies plus WAL space in private staging. |
| Recovery | Schema 9. The bundled snapshot script supports versions 1–9. The application upgrades on opening a copy. A v0.9 application cannot read schema 9. |

[The runtime file list](runtime-files.txt) enumerates the exact 62 files needed to serve the web app. Include the separate operator scripts for password administration, upgrade rehearsal and snapshot checks. Only build from a fresh tracked archive. The example image includes app scripts. Keep encryption tools and private backup configuration in the existing backup environment. For reproducibility record the image digest and release commit in private deployment records.

```sh
git archive --format=tar -o dodiet-release.tar HEAD package.json server.js lib public scripts deploy/Dockerfile .dockerignore
mkdir release-context
tar -xf dodiet-release.tar -C release-context
docker build -f release-context/deploy/Dockerfile -t dodiet:0.9.0 release-context
```

## Schema 9

The upgrade from 0.9 adds three empty STRICT tables (`devices`, `sensor_days` and `measurement_rules`) and index `sensor_dates`. Expect 31 application tables plus `sqlite_sequence`. There is no backfill, new environment variable, external login, port, Android build dependency in the server image or change to the volume. The Android project is built separately.

Rehearse with `node tests/upgrade.mjs --from-v9`. The migration compares every original row and exercises the current snapshot and previous rollback. Keep the verified old copy and image. Confirm `/devices.js` and the updated public offline worker load, and `/api/devices`, `/api/native` and `/api/measurements` reject anonymous requests. Test device approval and import on isolated fixtures. After restoring a production archive, review approved devices before resuming sync. Pairing credentials on Android remain in the original installation.

## Earlier schema 8 transition

Upgrading 0.8 adds five empty STRICT tables to the existing volume, bringing the application total to 28 plus `sqlite_sequence`. They are `wellness`, `observations`, `annotations`, `receipts` and `progress`, with the `observation_days` index. Photos are WebP blobs with SHA-256 digests. The same encrypted SQLite snapshot covers all of them. Use the new verifier on both ends. Monitor database and encrypted archive size against the transport limit. No new host, port, runtime package or environment variable is needed.

Optional owner status reads `recovery-status.json` next to the database. Write it atomically and privately with numeric UTC epoch milliseconds for `offsite` (validated read-back), `verified` (isolated restore) and `checked` (scheduler check), plus boolean `automatic`. A scheduler signal expires after 36 hours. Never include credentials, object names or paths. Do not copy status from a restored database to a new deployment.

Rehearse with `node tests/upgrade.mjs --from-v8`. Verify HTTPS for the new offline page, scripts and stylesheet as well as unauthenticated rejection of the health log, gallery and recovery APIs. The service worker caches only public offline assets. Never cache API responses. Require reauthentication after the switch and check for unsynced device copies before rollback.

## Earlier schema 7 transition

An upgrade from **0.7 to 0.8** keeps schema 7 and the same 23 application tables. It needs no data migration, new environment variables, credentials or external services. The snapshot and database modules are unchanged. Existing schema-7 backup and restore tools remain compatible. DoDiet 0.8 writes group and score settings in dashboard JSON, limits in dated targets, and ingredients in new recipe snapshots. Use the 0.8 app to read these settings. An older client can hide meals or discard additional settings when editing.

Run `node tests/upgrade.mjs --from-v7` before shipping. Check the entire runtime manifest plus operator files against the actual image, including `package.json`. Check `public/details.js`, `public/nutrition.js`, `public/quick.js` and `public/nutrition.css` over HTTPS after switching.

The migration from v0.6 is additive. No existing row changes. Four empty STRICT tables are created with account-scoped reads and writes.

| Table | Columns and checks |
| --- | --- |
| `tracking_state` | `account` primary key, `revision` for optimistic writes across all new tracking operations. Missing means revision zero. |
| `energy_log` | `account, day` primary key, `settings` JSON with the dated baseline and exercise credit preference. |
| `activity_log` | `id` autoincrement, `account, day, name, kcal, extra`. `activity_date` indexes account and day. |
| `fasts` | `id` autoincrement, `account, start, end, offset, day`. Millisecond instants, local minutes east of UTC and end date. Unique partial index `active_timer` permits one open interval per account. `fast_date` indexes account and day. |

The upgraded database has 23 application tables plus `sqlite_sequence`. New target and dashboard choices extend existing JSON settings. Preserve serialized settings as stored. Include active timers with null end and day. Upgrade rehearsal and snapshot/restore both need only the named operator script and `lib/db.js` with their relative paths intact. No browser modules or network connection are required for either check.

## Before the switch

1. Check the existing mount resolves to the expected database, owner password record and schema 8 for 0.9 (7 for 0.7 or 0.8, 6 for 0.6). Inventory the current image ID, configuration, site, service UID, disk and backup jobs. Preserve the previous image and configuration. Never run password initialization or reset on this upgrade.
2. Check the effective site route privately. The app authenticates every account itself. Preserve Host, forward the real HTTPS scheme, disable caching and avoid logs of request bodies, cookies, queries and delivery codes. If there is an external password gate on this hostname, resolve that with the operator before inviting members. Never distribute the original diary password. Keep other hostnames and any unrelated access controls unchanged.
3. Update any **separate** backup and recovery utilities first. Install `scripts/snapshot.js` with its matching `lib/db.js` in the same relative structure on both sides. For an external SQLite backup service, its schema checks must accept 6, 7, 8 and 9 and retain older restore support. Include all original tables, all five schema 8 tables and all three schema 9 tables, preserve binary fields and run an integrity check. Keep existing encryption, off-host retention and timers. No changes to other services or databases are required.
4. Stop writes to this app only. Make a consistent encrypted pre-upgrade snapshot and verify the off-server object by downloading, decrypting and restoring in private isolation. Compare the standalone plaintext snapshot digest to its original private receipt. Avoid copying an active SQLite main file by itself. Keep the rollback archive outside rotation for the acceptance period.
5. In an isolated, private directory use the verified standalone pre-release snapshot with the new code. Run `node scripts/rehearse.js /private/staging/pre-upgrade.sqlite`. It checks integrity, migrates disposable copies and compares original fields including credential blobs, all accounts and private records, sequences and account assignment. It prints only a pass message or a failure category. Source snapshot must have no sidecars. Protect and remove plaintext staging files after use, including interrupted rehearsal folders.

## Switch and smoke test

1. With writes still held, replace only the DoDiet container using the approved existing service definition, unchanged mount and new release image. Never bring up a second app on the same DB. Only older schema versions need migration. Existing users sign back in after restart. If startup reports a missing owner, stop and check the mount. **Do not set up a new diary.**
2. From a trusted client, check the unchanged HTTPS origin. `GET /api/session` without cookies returns `{"signedIn":false,"setup":false}`. Private routes including `/api/foods`, `/api/family`, `/api/energy`, `/api/fasts` and `/api/export` return 401. Confirm the manifest, icons, worker and new JS modules load with correct content types. Verify no caching of private data. A direct HTTP request without trusted proxy headers is expected to fail.
3. Have the owner sign in privately with username `owner` (or blank) and the existing password. Check known dates, charts, recipes, profile and targets against the pre-upgrade diary without logging test data. Check **Diary → Energy**, **Activity** and **Fasting**, **Targets → Adaptive maintenance**, and the new panels in **Trends → Customize** without making changes. Run invite, isolation and write smokes on synthetic staging only. Refresh any open tabs and reopen the installed PWA. A previous installation on a different origin remains a different app.
4. Verify a controlled restart, schema 9 integrity and owner access. Run the actual backup workflow again, restore the new archive to a fresh isolated location and compare digests. Confirm the next automatic backup and recovery checks. Remove temporary plaintext and retire staging. Release writes only after acceptance.

## Rollback

Stop the new process and preserve the full failed volume and any post-upgrade changes privately. Use the previous image and configuration with a **fresh** volume restored from the verified pre-upgrade snapshot. Verify the previous origin, authentication and records before admitting writes. Never downgrade in place, restore over active files, mix old and new WALs, or delete volumes with a stack teardown. A rollback to a pre-upgrade snapshot excludes all later changes, including new accounts, so reconcile any later work separately. A restored archive also restores the passwords and code state that existed at snapshot time. Cancel stale invitations and rotate codes after recovery as appropriate.
