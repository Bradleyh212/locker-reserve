#!/usr/bin/env python3
import importlib.util
import json
import os
import signal
from pathlib import Path
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('dev', Path(__file__).with_name('dev-supervisor.py'))
dev = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dev)

class DevTests(unittest.TestCase):
    def test_env_preserves_literal_secrets_and_spaces(self):
        with tempfile.TemporaryDirectory() as t:
            p=Path(t)/'.env'; p.write_text('HASH=$2b$literal\nPATH="/a path/key"\nPORT=3001 # note\n')
            self.assertEqual(dev.read_env(p), {'HASH':'$2b$literal','PATH':'/a path/key','PORT':'3001'})

    def test_conflicting_port_is_not_killed(self):
        with patch.object(dev,'listener',return_value='unrelated PID'), patch.object(dev.os,'killpg') as kill:
            with self.assertRaisesRegex(RuntimeError,'already owned'): dev.require_free([3000])
            kill.assert_not_called()

    def test_foreign_container_is_not_removed(self):
        item=[{'Config':{'Labels':{}},'State':{'Status':'running'}}]
        with patch.object(dev,'command',return_value=json.dumps(item)) as run:
            with self.assertRaisesRegex(RuntimeError,'not identify'): dev.legacy_containers(clean=True)
            self.assertEqual(run.call_count,1)

    def test_stop_does_not_signal_reused_pid(self):
        data={'root':str(dev.ROOT),'supervisor':123,'identity':'old dev-supervisor.py'}
        with patch.object(dev,'load_state',return_value=data), patch.object(dev,'identity',return_value='new process'), patch.object(dev.os,'kill') as kill:
            dev.stop(); kill.assert_not_called()

    def test_cleanup_terminates_owned_group_only(self):
        with tempfile.TemporaryDirectory() as t:
            oldstate,oldchildren=dev.STATE,dev.CHILDREN
            dev.STATE=Path(t);dev.CHILDREN=[]
            unrelated=subprocess.Popen(['sleep','60'])
            child = None
            ready, stopped = Path(t)/'ready', Path(t)/'stopped'
            try:
                child=dev.spawn('test', ['sh', '-c', r"""
                    trap 'wait "$descendant"; exit 0' TERM
                    sh -c 'trap ": > \"\$1\"; exit 0" TERM; touch "$2"; while :; do sleep 1; done' sh "$2" "$1" &
                    descendant=$!
                    wait "$descendant"
                """, 'sh', str(ready), str(stopped)], dev.ROOT, os.environ.copy())
                deadline = time.monotonic() + 5
                while not ready.exists() and time.monotonic() < deadline:
                    time.sleep(.01)
                self.assertTrue(ready.exists(), 'test descendant did not start')
                dev.cleanup()
                self.assertIsNotNone(child.poll())
                self.assertTrue(stopped.exists())
                self.assertIsNone(unrelated.poll())
            finally:
                if child is not None and child.poll() is None:
                    # This PID is the direct child created by this test.
                    child.terminate()
                    child.wait(timeout=5)
                unrelated.terminate();unrelated.wait()
                dev.STATE,dev.CHILDREN=oldstate,oldchildren

    def test_denied_probe_after_term_ignores_zombies_and_other_groups(self):
        with patch.object(dev, 'identity', return_value='owned'), \
             patch.object(dev.os, 'killpg', side_effect=[None, None, PermissionError]) as kill, \
             patch.object(dev, 'command', return_value='123456 Z+\n123457 S'):
            dev.terminate_groups([(123456, 'owned')])
        self.assertEqual([call.args for call in kill.call_args_list],
                         [(123456, 0), (123456, signal.SIGTERM), (123456, 0)])

    def test_denied_probe_never_authorizes_a_signal(self):
        with patch.object(dev, 'identity', return_value='owned'), \
             patch.object(dev.os, 'killpg', side_effect=PermissionError) as kill, \
             patch.object(dev, 'command', return_value='123456 S'):
            with self.assertRaisesRegex(RuntimeError, 'Cannot signal tracked process group'):
                dev.terminate_groups([(123456, 'owned')])
            kill.assert_called_once_with(123456, 0)

    def test_reused_or_unverified_group_is_never_probed_or_signaled(self):
        for identity in ('other', ''):
            with patch.object(dev, 'identity', return_value=identity), patch.object(dev.os, 'killpg') as kill:
                dev.terminate_groups([(123456, 'original')])
                kill.assert_not_called()

    def test_health_requires_matching_run(self):
        from io import BytesIO
        class Response(BytesIO):
            status=200
        with patch('urllib.request.urlopen',return_value=Response(b'{"service":"locker-reserve-api","status":"ok","runId":"old"}')):
            self.assertFalse(dev.healthy('http://localhost:3001/health','new'))

if __name__=='__main__': unittest.main()
