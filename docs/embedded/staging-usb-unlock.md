# Supervised staging unlock over USB

This private image connects the classic ESP32 Dev Module to the existing staging HTTPS API. It uses the same Wi-Fi credentials, registered device, locker, bearer token, certificate roots, and cloud command-journal namespace as the standard physical cloud profile. The public OTA application remains non-actuating. Never publish private USB images, build logs or profiles.

## Build on the Mac

Use Arduino-ESP32 3.3.12 and the branch containing this guide. Set the profile path to the existing physical staging profile. From the branch checkout:

```sh
umask 077
CLOUD="$HOME/Developer/Desmornes Inc./locker-reserve/.device-local/cloud"
IMAGE="$CLOUD/build-staging-usb-test-5000-disabled-v1"
python3 scripts/staging-usb-test.py --profile "$CLOUD/profile.json" \
  --max-pulse-ms 5000 --output "$IMAGE"
```

The builder requires a fresh output directory. This preparation image targets 5000 ms and reports `maxPulseMs=5000` with `actuationEnabled=false` if installed. USB arming and dashboard requests remain blocked. The currently installed firmware keeps reporting its own settings until a separately approved upload.

**Operator acknowledgment for the enabled build:** “I am preparing a supervised prototype with a 5000 ms software ceiling. The installed coil’s allowable on-time and cooldown and the XY-MOS driver’s electrical and thermal margins are unverified.” The builder requires an explicit acknowledgment when enabling durations above 200 ms. It compiles a private image without flashing or issuing a command. The coil is specified as 12 V, 1.1 A, intermittent duty; its allowable powered duration still needs to be established separately.

Build the enabled image in a fresh private directory:

```sh
IMAGE="$CLOUD/build-staging-usb-test-5000-enabled-v1"
python3 scripts/staging-usb-test.py --profile "$CLOUD/profile.json" \
  --enable-actuation --max-pulse-ms 5000 --acknowledge-unverified-ratings \
  --output "$IMAGE"
```

With that image installed, an eligible device advertises 5000 ms and the administrator can select a shorter duration. Every pulse still needs fresh one-shot USB authorization and a new administrator command. Start signal verification at 0.200 seconds. The builder also accepts an explicitly lower qualified device maximum.

## USB upload after operator approval

1. Physically disconnect the 12 V coil supply. Secure the mechanism, verify external gate pulldown and flyback protection, and keep the ESP32 on a stable USB supply. Close any serial monitor. Confirm zero unresolved commands and an inactive output in the dashboard. Preserve the previous private image and protected profile.
2. List ports with `arduino-cli board list`. Select the classic ESP32 Dev Module you physically identified. The following read-only esptool checks put it into its bootloader and reset it. Confirm the chip is the expected ESP32 and the flash size supports the existing 4 MB layout. Stop for an unexpected chip, flash security setting or partition mismatch.

   ```sh
   PORT='/dev/cu.usbserial-REPLACE_WITH_ACTUAL_PORT'
   TOOL="$HOME/Library/Arduino15/packages/esp32/tools/esptool_py/5.3.1/esptool"
   "$TOOL" --chip esp32 --port "$PORT" flash-id
   ```

3. For an actuation-enabled test, check that the enabled build command above exited successfully and created its **new** private output directory. If acknowledgment is missing, the builder exits before compilation and creates no image. The disabled preparation image also has a 5000 ms ceiling, so its ceiling alone cannot identify an enabled build. After upload, verify both the fresh device-reported actuation flag and its maximum before arming.

4. From the firmware branch checkout, run the guarded upload **only after the preceding inspection**. This compares the live table at 0x8000 with the actual compiled table before uploading; the upload uses sector writes and explicitly disables whole-flash erase. Keep NVS and the cloud namespace intact. Avoid merged full-flash images or erase commands. A mismatch needs investigation before proceeding.

   ```sh
   (
     set -eu
     umask 077
     READBACK=$(mktemp -d)
     TABLE="$IMAGE/src.ino.partitions.bin"
     "$TOOL" --chip esp32 --port "$PORT" read-flash 0x8000 \
       "$(stat -f '%z' "$TABLE")" "$READBACK/partitions.bin"
     cmp "$READBACK/partitions.bin" "$TABLE"
     arduino-cli upload --fqbn esp32:esp32:esp32:EraseFlash=none \
       --port "$PORT" --input-dir "$IMAGE" firmware/src
   )
   ```

5. Open Arduino IDE Serial Monitor on the same port at **115200 baud**, line ending **Newline**. Wait for time synchronization, validated HTTPS, a successful heartbeat, and recovery of any pending result. Stop if storage or reporting is blocked. Investigate an UNKNOWN result using command history; erasing the journal can defeat replay protection.

## Verify reconnection and perform one requested pulse

1. From an allowlisted network sign in to the [staging administrator dashboard](https://staging.lockerreserve.com/lockers). Under **Lockers**, choose the existing physical locker and **Manage**. Verify fresh heartbeats for the same device, reed OPEN then CLOSED, and output inactive. The device heartbeat version is `locker-staging-usb-test-1`. With the enabled image a ready test form shows **Maximum 5 s**. With the disabled preparation image, stop here; the unlock form remains unavailable. When blocked, the drawer shows the reason. The effective maximum is the smaller of server and device limits.
2. First keep coil power disconnected. With an empty queue, fresh CLOSED contact and the gate LOW, type `ARM ONE` followed by newline in Serial Monitor. Wait for the one-command acknowledgment. This is an additional local authorization. It lasts 30 seconds and is lost on consumption or reset. Type a blank line and wait for “Bench disarmed” to cancel before submitting a request.
3. Within that window enter **0.200** in **Duration (seconds)**, choose **Bench test** as the audit reason, confirm you can see the clear mechanism, and click **Send unlock pulse** exactly once. The form can remember an earlier duration. A queued command expires after ten seconds. Check command history and scope GPIO26/gate relative to the source for one approximately 200 ms HIGH interval followed by LOW. Check gate LOW across startup and reset. Dashboard completion alone cannot verify motion. GPIO27 must report a fresh, stable CLOSED state before actuation.
4. For the first powered trial, confirm the hardware supports even the proposed 200 ms on-time. With power off, reconnect the coil; keep a current-limited fused supply and an accessible physical disconnect. After the cooldown and terminal result, verify gate LOW, apply supply power and repeat steps 2–3 once. Record current, waveform, plunger movement and return to LOW. Disconnect coil power afterward. On reset, unexpected movement or uncertain acknowledgment, cut coil power and inspect the history before considering a new command.
5. To end testing, disconnect the coil, upload the known disabled staging image with its matching layout and erase disabled, and verify disabled/zero capability for the same device. No changes to staging limits, customer unlocking or OTA approvals are needed.

The API rechecks authenticated identity, expiry, device capability, door state and outstanding history. The board journals consumption before driving GPIO26. Its finite hardware waveform ends LOW independently of the networking loop. A successful software test does not verify the physical reset transient, MOSFET wiring or coil duty cycle.
