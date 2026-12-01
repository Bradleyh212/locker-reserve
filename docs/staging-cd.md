# Staging continuous deployment

## What runs

Pull requests run the existing API, web, firmware and tooling checks plus deployment tests and verification builds. A PR job has no publication or deployment credentials. After all five checks pass on main, the publish job builds the API runner, Next.js standalone runner and Prisma migrator for Linux AMD64 from a Git archive of that commit. Each build uses the current Dockerfiles, public browser settings and tracked source. A scratch build checks that mock private files cannot enter the build context. No build secret mounts, private config, SSH forwarding or workflow artifacts are needed.

GHCR package names are `ghcr.io/bradleyh212/locker-reserve-{api,web,migrate}`. Tags are `sha-<full commit>`. Deployment uses the three manifest digests returned by the pushes. CI pulls each digest and compares its image ID with the image it tested. The VPS verifies package, digest, source/revision/service labels, platform and public-key fingerprint. Trust comes from the protected publisher, restricted SSH identity and exact digest handoff. Restrict package write access accordingly.

## GitHub preparation (repository administrator)

1. Protect main with PR review and required API, web, firmware, dev-tooling and staging-verification checks. Prevent direct pushes and review changes to workflows, Dockerfiles, staging scripts and migrations.
2. In Settings → Environments, configure **staging**, restrict deployments to the main branch only, select the designated reviewer for the first deployment and disable bypass where available. Verify the rules before enabling either switch. If the repository plan cannot enforce the required rules, leave both switches off.
3. In repository Actions variables configure `STAGING_STRIPE_PUBLISHABLE_KEY` to the existing staging **test publishable** key. It is embedded in the browser bundle and must match the server configuration. Leave `STAGING_MANUAL_ENABLED` and `STAGING_AUTO_ENABLED` absent or false initially.
4. In the staging environment set variable `STAGING_SSH_HOST` to the existing SSH destination. Add secrets `STAGING_SSH_KEY` (dedicated forced-command private key) and `STAGING_KNOWN_HOSTS` (the corresponding verified host entry). Compare the server fingerprint through a trusted independent channel. Avoid using an administrator's personal key or trusting a fresh network scan alone.
5. Allow this repository's Actions token to publish the three GHCR packages. For existing packages, grant this repository Actions write access. Give the VPS read-only access to private packages. Keep registry passwords, database credentials, device tokens and Stripe secret keys off the runner. The publisher uses its short-lived Actions token.

### Troubleshooting SSH credentials

The CI caller passes only the two named SSH secrets. The called deploy job selects the staging environment, where GitHub releases the environment values after approval. Keep both values under Settings → Environments → staging → Environment secrets. The publisher does not reference them. See [GitHub's reusable workflow secret rules](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows).

For missing-value errors, check the exact secret names above and the environment on the deploy job. For a key-format error, check that the existing dedicated key was stored as the original multiline private key usable by a noninteractive SSH client. For a host-pin error, check that the independently verified known_hosts entry matches the SSH host variable. GitHub displays secret names and update times only. Never paste a private key into logs or a support ticket.

After review and merge, confirm automatic deployment is disabled. For an approved manual retry, start a **new CI workflow dispatch** from the updated main branch with deploy_staging selected and the manual switch enabled. Review the new SHA at the staging approval gate. Re-running a failed attempt uses its original workflow revision. Return the manual switch to false when the run ends.

## Server preparation (Phase B, after approval)

Keep the existing live checkout, volumes, proxy and private configuration in place. Install the reviewed controller in a **separate root-owned checkout**, including its .git directory. The SSH account must have no write access to that checkout or its parent. A writable controller executed with sudo would grant root privileges.

- Install Git, Ubuntu Python 3.12, curl, coreutils and Docker Engine with Compose v2 supporting `up --wait`, JSON config and `--pull never`. Provision root with read-only Git access to the canonical repository using the existing trust process. For SSH origins pin GitHub's host key. As root, clone the repository into `/opt/lockerreserve-cd`, fetch main and check out the reviewed merged SHA detached. Confirm `git remote get-url origin` identifies Bradleyh212/locker-reserve. Future changes under infra/staging or scripts/staging require installing the corresponding reviewed controller before deployment.
- Create `/var/lib/lockerreserve-cd` root-owned mode 0700. Keep `/etc/locker-staging/compose.env` and its existing private files. Validate the existing project's name is locker-staging, db/redis/caddy/api/web are healthy, and both running app images have the same full revision tag or OCI revision label.
- Authenticate root's Docker client to GHCR with a package-reader account and `docker login ghcr.io --username <reader> --password-stdin` using a protected secret source. Ensure adequate separate space for images and backups. Restrict and monitor backup storage and arrange off-host encrypted copies under your retention policy. The controller never prunes images or backups.
- Add a **dedicated** public key entry to ubuntu's authorized_keys with this exact forced command prefix, before the key type and public key. Keep the administrator's existing keys separate.

```text
restrict,command="/usr/bin/sudo -n /opt/lockerreserve-cd/scripts/staging/cd.py"
```

Install the controller executable mode 0755. Using visudo, preserve only the requested SSH command for this invocation and allow the exact no-argument entry point. Ubuntu's existing administrator permissions do not make an unrestricted private key suitable for CI.

```sudoers
Defaults!/opt/lockerreserve-cd/scripts/staging/cd.py env_keep += "SSH_ORIGINAL_COMMAND"
ubuntu ALL=(root) NOPASSWD: /opt/lockerreserve-cd/scripts/staging/cd.py ""
```

Confirm the dedicated key rejects interactive shells, rollback, extra arguments and arbitrary refs. A valid handoff can request only a full SHA and three digests. Do not issue a valid deploy request for a connectivity test. Pin the existing SSH host key without changing the dashboard allowlist.

## First rollout and automatic operation

After approval and merge, confirm the main build published all three packages. Set only repository variable `STAGING_MANUAL_ENABLED=true`. Run the **CI** workflow manually on main, select **deploy_staging**, review the SHA and approve the staging environment job. A stale SHA is rejected again before migration. The publisher and receiver serialize changes, with a second exclusive lock on the VPS. New pushes can supersede queued older releases.

The receiver checks staging configuration, both zero pulse ceilings, private networks, free disk and current service health. It verifies the migration history against the release SQL, saves and checksums a private PostgreSQL custom dump, and decodes the complete archive. It journals the current pair of application image IDs and SHA before migration. Only the one-shot migrator and the API/web containers are started. The proxy, database and Redis continue using their existing containers and volumes.

Pending migrations require an operator review that the old applications can run against the new schema. Place their exact directory names, one per line in order, in the root-owned file `/etc/locker-staging/cd-migrations/<full SHA>`. Never approve incompatible SQL through this mechanism. Schedule separate database maintenance with a tested recovery plan. Archive decoding is an integrity check. Exercise the documented restore drill against an isolated database before the first rollout.

On success, check Actions' summary and the root-only journal. Check API/web IDs against the digests and examine healthy service status. The receiver tests the API and web upstreams from Caddy's network, then uses TLS against the two local virtual hosts. An allowlist 403 is accepted only alongside successful private upstream checks. No real payment, device command or unlock is used.

After the first rollout and recovery review, the owner may enable `STAGING_AUTO_ENABLED=true` and disable the manual switch. If subsequent runs should proceed without a human click, deliberately change the environment's reviewer rule after the first deployment while retaining its main-only branch restriction and protected-main reviews. To suspend future deployment, set **both** switches false. A run already handed to the VPS may still finish. Check the journal before intervening.

## Supervised firmware maintenance

For a deployed OTA-capable backend use the [operator sequence for the API window, proxy, paired backup and isolated restore](embedded/supervised-ota.md#prepare-the-server-during-a-separately-approved-maintenance-window). The root-only maintenance entry point uses the deployment lock and a temporary override containing the healthy release’s exact image references. The receiver forces OTA off for deployments and rollbacks and refuses both during a supervised window. Close a window before reviewing a waiting release.

## Recovery and troubleshooting

As an administrator inspect only release metadata:

```sh
sudo python3 -c 'import json; r=json.load(open("/var/lib/lockerreserve-cd/release.json")); print(r["phase"], r.get("active_sha","verify running containers"), r["sha"], r["previous_sha"])'
sudo docker ps --filter label=com.docker.compose.project=locker-staging --format '{{.Names}} {{.Image}} {{.Status}}'
```

On a failed application switch the receiver attempts to restore both saved images, checks their immutable IDs and health, and marks the workflow failed even if recovery succeeded. For a manual application rollback after a healthy deployment, disable both switches, verify the journal corresponds to the intended deployment, and run:

```sh
sudo /opt/lockerreserve-cd/scripts/staging/cd.py rollback
```

Rollback changes the API and web only. It retains the schema, payments, command journal, Caddy certificates and all volumes. A migration failure leaves the journal at **migrating** and blocks new releases. A failed rollback leaves **switching**. Investigate privately using the saved SHA, image IDs, backup path and Prisma ledger. Reconcile failed SQL and verify the running pair before repairing the journal under change approval. Never discard the journal to make CI green. A database restore can lose writes since backup and requires explicit operator approval.

If publication fails, check package write access and the public test-key variable. For transfer failures check the pinned SSH hostname, forced command, file permissions and read-only registry login. For a rejected release check main HEAD, controller version, image labels, disk, migration approval, proxy health and pulse ceilings. Avoid logging expanded Compose configuration or unfiltered container environments.

## Validation and dependencies

Run `python3 scripts/staging/test-cd.py` for failure injection. Run `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_ci_fixture sh scripts/staging/release-images.sh verify` for local image checks. The disposable integration suite is `python3 scripts/staging/test-local.py --build`; it requires free loopback ports 58080 and 58443 and refuses to use an existing fixture project.

At the November 24, 2026 Phase A check on 40adef1, npm audit --omit=dev reported four high API findings and zero web findings. PR #17 updated dependencies after the earlier dependency review. Remediation remains separate from CD. See [the dependency review](security/dependency-review-20261119.md) and [the staging operations guide](linux-staging.md).

## Administrator unlock test

The normal staging API accepts an identified administrator's explicit pulse request up to 5000 ms. Customer access stays disabled. The Devices form uses seconds (0.200 means 200 ms) and caps the input at the smaller of the server and reported device ceilings. A fresh CLOSED heartbeat, enabled device/locker, inactive output, cooldown and clear command history are still required. An accepted request is queued for up to ten seconds. Device authentication, the delivery recheck and the firmware journal remain in effect.

**Deployment approval.** Review and merge the change through the usual PR process. Hold the GitHub staging environment approval. For the final merged SHA, install the reviewed root-owned controller checkout as described above. If upgrading from the pre-OTA release, complete the volume preparation, backup checks and exact-SHA approval for the pending additive migration in the [OTA rollout procedure](embedded/supervised-ota.md). Keep OTA closed. Verify the existing queue is clear and avoid approving an older waiting deployment. Approve only the successful main run for the intended SHA.

After release, confirm the healthy journal and check the API settings without printing its other environment values:

```sh
sudo docker exec locker-staging-api-1 node -e 'const e=require("./scripts/runtime-config.cjs").configuration(process.env);console.log(e.DEVICE_MAX_PULSE_MS,e.CUSTOMER_UNLOCK_PULSE_MS,e.OTA_ENABLED)'
```

Expect `5000 0 false`. Check Devices read-only for a fresh heartbeat and the board's reported capability. A board reporting disabled/0 remains ineligible. The standard cloud and OTA artifacts deliberately report disabled. A separate, USB-installed **non-OTA staging test profile** must use the existing staging HTTPS identity, CA and persistent command-journal namespace, explicitly enable actuation, and advertise the independently qualified device ceiling. A local-IP bench image does not target the VPS. Never overwrite the device capability in the database. No migration or deployment automatically sends a pulse.

Before a powered trial, validate the gate waveform with 12 V disconnected, qualify the coil on-time/off-time, voltage/current, MOSFET and thermal limits, and supervise the hardware disconnect. Enter the qualified duration explicitly, beginning with 0.200 seconds. Keep power disconnected during configuration and for any uncertain outcome. To end the test disable the board and use the approved CD rollback or reviewed zero-limit release for the server. A queued/delivered command cannot be recalled by changing the server limit. An OTA maintenance window suppresses both ceilings while open. Closing it restores the normal administrator test policy.

### Administrator unlock cooldown

The staging API defaults to 5000 ms of rest after it receives the previous
command result. When a completion timestamp is absent it uses the issue time.
An unresolved command still blocks another request. The dashboard uses the
deadline returned by the API and rechecks eligibility when the timer expires.
The 5000 ms administrator pulse ceiling is separate. Customer unlocking stays disabled.

To select the longer interval, set `ADMIN_UNLOCK_COOLDOWN_MS=30000` in the
staging Compose environment. The supported values are 5000 and 30000. For
this release install the reviewed controller revision and deploy the updated
API through the normal approval process. An already running API retains its
current setting until recreated. No database migration or firmware update is required.

## Persistent staging WSS and SSE

Use this procedure once for the approved rollout of the two real-time migrations and images. Keep both flags false until the initial deployment is healthy. Confirm the existing HTTPS device heartbeat and the polling dashboard before changing transport. Complete the [device pilot checks](embedded/realtime-device.md) and [dashboard checks](admin-live-updates.md) during the supervised window.

1. With the controller at the reviewed active release and the OTA window closed, apply the WSS route once from the known OTA proxy baseline. If already applied, verify the live read-only mount and the retained candidate instead of applying twice.

   ```sh
   sudo python3 /opt/lockerreserve-cd/scripts/staging/maintenance.py proxy-wss-apply
   sudo cmp /opt/lockerreserve-cd/infra/staging/Caddyfile /var/lib/lockerreserve-cd/wss-proxy-reviewed.Caddyfile
   ```

2. Use `sudoedit /etc/locker-staging/compose.env`. Set each of these entries exactly once, preserving other settings and file permissions. The two true values are the normal staging policy after a successful pilot.

   ```dotenv
   DEVICE_WSS_ENABLED=true
   ADMIN_SSE_ENABLED=true
   STAGING_CADDYFILE=/var/lib/lockerreserve-cd/wss-proxy-reviewed.Caddyfile
   ```

3. Apply the saved flags to the current journaled API image. This briefly reconnects clients and verifies both effective flags, the image, OTA off, customer unlocking off, and the administrator ceiling. A same-image CI rerun can skip recreation, so use this operation for edits to the flags.

   ```sh
   sudo python3 /opt/lockerreserve-cd/scripts/staging/maintenance.py realtime-apply
   ```

4. Verify an authenticated pilot device reconnects and reports a reed change, an HTTPS-only device continues heartbeating, and two authenticated dashboard tabs update and recover after disconnect. Keep both flags true after validation. On later releases no activation step is required. CD and rollback read the same external file and change only image references. Ordinary deployments replace only API/web. An explicit Caddy recreation uses the retained read-only file. Docker's `unless-stopped` policy restarts running services with their saved configuration when Docker starts after reboot. Keep Docker enabled at boot and retain the private environment file and reviewed proxy files in host recovery backups.

**Emergency fallback.** Set either flag to `false` in the same file and repeat `realtime-apply`. A disabled WSS endpoint returns capable firmware to HTTPS command polling and heartbeats. Disabling SSE returns the dashboard to polling. The flags are independent. Check health and the polling path after applying. Re-enable by restoring only that flag and applying again. If application fails, restore the prior saved values and repeat the operation. Release and rollback references stay intact.

A transport-only fallback can leave the reviewed Caddy route installed. If proxy recovery itself is necessary, set `STAGING_CADDYFILE=/var/lib/lockerreserve-cd/wss-proxy-before.Caddyfile` and run `sudo python3 /opt/lockerreserve-cd/scripts/staging/maintenance.py proxy-wss-recover` during maintenance. Future proxy policy changes require reviewing and switching the pinned file, even when the repository Caddyfile changes.

The optional [admin live update runbook](admin-live-updates.md) covers the second migration, SSE verification and rollback.
