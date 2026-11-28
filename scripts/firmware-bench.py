#!/usr/bin/env python3
"""Compile a USB-only bench image into a fresh private directory. Never uploads."""
import argparse
import importlib.util
import ipaddress
import json
import os
from pathlib import Path
import shutil
import ssl
import subprocess
import tempfile

spec = importlib.util.spec_from_file_location('cloud', Path(__file__).with_name('firmware-cloud.py'))
cloud = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cloud)


def config(profile, ip, ca, enable=False, pulse=200, ratings=False):
    address = ipaddress.IPv4Address(ip)
    if not any(address in ipaddress.IPv4Network(net) for net in
               ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16')):
        raise ValueError('Use the private IPv4 address on the local API certificate')
    if not 1 <= pulse <= 5000 or (pulse > 200 and not ratings):
        raise ValueError('Unapproved pulse duration')
    values = cloud.profile_values(profile)
    values['API_BASE_URL'] = f'https://{address}:3443'
    pem = ca.read_text()
    ssl.create_default_context(cadata=pem)
    if 'PRIVATE KEY' in pem:
        raise ValueError('Expected public CA certificate only')
    values['API_CA_PEM'] = pem
    return '\n'.join(['#pragma once', '#define SUPERVISED_USB_BENCH 1', '#define OTA_ENABLED 0',
                      '#define ACTUATION_ENABLED ' + ('true' if enable else 'false'),
                      f'#define MAX_PULSE_MS {pulse if enable else 0}',
                      *[f'#define {k} {json.dumps(v)}' for k, v in values.items()], ''])


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--profile', required=True, type=Path)
    cli.add_argument('--api-ip', required=True)
    cli.add_argument('--ca', required=True, type=Path)
    cli.add_argument('--output', required=True, type=Path)
    cli.add_argument('--enable-one-shot', action='store_true')
    cli.add_argument('--pulse-ms', default=200, type=int)
    cli.add_argument('--confirm-electrical-and-thermal-ratings', action='store_true')
    args = cli.parse_args()
    header = config(args.profile, args.api_ip, args.ca, args.enable_one_shot, args.pulse_ms,
                    args.confirm_electrical_and_thermal_ratings)
    os.umask(0o077)
    out = args.output.resolve()
    out.mkdir(mode=0o700, exist_ok=False)
    with tempfile.TemporaryDirectory() as tmp:
        sketch = Path(tmp)/'firmware'
        for directory in ('src', 'include'):
            shutil.copytree(cloud.ROOT/'firmware'/directory, sketch/directory,
                            ignore=shutil.ignore_patterns('config.local.h'))
        cloud.private_write(sketch/'include/config.local.h', header)
        with (out/'compile.log').open('x') as log:
            subprocess.run(['arduino-cli','compile','--fqbn','esp32:esp32:esp32',
                            '--build-path',str(Path(tmp)/'build'),'--output-dir',str(out),
                            str(sketch/'src')], check=True, stdout=log, stderr=subprocess.STDOUT)
    print('Private USB build complete. No upload. Configured duration:', args.pulse_ms if args.enable_one_shot else 0)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, subprocess.SubprocessError):
        raise SystemExit('Bench build refused or failed. Check local inputs, duration approval and private build log.')
