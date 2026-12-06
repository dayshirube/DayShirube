"""予定やチャットと、コマンドラインの完了フックで使う OS 通知の選択。"""
from __future__ import annotations

import linuxnotify
import macnotify
import wintoast


def backend():
    for name, notifier in (("windows", wintoast), ("mac", macnotify), ("linux", linuxnotify)):
        if notifier.available():
            return name, notifier
    return None, None
