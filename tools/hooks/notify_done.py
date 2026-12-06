#!/usr/bin/env python3
"""Stop: 1回の依頼に3分以上かかったときだけ、OS の通知を出す（短いやりとりでは鳴らさない）。Windows（WSL）はトースト、Mac は tools/macnotify.py。"""
import base64, datetime as dt, json, subprocess, sys
from pathlib import Path

MIN_SEC = 180
PS = "/mnt/c/WINDOWS/System32/WindowsPowerShell/v1.0/powershell.exe"
MAC = sys.platform == "darwin"
try:
    req = json.load(sys.stdin)
except Exception:
    sys.exit(0)
tp = Path(req.get("transcript_path") or "")
if not tp.exists() or not (MAC or Path(PS).exists()):
    sys.exit(0)
last_user, title = None, None
for line in tp.read_text(encoding="utf-8", errors="replace").splitlines()[-3000:]:
    try:
        j = json.loads(line)
    except Exception:
        continue
    if j.get("type") == "user" and not j.get("isSidechain") and not j.get("isMeta"):
        c = (j.get("message") or {}).get("content")
        if isinstance(c, str) and not c.lstrip().startswith("<"):
            last_user = j.get("timestamp")
    elif j.get("type") in ("custom-title", "agent-name"):
        title = j.get("customTitle") or j.get("agentName") or title
if not last_user:
    sys.exit(0)
start = dt.datetime.fromisoformat(last_user.replace("Z", "+00:00"))
sec = (dt.datetime.now(dt.timezone.utc) - start).total_seconds()
if sec < MIN_SEC:
    sys.exit(0)
msg = f"{title or 'Claude Code'}: 終わりました（{int(sec // 60)}分）"
if MAC:
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    import macnotify
    macnotify.show("Claude Code", msg, sound=True, wait=True)
    sys.exit(0)
ps = r"""
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null
$x = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
$t = $x.GetElementsByTagName('text'); $t.Item(0).AppendChild($x.CreateTextNode('Claude Code')) > $null; $t.Item(1).AppendChild($x.CreateTextNode('%s')) > $null
$id = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($id).Show([Windows.UI.Notifications.ToastNotification]::new($x))
""" % msg.replace("'", "''")
subprocess.Popen([PS, "-NoProfile", "-NonInteractive", "-EncodedCommand", base64.b64encode(ps.encode("utf-16-le")).decode()],
                 stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
