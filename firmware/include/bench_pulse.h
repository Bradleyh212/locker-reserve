#pragma once
#include "locker.h"
#include <cstddef>

namespace locker::bench {
// A USB authorization applies to one new API command of exactly this duration.
// RAM only: boot, disconnect or consumption requires the operator to arm again.
class Permit {
 public:
  void clear() { armed_ = false; }
  void arm(std::uint64_t monotonicMs, std::int64_t utcMs) {
    armed_ = true;
    armedAt_ = monotonicMs;
    utcAt_ = utcMs;
  }
  bool consume(std::uint64_t now, std::int64_t issued, int requested, int configured,
               bool allowShorter = false) {
    const bool allowed = armed_ && now - armedAt_ < 30000 && issued > utcAt_ &&
      requested > 0 && (allowShorter ? requested <= configured : requested == configured) && configured > 0 && configured <= static_cast<int>(HARD_MAX_PULSE_MS);
    clear();
    return allowed;
  }
 private:
  bool armed_ = false;
  std::uint64_t armedAt_ = 0;
  std::int64_t utcAt_ = 0;
};

// ESP32 RMT at 1 MHz. Each symbol has two nonzero 15-bit HIGH phases,
// then the transmitter returns LOW at end of transmission, without loop().
constexpr std::size_t MAX_SYMBOLS = (HARD_MAX_PULSE_MS + 59) / 60;
template<class Symbol>
std::size_t waveform(std::uint32_t ms, Symbol (&data)[MAX_SYMBOLS]) {
  if (!ms || ms > HARD_MAX_PULSE_MS) return 0;
  std::size_t count = 0;
  while (ms) {
    const auto part = ms > 60 ? 60 : ms;
    auto& symbol = data[count++];
    symbol.level0 = symbol.level1 = 1;
    symbol.duration0 = symbol.duration1 = part * 500;
    ms -= part;
  }
  return count;
}
}
