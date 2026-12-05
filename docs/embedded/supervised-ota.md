# Supervised ESP32 staging updates

The standard cloud and bench builds keep OTA off. Only an explicitly provisioned OTA bootstrap and a separately enabled staging API participate. A CI merge compiles an image. Device installation requires a signed-in administrator to select a device-bound release and create a time-limited update with an audit reason. Existing ESP32 boards require USB preparation before their first OTA.

## Build and trust boundaries

CI uses Arduino-ESP32 3.3.12 for the classic ESP32. The firmware job tests policy and recovery in host simulations, compiles existing sketches and a zero-pulse OTA application, inspects the generated partition table and application descriptor, and checks the artifact SHA-256. Main push artifacts are retained for 30 days. The zip contains one application .bin and SHA256SUMS. The CI run number identifies the monotonic build and the filename includes the source revision. Use a newer main push for a new build number. Never serve PR builds or upload a USB directory.

The generic image contains the fixed staging origin and verified public CA roots. Private Wi-Fi and bearer credentials, device and locker IDs and the original cloud command-journal namespace come from NVS after the supervised USB bootstrap. The bootstrap keeps the complete command journal in its existing namespace. Protect the bootstrap binary and the physical board: the bootstrap embeds credentials, and this design does not configure flash encryption, secure boot or independently signed firmware. The device trusts the authenticated HTTPS API for the expected hash. A compromised trusted publisher or server can authorize malicious code.

## Prepare the server during a separately approved maintenance window

1. After reviewed merge, wait for the main publisher and hold GitHub’s **staging** review. Record its full SHA. Use a root Bash shell in the separate controller checkout. Keep the main-only reviewer rule, existing forced SSH command, allowlist, and zero customer ceiling. Keep the private Compose OTA flag absent or false. After operator approval:

   ```bash
   set -euo pipefail
   umask 077
   cd /opt/lockerreserve-cd
   : "${SHA:?set the reviewed full merged SHA from the waiting main run}"
   [[ "$SHA" =~ ^[0-9a-f]{40}$ ]]
   test -z "$(git status --porcelain)"
   git fetch --quiet origin refs/heads/main
   test "$(git rev-parse FETCH_HEAD)" = "$SHA"
   git switch --detach "$SHA"
   export RELEASE_ID="$SHA" STAGING_PROJECT_NAME=locker-staging
   export STAGING_ENV_FILE=/etc/locker-staging/compose.env
   export STAGING_IMAGES_FILE=/var/lib/lockerreserve-cd/images.json
   compose() { sh scripts/staging/compose.sh "$@"; }
   python3 scripts/staging/preflight.py
   python3 -c 'import runpy,sys; assert runpy.run_path("scripts/staging/cd.py")["migrations"](sys.argv[1]) == ["20261126000000_firmware_ota"]' "$SHA"
   dir=$(mktemp -d /var/lib/lockerreserve-cd/ota-prep.XXXXXXXX)
   sh scripts/staging/backup.sh "$dir/predeploy.dump"
   sh scripts/staging/restore-check.sh "$dir/predeploy.dump"
   install -d -m 0700 /etc/locker-staging/cd-migrations
   (set -C; printf '%s\n' 20261126000000_firmware_ota > "/etc/locker-staging/cd-migrations/$SHA")
   compose --profile tools run --rm --no-deps --pull never --user 0 --entrypoint sh migrate -ec 'test -z "$(ls -A /firmware)" && chown node:node /firmware && chmod 0700 /firmware'
   ```

   Verify the scratch restore has seven migrations and representative history. Review any existing approval or populated volume before proceeding. Approve the waiting main deployment. Verify its healthy journal, exact SHA, eight finished migrations, five healthy services and normal API ceilings of 5000 ms for administrators and zero for customers. The receiver owns the migration and application switch. See [backend rollback and incomplete migration recovery](../staging-cd.md#recovery-and-troubleshooting).

2. Schedule a brief proxy interruption after backend health passes. Caddy 2.10.2 uses a single ingress container with its admin API disabled. The local operator command discovers the live bind, compares the mounted bytes with the reviewed pre-OTA policy, checks the proxy image, environment and storage, and validates the staged candidate. It recreates only Caddy, reusing certificates and network settings. It verifies HTTPS authentication responses and private API health. Failed startup or verification triggers restoration from the captured root-owned copy. A failed validation leaves the running proxy alone.

   ```sh
   sudo python3 /opt/lockerreserve-cd/scripts/staging/maintenance.py proxy-apply
   # Explicit recovery after interruption or an adverse external check:
   # sudo python3 /opt/lockerreserve-cd/scripts/staging/maintenance.py proxy-recover
   ```

   From a non-allowlisted network, expect 401 for both device paths and 403 for the admin path. From the allowlisted dashboard verify the existing device resumes accepted heartbeats and its firmware version is unchanged. Authentication probes can generate normal failure telemetry. If continuous ingress is required, defer until a separate ingress path has been rehearsed. Retain both proxy snapshots in the root-only state directory while mounted.

   ```sh
   for path in /v1/device/commands/next /v1/device/firmware/next /v1/admin/firmware-releases; do
     curl -sS --max-time 10 -o /dev/null -w '%{http_code}\n' "https://api-staging.lockerreserve.com$path"
   done
   ```

3. Rehearse a paired backup and restore, and repeat following the first binary registration. Freeze new publications and keep immutable blobs in place throughout backup. Run from the administrator shell; backup creates a unique private bundle and refuses overwrite. Restore creates a new scratch database and a new, uniquely named Docker volume and prints their names. It checks the archive digest, restored release metadata, individual blob hashes, and restored file access as the container’s node user.

   ```bash
   bundle=/var/lib/lockerreserve-cd/ota-backups/$(date -u +%Y%m%dT%H%M%SZ)
   sudo python3 /opt/lockerreserve-cd/scripts/staging/maintenance.py backup "$bundle"
   sudo python3 /opt/lockerreserve-cd/scripts/staging/maintenance.py restore-check "$bundle"
   ```

   Keep successful bundles and their manifests together. These commands never expire them. Retain a verified pair spanning each supported release and rollback interval. Inspect scratch destinations before separately approving their disposal. Monitor both filesystems before accepting a publication. Encrypted off-host storage, a retention period approved by the owner, independent checksum custody and an off-host restore rehearsal are still required before relying on these files for host loss. Recover into isolated destinations first. Switching a live PostgreSQL database requires separate authorization and reconciliation of later reservations, commands and events.

4. Obtain the successful protected-main firmware artifact from Actions. Verify the run SHA, build number and artifact identity through the authenticated GitHub account. Extract it on the host into a directory readable by the migrator, containing only the public binary and checksum. Bind-mount it read-only. Set DEVICE_ID to the supervised device's provisioned ID and ARTIFACT_DIR to that absolute directory.

   ```sh
   (cd "$ARTIFACT_DIR" && sha256sum -c SHA256SUMS)
   read -r EXPECTED_SHA APP_NAME < "$ARTIFACT_DIR/SHA256SUMS"
   compose --profile tools run --rm --no-deps \
     -v "$ARTIFACT_DIR:/input:ro" -e FIRMWARE_RELEASE_DIR=/firmware migrate \
     node scripts/publish-firmware.cjs "$DEVICE_ID" "/input/$APP_NAME" "$EXPECTED_SHA"
   ```

   Registration checks the digest, application descriptor, slot limit and embedded version/build marker. A private bootstrap is rejected. A release is bound to one device. Registering it is safe to retry and does not approve installation.

## First supervised USB and OTA test

1. Disconnect solenoid power. Identify the board and serial port physically. Confirm a classic ESP32 with 4 MB flash, the pinned core and default dual-OTA layout. Record the current build, command journal status, last heartbeat and stable reed transitions. Resolve outstanding or unknown commands using the existing procedure. Retain the previous private USB build and a tested recovery cable. Inspect the existing partition table before USB flashing; stop on an incompatible NVS layout to avoid losing the journal. Do not erase flash.
2. Build and enroll the private baseline using the [guarded USB enrollment and recovery procedure](ota-usb-enrollment.md). It compares the installed rollback bootloader and partition table, writes the application and installs a single NEW trial entry while preserving NVS.
3. Require a validated baseline, an accepted heartbeat and a second successful boot before wireless approval. Keep power stable. Use an allowlisted workstation and an existing authenticated administrator cookie jar stored privately. For the approved test only, open the window from the administrator shell:

   ```sh
   sudo python3 /opt/lockerreserve-cd/scripts/staging/maintenance.py open
   ```

   This recreates the API at the journal’s current immutable image, checks the effective flag and pulse policy (both zero while open, admin 5000/customer zero after closing), and blocks deploy/rollback until the window closes. Keep private Compose settings and CI secrets untouched. Use the origin that issued the administrator cookie; for dashboard login set API=https://staging.lockerreserve.com/api. Inspect release history and choose the exact RELEASE_ID returned for this device (use OTA_RELEASE_ID below to distinguish it from the Compose release):

   ```sh
   curl -fsS -b "$ADMIN_COOKIE_JAR" "$API/v1/admin/firmware-releases?deviceId=$DEVICE_ID"
   curl -fsS -b "$ADMIN_COOKIE_JAR" -H 'Content-Type: application/json' \
     --data "$(jq -nc --arg id "$OTA_RELEASE_ID" '{releaseId:$id,reason:"Supervised non-actuating bench test"}')" \
     "$API/v1/admin/devices/$DEVICE_ID/firmware-updates"
   curl -fsS -b "$ADMIN_COOKIE_JAR" "$API/v1/admin/devices/$DEVICE_ID/firmware-updates"
   ```

4. Monitor issuedAt, deliveredAt, VERIFYING and terminal result. The device polls at 30-second intervals, checks its command journal, trusted time, manifest expiry, increasing build and inactive output. It streams to the inactive partition over CA-validated TLS, compares length and SHA-256, then requests acknowledgement before selecting the trial image. Reed sampling continues on the existing independent task. Cloud heartbeats and command requests may pause during the bounded download.
5. The new image must read its journal, sample a fresh reed value, connect to Wi-Fi, synchronize time and receive an accepted heartbeat within its 60-second boot-health window. Check UPDATED with the expected version, healthy subsequent heartbeats, reed transitions and both zero ceilings. A failed or interrupted transfer should leave the previous app selected. A failed trial boot should return to the previous valid slot and report FAILED/ROLLED_BACK. Check the observed running version and report after reconnection. If rollback or recovery reporting fails, stop approving updates and use the known-good private USB procedure without erasing NVS. Never treat an absent report as success.
6. Exercise a failed trial on a spare non-actuating board before expanding use. Leave networking available for the baseline, interrupt it for the trial and restore it for the old image's result retry. Verify loss of power mid-transfer, failed trial boot, unchanged device identity and preserved journal on the actual board. Do not test by pulsing hardware. After collecting the terminal report, close the window:

   ```sh
   sudo python3 /opt/lockerreserve-cd/scripts/staging/maintenance.py close
   ```

   Close is retryable after an interrupted open or close. If verification fails, retain the window interlock, suspend approvals, and retry close after investigating API health. An opening failure attempts to restore the disabled setting. Neither operation replaces the release journal, rollback pair, or CD image override. Disablement blocks new requests; it cannot cancel bytes already committed to flash.

A firmware downgrade after a successfully validated install is a separate approved release built from reviewed known-good code with a higher build number. Bootloader rollback covers an unvalidated trial. See [Espressif's OTA state machine](https://docs.espressif.com/projects/esp-idf/en/stable/esp32/api-reference/system/ota.html).

## Dashboard-capable physical locker

The working staging USB test firmware is OTA-off. Leave it installed until a separately approved physical maintenance window. The zero-pulse instructions above are for the standard OTA family. For the physical locker select the **dashboard** family for both the initial USB bootstrap and every subsequent OTA release. These artifacts have distinct version names and use the timed GPIO26 output and GPIO27 reed interlock from PR #25. The USB profile and public image use the same command journal and device identity. No serial arming is needed for ordinary dashboard use.

1. Confirm the deployed backend and operator controller include this change. On an existing eight-migration database, verify migration status; skip the one-time seven-migration upgrade and empty-volume initialization. Probe the deployed Caddy routes before scheduling any proxy change. Take the paired backup and complete an isolated restore. Keep an independently recoverable copy off-host.
2. Schedule a **separately approved** bench session, disconnect coil power, and confirm the registered device and queue. Use the original cloud profile without editing it. Keep the previous working USB image. Build a private bootstrap into a new protected directory using the reviewed checkout:

   ```sh
   umask 077
   python3 scripts/ota-build.py --dashboard --build 1 --usb-profile "$PROFILE" --output "$NEW_PRIVATE_DIR"
   ```

   Use the [OTA-specific trial metadata and readback procedure](ota-usb-enrollment.md) with this directory. The generic Arduino upload installs different metadata. Confirm registration, healthy heartbeat, completed bootstrap validation, unchanged journal and `ota-dashboard-1-…` with a 5000 ms device maximum.
3. For each update use the 30-day **locker-esp32-dashboard** artifact from a successful protected-main push. Verify the checksum and provenance, publish its application to this device, then open the maintenance window. Check inactive output, zero effective API pulse ceilings and no unresolved commands. Approve the device-specific release using the authenticated API as above. The board retains its dashboard capability while the server suspends unlocking for maintenance.
4. Observe verification, reboot, healthy heartbeat and the terminal UPDATED result naming the expected dashboard version. Verify both reed states, original device identity and journal continuity. Close the window and verify OTA off, administrator 5000, customer zero. Inspect dashboard eligibility without submitting a pulse. If the trial fails, confirm the previous version and terminal rollback report; if network or boot recovery fails, keep the coil disconnected and recover via the previous USB image without erasing NVS. A bench rehearsal with lost power/network and a failed trial on a spare board is still required.

**Off-host recovery:** The local backup or a second directory on the VPS does not survive host loss. Use a separately administered encrypted backup repository with pinned trust, independent recovery keys and an owner-approved retention policy. For example, with a provisioned restic repository, run `restic backup "$bundle"` and record its snapshot ID. From an isolated recovery host with independent key custody, run `restic check --read-data` and `restic restore "$SNAPSHOT" --target "$EMPTY_RECOVERY_DIR"`. Locate the restored bundle and run the documented paired restore-check against a disposable deployment with matching images. Confirm migration and representative record counts, every release blob hash, and API/migrator permissions. Record the snapshot, test date and custody of the recovery key outside the VPS. Destination, retention and successful external recovery require operator verification.

### Protected-main publication

CI downloads the two public firmware artifacts by ID from the same successful workflow run. The publisher checks SHA-256 and the revision-specific filenames and includes the two packages in the migrator. After staging approval and healthy API/web verification, the root controller runs the digest-pinned migrator as its unprivileged user. It verifies the public image descriptor, marker, source revision, family, size and hash before registering newer builds for enabled devices with a recognized installed family. This registers releases only. Installation needs a separate maintenance window and a device-bound approval. Devices enrolled later are picked up on the next publication or an authorized same-release retry.

Install the reviewed controller before approving the first deployment. Retain the existing writable migrator/read-only API volume mounts and paired database/blob backups. A publication error fails the CI handoff while the healthy application remains running. Inspect disk space, volume ownership and build conflicts; retry the identical immutable references after correction. Repeating publication reuses matching blobs and records. Never replace a conflicting build or restore an older database over live command history.

Trust rests on protected main, GitHub Actions, digest-pinned release images, TLS device authentication and SHA-256. The device checks the digest supplied by its authenticated API. These controls do not establish an independent firmware signature or eFuse secure-boot chain.

### Lockers → Manage

After approval of migration `20261202000000_ota_window`, install the matching root-owned controller and release. On the staging host install the two reviewed units from `infra/staging/systemd/` in `/etc/systemd/system/`, run `sudo systemctl daemon-reload` and `sudo systemctl enable --now lockerreserve-ota-window.timer`. Set `OTA_WINDOW_CONTROL=true` in the external staging compose.env and recreate the API using the journaled image during an approved window. Keep OTA initially closed, customer ceiling zero and existing WSS/SSE settings. The dashboard API can queue only open or close for the deployed revision. The timer invokes a fixed local operation under the deployment lock. Neither the browser nor the API gets an SSH key, a Docker socket or a shell.

Open requires fresh inactive devices and no unresolved operations. Window transitions block command issuance and firmware approval at the database boundary. Verify the open state after the API reconnects, select one compatible release, enter an audit reason and explicitly approve installation. During maintenance both effective pulse ceilings are zero. VERIFYING is a device report; only its terminal UPDATED confirms the installation. A delivered update without a terminal result needs reconciliation, including after a timeout. Close only after safe completion. The transport label uses the single staging API instance's authenticated socket registry; multi-replica rollout requires shared presence.

For recovery disable the timer and reconcile the release journal, ota-window.json, effective API ceilings, live device state and outstanding updates under the existing operator procedure. A worker crash leaves APPLYING locked; never release it solely because time elapsed. After confirming the actual safe state, a database administrator may mark that specific request FAILED with finishedAt and retain the audit record. Restore the reviewed prior image if needed. To retire the dashboard controls, close the window safely, set OTA_WINDOW_CONTROL=false, recreate the API and disable the timer. Retain the additive audit table.

### PR 36 upgrade from build 94

Keep the existing restricted SSH key, forced command, manual root-owned controller checkout, staging approval and backup procedure described in [the staging CD runbook](../staging-cd.md). The deployment controller and Compose configuration match build 94. Synchronize the reviewed controller checkout manually to the final approved main SHA before the rollout. Restore the paired database and firmware-volume backup to isolated destinations first. Approve exactly these migration names, in order, in the existing root-owned migration approval file for that SHA:

```text
20261205000000_firmware_hint
20261205010000_output_observation
20261205020000_firmware_input_digest
```

They add post-commit device notifications, an independent output observation timestamp and a nullable firmware input fingerprint. Old rows and old device clients remain supported. Publication after an authorized deployment can make a firmware release available while maintenance is closed. The WSS hint only prompts an authenticated HTTPS manifest poll. Publication, notification and reconnect do not authorize installation.

After an authorized deployment, verify service health and the registered build 94 heartbeat. In **Lockers → Manage → Firmware**, enter an audit reason and request **Open maintenance mode**. Wait for the controller acknowledgement and both effective pulse ceilings to reach zero. Select the eligible release and **Approve installation**. Monitor the actual device result and validated version. After success, enter a reason, choose **Close maintenance mode** and verify closure. Keep the first hardware check supervised with solenoid power disconnected. In case of an uncertain result, inspect the device journal and follow the supervised recovery procedure before closing the window.

The postponed per-locker automatic and UTC-scheduled policies, database maintenance leases and privileged automatic controller synchronization are preserved at `archive/pr36-automatic-ota-controller-sync` (commit `1da588f1d461d28f089c54e8c75acca2ba150afd`). That archive includes the design, isolated tests and operator notes. Its four additional migrations and root bootstrap are outside this rollout.
