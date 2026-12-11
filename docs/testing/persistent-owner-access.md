# Persistent owner access release review

Candidate starts at protected main `e77b2b8` (PR #38). The operator reported all 26 Mac verification stages passed, 18 migrations applied and Build 116 installed through dashboard OTA. The operator also reported responsive door and output telemetry, Map and List discovery, successful PaymentSheet, and supervised customer unlocking. This candidate needs its own acceptance.

## Unlock timing and retry behavior

| Phase | Finding or evidence |
| --- | --- |
| Gesture to POST | The former release path repeated owned receipt, readiness and command recovery reads after the gesture. The candidate uses an unexpired verified sample, persists the request UUID, and immediately sends the single authorized POST. The server repeats all checks under its existing locks. |
| POST to durable command | `customer_unlock_request` records entry to the HTTPS authorization guard, issue time and a timestamp taken immediately after transaction commit, keyed by command ID. These logs contain no reservation receipt. |
| Commit through WSS | The existing commit-triggered WSS wake still prompts an authenticated HTTPS GET. `device_command_wake` records the command ID, notification time and socket readiness. A ready socket records an opportunity to send a hint. Device receipt is measured separately. |
| Poll to GPIO | `device_command_response` records the authenticated GET receipt and response time. The instrumented firmware emits the command ID and UTC milliseconds sampled immediately before successful pulse initiation. Capture the actual GPIO edge on separate hardware. Firmware continues to journal consumption before activation and uses the existing cutoff and fallback polls. |
| Result and UI | Command records retain delivery and completion times. My Locker reports receipt of the POST, output telemetry when fresh, and device-reported completion independently. It polls GET-only while a command is pending and at the server retry boundary. |
| Refresh behavior | The former loading label changed content height every refresh. The responder was recreated when callbacks changed. A stable responder and fixed footer regions now preserve active gestures during routine refresh. Countdown ticks render in child components. An invalidated gesture settles back and displays a reason. |

The extra read round trips are a confirmed source of gesture-to-POST delay. The contribution of WSS delivery, blocking device requests, or polling fallback to the operator's intermittent physical latency is unmeasured. Build 116 can be used for baseline GPIO capture. A separately approved diagnostic firmware build provides command-correlated serial timing. The candidate leaves firmware delivery scheduling and the HTTPS fallback intervals in place.

The five-second output pulse is separate from the five-second retry cooldown. The default for five-second customer commands is now `CUSTOMER_UNLOCK_COOLDOWN_MS=5000`. The server uses the authenticated command result's recorded `completedAt`. A delayed result can shift server eligibility later than the physical falling edge. At `completedAt + 4999 ms` the server returns `409 COOLDOWN` with its `retryAt`; at `+5000 ms` the cooldown has elapsed. A fresh CLOSED door and INACTIVE output, valid payment and owner authorization, no unresolved commands, OTA clearance, command idempotency and automatic cutoff still govern activation. Other administrative and local bench settings keep their existing behavior. The app anchors its countdown to the server timestamp, refreshes when due, and briefly checks for fresh telemetry after a completed result. Only a fresh READY response enables the slider.

## Physical timing protocol

- Keep the **12 V solenoid supply disconnected** for firmware bench work. Capture the GPIO rising edge, falling edge and reed behavior with a scope or logic analyzer. Staff the bench, verify the approved pulse ceiling, and stop on an unknown result, inconsistent telemetry or cutoff discrepancy. A powered mechanical trial requires separate authorization and the existing [supervised solenoid procedure](../embedded/supervised-solenoid-bench.md).
- Enable `EXPO_PUBLIC_UNLOCK_TIMING=1` in a dedicated diagnostic mobile build. Capture the app log and the server command events by command ID. Record the mobile clock offset from the GPIO capture timebase and document calibration and uncertainty. Capture the clock at both ends of the series. The optional firmware serial log gives a device wall-clock cross-check.
- Collect comparable baseline and candidate trials, separated by the approved cooldown and stable safety signals. Aim for at least 20 healthy-WSS samples per build. Include separate Wi-Fi and cellular cohorts if feasible and label any reconnect or HTTPS fallback trials. Record missing or uncertain outcomes as separate counts.
- Report sample count, median and nearest-rank p95 for gesture-to-GPIO, gesture-to-POST, POST-to-issued, issued-to-poll-response, and gesture-to-first-UI-feedback. Compare measured GPIO high time and the command completion/UI lag separately. Report the actual measured values before assessing the sub-second activation target.

| Measurement | Baseline | Candidate |
| --- | --- | --- |
| Gesture to GPIO, median / p95 | Pending physical capture | Pending physical capture |
| Gesture to UI feedback, median / p95 | Pending physical capture | Pending physical capture |

## Physical acceptance checklist

- [ ] Install a signed Release build. Quit Metro and disconnect the Mac. Launch on Wi-Fi, then switch to cellular and relaunch.
- [ ] Restore the owner session. Confirm L-001 in Map and List, a new paid Stripe test reservation, and recovery of a pre-existing paid receipt. Confirm a signed-out installation cannot discover L-001 or access someone else's receipt.
- [ ] Watch My Locker across at least ten background refresh cycles. Check artwork, timer, reservation details and slider at rest and through a slide spanning refresh. Repeat with VoiceOver, large text and reduced motion.
- [ ] Release a partial gesture, then deliberately invalidate access while dragging. Observe zero POSTs. Complete an authorized gesture once, capture the single command ID, then verify the correct independent GPIO, delivery and result states. Simulate a dropped response in the test setup and verify GET-only recovery.
- [ ] Confirm pulse cutoff, server cooldown boundary, closed-door/fresh-output restrictions, outage and stale telemetry behavior, and disconnected WSS fallback. Verify the five-second server cooldown on the bench with the 12 V supply disconnected. For separately approved powered acceptance, record the installed coil and driver ratings, check cutoff and current, and supervise the physical trial.
- [ ] Confirm emergency disable, session revocation, outage recovery, and OTA pause block new operations. Confirm administrator activation and the supervised temporary diagnostics path under their own authorization.

## Automated verification

Run `sh scripts/test-pr38-mac.sh` from this branch with Docker Desktop, Xcode and CocoaPods available. It uses disposable databases and fixture values, records each stage in `.local-dev/pr38-mac.*/summary.txt`, and continues through independent failures. Use `--use-installed` to reuse npm packages and Chromium in an existing checkout. The Xcode step builds a copy of the mobile project with signing disabled and checks the embedded JavaScript. Signed iPhone installation is a separate acceptance step. This session recorded 21 passed stages, 11 blocked attempts and 11 prerequisite skips. Focused local checks also ran against the final mobile and API edits.

| Area | Local candidate result |
| --- | --- |
| API | Prisma generation, TypeScript and Nest build passed. Application unit tests passed 81/81. Tooling passed 15, with the database-backed fixture skipped. Three HTTP/WSS tests could not bind loopback listeners. |
| Mobile | ESLint, TypeScript and 42/42 unit tests passed. The Playwright runner could not start its local Expo server on port 8193 in this session. |
| Web | TypeScript and ESLint passed. The production build could not fetch Geist fonts, so the dependent browser suite did not run. |
| Firmware and staging tooling | Firmware host checks passed. Runtime configuration passed 10/10, OTA window checks 4/4 and CD controller checks 11/11. The current candidate makes no firmware changes since the previous compile check. |
| Database and remote routes | The Docker socket was inaccessible here. The Mac script includes 20-migration fresh and upgrade checks, reservation integration, TLS route isolation, container recreation and owner enrollment, durable rotation and revocation checks. Actual remote Wi-Fi and cellular acceptance remains pending. |
| Dependency audit | All six full and production-only audit requests failed to reach the npm registry. No updated counts were obtained. |
| iOS Release | Expo prebuild and the final Hermes JavaScript export passed. CocoaPods could not resolve `cdn.cocoapods.org`. Native Release, signing and iPhone acceptance remain pending. |

## PR summary

- Add durable, revocable owner enrollment for L-001, with renewal recovery after a lost response. Keep receipt ownership, Stripe authorization, supervised OTA and administrator access.
- Remove redundant unlock preflight reads from the gesture path, keep refreshes visually silent, and measure server retry eligibility independently of the output pulse.
- Add an optional mobile HTTPS route allowlist, standalone Xcode build instructions, command-correlated timing records and an operator acceptance procedure.
