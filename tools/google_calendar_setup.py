"""Google Calendar の読み取り専用接続。認証情報はワークスペース外に保存する。"""
from __future__ import annotations

import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
import urllib.parse
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer

AUTH = 'https://accounts.google.com/o/oauth2/v2/auth'
TOKEN = 'https://oauth2.googleapis.com/token'
SCOPE = 'https://www.googleapis.com/auth/calendar.events.readonly'


def save(path, data):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    os.chmod(path.parent, 0o700)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False)
    os.chmod(path, 0o600)


def request_json(url, *, data=None, token=None):
    body = urllib.parse.urlencode(data).encode() if data is not None else None
    headers = {'Authorization': 'Bearer ' + token} if token else {}
    req = urllib.request.Request(url, data=body, headers=headers)
    with urllib.request.urlopen(req, timeout=15) as response:
        return json.load(response)


def connect(path: Path, client_file):
    client = json.loads(Path(client_file).read_text(encoding='utf-8')).get('installed')
    if not client or not client.get('client_id') or not client.get('client_secret'):
        raise ValueError('Google のデスクトップアプリ用 OAuth クライアント JSON が必要です')
    state = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
    result = {}

    class Callback(BaseHTTPRequestHandler):
        def do_GET(self):
            u = urllib.parse.urlparse(self.path)
            q = urllib.parse.parse_qs(u.query)
            if u.path != '/callback' or q.get('state', [''])[0] != state:
                self.send_error(400)
                return
            result.update({k: v[0] for k, v in q.items()})
            self.send_response(200)
            self.send_header('Content-Type', 'text/plain; charset=utf-8')
            self.end_headers()
            self.wfile.write('認証の応答を受け取りました。Bridge の画面に戻ってください。'.encode())
        def log_message(self, *_args):
            pass

    server = HTTPServer(('127.0.0.1', 0), Callback)
    server.timeout = 300
    redirect = f'http://127.0.0.1:{server.server_port}/callback'
    params = {'client_id': client['client_id'], 'redirect_uri': redirect, 'response_type': 'code',
              'scope': 'openid email ' + SCOPE, 'state': state, 'code_challenge': challenge,
              'code_challenge_method': 'S256', 'access_type': 'offline', 'prompt': 'consent select_account'}
    url = AUTH + '?' + urllib.parse.urlencode(params)
    print('ブラウザが開かない場合は次の URL を開いてください:\n' + url, flush=True)
    webbrowser.open(url)
    while not result:
        server.handle_request()
        if not result:
            server.server_close()
            raise TimeoutError('認証が完了しませんでした')
    server.server_close()
    if not result.get('code'):
        raise ValueError('Google の認証が許可されませんでした')
    tokens = request_json(TOKEN, data={'code': result['code'], 'client_id': client['client_id'],
        'client_secret': client['client_secret'], 'redirect_uri': redirect,
        'grant_type': 'authorization_code', 'code_verifier': verifier})
    if not tokens.get('refresh_token'):
        raise ValueError('更新用トークンを取得できませんでした')
    info = request_json('https://openidconnect.googleapis.com/v1/userinfo', token=tokens['access_token'])
    account = str(info['email'])
    stored = json.loads(path.read_text(encoding='utf-8')) if path.exists() else {'accounts': []}
    stored['accounts'] = [a for a in stored['accounts'] if a['id'] != account]
    stored['accounts'].append({'id': account, 'client_id': client['client_id'],
                               'client_secret': client['client_secret'], 'refresh_token': tokens['refresh_token']})
    save(path, stored)
    print(f'{account} を接続しました。')
