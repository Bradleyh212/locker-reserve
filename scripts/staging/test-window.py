import unittest
import tempfile
from pathlib import Path
from unittest.mock import patch
import maintenance as m

class Window(unittest.TestCase):
    record={'refs':{'api':'fixture'},'active_sha':'a'*40}
    ident='11111111-1111-4111-8111-111111111111'
    def test_expired_request_never_changes_api(self):
        with patch.object(m.cd,'sql',side_effect=[self.ident+'|open','UPDATE 0','UPDATE 1']), patch.object(m,'window') as apply:
            m.process_window(self.record)
            apply.assert_not_called()
    def test_safe_controller_open_and_close(self):
        for operation in ('open','close'):
            with patch.object(m.cd,'sql',side_effect=[self.ident+'|'+operation,self.ident+'\nUPDATE 1','t','UPDATE 1']), patch.object(m.cd,'verify_apps'), patch.object(m.cd,'compose'), patch.object(m,'window') as apply:
                m.process_window(self.record)
                apply.assert_called_once_with('true' if operation=='open' else 'false',self.record['refs'])
    def test_pilot_blocks_release_and_requires_verified_disarm(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(m.cd, 'STATE', Path(directory)):
            marker = Path(directory) / 'customer-pilot.json'
            marker.touch()
            with self.assertRaises(m.cd.ReleaseError):
                m.cd.require_closed_window()
            with patch.object(m, 'apply_api', side_effect=m.cd.ReleaseError('unavailable')):
                with self.assertRaises(m.cd.ReleaseError):
                    m.customer_pilot(False, self.record['refs'])
            self.assertTrue(marker.exists())
            with patch.object(m, 'apply_api') as apply:
                m.customer_pilot(False, self.record['refs'])
                apply.assert_called_once_with('false', 'fixture')
            m.cd.require_closed_window()

    def test_ota_window_blocks_pilot_before_configuration_changes(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(m.cd, 'STATE', Path(directory)):
            (Path(directory) / 'ota-window.json').touch()
            with self.assertRaises(m.cd.ReleaseError):
                m.customer_pilot(True, self.record['refs'])
            self.assertFalse((Path(directory) / 'customer-pilot.json').exists())

if __name__=='__main__':unittest.main()
