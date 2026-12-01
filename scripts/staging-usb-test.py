#!/usr/bin/env python3
"""Compile only. Build the supervised USB test image using the existing staging identity."""
import argparse
import importlib.util
import os
from pathlib import Path

spec = importlib.util.spec_from_file_location('cloud', Path(__file__).with_name('firmware-cloud.py'))
cloud = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cloud)


DEFAULT_MAX_PULSE_MS = 5000


class AcknowledgmentRequired(ValueError):
    """Safe to display: contains no profile or credential fields."""


def render(profile, enable=False, maximum=DEFAULT_MAX_PULSE_MS, acknowledged=False):
    if not 1 <= maximum <= 5000:
        raise ValueError('Invalid pulse ceiling')
    if enable and maximum > 200 and not acknowledged:
        raise AcknowledgmentRequired('Enabled build refused before compilation: use --acknowledge-unverified-ratings to acknowledge unknown coil on-time, cooldown and driver thermal limits.')
    return cloud.render_profile(profile, [
        '#define OTA_ENABLED 0',
        '#define STAGING_USB_ACTUATION_TEST 1',
        '#define ACTUATION_ENABLED ' + ('true' if enable else 'false'),
        f'#define MAX_PULSE_MS {maximum}',
    ])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--profile', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--enable-actuation', action='store_true')
    parser.add_argument('--max-pulse-ms', type=int, default=DEFAULT_MAX_PULSE_MS)
    parser.add_argument('--acknowledge-unverified-ratings', action='store_true',
                        help='Acknowledge that five-second hardware operation is unverified; build only.')
    parser.add_argument('--wss', action='store_true', help='Include the optional authenticated device socket')
    args = parser.parse_args()
    os.umask(0o077)
    header = render(args.profile, args.enable_actuation, args.max_pulse_ms,
                    args.acknowledge_unverified_ratings)
    if args.wss: header += "\n#define DEVICE_WSS_ENABLED 1\n"
    cloud.build(header, args.output.resolve(), 'arduino-cli')


if __name__ == '__main__':
    try:
        main()
    except AcknowledgmentRequired as error:
        raise SystemExit(str(error))
    except Exception:
        raise SystemExit('Build refused or failed. Check options, private profile and private build log.')
