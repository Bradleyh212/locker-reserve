# Enroll a classic ESP32 USB baseline

This procedure is for a supervised, unencrypted classic ESP32 with 4 MB flash, the reviewed Arduino core 3.3.12 bootloader, and the existing LockerReserve dual-slot table. The recovered USB firmware can continue operating until hardware acceptance is scheduled. Leave the OTA window closed, disconnect the solenoid supply, resolve outstanding commands, close Serial Monitor, and record the device identity, latest acknowledged command/journal status, heartbeat and reed state.

## Why this install differs from Arduino upload

Arduino's upload recipe writes stock boot_app0.bin, with sequence 1 and state UNDEFINED. In IDF 5.5.5, selecting the running slot can write sequence 1 again in the other sector. Boot selection chooses sector zero on a tie. State lookup scans sectors in order and returns the first CRC-valid match for the slot. The captured entries at 0xe000 and 0xf000 both have the correct sequence-1 CRC (0x4743989a); state is outside this CRC. Repeating same-slot selection and restarting therefore repeats the original decision. Clearing metadata alone is also insufficient: on this factory-less layout IDF can synthesize a VALID entry when booting from empty metadata. [IDF OTA operations](https://github.com/espressif/esp-idf/blob/v5.5.5/components/app_update/esp_ota_ops.c), [entry selection](https://github.com/espressif/esp-idf/blob/v5.5.5/components/bootloader_support/src/bootloader_common_loader.c), [boot transitions](https://github.com/espressif/esp-idf/blob/v5.5.5/components/bootloader_support/src/bootloader_utility.c).

The builder verifies the SHA-256 of the complete emitted bootloader file: `47bbbfca119fe87190f63a67af9d85adff6433bcf3812ec92a9b9c9416a53ad1`. All three loaded segments matched the pinned esp32-libs/3.3.12/bin/bootloader_qio_80m.elf. In its Xtensa disassembly of bootloader_utility_get_selected_boot_partition, 0x40079b74–0x40079b9a tests both sectors for state 1 and writes state 4 (ABORTED); 0x40079bc2 branches on state 0 to 0x40079c06, where it stores state 1 (PENDING_VERIFY) and calls write_otadata. A different binary needs a new executable-code audit before changing the pin. Compare the installed bootloader before writing anything.

## One-time supervised installation

1. Retain the previous working private USB image and its erase-disabled recovery instructions. Use the same protected device profile. Identify the physical port, confirm the chip, flash size and security settings. Stop for flash encryption, secure boot, unknown security settings, a different loader/table, or a missing recovery image.
2. From the checkout build a new private directory. Add `--dashboard` only for the intended dashboard-capable family. WSS is off by default. Keep all readbacks local and private; they can contain credentials.

   ```sh
   umask 077
   USB_DIR="$PWD/.device-local/ota-usb-enrollment-v1"
   python3 scripts/ota-build.py --dashboard --build 1 --usb-profile "$PROFILE" --output "$USB_DIR"
   ```

3. Only after a successful build and separate hardware approval, use the following Mac procedure with `PORT` set to the identified board. Use stable USB power. The retained recovery image must match this table. The checks compare the actual installed loader and table before writing. The application is written and verified first with the chip held in download mode; the last write installs both OTA metadata sectors, with exactly one NEW entry for slot zero. Esptool verifies the written data before reset. Leave the partition table, bootloader, second app slot and NVS in place.

   ```sh
   (
     set -eu
     umask 077
     : "${PORT:?identify the device first}" "${USB_DIR:?select successful private build}"
     tool="$HOME/Library/Arduino15/packages/esp32/tools/esptool_py/5.3.1/esptool"
     backup=$(mktemp -d "$PWD/.device-local/pre-ota-XXXXXXXX")
     printf 'Private readbacks: %s\n' "$backup"
     loader="$USB_DIR/src.ino.bootloader.bin"
     table="$USB_DIR/src.ino.partitions.bin"
     app="$USB_DIR/src.ino.bin"
     seed="$USB_DIR/usb-trial.otadata.bin"
     serial() { "$tool" --chip esp32 --port "$PORT" --after no-reset "$@"; }
     serial read-flash 0x1000 "$(stat -f '%z' "$loader")" "$backup/loader.bin"
     cmp "$backup/loader.bin" "$loader"
     serial read-flash 0x8000 "$(stat -f '%z' "$table")" "$backup/table.bin"
     cmp "$backup/table.bin" "$table"
     serial read-flash 0x9000 0x5000 "$backup/nvs.bin"
     serial read-flash 0xe000 0x2000 "$backup/prior-otadata.bin"
     serial write-flash 0x10000 "$app"
     serial verify-flash 0x10000 "$app"
     "$tool" --chip esp32 --port "$PORT" --after hard-reset write-flash 0xe000 "$seed"
   )
   ```

4. At 115200 baud expect the running app0 entry to be PENDING_VERIFY (1), an empty peer, and a health trial. Require ready storage, Wi-Fi, synchronized time, a fresh reed sample and an accepted authenticated heartbeat within 60 seconds. Expect `OTA mark valid: ESP_OK`, a VALID (2) readback and `OTA validated baseline`. A second normal boot must show the same validated baseline and resume accepted heartbeats for the same identity. Check the existing command history and GPIO26 LOW with the coil disconnected. Keep OTA closed if any check fails.

## Recovery and acceptance

The app does not enroll itself by restarting. A valid baseline requires the image-specific per-slot NVS health receipt and agreement between both metadata sectors and IDF. The two additive receipt keys use the existing namespace without replacing the journal or device profile. A previous image without a receipt needs supervised USB enrollment.

An interrupted initial trial can leave an ABORTED entry. A health timeout without a previous valid image can return ESP_ERR_OTA_ROLLBACK_FAILED. The app remains inhibited. For an incomplete USB write or a blocked first boot, enter ROM download mode and use the retained known-working staging USB image with the [table comparison and erase-disabled recovery procedure](staging-usb-unlock.md). Verify the same identity, accepted heartbeats, command history and inactive output. Preserve current NVS; restoring an old NVS snapshot can rewind replay protection. Do not use a merged full-flash image. An Arduino upload with stock metadata is appropriate for the previous **non-OTA** recovery image only.

Separately validate automatic rollback on a later approved wireless trial from an enrolled baseline. Confirm the candidate runs on the other slot, inhibit its health confirmation in a controlled fixture, and verify the bootloader returns to the prior validated image and the API records the failed update. Also verify power interruption during a trial, no duplicate command execution, and normal acceptance of a healthy update. Keep the only working board on its recovered firmware until a supervised recovery window is available.
