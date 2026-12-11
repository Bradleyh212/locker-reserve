#pragma once
#include <cstdint>

namespace locker {
constexpr std::int64_t utcFloorMs = 1767225600000LL;

// Convert a recent monotonic sample to UTC, including across millis() wrap.
// Capture UTC at production time. Queuing or reconnecting must never re-date it.
inline std::int64_t observationUtc(std::int64_t utcNow, std::uint32_t now,
                                   std::uint32_t sampledAt) {
  if (utcNow < utcFloorMs) return 0;
  return utcNow - (now - sampledAt);
}
}
