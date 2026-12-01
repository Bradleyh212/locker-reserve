# Supervised USB solenoid bench

Use a dedicated classic ESP32 Dev Module, the local development API, and the local Devices dashboard. The bench image disables OTA. Its default build advertises zero pulse capacity. A powered trial requires the operator at the disconnect. The board, wiring and coil require separate physical verification.

## Prepare the Mac and board

1. Disconnect the 12 V supply physically. Check the board identity, board revision, GPIO26 active-high MOSFET input, GPIO27 reed input (contact to ground = CLOSED), and the driver schematic. Confirm an external gate-to-source pulldown keeps the MOSFET off with the ESP32 unplugged, in reset and in its bootloader. Check a suitable gate series resistor, flyback protection and polarity, correct return path, wire/fuse rating and a current-limited 12 V supply with a reachable disconnect. Never supply coil current from an ESP32 pin. Keep hands clear of the plunger.
2. Review the [local API setup](local-api-bench.md). Confirm the API uses your **local** database, local device/locker registration, and a device TLS certificate with your Mac's **private LAN IP** in its IP subject alternative names. Set `DEVICE_TLS_CERT` and `DEVICE_TLS_KEY` in the private local API environment and use port 3443. Keep both `DEVICE_MAX_PULSE_MS=0` and `CUSTOMER_UNLOCK_PULSE_MS=0` initially. Start the stack with `./scripts/dev-start.sh`. Use the same device identity and database as the board's existing local command journal. Resolve any outstanding/UNKNOWN result before testing. Preserve NVS across uploads. Use a dedicated bench board if the flash layout or prior identity is uncertain.
3. Install Arduino CLI and the Espressif Arduino core **3.3.12**. Run the following from the repository root. Set the three shell variables to the actual certificate IP, public issuing CA file, and board port. Keep Wi-Fi credentials and the local device token out of shell history.

   ```sh
   umask 077
   BENCH="$PWD/.device-local/bench"
   mkdir -p "$BENCH"
   chmod 700 "$BENCH"
   arduino-cli board list
   BENCH_IP='192.168.1.10'                  # replace with your Mac's certificate IP
   CA='/absolute/path/to/local-ca.pem'      # public CA only
   PORT='/dev/cu.usbserial-EXAMPLE'         # replace with the identified board
   ```

4. In a private editor create `$BENCH/profile.json` with exactly five string fields: `wifi_ssid`, `wifi_password`, `device_id`, `locker_id` (local UUID), and `token_file` (absolute path to the local token file). Set the profile and token files to mode 0600. Use the local provisioning procedure only for a new dedicated identity. Check that the local API, Mac and ESP32 clocks agree. A clock mismatch can reject a valid arm or misorder a queued command; start with an empty queue.
5. Compile the default disabled USB image, upload and open the monitor. Close the monitor before each upload. Keep coil power disconnected for all flashing. Use a fresh output directory for each new build. Its binary contains private network and device credentials.

   ```sh
   build_bench() {
     python3 scripts/firmware-bench.py --profile "$BENCH/profile.json" \
       --api-ip "$BENCH_IP" --ca "$CA" "$@"
   }
   upload_bench() {
     arduino-cli upload --fqbn esp32:esp32:esp32 --port "$PORT" --input-dir "$1" firmware/src
   }
   build_bench --output "$BENCH/off-v1"
   upload_bench "$BENCH/off-v1"
   arduino-cli monitor --port "$PORT" --config baudrate=115200
   ```

## Verify the driver signal with coil power disconnected

1. On the local dashboard at `http://localhost:3000/devices`, verify the intended locker, firmware version `locker-usb-bench-1`, fresh heartbeat, output inactive and zero ceiling. Open and close the real reed contact and verify both transitions. Scope the gate relative to the MOSFET source with appropriate isolated/differential instrumentation if necessary. Verify LOW through USB connection, upload, reset and startup. Stop if the driver inverts the signal, floats or glitches.
2. In the **local** API environment set `DEVICE_MAX_PULSE_MS=200`, leave `CUSTOMER_UNLOCK_PULSE_MS=0`, then run `./scripts/dev-stop.sh` and `./scripts/dev-start.sh`. Close the serial monitor, then run:

   ```sh
   build_bench --enable-one-shot --pulse-ms 200 --output "$BENCH/one-200-v1"
   upload_bench "$BENCH/one-200-v1"
   arduino-cli monitor --port "$PORT" --config baudrate=115200
   ```

3. With the reed OPEN verify that typing `ARM ONE` followed by a newline returns “Bench disarmed”. Close the contact. Wait for a fresh CLOSED heartbeat and the 200 ms device ceiling. With the queue empty, type `ARM ONE` and newline and **wait for the one-command acknowledgment**. Within 30 seconds use Devices to request **one 200 ms pulse** for that device with an audit reason. Explicitly enter the duration every time. The API expires queued commands after 10 seconds. The command must have been issued after arming; any other serial line disarms when processed. Do not use serial buffering as an emergency stop.
4. Capture **one** HIGH interval of approximately 200 ms followed by sustained LOW. Measure the actual gate voltage and duration. Check a second request without fresh USB arming produces no pulse (respect the API's minimum request interval). With coil power still disconnected, check reset returns LOW with no replay and opening the reed inhibits further actuation. Inspect the API result and waveform together. A queued response or completion log alone cannot establish plunger movement. On UNKNOWN, missing acknowledgment, unexpected timing or any reset, disconnect power and reconcile the journal before proceeding. Do not erase NVS, repeatedly submit requests or bypass interlocks.

## Perform one supervised 200 ms powered trial

Before connecting power, verify that the manufacturer's specification permits **at least one 200 ms pulse** at the actual voltage, current, ambient temperature and initial coil temperature. The supplied 12 V, 1.1 A, intermittent-duty description gives no maximum on-time or cooling interval. Verify the MOSFET's on-resistance at measured ESP32 gate voltage, its current and thermal margins, flyback device rating, supply limits and wiring under load. If any rating or disconnected-signal check is unresolved, stop at the signal-only result.

With 12 V switched off, secure the mechanism and reconnect the coil. Verify gate LOW, empty queue and inactive output; apply the current-limited supply while monitoring current. Confirm a fresh CLOSED reading, arm once over USB, wait for acknowledgment and submit **one 200 ms** local admin request with a new audit reason. Keep the disconnect within reach. Record pulse width, current, supply voltage, return to LOW, motion, reset/brownout indications and coil/driver temperatures. Disconnect coil power afterward. Allow the manufacturer's cooling interval. The API interval is a request limit, not a thermal model.

## Longer durations and shutdown

Only increase in small supervised steps after documenting verified coil duty cycle, peak on-time, required off-time, voltage, measured current, driver/flyback capacity and thermal margins for the **next** duration. Each new duration requires a fresh USB build using `--enable-one-shot --pulse-ms N --confirm-electrical-and-thermal-ratings` for N above 200, an explicitly matching local API limit, a repeat of the disconnected-signal test, and a new arm plus matching request. Never exceed the lesser of the verified hardware limit and 5000 ms. The ceiling does not qualify a five-second test. A shorted MOSFET cannot be turned off by firmware.

After the trial disconnect 12 V, restore the disabled image with `upload_bench "$BENCH/off-v1"`, return both local API limits to zero and restart the local stack. Confirm zero capacity, GPIO LOW and a settled journal. No staging, CI, OTA or VPS changes are involved.

## What software verifies

The device records consumption before output, rejects replay and requires a fresh stable CLOSED contact. The bench peripheral emits a finite 1 MHz waveform ending LOW independently of the main loop. The loop requests an earlier stop on observed Wi-Fi loss or reed interlock failure. Reset clears the RAM arm; the durable journal preserves uncertainty. Host tests validate encoded durations and authorization logic, not the electrical waveform or mechanical release. Run `sh firmware/scripts/run-host.sh` and `python3 scripts/test-firmware-bench.py` on the Mac.
