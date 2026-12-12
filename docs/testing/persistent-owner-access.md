# Persistent owner access release review

Candidate starts at protected main `e77b2b8` (PR #38). The operator reported all 26 Mac verification stages passed, 18 migrations applied and Build 116 installed through dashboard OTA. The operator also reported responsive door and output telemetry, Map and List discovery, successful PaymentSheet, and supervised customer unlocking. This candidate needs its own acceptance.

## PR summary

- Add durable, revocable owner enrollment for L-001, with renewal recovery after a lost response. Keep receipt ownership, Stripe authorization, supervised OTA and administrator access.
- Remove redundant unlock preflight reads from the gesture path, keep refreshes visually silent, and measure server retry eligibility independently of the output pulse.
- Add an optional mobile HTTPS route allowlist, standalone Xcode build instructions, command-correlated timing records and an operator acceptance procedure.
- Add two additive migrations and disposable tests for owner sessions, recovery, delivery-time revocation and route isolation. Preserve receipt checks, device interlocks and automatic cutoff.

## Mac verification at `820ef9f`

**Mac verification at `820ef9f` passed all functional checks.** Of 43 checks, 8 passed in the final run, 31 carried forward and 4 npm audits failed. The 44th summary row records successful disposable database cleanup separately. No native rebuild was needed.

| Mac verification | Passed |
| --- | --- |
| API unit, network, reservation | 81/81, 3/3, 123/123 |
| Device DB, publication, realtime, HTTP | 44/44, 2/2, 1/1, 2/2 |
| Mobile unit, mobile browser, web browser | 42/42, 13/13, 58/58 |
| Supervisor, runtime config, maintenance window, staging CD | 9/9, 10/10, 4/4, 11/11 |

Evidence under `.local-dev/` follows each carried row back to the run that executed it.

- `pr38-mac.l2hhRn` passed API typecheck, build and unit tests, mobile typecheck, lint, unit tests and iOS JS export, and web full audit. See the [four audit failures and disposition](../security/persistent-owner-access.md#dependency-review).
- `pr38-mac.Eyw9MX` at the same commit passed all three previous functional failures. Reservation passed 4/4 suites including the six corrected cases. Mobile browser passed the slider regression. Disposable staging logged 36 PASS lines including mobile TLS enrollment, lost renewal response recovery and revocation. All 20 migrations, upgrade, fresh install, backup/restore and persistence passed.
- `pr38-mac.abtlRa` supplied unchanged results including the remaining API suites, staging helpers, firmware host simulations (5,000 waveforms), web browser, web production audit, iOS prebuild, Pods and unsigned Release compilation. No signed installation or physical latency measurement follows from these checks.

## Deployment prerequisites

1. Review the final diff and clean hosted PR CI before any squash merge. Resolve or explicitly accept the [residual production risk](../security/persistent-owner-access.md#dependency-review). No PR workflow run was returned for this SHA during review.
2. Obtain rollout approval. Follow the [controller, backup, migration and rollback procedure](../security/persistent-owner-access.md#deployment-and-rollback). Verify migrations 19 and 20 in order, an empty initial owner inventory, disabled owner policy, standard pulse zero and 5,000 ms cooldown.
3. Approve the optional mobile host separately. Verify origin restrictions, trusted forwarding, TLS, per-client limits, private route denial, admin access, signed Stripe webhooks and device WSS. Keep permanent access disabled.
4. Complete [signed iPhone and supervised acceptance](#physical-acceptance-checklist) under separate authorization. Keep the 12 V supply disconnected for firmware bench work. Do not infer candidate acceptance from Build 116.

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

## Mac verification at `7c24b6e`

The operator recorded 35 passed checks and eight failed checks in `.local-dev/pr38-mac.abtlRa`. The summary has one additional successful disposable database cleanup row. All eight failure logs were reviewed before changes.

| Failed stage | Failure and correction |
| --- | --- |
| `staging` | Fresh and incremental migrations, route isolation and the original proxy rollback rehearsal passed. The next Caddy validation launched a second Compose container with the running Caddy service's static proxy IP. Docker rejected the collision before the mobile TLS and owner-session fixture ran. Validation now streams the candidate to a validation process in the existing container before recreating the disposable service. |
| `reservation` | 117/123 passed. The red cases were owner delivery after policy, session, OTA and queued OTA changes, healthy owner delivery, and the exact five-second retry boundary. All six stopped at their first expected 202 because the first timestamped heartbeat used the same clock value as the harness's legacy reset heartbeat. The server correctly ignored it and the physical gate returned 409 without explicit fresh samples. The tests advance the fixture clock and assert that the device accepted the observation before exercising command behavior. |
| `mobile-browser` | 12/13 passed. The active-slider case held position through a countdown tick and all gesture assertions passed. React reported an invalid SVG `transform-origin` DOM attribute and Metro issued two `/symbolicate` POSTs. The test counted every POST as an unlock, producing a false failure alongside a real web rendering warning. The timer ring uses a portable SVG transform, and the test independently checks for the warning and counts only unlock POSTs. |
| Five npm audit stages | See the [actual Mac audit results, compatible fixes and remaining exposure](../security/persistent-owner-access.md#dependency-review). The script retains npm's nonzero audit status. |

## Selective re-verification

The previous failures above are historical. Reuse successful checks while inputs match. For an audit-only refresh from the same candidate use the following command.

```sh
sh scripts/test-pr38-mac.sh --resume .local-dev/pr38-mac.l2hhRn --baseline 820ef9f --only api-audit,api-audit-production,mobile-audit,mobile-audit-production
```

After dependency changes, include the affected install, build and regression checks. Preserve native evidence while native inputs match.
