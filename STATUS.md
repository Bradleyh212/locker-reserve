# LockerReserve status

## Deployed and physically reported

Protected main `e77b2b8` includes PR #38. The operator reported 26 successful Mac verification stages, 18 applied migrations and dashboard-controlled installation of Build 116. The operator also reported synchronized GPIO/output indication, responsive door status, private Map and List discovery, working mobile Stripe checkout and digital key, and a supervised customer unlock.

## Persistent owner candidate

Branch `feature/persistent-owner-access` continues from `e6c4c01`. The owner policy is disabled on fresh install and requires one-time enrollment and activation. The enrolled iPhone restores its rotating session from device-only Keychain and recovers from a lost renewal response. Logout, revocation, emergency policy disable and credential rotation remain operator-controlled.

The five-second customer retry is the default for five-second pulses. The server measures it from the authenticated completion record and still enforces all command, authorization and physical safety checks. My Locker rechecks at the server retry boundary and briefly while new telemetry arrives.

Local API tests passed 81/81, mobile unit tests passed 42/42, and firmware host checks, Expo prebuild and iOS bundle export passed. The consolidated Mac script covers the remaining Docker integration, browsers, audits and unsigned Xcode Release verification. Signed installation, remote Wi-Fi and cellular, and physical timing are pending. The release and activation steps require separate authorization.

[Testing and physical acceptance](docs/testing/persistent-owner-access.md) · [One-time enrollment, deployment and revocation](docs/security/persistent-owner-access.md) · [Standalone iPhone build](services/mobile/README.md#standalone-iphone-release-build)
