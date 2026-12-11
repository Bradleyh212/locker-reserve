# Administration live updates

Deploy the device WebSocket PR before this change. Both use the same per-instance PostgreSQL notification connection. The browser opens GET /api/v1/admin/events through the existing allowlisted web origin using its httpOnly cookie. The API verifies the existing JWT, administrator role, subject and expiration. Each instance permits eight streams per administrator and 128 total. Connections end at token expiry or five minutes and send comment keepalives every fifteen seconds. Caddy's existing reverse proxy supports text/event-stream without another public listener.

Database triggers emit a small devices or inventory invalidation on commit. No private records or command payloads enter the stream. On initial connection and every reconnect, the browser fetches the authoritative snapshots. It coalesces bursts, retains the server-clock cooldown calculation, and separately renders physical state and command outcome. Each accepted snapshot schedules independent expiry for presence, reed and output. A received invalidation during a snapshot GET triggers a follow-up read when the GET settles. While disconnected the dashboard polls devices every three seconds. Inventory is refreshed on change/reconnect and every thirty seconds. Lost events need no replay. Redis remains available for its existing cache and throttling duties; stopping it cannot lose durable command or door records, and existing Redis-dependent authorization continues to fail closed.

## Staging

Use the protected deployment workflow and exact-SHA migration approval for 20261201010000_admin_events (and 20261201000000_device_wake if deploying both together). Keep ADMIN_SSE_ENABLED=false for the first deploy. Follow the [persistent staging configuration procedure](staging-cd.md#persistent-staging-wss-and-sse) to enable SSE once, and check with two signed-in admin tabs that each shows Live updates. Verify an anonymous request receives 401. Drop the browser connection, change a fixture locker in an isolated database and reconnect; both tabs should converge to the latest result with no command POST. Roll back by setting the flag false and recreating the API using the existing release. Legacy clients continue polling. A feature-only rollback does not require reversing the additive database migration.

## Benchmark

On an isolated fixture use browser DevTools Network to record a 5-minute idle trace before and after enabling SSE. Count snapshot GETs, SSE reconnects, and bytes transferred separately from command POSTs. For 100 simulated door transitions record the committed notification, receipt by EventSource and rendering of the corresponding door label. Use one host clock or record synchronization error. Report p50/p95 and the polling baseline; repeat with dropped connections, bursts and a blocked device HTTPS request. Periodic heartbeats may generate snapshots even when the door is stationary. Measure these costs before expanding the pilot.

### Reproduce the synthetic timings

Use a disposable local PostgreSQL 16 database named `locker_ci`, the CI test environment from `.github/workflows/ci.yml`, and OpenSSL. The harness binds a new TLS API to loopback and creates its own fake device, temporary CA and admin session. It rejects any other database name or non-loopback hostname. No physical device is used. For commit-to-notification timing specifically, start this disposable PostgreSQL with `track_commit_timestamp=on` before the sample insert.

```sh
cd services/api
npm ci
npx prisma generate
npx prisma migrate deploy
NODE_ENV=test RUN_REALTIME_BENCH=1 npx jest --runInBand realtime-benchmark.spec.ts
```

To measure rendering, use the web CI environment (including its loopback API URL), build the dashboard, then run `RUN_REALTIME_BENCH=1 npm run test:web -- --grep 'live invalidations'` in services/web. The Playwright fixture timestamps a simulated SSE message and the corresponding DOM mutation using the same browser clock. Run `sh firmware/scripts/run-host.sh` for the one-minute scheduling comparison.

Before the independent heartbeat fix, five loopback samples on the development Mac gave median commit-to-wake 1 ms (millisecond timestamp precision), wake-to-completed HTTPS retrieval 2.59 ms, debounced-report send to database ACK 0.82 ms, and report send to refreshed API snapshot 1.99 ms. Starting a fresh TLS connection to receiving its synchronization hint took 1.70 ms median after disconnection. A separate Chrome fixture measured 103.5 ms from SSE receipt to the rendered door, including the 100 ms UI coalescing delay. These independent measurements exclude Wi-Fi loss detection, reconnect backoff, physical debounce and staging network latency. The firmware scheduling simulation counted 12 command GETs versus 30 over one idle minute. It excludes heartbeat traffic and event-triggered fetches.

### Door reporting and presence

HTTPS heartbeats establish the device boot and report presence, output and capability. WSS reed observations update only the door. The API orders each stream by its source timestamp under the device lock. The freshness timestamp is capped at server receipt time, including for accepted skew of up to two seconds. A queued write still has to pass freshness when it applies. A valid same-boot heartbeat can return `accepted: true, doorAccepted: false` when WSS already reported the newer door. A stale or replayed heartbeat cannot renew presence. Each socket keeps one database write and at most one pending observation. Intermediate transitions may be coalesced; the stream represents the latest level. The 15-second maximum for safety freshness applies independently to presence and the door.

The dashboard reconciles SSE invalidations with an authenticated snapshot GET. A failed GET labels cached readings as last reported and disables requests. The dashboard expires each reading against the server's freshness window and retries within the three-second polling cycle. In browser DevTools, inspect the events stream and the status, timing and cancellation of the devices GET separately. An open stream alone does not confirm a successful snapshot.

The API requires the additive `20261204000000_heartbeat_observation_time` migration through the existing exact-SHA approval procedure. Existing firmware can use the API correction immediately after an approved deployment. The firmware changes add latest-sample queuing and diagnostic counters. On the next supervised test, compare the WSS sent/accepted/rejected/coalesced totals with the API's per-session totals, then compare HTTP `connect_ms` (DNS, TCP and verified TLS), `headers_after_connect_ms` (request transmission and time to response headers) and `body_ms`. Each HTTPS operation currently creates a new secure client. These measurements identify where to investigate the approximately 2.5 seconds seen on hardware. Avoid capturing request headers or credentials.

In one local run of the extended benchmark, 175 alternating WSS observations crossed PostgreSQL, SSE and a refreshed dashboard API snapshot in 5.14 ms median and 7.83 ms p95. All seven heartbeats delayed by 2.5 seconds renewed presence without overwriting a newer door during the 17.5-second sequence. A separate Chrome fixture measured 2.9 ms from a simulated SSE invalidation to the rendered door label. Both measurements start after physical debounce and exclude staging network time. On hardware, correlate a debounced edge, the accepted door timestamp and the visible change using synchronized clocks, and test browser loss separately from device loss.

### PR #38 output and door observations

Build 111 remains wire-compatible. New dashboard/WSS firmware negotiates observation protocol v2. It captures timestamps before queueing and distinguishes output records applied to the current indicator, retained in history, already delivered, or rejected. A late output edge can appear in recent activity as historical. The current output indicator uses the most recent applied observation and expires separately from the door. HTTPS heartbeats continue to report independent output and reed observations.

The GPIO sampler alone debounces the reed. During a brief bounce it retains the last stable observation at its original time. Startup or a qualified sampling gap can legitimately report UNKNOWN. A direct raw pin read still vetoes actuation immediately. ESP32 SNTP slews small corrections, and pulse timing, debounce and retry scheduling use monotonic elapsed time. The command loop sends a journaled result before starting a due heartbeat after cutoff. The server can still reconcile a late result for the original command.
