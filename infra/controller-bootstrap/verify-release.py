#!/usr/bin/env python3
"""Read-only release check for an independently installed staging bootstrap.

A root-owned, short-lived GitHub App token with read-only Actions, deployments
and contents access provides independent evidence. No checkout or execution.
"""
import hashlib
import json
import re
import sys
from pathlib import Path
from urllib.request import Request, HTTPRedirectHandler, build_opener

REPO = 'Bradleyh212/locker-reserve'
CHECKS = {'api', 'web', 'firmware', 'dev-tooling', 'staging-verification'}
WORKFLOW = '.github/workflows/ci.yml'


def require(condition):
    if not condition:
        raise ValueError('Release authorization could not be verified')


def verify(sha, run_id, attempt, get, trusted_workflows):
    require(re.fullmatch(r'[0-9a-f]{40}', sha) and run_id.isdecimal() and attempt.isdecimal())
    # GitHub exposes environment review history per run, without an attempt ID.
    # Accept a fresh run only so no earlier attempt could have supplied the approval.
    require(attempt == '1')
    run = get(f'actions/runs/{run_id}')
    require(run['head_sha'] == sha and run['head_branch'] == 'main' and
            run['path'] == WORKFLOW and run['repository']['full_name'] == REPO and
            run['head_repository']['full_name'] == REPO and run['status'] == 'in_progress' and
            run['event'] in ('push', 'workflow_dispatch') and str(run['run_attempt']) == attempt)
    for workflow in (WORKFLOW, '.github/workflows/staging-cd.yml'):
        blob = trusted_workflows[workflow]
        require(re.fullmatch(r'[0-9a-f]{40}', blob) and
                get(f'contents/{workflow}?ref={sha}')['sha'] == blob)
    branch = get('branches/main')
    require(branch['protected'] and branch['commit']['sha'] == sha)
    jobs = get(f'actions/runs/{run_id}/attempts/{attempt}/jobs?per_page=100')
    require(jobs['total_count'] == len(jobs['jobs']))
    names = {job['name']: job for job in jobs['jobs']}
    require(len(names) == len(jobs['jobs']))
    for name in CHECKS | {'release-staging / publish'}:
        require(names[name]['conclusion'] == 'success' and names[name]['head_sha'] == sha)
    deploy = names['release-staging / deploy']
    require(deploy['status'] == 'in_progress' and deploy['head_sha'] == sha)
    reviews = get(f'actions/runs/{run_id}/approvals')
    environment_id = get('environments/staging')['id']
    require(any(r['state'] == 'approved' and
                any(e['id'] == environment_id for e in r['environments'])
                for r in reviews))


def verify_digests(sha, refs, run_id, attempt, get):
    require(len(refs) == 3 and all(re.fullmatch(r'sha256:[a-f0-9]{64}', value) for value in refs))
    digest = hashlib.sha256(('\n'.join([sha, *refs]) + '\n').encode()).hexdigest()
    prefix = f'locker-release-{attempt}-'
    page = get(f'actions/runs/{run_id}/artifacts?per_page=100')
    require(page['total_count'] == len(page['artifacts']))
    evidence = [item for item in page['artifacts'] if item['name'].startswith(prefix)]
    require(len(evidence) == 1 and not evidence[0]['expired'] and evidence[0]['name'] == prefix + digest)


def github_reader():
    token = Path('/etc/lockerreserve-bootstrap/github-read-token').read_text().strip()
    require(token and '\n' not in token)
    def get(path):
        req = Request(f'https://api.github.com/repos/{REPO}/{path}', headers={
            'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json',
            'User-Agent': 'LockerReserve-release-verifier'})
        # Refuse redirects so a token cannot follow a repository move.
        class NoRedirect(HTTPRedirectHandler):
            def redirect_request(self, *args):
                return None
        with build_opener(NoRedirect()).open(req, timeout=10) as response:
            return json.load(response)
    return get
