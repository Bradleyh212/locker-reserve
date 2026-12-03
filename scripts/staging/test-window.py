import unittest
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
if __name__=='__main__':unittest.main()
