#include "live_poll.h"
#include <cassert>
#include <cstdio>
#include <initializer_list>
int main() {
  using locker::live::resultDue;
  assert(resultDue(true, true, false, 0, 0));
  assert(!resultDue(true, true, false, 1999, 2000));
  assert(resultDue(true, true, false, 2000, 2000));
  assert(!resultDue(true, false, false, 2000, 0));
  assert(!resultDue(true, true, true, 2000, 0));

  using locker::live::pollDue;
  assert(!pollDue(1999, false, false, false));
  assert(pollDue(2000, false, false, false));
  assert(pollDue(0, true, false, true));
  assert(!pollDue(4999, true, false, false));
  assert(pollDue(5000, true, false, false));
  assert(pollDue(2000, true, true, false));
  for (bool connected : {false, true}) {
    unsigned last = 0, requests = 0;
    for (unsigned now = 0; now <= 60000; now += 10) {
      if (pollDue(now - last, connected, false, false)) { ++requests; last = now; }
    }
    assert(requests == (connected ? 12U : 30U));
    std::printf("60 s idle scheduling simulation: socket %s, %u HTTPS command polls\n",
                connected ? "connected" : "disconnected", requests);
  }
}
