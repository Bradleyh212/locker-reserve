#pragma once
#include "locker.h"
namespace locker {
// Preserve the last debounced observation across communication gaps. Freshness
// is a separate authorization condition, not a reason to erase contact state.
class DoorSensor {
 public:
  void sample(bool closed, std::uint32_t now) {
    if (!initialized_ || now - sampledAt_ > 250 || closed != rawClosed_) {
      changedAt_ = now;
      settling_ = true;
    }
    initialized_ = true;
    rawClosed_ = closed;
    sampledAt_ = now;
    if (now - changedAt_ >= 50) {
      const auto next = closed ? DoorState::Closed : DoorState::Open;
      if (next != stable_) {
        stable_ = next;
        edgeAt_ = changedAt_;
        stableAt_ = now;
        ++sequence_;
      }
      settling_ = false;
      confirmedAt_ = now;
    }
  }
  DoorState state(std::uint32_t) const { return stable_; }
  // During normal debounce, retain the previous observation at its original
  // time. This display observation never substitutes for the raw safety veto.
  DoorState observation(std::uint32_t now) const {
    return now - confirmedAt_ <= 250 ? stable_ : DoorState::Unknown;
  }
  std::uint32_t confirmedAt() const { return confirmedAt_; }
  std::uint32_t sampledAt() const { return sampledAt_; }
  std::uint32_t edgeAt() const { return edgeAt_; }
  std::uint32_t stableAt() const { return stableAt_; }
  std::uint32_t sequence() const { return sequence_; }
  bool fresh(std::uint32_t now) const {
    return initialized_ && !settling_ && now - sampledAt_ <= 250;
  }
  bool canUnlock(std::uint32_t now) const {
    return fresh(now) && rawClosed_ && stable_ == DoorState::Closed;
  }
 private:
  bool initialized_ = false, settling_ = true, rawClosed_ = false;
  DoorState stable_ = DoorState::Unknown;
  std::uint32_t edgeAt_ = 0, stableAt_ = 0, sequence_ = 0;
  std::uint32_t confirmedAt_ = 0;
  std::uint32_t changedAt_ = 0, sampledAt_ = 0;
};
}
