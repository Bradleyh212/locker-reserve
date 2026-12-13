#pragma once
#include <cstdint>
namespace locker::live {
// IDF can deliver a single FIN text frame in several transport reads.
// Never interpret a prefix as a wake, capability or output receipt.
template<class Read>
bool completeText(char (&frame)[24], int received, int expected, Read read) {
  if (received <= 0 || received > expected || expected > int(sizeof(frame))) return false;
  while (received < expected) {
    const int n = read(frame + received, expected - received);
    if (n <= 0 || n > expected - received) return false;
    received += n;
  }
  return true;
}

inline uint32_t nextBackoff(uint32_t delay) {
  return delay < 16000 ? delay * 2 : 30000;
}

inline bool resultDue(bool pending, bool storageReady, bool blocked,
                      std::uint32_t elapsed, std::uint32_t retryDelay) {
  return pending && storageReady && !blocked && elapsed >= retryDelay;
}
// The recovery interval stays below the ten-second command lifetime.
inline bool pollDue(std::uint32_t elapsed, bool connected, bool pendingResult, bool hint) {
  return hint || elapsed >= (connected && !pendingResult ? 5000U : 2000U);
}
}
