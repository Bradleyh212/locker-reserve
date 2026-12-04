import copy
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

if __name__ == '__main__':
    unittest.main()
