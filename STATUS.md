# LockerReserve status

## Deployed and physically reported

Protected main `e77b2b8` includes PR #38. The operator reported 26 successful Mac verification stages, 18 applied migrations and dashboard-controlled installation of Build 116. The operator also reported synchronized GPIO/output indication, responsive door status, private Map and List discovery, working mobile Stripe checkout and digital key, and a supervised customer unlock.

## Persistent owner candidate

Branch `feature/persistent-owner-access` continues from `e6c4c01`. The owner policy is disabled on fresh install and requires one-time enrollment and activation. The enrolled iPhone restores its rotating session from device-only Keychain and recovers from a lost renewal response. Logout, revocation, emergency policy disable and credential rotation remain operator-controlled.

The five-second customer retry is the default for five-second pulses. The server measures it from the authenticated completion record and still enforces all command, authorization and physical safety checks. My Locker rechecks at the server retry boundary and briefly while new telemetry arrives.

The operator's `7c24b6e` Mac run passed 35 checks plus database teardown. The outstanding functional cases were six reservation fixture failures, the Caddy validation collision and one Playwright assertion involving Metro diagnostics. Corrections are in place. Compatible API and web tooling patches are locked. The Prisma production and mobile advisory chains still require a release risk decision and verified audit reruns.

The reconciliation passed 81 API unit tests, 42 mobile unit tests, API build, mobile lint and typecheck, mobile iOS JavaScript export and web lint. Docker, loopback and npm registry constraints prevented the outstanding functional and audit reruns in this session. The resume run carries the Mac's native prebuild, CocoaPods and unsigned iOS Release checks. Hosted clean builds, the Mac functional reruns, signed physical installation and Wi-Fi/cellular acceptance remain pending.

[Testing and physical acceptance](docs/testing/persistent-owner-access.md) · [One-time enrollment, deployment and revocation](docs/security/persistent-owner-access.md) · [Standalone iPhone build](services/mobile/README.md#standalone-iphone-release-build)
