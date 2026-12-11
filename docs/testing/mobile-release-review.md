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

Run from the repository root with Node 24, Docker Desktop running and unused loopback ports 55440, 56390, 58080, 58443, 8193 and 47890. Use a new Compose project for the simulated device tests. The database URLs below point only to disposable test data.

```sh
docker info >/dev/null
(cd services/api && npm ci)
python3 scripts/staging/test-local.py --build
sh scripts/test-reservation-e2e.sh --ci
python3 scripts/test-dev-supervisor.py
```

For the build-94 shell rehearsal, install the PostgreSQL client and GNU sha256sum if missing (`brew install libpq coreutils`). Run the device, payment-publication, HTTP and WSS suites against a separate database in an ephemeral project.

```sh
(
  set -eu
  project="locker-mobile-review-$$"
  root="$PWD"
  compose() { docker compose -p "$project" -f "$root/infra/test/reservation-compose.yml" "$@"; }
  trap 'compose down --volumes' EXIT
  compose up -d --wait
  compose exec -T postgres createdb -U ci locker_ci
  export PATH="$(brew --prefix libpq)/bin:$(brew --prefix coreutils)/libexec/gnubin:$PATH"
  export PGPORT=55440 NODE_ENV=test RUN_DEVICE_DB_TESTS=1 DEVICE_MAX_PULSE_MS=5000
  export DATABASE_URL='postgresql://ci:ci@127.0.0.1:55440/locker_ci?schema=public'
  export REDIS_URL='redis://127.0.0.1:56390' JWT_SECRET='ci-only-fixture-signing-secret-32-characters'
  export STRIPE_SECRET_KEY='sk_test_ci_fixture' STRIPE_WEBHOOK_SECRET='whsec_ci_fixture'
  sh scripts/staging/test-build94-upgrade.sh
  cd services/api
  npx --no-install prisma generate
  npx --no-install prisma migrate deploy
  npm test -- --ci --runInBand
  npm run test:e2e -- --ci --runInBand
)
```

Browser builds use the existing Playwright loopback ports and mocked APIs. The normal web build needs access to Google Fonts.

```sh
(cd services/web && npm ci && NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:3001 NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_ci_fixture npm run build && npx --no-install playwright install chromium && npm run test:web)
(cd services/mobile && npm ci && npx --no-install playwright install chromium && npm run test:e2e)
```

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
