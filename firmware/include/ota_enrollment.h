#pragma once
#include <cstdint>

namespace locker::enrollment {
// ESP-IDF esp_ota_img_states_t on the pinned classic ESP32.
enum State : std::uint32_t { New, Pending, Valid, Invalid, Aborted, Undefined = UINT32_MAX };
struct Entry {
  std::uint32_t seq, state;
  bool erased, crcOk;
};
enum class Decision { Block, Trial, Ready };

inline Decision decide(const Entry (&entries)[2], unsigned slot, std::uint32_t sdkState,
                       bool hasHealthReceipt) {
  if (slot > 1) return Decision::Block;
  int active = -1;
  for (int i = 0; i < 2; ++i) {
    const auto& e = entries[i];
    if (e.erased) continue;
    if (!e.crcOk || e.seq == 0 || e.seq == UINT32_MAX || e.state > Aborted)
      return Decision::Block;
    // IDF's state lookup uses the first CRC-valid entry for a slot.
    if (i && !entries[0].erased && (entries[0].seq % 2 == e.seq % 2))
      return Decision::Block;
    if (e.state != Invalid && e.state != Aborted &&
        (active < 0 || e.seq > entries[active].seq)) active = i;
  }
  if (active < 0) return Decision::Block;
  const auto& other = entries[1 - active];
  if (!other.erased && (other.state == New || other.state == Pending)) return Decision::Block;
  const auto& e = entries[active];
  if ((e.seq - 1) % 2 != slot || e.state != sdkState) return Decision::Block;
  if (e.state == Pending) return Decision::Trial;
  return e.state == Valid && hasHealthReceipt ? Decision::Ready : Decision::Block;
}
}
