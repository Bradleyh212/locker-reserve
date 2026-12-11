# Mobile integration handover

Working tree on `feature/mobile-ui-integration` after local checkpoint `77907e2`. The changes are ready for code review and CI. Approval for release depends on the integration, native and physical evidence below. The standard staging API pins customer pulse to zero. This work did not change a running service.

## Implementation

- The PR workflow adds Node 24 mobile type checking, lint and unit tests, plus the mobile browser suite on pull requests. The release job also waits for mobile. Existing protected-main and environment gates remain in force.
- The staging rehearsal exercises all 17 migrations, both incrementally and from an empty fixture database. Before applying the new migrations it seeds a paid owner and command history, including a customer recovery UUID. Assertions cover the physical ID’s L-001 backfill, a private coordinate pair on a different locker, device assignment, owner hash, payment proof, event, health and reconciliation records. The build-94 history pin still checks the original baseline.
- The app negotiates a versioned inventory envelope through Accept. An old server returns an available-only array. Its returned lockers can be selected and missing lockers stay unknown. Only a fresh owned receipt can offer Resume checkout. Map, list and picker share a single observation. Customer read models and administrative views use the backend display name with code fallback.
- My Locker renders bundled artwork immediately and can show the last verified presentation for the selected reservation while refreshing. The countdown retains the original server observation and monotonic clock. Owned status, access and saved-command recovery can proceed in parallel. The app publishes the receipt before enabling access, revalidates on an explicit unlock and rejects results from an obsolete focus or foreground session. Development timing logs contain only phase names and milliseconds.
- The supervised API overlay binds the five-second pulse to the enrolled locker UUID. Enqueue and delivery check the scope, deadline, OTA state, payment eligibility, active reservation window, device assignment and fresh telemetry. Opening or closing a pilot uses the existing local operator lock. The ten-minute ceiling bounds an interrupted session, and an already expired pilot restarts read-only. Firmware continues to enforce its own cutoff. The web and native clients share the same authority and saved-request recovery protocol.

## December 10 Mac and iPhone follow-up

The operator verified Docker API and web production builds, all 17 migrations on fresh install and upgrade, backup/restore, staging HTTPS/security, customer unlock and booking recovery integration. The iPhone showed the prototype available on the map and completed test payment. The final Mac reservation integration run passed all 112 tests, including the cooldown boundary case.

Prisma reloaded the local short-bench setting after Jest setup removed it. The fixture now pins its mode. Tests assert the precise cooldown response one millisecond before the deadline, a single stored command and acceptance at the deadline. Both deadline modes passed at the service layer.

The native development build now includes the enrolled staging UUID in live discovery when its build configuration matches. The picker, list and availability search use the same discovery policy. Normal discovery still hides verification inventory. Recheck the same future interval on iPhone after reloading the bundle, including the marker, list count and picker selection. Mobile type checking, lint and all 35 unit tests passed.

The Mac mobile browser run passed 10 of 12 tests before the drawer test corrections. The overlay test now checks the bottom placement of the Settings, Account and Sign out group and still swipes over Settings. The dismissal test verifies that selecting the university closes the drawer and preserves List mode, then reopens it to check guest Account access and Escape dismissal. The review environment denied the Expo loopback listener and the Chromium launch, so a post-fix run of all 12 cases is pending on the Mac or in PR CI.

The API dependency review reproduced 26 full-install entries and four production high entries. [API audit findings and remediation](../security/api-dependency-audit-20261210.md)

## Earlier verification

| Area | Result in this working tree |
|---|---|
| Mobile | Clean offline npm install, TypeScript, lint and 34 unit tests passed. iOS, Android and web JS export passed. |
| API | Prisma schema validation, TypeScript and Nest build passed. The socket-independent run passed 71 Jest tests. The API script suite passed 15 with one database case skipped. |
| Staging tooling | Four maintenance-window tests, ten preflight tests, eleven CD tests and eight runtime-config tests passed. The build-94 baseline digest matched. |
| Web | TypeScript passed. ESLint reported one existing navigation warning in app/lib/auth.ts. A webpack production build passed with mock font CSS. The normal Turbopack build could not bind its local worker port. |
| Firmware | Host, protocol, replay, timeout, cutoff, OTA and helper tests passed. ESP32 example and simulated-cloud builds passed. Standard and dashboard/WSS OTA builds passed size checks and SHA-256 verification. No firmware was uploaded. |
| Native iOS | Clean Expo prebuild generated the Stripe static-linkage Podfile directive. Clean pod installation was blocked by DNS for Hermes and the CocoaPods CDN. Xcode could not open the workspace in this process and reported an unavailable CoreSimulator service. A new native build and iPhone timings remain pending. |
| Database, HTTP and WSS | Docker Desktop’s socket was absent. The standard API smoke suite could not connect to PostgreSQL. The proxy HTTP and device WSS tests hit a listener permission error. Fresh installation, upgrade and payment/reservation/device integration still need a disposable run. |
| Browser | Playwright discovered 12 mobile and 57 web cases. Neither managed web server could bind its loopback port. The browser cases still need execution. |
| Development tools | Ten node helper and test-target checks passed. Five of six supervisor tests passed. The process-group cleanup check was denied permission to inspect its test process group. |

At the earlier checkpoint, physical evidence covered the iPhone reservation cards, countdown, expiry labels and grey marker fallback. The December 10 follow-up above records the subsequent payment test. Screen timings, pilot actuation and electrical cutoff still require acceptance. The mobile dependency audit recorded seven moderate findings.

## Mac verification commands

Run from the repository root with Node 24, local Docker Desktop, Homebrew's `libpq` and `coreutils`, and free loopback ports 55440, 56390, 58080, 58443, 8193 and 47890. The web build needs access to Google Fonts. Each browser suite uses its package's locked Playwright CLI to install the matching Chromium before testing.

```sh
sh scripts/test-pr38-mac.sh
```

The command runs the supervisor tests, isolated staging build, migration and backup/restore rehearsal, reservation integration, API/HTTP/WSS/SSE checks and both browser suites. The two database projects that use the same ports run sequentially. Independent suites continue after a failure. The summary and per-suite logs are saved under `.local-dev/pr38-mac.*`. A failed prerequisite marks its dependents SKIPPED with the reason. Any required failure or skip makes the command exit nonzero.

For clean native generation without overwriting existing Xcode signing work, create a disposable copy of the mobile sources. This includes current uncommitted source files and excludes ignored native builds and environment files.

```sh
(
  set -eu
  native_check=$(mktemp -d)
  git ls-files -co --exclude-standard -z -- services/mobile | rsync -a --from0 --files-from=- ./ "$native_check/"
  cd "$native_check/services/mobile"
  npm ci
  npx --no-install expo prebuild --platform ios --no-install
  grep -Fq '$StripeDisableSPM = true' ios/Podfile
  (cd ios && pod install --repo-update)
  xcodebuild -workspace ios/LockerReserve.xcworkspace -scheme LockerReserve -configuration Debug -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath "$native_check/DerivedData" CODE_SIGNING_ALLOWED=NO build
)
```

Use the existing registered development team and a test publishable key to run the iPhone acceptance. [Native setup and Stripe configuration](../../services/mobile/README.md)

## Release and supervised acceptance

1. Review the exact diff and green PR CI, including the disposable preservation assertions. Run the comprehensive security audit. Review the mobile and API dependency findings and the native test result before recommending a protected-main squash merge.
2. Following separate release authorization, use the existing approved release controller. Close pilot and OTA maintenance, verify the backup and restore rehearsal and run standard preflight. Apply map-location followed by display-name migration. Both changes are additive. Preserve migrated data if application images need rollback.
3. Roll out API and web before the mobile bundle. Check the v2 envelope and legacy available-only route, private map visibility, L-001 on the same locker ID and paid reservation recovery. Confirm effective customer pulse zero and the existing Caddy allowlist boundaries. Verify iPhone cold artwork, warm presentation, expiry and test-mode PaymentSheet, including background/resume and GET-only recovery.
4. Physical acceptance requires separate authorization, an operator and the **12 V supply disconnected** for initial measurement. Verify one bounded output pulse, independent reed reporting, persisted UUID recovery and verified disarm. Keep a powered trial separately gated. [Operator commands and acceptance criteria](../embedded/customer-unlock.md)

## Proposed STATUS.md entry

Mac verified production API/web builds, 17 migrations on install and upgrade, backup/restore, staging HTTPS/security, customer unlock and booking recovery integration. iPhone verified map availability and test payment. The final Mac reservation integration run passed 112/112, including the cooldown boundary case. Mobile type checking, lint and all 35 unit tests passed. Pending evidence includes iPhone list/picker parity, the post-fix mobile browser run, remaining native and physical acceptance, hosted CI and the comprehensive audit. The API audit tracks one critical tooling entry and four high production entries. Customer unlocking remains disabled on standard staging.

## Exact next commit

The following repository-relative files constitute the reviewed scope, including the handover itself. Inspect the diff for these paths before staging. The checkpoint commit already contains the native Stripe package and Expo plugin. No firmware sketch, local environment, generated native project or build output belongs in this commit.

```text
.github/workflows/ci.yml
docs/booking-recovery.md
docs/embedded/customer-unlock.md
docs/security/api-dependency-audit-20261210.md
docs/testing/mobile-release-review.md
scripts/staging/cd.py
scripts/staging/maintenance.py
scripts/staging/migration-check.py
scripts/staging/preflight.py
scripts/staging/test-build94-upgrade.sh
scripts/staging/test-window.py
services/api/prisma/migrations/20261210000000_locker_map_locations/migration.sql
services/api/prisma/migrations/20261211000000_locker_display_name/migration.sql
services/api/prisma/schema.prisma
services/api/scripts/runtime-config.cjs
services/api/scripts/staging-device.test.cjs
services/api/src/customer/access-policy.ts
services/api/src/customer/customer-access.service.ts
services/api/src/dashboard/dashboard.service.ts
services/api/src/devices/devices.service.spec.ts
services/api/src/devices/devices.service.ts
services/api/src/lockers/dto/check-availability.dto.ts
services/api/src/lockers/dto/update-locker.dto.ts
services/api/src/lockers/lockers.controller.ts
services/api/src/lockers/lockers.service.ts
services/api/src/lockers/map-location.spec.ts
services/api/src/lockers/map-location.ts
services/api/src/lockers/public-lockers.controller.ts
services/api/src/payments/payments.service.ts
services/api/test/reservation/customer-unlock.spec.ts
services/api/test/reservation/harness.ts
services/api/test/reservation/lifecycle.spec.ts
services/api/test/reservation/setup.cjs
services/mobile/README.md
services/mobile/app/availability.tsx
services/mobile/app/my-locker.tsx
services/mobile/app/payment.tsx
services/mobile/app/reservations.tsx
services/mobile/app/saved.tsx
services/mobile/playwright.config.mjs
services/mobile/src/campus.tsx
services/mobile/src/discovery-list.tsx
services/mobile/src/key-presentation.ts
services/mobile/src/live-access-contract.ts
services/mobile/src/live-availability.ts
services/mobile/src/live-checkout-state.ts
services/mobile/src/live-digital-key.ts
services/mobile/src/live-hold-contract.ts
services/mobile/src/live-hold-storage.ts
services/mobile/src/live-reservation-panel.tsx
services/mobile/src/live-reservation-summary.tsx
services/mobile/src/locker-picker.tsx
services/mobile/src/model.ts
services/mobile/src/native-campus-map.ios.tsx
services/mobile/src/session.tsx
services/mobile/src/ticket.tsx
services/mobile/tests/browser/flow.spec.mjs
services/mobile/tests/live-checkout-state.test.mjs
services/mobile/tests/model.test.mjs
services/mobile/tests/payment-digital-key.test.mjs
services/web/app/availability/AvailabilityResults.tsx
services/web/app/book/DigitalKey.tsx
services/web/app/book/page.tsx
services/web/app/book/pending-holds.ts
services/web/app/devices/DeviceDrawer.tsx
services/web/app/devices/device-model.ts
services/web/app/lockers/LockerNameEditor.tsx
services/web/app/lockers/LockersList.tsx
services/web/app/lockers/MapLocationEditor.tsx
services/web/app/lockers/page.tsx
services/web/app/page.tsx
services/web/app/reservations/CreateHoldForm.tsx
services/web/app/reservations/ReservationsList.tsx
services/web/app/reservations/page.tsx
services/web/tests/booking.spec.ts
services/web/tests/digital-key.spec.ts
```

## PR #38 remediation handover

The following supersedes the earlier private-staging discovery, release-order and commit-scope notes. The remediation targets `feature/mobile-ui-integration` in PR #38.

- Customer discovery, both availability formats and new customer holds share a server publication rule. Review which ordinary lockers are intentionally published before rollout. Verification inventory and the enrolled prototype stay private. The existing JWT-guarded administrator inventory and booking tools still have supervisory access.
- An optional staging-only invite grants visibility and new customer holds for the enrolled prototype. The operator supplies it via the native Settings screen. The private staging configuration accepts `STAGING_PROTOTYPE_INVITE_SHA256` and `STAGING_PROTOTYPE_INVITE_UNTIL` (an ISO UTC timestamp). The API uses the Authorization header for the invite so the existing Caddy redaction applies. The on-device pin can stay grey during a transient refresh failure until the verified visibility expires. Ownership of an existing hold or payment still uses the durable reservation proof. The invite cannot arm customer unlock.
- The legacy availability shape remains an available-only array. The v2 Accept header negotiates expanded results. The API derives the door and unlock deadlines independently, and My Locker verifies the current receipt before opening the archive.
- Device presence, door and output age separately. The additive observation-clock migration preserves source-order watermarks while bounding freshness by server receipt. New firmware preserves normal reed debounce, reports legitimate UNKNOWN, and prioritizes the journaled command result after cutoff. A late output edge cannot replace a newer applied reading.

### Verified Mac results

All **26 of 26 stages passed** in the consolidated Mac run. Individual logs are retained locally in `.local-dev/pr38-mac.Vb9m7Z`.

| Verification | Result |
|---|---|
| Reservation integration | 114/114 tests across 3 suites. All 9 reservation environment guard tests passed. |
| API unit and HTTP/WSS fixtures | 78/78 Jest tests across 17 suites. The API script pretest passed 15 tests and deferred one database publication case to its dedicated run. |
| Device/database integration | 44/44 tests across 4 suites. Firmware publication passed 2/2, including the deferred database case. |
| Live transport and API smoke | WSS/SSE loopback benchmark 1/1 and API HTTP smoke 2/2. |
| Mobile | 37/37 unit tests and 12/12 Playwright tests. TypeScript and lint passed. |
| Web | 58/58 Playwright tests and production build passed. |
| Development supervisor | 9/9 tests. |
| Database and staging rehearsal | All 18 migrations, fresh install, incremental upgrade, preservation checks, build-94 upgrade, HTTPS controls, paired backup/restore, migration rerun and container replacement passed. |

The reservation suite verifies the 15-second door expiry, an unchanged prototype hold and deadline after invite expiry, rejection of new private bookings with the expired invite, and rejection of forwarded HTTPS from an untrusted peer.

Earlier local verification also covered firmware host tests, ESP32 example and cloud builds, USB enrollment, both OTA image size and SHA-256 checks, and mobile JavaScript export for iOS, Android and web. Hosted CI, staging rollout, iPhone verification with the scoped invite and physical telemetry acceptance are pending.

Use Node 24, Arduino CLI 1.5.1 (the CI pin), Arduino-ESP32 3.3.12 for the classic ESP32 and a C++17 host compiler. The generic OTA images use the enrolled NVS identity and existing command journal. Build 111 needs a newer **dashboard/WSS** release from the successful protected-main build. The following commands compile verification images only. The build argument here is for a local fixture. Use the protected-main run number for release and confirm it is greater than the installed build.

```sh
sh firmware/scripts/run-host.sh
export ARDUINO_BUILD_CACHE_PATH="$(mktemp -d /tmp/locker-arduino.XXXXXX)"
python3 scripts/ci-firmware.py
ota_check=$(mktemp -d /tmp/locker-ota.XXXXXX)
python3 scripts/ota-build.py --build 112 --output "$ota_check/standard"
python3 scripts/ota-build.py --dashboard --wss --build 112 --output "$ota_check/dashboard"
(cd "$ota_check/standard" && shasum -a 256 -c SHA256SUMS)
(cd "$ota_check/dashboard" && shasum -a 256 -c SHA256SUMS)
```

### Authorized deployment order

1. Run the Mac gates and review green PR CI for the complete change. Obtain separate approval for the protected-main squash merge and staging release. Use the successful main build and its exact SHA. Close any OTA window and customer pilot using the established controller, verify the paired database and firmware backup with an isolated restore, and reconcile unresolved commands before bench work. Keep customer pulse at zero.
2. Synchronize the root-owned deployment checkout to the approved main SHA. Compare the database migration history with the release. Add only the actual pending migrations to `/etc/locker-staging/cd-migrations/<full SHA>` in order. For an installation on the pre-PR #38 schema this PR adds:

   ```text
   20261210000000_locker_map_locations
   20261211000000_locker_display_name
   20261212000000_observation_source_clocks
   ```

3. Verify the main publisher's API, web and migrator digests. Use the existing manual **CI → deploy_staging** workflow and approve the staging environment for that SHA. The controller takes a backup, migrates, then deploys API and web. Verify health, signed test webhook delivery, booking recovery, v2/legacy visibility, and Build 111 heartbeat, WSS and dashboard SSE. Confirm the customer pulse remains zero. Keep the established allowlist and private Caddy mount.
4. If native prototype testing is scheduled, create a 32-byte random base64url invite, record its SHA-256 and an expiry in the existing private staging API JSON, and apply it through the approved current-image API recreation (`sudo python3 /opt/lockerreserve-cd/scripts/staging/maintenance.py realtime-apply`). Deliver the invite privately. The native tester enters it in Settings. Check Map, List and picker for the same future interval, test PaymentSheet, and check paid recovery and read-only digital keys before distributing the mobile update. Verify the prototype is absent without the invite.
5. After separate OTA approval, verify the dashboard/WSS artifact's SHA-256, build number and device enrollment. Open the supervised OTA window, verify both pulse ceilings are zero, and approve the device-specific release. Confirm the validated boot, connected WSS, accepted heartbeat and independent door and output readings, then close the OTA window. With the **12 V solenoid supply disconnected**, use the existing supervised administrator bench procedure for output checks. Compare GPIO/serial transition and cutoff times, applied and historical WSS counts, and dashboard updates. Confirm the journaled result and verified disarm. Keep the customer pilot disabled.
6. For a rollback, use the approved application image rollback with the additive schema retained. If a release would restore open private-inventory behavior, keep customer traffic isolated until corrected. An already validated firmware reversion requires a reviewed higher-number recovery build via the supervised OTA path, with the device identity and journal intact.

Use the [staging CD runbook](../staging-cd.md) and [supervised OTA runbook](../embedded/supervised-ota.md) for operator commands and rollback recovery. Update `STATUS.md` where project status is kept after each verified gate. Record the PR head and main SHA, integration/browser outcomes, deployed digests and migrations, and measured device behavior separately.
