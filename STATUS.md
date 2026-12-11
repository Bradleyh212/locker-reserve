# LockerReserve status

## Deployed and physically reported

Protected main `e77b2b8` includes PR #38. The operator reported 26 successful Mac verification stages, 18 applied migrations and dashboard-controlled installation of Build 116. The operator also reported synchronized GPIO/output indication, responsive door status, private Map and List discovery, working mobile Stripe checkout and digital key, and a supervised customer unlock.

## Persistent owner candidate

Branch `feature/persistent-owner-access` adds owner enrollment, expiring and rotating sessions, device-only SecureStore restoration, and operator revocation. An additive migration starts with the owner policy disabled and retains all booking proofs. Prototype command creation and delivery check the owner policy and preserve the existing payment, cooldown, OTA, telemetry and firmware interlocks.

My Locker uses a stable compact slider, silent background refresh, a server-anchored retry countdown and immediate request feedback. The standard customer cooldown remains 30 seconds. Five seconds after a recorded result is a separate opt-in for independently qualified hardware. The optional mobile HTTPS host requires operator review and routing approval.

The branch is a local candidate. API unit tests passed 79/79, mobile unit tests passed 41/41, and firmware host and compile checks passed. Expo generated the iOS bundle. Docker, loopback and native dependency access limited verification. It requires green integration and browser verification, signed Release iPhone acceptance on Wi-Fi and cellular, and physical median/p95 timing before rollout. The operator must authorize infrastructure changes, permanent access and any firmware action separately.

[Testing and physical acceptance](docs/testing/persistent-owner-access.md) · [Security and deployment](docs/security/persistent-owner-access.md) · [Standalone iPhone build](services/mobile/README.md#standalone-iphone-release-build)
