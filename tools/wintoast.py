"""Windows の通知（トースト）を Windows の Python または WSL から出す。

    import wintoast
    wintoast.show("10:00 Terraform の state を移す", "OPS-8 · 届いた state を確認", url="http://localhost:8765/#/today")

url を渡すと、通知を押したときにそのページをブラウザで開く。
"""
from __future__ import annotations

import base64
import subprocess
from pathlib import Path
from xml.sax.saxutils import escape

from windows_host import POWERSHELL as PS

APP_ID = r"{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe"  # 登録なしで出せる送り元（PowerShell）
SOUND_NAMES = ("Default", "IM", "Mail", "Reminder", "SMS")


def available() -> bool:
    return Path(PS).exists()


def show(title: str, body: str = "", url: str | None = None, tag: str | None = None,
         sound: bool = False, sound_name: str | None = None) -> bool:
    """通知を1つ出す（待たない）。出せない環境なら False"""
    if not available():
        return False
    launch = f' activationType="protocol" launch="{escape(url, {chr(34): "&quot;"})}"' if url else ""
    lines = "".join(f"<text>{escape(t)}</text>" for t in [title, *[x for x in body.split("\n") if x.strip()][:2]])
    audio = ""
    if not sound:
        audio = '<audio silent="true"/>'
    elif sound_name in SOUND_NAMES and sound_name != "Default":
        audio = f'<audio src="ms-winsoundevent:Notification.{sound_name}"/>'
    xml = f'<toast{launch}><visual><binding template="ToastGeneric">{lines}</binding></visual>{audio}</toast>'
    ps = r"""
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null
$x = New-Object Windows.Data.Xml.Dom.XmlDocument
$x.LoadXml('%s')
$n = [Windows.UI.Notifications.ToastNotification]::new($x)
%s
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('%s').Show($n)
""" % (xml.replace("'", "''"), f"$n.Tag = '{tag[:60].replace(chr(39), '')}'" if tag else "", APP_ID)
    try:
        subprocess.Popen([PS, "-NoProfile", "-NonInteractive", "-EncodedCommand", base64.b64encode(ps.encode("utf-16-le")).decode()],
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        return True
    except OSError:
        return False
