# BorgBackup Manager 1.5.9

**Updating to 1.5.9**

The archive browser exports selected files and folders from managed and external SSH repositories in the background. Disabled buttons now explain why an action is unavailable. The warranty and liability notice remains in the manual and no longer appears at sign-in. Reload open tabs after updating. No new Compose variables are required.

Each release pairs an update ZIP with a prebuilt GHCR image from the same commit.

BorgBackup Manager is a self-hosted web interface for centrally operating BorgBackup 1.x across multiple Linux devices. It manages devices, repositories, backup jobs, schedules, archives, restores, execution history, notifications, users and encrypted manager backups. Source devices do not need their own backup scripts or local cron jobs.

> **Independent project:** BorgBackup Manager is an independent third-party community project. It is not affiliated with, endorsed by or maintained by the BorgBackup project.

Portions of this project were developed with assistance from OpenAI ChatGPT. The maintainer reviews and tests changes before release.

German documentation is available in [`README.de.md`](README.de.md). Installation instructions are provided in [`INSTALLATION.md`](INSTALLATION.md) and [`INSTALLATION.de.md`](INSTALLATION.de.md).

## Warranty and liability

BorgBackup Manager is open-source software. Sections 7 and 8 of the [Apache License 2.0](LICENSE) govern warranties and liability.

Use the software at your own risk. There is no guarantee of error-free operation, reliability, completeness or fitness for a particular purpose. The license limits liability for data loss, damaged backups, failed restores, service interruptions and consequential damages. Mandatory law and any different terms agreed in writing still apply.

Keep independent copies of your backups. Check their integrity regularly and test restores in a separate directory.

## Platform

- Container base: Debian 13 Trixie
- Borg inside the manager: Borg 1.4.x
- Supported client versions: Borg 1.2.0 through 1.4.x
- Web interface: HTTPS only
- Managed-repository service: integrated OpenSSH with restricted `borg serve`
- Persistent application data: `/docker_data/borgbackup-manager/data` by default
- Persistent managed repositories: `/docker_data/borgbackup-manager/repositories` by default
- Published GHCR image: `ghcr.io/the-ab/borgbackup-manager:latest` or pinned `ghcr.io/the-ab/borgbackup-manager:v1.5.9`
- Local source build: `borgbackup-manager:latest`
- Default timezone: `Europe/Berlin`
- Container name: `borgbackup-manager`
- Container hostname: `bbm`

## Release package

Every release ZIP contains the same top-level directory:

```text
BorgBackup-Manager/
├── compose.yaml                  # local build with install.sh
└── docker-compose/
    ├── compose.yaml              # standalone GHCR deployment
    ├── .env.example              # host-configuration template
    ├── README.md                 # complete English .env reference
    └── README.de.md              # complete German .env reference
```

Only the ZIP filename contains the version, for example:

```text
BorgBackup-Manager-1.5.9.zip
```

The documentation naming convention is:

```text
README.md                 English, default
README.de.md              German
INSTALLATION.md           English, default
INSTALLATION.de.md        German
RELEASE_NOTES.md          English, default
RELEASE_NOTES.de.md       German
```


## Security model

- The image installs BorgBackup from the signed [the-ab APT repository](https://the-ab.github.io/deb/) on amd64, arm64, and armhf. Other build architectures use the Debian package.
- FastAPI, Starlette and all direct and transitive Python runtime dependencies are pinned and hash-locked for Linux amd64, arm64, and armhf. The armhf build compiles a few dependencies from pinned source archives in a separate build stage.
- Browser-side state-changing requests require the application header `X-BBM-Request: 1`; supplied `Origin` headers must match the effective manager URL.
- Expensive password checks are rate-limited persistently per source address and per source/user pair without allowing a third party to globally lock a user account.
- Sessions expire after 24 hours by default and after 60 minutes of inactivity. The idle timeout is configurable under **System → Settings → Session**; the absolute ceiling remains `BBM_SESSION_TTL_SECONDS`.
- `Forwarded` and `X-Forwarded-*` headers are trusted only from explicitly configured proxy networks.
- New manager backups are always encrypted with AES-256-GCM and require a passphrase of at least 12 characters. Historical unencrypted ZIP backups remain restorable.
- Restore archives are checked for path traversal, symbolic links, duplicate normalized paths, entry count, uncompressed size and compression ratio.
- The Web API runs as the unprivileged `borg` user. Root is retained only by the supervised container entrypoint and `sshd`.
- OpenSSH uses `StrictModes yes`, forced commands and disabled forwarding for managed-repository access.
- The container uses `no-new-privileges` and does not require the Docker socket.
- Security events and notification delivery records are bounded by retention and row limits.
- Per-user TOTP two-factor authentication is available. Authenticator secrets are encrypted in `security.db`; recovery codes are stored only as one-time hashes.
- The dedicated JSON Lines access log `/data/logs/access.log` records failed sign-ins and rate-limit blocks without ever recording passwords, second-factor codes, session tokens or other secrets. It can be consumed by Fail2ban or CrowdSec.
- Conservative `manager.db` maintenance previews every change, creates a verified safety copy and removes only provably stale or orphaned technical rows.

## Architecture

```text
Backup
Web UI / scheduler
        |
        `-- SSH to the source device
                  |
                  |-- Borg reads local source data
                  `-- Borg connects to the selected repository

Restore
Web UI
  |
  `-- SSH to the target device
           `-- Borg extracts data on the target device

Managed repository administration
Web UI -> Borg 1.4 inside the manager -> /repositories/REPOSITORY

External repository administration
Web UI -> Borg 1.4 inside the manager -> SSH -> external repository
```

Backup and restore operations run on the relevant device because that is where source and destination paths exist. Archive listing, archive information, check, prune, compact, diff, rename, delete, browser and export operations for managed and external SSH repositories run directly inside the manager container.

## Borg compatibility

| Client version | Status |
|---|---|
| 1.2.0–1.2.4 | Usable, critical security warning |
| 1.2.6–1.2.8 | Usable, update warning |
| 1.2.8–1.4.x | Supported |
| older than 1.2.0 | Unsupported |
| 2.x | Incompatible |

Version detection tries several commands for compatibility:

```bash
borg --version
borg -V
borg --show-version help
```

## Authentication, users and secrets

A new installation creates a temporary administrator account. Display its one-time password locally:

```bash
cd /opt/BorgBackup-Manager
docker compose exec -T borg-manager python -m app.initial_admin
```

The password must be changed after the first sign-in. Authentication uses scrypt password hashes, revocable server-side sessions, hashed session tokens, Secure/HttpOnly/SameSite=Strict cookies, absolute and idle expiry, and source-scoped rate limits.

Administrators can manage users, devices, repositories, jobs, schedules, archives, restores, settings, notifications and manager backups. The regular **User** role is intentionally read-only: it can view the dashboard, lists and summarized execution states and can change only personal language and appearance settings.

Repository passwords, Borg passphrases, keyfiles, SMTP credentials, webhook URLs, Telegram tokens, private SSH keys and TLS material are encrypted in the security database. Back up `/data/security/security.db` and `/data/security/master.key` together.

## Navigation

The **Infrastructure** group contains only:

```text
Devices
System
```

The **System** workspace contains a sticky tab row in the page header:

1. Notifications
2. Users
3. Manager Backup
4. Settings
5. System Diagnostics

The selected tab has a dedicated dark active color in light and dark mode and is marked with `active`, `aria-selected="true"` and `aria-current="page"`. Direct URLs remain valid:

```text
#notifications
#users
#backups
#settings
#diagnostics
```

## Dashboard

The dashboard provides:

- job, running, queued and failed execution counts,
- repository count and cached size summary,
- a sortable backup-job overview,
- direct start buttons for usable jobs,
- the latest execution per job with run ID/date on the first line and duration/status directly below,
- compact source statistics with size/file count and the value timestamp on a second line,
- deduplicated, original and compressed backup sizes as three compact label/value rows,
- recent activities,
- attention items for failed runs, outdated Borg clients and incomplete access configuration.

Opening the dashboard does not trigger repository scans. It uses already stored execution and repository metadata.

## Devices

A device represents a Linux system reachable over SSH. The manager stores its address, SSH user, port and verified host fingerprint. The controller public key must be installed for the selected SSH account.

Device actions include:

- fingerprint verification,
- Borg version and connectivity checks,
- editing,
- enabling and disabling,
- controlled controller-key rotation guidance.

Disabling a device automatically disables all active backup jobs assigned to it. Re-enabling the device does not automatically enable those jobs, preventing unexpected scheduled backups after maintenance.

### Saved SSH actions

Administrators can define reusable, non-interactive shell commands under **Devices -> Saved SSH actions** and execute them on a selected device. Typical uses include mounting or unmounting a preconfigured NFS filesystem, controlled `systemctl` operations, or diagnostics. There is deliberately no ad-hoc web shell: only previously persisted action IDs can be executed. Every run requires confirmation and uses the same controller key, verified device host key, `BatchMode=yes`, and `StrictHostKeyChecking=yes` as other client operations.

Each action has a name, device, command, enabled state, and a timeout from 5 to 3600 seconds. Execution is recorded as a regular run with live output, exit status, cancellation, and history, and counts against the global concurrency limit. The full command is authenticated-encrypted with the master key in `/data/security/security.db`; `manager.db` contains no SSH-action command table. Run previews contain only the action name and target device. Commands must remain non-interactive. For `sudo`, configure an appropriate sudoers rule and use `sudo -n`.

## Repositories

Leaving a section or selecting it again in the menu discards unsaved form entries. Automatic refreshes preserve edits. After changing a device address or port, verify and confirm the new SSH fingerprint in the dialog.

### Managed repositories

Managed repositories are stored below `BBM_REPOSITORY_PATH` and are served through the integrated restricted SSH service. The manager can initialize, check, compact, list archives, calculate size and administer repository access.

The repository overview shows the numerical manager repository ID. The same ID appears in isolated cache paths:

```text
/data/borg-cache/repository-ID
$HOME/.cache/borgbackup-manager/repository-ID
```

If a managed repository was deleted at filesystem level, the UI reports **Repository missing**. A safe reset action clears stale manager state only when the target directory is present, empty and contains no Borg configuration. It never deletes repository files.

In **Repositories → Edit → Backup SSH endpoint**, each managed repository can use a separate address of the same manager. Enter an IP address or DNS name with an optional port, such as `backup.example.org:2222` or `[2001:db8::8]`. Omitting the port uses the configured repository SSH port. A blank field selects the default address. Job connection tests follow this route. The Borg location, pinned key, local manager access and restore endpoint stay unchanged.

If the same repository is available over SSH, choose **Edit → Type → External**, enter the existing SSH URL with username and path, and confirm the switch. Finish queued and active operations and unmount archives first. BBM changes the mapping and revokes the former local SSH access. The files stay in place. No archives are copied. Jobs, schedules, logs and stored Borg keys are retained. There is no direct switch back.

Authorize the manager's public SSH key on the server and compare the fingerprint with the server's fingerprint. Run **Test connection**. If Borg reports a relocation, verify both paths and confirm the change separately for the manager and each device. Backups require a successful connection test.

### External repositories

1. Create an empty directory on the SSH server. If storage is on a separate mount, verify it first. Under **Repositories**, edit or add a record, select **External** and save an absolute URL such as `ssh://backup@nas.example:22/srv/backup/server01`. Switching keeps the internal ID, jobs, schedules and run history.
2. Install the public key and independently verify the SSH fingerprint. For existing archives, choose **Test connection**. Saving and testing never create a repository.
3. To start fresh, choose **Initialize SSH target**. Check the target, mount, free space and encryption before confirming. Cancel if the intended storage is offline. BBM checks the directory again at execution time, initializes the repository and verifies access. The new Borg ID starts without old archives. Existing schedules can now write to this target.
4. Use **Backup jobs → More → Connection** to check device access. Back up the new Borg key and passphrase separately for encrypted repositories.

Creation requires an existing empty writable directory without symbolic links, Python 3 and SSH command access. Hidden files count. For restricted accounts, relative paths and keyfile modes, create the repository separately and attach it. Keep existing SSH restrictions in place.

External repositories are addressed by a Borg repository URL. The manager supports SSH host-key verification, repository passphrases, keyfiles and additional safe environment settings. Dangerous process-control variables such as `PATH`, `HOME`, `PYTHONPATH`, `LD_PRELOAD` and `SSH_AUTH_SOCK` are rejected.

When you copy the manager’s public SSH key, the comment at the end of the line includes the repository ID. For repository 42 the comment is `bbm-repository-42`. Previously installed keys with the comment `bbm-repository-new` remain valid.

In **Repositories → Edit**, enter one additional address of the same SSH server per line, for example **nas.lan**, **nas.lan:2222** or **[2001:db8::8]:2222**. Omitting the port uses the port in the repository URL, normally 22.

Choose an address when editing the **device**, or select a device and repository in a **backup job** and choose the address there. All jobs for this device and repository share that choice. Restores use the destination device's selection. **Default** uses the repository URL. Reassign all devices using an address before removing it.

The manager continues to use the original URL. The username, path, Borg location and verified SSH host key stay the same. BBM never switches to another address automatically. The job connection test distinguishes manager-to-device errors from device-to-repository errors. Actual Borg location changes still require separate confirmation.

When switching from an NFS mount to SSH, Borg can recognize the same repository ID at a new location. The manager and backup devices remember locations separately. If Borg reports `was previously located at`, run **Repositories → Test connection**. After that test fails, select **Confirm location for manager** as an administrator. Verify the previous path, new target and SSH fingerprint. Only approve an intentional move of the same repository. The manager repeats the test once without requiring a backup job.

### Encryption modes

Supported modes depend on the installed Borg 1.x version and include unencrypted, repokey and keyfile variants. Passphrases and imported keyfiles are stored encrypted.

### Storage guard

A global storage guard can block new write operations when repository filesystem usage reaches a configured percentage. Managed repositories can override the global threshold and multiple repository mounts are evaluated independently. External SSH repositories can opt into a separate filesystem probe that runs before `borg create`, every 15 seconds while the backup is active, and once again when the job finishes. The probe is compatible with restricted SSH services such as Hetzner Storage Box: it invokes `df -m` directly without remote shell constructs, and relative repository locations may fall back to pathless `df -m` when the service rejects a path argument. If the configured threshold is reached Borg is stopped gracefully. With the external guard enabled, two consecutive probe failures also stop the job because the limit can no longer be enforced safely. External guards remain disabled by default after upgrade and require a remote account that permits the read-only `df -m` probe. Current filesystem usage is shown directly in the repository list.

**External repositories.** The **Borg version on the server** setting offers **Default**, **1.2**, and **1.4**. Hetzner Storage Box supports the explicit paths `borg-1.2` and `borg-1.4`. After changing the setting, test the repository connection. [Hetzner documentation](https://docs.hetzner.com/storage/storage-box/access/access-ssh-rsync-borg/#borgbackup)

## Backup jobs

New and existing jobs have no default time limit for archive creation. Under **Runtime and stalls**, BBM warns after 30 minutes without progress. After a total of 60 minutes it can request a controlled stop if repeated measurements confirm a stalled Borg process. The live view shows the last activity and monitoring status. Progress resets the timer.

BBM tracks file counts, data volumes and file status. On Linux devices with Python 3 and readable process data it also checks Borg reads, writes and CPU activity. Missing samples or an ambiguous wait for an SSH subprocess trigger only a warning. Traffic from other processes does not count. Manual intervention may be necessary.

Both thresholds are minutes since the last activity. The stop threshold must exceed the warning threshold. An explicit maximum runtime also stops active backups. Set it to 0 for unlimited runtime. NFS checks, storage protection, SSH connection limits and manual cancellation remain independent. `BBM_COMMAND_TIMEOUT` still applies to other commands such as archive maintenance.

A backup job combines:

- one enabled device,
- one repository,
- one or more source paths,
- optional exclusion templates and patterns,
- archive naming rules,
- compression,
- filesystem and Borg create options,
- retention settings.

Jobs can be enabled or disabled from **Backup Jobs -> More -> Manage**. A disabled job cannot be started manually or by a schedule. Disabling is blocked while the job is running or queued.

### Source statistics

The job overview displays source size, entry count, timestamp and value origin.

- After a successful or warning-completed backup, exact values are taken from Borg's final statistics without an additional scan.
- The manual **Refresh** action runs a read-only, exclusion-aware live scan on the source device. It does not create an archive or require repository access. Borg path exclusions are checked before `stat()` so excluded files and complete directory trees avoid unnecessary metadata traffic where possible. Cache tags, `nodump` and the configured filesystem boundary are also applied. Normal successful scans show only origin and timestamp; only real limitations are displayed with a concrete reason. Mounted subdirectories are included when **Stay on each source filesystem** is disabled. When it is enabled, detected sub-mounts are skipped exactly like the Borg backup and are listed explicitly in the scan log.
- Changing source paths, exclusions, device or relevant filesystem/create options invalidates stale statistics automatically.

### Exclusions

Central exclusion templates can be reused by multiple jobs. The settings page loads only one selected template into the editor at a time, so the section stays compact even with many templates. Jobs may additionally define their own patterns. Patterns are passed to Borg as argument values rather than evaluated by a shell. New jobs default to the CPU-efficient mode with the full processed-file list disabled; live progress, A/M/C/E counters and warning detection remain available.

### Archive names

Archive naming supports stable per-job prefixes and timestamps. The manager records historical archive series so archives can remain associated with their originating device after job changes.

### Job actions

Depending on state and permissions, actions include:

- start,
- refresh source statistics,
- check access,
- edit,
- enable/disable,
- view executions,
- open archives,
- delete job configuration.

Deleting a job does not automatically delete its archives.

## Schedules

For “Selected devices” and “Selected backup jobs”, click anywhere in a row to toggle its checkbox. The count next to the heading shows how many entries are selected.

Schedules are managed centrally and can target selected jobs, selected devices, or all jobs belonging to a repository. Jobs without an active schedule remain manual.

A backup job may belong to only one active schedule. Multiple execution times for the same job are configured inside that schedule.

If a job already has a queued or running execution, the schedule skips that job for this occurrence. The skip creates no extra run or failure email. Other jobs remain scheduled, even on the same device. The next occurrence checks the job again.

A schedule is executed in phases: the remaining backups are queued first, then all configured prune runs, and finally at most **one compact per affected repository** after that repository's prune phase has completed successfully. This avoids redundant compact runs when several scheduled jobs share one repository.

Manual backups can optionally enable **Prune after manual backup** and **Compact after successful manual prune** in the job retention settings. When enabled, the repository is reserved for the complete backup → prune → optional compact chain so later runs for that repository wait until post-processing is finished.

### Parallelism

Four limits work together:

1. one fixed execution slot per physical Borg repository,
2. an optional limit per detected managed filesystem/NFS mount below `/repositories`,
3. an optional global maximum across all repositories,
4. an optional maximum per schedule.

The repository slot is not configurable because Borg serializes writers to one repository. A filesystem limit controls how many different repositories on the same managed disk/NFS mount or the same detected external SSH filesystem may run concurrently. External groups are formed from the SSH identity and the mount reported by the remote `df` probe, so multiple repositories on one Storage Box filesystem share one limit. A schedule limit of `1` still serializes its jobs even when they use different repositories.
Changes to a filesystem limit are applied to already waiting runs without requiring the current queue to drain. Persisted runs use only the database-backed FIFO execution plan; they no longer reserve a second process-local slot. External groups appear after a successful repository-storage probe or after loading System Diagnostics; until then BBM safely serializes only by repository. **System → System diagnostics → Repository filesystems** shows the effective limit and current **active / queued** occupancy for every detected managed or external filesystem together with the global limit.

## Execution queue and logs

Every operation is stored as an execution with status, timestamps, readable output and technical details. FIFO admission reports whether a run is waiting for repository, mount, schedule or global capacity.

The manager distinguishes:

- repository locks,
- local Borg cache locks,
- global parallelism waits,
- schedule parallelism waits,
- repository queue waits.

For remote backup cancellation, a supervised control channel first signals the remote Borg process group and waits for confirmed termination before releasing the queue. Automatic `borg break-lock` is deliberately not performed.

Warning causes are captured while Borg is running, before log truncation. Changed files, missing files, permission errors, I/O errors and general Borg warnings are persisted separately. If Borg returns warning status without a detail line, the UI explicitly reports that no cause was emitted. Full file-list output uses a raw-byte path: ordinary Borg item blocks are not fully decoded or split line by line. Complete status/path output is stored only in `/data/run-logs`; SQLite keeps cleaned metadata/diagnostic previews and bounded structured warning causes, not the ordinary file list. When the complete file list is disabled Borg uses `--list --filter AMCE`: A/M entries are consumed only for lightweight live counters and are not persisted in the run log, while C/E remain available for warning diagnosis. Unchanged U entries are still not requested. Independently of the full file-list option, backup runs also use Borg `--progress`. The live dialog therefore shows the processed file count, original/compressed/deduplicated data volumes and the currently processed path, plus A (added), M (modified), C (changed while being read) and E (file error) counters and the latest A/M/C/E path. When a usable source baseline exists, each queued backup freezes the last known source size and file count for that run. Borg O (original bytes) and N (processed files) are subtracted directly from that frozen baseline. Remaining time is a deterministic calculation from remaining bytes using a fixed 1-Gbit/s interface assumption with 80% usable throughput (0.8 Gbit/s effective); remaining file count adds only a small fixed penalty when the remaining average file size is small. Current measured network throughput, Borg short-term rates, files-cache phase signals and previous total runtimes are not used. The estimate therefore cannot jump because Borg temporarily scans cached files quickly. If the frozen byte baseline is exceeded, remaining time becomes unavailable instead of producing a negative or false zero value. Without a source baseline, the progress bar remains indeterminate and no remaining time is calculated. A/M/C/E remain lightweight live counters only. Current-source attribution uses only the newest Borg progress frame; no additional progress history is retained. The **Network** tile instead shows cumulative upload/download traffic since job start on the client interface selected by Linux routing for the repository; these two totals are persisted with the run. Because kernel interface counters are used, unrelated traffic on the same interface is included. The open live-dialog header additionally shows **Client network** with up to three active IPv4 client interfaces, each with interface name, IP address and current upload/download rate; the repository-route interface is first. These instantaneous interface rates are not persisted. A separate **BBM** indicator continues to show upload/download traffic aggregated across the manager container's non-loopback interfaces. This lightweight value is sampled only during live polling and helps identify unexpected manager-side network traffic. A separate optional **header interface monitor** can be enabled under **System → Settings → Display and refresh**. It can use the BBM host system or one enabled managed device as its source, automatically or manually select up to five interfaces, and display interface name, primary IPv4 address plus current download/upload rate. The displayed count is configurable from 1 to 5. The refresh interval is configurable from 2 to 60 seconds. Remote sources use a short controller-SSH probe without starting Borg; the live rates are not persisted. For Docker deployments the default BBM-host source reads host network statistics through read-only host mounts and explicitly reports a container-view fallback when host metrics are unavailable. Administrators can also stop a queued or running job directly in the live dialog via **Stop job** without returning to the run list. With the run dialog closed, status polling reads no file-backed log. An open live dialog requests only bytes appended since its previous file offset; the initial request and background poll are serialized so stale responses cannot duplicate the header. The browser view remains bounded and the configured complete head/tail view is loaded once after completion.

The shared **System → Settings → Run and notification logs** retention period applies to completed run history and notification delivery records. Age-based cleanup preserves, for every backup job that still exists, only the newest successful or warning backup as the reliable last-backup state. Failed or cancelled/aborted backup runs are not marked as **Latest state protected** and remain subject to normal retention or individual deletion. Per-job source statistics are stored directly on the job and are retained as well. Once a job is deleted, its detached history no longer receives this exemption. **Delete all logs** is the explicit override: it removes all completed runs, all notification deliveries and resets stored source statistics for existing jobs. Active or queued runs are never deleted.

## Archives

The archive overview is repository-centric and cache-first. **Show Archives** reads only the persistent metadata cache in `/data/archive-cache`; it never starts a long Borg scan inside the HTTP request. If no cache exists yet, **Reload from Repository** queues a normal background run with its own run ID. `borg info` and, when checkpoints or compatibility fallback require it, `borg list` can therefore run for many minutes without a reverse proxy terminating the operation with HTTP 504. After a successful run the cache is replaced atomically and the open archive view reloads automatically.

The archive overview supports:

- asynchronous repository refresh,
- cached metadata,
- filtering by device,
- checkpoint visibility,
- archive information,
- rename,
- single and multiple deletion with one confirmation,
- optional compact after deletion,
- restore and export workflows.

Mixed archive selections are labelled **Multiple devices**. Mounted archives block destructive actions.
Archive deletion is queued immediately from the selected cached names and opens a normal run log. BBM does not enumerate the complete repository again inside the delete HTTP request; a stale or externally removed archive is reported by Borg in the visible deletion run instead of blocking the browser before a run ID exists.

## Archive browser

The archive browser is structured like a file browser and uses Borg JSON metadata. It provides:

- breadcrumb navigation,
- folders first,
- parent-directory navigation,
- file and directory selection,
- name, size, type, permissions, owner, group and modification time,
- symbolic-link targets,
- export and restore of selected paths.

Under **Archives**, browse an archive, select the files or folders and choose **Export selection (.tar.gz)**. The manager uses its verified repository access, including for external SSH repositories without a matching backup job. Restoring to a device still requires a matching job.

The manager writes the compressed file to `/data/exports` in the background. Make sure the manager has enough space for the file. You can leave the page or reload it. Return to **Archives** with the same administrator account and choose **Download TAR.GZ**. The download is available for 30 minutes after completion and is removed after a full transfer. Choose **Cancel export** to stop a running task. Restarting the manager discards running and prepared exports. The original Borg archive stays intact.

An administrator can also mount one archive from a locally managed repository read-only below `BBM_ARCHIVE_MOUNT_PATH` by default. The normal Compose configuration provides `/dev/fuse`, `SYS_ADMIN`, the AppArmor allowance, and `rshared` mount propagation. External SSH repositories are deliberately excluded in this release. At most one mount is active per repository; repository runs wait and archive cleanup, compact, deletion, and rename remain blocked until unmount. Active mounts are shown in a dedicated panel and `/data/exports` remains reserved for temporary TAR.GZ downloads.

## Restore

BBM imposes no total runtime limit on `borg create` or `borg extract` even with `BBM_COMMAND_TIMEOUT=86400`. You can set a maximum backup duration per job. The default of 0 means unlimited. Restores, dry runs and extraction for exports have no fixed deadline. This also covers preparation within the restore command. BBM renews temporary SSH access for an additional target device during the restore and removes it when the run ends. You can still stop the run manually.

Under **Repositories → Edit → Restore SSH endpoint**, enter another address of the same manager for a managed repository. Examples include `backup.example.org`, `192.0.2.20:2222` and `[2001:db8::20]:2222`. The port defaults to `BBM_REPOSITORY_SSH_PORT`. Clear the field to use `BBM_REPOSITORY_PUBLIC_HOST` and the global port again.

The restore form shows the endpoint for the selected job. The target device must be able to reach it and verify the same repository SSH host key. Check connectivity with a dry run. The setting applies to new dry runs and restores. Backup connections, the controller connection, NFS mounts and the Borg location stay unchanged. External repositories use their own URL.

### Existing data

- **Restore only to an empty directory** is the default for an alternative destination. BBM creates a missing directory.
- **Skip existing files** adds missing paths. Existing files are kept even when their contents differ. Different file sizes produce a warning with up to ten example paths. Equal sizes do not prove identical contents.
- **Overwrite existing files** requires explicit confirmation before writing. At an alternative destination, this replaces matching regular files in the selection and leaves unrelated files intact. An empty path selection covers the entire archive. Original locations always require a selection.

After an interruption choose the same archive, device, destination, selection and layout. **Skip** checks the paths again without resuming at a byte offset. Check incomplete files and restore those paths again with **Overwrite**. When changing the selection, check the target layout because the common parent can change.

The target device checks paths before extraction. Keep the destination free of concurrent changes through completion. When adding to or overwriting files at an alternative destination, BBM creates a temporary list of the archive paths to extract on the device. Existing directories are reused. Symlinks in parent paths, ambiguous paths and unsafe type changes stop the operation.

Restore supports archive and path selection, dry-run, original paths and an alternative destination. Under **Target device**, choose an existing enabled device with a trusted SSH host key. It needs Borg, the BBM controller SSH connection, and connectivity to the repository SSH endpoint. The selected backup job provides the archive and repository. For a managed repository, BBM grants temporary repository access for the restore. Existing destination data should be protected with an application-consistent backup before restore.

Before extraction, BBM performs a streamed metadata pass over the selected archive objects to determine total object count and size. The live log then reports processed/total files and objects, processed and remaining bytes, percentage, ETA and current path. Final totals remain available after the run. The pre-scan does not load a complete file list into the manager, but large selections require one additional archive metadata pass.

The **current rate** estimates the write speed of the Borg process on the destination over the last ten seconds. It can change during a single large file. BBM reads the write counter only while the job dialog is visible, using the existing SSH connection. A dash indicates missing or stale samples, a dry run or a completed job. The **average rate** uses Borg progress since extraction started. After completion it uses the full run duration. The remaining time estimate uses a smoothed rate.

## Manager backups and cache backups

BorgBackup Manager uses separate manager and cache backup types. This keeps the manager recovery artifact small while large Borg caches can be backed up, retained and restored independently.

**Manager backup** (`borgbackup-manager-backup-v...bbm`) contains the application and security databases, master key, settings and the current environment snapshot. Controller keys, repository SSH host keys, Borg keyfiles/passphrases, TLS material and notification secrets are encrypted inside the backed-up `security.db`; the included `master.key` is the mandatory decryption anchor. `authorized_keys` and clear-text files below `/run/bbm-secrets` are regenerated from the databases. Backup creation fails if the security database or master key is missing, corrupt or incompatible. Repository contents, existing backup artifacts, exports, complete run/debug logs and Borg/archive caches are not included. New manager backups are streaming AES-256-GCM encrypted `.bbm` files protected by a non-stored passphrase of at least twelve characters. Import and restore require the current backup baseline v1.3.5 or newer; older formats are rejected.

**Cache backups** are emitted as independent artifacts:

- `borgbackup-manager-cache-manager-v...bbm` (or `.zip`) contains only the manager-side Borg cache `/data/borg-cache` and Borg repository security state `/data/borg-security`.
- `borgbackup-manager-cache-client-<device-name>-h<ID>-v...bbm` (or `.zip`) contains only one device's BBM client caches and related Borg security state. All repository assignments for that device are grouped into its device artifact.

Manager cache inclusion is independent. Device collection can target **all devices** or a **multi-selection of specific devices**. Unselected devices are never contacted and cannot create warnings. One file is created per selected device; an unreachable device affects only its own artifact while the remaining artifacts continue. Empty device artifacts are not retained when neither cache nor security data could be saved.

Device names are used in filenames and internal archive paths, with the stable numeric device ID retained to avoid collisions after renames or duplicate names. Volatile `lock.exclusive`/`lock.roster` objects and symbolic links are excluded. No run may be queued or active while cache artifacts are created.

Cache-backup encryption is **enabled and recommended by default**, but may be deliberately disabled. Encrypted cache backups use `.bbm`; unencrypted cache backups use `.zip`. This setting is independent from manager-backup encryption, which remains mandatory.

Both backup types have live Web UI progress with the current phase, progress bar and recent events. Device-cache collection reports the current artifact, repository and transferred bytes; overall progress spans all independently created files. Manager-cache collection reports processed files and bytes; encrypted artifacts also show encryption progress. Reloading the page resumes the currently active backup status.

Compression is selectable per backup: none, Deflate 1, Deflate 6 (default), or Deflate 9. Encryption is streaming, so large cache artifacts are not loaded completely into memory.

**System -> Manager Backup -> Manage Borg cache** provides on-demand checks for manager cache/security state and client state. Client scans can target **all devices** or a **multi-selection of specific devices**. For each selected client BBM inspects its private `$HOME/.cache/borgbackup-manager/`, the normal Borg cache `$HOME/.cache/borg/` or `BORG_CACHE_DIR`, and Borg security state under `$HOME/.config/borg/security/` or `BORG_SECURITY_DIR`. Security rows include `location` and `manifest-timestamp`; multiple security directories recording the same repository location are compared when their manifest timestamps are parseable, so a clearly older non-active state can be identified without making a Borg ID confirmed by the active BBM cache deletable. Orphaned and clearly older entries may be preselected; unknown regular Borg caches and security directories can be selected manually but are never preselected. `repository-<ID>.pre-bbm-restore-<time>` restore safety copies remain separate. Every destructive client cleanup performs a fresh scan first. Manager-side `/data/borg-cache` and `/data/borg-security` use the same conservative association and `manifest-timestamp` checks and remove only explicitly selected entries.

The compact **Upload backup** section is placed directly below **Create manager backup**. It accepts supported manager and cache `.bbm`/`.zip` artifacts, validates type, filename, limits and structure, rejects duplicate filenames and stores new backups with mode `0600`.

**Restore manager backup** restores only manager backups. Separate cache artifacts are not accepted as complete manager state. Only manager backups with metadata version v1.3.5 or newer are supported.

**Restore cache backup** can restore the manager Borg cache/security state separately. Device artifacts list each repository cache individually, and the target may be the original device or another enabled device assigned to the same repository. Existing manager or client caches are preserved under timestamped `pre-bbm-restore` names before replacement. A saved client Borg security state is restored only if the corresponding 64-hex repository security directory is missing; an existing state is kept rather than overwritten with an older backup copy.

For a server migration, restore the manager artifact first with `restore-backup.sh`, then restore the separate cache artifact through the Web UI as needed. `restore-backup.sh` explicitly rejects a standalone cache artifact as a full manager restore source.

## Notifications

The notification center supports:

- SMTP with STARTTLS, implicit TLS or an explicitly allowed internal plain connection,
- generic JSON webhooks,
- Discord webhooks,
- Telegram bots.

Events can be selected independently for backup failures, warnings, successes, cancellations, schedule results, repository operations and other manager executions. **System status: outage and recovery** is enabled by default and connects the active channels to an APScheduler-independent health watchdog for the database, authentication/security store, scheduler and repository SSH. A fault is announced only after two matching degraded checks and a single recovery message follows after health is confirmed again. Structured Borg warning notifications include the concrete affected file or path for every stored warning cause, up to ten entries plus a count of additional causes. Delivery failures never change the Borg result. Notification dispatch starts only after execution slots have been released.

For failed runs, the email subject identifies the detected cause. The message includes a suggested check, run number and available timing information. It can also include an exit code, incident ID or segment and offset. If BBM cannot identify the cause, it points to the run for review. Failure emails do not copy raw log lines. Turning off diagnostic excerpts hides the cause, suggested check and error details.

Secrets are encrypted and are not returned to the browser. A bounded delivery log records channel, event, result and sanitized error details.

## Personal settings

Each user opens **Profile** directly below their username in the sidebar. It opens a dedicated profile page with an account overview, directly editable **Appearance & Language** settings, an inline **Change password** form, and the protected **Two-factor authentication** management dialog. Language, light/dark/system appearance, density and list-height preferences are stored per user. English and German are supported. Administrative system pages remain inaccessible to regular users even through direct URLs.

## System settings and diagnostics

System settings include timezone-related display behavior, repository size refresh, global parallelism, storage guard, UI defaults, controller-key management and an optional GitHub release check. The release check is enabled by default every 24 hours, can be disabled, and can be configured with `BBM_UPDATE_CHECK_ENABLED` / `BBM_UPDATE_CHECK_INTERVAL_HOURS` or the WebUI.

System diagnostics cover:

- Borg version,
- repository filesystems and usage,
- storage guard,
- Web-user read/write/execute access,
- SSH listener and root-validated `sshd` configuration,
- `authorized_keys`, forced commands and wrapper access,
- repository access completeness,
- recent `sshd` and `borg-serve` logs.

## Installation

Two separate deployment paths are provided.

### Guided local source build

```bash
cd /opt
unzip /path/BorgBackup-Manager-1.5.9.zip
cd BorgBackup-Manager
chmod +x install.sh update.sh recovery.sh restore-backup.sh
bash install.sh
```

The guided installer creates `.env`, validates paths and ports, builds the image locally and starts the services.

### Published GHCR image

A deployment without project source files needs only the two files from `docker-compose/`: `compose.yaml` and `.env.example`.

```bash
mkdir -p /opt/borgbackup-manager
cd /opt/borgbackup-manager
cp /path/BorgBackup-Manager/docker-compose/compose.yaml .
cp /path/BorgBackup-Manager/docker-compose/.env.example .env
chmod 600 .env
editor .env
docker compose pull
docker compose up -d
docker compose logs --tail=200 borg-manager
```

On a genuinely new installation, the container writes the administrator username and temporary password exactly once to the local startup log. The image-only example enables this with `BBM_SHOW_INITIAL_ADMIN_ON_START=1`. Until the mandatory password change, the encrypted bootstrap credentials can also be displayed explicitly:

```bash
docker compose exec -T borg-manager python -m app.initial_admin
```

Set `BBM_SHOW_INITIAL_ADMIN_ON_START=0` to disable automatic log output. When enabled, the temporary password is present in Docker logs, so change it immediately and restrict administrative access to Docker and its logs.

The complete variable reference is available in [`docker-compose/README.md`](docker-compose/README.md); the German version is [`docker-compose/README.de.md`](docker-compose/README.de.md).

Archive mounts are enabled by the normal `compose.yaml`; no override file is required. The Docker host must provide `/dev/fuse`. The Compose file passes the device through, adds `SYS_ADMIN`, permits FUSE through AppArmor, and enables `rshared` mount propagation.

```bash
sudo modprobe fuse
sudo mkdir -p /docker_data/borgbackup-manager/archive-mounts
sudo chown 1000:1000 /docker_data/borgbackup-manager/archive-mounts
sudo chmod 700 /docker_data/borgbackup-manager/archive-mounts

docker compose pull
docker compose up -d
```

`/data/exports` remains reserved for temporary TAR.GZ downloads; real mounts are kept separately below `/archive-mounts` and propagated to the host path.

The standalone Compose file uses `ghcr.io/the-ab/borgbackup-manager:${BBM_IMAGE_TAG}`. `BBM_IMAGE_TAG=latest` follows the current published image; pin the current release as `v1.5.9` for reproducible deployments. On first start the entrypoint safely initializes a fresh empty repository mount that Docker created as `root`. Existing non-empty repository data is never recursively re-owned automatically; correct host ownership, group permissions or ACLs instead. See [`INSTALLATION.md`](INSTALLATION.md) for the complete procedure.

Default endpoints and paths:

```text
Web UI:          https://SERVER:8443
Repository SSH:  SERVER:2222
Data:            /docker_data/borgbackup-manager/data
Repositories:    /docker_data/borgbackup-manager/repositories
Local build:     borgbackup-manager:latest
GHCR:            ghcr.io/the-ab/borgbackup-manager:latest or :v1.5.9
Container:       borgbackup-manager
```

## Update

BorgBackup Manager v1.5.9 keeps v1.3.5 as the one-time compatibility boundary. Every regularly started v1.3.5 installation is accepted directly. Harmless surplus tables or columns left by earlier upgrades, including the old `archive_mounts` table, are normalized automatically and no manual SQLite intervention is required. Very old installations may no longer update directly because historical database, API, updater and file-format migrations are no longer shipped.

Before updating from v1.3.5, create and verify a fresh encrypted manager backup, verify the release ZIP and SHA-256 file, then run the normal updater. A separate database cleanup or manual table removal is not required for a normally running v1.3.5 installation:

```bash
bash update.sh \
  --file updates/BorgBackup-Manager-1.5.9.zip \
  --sha256 <SHA-256>
```

An installation below v1.3.5 must first be brought to the final v1.3.5 state. If that is not possible, use a clean v1.5.9 installation and restore a supported manager backup created by v1.3.5 or newer. v1.5.9 accepts complete v1.3.5 schemas and removes unused surplus objects only after every current table has been copied and verified; genuinely missing current tables or columns remain unsupported.

## Recovery

Local account recovery is available without a network recovery endpoint:

```bash
cd /opt/BorgBackup-Manager
./recovery.sh
```

Direct commands:

```bash
./recovery.sh status
./recovery.sh status-json
./recovery.sh initial-admin
./recovery.sh unlock USER
./recovery.sh reset USER
./recovery.sh reset-admin USER
```

Password resets revoke existing sessions and create a temporary password.

## Importing an existing managed repository

Besides **Search automatically**, the repository page provides **Select folder**. The browser is restricted to `/repositories`, does not follow symbolic links and marks direct child folders containing a Borg `config` as selectable. Selecting a folder fills the existing import form; the repository is checked before it is registered and is never initialized or overwritten.

## Existing managed repositories and offline mounts

**Search automatically** scans safely below `/repositories` up to six directory levels and does not follow symbolic links. **Select folder** can import a detected Borg repository from a nested path; when the browser is already inside a directory containing Borg `config`, **Select this repository** selects the current directory.

The `/repositories` Docker bind mount uses Linux `rslave` propagation. This allows NFS or other host submounts that are mounted after the container started to become visible inside the running manager. When a registered repository is temporarily unmounted it is shown as **unavailable**. After remounting, use **Refresh status** or wait for the normal UI refresh; a container restart is no longer required when host mount propagation is supported. **Reset** remains intended only for a repository that was actually deleted, never for a temporarily offline mount.

## Access log, Fail2ban/CrowdSec and database maintenance

The machine-readable access and authentication log is stored at:

```text
/docker_data/borgbackup-manager/data/logs/access.log
```

Inside the container this is `/data/logs/access.log`. Every line is a standalone JSON object. `login_failed` and `login_blocked` are the relevant brute-force events, and the source address is stored in `remote_address`. Behind a reverse proxy, forwarded client addresses are accepted only when the proxy network is listed in `BBM_TRUSTED_PROXY_CIDRS`.

A minimal Fail2ban filter can match:

```ini
[Definition]
failregex = ^\{.*"event":"login_(?:failed|blocked)".*"remote_address":"<HOST>".*\}$
ignoreregex =
```

Point the jail at the host-side log path and protect the actual published HTTPS port. Fail2ban customizations should normally be placed in dedicated `filter.d/` and `jail.d/` files rather than editing the packaged `jail.conf`.

CrowdSec can acquire the file as a custom source. Its acquisition `type` must match the custom parser; the parser can extract JSON fields with `UnmarshalJSON` or `JsonExtract`, set `evt.Meta.source_ip` from `remote_address`, and assign a dedicated failed-authentication `log_type`. A leaky-bucket scenario can then operate on that `log_type`.

**System → System diagnostics → Clean manager database** previews and conservatively repairs current operational state in `manager.db`. It closes stale interrupted run states, removes orphan assignments, notifications and inactive mount rows, repairs invalid schedule targets, optimizes SQLite and reports reclaimable pages. Devices, repositories, jobs, schedules, source statistics, backup sizes and completed backup history are preserved. A requested full `VACUUM` rebuild is deferred to the next startup so the live WebUI is never blocked by an exclusive SQLite rebuild.

## Diagnostics

```bash
cd /opt/BorgBackup-Manager
docker compose ps
docker compose logs --tail=200 borg-manager
curl -k https://127.0.0.1:8443/api/ready
```

Repository service logs and unexpected application errors:

`/data/logs/debug.log` is restricted to real incidents: unexpected tracebacks, unhandled application/background failures, critical framework or system errors, and application-side HTTP 5xx responses such as 500, 502, 503 or 504. Normal backup output, source-statistics scans, expected Borg warnings and merely long responses are not copied there. The WebUI shows a short `BBM-...` reference for protected technical failures. A short failed/cancelled-run notice disappears automatically after six seconds; other actionable red error notices remain visible until closed.

```bash
docker compose exec -T borg-manager pgrep -a sshd
docker compose exec -T borg-manager tail -n 200 /data/logs/sshd.log
docker compose exec -T borg-manager tail -n 200 /data/logs/borg-serve.log
docker compose exec -T borg-manager tail -n 200 /data/logs/debug.log
```

## Development checks

```bash
python -m compileall app
node --check app/static/app.js
bash -n install.sh update.sh recovery.sh restore-backup.sh
sh -n docker/entrypoint.sh docker/borg-serve.sh
python scripts/project-audit.py
PYTHONPATH=. pytest -q
```

## Repository and archive statistics

The repository overview can show:

| Value | Meaning |
|---|---|
| Original | Sum of original data reported by Borg |
| Compressed | Compressed data before repository-wide deduplication |
| Deduplicated | Unique compressed chunks stored repository-wide |
| Filesystem | Managed repositories only: actual repository-directory disk usage |

Archive metadata is cached after loading and includes start/end time, duration, file count, original/compressed/deduplicated archive size, hostname, user, comment and archive ID. An archive's deduplicated size represents chunks required only by that archive and must not be summed to calculate repository-wide deduplicated size.

The cache contains metadata only, is regenerable, is excluded from update backups and can be replaced through **Reload from repository** after external Borg changes.

## License, security and contributions

The project source code is licensed under the [Apache License 2.0](LICENSE). Important third-party licenses and project-independence notices are summarized in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

Security reports must follow [SECURITY.md](SECURITY.md) and must not be submitted as public issues. Contribution requirements are documented in [CONTRIBUTING.md](CONTRIBUTING.md). The repository is maintained and released manually; automated dependency-update pull requests and hosted CI/container-build workflows are intentionally not included.

Only the current release receives security fixes. Earlier releases are not maintained as supported product versions.
