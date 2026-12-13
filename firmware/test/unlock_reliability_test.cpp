#include "bench_gpio_output.h"
#include "pulse_completion.h"
#include "device_diagnostics.h"
#include "door_heartbeat.h"
#include "live_poll.h"
#include <cassert>
#include <iostream>

using namespace locker;
constexpr int64_t epoch = 1797000000000LL;
constexpr char first[] = "00000000-0000-4000-8000-000000000001";
constexpr char second[] = "00000000-0000-4000-8000-000000000002";

static CommandJournal reboot() {
  CommandJournal journal;
  assert(journal.begin("fixture"));
  return journal;
}

static void recovery() {
  // Literal record from the Build 116 serializer with synthetic values.
  const std::string legacy = R"({"id":"00000000-0000-4000-8000-000000000001","watermark":1797000000000,"result":"UNKNOWN","reason":"INTERRUPTED_OR_NOT_STARTED","pending":true,"reportBlocked":false})";
  mock::durable.clear();
  auto journal = reboot();
  assert(journal.consume(first, epoch, nullptr));
  assert(mock::durable == legacy);
  // Lose RAM and the peripheral after ACTIVE, before the final write.
  {
    bench::GpioOutput output;
    Locker actuator(output, HARD_MAX_PULSE_MS);
    assert(output.prepare() && actuator.requestPulse(5000, mock::now) == PulseResult::Started);
    assert(mock::routed && mock::inFlight && mock::durable == legacy);
  }
  mock::routed = mock::inFlight = false;
  const int starts = mock::starts;
  journal = reboot();
  assert(journal.pending && journal.watermark == epoch && !strcmp(journal.result, "UNKNOWN"));
  assert(!journal.stopped(false, false, true) && mock::durable == legacy);
  assert(!journal.consume(second, epoch + 60000, nullptr));
  journal.reported(200, true, 0);
  journal = reboot();
  assert(!journal.pending && !strcmp(journal.result, "UNKNOWN"));
  assert(!journal.consume(first, epoch, "STALE_COMMAND"));
  assert(journal.pending && !strcmp(journal.reason, "INTERRUPTED_OR_NOT_STARTED"));
  assert(!mock::routed && mock::starts == starts);
  journal.reported(409, false, 1);
  journal = reboot();
  assert(journal.blocked && journal.pending && !journal.consume(second, epoch + 60000, nullptr));

  for (const auto& corrupt : {legacy.substr(0, legacy.size()-1), legacy + "x", std::string(500, 'x'),
       legacy.substr(0, legacy.find(",\"pending\"")) + "}", std::string("{}"),
       std::string(legacy).replace(legacy.find("UNKNOWN"), 7, "OUTPUT_PULSE_COMPLETED"),
       std::string(legacy).replace(legacy.find("true"), 4, "null")}) {
    mock::durable = corrupt;
    CommandJournal bad;
    assert(!bad.begin("fixture") && !bad.consume(first, epoch, nullptr));
  }
  mock::durable = legacy;
  mock::failRead = true;
  CommandJournal unreadable;
  assert(!unreadable.begin("fixture") && !unreadable.ready);
  mock::failRead = false;
  for (auto* fault : {&mock::failWrite, &mock::failCommit, &mock::mismatch}) {
    mock::durable.clear();
    journal = reboot();
    *fault = true;
    assert(!journal.consume(first, epoch, nullptr) && !journal.ready);
    *fault = false;
  }
  mock::durable.clear();
  journal = reboot();
  assert(journal.consume(first, epoch, nullptr));
  mock::failCommit = true;
  assert(!journal.stopped(false, false, true));
  assert(!live::resultDue(journal.pending, journal.ready, journal.blocked, 1000, 0));
  mock::failCommit = false;
  journal = reboot();
  assert(!strcmp(journal.result, "UNKNOWN") && journal.pending);
  // A receipt that cannot be persisted leaves the original report retryable.
  mock::failWrite = true;
  journal.reported(200, true, 0);
  assert(!journal.ready && journal.pending);
  mock::failWrite = false;
  journal = reboot();
  assert(journal.pending && !strcmp(journal.reason, "INTERRUPTED_OR_NOT_STARTED"));
}

static void consecutive() {
  mock::durable.clear();
  auto journal = reboot();
  bench::GpioOutput output;
  Locker actuator(output, HARD_MAX_PULSE_MS);
  LinkEvents link;
  mock::now = UINT32_MAX - 2500;
  const int before = mock::starts, released = mock::releases;
  const int transient[] = {-1, 408, 429, 500, 200};
  // 48 simulated hours. Each iteration is a distinct supervised request,
  // spaced one minute apart. No retry can call requestPulse.
  for (int i = 1; i <= 2880; ++i) {
    const int64_t issued = epoch + i * 60000LL;
    char id[37];
    snprintf(id, sizeof(id), "00000000-0000-4000-8000-%012d", i);
    assert(!protocol::rejection(true, true, issued, issued+10000, issued, journal.watermark, true));
    assert(journal.consume(id, issued, nullptr));
    assert(output.prepare() && !output.finish());
    assert(actuator.requestPulse(5000, mock::now) == PulseResult::Started);
    const bool offline = i % 19 == 0, reed = i % 23 == 0;
    const auto start = mock::now;
    mock::now += offline || reed ? 15 : 4999;
    int edges = 0;
    const int writes = mock::commits;
    auto capture = [&]() {
      assert(!mock::routed && mock::commits == writes);
      ++edges;
    };
    assert(!servicePulse(actuator, output, journal, mock::now, false, false, capture));
    assert(mock::routed && !journal.consume(id, issued, nullptr));
    assert(!output.startPulse(5000) && !output.finish());
    journal.reported(200, true, mock::now);
    assert(journal.pending && !strcmp(journal.result, "UNKNOWN"));
    if (offline) link.lost(); // loss and reconnect between two loop passes
    const bool lost = link.consume();
    if (!lost && !reed) ++mock::now;
    assert(servicePulse(actuator, output, journal, mock::now, lost, reed, capture));
    assert(!servicePulse(actuator, output, journal, mock::now, lost, reed, capture));
    assert(edges == 1 && mock::commits == writes + 1 && journal.ready && journal.pending);
    assert(!mock::routed && actuator.outputState() == OutputState::Inactive);
    if (lost || reed) {
      assert(mock::inFlight && !output.prepare() && !output.startPulse(5000));
      output.drainStopped(start + 4999);
      assert(mock::inFlight && !mock::routed);
      mock::now = start + 5000;
      output.drainStopped(mock::now);
    }
    assert(!mock::inFlight && mock::starts == before + i && mock::releases == released + i);
    assert(!strcmp(journal.result, lost || reed ? "FAILED" : "OUTPUT_PULSE_COMPLETED"));
    assert(!journal.stopped(false, false, true) && !output.finish());
    if (i % 7 == 0) journal = reboot();
    const auto durable = mock::durable;
    // Include clean consecutive completions and lost responses. Advance the
    // clock through every retry while leaving at least 30 seconds of rest.
    for (int retry = 0; retry < i % 4; ++retry) {
      journal.reported(transient[(i + retry) % 5], false, mock::now);
      assert(journal.pending && mock::durable == durable && !journal.blocked);
      mock::now += journal.retryDelay;
      const auto elapsed = mock::now - journal.lastAttempt;
      assert(!live::resultDue(true, true, false, elapsed - 1, journal.retryDelay));
      assert(live::resultDue(true, true, false, elapsed, journal.retryDelay));
    }
    assert(mock::now - start <= 30000);
    journal.reported(200, true, mock::now);
    assert(!journal.pending && journal.ready && !journal.retryDelay);
    assert(!journal.consume(id, issued, nullptr)); // redelivery after a lost response
    journal.reported(200, true, mock::now);
    assert(journal.watermark == issued && !journal.pending);
    mock::now = start + 60000;
  }
  const auto watermark = journal.watermark;
  assert(!journal.consume(first, epoch, nullptr));
  assert(journal.watermark == watermark && !strcmp(journal.reason, "STALE_COMMAND"));
  for (uint32_t expected : {2000U, 4000U, 8000U, 16000U, 32000U, 60000U, 60000U}) {
    journal.reported(-1, false, mock::now);
    assert(journal.ready && journal.pending && journal.retryDelay == expected);
    mock::now += expected;
  }
  assert(mock::starts == before + 2880);
}

static void uncertainDriver() {
  for (bool* fault : {&mock::timeout, &mock::disableError, &mock::missingEvent, &mock::shortEvent, &mock::gpioError}) {
    mock::durable.clear();
    auto journal = reboot();
    bench::GpioOutput output;
    Locker actuator(output, 5000);
    assert(journal.consume(first, epoch, nullptr) && output.prepare());
    assert(actuator.requestPulse(5000, mock::now) == PulseResult::Started);
    *fault = true;
    assert(servicePulse(actuator, output, journal, mock::now + 5000, false, false, []() {}));
    assert(!output.healthy() && !mock::routed);
    assert(!output.prepare() && !output.startPulse(5000));
    assert(!journal.stopped(false, false, true));
    journal = reboot();
    assert(journal.pending && !strcmp(journal.result, "UNKNOWN"));
    assert(!strcmp(journal.reason, "DRIVER_COMPLETION_UNCERTAIN"));
    *fault = mock::inFlight = false;
  }
}

static void callbackOrdering() {
  // Exercise publication before the wait and after a failed finish. The
  // ordinary consecutive test delivers the callback during the wait.
  for (bool timeout : {true, false}) {
    mock::durable.clear();
    auto journal = reboot();
    bench::GpioOutput output;
    Locker actuator(output, 5000);
    assert(journal.consume(first, epoch, nullptr) && output.prepare());
    assert(actuator.requestPulse(5000, mock::now) == PulseResult::Started);
    mock::now += 5000;
    mock::deliverDone();
    assert(servicePulse(actuator, output, journal, mock::now, false, false, []() {}));
    assert(output.healthy() && !strcmp(journal.result, "OUTPUT_PULSE_COMPLETED"));
    journal.reported(200, true, mock::now);

    // Same length, so a stale count would incorrectly authorize success.
    // Also inject a queue-only success as a defensive cross-core simulation.
    mock::now += 55000;
    assert(journal.consume(second, epoch + 60000, nullptr) && output.prepare());
    assert(actuator.requestPulse(5000, mock::now) == PulseResult::Started);
    const int starts = mock::starts, releases = mock::releases;
    mock::timeout = timeout;
    mock::missingEvent = true;
    mock::now += 5000;
    assert(servicePulse(actuator, output, journal, mock::now, false, false, []() {}));
    assert(!mock::routed && !output.healthy() && !mock::eventSent);
    assert(journal.ready && journal.pending && !strcmp(journal.result, "UNKNOWN"));
    const auto saved = mock::durable;
    mock::timeout = mock::missingEvent = false;
    mock::deliverDone(); // The quarantined driver and callback target still exist.
    output.drainStopped(mock::now + 100);
    assert(!output.finish() && !output.prepare() && !output.startPulse(5000));
    assert(mock::starts == starts && mock::releases == releases && !mock::routed);
    assert(mock::durable == saved && !strcmp(reboot().result, "UNKNOWN"));
    mock::inFlight = false; // End the simulated boot.
  }
}

static void cutoffInterruption() {
  // Even at the deadline the interlock wins. A subsequent idle drain
  // cannot replace the failed outcome or submit another waveform.
  for (bool wifi : {true, false}) {
    mock::durable.clear();
    auto journal = reboot();
    bench::GpioOutput output;
    Locker actuator(output, 5000);
    assert(journal.consume(first, epoch, nullptr) && output.prepare());
    assert(actuator.requestPulse(5000, mock::now) == PulseResult::Started);
    const int starts = mock::starts;
    assert(servicePulse(actuator, output, journal, mock::now + 5000, wifi, !wifi, []() {}));
    assert(!mock::routed && mock::inFlight && !strcmp(journal.result, "FAILED"));
    const auto saved = mock::durable;
    mock::timeout = true;
    output.drainStopped(mock::now + 5001);
    assert(!output.healthy() && !output.startPulse(5000) && !output.prepare());
    assert(!journal.stopped(false, false, true) && mock::durable == saved);
    assert(mock::starts == starts && !mock::routed);
    mock::timeout = mock::inFlight = false;
  }
}

static void network() {
  DeviceDiagnostics health;
  LinkEvents events;
  DoorHeartbeat heartbeat;
  health.observeWifi(true);
  health.acknowledgeHeartbeat(200, true, false);
  heartbeat.attempted(100, DoorState::Closed, true);
  const auto session = events.generation();
  events.lost();
  assert(events.interrupted() && events.generation() != session && events.consume());
  assert(!events.consume());
  health.observeWifi(false);
  heartbeat.disconnected();
  health.observeWifi(true);
  assert(!health.canPoll(true) && heartbeat.due(DoorState::Closed, 101));
  health.acknowledgeHeartbeat(200, true, false);
  assert(health.canPoll(true));
  assert(isClosedManifest(403, "Firmware OTA is disabled"));
  assert(!isClosedManifest(403, "Forbidden") && !isClosedManifest(401, "Firmware OTA is disabled"));
  unsigned delay = 1000;
  for (int i = 0; i < 100; ++i) delay = live::nextBackoff(delay);
  assert(delay == 30000);
  for (std::string frame : {"out:a:12345", "output_v2", "wake", "ota_available"}) {
    char buf[24]{};
    buf[0] = frame[0];
    int next = 1;
    assert(live::completeText(buf, 1, frame.size(), [&](char* dst, int) {
      *dst = frame[next++]; return 1;
    }));
    assert(frame == buf);
    assert(!live::completeText(buf, 1, frame.size(), [](char*, int) { return 0; }));
    assert(!live::completeText(buf, 1, 25, [](char*, int) { return 1; }));
  }
}

int main() {
  recovery();
  consecutive();
  uncertainDriver();
  callbackOrdering();
  cutoffInterruption();
  network();
  std::cout << "PASS 2880 commands, callback ordering, cutoff, interlocks, reconnect, receipt retries and NVS recovery\n";
}
