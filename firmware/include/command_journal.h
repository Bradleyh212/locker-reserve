#pragma once
#include "device_protocol.h"
#include <nvs.h>
#include <cstdio>
#include <cstdlib>

namespace locker {
// Single writer on the actuator task. Keep the Build 116 NVS key, namespace
// and compact JSON format. No heap-backed JSON tree in the cutoff path.
class CommandJournal {
 public:
  char id[37]{}, result[25]{}, reason[101]{};
  int64_t watermark = 0;
  bool pending = false, blocked = false, ready = false;
  uint32_t retryDelay = 0, lastAttempt = 0;

  bool begin(const char* name) {
    if (nvs_open(name, NVS_READWRITE, &handle_) != ESP_OK) return false;
    char record[capacity]{};
    size_t size = sizeof(record);
    const auto status = nvs_get_str(handle_, "journal", record, &size);
    if (status == ESP_ERR_NVS_NOT_FOUND) {
      ready = true;
      return true;
    }
    if (status != ESP_OK || !size || size > sizeof(record) || record[size - 1] ||
        strlen(record) + 1 != size) return false;

    // Accept only the full record written by this firmware and Build 116.
    // Canonical round trip also rejects partial writes, bad booleans,
    // trailing data, overflow, duplicate fields and escaped/truncated IDs.
    char stamp[17]{}, pendingText[6]{}, blockedText[6]{};
    if (sscanf(record, R"({"id":"%36[0-9a-fA-F-]","watermark":%16[0-9],"result":"%24[A-Z_]","reason":"%100[A-Z0-9_]","pending":%5[a-z],"reportBlocked":%5[a-z]})",
               id, stamp, result, reason, pendingText, blockedText) != 6) return false;
    watermark = strtoll(stamp, nullptr, 10);
    pending = !strcmp(pendingText, "true");
    blocked = !strcmp(blockedText, "true");
    char canonical[capacity];
    ready = encode(canonical) && !strcmp(record, canonical);
    return ready;
  }

  // Only a newly consumed, durably marked command may proceed to the driver.
  bool consume(const char* command, int64_t issued, const char* rejection) {
    if (!ready || pending || blocked || !protocol::commandId(command)) return false;
    if (!strcmp(id, command)) {
      pending = true;
      save();
      return false;
    }
    strcpy(id, command);
    pending = true;
    if (rejection || issued <= watermark) {
      writeOutcome("REJECTED", rejection ? rejection : "STALE_COMMAND");
      return false;
    }
    watermark = issued;
    inProgress_ = writeOutcome("UNKNOWN", "INTERRUPTED_OR_NOT_STARTED");
    return inProgress_;
  }

  // Only this boot's successful consumption permits one final write.
  // Restoring or re-delivering UNKNOWN can only resend the stored result.
  bool record(const char* value, const char* detail) {
    if (!inProgress_) return false;
    inProgress_ = false;
    return writeOutcome(value, detail);
  }

  bool stopped(bool wifiLost, bool reedLost, bool driverOk) {
    if (!driverOk) return record("UNKNOWN", "DRIVER_COMPLETION_UNCERTAIN");
    if (wifiLost) return record("FAILED", "WIFI_LOST_DURING_PULSE");
    if (reedLost) return record("FAILED", "REED_INTERLOCK_DURING_PULSE");
    return record("OUTPUT_PULSE_COMPLETED", "LOCAL_DEADLINE_REACHED");
  }

  void reported(int status, bool accepted, uint32_t now) {
    if (!ready || !pending || blocked || inProgress_) return;
    if (status == 200 && accepted) {
      // Receipt of the report never resolves an UNKNOWN physical outcome.
      pending = false;
      retryDelay = 0;
      if (!save()) pending = true;
    } else if (protocol::terminalReportStatus(status)) {
      blocked = true;
      save();
    } else {
      lastAttempt = now;
      retryDelay = retryDelay ? protocol::nextRetryDelay(retryDelay) : 2000;
    }
  }

 private:
  bool inProgress_ = false;
  bool writeOutcome(const char* value, const char* detail) {
    if (!ready || !pending || blocked) return false;
    if (strlen(value) >= sizeof(result) || strlen(detail) >= sizeof(reason)) {
      ready = false;
      return false;
    }
    strcpy(result, value);
    strcpy(reason, detail);
    return save();
  }

  static constexpr size_t capacity = 320;
  nvs_handle_t handle_{};
  bool encode(char (&record)[capacity]) const {
    const bool completed = !strcmp(result, "OUTPUT_PULSE_COMPLETED");
    const bool deadline = !strcmp(reason, "LOCAL_DEADLINE_REACHED");
    if (completed != deadline) return false;
    if (!protocol::commandId(id) || watermark < 0 || watermark > 253402300799999LL ||
        (blocked && !pending) || (!watermark && strcmp(result, "REJECTED")) ||
        (!completed && strcmp(result, "UNKNOWN") &&
         strcmp(result, "REJECTED") && strcmp(result, "FAILED")) ||
        !reason[0] || strspn(reason, "ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789") != strlen(reason)) return false;
    const int n = snprintf(record, capacity,
      R"({"id":"%s","watermark":%lld,"result":"%s","reason":"%s","pending":%s,"reportBlocked":%s})",
      id, (long long)watermark, result, reason, pending ? "true" : "false", blocked ? "true" : "false");
    return n > 0 && size_t(n) < capacity;
  }

  bool save() {
    char record[capacity], verified[capacity];
    size_t size = sizeof(verified);
    ready = ready && encode(record) && nvs_set_str(handle_, "journal", record) == ESP_OK &&
      nvs_commit(handle_) == ESP_OK && nvs_get_str(handle_, "journal", verified, &size) == ESP_OK &&
      size == strlen(record) + 1 && !memcmp(record, verified, size);
    return ready;
  }
};
}
