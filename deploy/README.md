# Deploy one private DoDiet instance

For an existing Linux VPS using systemd. For containers use [the Docker and Caddy upgrade guide](containers.md). These are operator instructions for an approved target. No provisioning or paid services are required by the app. The example assumes systemd, a supported 64-bit Oracle Linux or Ubuntu release, local persistent disk, an existing DNS name and an HTTPS proxy on the same host.

## 1. Check the host before changing anything

Confirm the designated SSH host alias and account, admin access, OS, CPU, capacity, intended hostname, DNS, current proxy, and any restrictions on inbound HTTPS. Keep SSH keys and passwords on your machines. Check the existing applications and firewall first.

```sh
cat /etc/os-release
uname -m
uname -r
getconf GNU_LIBC_VERSION
free -h
df -h /var /opt
ss -lnt
systemctl --version
command -v node || true
command -v caddy || true
```

Check for a spare loopback port (3187 by default), free disk for the DB and two snapshot copies, and enough RAM for Node plus up to two simultaneous 64 MiB scrypt operations. Measure actual load on the host. The server is a single process with one writer. Use a local filesystem for SQLite.

Node 24 Linux binaries are available for both **x86_64 → x64** and **aarch64 → arm64**. Check OS requirements against [Node platform support](https://github.com/nodejs/node/blob/v24.x/BUILDING.md) and select the corresponding [official Node archive](https://nodejs.org/en/download/archive/v24.24.0). Use a current patched 24.x. Verify the archive using the distributor’s signed checksums. No compilation, container engine or npm install is required.

## 2. Stage a clean release

Build a release archive from a clean checkout with GNU tar using this explicit file list. Do not upload a development directory, personal data or test tooling.

```sh
tar --mode='u=rwX,go=rX' --owner=0 --group=0 -czf dodiet-0.7.0.tar.gz package.json server.js README.md lib public scripts deploy tests
tar -tzf dodiet-0.7.0.tar.gz
```

Use SCP to the approved SSH alias, and verify SHA-256 on the destination against the laptop. The examples use `diary-vps` as a placeholder. The following server commands assume a **new installation** and unoccupied service, user and directory names. For an update, stage a new release separately, make and verify a backup first, stop the service for the switch and retain the previous version for rollback. Never overwrite the data directory with a release.

Install a verified Node archive in a dedicated directory or change the unit and commands to point to an existing compatible Node executable. With the verified archive in the current directory, set `NODE_ARCHIVE` to its actual path.

```sh
sudo install -d -m 0755 /opt/dodiet-node /opt/dodiet
sudo tar --no-same-owner --strip-components=1 -xJf "$NODE_ARCHIVE" -C /opt/dodiet-node
sudo tar --no-same-owner --no-same-permissions -xzf dodiet-0.7.0.tar.gz -C /opt/dodiet
sudo chmod -R go-w /opt/dodiet /opt/dodiet-node
sudo useradd --system --user-group --home-dir /var/lib/dodiet --shell "$(command -v nologin)" dodiet
sudo install -d -m 0700 -o dodiet -g dodiet /var/lib/dodiet
cd /opt/dodiet
sudo -u dodiet /opt/dodiet-node/bin/node --version
sudo -u dodiet /opt/dodiet-node/bin/node --test tests/*.test.js
```

Leave the application and Node installation root-owned and readable by the service user. Only the database directory should be writable by that account. On SELinux hosts keep enforcement enabled and check audit logs if an install path or proxy connection is denied.

## 3. Configure access and the service

Replace `diary.example.com` throughout with the intended host. Use a dedicated hostname, with no URL path, trailing slash or credentials. For an empty diary, create the password interactively on the server. **If migrating**, restore the verified snapshot into the fresh data directory instead of creating a password.

```sh
cd /opt/dodiet
sudo -u dodiet env DODIET_DATA=/var/lib/dodiet /opt/dodiet-node/bin/node scripts/password.js
sudo install -m 0600 deploy/dodiet.env.example /etc/dodiet.env
sudoedit /etc/dodiet.env
sudo install -m 0644 deploy/dodiet.service /etc/systemd/system/dodiet.service
sudo systemd-analyze verify /etc/systemd/system/dodiet.service
sudo systemctl daemon-reload
sudo systemctl enable --now dodiet
sudo systemctl status dodiet --no-pager
```

The service reads `DODIET_ORIGIN=https://diary.example.com`. Set a different `PORT` in the environment file if necessary and adjust the proxy and checks. The [systemd service](dodiet.service) uses [StateDirectory](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html) and a restricted filesystem. Its listener is always on IPv4 loopback. Host-only health check before routing traffic:

```sh
curl -fsS -H 'Host: diary.example.com' -H 'X-Forwarded-Proto: https' http://127.0.0.1:3187/api/session
```

Expect `{"signedIn":false,"setup":false}`. A production start fails without the configured HTTPS origin or owner. To recover the owner account, stop the service, run the same password command with `--reset`, then restart. Check `sudo journalctl -u dodiet -n 50 --no-pager` for errors.

## 4. Route HTTPS

Use the existing trusted reverse proxy where possible. Preserve the original Host header, overwrite X-Forwarded-Proto with the actual HTTPS scheme, and disable caching and access logs that include diary dates and search queries. Do not serve the project as a file directory. Restrict access to a private network or VPN if one already connects both devices. Otherwise use a dedicated HTTPS hostname and the app’s individual sign-ins. Avoid conflicting changes to other sites.

For Caddy, merge the [sample site block](Caddyfile) with the existing configuration after changing its hostname. Do not replace other sites or start a second proxy on occupied ports. Validate the whole config before reloading. Review [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) and [automatic HTTPS](https://caddyserver.com/docs/automatic-https) for certificate prerequisites. For public automatic HTTPS, check DNS A/AAAA records and the intended HTTP/HTTPS ingress in both OCI networking and the host firewall. Never open 3187 to the network. No firewall changes are included here.

```sh
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
curl -fsS https://diary.example.com/api/session
curl -sS -o /dev/null -w '%{http_code}\n' https://diary.example.com/api/foods
```

Expect an anonymous session and HTTP 401 for foods. Verify the certificate, then sign in from Android and desktop. Save a test portion, reload on the second device, verify the total and remove the test entry. Restart the service and verify sign-in again before relying on it. The session expires on restart. Use HTTPS consistently as the app sends HSTS.

## 5. Encrypted off-server backups

For hands-off nightly uploads and monthly recovery checks, see [Private Google Drive backups](drive-backups.md). The manual instructions below also work independently.

Use compatible [age and age-keygen](https://github.com/FiloSottile/age) releases on the two machines. The snapshot tool uses the `age` command for encryption. The tested version was 1.4.0. A newer recipient format may require upgrading an older distribution package.

On the **home computer**, in a private folder on encrypted storage, run this once.

```sh
age-keygen -o dodiet-identity.key
age-keygen -y dodiet-identity.key
```

Store a second, separate protected copy of the private key. Only the **public** recipient string beginning with `age1` goes to the VPS. Losing the identity makes recovery impossible. Do not put keys in the application, chats or the archive.

On the **VPS**, confirm `age` is on the service user's PATH, and replace the placeholder with that public recipient. A unique file is mandatory. Run the following only if the previous command succeeded.

```sh
cd /opt/dodiet
recipient='age1_REPLACE_WITH_PUBLIC_RECIPIENT'
name="dodiet-$(date -u +%Y%m%dT%H%M%SZ).age"
sudo -u dodiet env DODIET_DATA=/var/lib/dodiet /opt/dodiet-node/bin/node scripts/snapshot.js backup "/var/lib/dodiet/$name" "$recipient"
sudo install -m 0600 -o "$(id -un)" "/var/lib/dodiet/$name" "$HOME/$name"
sha256sum "$HOME/$name"
```

The live backup uses [SQLite VACUUM INTO](https://www.sqlite.org/lang_vacuum.html) for a consistent snapshot including committed WAL entries. It checks the database before encryption. There is a temporary plaintext file inside the protected data directory, normally removed on completion. Check for abandoned `.backup-*` folders after a power loss. Never copy an active `diary.sqlite` file on its own.

On the **home computer**, fetch the named encrypted file using the approved SSH alias and the actual timestamp. Compare SHA-256 and test decryption. In PowerShell, `Get-FileHash` computes SHA-256 by default.

```sh
scp diary-vps:dodiet-TIMESTAMP.age .
age -d -i dodiet-identity.key -o verify.sqlite dodiet-TIMESTAMP.age
```

Test a restore to a **new** private directory. Example for PowerShell from the DoDiet project, using absolute paths on local encrypted storage. Use an unused port.

```powershell
$env:DODIET_DATA = 'D:\Private\DoDiet-restore-check'
$env:PORT = '3190'
node scripts/snapshot.js restore 'D:\Private\verify.sqlite'
node server.js
```

Sign in locally with the password valid when the snapshot was made and check recent entries, custom foods and targets. Stop the test server and close that terminal so its environment does not affect normal starts. After verification, remove plaintext staging and restore-test copies from protected storage. Retain encrypted copies off-server. Remove redundant VPS copies only after verifying the off-server copy.

A practical starting schedule is a daily pull, seven daily and four weekly copies, and a monthly test restore. Monitor failures, free space and the age of the newest off-server copy. No backup job has been installed or scheduled.

## 6. Restore or migrate

1. Make a fresh backup before a move. For a laptop diary, use `node scripts/snapshot.js backup C:\Private\diary.age PUBLIC_RECIPIENT` from the project directory with age on PATH. For a cutover, pause writes on the old host until verification is complete.
2. Decrypt on the home computer. Move only the verified snapshot to a private staging path on the approved destination via SSH/SCP. Protect that path with mode 0600, and allow only the service user to read the staged file. Keep the private age identity off the VPS.
3. Stop the destination service if installed. Keep any previous data directory intact for rollback. To restore over an existing installation, move the old directory aside as a unit, including sidecars, to a new protected path while the service is stopped. Create a fresh `/var/lib/dodiet` owned by `dodiet` with mode 0700. Do not mix old WAL files with a restored file.
4. With the snapshot staged at `/var/lib/dodiet/incoming.sqlite` and owned by the service user, run the following.

```sh
cd /opt/dodiet
sudo -u dodiet env DODIET_DATA=/var/lib/dodiet /opt/dodiet-node/bin/node scripts/snapshot.js restore /var/lib/dodiet/incoming.sqlite
```

5. The tool checks integrity, schema version and owner, and refuses to overwrite an existing diary. Remove the plaintext staging copy after verification. Start the service, check sign-in and the latest totals on both devices. Point the proxy and DNS at the new host only when ready. Keep a single writable instance. If needed, stop the new service and switch back to the saved version and matching data directory before taking new writes.
6. For a VPS with a different CPU, install a matching Node binary on that host. The same application archive and SQLite snapshot carry across. Retain encrypted backups throughout the migration.
