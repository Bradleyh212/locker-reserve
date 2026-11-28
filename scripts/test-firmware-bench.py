import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('bench', Path(__file__).with_name('firmware-bench.py'))
bench = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bench)


class BenchConfigTest(unittest.TestCase):
    def setUp(self):
        self.ca = bench.cloud.ROOT / 'firmware/certs/isrg-root-x1.pem'
        self.enterContext(patch.object(bench.cloud, 'profile_values', return_value={}))

    def config(self, ip='192.168.1.2', **kwargs):
        return bench.config(None, ip, self.ca, **kwargs)

    def test_disabled_and_first_pulse(self):
        self.assertIn('#define MAX_PULSE_MS 0', self.config())
        self.assertIn('#define ACTUATION_ENABLED false', self.config())
        first = self.config(enable=True)
        self.assertIn('#define OTA_ENABLED 0', first)
        self.assertIn('#define MAX_PULSE_MS 200', first)

    def test_boundaries_and_confirmation(self):
        for pulse, ratings in [(0, False), (201, False), (5001, True)]:
            with self.assertRaises(ValueError):
                self.config(enable=True, pulse=pulse, ratings=ratings)
        self.assertIn('MAX_PULSE_MS 5000', self.config(enable=True, pulse=5000, ratings=True))

    def test_only_local_api(self):
        for ip in ['api-staging.lockerreserve.com', '198.245.52.176', '127.0.0.1']:
            with self.assertRaises(ValueError):
                self.config(ip)


if __name__ == '__main__':
    unittest.main()
