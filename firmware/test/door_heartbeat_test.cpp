#include "door_heartbeat.h"
#include "observation_clock.h"
#include <algorithm>
#include <cassert>
#include <iostream>

using namespace locker;

int main() {
  // An eight-second command GET occupies the network loop. Advance the
  // independent GPIO task for every possible edge phase within its 10 ms tick.
  unsigned minimum = 100, maximum = 0;
  unsigned minAck = 8300, maxAck = 0;
  for (unsigned phase = 0; phase < 10; ++phase) {
    DoorSensor reed;
    DoorHeartbeat reports;
    const unsigned edge = 1000 + phase;
    for (unsigned t = 0; t <= 8000; t += 10) {
      reed.sample(t < edge, t);
      if (t == 100) reports.attempted(t, DoorState::Closed, true);
      if (t >= edge) assert(!reed.canUnlock(t));
    }
    assert(reed.state(8000) == DoorState::Open && reed.sequence() == 2);
    const unsigned latency = reed.stableAt() - edge;
    assert(latency >= 50 && latency <= 59);
    minimum = std::min(minimum, latency);
    maximum = std::max(maximum, latency);
    assert(reports.due(reed.observation(8000), 8000));
    // The OPEN POST takes 300 ms. CLOSED is detected while it is in flight.
    const DoorSensor sent = reed;
    for (unsigned t = 8010; t <= 8300; t += 10) reed.sample(true, t);
    minAck = std::min(minAck, 8300 - edge);
    maxAck = std::max(maxAck, 8300 - edge);
    reports.attempted(8000, sent.state(8000), true);
    assert(reed.stableAt() == 8060 && reed.canUnlock(8300));
    assert(reports.due(reed.observation(8300), 8300));
  }
  std::cout << "8 s blocked GET: local detection " << minimum << "-" << maximum
            << " ms; simulated edge-to-OPEN ACK " << minAck << "-" << maxAck << " ms (300 ms POST)\n";

  DoorSensor reed;
  DoorHeartbeat reports;
  reed.sample(true, 0);
  reed.sample(true, 50);
  reports.attempted(50, DoorState::Closed, false);
  reports.disconnected();
  // Bounce and multiple stable transitions while disconnected. Only latest
  // stable OPEN is eligible on recovery, even after a failed prior attempt.
  for (unsigned t = 60; t <= 500; t += 10) {
    bool closed = (t == 70 || (t >= 200 && t < 300));
    reed.sample(closed, t);
    if (t < 130 || t >= 300) assert(!reed.canUnlock(t));
    if (t == 250) assert(reed.canUnlock(t));
  }
  assert(reed.sequence() == 4 && reed.state(500) == DoorState::Open);
  assert(reports.due(reed.observation(500), 500));
  reports.attempted(500, DoorState::Open, false);
  assert(!reports.due(DoorState::Closed, 5499));
  assert(reports.due(DoorState::Closed, 5500));
  reed.sample(true, 5500);
  assert(!reed.fresh(5500) && !reed.canUnlock(5500));
  reed.sample(true, 5550);
  assert(reed.canUnlock(5550));
  assert(!reed.canUnlock(5801));
  DoorSensor bouncing;
  bouncing.sample(true, 100);
  bouncing.sample(true, 150);
  bouncing.sample(false, 160);
  assert(!bouncing.canUnlock(160));
  assert(bouncing.observation(160) == DoorState::Closed && bouncing.confirmedAt() == 150);
  bouncing.sample(true, 170);
  bouncing.sample(true, 220);
  assert(bouncing.observation(220) == DoorState::Closed && bouncing.sequence() == 1);
  assert(bouncing.observation(471) == DoorState::Unknown);
  bouncing.sample(false, 480);
  assert(bouncing.observation(480) == DoorState::Unknown);
  bouncing.sample(false, 530);
  assert(bouncing.observation(530) == DoorState::Open);
  reports.attempted(220, DoorState::Closed, true);
  assert(reports.due(DoorState::Unknown, 471));
  assert(observationUtc(utcFloorMs - 1, 100, 80) == 0);
  assert(observationUtc(utcFloorMs + 1000, 5, UINT32_MAX - 4) == utcFloorMs + 990);
  std::cout << "Reconnect, bounce, coalescing and stalled-sampler checks passed\n";
}
