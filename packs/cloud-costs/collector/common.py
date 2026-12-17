"""Settings, sign-in and locking shared by the read-only Azure collectors.

Everything that reaches a URL, a query or a command comes from the person's own settings and is checked here first.
"""
from __future__ import annotations

import contextlib
import datetime as dt
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import urllib.error
import urllib.parse
import urllib.request
import uuid

ARM = 'https://management.azure.com'
LOGS = 'https://api.loganalytics.io'
SCOPE = re.compile(r'[a-z][a-z0-9-]{0,23}')
GROUP = re.compile(r'[A-Za-z0-9_().-]{1,90}')
NAME = re.compile(r'[A-Za-z0-9][A-Za-z0-9-]{0,62}')
REPO = re.compile(r'[A-Za-z0-9-]{1,39}/(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}')
WORKFLOW = re.compile(r'[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}\.ya?ml')


class SyncError(Exception):
    pass


def tool(name):
    """GUI apps start with a short PATH, so also look where the installers put the tools."""
    found = shutil.which(name)
    if found:
        return found
    for folder in ('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'):
        path = Path(folder, name)
        if path.is_file() and os.access(path, os.X_OK):
            return str(path)
    raise SyncError('cli')


def run(name, *args, timeout=65):
    try:
        return subprocess.run([tool(name), *args], timeout=timeout, stdin=subprocess.DEVNULL, capture_output=True,
                              env={**os.environ, 'AZURE_CORE_COLLECT_TELEMETRY': 'no', 'GH_PROMPT_DISABLED': '1',
                                   'AZURE_EXTENSION_USE_DYNAMIC_INSTALL': 'no'})
    except (OSError, subprocess.TimeoutExpired):
        raise SyncError('cli') from None


def az(*args):
    proc = run('az', *args, '--only-show-errors', '-o', 'json')
    if proc.returncode:
        message = proc.stderr.lower()
        raise SyncError('auth' if any(w in message for w in (b'login', b'aadsts', b'authorizationfailed')) else 'request')
    if not proc.stdout.strip():
        raise SyncError('empty')
    return json.loads(proc.stdout)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def send(url, token=None, body=None, *, timeout=9):
    """JSON over HTTPS to a fixed host. A redirect is an error, so the token never leaves that host."""
    headers = {'Accept': 'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    if body is not None:
        headers['Content-Type'] = 'application/json'
    req = urllib.request.Request(url, headers=headers, data=None if body is None else json.dumps(body).encode())
    with urllib.request.build_opener(NoRedirect).open(req, timeout=timeout) as res:
        return json.load(res)


def state_of(exc):
    if isinstance(exc, urllib.error.HTTPError):
        return 'throttle' if exc.code == 429 else 'auth' if exc.code in (401, 403) else 'http' + str(exc.code)
    if isinstance(exc, SyncError):
        return str(exc)
    return 'failed'


def timestamp(value):
    """Azure sends up to seven fraction digits; Python 3.10 reads exactly three or six."""
    value = re.sub(r'\.(\d+)', lambda m: '.' + m[1][:6].ljust(6, '0'), value.replace('Z', '+00:00'))
    return dt.datetime.fromisoformat(value).astimezone(dt.timezone.utc)


def _match(pattern, value):
    return value if isinstance(value, str) and pattern.fullmatch(value) else ''


def public_url(value):
    """A health URL the person set: HTTPS, a public host name, no sign-in, no port."""
    try:
        url = urllib.parse.urlsplit(value if isinstance(value, str) else '')
        host = url.hostname or ''
        if (url.scheme != 'https' or url.username or url.password or url.port or '.' not in host
                or host.endswith(('.local', '.localhost', '.internal'))):
            return ''
        try:
            ipaddress.ip_address(host)
            return ''
        except ValueError:
            return value
    except ValueError:
        return ''


class Env:
    """One environment from the store, with every unusable value dropped."""

    def __init__(self, raw, default):
        self.id = _match(SCOPE, raw.get('id'))
        self.shared = raw.get('kind') == 'shared' or self.id == 'shared'
        try:
            self.subscription = str(uuid.UUID(str(raw.get('subscription') or default or '')))
        except ValueError:
            self.subscription = ''
        groups = raw.get('rgs') if self.shared else [raw.get('rg')]
        groups = groups if isinstance(groups, list) else [groups]
        groups = [g.lower() for g in groups or [] if _match(GROUP, g)]
        self.groups = tuple(dict.fromkeys(groups))
        self.apps = {}
        for app in raw.get('apps') or []:
            if isinstance(app, dict) and _match(NAME, app.get('name')):
                self.apps[app['name']] = dict(repo=_match(REPO, app.get('repo')), workflow=_match(WORKFLOW, app.get('workflow')),
                                              record=_match(NAME, app.get('record')))
        self.job = _match(NAME, raw.get('job'))
        self.insights = _match(GROUP, raw.get('insights'))
        self.workspace = _match(NAME, raw.get('workspace'))
        self.legacy = raw.get('legacy_logs') is True   # ..._CL tables written by the older log setting
        self.probe = public_url(raw.get('probe_url'))
        self.http_logs = raw.get('http_logs') is True
        self.samples = raw.get('sample_logs') is True
        self.fingerprint = hashlib.sha256(json.dumps(raw, sort_keys=True).encode() + self.subscription.encode()).hexdigest()

    @property
    def group(self):
        return self.groups[0] if self.groups else ''

    @property
    def ready(self):
        return bool(self.id and self.subscription and self.group and not self.shared)


def environments(data):
    azure = data.get('azure') if isinstance(data, dict) and isinstance(data.get('azure'), dict) else {}
    out = {}
    for raw in (data or {}).get('envs') or []:
        env = Env(raw, azure.get('subscription')) if isinstance(raw, dict) else None
        if env and env.id and env.id not in out:
            out[env.id] = env
    return out


def environment(data, scope):
    env = environments(data).get(scope) if isinstance(scope, str) else None
    if not env or not env.ready:
        raise SyncError('setup')
    return env


def token(subscription, resource=ARM + '/'):
    value = az('account', 'get-access-token', '--resource', resource, '--subscription', subscription, '--query', 'accessToken')
    if not isinstance(value, str) or not value:
        raise SyncError('auth')
    return value


def resource_group(env):
    """A GET bound to this environment's subscription and resource group."""
    key = token(env.subscription)
    root = f'{ARM}/subscriptions/{env.subscription}/resourceGroups/{env.group}'

    def get(path, version, *, timeout=9, **params):
        return send(root + path + '?' + urllib.parse.urlencode({'api-version': version, **params}), key, timeout=timeout)
    return get


def analytics(get, env, query, start, end, tables):
    """Run a fixed query on the environment's workspace, only on tables whose queries carry no extra charge."""
    if not env.workspace:
        raise SyncError('setup')
    path = '/providers/Microsoft.OperationalInsights/workspaces/' + env.workspace
    for table in tables:
        config = get(path + '/tables/' + table, '2022-10-01')['properties']
        if config.get('plan') != 'Analytics' or (config.get('retentionInDays') or 0) < 2:
            raise SyncError('excluded')
    customer = str(uuid.UUID(get(path, '2022-10-01')['properties']['customerId']))
    result = send(f'{LOGS}/v1/workspaces/{customer}/query', token(env.subscription, LOGS),
                  dict(query=query, timespan=start + '/' + end), timeout=60)
    if result.get('error'):
        raise SyncError('request')
    table = result['tables'][0]
    names = [c['name'] for c in table['columns']]
    return [dict(zip(names, row)) for row in table['rows']]


@contextlib.contextmanager
def lease(path):
    """Yield the open lock file, or None while another window or process holds it."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('a+', encoding='utf-8') as guard:
        try:
            if os.name == 'nt':
                import msvcrt
                guard.seek(0)
                msvcrt.locking(guard.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(guard, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            yield None
            return
        try:
            yield guard
        finally:
            if os.name == 'nt':
                guard.seek(0)
                msvcrt.locking(guard.fileno(), msvcrt.LK_UNLCK, 1)


def cached(path, fingerprint):
    try:
        value = json.loads(path.read_text(encoding='utf-8'))
        return value if value.get('pin') == fingerprint else {}
    except (OSError, ValueError, AttributeError):
        return {}


def store_cache(path, value):
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(value, ensure_ascii=False, allow_nan=False), encoding='utf-8')
    temp.replace(path)
