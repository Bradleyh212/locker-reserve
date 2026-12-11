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

The five-second output pulse is separate from the cooldown. Standard customer mode retains the existing 30-second interval from issue time. The short local bench mode and the staging administrator cooldown do not set the deployed customer cooldown. After hardware qualification and separate operator approval, `CUSTOMER_UNLOCK_COOLDOWN_MS=5000` selects five seconds from the server-recorded result for five-second customer pulses. Result delivery, a fresh CLOSED door, fresh INACTIVE output, pending or uncertain commands, acknowledgement followed by heartbeat, OTA state and authorization can add waiting. The countdown uses the server's `retryAt` and a monotonic client clock. The slider is enabled only after a fresh READY response.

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
- [ ] Confirm pulse cutoff, server cooldown boundary, closed-door/fresh-output restrictions, outage and stale telemetry behavior, and disconnected WSS fallback. Validate any shorter cooldown with the supply disconnected and the hardware ratings reviewed.
- [ ] Confirm emergency disable, session revocation, outage recovery, and OTA pause block new operations. Confirm administrator activation and the supervised temporary diagnostics path under their own authorization.

## Automated verification

The local consolidated run recorded 12 passed, 4 blocked attempts and 10 skipped stages in installed-dependency mode. It used only fixtures and was separate from the operator's completed PR #38 run.

| Area | Candidate result |
| --- | --- |
| API | Prisma client generation, TypeScript, Nest production compile and module wiring passed. 79/79 application unit tests passed. 15/16 tooling cases passed and the database-backed publication fixture was skipped. |
| Mobile | ESLint, TypeScript and 41/41 unit tests passed. Playwright discovered 13 browser tests. The sandbox prevented the Expo loopback listener from starting. |
| Web | TypeScript and ESLint passed with one existing navigation warning. The production build could not fetch Google Fonts. Browser checks require a successful build. |
| Firmware | Host protocol, cutoff, heartbeat, WSS scheduling and OTA tests passed. Four example sketches and the fixture cloud profile compiled. The WSS dashboard OTA build passed both partition checks. |
| Staging tooling | Runtime configuration 10/10, OTA window 4/4 and CD controller 11/11 passed. Three HTTP/WSS tests could not bind a listener. Docker socket access blocked the PostgreSQL/Redis suites, public-route rehearsal, migration and restore checks. |
| iOS release | Expo prebuild, local iOS module autolinking and the iOS Hermes bundle export passed. CocoaPods could not reach the Hermes repository, and source fallback requires CMake. Signed Release installation and physical acceptance remain pending. |

## PR summary

- Add opt-in, revocable mobile owner access to the enrolled prototype while retaining receipt ownership, Stripe authorization, supervised OTA and the temporary pilot.
- Remove redundant unlock preflight reads from the gesture path, keep refreshes visually silent, and measure server retry eligibility independently of the output pulse.
- Add an optional mobile HTTPS route allowlist, standalone Xcode build instructions, command-correlated timing records and an operator acceptance procedure.
