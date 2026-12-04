import copy
import hashlib
import tempfile
import subprocess
from unittest.mock import Mock, patch
import runpy
import unittest
from pathlib import Path

policy = runpy.run_path(str(Path(__file__).with_name('verify-release.py')))
verify = policy['verify']
sha = 'a' * 40


class ReleaseEvidence(unittest.TestCase):
    def setUp(self):
        run = {'head_sha': sha, 'head_branch': 'main', 'path': policy['WORKFLOW'],
               'repository': {'full_name': policy['REPO']}, 'head_repository': {'full_name': policy['REPO']},
               'status': 'in_progress', 'event': 'push', 'run_attempt': 1}
        jobs = [{'name': name, 'head_sha': sha, 'conclusion': 'success'}
                for name in policy['CHECKS'] | {'release-staging / publish'}]
        jobs.append({'name': 'release-staging / deploy', 'head_sha': sha, 'status': 'in_progress'})
        self.data = {'actions/runs/42': run, 'branches/main': {'protected': True, 'commit': {'sha': sha}},
                     'actions/runs/42/attempts/1/jobs?per_page=100': {'jobs': jobs, 'total_count': len(jobs)},
                     'environments/staging': {'id': 9},
                     'actions/runs/42/approvals': [{'state': 'approved', 'environments': [{'id': 9}]}]}

        self.pins = {name:'c' * 40 for name in (policy['WORKFLOW'], '.github/workflows/staging-cd.yml')}
        for name, pin in self.pins.items():
            self.data[f'contents/{name}?ref={sha}'] = {'sha':pin}

    def test_exact_authorized_release(self):
        verify(sha, '42', '1', self.data.__getitem__, self.pins)

    def test_reject_incomplete_or_superseded_release(self):
        changes = [(f"contents/{policy['WORKFLOW']}?ref={sha}", 'sha', 'd' * 40), ('branches/main', 'commit', {'sha': 'b' * 40}), ('branches/main', 'protected', False),
                   ('actions/runs/42', 'event', 'pull_request'), ('actions/runs/42', 'run_attempt', 2),
                   ('actions/runs/42', 'head_branch', 'fork'), ('environments/staging', 'id', 8),
                   ('actions/runs/42/attempts/1/jobs?per_page=100', 'total_count', 101)]
        for path, key, value in changes:
            with self.subTest(key=key):
                data = copy.deepcopy(self.data)
                data[path][key] = value
                with self.assertRaises(ValueError):
                    verify(sha, '42', '1', data.__getitem__, self.pins)

    def test_previous_attempt_approval_is_never_accepted(self):
        self.data['actions/runs/42']['run_attempt'] = 2
        self.data['actions/runs/42/attempts/2/jobs?per_page=100'] = self.data[
            'actions/runs/42/attempts/1/jobs?per_page=100']
        with self.assertRaises(ValueError):
            verify(sha, '42', '2', self.data.__getitem__, self.pins)

    def test_only_one_unexpired_digest_record_from_this_attempt(self):
        refs = ['sha256:' + value*64 for value in 'abc']
        value = hashlib.sha256(('\n'.join([sha,*refs])+'\n').encode()).hexdigest()
        artifact = {'name':'locker-release-1-'+value,'expired':False}
        def verify(refs, items):
            policy['verify_digests'](sha,refs,'42','1',lambda _: {'total_count':len(items),'artifacts':items})
        verify(refs,[artifact])
        for wrong, items in [(refs,[]),(refs,[artifact,artifact]),(refs,[{**artifact,'expired':True}]),(refs[::-1],[artifact])]:
            with self.assertRaises(ValueError):
                verify(wrong,items)


class CheckoutPolicy(unittest.TestCase):
    def setUp(self):
        self.bootstrap = runpy.run_path(str(Path(__file__).with_name('receive.py')))
        self.globals = self.bootstrap['sync'].__globals__

    def test_ignores_application_content_and_pins_privileged_changes(self):
        def digest(*rows):
            with patch.dict(self.globals,git=Mock(return_value=b'\0'.join(rows))):
                return self.bootstrap['control_digest'](sha)
        baseline = b'100644 blob 1\tinfra/staging/compose.yml'
        self.assertEqual(digest(baseline),digest(baseline,b'100644 blob 2\tservices/web/app/page.tsx'))
        self.assertNotEqual(digest(baseline),digest(baseline,b'100644 blob 3\tservices/web/.gitattributes'))
        self.assertNotEqual(digest(baseline),digest(baseline.replace(b'blob 1',b'blob 2')))
        with self.assertRaises(ValueError):
            digest(b'120000 blob 3\tservices/web/link')

    def test_switch_and_restore_in_an_isolated_git_repository(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            def git(*args):
                return subprocess.check_output(['git','-C',directory,*args],text=True,stderr=subprocess.DEVNULL).strip()
            git('init','-q')
            git('config','user.name','fixture')
            git('config','user.email','fixture@localhost')
            app = root/'services/web/test'
            app.parent.mkdir(parents=True)
            app.write_text('old')
            git('add','.')
            git('commit','-qm','old')
            previous = git('rev-parse','HEAD')
            app.write_text('new')
            git('commit','-qam','new')
            target = git('rev-parse','HEAD')
            git('checkout','--detach',previous)
            with patch.dict(self.globals,ROOT=root):
                pins = [self.bootstrap['control_digest'](previous)]
                cd = Mock()
                self.bootstrap['sync'](cd,target,pins)
                self.assertEqual(app.read_text(),'new')
                self.bootstrap['sync'](cd,previous,pins)
                self.assertEqual(app.read_text(),'old')
                self.assertEqual(cd.save.call_args.args[1]['phase'],'synchronized')

    def test_dirty_checkout_cannot_switch_or_write_a_journal(self):
        cd = Mock()
        with patch.dict(self.globals,git=Mock(return_value=' M file')):
            with self.assertRaises(ValueError):
                self.bootstrap['sync'](cd,sha,[])
        cd.save.assert_not_called()

if __name__ == '__main__':
    unittest.main()
