# Device reliability and diagnostics

## Scope and rollout

This branch integrates main through `6f74438` (door-state latency PR #10), including the merged reservation E2E coverage, unified locker/device dashboard and solenoid status improvements. Reliability adds an authenticated admin history API; it does not add a new UI, OTA implementation or event-retention policy.

Apply `20261104000000_device_reliability` and regenerate Prisma before starting this API version. Keep main’s `20261106000000_door_observation_time` migration as well. Reliability adds `DeviceHealth`, `DeviceEvent`, delivery/expiry observation timestamps on commands, and health rows for existing devices. It does not modify credentials or resolve existing commands. Test migrations on a disposable database first. Flashing the firmware is a separate operator action; this work does not deploy, flash, or activate hardware.

## Health contract

Existing `POST /v1/device/heartbeat` fields remain unchanged. New firmware adds optional `diagnostics`:

```json
{
  "bootId": "0123456789abcdef0123456789abcdef",
  "uptimeMs": 12345,
  "resetReason": "POWERON",
  "wifiDisconnects": 1,
  "communicationFailures": 2
}
```

Boot IDs are random per boot, not credentials. Uptime uses the ESP32 64-bit monotonic timer rather than the wrapping Arduino millisecond counter. Reset reason comes from `esp_reset_reason()`; unsupported values map to UNKNOWN. Counters saturate at 2,147,483,647 and reset per boot. Wi-Fi counts observed connected-to-disconnected transitions. The firmware latches station disconnect and lost-IP events even during blocking calls. Multiple events in one loop pass can count as one loss. Communication failures include skipped HTTPS requests and non-2xx responses except the explicit disabled-OTA manifest response. WSS retries are logged separately. The counters alone cannot establish the cause of a failure. See the [Build 116 investigation](unlock-reliability.md). The existing firmware version string is preserved for OTA integration.

Reports are authenticated and metadata is allowlisted. SSIDs, passwords, tokens, arbitrary request payloads and network addresses are not stored in events. Device-reported information is not independently verified hardware telemetry.

Legacy firmware without diagnostics remains supported until that device has reported a boot ID. After that, reports lacking diagnostics are ignored, preventing rollback of health state. A planned rollback to legacy firmware needs an explicit administrative health-state migration; there is no automatic reset endpoint. An ignored heartbeat returns `{ "accepted": false, "ignored": true }` but does not update door state or freshness. Updated firmware does not enable new command polling after such a response.

## Freshness and transitions

`DEVICE_HEARTBEAT_FRESH_MS` defaults to 15000 and accepts 1000–15000. A larger value cannot weaken the existing unlock freshness bound. Leave the default with the current five-second heartbeat interval. Invalid configuration fails startup. Timestamped reports preserve main’s `observedAtMs` contract: safe integer milliseconds, at most two seconds ahead of receipt and strictly newer than the stored door observation. Reports as old as the configured freshness bound are rejected. Freshness is checked after obtaining the shared device lock, so time spent waiting cannot revive a stale observation. `lastSeen` uses the sample time capped at receipt time; diagnostic uptime never substitutes for door observation age. Legacy unversioned reports are accepted only before a device has a timestamped observation. Future server timestamps fail closed until the server clock catches up.

A five-second scheduled sweep runs through Nest's existing ScheduleModule, even with no dashboard or device requests. It processes up to 100 silent devices and 100 unobserved expired commands per pass. Backlogs take additional passes, but unlock decisions use live timestamp checks rather than waiting for the sweep. Database row locks and unique event keys avoid duplicate transitions across concurrent API instances or restarts. Reconnection also checks for gaps missed between sweeps.

Door timestamp ordering and diagnostic validation run in one transaction under the device row lock. Rejected or ignored reports cannot partially update door state, freshness, health, events or command recovery. Same-boot duplicate/older uptimes, decreasing counters, and previously observed retired boot IDs do not refresh observations. A first observed boot is not labeled a restart. A changed boot ID after an earlier boot is recorded as a restart; it does not prove that the reset was unexpected or caused by power.

## Persistent event types

| Event | Meaning |
| --- | --- |
| DEVICE_FIRST_CONNECTED | First accepted heartbeat |
| DEVICE_BOOT_OBSERVED | First diagnostic boot observed |
| DEVICE_RECONNECTED | Heartbeat after a stale period |
| HEARTBEAT_STALE | Server inference: recent contact missing |
| DEVICE_RESTART_DETECTED | Reported boot session changed |
| BROWNOUT_REPORTED | ESP32 reported its brownout reset reason |
| WIFI_INTERRUPTION_REPORTED | Reported Wi-Fi disconnect counter increased |
| COMMUNICATION_FAILURE_REPORTED | Reported failed-request counter increased |
| BOOT_WITH_UNRESOLVED_COMMAND | First boot observation found unresolved work |
| REBOOT_WITH_UNRESOLVED_COMMAND | Changed boot found unresolved work |
| COMMAND_DELIVERY_ATTEMPTED | API prepared the first command response, not proof of receipt |
| COMMAND_RESULT_RECEIVED | Device result persisted; duplicate results are idempotent |
| COMMAND_EXPIRED_UNKNOWN | Deadline passed without a result; physical outcome remains unknown |
| COMMAND_OUTCOME_UNKNOWN | Device explicitly reported UNKNOWN |
| AUTHENTICATION_FAILURE | Invalid/disabled credentials; aggregated globally per server minute |

Events include server timestamp, severity, device ID where known, optional command ID, reported uptime/reset reason and bounded diagnostic metadata. Authentication failures are deliberately unattributed because an invalid token cannot establish device identity. These global events are available in the database, not in a specific device history. No successful-poll/heartbeat event is created on the normal path.

## Admin read endpoint

`GET /v1/admin/devices/:id/reliability` uses the existing admin JWT guard. Returns:

- `online`, `lastHeartbeat`, `firmwareVersion`
- `health` with last reported boot, uptime, reset reason, counters and boot observation time
- latest 50 `events`, newest first
- latest 50 unresolved, unacknowledged `unresolvedCommands`
- latest 50 operator `acknowledgements`, separate from device outcomes

`health.offline` is the persisted sweep state; top-level `online` is the current timestamp-based answer. Uptime is the last report, not a live timer. `bootObservedAt` is when the server first saw that boot, not the exact reset time. Existing `/v1/admin/devices` continues to enforce the same guards and display unknown command outcomes. The merged dashboard is preserved; this branch adds no new reliability view.

## Command safety

Heartbeat, enqueue and delivery share a per-device row lock. On observing a new boot, outstanding commands are expired before the new heartbeat is accepted, including the first diagnostic boot. They are never converted to successful/rejected outcomes by inference. Result and expiry handling lock the device first and then the command, matching heartbeat/delivery lock order and avoiding deadlocks during concurrent recovery. Expiry sweeps process the oldest unobserved deadlines first.

Updated firmware waits for an accepted heartbeat before polling for new commands at boot or after a Wi-Fi disconnect. Its existing NVS journal still persists consumption before GPIO activation, prevents physical re-execution on duplicate command delivery and reports UNKNOWN if interrupted. Pending journal results can still be submitted. A late result can resolve an expired command, but a conflicting final result is rejected. UNKNOWN and pending commands continue blocking new unlocks until an explicit audited operator acknowledgement, where appropriate. See [command reconciliation](command-reconciliation.md); no automatic retry or acknowledgement is added.

GPIO26 remains LOW at boot, GPIO27 retains INPUT_PULLUP/debounce, and the 5000 ms ceiling and CLOSED-only unlock rules remain. Existing main cooldown stays unchanged, including its non-production, opt-in five-second bench cooldown measured from completion reporting. Production retains the existing thirty-second cooldown behavior.

Debounced door changes after an accepted heartbeat and reconnect resynchronization are eligible on the next free network pass. A five-second periodic fallback covers failures. The same parsed acknowledgement (`HTTP 200`, `accepted: true`, no `ignored: true`) updates scheduling and the command gate. Failed, malformed or ignored acknowledgements close the gate; disconnects close it until another heartbeat is accepted. Result reporting remains possible while the new-command gate is closed. The actuator loop defers HTTPS and reconnect work during a pulse. An established WSS session can send transitions on its own task.

## OTA integration

The remote branch is named `OAT-Implementation`. Shared integration files are the Prisma schema, devices service/controller/module, firmware entry point and host test runner. It contains older copies of some main safety fixes; do not replace current main with those versions when integrating.

This branch does not touch OTA headers, update implementation, manifests, routes, partitions, version policy, or NVS journal layout. Firmware diagnostics are a new helper plus hooks in `firmware_app.cpp`. Keep OTA's version reporting when merging; retain the diagnostic payload, first-heartbeat gate, and main's replay/timestamp/reporting protections. An OTA reboot appears as a software reset; it is not classified as a fault. Reconcile any pending command before an update using the existing OTA idle policy.

## Verification and limits

Unit tests cover freshness, clock skew, duplicate reports, restart/brownout distinction, silent-device sweeps, counters, expiration and authentication aggregation. HTTP/PostgreSQL tests exercise concurrent updates, stale unlock rejection, new-boot invalidation, late/duplicate results, unknown outcomes and admin authorization. Combined HTTP/PostgreSQL tests snapshot device, health, events and commands across rejected timestamps and boot changes, then verify accepted reboot recovery and reconnection. A unit test rechecks freshness after lock waiting. Host tests check counters, accepted/ignored/failed acknowledgements, expedited/fallback scheduling and initial/reconnect polling inhibition; existing controller/protocol tests and all four Arduino builds remain required.

Local integration verification (2026-11-12):

- 48 API unit/device HTTP/database tests, 7 provisioning tests, 2 application HTTP smoke tests and 39 reservation regressions passed; the API build passed.
- Host controller, protocol, diagnostics, door-heartbeat and combined acknowledgement/reconnect/polling tests passed.
- Web lint, TypeScript, production build and 27 browser regressions passed, preserving the merged dashboard.
- All four migrations applied from scratch. Upgrading a database initialized with main `6f74438` preserved synthetic credentials, door state/timestamps and unresolved commands, backfilled health, and produced the same schema as a fresh installation.
- ESP32 compilation was attempted using Arduino IDE’s bundled CLI and installed core 3.3.12. It stopped before source compilation because installed `ctags` 5.8-arduino11 is x86_64 and fails with `bad CPU type in executable` on this host. Compilation of all four sketches remains a pre-merge check on a compatible toolchain.

No database migration was applied to the running local application, and no hardware was activated. Serial diagnostics remain useful while network reporting is unavailable. RAM counters are lost on reboot; reset reason/boot ID provide only the next boot's evidence. Software cannot independently diagnose loose wiring, voltage drops, failed supplies, or mechanical latch position.

Events are retained without automatic deletion. Boot-event keys are also used to reject retired sessions, so do not prune them without adding a separate boot-history store. Follow-ups include a retention/pagination policy, rate limiting for unauthenticated endpoints, richer Wi-Fi reason capture, and a future reliability UI. The merged dashboard and reservation E2E features remain intact.
