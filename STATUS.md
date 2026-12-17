# LockerReserve status

## Siri unlock review · draft PR #44 · 6d06bea · 2026-12-17

The iOS shortcut requires local authentication and one explicit confirmation in My Locker. Done, Back and swipe dismissal are blocked during preparation and dispatch. A lost response enters read-only recovery using the saved request key. The app never retries an unlock automatically.

[CI for 6d06bea](https://github.com/Bradleyh212/locker-reserve/actions/runs/49988499004) passed all six verification jobs, including 58 mobile unit tests, 14 mobile browser tests and 65 web browser tests. Regression coverage includes rapid dismissal, duplicate confirmation, storage failure and lost responses. The release job was skipped.

A local arm64 Release build (0.1.0, build 1) was development-signed with Xcode 27.3 (27C47) using the existing staging configuration. The shortcut module and app were built separately with cached native dependencies because the workspace could not load. The unpacked IPA passed signature checks for the app and all eight frameworks. The bundle ID, team, entitlements and provisioning profile match the prior signed build. The profile expires December 22, 2026. Verified the embedded JS bundle, single Siri intent, English phrase and Face ID purpose.

[Physical iPhone acceptance](docs/testing/siri-unlock.md) remains pending, including owner restoration, Siri authentication and dismissal during a simulated request. The installed app and enrollment were untouched. No merge, deployment or physical activation.

## iOS private map fix on 67c1a22

The operator confirmed owner authentication over LTE, L-001 in List and a successful reservation on a standalone iPhone. Map omitted L-001. The local fix uses authenticated discovery coordinates while the availability grant is current. A recovered receipt alone cannot display the pin.

Mobile unit tests passed (46/46), along with lint, TypeScript and a production iOS bundle export. Pending signed iPhone verification includes Map/List color agreement when unavailable, GPS recentering, and pin removal after logout, expiry or revocation. No deployment or physical validation of the fix yet.

## Deployed and physically reported

Protected main `e77b2b8` includes PR #38. The operator reported 26 successful Mac verification stages, 18 applied migrations and dashboard-controlled installation of Build 116. The operator also reported synchronized GPIO/output indication, responsive door status, private Map and List discovery, working mobile Stripe checkout and digital key, and a supervised customer unlock.

## Persistent owner candidate

Branch `feature/persistent-owner-access` at `820ef9f` builds on PR #38. The owner policy is disabled on fresh install and requires one-time enrollment and activation. The enrolled iPhone restores its rotating session from device-only Keychain and recovers from a lost renewal response. Logout, revocation, emergency policy disable and credential rotation remain operator-controlled.

The five-second customer retry is the default for five-second pulses. The server measures it from the authenticated completion record and still enforces all command, authorization and physical safety checks. My Locker rechecks at the server retry boundary and briefly while new telemetry arrives.

**Mac verification at `820ef9f` passed all functional checks.** Of 43 checks, 8 passed in the final run, 31 carried forward and 4 npm audits failed. The 44th summary row records successful disposable database cleanup separately. No native rebuild was needed.

| Mac verification | Passed |
| --- | --- |
| API unit, network, reservation | 81/81, 3/3, 123/123 |
| Device DB, publication, realtime, HTTP | 44/44, 2/2, 1/1, 2/2 |
| Mobile unit, mobile browser, web browser | 42/42, 13/13, 58/58 |
| Supervisor, runtime config, maintenance window, staging CD | 9/9, 10/10, 4/4, 11/11 |

All 20 migrations passed in disposable testing, including fresh installation, upgrade and backup/restore. The fixture verified mobile TLS, renewal recovery and immediate revocation. Unsigned iOS Release compilation carried forward. The new JS bundle exported successfully.

**Pending release review.** API full audit reports 19 moderate and 4 high entries, production 4 high from two Prisma configuration advisories. Mobile reports 7 moderate entries in each scope. Both web scopes are clean. Require a fix or explicit risk decision on the API highs before rollout. Hosted PR CI, signed iPhone Wi-Fi/cellular tests and physical timing remain unverified. This candidate has no deployment or activation approval.

[Testing and physical acceptance](docs/testing/persistent-owner-access.md) · [One-time enrollment, deployment and revocation](docs/security/persistent-owner-access.md) · [Standalone iPhone build](services/mobile/README.md#standalone-iphone-release-build)
