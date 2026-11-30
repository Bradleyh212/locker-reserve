#include "bench_pulse.h"
#include "device_protocol.h"
#include "fake_lock_output.h"
#include <cassert>
#include <iostream>

int main() {
  using namespace locker;
  // Verify the exact symbols passed to RMT for every supported duration, including
  // the boundaries between symbols. Both HIGH phases must fit a 15-bit field.
  struct Symbol { unsigned duration0, duration1, level0, level1; };
  Symbol data[bench::MAX_SYMBOLS]{};
  assert(!bench::waveform(0, data));
  assert(!bench::waveform(5001, data));
  for (unsigned ms = 1; ms <= HARD_MAX_PULSE_MS; ++ms) {
    const auto count = bench::waveform(ms, data);
    assert(count && count <= bench::MAX_SYMBOLS);
    unsigned ticks = 0;
    for (size_t i = 0; i < count; ++i) {
      assert(data[i].level0 && data[i].level1);
      assert(data[i].duration0 && data[i].duration0 <= 32767);
      assert(data[i].duration1 && data[i].duration1 <= 32767);
      ticks += data[i].duration0 + data[i].duration1;
    }
    assert(ticks == ms * 1000);
  }

  bench::Permit permit;
  assert(!permit.consume(1, 10000, 200, 200));
  permit.arm(10, 10000);
  assert(!permit.consume(11, 9999, 200, 200)); // queued before arm
  permit.arm(10, 10000);
  assert(!permit.consume(11, 10000, 200, 200)); // ordering ambiguous within same millisecond
  permit.arm(10, 10000);
  assert(!permit.consume(11, 10001, 199, 200));
  permit.arm(10, 10000);
  assert(!permit.consume(30010, 10001, 200, 200));
  permit.arm(10, 10000);
  permit.clear(); // lost Wi-Fi / contact
  assert(!permit.consume(11, 10001, 200, 200));
  permit.arm(10, 10000);
  assert(permit.consume(11, 10001, 200, 200));
  assert(!permit.consume(12, 10001, 200, 200)); // duplicate never gets a second grant

  for (int requested : {-1, 0, 1, 200, 500, 1000, 4999, 5000, 5001}) {
    permit.arm(10, 10000);
    assert(permit.consume(11, 10001, requested, 5000, true) ==
           (requested >= 1 && requested <= 5000));
    assert(!permit.consume(12, 10001, requested, 5000, true));
  }
  // A fresh staging grant drives the requested duration, including sub-maximum pulses.
  for (unsigned requested : {200u, 500u, 1000u, 5000u}) {
    FakeLockOutput output;
    Locker staging(output, 5000);
    permit.arm(0, 10000);
    assert(permit.consume(29999, 10001, requested, 5000, true));
    assert(staging.requestPulse(requested, 29999) == PulseResult::Started);
    staging.tick(29999 + requested - 1);
    assert(output.active());
    staging.tick(29999 + requested);
    assert(!output.active() && output.activationCount() == 1);
    permit.arm(0, 10000);
    assert(!permit.consume(30000, 10001, requested, 5000, true));
  }

  FakeLockOutput pin;
  Locker controller(pin, 200);
  assert(controller.requestPulse(200, 0) == PulseResult::Started);
  assert(controller.requestPulse(200, 10) == PulseResult::Busy);
  controller.stop(); // interruption
  assert(!pin.active() && pin.activationCount() == 1);
  assert(controller.requestPulse(200, 50) == PulseResult::Started);
  Locker rebooted(pin, 200);
  assert(!pin.active() && rebooted.outputState() == OutputState::Inactive);
  bench::Permit afterReset;
  assert(!afterReset.consume(0, 10001, 200, 200));
  // A consumed issue watermark restored from the command journal rejects replay even after rearming.
  assert(protocol::rejection(true, true, 10001, 19000, 11000, 10001, true));
  assert(pin.activationCount() == 2);
  std::cout << "PASS bench authorization, replay, interruption/reset and all 5000 waveforms\n";
}
