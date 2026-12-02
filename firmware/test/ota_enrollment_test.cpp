#include <initializer_list>
#include "ota_enrollment.h"
#include "ota_policy.h"
#include <cassert>

using namespace locker::enrollment;
int main() {
  const Entry blank{UINT32_MAX, Undefined, true, false};
  Entry e[2] = {{1, Undefined, false, true}, {1, New, false, true}};
  // The reported two CRC-valid entries. Neither repeated boot nor an old
  // receipt may select either side of this ambiguity for validation.
  for (int reset = 0; reset < 10; ++reset)
    assert(decide(e, 0, Undefined, true) == Decision::Block);
  e[0].state = Valid;
  assert(decide(e, 0, Valid, true) == Decision::Block);
  e[1] = blank;
  for (auto state : {New, Undefined, Invalid, Aborted}) {
    e[0].state = state;
    assert(decide(e, 0, state, true) == Decision::Block);
  }
  e[0] = blank;
  assert(decide(e, 0, Valid, true) == Decision::Block);
  e[0] = {1, Pending, false, true};
  assert(decide(e, 0, Pending, false) == Decision::Trial);
  assert(decide(e, 1, Pending, false) == Decision::Block);
  assert(decide(e, 0, Valid, false) == Decision::Block);
  e[0].crcOk = false;
  assert(decide(e, 0, Pending, false) == Decision::Block);
  e[0].crcOk = true;
  // First trial interrupted after receipt write but before marking VALID.
  e[0].state = Aborted;
  assert(decide(e, 0, Aborted, true) == Decision::Block);
  e[0].state = Valid;
  assert(decide(e, 0, Valid, false) == Decision::Block);
  assert(decide(e, 0, Valid, true) == Decision::Ready);
  // A later wireless trial must pass its own gate. Simulate IDF rejection
  // and the subsequent boot of the previously confirmed application.
  e[1] = {2, Pending, false, true};
  assert(decide(e, 1, Pending, false) == Decision::Trial);
  assert(decide(e, 0, Valid, true) == Decision::Block);
  assert(locker::healthGate(locker::OTA_HEALTH_TIMEOUT_MS, {true,true,true,false})
         == locker::HealthState::Unhealthy);
  for (auto failure : {Invalid, Aborted}) {
    e[1].state = failure;
    assert(decide(e, 0, Valid, true) == Decision::Ready);
    assert(decide(e, 1, failure, false) == Decision::Block);
  }
  e[1].state = Valid;
  assert(decide(e, 1, Valid, true) == Decision::Ready);
}
