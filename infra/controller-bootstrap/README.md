# Staging release verification

This read-only verifier is an independently installable component of the proposed bootstrap. It performs no checkout, executes no downloaded files and grants no SSH commands. It is disconnected from the live controller. Keep the current reviewed checkout procedure until the following work passes isolated integration tests.

The proposed trust anchor is a separately reviewed, root-owned installation outside the application checkout. Its configuration pins both workflow blobs and the GitHub repository. The verifier queries GitHub over TLS for protected main, the exact run attempt, successful prerequisite and publishing jobs, an in-progress deployment job and staging environment approval. It reads a root-managed read-only GitHub App token. It fails closed on missing evidence. Exercise it with `python3 infra/controller-bootstrap/test_release.py` using synthetic evidence. The verifier alone does not prove that a supplied image digest came from the approved job.

## Remaining deployment boundary

1. Add independently verifiable provenance tying the three supplied image digests to the approved publishing job. Bind the handoff to the release and run attempt and prevent replay. Test actual GitHub approval response shapes on a disposable repository, including retries and revoked approvals.
2. Install the reviewed verifier, policy, trust keys and workflow pins separately from the checkout. Root owns every parent and file. Changes to these files, SSH policy, Compose configuration, service definitions or scripts executed as root require separate review. Application code cannot grant itself an exception.
3. Under the existing deployment lock verify the live main HEAD again, clean checkout including untracked files, healthy journal, immutable images, migration approval, verified backup and closed global OTA window. Coordinate with per-locker maintenance using a durable database release barrier shared by all API workers. Do not rely on a point-in-time count of installations.
4. Switch only to an authorized tree, record prior and proposed controller and image revisions durably, and reconcile after failure or interruption. Retain all volumes and operator data. Test controller rollback alongside the existing application rollback in an isolated stack before writing a live installation runbook.

## OTA rollout prerequisites

Routine firmware installation is not ready. WSS carries a device-specific invalidation. HTTPS still enforces the supervised procedure. Publish and install the new API before introducing the new output protocol on devices. Existing firmware can use the current HTTPS fallback.

Implement automatic, UTC scheduled and manual policies with an opt-in pilot and emergency pause. Acquire the maintenance record and authorize installation in one transaction. Serialize reservations (including late payment confirmation), unlock issuance and delivery, OTA and deployment with the same per-locker lock. Require fresh presence, closed contact, inactive output, compatible release and no unresolved commands. Store the interlock across timeouts, restarts and connection loss. Release it only after verifying the device's resulting version and healthy safe state. Until those conditions are satisfied, leave routine installation disabled.

Before rollout, apply the additive migrations in a disposable copy, compare record counts and restore the PostgreSQL and firmware-volume backups together. Exercise duplicate, delayed and lost output acknowledgements, WSS reconnect during pulses, queue exhaustion, scheduled and conflicting reservations, interrupted trials and controller crash recovery. On a supervised bench with 12 V disconnected, verify GPIO transitions, cutoffs, boot identity, journal continuity, WSS/HTTPS fallback and the health handshake. Use a spare board for destructive rollback validation. Powered driver qualification is separate.
