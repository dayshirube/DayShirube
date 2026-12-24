#!/usr/bin/env python3
"""Slack の bot: bot の結果を Slack の DM に送り、DM で話しかけると DayShirube の AI が返事をする（docs/bots.md の「Slack」）。

Socket Mode で PC から外向きにつなぐ（公開の URL・ポートは要らない）。Slack のアプリは本人が自分のワークスペースに作る
（下の manifest() を貼るだけ）。社内用のアプリ（自分のワークスペースだけに入れる）は Slack の審査は要らない。

  python3 tools/slack_link.py manifest      アプリを作るときに貼る manifest（YAML）
  python3 tools/slack_link.py status        つながるか（トークン・相手）
  python3 tools/slack_link.py test          試しに DM を1通送る

鍵は秘密の保管庫（data/secrets.private.yaml）の SECRET に {"app_token": xapp-…, "bot_token": xoxb-…, "user": U…} で置く。
話しかけてよいのは user の本人だけ（ほかの人の DM は無視する）。
"""
from __future__ import annotations

import json
import sys
import threading
import time
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

SECRET = "slack-bot"
API = "https://slack.com/api/"
STATE = {"connected": False, "error": "", "since": None}

MANIFEST = """display_information:
  name: DayShirube
  description: AI 秘書（DayShirube）の bot
features:
  app_home:
    messages_tab_enabled: true
    messages_tab_read_only_enabled: false
  bot_user:
    display_name: DayShirube
    always_online: true
oauth_config:
  scopes:
    bot:
      - chat:write
      - im:history
      - im:read
      - im:write
settings:
  event_subscriptions:
    bot_events:
      - message.im
  interactivity:
    is_enabled: false
  socket_mode_enabled: true
  token_rotation_enabled: false
"""


def manifest() -> str:
    return MANIFEST


def _vault():
    import secrets_vault
    return secrets_vault


def load(ws: Path) -> dict | None:
    v = (_vault().load(ws / "data").get(SECRET) or {}).get("value")
    try:
        d = json.loads(v) if v else None
    except ValueError:
        return None
    return d if d and d.get("app_token") and d.get("bot_token") and d.get("user") else None


def save(ws: Path, app_token, bot_token, user) -> dict:
    app_token, bot_token, user = (str(x or "").strip() for x in (app_token, bot_token, user))
    if not app_token.startswith("xapp-"):
        raise ValueError("App-Level Token（xapp- で始まる）を入れてください")
    if not bot_token.startswith("xoxb-"):
        raise ValueError("Bot User OAuth Token（xoxb- で始まる）を入れてください")
    if not user.startswith(("U", "W")):
        raise ValueError("自分のメンバー ID（U で始まる。Slack のプロフィール › … › メンバー ID をコピー）を入れてください")
    who = call("auth.test", bot_token)
    _vault().action(ws / "data", {"action": "set", "name": SECRET, "note": "Slack の bot の鍵（tools/slack_link.py）",
                                   "value": json.dumps({"app_token": app_token, "bot_token": bot_token, "user": user, "team": who.get("team")})})
    return status(ws)


def forget(ws: Path) -> None:
    _vault().action(ws / "data", {"action": "delete", "name": SECRET})


def status(ws: Path) -> dict:
    c = load(ws)
    return {"ready": bool(c), "team": (c or {}).get("team"), "connected": STATE["connected"] and bool(c),
            "error": STATE["error"] if c else "", "manifest": MANIFEST}


def call(method: str, token: str, body: dict | None = None) -> dict:
    r = urllib.request.Request(API + method, data=json.dumps(body or {}).encode(), method="POST",
                               headers={"Content-Type": "application/json; charset=utf-8", "Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(r, timeout=20) as res:
        j = json.loads(res.read() or b"{}")
    if not j.get("ok"):
        raise RuntimeError(f"Slack の {method} が失敗しました: {j.get('error')}")
    return j


def post(ws: Path, text: str, channel: str | None = None, thread: str | None = None) -> bool:
    """本人の DM（channel を省くと、アプリとの DM）に送る。つないでいなければ何もしない"""
    c = load(ws)
    if not c:
        return False
    body = {"channel": channel or c["user"], "text": text[:39000], "unfurl_links": False}
    if thread:
        body["thread_ts"] = thread
    call("chat.postMessage", c["bot_token"], body)
    return True


def post_run(ws: Path, run: dict) -> bool:
    """bot の1回の結果を送る（案は数と見出しだけ。決めるのは DayShirube の画面で）"""
    head = f"{run.get('icon', '')} *{run.get('name')}*（{run.get('trigger', '')}）"
    if run.get("state") == "error":
        return post(ws, f"{head}\n:warning: {run.get('error')}")
    props = [p for p in run.get("proposals") or [] if p.get("state") == "pending"]
    lines = [head, _mrkdwn(run.get("summary") or "")]
    if props:
        lines.append(f"\n*案 {len(props)} 件*（DayShirube の AI bot の画面で承認できます）")
        lines += [f"• {p['title']}" for p in props]
    return post(ws, "\n".join(x for x in lines if x))


def _mrkdwn(md: str) -> str:
    """Markdown の太字・見出しを Slack の書き方に寄せる（ざっくり）"""
    import re
    md = re.sub(r"\*\*(.+?)\*\*", r"*\1*", md)
    return re.sub(r"(?m)^#{1,6}\s*(.+)$", r"*\1*", md)


def listen(ws: Path, on_message, stop: threading.Event | None = None) -> None:
    """Socket Mode でつなぎっぱなしにする。本人からの DM が届いたら on_message(text, reply) を別スレッドで呼ぶ。
    reply(text) は同じ DM に返す。会話の続きは DM（チャンネル）ごとに覚える。鍵が無ければ待ち、入ったらつなぐ（画面から入れた直後にも効く）"""
    import relay_link
    import packs
    stop = stop or threading.Event()
    wait = 5
    while not stop.is_set():
        c = load(ws) if packs.active(ws, "bots") else None
        if not c:
            STATE.update(connected=False, error="")
            stop.wait(10)
            continue
        try:
            url = call("apps.connections.open", c["app_token"])["url"]
            sock = relay_link.WS(url)
            STATE.update(connected=True, error="", since=time.time())
            wait = 5
            while not stop.is_set():
                op, data = sock.recv()
                if op == 8 or not packs.active(ws, "bots"):
                    sock.close()
                    break
                if op != 1:
                    continue
                env = json.loads(data)
                if env.get("envelope_id"):
                    sock.send(json.dumps({"envelope_id": env["envelope_id"]}))
                if env.get("type") == "disconnect":
                    break
                ev = ((env.get("payload") or {}).get("event") or {}) if env.get("type") == "events_api" else {}
                if ev.get("type") != "message" or ev.get("subtype") or ev.get("bot_id") or ev.get("user") != c["user"]:
                    continue
                if ev.get("channel_type") != "im":
                    continue
                ch = ev.get("channel")

                def reply(text, ch=ch):
                    post(ws, text, channel=ch)
                threading.Thread(target=_safe, args=(on_message, ev.get("text") or "", reply, ch), daemon=True).start()
        except Exception as ex:
            STATE.update(connected=False, error=str(ex)[:200])
            stop.wait(wait)
            wait = min(wait * 2, 300)
            continue
        STATE.update(connected=False)


def _safe(fn, text, reply, ch):
    try:
        fn(text, reply, ch)
    except Exception as ex:
        try:
            reply(f":warning: うまく動きませんでした: {ex}")
        except Exception:
            pass


def main(argv) -> int:
    import os
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    ws = Path(os.environ.get("BRIDGE_HOME") or Path.cwd()).resolve()
    cmd = argv[1] if len(argv) > 1 else "status"
    if cmd == "manifest":
        print(MANIFEST)
    elif cmd == "status":
        s = status(ws)
        print("つないであります（" + str(s["team"]) + "）" if s["ready"] else "まだつないでいません（docs/bots.md の「Slack」）")
    elif cmd == "test":
        print("送りました" if post(ws, "DayShirube からの試しのメッセージです。") else "まだつないでいません")
    else:
        print(__doc__)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
