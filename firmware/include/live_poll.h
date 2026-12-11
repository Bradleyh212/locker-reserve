#pragma once
#include <cstdint>
namespace locker::live {
inline bool resultDue(bool pending, bool storageReady, bool blocked,
                      std::uint32_t elapsed, std::uint32_t retryDelay) {
  return pending && storageReady && !blocked && elapsed >= retryDelay;
}
// The recovery interval stays below the ten-second command lifetime.
inline bool pollDue(std::uint32_t elapsed, bool connected, bool pendingResult, bool hint) {
  return hint || elapsed >= (connected && !pendingResult ? 5000U : 2000U);
}
}
