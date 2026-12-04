# Staging release verification

The root-owned receiver uses the existing deployment lock. It accepts the existing fixed SSH command (one SHA and three digests) and reads only a numeric workflow run ID and attempt from standard input. It verifies GitHub evidence independently of the SSH caller. The independently pinned publishing workflow uploads a unique immutable artifact whose name binds the run attempt and all three image digests. Missing, duplicate, expired and mismatched evidence stop the release.

Both the installed and candidate controller trees must match a digest previously approved outside the repository. The digest covers infrastructure, scripts, workflows, root files and all Git attributes. The receiver also checks mode changes, rejects symlinks and submodules, disables Git hooks, and refuses ignored or untracked files. The existing controller still rejects privileged staging script or infrastructure differences until a separately reviewed controller installation. Routine application changes synchronize automatically after the release journal records a healthy release. A rollback synchronizes the checkout to the recorded previous revision. A failed migration or ambiguous journal requires operator reconciliation. Controller switches record their intent and outcome in `controller-sync.json`.

The receiver accepts attempt 1 only. GitHub environment review history is scoped to a workflow run. For a retry, start a fresh CI workflow dispatch on current protected main with deploy_staging selected and approve its staging environment job. Re-running jobs in an existing workflow run will be rejected even if all checks pass.

### One-time installation after independent review

Rehearse this procedure in a disposable VPS first. These changes require a separate maintenance approval. Keep the original forced command until evidence collection, token renewal and rollback pass in that environment.

1. Verify the intended merged commit independently. Audit both workflow files, the publisher, privileged scripts, Git configuration and directory ownership. Require a healthy current journal and closed OTA window. Confirm the application and controller revisions, immutable rollback image IDs and database plus firmware backup restoration.
2. Install `receive.py` and `verify-release.py` outside the checkout under `/usr/local/lib/lockerreserve-bootstrap`, root-owned mode 0755 with root-only write access throughout. Install the reviewed matching controller at the approved revision under `/opt/lockerreserve-cd`. Preserve the detached checkout, volumes, state and private configuration.
3. Provision a root-only, automatically renewed GitHub App installation token at `/etc/lockerreserve-bootstrap/github-read-token` with read-only repository contents, actions, deployments and environment metadata access. Verify the real staging environment approval history is readable. Keep the token and App key out of this repository.
4. Create root-owned `/etc/lockerreserve-bootstrap/policy.json` with a `workflow_blobs` object mapping `.github/workflows/ci.yml` and `.github/workflows/staging-cd.yml` to their independently reviewed Git blob IDs, and a `control_digests` array for the reviewed current and rollback control trees. From the reviewed checkout, use `git rev-parse HEAD:.github/workflows/ci.yml` and the equivalent staging workflow path. Compute a control digest using the independently installed verifier code: `sudo /usr/bin/python3 -I -c 'import runpy,sys; print(runpy.run_path("/usr/local/lib/lockerreserve-bootstrap/receive.py")["control_digest"](sys.argv[1]))' REVIEWED_FULL_SHA`. Record the review externally. Never regenerate approval pins during deployment.
5. With `visudo`, authorize only the dedicated CI user's exact no-argument bootstrap invocation, with only `SSH_ORIGINAL_COMMAND` preserved. Replace the existing restricted key's forced command with `restrict,command="/usr/bin/sudo -n /usr/local/lib/lockerreserve-bootstrap/receive.py"`. Remove the superseded CI sudo permission after testing. Keep interactive SSH, rollback and arbitrary commands unavailable to the deployment key.
6. Rehearse refusal of incorrect or stale evidence and dirty checkouts, a successful supervised deployment, interrupted migration and rollback. The **local administrator only** rollback entry is `sudo /usr/local/lib/lockerreserve-bootstrap/receive.py rollback`. Check application health, image IDs, migrations, active SHA, controller HEAD and both journals. A stopped migration or unknown OTA outcome needs investigation. Do not clear leases, rewrite history or restore an old database over new reservations to force a release through.

## OTA rollout prerequisites

The draft implements routine installation behind two root-managed Compose settings. Keep `OTA_PILOT_ENABLED=false` and `OTA_AUTO_PAUSED=true` during review. A newly enrolled device defaults to manual. Firmware must advertise maintenance protocol 1 through a stamped diagnostic heartbeat. Build 94 does not qualify. Older devices retain supervised OTA and HTTPS polling. WSS notifications only prompt an authenticated manifest request.

For a qualified pilot, an administrator selects a device policy and supplies an audit reason. Daily schedules use UTC and reserve the authorization TTL plus a five-minute margin before the window ends. The API checks file integrity, family and build. A database trigger acquires the locker lease in the authorization transaction and rejects conflicting reservations, commands, stale status or a deployment fence. Reservation creation and activation, command insertion and delivery take the same locker lock. Authorization records the initial boot ID. A matching confirmed result, a different healthy boot, the target firmware version and fresh safe observations release the lease. Uncertain results remain blocked for reconciliation; this draft has no operator override for an ambiguous outcome. Deployment or maintenance failures leave the deployment fence closed.

Before rollout, apply the additive migrations in a disposable copy, compare record counts and restore the PostgreSQL and firmware-volume backups together. Exercise duplicate, delayed and lost output acknowledgements, WSS reconnect during pulses, queue exhaustion, scheduled and conflicting reservations, interrupted trials and controller crash recovery. On a supervised bench with 12 V disconnected, verify GPIO transitions, cutoffs, boot identity, journal continuity, WSS/HTTPS fallback and the health handshake. Use a spare board for destructive rollback validation. Powered driver qualification is separate.

### Build 94 transition and interrupted operations

Use an administrator shell on the **disposable rehearsal host first**. The operator must independently approve the full merged SHA, review the privileged diff from build 94, and arrange automatic renewal of the root-only read token before switching the restricted SSH key. Keep the original forced-command entry available for authorized restoration. The first release changes privileged files and therefore requires a one-time installation. Later application-only releases synchronize automatically.

```sh
set -eu
: "${REVIEWED_SHA:?export the independently reviewed full merged SHA}"
root=/opt/lockerreserve-cd
base=a7a45cf77aeb0a3d61b4da7690a10ab326608eb9
sudo git -C "$root" fetch origin main
test "$(sudo git -C "$root" rev-parse origin/main)" = "$REVIEWED_SHA"
test "$(sudo git -C "$root" rev-parse HEAD)" = "$base"
test -z "$(sudo git -C "$root" status --porcelain --ignored)"
sudo git -C "$root" diff "$base" "$REVIEWED_SHA" -- infra scripts .github
```

After reviewing the diff, verifying a healthy build 94 journal and restoring the paired backup into isolated destinations, install the reviewed tree under the deployment lock. Keep deployments disabled during bootstrap provisioning.

```sh
sudo flock -n /var/lib/lockerreserve-cd/deploy.lock git -C "$root" checkout --detach "$REVIEWED_SHA"
sudo install -d -o root -g root -m 0755 /usr/local/lib/lockerreserve-bootstrap
sudo install -d -o root -g root -m 0700 /etc/lockerreserve-bootstrap
sudo install -o root -g root -m 0755 "$root/infra/controller-bootstrap/receive.py" "$root/infra/controller-bootstrap/verify-release.py" /usr/local/lib/lockerreserve-bootstrap/
```

Install the independently reviewed pins, externally renewed credential, restricted key and exact sudoers entry described above. Verify the expired credential refuses deployment. Verify both current and rollback control-tree digests. Use the reviewed seven migration directory names, one per line in order, under `/etc/locker-staging/cd-migrations/$REVIEWED_SHA` only after the compatibility drill. Approve a **fresh** environment-gated workflow after the staging preflight. Leave the pilot off and automatic updates paused throughout the first supervised installation. Verify a validated boot, fresh telemetry, dashboard-controlled command compatibility on an unpowered bench and persistent journal before considering enrollment.

If controller synchronization is interrupted after a healthy or rolled-back application journal is recorded, inspect both journals and the running API and web image IDs. A local administrator may run `sudo /usr/local/lib/lockerreserve-bootstrap/receive.py reconcile`. This checks actual image health and the recorded target, then completes the interrupted checkout under the lock. The deployment fence stays closed until a subsequent verified deployment. A migrating, switching or ambiguous journal requires independent investigation of migration history, image IDs and the paired backup. Do not clear the journal to force a retry. To roll back a healthy release use `sudo /usr/local/lib/lockerreserve-bootstrap/receive.py rollback`. Preserve all new customer records. Rehearse with both pinned controller revisions and compatible application images.

### Per-locker reconciliation

Open **Lockers → Manage → Firmware → Recovery and reconciliation**, enter an audit reason and select **Reconcile maintenance**. The server locks the locker, device and exact update and compares its persisted delivery and result with a fresh, authenticated heartbeat from a validated running partition that is also selected for next boot. Trial boots and unfinished journals cannot provide this evidence. A rollback additionally requires an observed invalid or aborted alternate slot. Pausing new installations still permits evidence collection and terminal reports. A missing heartbeat, mismatched version, unresolved command or ambiguous failure keeps that locker in maintenance. Review the recorded OTA_RECONCILED event after success.

The reviewed sudoers entry for the dedicated key is:

```sudoers
Defaults!/usr/local/lib/lockerreserve-bootstrap/receive.py env_keep += "SSH_ORIGINAL_COMMAND"
ubuntu ALL=(root) NOPASSWD: /usr/local/lib/lockerreserve-bootstrap/receive.py ""
```

Use `visudo -cf` on the proposed sudoers file before installation. Test the restricted key with an invalid request, never a real deployment as a connectivity check. If rollback restores the build 94 checkout, it also restores controller code predating the routine OTA fence. Before the next forward deployment, repeat the independently reviewed bootstrap installation under the deployment lock. Keep the new credential and receiver unavailable to the restricted account for interactive use.
