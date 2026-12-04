#!/usr/bin/python3 -I
"""Install outside the Git checkout. Fixed repository, commands and evidence source."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import subprocess
import sys
from types import SimpleNamespace

ROOT = Path('/opt/lockerreserve-cd')
STATE = Path('/var/lib/lockerreserve-cd')
POLICY = Path('/etc/lockerreserve-bootstrap')
SOURCE = 'Bradleyh212/locker-reserve'
SHA = r'[0-9a-f]{40}'
APPLICATION = (b'services/api/', b'services/web/', b'services/mobile/', b'firmware/', b'docs/', b'design/')


def require(ok):
    if not ok:
        raise ValueError('Bootstrap policy rejected the operation')


def git(*args, raw=False):
    result = subprocess.run(['/usr/bin/git', '-c', 'core.hooksPath=/dev/null',
                             '-c', 'core.fsmonitor=false', '-C', str(ROOT), *args],
                            capture_output=True, check=True, timeout=120).stdout
    return result if raw else result.decode().strip()


def control_digest(revision):
    require(re.fullmatch(SHA, revision))
    digest = hashlib.sha256()
    for row in git('ls-tree', '-rz', revision, raw=True).split(b'\0'):
        if not row:
            continue
        metadata, path = row.split(b'\t', 1)
        require(metadata.split()[0] in (b'100644', b'100755'))
        # Include Git attributes even under application directories: checkout
        # filters can invoke privileged local programs.
        if not path.startswith(APPLICATION) or path.split(b'/')[-1] == b'.gitattributes':
            digest.update(row + b'\0')
    return digest.hexdigest()


def owned(path):
    for item in (path, *path.parents):
        st = item.lstat()
        require(st.st_uid == 0 and not st.st_mode & 0o022 and not item.is_symlink())


def clean():
    require(not git('status', '--porcelain=v1', '--untracked-files=all', '--ignored=matching'))
    require(all(line.startswith(b'H ') for line in git('ls-files', '-v', '-z', raw=True).split(b'\0') if line))


def sync(cd, target, allowed):
    clean()
    require(control_digest(target) in allowed)
    before = git('rev-parse', 'HEAD')
    cd.save('controller-sync.json', dict(previous=before, target=target, phase='synchronizing'))
    git('checkout', '--detach', '--no-recurse-submodules', target)
    clean()
    require(git('rev-parse', 'HEAD') == target)
    cd.save('controller-sync.json', dict(previous=before, target=target, phase='synchronized'))


def main():
    require(os.geteuid() == 0)
    command = os.environ.get('SSH_ORIGINAL_COMMAND', '')
    operator = not command and sys.argv[1:] in (['rollback'], ['reconcile'])
    require(operator or (len(sys.argv) == 1 and command.startswith('deploy ')))
    context = None if operator else sys.stdin.buffer.readline(64).decode().strip().split()
    require(operator or (len(context) == 2 and all(re.fullmatch(r'[1-9][0-9]{0,19}', x) for x in context)))
    os.environ.clear()
    os.environ.update(PATH='/usr/sbin:/usr/bin:/sbin:/bin', HOME='/root', LANG='C',
                      GIT_CONFIG_COUNT='2', GIT_CONFIG_KEY_0='core.hooksPath', GIT_CONFIG_VALUE_0='/dev/null',
                      GIT_CONFIG_KEY_1='core.fsmonitor', GIT_CONFIG_VALUE_1='false',
                      PYTHONDONTWRITEBYTECODE='1', STAGING_ENV_FILE='/etc/locker-staging/compose.env',
                      STAGING_PROJECT_NAME='locker-staging', OTA_ENABLED='false')
    os.umask(0o077)
    os.chdir(ROOT)
    for path in (ROOT/'.git/config', STATE, POLICY/'policy.json', Path(__file__), Path(__file__).with_name('verify-release.py')):
        owned(path)
    token = POLICY/'github-read-token'
    if not operator:
        owned(token)
        require(token.is_file() and token.stat().st_mode & 0o077 == 0)
    policy = json.loads((POLICY/'policy.json').read_text())
    allowed = policy['control_digests']
    require(git('remote', 'get-url', 'origin') in ('git@github.com:'+SOURCE+'.git', 'https://github.com/'+SOURCE+'.git'))
    evidence = runpy.run_path(str(Path(__file__).with_name('verify-release.py')))
    with (STATE/'deploy.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        clean()
        head = git('rev-parse', 'HEAD')
        require(control_digest(head) in allowed)
        # The installed controller is executed as root. Git content equality alone
        # cannot protect an otherwise clean file writable by the SSH account.
        for path in git('ls-files', '-z', raw=True).split(b'\0'):
            if path and not path.startswith(APPLICATION):
                owned(ROOT/os.fsdecode(path))
        cd = SimpleNamespace(**runpy.run_path(str(ROOT/'scripts/staging/cd.py')))
        cd.require_closed_window()
        journal = cd.read('release.json')
        require(journal and journal['phase'] in ('healthy','rolled-back'))
        checkpoint = cd.read('controller-sync.json')
        interrupted = checkpoint and checkpoint.get('phase') == 'synchronizing'
        if operator and sys.argv[1] == 'reconcile':
            require(interrupted and checkpoint.get('target') == journal['active_sha'] and
                    head in (checkpoint.get('previous'), checkpoint.get('target')))
            os.environ['RELEASE_ID'] = journal['sha']
            cd.verify_apps(journal['refs'] if journal['phase']=='healthy' else journal['previous'])
            cd.routine_fence(True)
            sync(cd, journal['active_sha'], allowed)
            return
        require(not interrupted)
        if operator:
            require(journal['phase']=='healthy' and journal['active_sha']==head)
            target = journal['previous_sha']
            require(control_digest(target) in allowed)
            os.environ['RELEASE_ID'] = journal['sha']
            cd.verify_apps(journal['refs'])
            cd.routine_fence(True)
            cd.rollback(journal)
            sync(cd, target, allowed)
            return
        sha, refs = cd.parse(command)
        run_id, attempt = context
        get = evidence['github_reader']()
        evidence['verify'](sha, run_id, attempt, get, policy['workflow_blobs'])
        evidence['verify_digests'](sha, command.split()[2:], run_id, attempt, get)
        cd.main_head(sha)
        require(control_digest(sha) in allowed)
        os.environ['RELEASE_ID'] = sha
        cd.routine_fence(True)
        # The installed, reviewed controller performs preflight, backup and the
        # image switch first. Application-only changes need no new root code.
        try:
            cd.deploy(sha, refs)
        finally:
            actual = cd.read('release.json')
            if actual and actual['phase'] in ('healthy','rolled-back'):
                sync(cd, actual['active_sha'], allowed)
        require(actual['phase']=='healthy' and actual['active_sha']==sha)
        cd.routine_fence(False)


if __name__ == '__main__':
    try:
        main()
    except Exception:
        sys.exit('Controller synchronization stopped. Review the root-owned release and synchronization journals.')
