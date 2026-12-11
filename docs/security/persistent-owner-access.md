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

- Before considering merge, get green hosted CI and run `sh scripts/test-pr38-mac.sh` on the Mac with local Docker running. Complete fresh and incremental 20-migration, backup/restore, browser, staged route and device verification. Review full and production-only dependency audits before exposing the mobile routes.
- For a separately approved rollout, follow the [protected-main manual deployment](../staging-cd.md#first-rollout-and-automatic-operation). Install the reviewed controller revision, verify the backup, and approve pending migrations `20261213000000_owner_access` then `20261214000000_owner_device_sessions` in the migration ledger. Confirm a fresh deployment has no enrolled owner. Set `CUSTOMER_UNLOCK_COOLDOWN_MS=5000` in `/etc/locker-staging/compose.env` to make the intended release value explicit. Keep `CUSTOMER_UNLOCK_PULSE_MS` at the standard zero; the L-001 owner grant supplies its own five-second pulse. Check signed webhook and ESP32 WSS along with the existing admin route.
- Review the proxy change separately. Copy the active, approved Caddy file to a new root-managed path and append `infra/staging/Caddyfile.mobile-routes`. Pin the combined file via `STAGING_CADDYFILE` in `/etc/locker-staging/compose.env`. Validate the combined file in Caddy before recreating the Caddy service in the approved window. Bring up DNS and trusted TLS for the dedicated hostname under the verified ingress policy. Check the private admin deny paths and device route after switching. Keep owner access disabled while checking routing and installing the signed Release app. Close the temporary customer pilot and any supervised OTA window or pending work before enabling owner access.
- To contain an issue, use `disable` for the owner policy, `revoke-all` for sessions, or `disable-account` if the primary credential may be compromised. With the physical supply disconnected, inspect outstanding commands. If needed, restore the prior reviewed Caddyfile and remove the dedicated host mapping. Use the protected CD controller rollback for the API/web pair. The additive migration and legacy wake notification are compatible with rollback and retain payments, receipt proofs and command history. Restore a database backup only through the existing approved recovery procedure.

For the approved Caddy switch, save the previous `STAGING_CADDYFILE` path. From the root-managed checkout with `RELEASE_ID` and `STAGING_ENV_FILE` set as below, validate the candidate from its pinned path before switching the running service.

```sh
sh scripts/staging/compose.sh run --rm --no-deps caddy \
  caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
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

The npm advisory registry was unreachable from this environment. These findings combine the current lockfiles with the prior audits and the linked published ranges. Fresh full and production-only audit counts remain a release check. No lockfiles were changed.

| Surface | Review |
| --- | --- |
| API | The prior full audit reported 26 entries, including one critical tooling entry and four production high entries inherited from Prisma configuration dependencies. The locked Prisma 6.19.3 chain still includes deepmerge-ts 7.1.5 and Effect 3.21.0. No request path into the reviewed vulnerable Prisma configuration functions was identified. The lock includes body-parser 2.4.0, proxy-addr 2.0.8 and multer 2.5.0, which are the earlier review's patch targets. Re-audit the rebuilt runner and test compatible updates independently. [API audit](api-dependency-audit-20261210.md) · [Exposure review](dependency-review-20261119.md) |
| Web | The lock has Next.js 16.4.6, React/React DOM 19.2.3, and PostCSS 8.5.23. The reviewed Next SVG optimizer and PostCSS file disclosure advisories list patch versions 16.4.1 and 8.5.18. Check the actual standalone RSC and transitive runtime graph against current advisories. React's RSC advisories track specific renderer packages and Next's bundled implementation. The DOM package version alone cannot establish exposure. [Next advisories](https://github.com/vercel/next.js/security/advisories) · [Next SVG advisory](https://github.com/advisories/GHSA-2464-fhr4-w9xw) · [PostCSS advisory](https://github.com/advisories/GHSA-r28c-9q8g-f849) · [React RSC advisory](https://react.dev/blog/2025/12/11/denial-of-service-and-source-code-exposure-in-react-server-components) |
| Mobile | The prior audit reported seven moderate entries, zero critical. The locked Expo and SVG dependency paths persist. Upgrade within supported Expo releases after verifying native Stripe, SDK compatibility and asset/selector call sites. [Mobile audit](mobile-dependency-audit-20261210.md) |
