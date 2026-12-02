#!/usr/bin/env python3
"""Build a public app image or a private USB bootstrap. Never uploads."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import struct
import subprocess
import tempfile
import zlib

spec = importlib.util.spec_from_file_location('cloud', Path(__file__).with_name('firmware-cloud.py'))
cloud = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cloud)


def image_version(build, sha, dashboard):
    family = 'ota-dashboard' if dashboard else 'ota'
    return f'{family}-{build}-{sha[:12]}'


def header(build, sha, profile, dashboard=False):
    version = image_version(build, sha, dashboard)
    seed = ''
    if profile:
        v = cloud.profile_values(profile)
        namespace = 'cloud-' + hashlib.sha256((v['API_BASE_URL'] + '/' + v['DEVICE_ID']).encode()).hexdigest()[:9]
        private = dict(ssid=v['WIFI_SSID'], password=v['WIFI_PASSWORD'], token=v['DEVICE_TOKEN'],
                       device=v['DEVICE_ID'], locker=v['LOCKER_ID'], journal=namespace)
        seed = '#define OTA_USB_PROFILE ' + json.dumps(json.dumps(private)) + '\n'
    marker = 'LR_USB_PRIVATE' if profile else f'LR_OTA_APP:{version}:{build}:'
    return '#pragma once\n' + seed + f'''#include "ota_identity.h"
#define OTA_ENABLED 1
#define FIRMWARE_VERSION "{version}"
#define FIRMWARE_BUILD {build}
#define OTA_IMAGE_MARKER "{marker}"
#define WIFI_SSID locker::identity::ssid.c_str()
#define WIFI_PASSWORD locker::identity::password.c_str()
#define DEVICE_TOKEN locker::identity::token.c_str()
#define DEVICE_ID locker::identity::device.c_str()
#define LOCKER_ID locker::identity::lockerId.c_str()
#define COMMAND_JOURNAL_NAMESPACE locker::identity::journal.c_str()
#define OTA_DASHBOARD_PROFILE {int(dashboard)}
#define ACTUATION_ENABLED {'true' if dashboard else 'false'}
#define MAX_PULSE_MS {5000 if dashboard else 0}
#define API_BASE_URL "https://{cloud.HOST}"
#define API_CA_PEM R"LR_CA({cloud.trust_bundle()})LR_CA"
'''


# All three loadable segments of this emitted classic ESP32 image were matched
# to the pinned bootloader_qio_80m.elf. See the disassembly audit in the runbook.
ROLLBACK_BOOTLOADER_SHA256 = '47bbbfca119fe87190f63a67af9d85adff6433bcf3812ec92a9b9c9416a53ad1'


def usb_trial_metadata():
    # IDF stores two little-endian entries one flash sector apart. The CRC
    # covers only ota_seq; leave the entire second sector erased.
    data = bytearray(b'\xff' * 8192)
    seq = struct.pack('<I', 1)
    data[:4] = seq
    struct.pack_into('<II', data, 24, 0, zlib.crc32(seq, 0xffffffff))
    return bytes(data)


def validate(directory):
    bootloader = (directory / 'src.ino.bootloader.bin').read_bytes()
    if hashlib.sha256(bootloader).hexdigest() != ROLLBACK_BOOTLOADER_SHA256:
        raise ValueError('Unreviewed emitted bootloader; rollback capability not established')
    raw = (directory / 'src.ino.partitions.bin').read_bytes()
    slots = {}
    for magic, kind, sub, offset, size in struct.iter_unpack('<HBBII20x', raw):
        if magic == 0x50aa:
            slots[kind, sub] = (offset, size)
    if any(slots.get(key) != expected for key, expected in [
        ((1, 2), (0x9000, 0x5000)), ((1, 0), (0xe000, 0x2000)), ((0, 16), (0x10000, 0x140000)),
        ((0, 17), (0x150000, 0x140000))]):
        raise ValueError('Unexpected ESP32 OTA layout')
    image = (directory / 'src.ino.bin').read_bytes()
    if not 288 < len(image) <= 0x140000 or image[0] != 0xe9 or image[12:14] != bytes(2) or image[32:36] != bytes.fromhex('3254cdab'):
        raise ValueError('Expected classic ESP32 application fitting both OTA slots')
    return image


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--build', required=True, type=int)
    p.add_argument('--output', required=True, type=Path)
    p.add_argument('--usb-profile', type=Path, help='Private USB bootstrap only')
    p.add_argument('--dashboard', action='store_true', help='Build the separate dashboard-capable OTA family')
    p.add_argument('--wss', action='store_true', help='Include the optional authenticated device socket')
    args = p.parse_args()
    if not 1 <= args.build < 2**31 or (args.usb_profile and args.build != 1):
        p.error('Use build 1 for USB and an increasing positive integer for OTA')
    sha = subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip()
    config = header(args.build, sha, args.usb_profile, args.dashboard)
    if args.wss: config += "\n#define DEVICE_WSS_ENABLED 1\n"
    if args.usb_profile:
        cloud.build(config, args.output, 'arduino-cli')
        # Arduino's full-flash image embeds the stock UNDEFINED metadata.
        (args.output / 'src.ino.merged.bin').unlink(missing_ok=True)
        validate(args.output)
        (args.output / 'usb-trial.otadata.bin').write_bytes(usb_trial_metadata())
        return
    with tempfile.TemporaryDirectory() as tmp:
        directory = Path(tmp) / 'compile'
        try:
            cloud.build(config, directory, 'arduino-cli')
        except ValueError:
            print((directory / 'compile.log').read_text())  # public build only
            raise
        image = validate(directory)
    name = image_version(args.build, sha, args.dashboard) + '.bin'
    args.output.mkdir(parents=True, exist_ok=False)
    (args.output / name).write_bytes(image)
    (args.output / 'SHA256SUMS').write_text(f'{hashlib.sha256(image).hexdigest()}  {name}\n')
    print(f'{name}: {len(image)} / 1310720 bytes; both OTA partitions verified')


if __name__ == '__main__':
    main()
