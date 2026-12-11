# Owner access, public routes and deployment

## Authorization and data

- Enrollment creates one operator-managed identity with an independently generated 32-byte credential. PostgreSQL stores only SHA-256 token hashes. The API issues opaque access tokens valid for 15 minutes. Enrollment persists until logout, revocation, account disable, or credential rotation. The app stores renewal credentials in device-only Keychain and records the successor before renewal. If the response is lost, the phone can recover using the already-current successor. An obsolete token alone cannot renew. On launch and foreground the app verifies the saved session and retries pending logout without restoring access.
- The migration starts with an empty owner inventory. An operator enables the policy explicitly after enrollment and hardware checks. The immutable prototype locker ID governs scope. The existing reservation receipt remains the independent ownership proof for holds, payment and command history. The owner session grants access to private prototype inventory and is checked alongside the receipt for physical use.
- Command creation and delivery check the enabled policy version and valid session under database locks. Disabling or re-enabling increments that version, so old queued commands cannot become eligible again. A delivered response already in flight may finish subject to device replay, deadline and cutoff protections.
- Fresh telemetry, paid active reservation, exact five-second pulse, cooldown, unresolved history, device arming, and OTA checks still apply. The normal administrator and temporary pilot policies remain separate. Merely enabling the dashboard OTA controls still permits owner access while the maintenance window is closed and no transition or update is pending. Resetting owner access preserves the receipt, payment and command history.

## Remote network plan

1. Review the active Caddyfile, actual DNS and Cloudflare Access/tunnel policies, and the VPS firewall for the proposed dedicated customer hostname `mobile.lockerreserve.com`. The repository verifies the Caddy and app-side configuration. Live DNS, Cloudflare policy and runtime peer identity need operator confirmation.
2. Prefer the existing trusted HTTPS ingress with the dedicated host in [the proposed Caddy block](../../infra/staging/Caddyfile.mobile-routes). If direct DNS-only origin access is already allowed, it gives Caddy the real socket IP. A Cloudflare-proxied or tunneled deployment needs authenticated origin pulls or a trusted private tunnel, exact proxy peers, and verified client-IP forwarding limited to that ingress. Confirm per-client limits from Wi-Fi and cellular before exposing the host. Keep dashboard IP/Access rules and other origin restrictions in force. [Caddy proxy trust](https://caddyserver.com/docs/caddyfile/options) · [Cloudflare origin authentication](https://developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/)
3. The candidate block only proxies explicit method/path pairs for discovery, holds, payment intent, receipt recovery, customer access and owner sessions. It returns 404 for private routes. The existing administrator web/API, ESP32 WSS/HTTPS and signed Stripe webhook hosts keep their routing. PostgreSQL and Redis remain private. API trust remains pinned to the Caddy peer, forwarding headers are replaced, and access logs redact Authorization credentials, request URIs and Stripe signatures. Credential gates and Redis rate limits remain at the API.
4. Assemble the reviewed Caddy configuration outside the active file, confirm Authorization redaction, validate it and test it in the disposable stack. From an unallowlisted client, test both denied management endpoints and valid mobile paths. Confirm device reconnect, signed webhook verification and direct-origin restrictions in the operator-approved rollout. The default Caddyfile does not load the optional host.

## Deployment and rollback

- Before considering merge, get green hosted CI and run the [selective Mac verification](../testing/persistent-owner-access.md#selective-re-verification) with local Docker running. Complete fresh and incremental 20-migration, backup/restore, browser, staged route and device verification. Review full and production-only dependency audits before exposing the mobile routes.
- For a separately approved rollout, follow the [protected-main manual deployment](../staging-cd.md#first-rollout-and-automatic-operation). Install the reviewed controller revision, verify the backup, and approve pending migrations `20261213000000_owner_access` then `20261214000000_owner_device_sessions` in the migration ledger. Confirm a fresh deployment has no enrolled owner. Set `CUSTOMER_UNLOCK_COOLDOWN_MS=5000` in `/etc/locker-staging/compose.env` to make the intended release value explicit. Keep `CUSTOMER_UNLOCK_PULSE_MS` at the standard zero; the L-001 owner grant supplies its own five-second pulse. Check signed webhook and ESP32 WSS along with the existing admin route.
- Review the proxy change separately. Copy the active, approved Caddy file to a new root-managed path and append `infra/staging/Caddyfile.mobile-routes`. Pin the combined file via `STAGING_CADDYFILE` in `/etc/locker-staging/compose.env`. Validate the combined file in Caddy before recreating the Caddy service in the approved window. Bring up DNS and trusted TLS for the dedicated hostname under the verified ingress policy. Check the private admin deny paths and device route after switching. Keep owner access disabled while checking routing and installing the signed Release app. Close the temporary customer pilot and any supervised OTA window or pending work before enabling owner access.
- To contain an issue, use `disable` for the owner policy, `revoke-all` for sessions, or `disable-account` if the primary credential may be compromised. With the physical supply disconnected, inspect outstanding commands. If needed, restore the prior reviewed Caddyfile and remove the dedicated host mapping. Use the protected CD controller rollback for the API/web pair. The additive migration and legacy wake notification are compatible with rollback and retain payments, receipt proofs and command history. Restore a database backup only through the existing approved recovery procedure.

For the approved Caddy switch, save the previous `STAGING_CADDYFILE` path. From the root-managed checkout with `RELEASE_ID` and `STAGING_ENV_FILE` set as below, set `candidate_caddyfile` to the new absolute file path. Validate that file through the running container before switching the service.

```sh
sh scripts/staging/compose.sh exec -T caddy \
  caddy validate --config - --adapter caddyfile < "$candidate_caddyfile"
sh scripts/staging/compose.sh up -d --no-deps --force-recreate --wait caddy
```

### One-time owner enrollment and activation

After the approved API, migration and HTTPS rollout, generate an independent hardware-owner credential in a private Mac terminal and save it in your password manager. This example prints only the newly generated credential for you.

```sh
node -e 'console.log(require("node:crypto").randomBytes(32).toString("base64url"))'
```

In the approved operator shell on the VPS, use the checkout corresponding to the running release. The enrollment prompt is hidden. Only the credential digest reaches the container.

```sh
cd /opt/lockerreserve-cd
export RELEASE_ID="$(git rev-parse HEAD)"
export STAGING_ENV_FILE=/etc/locker-staging/compose.env
ownerctl() {
  sh scripts/staging/compose.sh exec -T api \
    node scripts/runtime-config.cjs node scripts/owner-access.cjs "$@"
}
ownerctl status
python3 -c 'import getpass, hashlib; print(hashlib.sha256(getpass.getpass("Owner credential: ").encode()).hexdigest())' | ownerctl enroll
ownerctl status
```

On the signed iPhone Release build, open **Settings → Owner access** and sign in with the same credential. Confirm the device can restore the session after relaunch. After the [physical qualification steps](../testing/persistent-owner-access.md#physical-acceptance-checklist) and explicit activation approval, run:

```sh
ownerctl enable
ownerctl status
```

Confirm L-001 in both Map and List, complete or recover the paid reservation, and run the approved physical acceptance steps. The owner policy and Keychain enrollment now persist through normal API restarts and deployments. Everyday use requires the app, an eligible paid reservation and the existing safety conditions. The short-lived app access token renews automatically over HTTPS.

| Action | Command |
| --- | --- |
| Inspect owner policy | `ownerctl status` |
| Emergency stop for future owner commands | `ownerctl disable` |
| Revoke all enrolled devices immediately | `ownerctl revoke-all` |
| Disable owner login and revoke enrolled devices | `ownerctl disable-account` |
| Replace a credential | Generate a fresh credential and repeat the digest command with `ownerctl rotate` in place of `ownerctl enroll`, then re-enable separately. |

Revocation stops future authorized delivery. A pulse already accepted by the hardware remains subject to the existing firmware cutoff. `revoke-all` leaves the policy configured and allows a new sign-in with the enrollment credential. Rotate or disable the account if that credential may be compromised.

## Dependency review

| Mac audit log at `7c24b6e` | Result |
| --- | --- |
| `api-audit.log` | 26 entries, with 20 moderate, 5 high and 1 critical |
| `api-audit-production.log` | 4 high entries |
| `mobile-audit.log` and `mobile-audit-production.log` | 7 moderate entries each |
| `web-audit.log` | 1 critical and 1 low entry |
| `web-audit-production.log` | 0 entries. Carried forward because the production dependency graph is identical. |

Counts include packages that inherit advisory status through their dependency graph. The patched lockfiles passed cached `npm ci --offline --ignore-scripts`. Fresh audit counts require registry access.

### Compatible changes applied

| Affected package | Change and exposure |
| --- | --- |
| `cross-spawn` 7.0.6 in API and web | 7.1.2 within the consuming tools' 7.x ranges. The logged critical and high advisories concern Windows process launches. Both copies are development-only. [Windows command dispatch advisory](https://github.com/advisories/GHSA-w3gc-668g-rf8f) |
| `brace-expansion` 1.1.14 in API | 1.1.22 for the minimatch 3.x toolchain. This covers the reported recursion and resource-exhaustion advisories in the 1.x line. [Advisory](https://github.com/advisories/GHSA-q2hr-2g5m-vwhr) |
| TypeScript ESLint's `minimatch` 11.0.9 in API and web | 11.0.12 within the existing range. This patches the recorded affected copy in the toolchain. Separate 9.x and 10.x copies remain. [Advisory](https://github.com/advisories/GHSA-3924-r96c-gp9w) |
| `terser` 5.46.1 in API | 5.51.4 within the tooling dependency's 5.x range. The advisory concerns input source map content and the package is development-only. [Advisory](https://github.com/advisories/GHSA-6jpm-p5cq-9q44) |

### Residual findings and release implications

- **API production.** Prisma 6.19.3 pulls in `@prisma/config`, `deepmerge-ts` 7.1.5 and `effect` 3.21.0. The four high entries include two inherited findings. The deployment image includes Prisma tooling, but the reviewed call sites place the affected operations in configuration tooling. No reviewed locker HTTP, payment or device request path supplies recursive objects to the merger or templates to the affected Effect compiler. Fixed versions are deepmerge-ts 8.0.0 or later and Effect 3.22.1 or later. The audit's Prisma 7.10.1 suggestion changes major versions, and its config package metadata still lists an affected Effect version. A verified upstream resolution or scoped compatibility test is needed. Keep the highs visible for the release decision. [deepmerge-ts](https://github.com/advisories/GHSA-ggr8-5vv4-36mx) · [Effect](https://github.com/advisories/GHSA-7589-6fvf-x4pw)
- **API tooling.** The remaining glob and minimatch 9.x/10.x entries flow through Nest CLI, coverage and the Jest family. Glob 13.0.7 addresses the cancellation advisory only. The recorded full fixes require glob 14.0.6 and minimatch 11.0.8 or later, outside the affected consuming ranges. These packages process developer and test patterns, with no reviewed path from external locker requests. [Glob](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g) · [Minimatch](https://github.com/advisories/GHSA-c859-jr93-m5j4)
- **Mobile.** Expo SDK 58's fingerprint tool uses minimatch 10.x during tooling and builds. The audit's Expo 52 downgrade is outside the supported configuration. The SVG findings flow through `react-native-svg`, Lucide and css-select 5.x into css-what 6.x. The compatible SVG patch release still requires css-select 5.x. The CSS parser fix requires css-what 8.1.0 and a compatible consumer. The reviewed screens use bundled SVG components, with no reviewed path accepting remote SVG XML or user-controlled CSS selector strings. No Expo or native package changed, preserving the verified native dependency graph. [Minimatch](https://github.com/advisories/GHSA-c859-jr93-m5j4) · [CSS selector parser](https://github.com/advisories/GHSA-2xp8-p559-r942)

The complete candidate review preserved separate owner and receipt proofs, payment confirmation, revocation at enqueue and delivery, the server-clock cooldown and hardware safety gates. The reconciliation introduced no credentials, private coordinates, generated build output or local environment files. Fresh audits and a documented disposition of the remaining findings are release checks even when the audit still exits nonzero.
