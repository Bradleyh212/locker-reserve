#!/bin/sh
set -eu

firmware_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
mkdir -p "$firmware_dir/build"
compiler=${CXX:-c++}

"$compiler" -std=c++17 -Wall -Wextra -Werror -pedantic   -I"$firmware_dir/include" -I"$firmware_dir/sim"   "$firmware_dir/src/locker.cpp" "$firmware_dir/test/locker_test.cpp"   -o "$firmware_dir/build/locker-tests"
"$firmware_dir/build/locker-tests"

"$compiler" -std=c++17 -Wall -Wextra -Werror -pedantic   -I"$firmware_dir/include" -I"$firmware_dir/sim"   "$firmware_dir/src/locker.cpp" "$firmware_dir/sim/main.cpp"   -o "$firmware_dir/build/locker-sim"
"$firmware_dir/build/locker-sim"

"$compiler" -std=c++17 -Wall -Wextra -Werror -pedantic -I"$firmware_dir/include" \
  "$firmware_dir/test/device_protocol_test.cpp" -o "$firmware_dir/build/device-protocol-tests"
"$firmware_dir/build/device-protocol-tests"

"$compiler" -std=c++17 -Wall -Wextra -Werror -pedantic -I"$firmware_dir/include" \
  "$firmware_dir/test/device_diagnostics_test.cpp" -o "$firmware_dir/build/device-diagnostics-tests"
"$firmware_dir/build/device-diagnostics-tests"

"$compiler" -std=c++17 -Wall -Wextra -Werror -pedantic -I"$firmware_dir/include" \
  "$firmware_dir/test/door_heartbeat_test.cpp" -o "$firmware_dir/build/door-heartbeat-tests"
"$firmware_dir/build/door-heartbeat-tests"

"$compiler" -std=c++17 -Wall -Wextra -Werror -pedantic -I"$firmware_dir/include" \
  "$firmware_dir/test/device_heartbeat_test.cpp" -o "$firmware_dir/build/device-heartbeat-tests"
"$firmware_dir/build/device-heartbeat-tests"

"$compiler" -std=c++17 -Wall -Wextra -Werror -pedantic -I"$firmware_dir/include" "$firmware_dir/test/ota_policy_test.cpp" -o "$firmware_dir/build/ota-policy-tests"
"$firmware_dir/build/ota-policy-tests"

"$compiler" -std=c++17 -Wall -Wextra -Werror -pedantic -I"$firmware_dir/include" \
  -I"$firmware_dir/sim" "$firmware_dir/src/locker.cpp" "$firmware_dir/test/bench_pulse_test.cpp" \
  -o "$firmware_dir/build/bench-pulse-tests"
"$firmware_dir/build/bench-pulse-tests"

"$compiler" -std=c++17 -Wall -Wextra -Werror -pedantic -I"$firmware_dir/include" \
  "$firmware_dir/test/live_poll_test.cpp" -o "$firmware_dir/build/live-poll-tests"
"$firmware_dir/build/live-poll-tests"

"$compiler" -std=c++17 -Wall -Wextra -Werror -pedantic -I"$firmware_dir/include" \
  "$firmware_dir/test/ota_enrollment_test.cpp" -o "$firmware_dir/build/ota-enrollment-tests"
"$firmware_dir/build/ota-enrollment-tests"

"$compiler" -std=c++17 -Wall -Wextra -Werror -pedantic -I"$firmware_dir/include" \
  -I"$firmware_dir/test/stubs" "$firmware_dir/test/device_live_tls_test.cpp" \
  -o "$firmware_dir/build/device-live-tls-tests"
"$firmware_dir/build/device-live-tls-tests" "$firmware_dir/certs/isrg-root-x1.pem" "$firmware_dir/certs/isrg-root-x2.pem"

"$compiler" -std=c++17 -Wall -Wextra -Werror -pedantic -I"$firmware_dir/include" \
  -I"$firmware_dir/test/stubs" "$firmware_dir/src/locker.cpp" \
  "$firmware_dir/test/unlock_reliability_test.cpp" -o "$firmware_dir/build/unlock-reliability-tests"
"$firmware_dir/build/unlock-reliability-tests"
