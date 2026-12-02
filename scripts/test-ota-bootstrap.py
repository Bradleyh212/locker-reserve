"""Verify USB enrollment packaging without a device or real credentials."""
import importlib.util
import struct
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location('ota_build', Path(__file__).with_name('ota-build.py'))
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)


class Bootstrap(unittest.TestCase):
    def test_metadata_matches_idf_layout_and_captured_crc(self):
        seed = builder.usb_trial_metadata()
        self.assertEqual(len(seed), 8192)
        self.assertEqual(struct.unpack_from('<I20sII', seed), (1, b'\xff' * 20, 0, 0x4743989a))
        self.assertEqual(seed[32:], b'\xff' * (8192 - 32))

    def test_unknown_emitted_bootloader_fails_before_packaging(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            (path / 'src.ino.bootloader.bin').write_bytes(b'unreviewed')
            with self.assertRaisesRegex(ValueError, 'bootloader'):
                builder.validate(path)

    def test_private_fixture_compiles(self):
        # Opt-in CI fixture. No identity or output from an operator workstation.
        import os
        if os.environ.get('BUILD_OTA_USB_FIXTURE') != '1':
            self.skipTest('integration build')
        import json
        import subprocess
        import sys
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            builder.cloud.private_write(root/'token', 'a'*64)
            builder.cloud.private_write(root/'profile', json.dumps(dict(wifi_ssid='fixture',
                wifi_password='fixture-only', device_id='fixture', locker_id='12345678-1234-1234-1234-123456789abc',
                token_file='token')))
            subprocess.run([sys.executable, spec.origin, '--dashboard', '--build', '1',
                            '--usb-profile', str(root/'profile'), '--output', str(root/'usb')], check=True)
            self.assertEqual((root/'usb/usb-trial.otadata.bin').read_bytes(), builder.usb_trial_metadata())
            self.assertFalse((root/'usb/src.ino.merged.bin').exists())


if __name__ == '__main__':
    unittest.main()
