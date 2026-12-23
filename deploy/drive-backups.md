# Private Google Drive backups

DoDiet uses a dedicated Google desktop OAuth client and the `drive.file` scope. Only encrypted `.age` archives go into **My Drive → DoDiet → Backups**. Each night at 03:00 in Asia/Shanghai, the VPS creates a consistent online SQLite snapshot, encrypts it to the owner's public recipient, and uploads it. The systemd timer catches up after downtime. The laptop may be off.

## What to protect

- Generate the age identity **once** on the recovery computer, outside the repository and any synchronized folder. Run `age-keygen -o DoDiet.agekey` in an account-only folder and `age-keygen -y DoDiet.agekey` to derive the public recipient. Keep a second copy of the identity on an encrypted, offline device. Neither Google nor the VPS can recover a lost identity.
- For a single Google account, start with Google's [Personal mode setup](https://console.cloud.google.com/auth/overview/personal). Choose a new project, leave billing off, select **Desktop app** and enable only the Google Drive API. Only the Google account that created the client can authorize it. Keep the client configuration private and separate from the recovery key.
- Choose the account type before configuring OAuth. Google [does not support converting an External project to Personal mode](https://support.google.com/cloud/answer/15549945). Personal mode avoids the seven-day authorization limit. For an existing External client, meet Google's production requirements and change the OAuth publishing status to **In production** before consent. External Testing refresh tokens for this scope expire in seven days.
- Configure a dedicated rclone config with a single `[dodiet]` remote, type `drive`, your desktop client and `scope = drive.file`. Authorize in a local browser. Reject broader permissions. Create both folders with that same integration. Verify ownership, sharing, and the unique Backups folder ID. Keep the same OAuth client for future access. A different client may be unable to list previously created files.
- Put the rclone config on the server only in the uploader's private state directory. It must be writable so rclone can refresh tokens. Protect the laptop copy too. Never paste credentials or tokens into a command line, report or repository.

## Server layout

Install the backup program in a separate root-owned directory at `/opt/dodiet-backup` containing `package.json`, `lib/db.js`, `scripts/snapshot.js` and `scripts/drive-backup.js`. Use verified, architecture-appropriate age and rclone binaries in its `bin` subdirectory. The units use the private Node executable from the [VPS setup](README.md). The server needs no age private key.

Create a dedicated system account and group called `dodiet-backup` with no interactive login. The snapshot service runs as `dodiet` with primary group `dodiet-backup` and a private network namespace. Put the public settings in `/etc/dodiet-seal.json`, owned by root and readable by that group. Use one random 16-character lowercase hexadecimal job ID. Replace the example values in all settings.

```json
{"job":"0123456789abcdef","recipient":"age1_REPLACE_WITH_PUBLIC_RECIPIENT","spool":"/run/dodiet-sealed"}
```

The uploader runs as `dodiet-backup` without access to the diary. Use mode 0700 on `/var/lib/dodiet-backup`, owned by this account. Use mode 0600 on its `rclone.conf` and `job.json`.

```json
{"job":"0123456789abcdef","folderId":"REPLACE_WITH_DRIVE_FOLDER_ID","config":"/var/lib/dodiet-backup/rclone.conf","spool":"/run/dodiet-sealed","state":"/var/lib/dodiet-backup"}
```

Install the three `dodiet-snapshot.service`, `dodiet-backup.service` and `dodiet-backup.timer` definitions under `/etc/systemd/system`. Check the first run before enabling the timer.

```sh
sudo systemd-analyze verify /etc/systemd/system/dodiet-{snapshot.service,backup.service,backup.timer}
sudo systemctl daemon-reload
sudo systemctl start dodiet-backup.service
sudo systemctl show dodiet-backup.service -p Result -p ExecMainStatus
sudo systemctl enable --now dodiet-backup.timer
systemctl list-timers dodiet-backup.timer
```

Each upload gets a unique UTC timestamp and random suffix. The uploader downloads it again and compares SHA-256 before recording success. It keeps the latest verified recovery point in each of seven daily, four Monday-based weekly and twelve calendar-month buckets using Shanghai time. A point may cover multiple periods. Older objects go to Drive trash only if recorded by this job, with matching file ID, name and downloaded hash. Unknown files stay untouched. A missing local ledger starts a new rotation history. Keep the ledger on migration to continue managing earlier files.

## Laptop checks and recovery

Use a private directory with `Tools` (age and rclone), `Recovery` (the key), `Drive` (config), `Checks` (receipts) and `App` (the same Node scripts, package.json and lib/db.js). In `Checks/job.json`, use absolute paths and the same job and folder IDs.

```json
{
  "job":"0123456789abcdef",
  "folderId":"REPLACE_WITH_DRIVE_FOLDER_ID",
  "state":"C:/Private/DoDiet/Checks",
  "identity":"C:/Private/DoDiet/Recovery/DoDiet.agekey",
  "config":"C:/Private/DoDiet/Drive/rclone.conf",
  "age":"C:/Private/DoDiet/Tools/age.exe",
  "rclone":"C:/Private/DoDiet/Tools/rclone.exe"
}
```

From the project in PowerShell, replace the private root as needed. The check downloads the newest archive, decrypts it locally, restores it into a new directory, verifies SQLite integrity, owner and schema, compares the complete restored bytes, and removes the temporary plaintext. It never opens the production database. Compare the private `last-restore.json` receipt against the matching server `last-success.json` to verify both the archive hash and the decrypted snapshot hash. Do not share these receipts.

```powershell
$root = 'C:\Private\DoDiet'
node "$root\App\scripts\drive-backup.js" check "$root\Checks\job.json"
.\deploy\register-restore.ps1 -Root $root -ValidateOnly
.\deploy\register-restore.ps1 -Root $root
Get-ScheduledTaskInfo -TaskName 'DoDiet - monthly restore check'
```

The Windows task runs on the first day at 10:00 Shanghai time, catches up after a missed start and rechecks at logon. It skips months with a successful check. It runs under the signed-in account with network access. It reports failure on a stale archive, a decryption or integrity failure, or a missing remote. Review the Task Scheduler result and the timestamp of the receipt. The VPS timer and this check are independent.

For a deliberate restore, select the exact job archive name from Drive and supply a **new** directory on private, encrypted storage.

```powershell
node "$root\App\scripts\drive-backup.js" restore "$root\Checks\job.json" 'REPLACE_WITH_ARCHIVE_NAME.age' "$root\Recovered-new"
```

The recovery command refuses an existing destination. Verify with an isolated local server and the password current at backup time before following the [migration instructions](README.md#6-restore-or-migrate). If OAuth fails, download a known archive from My Drive manually and decrypt it locally with `age -d -i KEYFILE -o FRESH.sqlite ARCHIVE.age`. Use `scripts/snapshot.js restore` with `DODIET_DATA` pointed at a fresh location.

## If a run fails

Check `systemctl status dodiet-snapshot.service dodiet-backup.service dodiet-backup.timer` and the age of the last success receipt. Fix missing storage, connectivity, credentials or folder access and run `sudo systemctl start dodiet-backup.service`. A failed upload or download verification blocks pruning. The uploader retries on failure, and a persistent timer handles missed daily runs. If Google revokes authorization, reauthorize the **same** desktop client on the laptop with only `drive.file` and replace the job's credential file securely. Do not create a new recovery key to fix an OAuth failure.

References include [rclone's Drive scopes](https://rclone.org/drive/#scopes), [Google's OAuth expiration rules](https://developers.google.com/identity/protocols/oauth2#expiration) and [Drive per-file access](https://developers.google.com/workspace/drive/api/guides/api-specific-auth).
