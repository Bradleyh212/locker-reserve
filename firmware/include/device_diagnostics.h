#pragma once
#include <cstdint>
#include <climits>
#include <atomic>
#include <cstring>

namespace locker {
class LinkEvents {
 public:
  void lost() { ++generation_; }
  uint32_t generation() const { return generation_.load(); }
  // The loop consumes events. WSS only reads the generation counter.
  bool interrupted() const { return seen_ != generation(); }
  bool consume() {
    const auto current = generation();
    const bool changed = current != seen_;
    seen_ = current;
    return changed;
  }
 private:
  uint32_t seen_ = 0;
  std::atomic<uint32_t> generation_{0};
};

// Only for GET /v1/device/firmware/next. Keep the actual HTTP status and
// count all other denials (including generic 403s) as failures.
inline bool isClosedManifest(int status, const char* message) {
  return status == 403 && message && !std::strcmp(message, "Firmware OTA is disabled");
}


// RAM-only counters for a single boot. No flash writes or network work in this helper.
struct DeviceDiagnostics {
  uint32_t wifiDisconnects = 0;
  uint32_t communicationFailures = 0;
  bool connected = false;
  bool heartbeatAccepted = false;
  static void increment(uint32_t& value) { if (value < INT32_MAX) ++value; }
  void observeWifi(bool nowConnected) {
    if (connected && !nowConnected) increment(wifiDisconnects);
    connected = nowConnected;
    if (!connected) heartbeatAccepted = false;
  }
  void acknowledgeHeartbeat(int status, bool accepted, bool ignored) {
    heartbeatAccepted = status == 200 && accepted && !ignored;
  }
  bool canPoll(bool storageReady) const {
    return connected && heartbeatAccepted && storageReady;
  }
  int observeHttp(int status) {
    if (status < 200 || status >= 300) increment(communicationFailures);
    return status;
  }
};
}
