#pragma once
#include "command_journal.h"
#include "locker.h"

namespace locker {
// The loop owns the entire active -> inactive transition. The capture callback
// only samples the edge time. Defer queues, logs and requests until after save.
template<class Driver, class Capture>
bool servicePulse(Locker& actuator, Driver& output, CommandJournal& journal,
                  uint32_t now, bool wifiLost, bool reedLost, Capture captureLow) {
  if (actuator.outputState() != OutputState::Active) return false;
  if (wifiLost || reedLost) actuator.stop();
  else actuator.tick(now);
  if (actuator.outputState() == OutputState::Active) return false;

  captureLow();
  // Early stops already disconnected the pad. Never block their journal
  // write on an internal waveform which could have seconds left to run.
  const bool driverOk = wifiLost || reedLost ? output.healthy() : output.finish();
  journal.stopped(wifiLost, reedLost, driverOk);
  return true;
}
}
